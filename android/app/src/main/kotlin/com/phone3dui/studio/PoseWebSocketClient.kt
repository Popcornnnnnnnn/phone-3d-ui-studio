package com.phone3dui.studio

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * OkHttp WebSocket client for the `phone-pose` control & motion channel.
 * - Sends `phone-identity` (`deviceModel: "Android"`) immediately on open.
 * - Runs periodic `clock-sync` v2 rounds using `ClockSyncEstimator`.
 * - Coalesces outbound `pose` messages with latest-wins semantics so stale
 *   samples never accumulate in a backlog.
 * - Forwards incoming `frame-ack` (fallback path), `request-keyframe`, and
 *   `pose-mode` control packets.
 */
class PoseWebSocketClient(
    private val endpoint: BridgeEndpoint,
    private val producerSessionId: String,
    private val deviceModel: String = P3D1Protocol.DEFAULT_DEVICE_MODEL,
    private val onStateChange: (ConnectionState) -> Unit = {},
    private val onFallbackFrameAck: (frameId: Long) -> Unit = {},
    private val onKeyframeRequested: () -> Unit = {},
    private val onPoseModeChanged: (mode: String, requestedHz: Double?) -> Unit = { _, _ -> },
    private val wallClockMs: () -> Double = { System.currentTimeMillis().toDouble() },
    private val monotonicClockMs: () -> Double = { System.nanoTime() / 1_000_000.0 },
) {
    enum class ConnectionState {
        IDLE,
        CONNECTING,
        CONNECTED,
        RECONNECTING,
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(5, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(15, TimeUnit.SECONDS)
        .build()

    private val scheduler = Executors.newSingleThreadScheduledExecutor { runnable ->
        Thread(runnable, "P3D1-Pose-WS").apply { isDaemon = true }
    }

    private val running = AtomicBoolean(false)
    private val state = AtomicReference(ConnectionState.IDLE)
    private val activeSocket = AtomicReference<WebSocket?>(null)
    private val pendingPose = AtomicReference<String?>(null)
    private val poseDrainScheduled = AtomicBoolean(false)
    private val connectionGeneration = AtomicLong(0L)
    private val clockRoundId = AtomicLong(0L)
    private val clockLock = Any()
    private val clockSync = ClockSyncEstimator()

    private var clockPeriodicTask: ScheduledFuture<*>? = null
    private var reconnectTask: ScheduledFuture<*>? = null

    val connectionState: ConnectionState
        get() = state.get()

    val clockEstimate: ClockSyncEstimator.Estimate?
        get() = synchronized(clockLock) { clockSync.currentEstimate }

    fun start() {
        if (!running.compareAndSet(false, true)) return
        scheduler.execute { openSocket(isReconnect = false) }
    }

    fun stop() {
        if (!running.compareAndSet(true, false)) return
        connectionGeneration.incrementAndGet()
        pendingPose.set(null)
        poseDrainScheduled.set(false)
        clockPeriodicTask?.cancel(false)
        clockPeriodicTask = null
        reconnectTask?.cancel(false)
        reconnectTask = null
        val ws = activeSocket.getAndSet(null)
        ws?.close(1000, "stopped")
        synchronized(clockLock) { clockSync.reset() }
        updateState(ConnectionState.IDLE)
        scheduler.shutdownNow()
        client.dispatcher.executorService.shutdown()
        client.connectionPool.evictAll()
    }

    /**
     * Coalesces pose packets with latest-wins semantics so a slow network
     * never builds up a multi-second orientation backlog.
     */
    fun sendPose(poseJson: String) {
        if (!running.get() || activeSocket.get() == null) return
        pendingPose.set(poseJson)
        if (poseDrainScheduled.compareAndSet(false, true)) {
            runCatching {
                scheduler.execute { drainLatestPose() }
            }.onFailure {
                poseDrainScheduled.set(false)
            }
        }
    }

    /**
     * Sends ordered control/telemetry JSON (`phone-identity`, `encoder-status`,
     * `clock-sync`) without being overwritten by pose coalescing.
     */
    fun sendControl(controlJson: String) {
        if (!running.get()) return
        runCatching {
            scheduler.execute {
                val ws = activeSocket.get() ?: return@execute
                ws.send(controlJson)
            }
        }
    }

    private fun drainLatestPose() {
        poseDrainScheduled.set(false)
        if (!running.get()) return
        val ws = activeSocket.get() ?: return
        val payload = pendingPose.getAndSet(null) ?: return
        if (ws.queueSize() > MAX_WEBSOCKET_QUEUE_BYTES) {
            return
        }
        ws.send(payload)
        if (pendingPose.get() != null && poseDrainScheduled.compareAndSet(false, true)) {
            runCatching { scheduler.execute { drainLatestPose() } }
                .onFailure { poseDrainScheduled.set(false) }
        }
    }

    private fun openSocket(isReconnect: Boolean) {
        if (!running.get()) return
        val generation = connectionGeneration.incrementAndGet()
        updateState(if (isReconnect) ConnectionState.RECONNECTING else ConnectionState.CONNECTING)

        val url = endpoint.poseWebSocketUrl(
            deviceModel = deviceModel,
            producerSessionId = producerSessionId,
            captureSource = P3D1Protocol.CAPTURE_SOURCE,
        )
        val request = Request.Builder().url(url).build()
        client.newWebSocket(
            request,
            object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    if (!running.get() || connectionGeneration.get() != generation) {
                        webSocket.close(1000, "stale")
                        return
                    }
                    activeSocket.set(webSocket)
                    updateState(ConnectionState.CONNECTED)
                    webSocket.send(P3D1Protocol.buildPhoneIdentityJson(deviceModel))
                    startClockSyncLoop(generation)
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    if (!running.get() || connectionGeneration.get() != generation) return
                    when (val control = P3D1Protocol.parseIncomingControl(text)) {
                        is P3D1Protocol.IncomingControl.FrameAck -> onFallbackFrameAck(control.frameId)
                        is P3D1Protocol.IncomingControl.RequestKeyframe -> onKeyframeRequested()
                        is P3D1Protocol.IncomingControl.PoseMode ->
                            onPoseModeChanged(control.mode, control.requestedHz)
                        is P3D1Protocol.IncomingControl.ClockSyncReply -> {
                            synchronized(clockLock) {
                                clockSync.handleReply(
                                    reply = control,
                                    nowWallMs = wallClockMs(),
                                    nowMonoMs = monotonicClockMs(),
                                )
                            }
                        }

                        null -> Unit
                    }
                }

                override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                    webSocket.close(1000, null)
                }

                override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                    handleDisconnect(generation, webSocket)
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    handleDisconnect(generation, webSocket)
                }
            },
        )
    }

    private fun startClockSyncLoop(generation: Long) {
        clockPeriodicTask?.cancel(false)
        clockPeriodicTask = runCatching {
            scheduler.scheduleAtFixedRate(
                { runClockSyncRound(generation) },
                0L,
                CLOCK_SYNC_INTERVAL_MS,
                TimeUnit.MILLISECONDS,
            )
        }.getOrNull()
    }

    private fun runClockSyncRound(generation: Long) {
        if (!running.get() || connectionGeneration.get() != generation) return
        val roundId = clockRoundId.incrementAndGet()
        synchronized(clockLock) { clockSync.beginRound(roundId) }

        for (sampleIndex in 0 until CLOCK_SYNC_BURST_COUNT) {
            val delayMs = sampleIndex * CLOCK_SYNC_SAMPLE_SPACING_MS
            runCatching {
                scheduler.schedule(
                    {
                        if (!running.get() || connectionGeneration.get() != generation) return@schedule
                        val ws = activeSocket.get() ?: return@schedule
                        val requestJson = synchronized(clockLock) {
                            clockSync.createRequest(
                                roundId = roundId,
                                nowWallMs = wallClockMs(),
                                nowMonoMs = monotonicClockMs(),
                            ).second
                        }
                        ws.send(requestJson)
                    },
                    delayMs,
                    TimeUnit.MILLISECONDS,
                )
            }
        }

        val finishDelayMs = (CLOCK_SYNC_BURST_COUNT - 1) * CLOCK_SYNC_SAMPLE_SPACING_MS + CLOCK_SYNC_GRACE_MS
        runCatching {
            scheduler.schedule(
                {
                    if (!running.get() || connectionGeneration.get() != generation) return@schedule
                    synchronized(clockLock) { clockSync.finishRound(roundId) }
                },
                finishDelayMs,
                TimeUnit.MILLISECONDS,
            )
        }
    }

    private fun handleDisconnect(generation: Long, webSocket: WebSocket) {
        if (connectionGeneration.get() != generation) return
        activeSocket.compareAndSet(webSocket, null)
        clockPeriodicTask?.cancel(false)
        clockPeriodicTask = null
        if (!running.get()) {
            updateState(ConnectionState.IDLE)
            return
        }
        updateState(ConnectionState.RECONNECTING)
        reconnectTask?.cancel(false)
        reconnectTask = runCatching {
            scheduler.schedule(
                { openSocket(isReconnect = true) },
                RECONNECT_DELAY_MS,
                TimeUnit.MILLISECONDS,
            )
        }.getOrNull()
    }

    private fun updateState(next: ConnectionState) {
        if (state.getAndSet(next) != next) {
            onStateChange(next)
        }
    }

    companion object {
        private const val CLOCK_SYNC_INTERVAL_MS = 15_000L
        private const val CLOCK_SYNC_BURST_COUNT = 3
        private const val CLOCK_SYNC_SAMPLE_SPACING_MS = 120L
        private const val CLOCK_SYNC_GRACE_MS = 600L
        private const val RECONNECT_DELAY_MS = 1_000L
        private const val MAX_WEBSOCKET_QUEUE_BYTES = 128L * 1024L
    }
}
