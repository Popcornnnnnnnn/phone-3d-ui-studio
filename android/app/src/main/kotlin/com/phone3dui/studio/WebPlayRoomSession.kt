package com.phone3dui.studio

import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjection
import android.os.Build
import android.util.DisplayMetrics
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.DefaultVideoEncoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.RtpParameters
import org.webrtc.RtpSender
import org.webrtc.RtpTransceiver
import org.webrtc.ScreenCapturerAndroid
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceTextureHelper
import org.webrtc.VideoSource
import org.webrtc.VideoTrack
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Zero-PC-install L1 Room WebRTC P2P session:
 * - Connects signaling WebSocket to `/api/room/<CODE>?role=phone`.
 * - Stops auto-reconnect cleanly on close code `4001` (`Replaced by new connection`).
 * - Answers desktop `recvonly` offers with `ScreenCapturerAndroid` (`MediaProjection`)
 *   encoded via `DefaultVideoEncoderFactory` and sends 60 Hz calibrated `web-pose`
 *   over the unordered `'phone3d-pose'` DataChannel (falling back to `'phone3d'` or WS).
 */
class WebPlayRoomSession(
    private val context: Context,
    private val target: PairingTarget.WebPlayRoom,
    private val resultData: Intent,
    private val captureWidth: Int,
    private val captureHeight: Int,
    private val screenWidthDp: Int,
    private val screenHeightDp: Int,
    private val densityDpi: Double,
    private val onStateChange: (StateSnapshot) -> Unit,
) {
    data class StateSnapshot(
        val status: String,
        val videoState: RawFrameSocket.ConnectionState,
        val poseState: PoseWebSocketClient.ConnectionState,
        val errorMessage: String? = null,
    )

    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(15, TimeUnit.SECONDS)
        .build()

    private val executor = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, EXECUTOR_THREAD_NAME).apply { isDaemon = true }
    }

    private val active = AtomicBoolean(false)
    private val generation = AtomicLong(0L)
    private val poseSeq = AtomicLong(0L)
    private val replaced = AtomicBoolean(false)

    private var activeSocket: WebSocket? = null
    private var reconnectFuture: ScheduledFuture<*>? = null
    private var retryAttempt = 0
    private var peerConnected = false

    private var eglBase: EglBase? = null
    private var peerConnectionFactory: PeerConnectionFactory? = null
    private var surfaceTextureHelper: SurfaceTextureHelper? = null
    private var screenCapturer: ScreenCapturerAndroid? = null
    private var videoSource: VideoSource? = null
    private var videoTrack: VideoTrack? = null

    private var peerConnection: PeerConnection? = null
    private var reliableChannel: DataChannel? = null
    private var poseChannel: DataChannel? = null
    private var hasRemoteDescription = false
    private val pendingRemoteIce = mutableListOf<IceCandidate>()
    private var iceConnected = false

    private val poseLock = Any()
    private var calibrationYaw: FloatArray? = null
    private var lastPoseSentNano = 0L

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            executor.execute {
                if (!active.get()) return@execute
                onStateChange(
                    StateSnapshot(
                        status = "stopped",
                        videoState = RawFrameSocket.ConnectionState.IDLE,
                        poseState = PoseWebSocketClient.ConnectionState.IDLE,
                    ),
                )
            }
        }
    }

    fun start() {
        if (!active.compareAndSet(false, true)) return
        replaced.set(false)
        executor.execute {
            runCatching {
                initializeWebRtcCapture()
                publishState("connecting")
                openSocket(isReconnect = false)
            }.onFailure { error ->
                publishState(
                    status = "failed",
                    errorMessage = error.message ?: "Failed to start WebRTC room session.",
                )
            }
        }
    }

    fun stop() {
        if (!active.compareAndSet(true, false)) return
        generation.incrementAndGet()
        reconnectFuture?.cancel(false)
        reconnectFuture = null
        val cleanup = {
            teardownPeerLocked()
            runCatching { activeSocket?.close(1000, "stopped") }
            activeSocket = null
            runCatching { screenCapturer?.stopCapture() }
            runCatching { screenCapturer?.dispose() }
            screenCapturer = null
            runCatching { videoTrack?.dispose() }
            videoTrack = null
            runCatching { videoSource?.dispose() }
            videoSource = null
            runCatching { surfaceTextureHelper?.dispose() }
            surfaceTextureHelper = null
            runCatching { peerConnectionFactory?.dispose() }
            peerConnectionFactory = null
            runCatching { eglBase?.release() }
            eglBase = null
            synchronized(poseLock) { calibrationYaw = null }
            client.dispatcher.executorService.shutdown()
            client.connectionPool.evictAll()
        }
        if (Thread.currentThread().name == EXECUTOR_THREAD_NAME) {
            runCatching { cleanup() }
        } else {
            runCatching { executor.execute(cleanup) }
        }
        executor.shutdown()
    }

    fun onSensorQuaternion(rawSensorQuat: FloatArray) {
        if (!active.get() || !peerConnected) return
        val nowNs = System.nanoTime()
        val worldBody = WebPlayPoseMath.sensorToWorldBody(rawSensorQuat)
        val calibrated = synchronized(poseLock) {
            if (nowNs - lastPoseSentNano < POSE_INTERVAL_NS) return
            lastPoseSentNano = nowNs
            val cal = calibrationYaw ?: WebPlayPoseMath.calibrateTabletopYaw(worldBody).also {
                calibrationYaw = it
            }
            WebPlayPoseMath.applyTabletopYaw(worldBody, cal)
        }
        val seq = poseSeq.incrementAndGet()
        val json = WebPlayRoomProtocol.buildWebPoseJson(
            seq = seq,
            sentAtMs = System.currentTimeMillis(),
            quaternion = calibrated,
        )
        runCatching {
            executor.execute {
                if (!active.get() || !peerConnected) return@execute
                sendGamePayload(json, droppable = true)
            }
        }
    }

    private fun initializeWebRtcCapture() {
        ensureFactoryInitialized(context.applicationContext)
        val egl = EglBase.create()
        eglBase = egl
        val encoderFactory = DefaultVideoEncoderFactory(egl.eglBaseContext, true, true)
        val decoderFactory = DefaultVideoDecoderFactory(egl.eglBaseContext)
        val factory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(encoderFactory)
            .setVideoDecoderFactory(decoderFactory)
            .createPeerConnectionFactory()
        peerConnectionFactory = factory

        val helper = SurfaceTextureHelper.create("P3D1-Room-Capture", egl.eglBaseContext)
        surfaceTextureHelper = helper
        val capturer = ScreenCapturerAndroid(resultData, projectionCallback)
        screenCapturer = capturer
        val source = factory.createVideoSource(capturer.isScreencast)
        videoSource = source
        capturer.initialize(helper, context.applicationContext, source.capturerObserver)
        capturer.startCapture(captureWidth, captureHeight, TARGET_FPS)
        videoTrack = factory.createVideoTrack("android-screen", source)
    }

    private fun openSocket(isReconnect: Boolean) {
        if (!active.get() || replaced.get()) return
        val gen = generation.incrementAndGet()
        val request = Request.Builder().url(target.signalingWsUrl).build()
        client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    executor.execute {
                        if (!active.get() || generation.get() != gen) {
                            webSocket.close(1000, "stale")
                            return@execute
                        }
                        activeSocket = webSocket
                        retryAttempt = 0
                        publishState(if (isReconnect) "reconnecting" else "waiting")
                    }
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    executor.execute {
                        if (!active.get() || activeSocket !== webSocket || generation.get() != gen) return@execute
                        handleSignalText(text)
                    }
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(1000, null)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    executor.execute {
                        handleSocketClosed(webSocket, gen, code, reason)
                    }
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    executor.execute {
                        handleSocketClosed(webSocket, gen, 1006, t.message.orEmpty())
                    }
                }
            },
        )
    }

    private fun handleSocketClosed(webSocket: WebSocket, gen: Long, code: Int, reason: String) {
        if (generation.get() != gen || activeSocket !== webSocket) return
        activeSocket = null
        peerConnected = false
        teardownPeerLocked()
        if (!active.get()) return
        if (code == WebPlayRoomProtocol.ROOM_REPLACED_CLOSE_CODE) {
            replaced.set(true)
            reconnectFuture?.cancel(false)
            reconnectFuture = null
            publishState(
                status = "replaced",
                errorMessage = reason.ifBlank { "Replaced by another phone connection." },
            )
            return
        }
        publishState("reconnecting")
        val delayMs = minOf(800L * (1L shl minOf(retryAttempt++, 4)), 6_000L)
        reconnectFuture?.cancel(false)
        reconnectFuture = runCatching {
            executor.schedule({ openSocket(isReconnect = true) }, delayMs, TimeUnit.MILLISECONDS)
        }.getOrNull()
    }

    private fun handleSignalText(text: String) {
        when (val msg = WebPlayRoomProtocol.parseIncoming(text)) {
            is WebPlayRoomProtocol.IncomingMessage.RoomJoined -> {
                teardownPeerLocked()
                peerConnected = msg.peerConnected
                publishState(if (msg.peerConnected) "paired-relay" else "waiting-peer")
                if (msg.peerConnected) sendDeviceInfo()
            }

            is WebPlayRoomProtocol.IncomingMessage.PeerJoined -> {
                teardownPeerLocked()
                peerConnected = true
                publishState("paired-relay")
                sendDeviceInfo()
            }

            is WebPlayRoomProtocol.IncomingMessage.PeerLeft -> {
                teardownPeerLocked()
                peerConnected = false
                publishState("waiting-peer")
            }

            is WebPlayRoomProtocol.IncomingMessage.RtcOffer -> {
                acceptOffer(msg.sdp)
            }

            is WebPlayRoomProtocol.IncomingMessage.RtcIce -> {
                val candidate = IceCandidate(
                    msg.candidate.sdpMid ?: "",
                    msg.candidate.sdpMLineIndex ?: 0,
                    msg.candidate.candidate,
                )
                val pc = peerConnection
                if (pc != null && hasRemoteDescription) {
                    pc.addIceCandidate(candidate)
                } else if (pendingRemoteIce.size < MAX_PENDING_ICE) {
                    pendingRemoteIce.add(candidate)
                }
            }

            is WebPlayRoomProtocol.IncomingMessage.Ping -> {
                sendSignal(WebPlayRoomProtocol.buildPongJson(msg.atMs))
            }

            is WebPlayRoomProtocol.IncomingMessage.RoomError -> {
                publishState(
                    status = "error",
                    errorMessage = msg.message.ifBlank { msg.code },
                )
            }

            null -> Unit
        }
    }

    private fun acceptOffer(sdp: String) {
        teardownPeerLocked()
        val factory = peerConnectionFactory ?: return
        val iceServers = listOf(
            PeerConnection.IceServer.builder("stun:stun.cloudflare.com:3478").createIceServer(),
            PeerConnection.IceServer.builder("stun:stun.l.google.com:19302").createIceServer(),
        )
        val config = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
            enableDscp = true
        }
        val pcHolder = AtomicReference<PeerConnection?>()
        val pc = factory.createPeerConnection(
            config,
            object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                    executor.execute {
                        if (peerConnection !== pcHolder.get()) return@execute
                        iceConnected = state == PeerConnection.IceConnectionState.CONNECTED ||
                            state == PeerConnection.IceConnectionState.COMPLETED
                        publishState(currentRoomStatus())
                    }
                }

                override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
                override fun onIceCandidate(candidate: IceCandidate) {
                    executor.execute {
                        if (peerConnection !== pcHolder.get()) return@execute
                        sendSignal(
                            WebPlayRoomProtocol.buildRtcIceJson(
                                WebPlayRoomProtocol.IceCandidatePayload(
                                    candidate = candidate.sdp,
                                    sdpMid = candidate.sdpMid,
                                    sdpMLineIndex = candidate.sdpMLineIndex,
                                ),
                            ),
                        )
                    }
                }

                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
                override fun onAddStream(stream: MediaStream) = Unit
                override fun onRemoveStream(stream: MediaStream) = Unit
                override fun onDataChannel(channel: DataChannel) {
                    executor.execute {
                        if (peerConnection !== pcHolder.get()) {
                            runCatching { channel.close() }
                            return@execute
                        }
                        bindDataChannel(channel)
                    }
                }

                override fun onRenegotiationNeeded() = Unit
            },
        ) ?: return
        pcHolder.set(pc)
        peerConnection = pc

        val offer = SessionDescription(SessionDescription.Type.OFFER, sdp)
        pc.setRemoteDescription(
            object : SimpleSdpObserver() {
                override fun onSetSuccess() {
                    executor.execute {
                        if (peerConnection !== pc) return@execute
                        hasRemoteDescription = true
                        for (ice in pendingRemoteIce) {
                            pc.addIceCandidate(ice)
                        }
                        pendingRemoteIce.clear()

                        attachOutgoingVideoTrack(pc)
                        pc.createAnswer(
                            object : SimpleSdpObserver() {
                                override fun onCreateSuccess(sdp: SessionDescription) {
                                    executor.execute {
                                        if (peerConnection !== pc) return@execute
                                        pc.setLocalDescription(
                                            object : SimpleSdpObserver() {
                                                override fun onSetSuccess() {
                                                    executor.execute {
                                                        if (peerConnection !== pc) return@execute
                                                        sendSignal(WebPlayRoomProtocol.buildRtcAnswerJson(sdp.description))
                                                    }
                                                }
                                            },
                                            sdp,
                                        )
                                    }
                                }
                            },
                            MediaConstraints(),
                        )
                    }
                }
            },
            offer,
        )
    }

    private fun attachOutgoingVideoTrack(pc: PeerConnection) {
        val track = videoTrack ?: return
        val existingVideoTransceiver = pc.transceivers.firstOrNull {
            it.mediaType == MediaStreamTrack.MediaType.MEDIA_TYPE_VIDEO && !it.isStopped
        }
        val sender: RtpSender? = if (existingVideoTransceiver != null) {
            existingVideoTransceiver.sender.setTrack(track, false)
            existingVideoTransceiver.setDirection(RtpTransceiver.RtpTransceiverDirection.SEND_ONLY)
            existingVideoTransceiver.sender
        } else {
            pc.addTrack(track, listOf("android-screen"))
        }
        sender?.let { rtpSender ->
            val params = rtpSender.parameters
            params.degradationPreference = RtpParameters.DegradationPreference.MAINTAIN_FRAMERATE
            for (encoding in params.encodings) {
                encoding.minBitrateBps = 1_500_000
                encoding.maxBitrateBps = MAX_WEBRTC_BITRATE_BPS
                encoding.maxFramerate = TARGET_FPS
                encoding.bitratePriority = 2.0
                encoding.networkPriority = 3
            }
            rtpSender.parameters = params
        }
    }

    private fun bindDataChannel(channel: DataChannel) {
        val isPoseChannel = channel.label() == WebPlayRoomProtocol.CHANNEL_POSE
        if (isPoseChannel) {
            poseChannel?.unregisterObserver()
            poseChannel = channel
        } else {
            reliableChannel?.unregisterObserver()
            reliableChannel = channel
        }
        channel.registerObserver(
            object : DataChannel.Observer {
                override fun onBufferedAmountChange(previousAmount: Long) = Unit
                override fun onStateChange() {
                    executor.execute {
                        if (isPoseChannel && poseChannel !== channel) return@execute
                        if (!isPoseChannel && reliableChannel !== channel) return@execute
                        if (channel.state() == DataChannel.State.OPEN) {
                            sendDeviceInfo()
                        }
                        publishState(currentRoomStatus())
                    }
                }

                override fun onMessage(buffer: DataChannel.Buffer) = Unit
            },
        )
        if (channel.state() == DataChannel.State.OPEN) {
            sendDeviceInfo()
            publishState(currentRoomStatus())
        }
    }

    private fun teardownPeerLocked() {
        hasRemoteDescription = false
        pendingRemoteIce.clear()
        iceConnected = false
        reliableChannel?.let { ch ->
            runCatching { ch.unregisterObserver() }
            runCatching { ch.close() }
        }
        reliableChannel = null
        poseChannel?.let { ch ->
            runCatching { ch.unregisterObserver() }
            runCatching { ch.close() }
        }
        poseChannel = null
        peerConnection?.let { pc ->
            runCatching { pc.close() }
            runCatching { pc.dispose() }
        }
        peerConnection = null
    }

    private fun sendDeviceInfo() {
        val json = WebPlayRoomProtocol.buildWebDeviceJson(
            screenWidthDp = screenWidthDp,
            screenHeightDp = screenHeightDp,
            dpr = densityDpi,
            modelHint = Build.MODEL,
        )
        sendGamePayload(json, droppable = false)
    }

    private fun sendGamePayload(json: String, droppable: Boolean) {
        val bytes = json.toByteArray(StandardCharsets.UTF_8)
        if (droppable) {
            val poseDc = poseChannel
            if (poseDc != null && poseDc.state() == DataChannel.State.OPEN) {
                if (poseDc.bufferedAmount() > MAX_DC_BUFFERED_BYTES) return
                poseDc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
                return
            }
        }
        val relDc = reliableChannel
        if (relDc != null && relDc.state() == DataChannel.State.OPEN) {
            if (droppable && relDc.bufferedAmount() > MAX_DC_BUFFERED_BYTES) return
            relDc.send(DataChannel.Buffer(ByteBuffer.wrap(bytes), false))
            return
        }
        val ws = activeSocket ?: return
        if (droppable && ws.queueSize() > MAX_WS_QUEUE_BYTES) return
        ws.send(json)
    }

    private fun sendSignal(json: String) {
        activeSocket?.send(json)
    }

    private fun hasOpenDataChannel(): Boolean =
        reliableChannel?.state() == DataChannel.State.OPEN ||
            poseChannel?.state() == DataChannel.State.OPEN

    private fun currentRoomStatus(): String =
        if (!peerConnected) {
            "waiting-peer"
        } else if (hasOpenDataChannel() || iceConnected) {
            "paired-p2p"
        } else {
            "paired-relay"
        }

    private fun publishState(status: String, errorMessage: String? = null) {
        val wsState = if (activeSocket != null) {
            PoseWebSocketClient.ConnectionState.CONNECTED
        } else if (status == "reconnecting") {
            PoseWebSocketClient.ConnectionState.RECONNECTING
        } else {
            PoseWebSocketClient.ConnectionState.CONNECTING
        }
        val videoState = if (iceConnected || hasOpenDataChannel()) {
            RawFrameSocket.ConnectionState.CONNECTED
        } else if (peerConnected) {
            RawFrameSocket.ConnectionState.CONNECTING
        } else {
            RawFrameSocket.ConnectionState.IDLE
        }
        onStateChange(
            StateSnapshot(
                status = status,
                videoState = videoState,
                poseState = wsState,
                errorMessage = errorMessage,
            ),
        )
    }

    private open class SimpleSdpObserver : SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription) = Unit
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = Unit
        override fun onSetFailure(error: String?) = Unit
    }

    companion object {
        private const val EXECUTOR_THREAD_NAME = "P3D1-Room-WebRTC"
        private const val TARGET_FPS = 60
        private const val MAX_WEBRTC_BITRATE_BPS = 6_000_000
        private const val POSE_INTERVAL_NS = 16_000_000L
        private const val MAX_PENDING_ICE = 64
        private const val MAX_DC_BUFFERED_BYTES = 4_096L
        private const val MAX_WS_QUEUE_BYTES = 16_384L

        private val factoryInitialized = AtomicBoolean(false)

        private fun ensureFactoryInitialized(appContext: Context) {
            if (!factoryInitialized.compareAndSet(false, true)) return
            PeerConnectionFactory.initialize(
                PeerConnectionFactory.InitializationOptions.builder(appContext)
                    .createInitializationOptions(),
            )
        }
    }
}
