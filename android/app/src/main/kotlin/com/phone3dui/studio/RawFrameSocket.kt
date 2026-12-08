package com.phone3dui.studio

import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.DataInputStream
import java.io.EOFException
import java.net.InetSocketAddress
import java.net.Socket
import java.nio.charset.StandardCharsets
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Dedicated raw TCP client for `P3D1` H.264 frames (`port = wsPort + 1`) and
 * length-prefixed JSON control replies (`frame-ack`, `request-keyframe`).
 */
class RawFrameSocket(
    private val host: String,
    private val port: Int,
    private val onStateChange: (ConnectionState) -> Unit = {},
    private val onKeyframeRequested: () -> Unit = {},
    private val onFrameAcknowledged: (frameId: Long, ackMs: Long) -> Unit = { _, _ -> },
    private val monotonicMs: () -> Long = { System.nanoTime() / 1_000_000L },
    private val window: BoundedFrameWindow = BoundedFrameWindow(),
) {
    enum class ConnectionState {
        IDLE,
        CONNECTING,
        CONNECTED,
        RECONNECTING,
    }

    private val running = AtomicBoolean(false)
    private val connected = AtomicBoolean(false)
    private val state = AtomicReference(ConnectionState.IDLE)
    private val activeSocket = AtomicReference<Socket?>(null)
    private val activeOutput = AtomicReference<BufferedOutputStream?>(null)
    private val windowLock = Any()

    private val writeExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "P3D1-RawFrame-Write").apply { isDaemon = true }
    }
    private var ioThread: Thread? = null

    private val lastAckMsValue = AtomicLong(-1L)

    val connectionState: ConnectionState
        get() = state.get()

    val lastAckMs: Long?
        get() = lastAckMsValue.get().takeIf { it >= 0L }

    val frameAckWindowCapacity: Int
        get() = window.capacity

    fun start() {
        if (!running.compareAndSet(false, true)) return
        updateState(ConnectionState.CONNECTING)
        ioThread = Thread({ runLoop() }, "P3D1-RawFrame-IO").apply {
            isDaemon = true
            start()
        }
    }

    fun stop() {
        if (!running.compareAndSet(true, false)) return
        connected.set(false)
        closeActiveSocket()
        synchronized(windowLock) {
            window.clear()
        }
        ioThread?.interrupt()
        ioThread = null
        writeExecutor.shutdownNow()
        updateState(ConnectionState.IDLE)
    }

    /**
     * Enforces the bounded in-flight frame window and queues a length-prefixed
     * `P3D1` record onto the dedicated TCP write thread. Returns `false` if the
     * socket is disconnected or the admission window is full (freshness-first drop).
     */
    fun sendFrame(frameId: Long, metadataJson: String, h264Payload: ByteArray): Boolean {
        if (!connected.get() || !running.get()) return false
        val nowMs = monotonicMs()
        val admitted = synchronized(windowLock) {
            window.evictStale(nowMs)
            window.admit(frameId = frameId, bytes = h264Payload.size, nowMs = nowMs) != null
        }
        if (!admitted) return false

        val record = try {
            P3D1Protocol.encodeRawTcpRecord(metadataJson, h264Payload)
        } catch (_: IllegalArgumentException) {
            synchronized(windowLock) { window.acknowledge(frameId, monotonicMs()) }
            return false
        }

        val currentSocket = activeSocket.get()
        val currentOutput = activeOutput.get()
        if (currentSocket == null || currentOutput == null || !connected.get()) {
            synchronized(windowLock) { window.acknowledge(frameId, monotonicMs()) }
            return false
        }

        try {
            writeExecutor.execute {
                writeRecord(currentSocket, currentOutput, record)
            }
            return true
        } catch (_: Exception) {
            synchronized(windowLock) { window.acknowledge(frameId, monotonicMs()) }
            return false
        }
    }

    /**
     * Releases an exact `frameId` from the in-flight window. Invoked both by the
     * primary raw TCP reverse path and by the fallback pose WebSocket path.
     */
    fun acknowledgeFrame(frameId: Long) {
        val ack = synchronized(windowLock) {
            window.acknowledge(frameId, monotonicMs())
        } ?: return
        lastAckMsValue.set(ack.rttMs)
        onFrameAcknowledged(ack.frameId, ack.rttMs)
    }

    private fun writeRecord(socket: Socket, output: BufferedOutputStream, record: ByteArray) {
        if (!running.get() || activeSocket.get() !== socket) return
        try {
            output.write(record)
            output.flush()
        } catch (_: Exception) {
            if (activeSocket.get() === socket) {
                closeSocketQuietly(socket)
            }
        }
    }

    private fun runLoop() {
        var backoffMs = INITIAL_RECONNECT_MS
        while (running.get()) {
            var socket: Socket? = null
            try {
                updateState(
                    if (backoffMs == INITIAL_RECONNECT_MS) {
                        ConnectionState.CONNECTING
                    } else {
                        ConnectionState.RECONNECTING
                    },
                )
                val created = Socket()
                socket = created
                created.tcpNoDelay = true
                created.keepAlive = true
                runCatching { created.trafficClass = WMM_VIDEO_TRAFFIC_CLASS }
                created.connect(InetSocketAddress(host, port), CONNECT_TIMEOUT_MS)

                if (!running.get()) {
                    closeSocketQuietly(created)
                    return
                }

                val output = BufferedOutputStream(created.getOutputStream(), WRITE_BUFFER_BYTES)
                val input = DataInputStream(BufferedInputStream(created.getInputStream()))
                synchronized(windowLock) {
                    window.clear()
                }
                activeSocket.set(created)
                activeOutput.set(output)
                connected.set(true)
                backoffMs = INITIAL_RECONNECT_MS
                updateState(ConnectionState.CONNECTED)
                // Force an immediate keyframe on every fresh TCP connection.
                onKeyframeRequested()

                readControlLoop(input)
            } catch (_: EOFException) {
                // Bridge closed the socket; reconnect if still active.
            } catch (_: Exception) {
                // Socket error or timeout; reconnect if still active.
            } finally {
                connected.set(false)
                if (socket != null) {
                    activeSocket.compareAndSet(socket, null)
                    activeOutput.set(null)
                    closeSocketQuietly(socket)
                }
                synchronized(windowLock) {
                    window.clear()
                }
            }

            if (!running.get()) break
            updateState(ConnectionState.RECONNECTING)
            try {
                Thread.sleep(backoffMs)
            } catch (_: InterruptedException) {
                break
            }
            backoffMs = (backoffMs * 2L).coerceAtMost(MAX_RECONNECT_MS)
        }
        updateState(ConnectionState.IDLE)
    }

    private fun readControlLoop(input: DataInputStream) {
        while (running.get() && connected.get()) {
            val length = input.readInt()
            if (length <= 0 || length > MAX_CONTROL_BYTES) {
                throw IllegalStateException("Invalid control record length: $length")
            }
            val bytes = ByteArray(length)
            input.readFully(bytes)
            val text = String(bytes, StandardCharsets.UTF_8)
            when (val control = P3D1Protocol.parseIncomingControl(text)) {
                is P3D1Protocol.IncomingControl.FrameAck -> acknowledgeFrame(control.frameId)
                is P3D1Protocol.IncomingControl.RequestKeyframe -> onKeyframeRequested()
                else -> Unit
            }
        }
    }

    private fun updateState(next: ConnectionState) {
        if (state.getAndSet(next) != next) {
            onStateChange(next)
        }
    }

    private fun closeActiveSocket() {
        val socket = activeSocket.getAndSet(null)
        activeOutput.set(null)
        if (socket != null) {
            closeSocketQuietly(socket)
        }
    }

    private fun closeSocketQuietly(socket: Socket) {
        runCatching { socket.close() }
    }

    companion object {
        private const val WMM_VIDEO_TRAFFIC_CLASS = 0x80
        private const val CONNECT_TIMEOUT_MS = 5_000
        private const val WRITE_BUFFER_BYTES = 256 * 1024
        private const val MAX_CONTROL_BYTES = 256 * 1024
        private const val INITIAL_RECONNECT_MS = 300L
        private const val MAX_RECONNECT_MS = 2_000L
    }
}
