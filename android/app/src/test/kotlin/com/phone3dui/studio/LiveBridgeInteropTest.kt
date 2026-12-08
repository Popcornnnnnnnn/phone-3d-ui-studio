package com.phone3dui.studio

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.DataInputStream
import java.io.DataOutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

class LiveBridgeInteropTest {

    @Test
    fun rawFrameSocketStreamsP3D1RecordsAndReceivesLengthPrefixedAcksAndKeyframeRequests() {
        val connectedLatch = CountDownLatch(1)
        val ackLatch = CountDownLatch(1)
        val keyframeRequests = AtomicInteger(0)
        val ackedFrameId = AtomicLong(-1L)
        val receivedMeta = arrayOfNulls<JSONObject>(1)
        val receivedPayload = arrayOfNulls<ByteArray>(1)
        val serverDoneLatch = CountDownLatch(1)

        val expectedPayload = byteArrayOf(
            0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x2A,
            0x00, 0x00, 0x00, 0x01, 0x68, 0xCE.toByte(), 0x3C, 0x80.toByte(),
            0x00, 0x00, 0x00, 0x01, 0x65, 0x88.toByte(), 0x84.toByte(),
        )

        ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
            val serverThread = Thread {
                server.accept().use { client ->
                    val input = DataInputStream(client.getInputStream())
                    val output = DataOutputStream(client.getOutputStream())

                    // Mirror live-bridge.mjs: send recovery request-keyframe on connect.
                    writeControl(output, """{"type":"request-keyframe","reason":"browser-backpressure"}""")

                    // Read one P3D1 record using exact live-bridge.mjs rawFrameServer framing.
                    val recordLength = input.readInt()
                    val record = ByteArray(recordLength)
                    input.readFully(record)

                    val bb = ByteBuffer.wrap(record).order(ByteOrder.BIG_ENDIAN)
                    val magic = ByteArray(4)
                    bb.get(magic)
                    assertArrayEquals("P3D1".toByteArray(StandardCharsets.US_ASCII), magic)

                    val metaLength = bb.int
                    val metaBytes = ByteArray(metaLength)
                    bb.get(metaBytes)
                    val payloadBytes = ByteArray(bb.remaining())
                    bb.get(payloadBytes)

                    val meta = JSONObject(String(metaBytes, StandardCharsets.UTF_8))
                    receivedMeta[0] = meta
                    receivedPayload[0] = payloadBytes

                    val frameId = meta.getLong("frameId")
                    writeControl(
                        output,
                        """{"type":"frame-ack","frameId":$frameId,"bridgeReceivedAtMs":1000,"bridgeAckIssuedAtMs":1001}""",
                    )
                    serverDoneLatch.countDown()
                    Thread.sleep(100)
                }
            }.apply { start() }

            val socket = RawFrameSocket(
                host = "127.0.0.1",
                port = server.localPort,
                onStateChange = { state ->
                    if (state == RawFrameSocket.ConnectionState.CONNECTED) {
                        connectedLatch.countDown()
                    }
                },
                onKeyframeRequested = {
                    keyframeRequests.incrementAndGet()
                },
                onFrameAcknowledged = { frameId, _ ->
                    ackedFrameId.set(frameId)
                    ackLatch.countDown()
                },
            )

            try {
                socket.start()
                assertTrue("RawFrameSocket failed to connect", connectedLatch.await(5, TimeUnit.SECONDS))

                val metaJson = P3D1Protocol.buildFrameMetaJson(
                    P3D1Protocol.FrameMeta(
                        producerSessionId = "interop-session",
                        frameId = 7L,
                        timestampMs = 1_700_000_000_000L,
                        captureAtMs = 1_700_000_000_000L,
                        callbackAtMs = 1_700_000_000_001L,
                        encodeStartedAtMs = 1_700_000_000_000L,
                        encodedAtMs = 1_700_000_000_002L,
                        width = 960,
                        height = 2134,
                        payloadBytes = expectedPayload.size,
                        isKeyframe = true,
                        decoderCodec = H264AnnexB.extractAvc1Codec(expectedPayload),
                        captureSampleAgeMs = 1.0,
                    ),
                )
                assertTrue(socket.sendFrame(7L, metaJson, expectedPayload))
                assertTrue("Server did not receive P3D1 record", serverDoneLatch.await(5, TimeUnit.SECONDS))
                assertTrue("Client did not receive frame-ack", ackLatch.await(5, TimeUnit.SECONDS))

                assertEquals(7L, ackedFrameId.get())
                assertEquals("android-mediaprojection", receivedMeta[0]!!.getString("captureSource"))
                assertEquals("avc1.42002a", receivedMeta[0]!!.getString("decoderCodec"))
                assertArrayEquals(expectedPayload, receivedPayload[0])
                assertTrue("Expected at least one keyframe request", keyframeRequests.get() >= 1)
            } finally {
                socket.stop()
                serverThread.join(2_000)
            }
        }
    }

    private fun writeControl(output: DataOutputStream, json: String) {
        val bytes = json.toByteArray(StandardCharsets.UTF_8)
        output.writeInt(bytes.size)
        output.write(bytes)
        output.flush()
    }
}
