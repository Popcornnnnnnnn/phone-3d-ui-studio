package com.phone3dui.studio

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.PowerManager
import android.util.DisplayMetrics
import android.view.Surface
import android.view.WindowManager
import androidx.core.app.NotificationCompat
import java.util.UUID
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

data class MirrorStatusSnapshot(
    val streaming: Boolean = false,
    val captureState: String = "idle",
    val bridgeUrl: String = BridgeEndpoint.DEFAULT_URL,
    val videoState: RawFrameSocket.ConnectionState = RawFrameSocket.ConnectionState.IDLE,
    val poseState: PoseWebSocketClient.ConnectionState = PoseWebSocketClient.ConnectionState.IDLE,
    val fps: Double = 0.0,
    val lastAckMs: Long? = null,
    val roomStatusLabel: String? = null,
    val errorMessage: String? = null,
)

object MirrorStatusBus {
    private val current = AtomicReference(MirrorStatusSnapshot())
    private val listeners = CopyOnWriteArraySet<(MirrorStatusSnapshot) -> Unit>()

    val snapshot: MirrorStatusSnapshot
        get() = current.get()

    fun update(transform: (MirrorStatusSnapshot) -> MirrorStatusSnapshot) {
        val next = current.updateAndGet(transform)
        for (listener in listeners) {
            listener(next)
        }
    }

    fun addListener(listener: (MirrorStatusSnapshot) -> Unit) {
        listeners.add(listener)
        listener(current.get())
    }

    fun removeListener(listener: (MirrorStatusSnapshot) -> Unit) {
        listeners.remove(listener)
    }
}

/**
 * Foreground service (`mediaProjection`) that captures the Android display via
 * `MediaProjection` + `VirtualDisplay`, encodes low-latency Annex-B H.264 with
 * `MediaCodec`, streams `P3D1` frames over `RawFrameSocket` (port + 1), and
 * streams 60-200 Hz motion pose + 1 Hz `encoder-status` over `PoseWebSocketClient`.
 */
class ScreenMirrorService : Service() {
    private val active = AtomicBoolean(false)
    private val frameCounter = AtomicLong(0L)
    private val capturedCount = AtomicLong(0L)
    private val submittedCount = AtomicLong(0L)
    private val encodedCount = AtomicLong(0L)
    private val acceptedCount = AtomicLong(0L)
    private val rejectedCount = AtomicLong(0L)
    private val lastStatusAccepted = AtomicLong(0L)
    private val lastStatusTimestampMs = AtomicLong(0L)

    private val h264AnnexB = H264AnnexB()
    private val producerSessionId = UUID.randomUUID().toString()

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var mediaCodec: MediaCodec? = null
    private var inputSurface: Surface? = null
    private var encoderThread: HandlerThread? = null
    private var encoderHandler: Handler? = null

    private var rawFrameSocket: RawFrameSocket? = null
    private var poseClient: PoseWebSocketClient? = null
    private var webPlayRoomSession: WebPlayRoomSession? = null
    private var motionStreamer: MotionSensorStreamer? = null
    private var statusScheduler: ScheduledExecutorService? = null

    private var activeWidth: Int = 960
    private var activeHeight: Int = 2132
    private var activeShortEdge: Int = DEFAULT_SHORT_EDGE
    private var captureGeneration: Long = 1L

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            stopMirroring(errorMessage = null)
            stopSelf()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopMirroring(errorMessage = null)
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_START -> {
                val targetInput = intent.getStringExtra(EXTRA_TARGET_INPUT)
                    ?: intent.getStringExtra(EXTRA_BRIDGE_URL)
                    ?: BridgeEndpoint.DEFAULT_URL
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0)
                val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_RESULT_DATA)
                }
                startForegroundWithProjectionType(targetInput)
                if (resultData == null) {
                    stopMirroring(errorMessage = "Missing MediaProjection permission result.")
                    stopSelf()
                    return START_NOT_STICKY
                }
                startMirroring(targetInput, resultCode, resultData)
                return START_NOT_STICKY
            }

            else -> {
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    override fun onDestroy() {
        stopMirroring(errorMessage = null)
        super.onDestroy()
    }

    private fun startForegroundWithProjectionType(bridgeUrl: String) {
        ensureNotificationChannel()
        val notification = buildNotification(bridgeUrl)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startMirroring(rawTarget: String, resultCode: Int, resultData: Intent) {
        stopMirroring(errorMessage = null)
        val target = try {
            PairingTarget.parse(rawTarget)
        } catch (error: IllegalArgumentException) {
            MirrorStatusBus.update {
                it.copy(streaming = false, captureState = "failed", errorMessage = error.message)
            }
            stopSelf()
            return
        }

        when (target) {
            is PairingTarget.LocalBridge -> startLocalBridgeMirroring(target.endpoint, resultCode, resultData)
            is PairingTarget.WebPlayRoom -> startWebPlayRoomMirroring(target, resultData)
        }
    }

    private fun startWebPlayRoomMirroring(target: PairingTarget.WebPlayRoom, resultData: Intent) {
        active.set(true)
        val (displayWidth, displayHeight, densityDpi) = readDisplayGeometry()
        val (outWidth, outHeight) = P3D1Protocol.computeOutputDimensions(
            sourceWidth = displayWidth,
            sourceHeight = displayHeight,
            requestedShortEdge = DEFAULT_SHORT_EDGE,
        )
        val densityScale = densityDpi.toDouble() / DisplayMetrics.DENSITY_DEFAULT.toDouble()
        val screenWidthDp = (displayWidth / densityScale).toInt().coerceIn(100, 4000)
        val screenHeightDp = (displayHeight / densityScale).toInt().coerceIn(100, 4000)

        MirrorStatusBus.update {
            MirrorStatusSnapshot(
                streaming = true,
                captureState = "starting",
                bridgeUrl = target.canonicalInput,
                videoState = RawFrameSocket.ConnectionState.CONNECTING,
                poseState = PoseWebSocketClient.ConnectionState.CONNECTING,
                roomStatusLabel = "Room ${target.formattedRoomCode} · connecting",
            )
        }

        val session = WebPlayRoomSession(
            context = this,
            target = target,
            resultData = resultData,
            captureWidth = outWidth,
            captureHeight = outHeight,
            screenWidthDp = screenWidthDp,
            screenHeightDp = screenHeightDp,
            densityDpi = densityScale,
            onStateChange = { roomState ->
                if (roomState.status == "stopped") {
                    stopMirroring(errorMessage = null)
                    stopSelf()
                    return@WebPlayRoomSession
                }
                if (roomState.status == "failed" || roomState.status == "replaced") {
                    stopMirroring(errorMessage = roomState.errorMessage)
                    stopSelf()
                    return@WebPlayRoomSession
                }
                val nextCaptureState = when (roomState.status) {
                    "waiting-peer", "paired-relay", "paired-p2p" -> "streaming"
                    else -> "starting"
                }
                MirrorStatusBus.update {
                    it.copy(
                        streaming = true,
                        captureState = nextCaptureState,
                        videoState = roomState.videoState,
                        poseState = roomState.poseState,
                        roomStatusLabel = "Room ${target.formattedRoomCode} · ${roomState.status}",
                        errorMessage = roomState.errorMessage,
                    )
                }
            },
        )
        webPlayRoomSession = session

        val motion = MotionSensorStreamer(
            context = this,
            producerSessionId = producerSessionId,
            poseClient = null,
            onRotationQuaternion = { quat -> session.onSensorQuaternion(quat) },
        )
        motionStreamer = motion

        session.start()
        motion.start()
    }

    private fun startLocalBridgeMirroring(endpoint: BridgeEndpoint, resultCode: Int, resultData: Intent) {

        active.set(true)
        h264AnnexB.reset()
        frameCounter.set(0L)
        capturedCount.set(0L)
        submittedCount.set(0L)
        encodedCount.set(0L)
        acceptedCount.set(0L)
        rejectedCount.set(0L)
        lastStatusAccepted.set(0L)
        lastStatusTimestampMs.set(System.currentTimeMillis())

        MirrorStatusBus.update {
            MirrorStatusSnapshot(
                streaming = true,
                captureState = "starting",
                bridgeUrl = endpoint.canonicalUrl,
                videoState = RawFrameSocket.ConnectionState.CONNECTING,
                poseState = PoseWebSocketClient.ConnectionState.CONNECTING,
            )
        }

        val frameSocket = RawFrameSocket(
            host = endpoint.rawFrameHost,
            port = endpoint.rawFramePort,
            onStateChange = { state ->
                MirrorStatusBus.update { it.copy(videoState = state) }
            },
            onKeyframeRequested = { requestSyncFrame() },
            onFrameAcknowledged = { _, ackMs ->
                MirrorStatusBus.update { it.copy(lastAckMs = ackMs) }
            },
        )
        rawFrameSocket = frameSocket

        val poseSocket = PoseWebSocketClient(
            deviceModel = when (Build.MODEL) {
                "Pixel 9", "Pixel 9 Pro", "Pixel 9 Pro XL" -> Build.MODEL
                else -> P3D1Protocol.DEFAULT_DEVICE_MODEL
            },
            endpoint = endpoint,
            producerSessionId = producerSessionId,
            onStateChange = { state ->
                MirrorStatusBus.update { it.copy(poseState = state) }
            },
            onFallbackFrameAck = { frameId ->
                frameSocket.acknowledgeFrame(frameId)
            },
            onKeyframeRequested = { requestSyncFrame() },
            onPoseModeChanged = { mode, requestedHz ->
                motionStreamer?.setPresentationMode(mode, requestedHz)
            },
        )
        poseClient = poseSocket

        val motion = MotionSensorStreamer(
            context = this,
            producerSessionId = producerSessionId,
            poseClient = poseSocket,
        )
        motionStreamer = motion

        try {
            val projectionManager =
                getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = projectionManager.getMediaProjection(resultCode, resultData)
                ?: throw IllegalStateException("MediaProjection could not be created.")
            mediaProjection = projection

            val thread = HandlerThread("P3D1-Encoder").apply { start() }
            val handler = Handler(thread.looper)
            encoderThread = thread
            encoderHandler = handler

            projection.registerCallback(projectionCallback, handler)

            val (displayWidth, displayHeight, densityDpi) = readDisplayGeometry()
            val (outWidth, outHeight) = P3D1Protocol.computeOutputDimensions(
                sourceWidth = displayWidth,
                sourceHeight = displayHeight,
                requestedShortEdge = DEFAULT_SHORT_EDGE,
            )
            activeWidth = outWidth
            activeHeight = outHeight
            activeShortEdge = minOf(outWidth, outHeight)

            val codec = createLowLatencyAvcEncoder(outWidth, outHeight)
            mediaCodec = codec
            codec.setCallback(createCodecCallback(), handler)
            val surface = codec.createInputSurface()
            inputSurface = surface
            codec.start()

            virtualDisplay = projection.createVirtualDisplay(
                "Phone3DStudio",
                outWidth,
                outHeight,
                densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                surface,
                null,
                handler,
            )

            poseSocket.start()
            frameSocket.start()
            motion.start()
            startStatusReporter()

            MirrorStatusBus.update {
                it.copy(
                    streaming = true,
                    captureState = "streaming",
                    errorMessage = null,
                )
            }
        } catch (error: Exception) {
            stopMirroring(errorMessage = error.message ?: "Failed to start screen capture.")
            stopSelf()
        }
    }

    private fun createLowLatencyAvcEncoder(width: Int, height: Int): MediaCodec {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
            setInteger(
                MediaFormat.KEY_COLOR_FORMAT,
                MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
            )
            setInteger(MediaFormat.KEY_BIT_RATE, TARGET_BITRATE_BPS)
            setInteger(MediaFormat.KEY_FRAME_RATE, TARGET_FPS)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, KEYFRAME_INTERVAL_SECONDS)
            setInteger(MediaFormat.KEY_LATENCY, 1)
            setInteger(MediaFormat.KEY_PRIORITY, 0)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                setInteger(MediaFormat.KEY_LOW_LATENCY, 1)
            }
        }

        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        } catch (_: Exception) {
            // Fall back without optional vendor low-latency keys if an OEM encoder rejects them.
            val fallbackFormat = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height).apply {
                setInteger(
                    MediaFormat.KEY_COLOR_FORMAT,
                    MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface,
                )
                setInteger(MediaFormat.KEY_BIT_RATE, TARGET_BITRATE_BPS)
                setInteger(MediaFormat.KEY_FRAME_RATE, TARGET_FPS)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, KEYFRAME_INTERVAL_SECONDS)
            }
            codec.configure(fallbackFormat, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        }
        return codec
    }

    private fun createCodecCallback(): MediaCodec.Callback = object : MediaCodec.Callback() {
        override fun onInputBufferAvailable(codec: MediaCodec, index: Int) = Unit

        override fun onOutputBufferAvailable(
            codec: MediaCodec,
            index: Int,
            info: MediaCodec.BufferInfo,
        ) {
            if (!active.get()) {
                runCatching { codec.releaseOutputBuffer(index, false) }
                return
            }
            val callbackAtMs = System.currentTimeMillis()
            val nowMonoUs = System.nanoTime() / 1_000L

            val rawBytes = try {
                val buffer = codec.getOutputBuffer(index)
                if (buffer == null || info.size <= 0) {
                    null
                } else {
                    buffer.position(info.offset)
                    buffer.limit(info.offset + info.size)
                    ByteArray(info.size).also { buffer.get(it) }
                }
            } finally {
                runCatching { codec.releaseOutputBuffer(index, false) }
            } ?: return

            if ((info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                h264AnnexB.updateCodecConfig(rawBytes)
                return
            }

            capturedCount.incrementAndGet()
            submittedCount.incrementAndGet()
            encodedCount.incrementAndGet()

            val isKeyframeFlag = (info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME) != 0
            val (payload, isKeyframe) = h264AnnexB.preparePayload(rawBytes, isKeyframeFlag)
            val encodedAtMs = System.currentTimeMillis()

            val rawAgeMs = (nowMonoUs - info.presentationTimeUs) / 1_000.0
            val hasValidPts = info.presentationTimeUs > 0L && rawAgeMs in 0.0..1000.0
            val captureTimestampSource = if (hasValidPts) {
                P3D1Protocol.CAPTURE_TIMESTAMP_SOURCE
            } else {
                P3D1Protocol.CAPTURE_TIMESTAMP_FALLBACK
            }
            val captureSampleAgeMs = if (hasValidPts) rawAgeMs else null
            val captureAtMs = if (hasValidPts) {
                callbackAtMs - rawAgeMs.toLong()
            } else {
                callbackAtMs
            }

            val frameId = frameCounter.incrementAndGet()
            val clock = poseClient?.clockEstimate
            val metaJson = P3D1Protocol.buildFrameMetaJson(
                P3D1Protocol.FrameMeta(
                    producerSessionId = producerSessionId,
                    frameId = frameId,
                    timestampMs = captureAtMs,
                    captureAtMs = captureAtMs,
                    callbackAtMs = callbackAtMs,
                    encodeStartedAtMs = captureAtMs,
                    encodedAtMs = encodedAtMs,
                    width = activeWidth,
                    height = activeHeight,
                    payloadBytes = payload.size,
                    isKeyframe = isKeyframe,
                    decoderCodec = h264AnnexB.decoderCodec,
                    captureTimestampSource = captureTimestampSource,
                    captureTimestampValid = hasValidPts,
                    captureSampleAgeMs = captureSampleAgeMs,
                    captureStreamGeneration = captureGeneration,
                    clockOffsetMs = clock?.offsetMs,
                    clockRttMs = clock?.rttMs,
                ),
            )

            val sent = rawFrameSocket?.sendFrame(frameId, metaJson, payload) == true
            if (sent) {
                acceptedCount.incrementAndGet()
            } else {
                rejectedCount.incrementAndGet()
            }
        }

        override fun onError(codec: MediaCodec, e: MediaCodec.CodecException) {
            stopMirroring(errorMessage = "H.264 encoder error: ${e.message}")
            stopSelf()
        }

        override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {
            format.getByteBuffer("csd-0")?.let { csd0 ->
                val dup = csd0.duplicate()
                val bytes = ByteArray(dup.remaining())
                dup.get(bytes)
                h264AnnexB.updateCodecConfig(bytes)
            }
            format.getByteBuffer("csd-1")?.let { csd1 ->
                val dup = csd1.duplicate()
                val bytes = ByteArray(dup.remaining())
                dup.get(bytes)
                h264AnnexB.updateCodecConfig(bytes)
            }
        }
    }

    private fun requestSyncFrame() {
        val handler = encoderHandler ?: return
        handler.post {
            if (!active.get()) return@post
            val codec = mediaCodec ?: return@post
            runCatching {
                val params = Bundle().apply {
                    putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0)
                }
                codec.setParameters(params)
            }
        }
    }

    private fun startStatusReporter() {
        statusScheduler?.shutdownNow()
        val scheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "P3D1-Status").apply { isDaemon = true }
        }
        statusScheduler = scheduler
        scheduler.scheduleAtFixedRate(
            { publishEncoderStatus() },
            1_000L,
            1_000L,
            TimeUnit.MILLISECONDS,
        )
    }

    private fun publishEncoderStatus() {
        if (!active.get()) return
        val nowMs = System.currentTimeMillis()
        val accepted = acceptedCount.get()
        val prevAccepted = lastStatusAccepted.getAndSet(accepted)
        val prevMs = lastStatusTimestampMs.getAndSet(nowMs)
        val elapsedSec = ((nowMs - prevMs).coerceAtLeast(1L)) / 1_000.0
        val fps = (accepted - prevAccepted).coerceAtLeast(0L) / elapsedSec

        MirrorStatusBus.update {
            it.copy(
                fps = fps,
                lastAckMs = rawFrameSocket?.lastAckMs ?: it.lastAckMs,
            )
        }

        val statusJson = P3D1Protocol.buildEncoderStatusJson(
            P3D1Protocol.EncoderStatus(
                producerSessionId = producerSessionId,
                timestampMs = nowMs,
                captureState = "streaming",
                captured = capturedCount.get(),
                submitted = submittedCount.get(),
                encoded = encodedCount.get(),
                accepted = accepted,
                rejected = rejectedCount.get(),
                targetFps = TARGET_FPS,
                captureShortEdgeRequested = DEFAULT_SHORT_EDGE,
                captureShortEdgeActive = activeShortEdge,
                captureWidthActive = activeWidth,
                captureHeightActive = activeHeight,
                captureStreamGeneration = captureGeneration,
                thermalState = currentThermalState(),
                frameAckWindow = rawFrameSocket?.frameAckWindowCapacity
                    ?: BoundedFrameWindow.DEFAULT_CAPACITY,
            ),
        )
        poseClient?.sendControl(statusJson)
    }

    private fun currentThermalState(): String {
        val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return "nominal"
        return when (powerManager.currentThermalStatus) {
            PowerManager.THERMAL_STATUS_NONE,
            PowerManager.THERMAL_STATUS_LIGHT,
            -> "nominal"

            PowerManager.THERMAL_STATUS_MODERATE -> "fair"
            PowerManager.THERMAL_STATUS_SEVERE -> "serious"
            PowerManager.THERMAL_STATUS_CRITICAL,
            PowerManager.THERMAL_STATUS_EMERGENCY,
            PowerManager.THERMAL_STATUS_SHUTDOWN,
            -> "critical"

            else -> "nominal"
        }
    }

    private fun readDisplayGeometry(): Triple<Int, Int, Int> {
        val windowManager = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        val densityDpi = resources.displayMetrics.densityDpi.coerceAtLeast(DisplayMetrics.DENSITY_DEFAULT)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val bounds = windowManager.currentWindowMetrics.bounds
            Triple(bounds.width().coerceAtLeast(2), bounds.height().coerceAtLeast(2), densityDpi)
        } else {
            val metrics = DisplayMetrics()
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay.getRealMetrics(metrics)
            Triple(metrics.widthPixels.coerceAtLeast(2), metrics.heightPixels.coerceAtLeast(2), densityDpi)
        }
    }

    private fun stopMirroring(errorMessage: String?) {
        val wasActive = active.getAndSet(false)
        statusScheduler?.shutdownNow()
        statusScheduler = null

        motionStreamer?.stop()
        motionStreamer = null

        runCatching { virtualDisplay?.release() }
        virtualDisplay = null

        runCatching { mediaCodec?.stop() }
        runCatching { mediaCodec?.release() }
        mediaCodec = null

        runCatching { inputSurface?.release() }
        inputSurface = null

        mediaProjection?.let { projection ->
            runCatching { projection.unregisterCallback(projectionCallback) }
            runCatching { projection.stop() }
        }
        mediaProjection = null

        encoderHandler?.removeCallbacksAndMessages(null)
        encoderThread?.quitSafely()
        encoderThread = null
        encoderHandler = null

        rawFrameSocket?.stop()
        rawFrameSocket = null

        poseClient?.stop()
        poseClient = null

        webPlayRoomSession?.stop()
        webPlayRoomSession = null

        if (wasActive || errorMessage != null) {
            MirrorStatusBus.update {
                it.copy(
                    streaming = false,
                    captureState = if (errorMessage != null) "failed" else "idle",
                    videoState = RawFrameSocket.ConnectionState.IDLE,
                    poseState = PoseWebSocketClient.ConnectionState.IDLE,
                    fps = 0.0,
                    errorMessage = errorMessage,
                )
            }
        }
    }

    private fun ensureNotificationChannel() {
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            NOTIFICATION_CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        )
        manager.createNotificationChannel(channel)
    }

    private fun buildNotification(bridgeUrl: String): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stopIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, ScreenMirrorService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(bridgeUrl)
            .setOngoing(true)
            .setContentIntent(openIntent)
            .addAction(0, getString(R.string.action_stop_sharing), stopIntent)
            .build()
    }

    companion object {
        const val ACTION_START = "com.phone3dui.studio.action.START"
        const val ACTION_STOP = "com.phone3dui.studio.action.STOP"
        const val EXTRA_BRIDGE_URL = "extra_bridge_url"
        const val EXTRA_TARGET_INPUT = "extra_target_input"
        const val EXTRA_RESULT_CODE = "extra_result_code"
        const val EXTRA_RESULT_DATA = "extra_result_data"

        private const val NOTIFICATION_CHANNEL_ID = "screen_mirror"
        private const val NOTIFICATION_ID = 4320
        private const val DEFAULT_SHORT_EDGE = 960
        private const val TARGET_BITRATE_BPS = 10_000_000
        private const val TARGET_FPS = 60
        private const val KEYFRAME_INTERVAL_SECONDS = 8
    }
}
