package com.phone3dui.studio

import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import kotlin.math.sqrt

class P3D1ProtocolTest {

    @Test
    fun bridgeEndpointParsesDirectUrlsBareHostAndPairingLinks() {
        val defaultEp = BridgeEndpoint.parse("ws://127.0.0.1:4319/")
        assertEquals("ws://127.0.0.1:4319/", defaultEp.canonicalUrl)
        assertEquals("127.0.0.1", defaultEp.rawFrameHost)
        assertEquals(4320, defaultEp.rawFramePort)
        assertEquals(
            "ws://127.0.0.1:4319/?role=phone-pose&deviceModel=Android",
            defaultEp.poseWebSocketUrl,
        )

        val bare = BridgeEndpoint.parse("192.168.1.42:4319")
        assertEquals("ws://192.168.1.42:4319/", bare.canonicalUrl)
        assertEquals(4320, bare.rawFramePort)

        val legacyRole = BridgeEndpoint.parse("ws://studio.local:4319/?role=phone")
        assertEquals("ws://studio.local:4319/", legacyRole.canonicalUrl)
        assertEquals(
            "ws://studio.local:4319/?role=phone-pose&deviceModel=Android",
            legacyRole.poseWebSocketUrl,
        )

        val paired = BridgeEndpoint.parse(
            "phone3dstudio://pair?bridge=ws%3A%2F%2F192.168.1.10%3A4319%2F",
        )
        assertEquals("ws://192.168.1.10:4319/", paired.canonicalUrl)
        assertEquals("192.168.1.10", paired.rawFrameHost)
        assertEquals(4320, paired.rawFramePort)

        val ipv6 = BridgeEndpoint.parse("wss://[::1]:4319/")
        assertEquals("wss://[::1]:4319/", ipv6.canonicalUrl)
        assertEquals("::1", ipv6.rawFrameHost)
        assertEquals(4320, ipv6.rawFramePort)
    }

    @Test
    fun bridgeEndpointRejectsInvalidInputs() {
        val badInputs = listOf(
            "",
            "http://127.0.0.1:4319/",
            "ws://user:pass@127.0.0.1:4319/",
            "ws://127.0.0.1:4319/extra",
            "ws://127.0.0.1:65535/",
            "ws://127.0.0.1:4319/?role=browser",
            "phone3dstudio://pair?foo=bar",
            "phone3dstudio://wrong?bridge=ws://127.0.0.1:4319/",
        )
        for (input in badInputs) {
            assertNull("Expected null for invalid input: $input", BridgeEndpoint.parseOrNull(input))
        }
    }

    @Test
    fun p3d1BinaryRecordMatchesBridgeWireLayout() {
        val payload = byteArrayOf(0x00, 0x00, 0x00, 0x01, 0x65, 0x88.toByte(), 0x84.toByte())
        val metaJson = P3D1Protocol.buildFrameMetaJson(
            P3D1Protocol.FrameMeta(
                producerSessionId = "android-session-1",
                frameId = 42L,
                timestampMs = 1_700_000_000_100L,
                captureAtMs = 1_700_000_000_100L,
                callbackAtMs = 1_700_000_000_102L,
                encodeStartedAtMs = 1_700_000_000_100L,
                encodedAtMs = 1_700_000_000_103L,
                width = 960,
                height = 2132,
                payloadBytes = payload.size,
                isKeyframe = true,
                decoderCodec = "avc1.42002A",
                captureSampleAgeMs = 2.0,
                clockOffsetMs = -1.25,
                clockRttMs = 3.5,
            ),
        )
        val record = P3D1Protocol.encodeRawTcpRecord(metaJson, payload)
        val buffer = ByteBuffer.wrap(record).order(ByteOrder.BIG_ENDIAN)

        val recordLength = buffer.int
        assertEquals(record.size - 4, recordLength)

        val magic = ByteArray(4)
        buffer.get(magic)
        assertArrayEquals("P3D1".toByteArray(StandardCharsets.US_ASCII), magic)

        val metaLength = buffer.int
        val decodedMetaBytes = ByteArray(metaLength)
        buffer.get(decodedMetaBytes)
        val decodedPayload = ByteArray(buffer.remaining())
        buffer.get(decodedPayload)

        assertArrayEquals(payload, decodedPayload)

        val parsed = JSONObject(String(decodedMetaBytes, StandardCharsets.UTF_8))
        assertEquals("frame-meta", parsed.getString("type"))
        assertEquals("android-session-1", parsed.getString("producerSessionId"))
        assertEquals("android-mediaprojection", parsed.getString("captureSource"))
        assertEquals(42L, parsed.getLong("frameId"))
        assertEquals("h264", parsed.getString("codec"))
        assertEquals(true, parsed.getBoolean("isKeyframe"))
        assertEquals("avc1.42002a", parsed.getString("decoderCodec"))
        assertEquals("annex-b", parsed.getString("h264BitstreamFormat"))
        assertEquals("mediaprojection-presentation-timestamp", parsed.getString("captureTimestampSource"))
        assertEquals(true, parsed.getBoolean("captureTimestampValid"))
        assertEquals("portrait", parsed.getString("orientation"))
        assertEquals(payload.size, parsed.getInt("jpegBytes"))
        assertEquals(960, parsed.getInt("captureShortEdgeActive"))
    }

    @Test
    fun h264AnnexBParses3And4ByteStartCodesAndPrependsSpsPpsToIdrOnly() {
        val annexB = H264AnnexB()
        val sps4 = byteArrayOf(0x00, 0x00, 0x00, 0x01, 0x67, 0x42, 0x00, 0x2A, 0x9A.toByte())
        val pps4 = byteArrayOf(0x00, 0x00, 0x00, 0x01, 0x68, 0xCE.toByte(), 0x3C, 0x80.toByte())
        annexB.updateCodecConfig(sps4 + pps4)
        assertEquals("avc1.42002a", annexB.decoderCodec)

        val idrWithoutConfig = byteArrayOf(0x00, 0x00, 0x00, 0x01, 0x65, 0x88.toByte(), 0x80.toByte())
        val (wrappedIdr, isKey) = annexB.preparePayload(idrWithoutConfig, isKeyframeFlag = true)
        assertTrue(isKey)
        assertArrayEquals(sps4 + pps4 + idrWithoutConfig, wrappedIdr)

        // Already contains SPS + PPS: must not double-prepend.
        val (alreadyWrapped, isKeyAgain) = annexB.preparePayload(wrappedIdr, isKeyframeFlag = true)
        assertTrue(isKeyAgain)
        assertArrayEquals(wrappedIdr, alreadyWrapped)

        // Non-IDR P-frame: must not prepend SPS + PPS.
        val pFrame = byteArrayOf(0x00, 0x00, 0x01, 0x41, 0x9A.toByte(), 0x22)
        val (unchangedP, isPKey) = annexB.preparePayload(pFrame, isKeyframeFlag = false)
        assertFalse(isPKey)
        assertArrayEquals(pFrame, unchangedP)

        // 3-byte start code SPS parsing.
        val sps3 = byteArrayOf(0x00, 0x00, 0x01, 0x67, 0x64, 0x00, 0x2A, 0xAC.toByte())
        assertEquals("avc1.64002a", H264AnnexB.extractAvc1Codec(sps3))
    }

    @Test
    fun boundedFrameWindowEnforcesCapacityBytesAgeExactAckAndRtoEviction() {
        val window = BoundedFrameWindow(
            capacity = 2,
            byteLimit = 512 * 1024,
            maximumAdmissionAgeMs = 100L,
            staleRtoMs = 500L,
        )

        assertNotNull(window.admit(frameId = 1L, bytes = 200_000, nowMs = 1_000L))
        assertNotNull(window.admit(frameId = 2L, bytes = 200_000, nowMs = 1_016L))
        // Capacity 2 reached.
        assertNull(window.admit(frameId = 3L, bytes = 10_000, nowMs = 1_032L))

        // Out-of-order ACK for frame 2 frees slot for frame 3, keeping frame 1 outstanding.
        val ack2 = window.acknowledge(frameId = 2L, nowMs = 1_040L)
        assertNotNull(ack2)
        assertEquals(24L, ack2!!.rttMs)
        assertEquals(1, window.outstandingCount)

        // Oldest frame (frame 1) reaches max admission age (100 ms): admission pauses.
        assertFalse(window.canAdmit(nowMs = 1_100L))
        assertNull(window.admit(frameId = 3L, bytes = 10_000, nowMs = 1_100L))

        // Stale RTO cleanup clears frame 1 after 500 ms.
        val evicted = window.evictStale(nowMs = 1_500L)
        assertEquals(listOf(1L), evicted)
        assertEquals(0, window.outstandingCount)

        // Single large IDR (> 512 KiB) may occupy empty window alone, blocking any 2nd frame.
        assertNotNull(window.admit(frameId = 10L, bytes = 700_000, nowMs = 2_000L))
        assertNull(window.admit(frameId = 11L, bytes = 1_024, nowMs = 2_010L))
    }

    @Test
    fun clockSyncEstimatorSelectsMinimumRttAndRejectsClockSteps() {
        val estimator = ClockSyncEstimator(maximumCompletedRounds = 2)
        estimator.beginRound(1L)

        // Round 1, sample 1: RTT = 10 ms, true offset = +50 ms.
        val (req1, json1) = estimator.createRequest(1L, nowWallMs = 1000.0, nowMonoMs = 500.0)
        assertEquals(2, JSONObject(json1).getInt("clockSyncVersion"))
        val est1 = estimator.handleReply(
            P3D1Protocol.IncomingControl.ClockSyncReply(
                requestId = req1,
                phoneSendAtMs = 1000.0,
                bridgeReceiveAtMs = 1055.0,
                bridgeSendAtMs = 1057.0,
            ),
            nowWallMs = 1012.0,
            nowMonoMs = 512.0,
        )
        assertNotNull(est1)
        assertEquals(50.0, est1!!.offsetMs, 0.001)
        assertEquals(10.0, est1.rttMs, 0.001)

        // Round 1, sample 2: tighter RTT = 4 ms, true offset = +48 ms -> replaces provisional best.
        val (req2, _) = estimator.createRequest(1L, nowWallMs = 1100.0, nowMonoMs = 600.0)
        val est2 = estimator.handleReply(
            P3D1Protocol.IncomingControl.ClockSyncReply(
                requestId = req2,
                phoneSendAtMs = 1100.0,
                bridgeReceiveAtMs = 1150.0,
                bridgeSendAtMs = 1151.0,
            ),
            nowWallMs = 1105.0,
            nowMonoMs = 605.0,
        )
        assertNotNull(est2)
        assertEquals(48.0, est2!!.offsetMs, 0.001)
        assertEquals(4.0, est2.rttMs, 0.001)

        // Wall-clock discontinuity (>5 ms difference from monotonic elapsed) must be rejected.
        val (reqStep, _) = estimator.createRequest(1L, nowWallMs = 1200.0, nowMonoMs = 700.0)
        val rejected = estimator.handleReply(
            P3D1Protocol.IncomingControl.ClockSyncReply(
                requestId = reqStep,
                phoneSendAtMs = 1200.0,
                bridgeReceiveAtMs = 1250.0,
                bridgeSendAtMs = 1251.0,
            ),
            nowWallMs = 1250.0, // jumped +45 ms vs mono +5 ms
            nowMonoMs = 705.0,
        )
        assertNull(rejected)

        estimator.finishRound(1L)
        assertEquals(48.0, estimator.currentEstimate!!.offsetMs, 0.001)
        assertEquals(4.0, estimator.currentEstimate!!.rttMs, 0.001)
    }

    @Test
    fun motionMathAndControlMessageBuildersMatchBridgeSchema() {
        val unitQ = MotionSensorMath.rotationVectorToUnitQuaternion(floatArrayOf(0.5f, 0.5f, 0.5f))
        val norm = sqrt(
            (unitQ[0] * unitQ[0] + unitQ[1] * unitQ[1] + unitQ[2] * unitQ[2] + unitQ[3] * unitQ[3]).toDouble(),
        )
        assertEquals(1.0, norm, 1e-5)
        assertEquals(0.5f, unitQ[3], 1e-5f)

        assertEquals(60.0, MotionSensorMath.resolveRequestedHz("standard", 200.0), 0.001)
        assertEquals(200.0, MotionSensorMath.resolveRequestedHz("ultra", 240.0), 0.001)
        assertEquals(120.0, MotionSensorMath.resolveRequestedHz("ultra", 120.0), 0.001)

        val identity = JSONObject(P3D1Protocol.buildPhoneIdentityJson())
        assertEquals("phone-identity", identity.getString("type"))
        assertEquals("Android", identity.getString("deviceModel"))

        val status = JSONObject(
            P3D1Protocol.buildEncoderStatusJson(
                P3D1Protocol.EncoderStatus(
                    producerSessionId = "s-1",
                    timestampMs = 1_700_000_000_000L,
                    captureState = "streaming",
                    captured = 60,
                    submitted = 60,
                    encoded = 60,
                    accepted = 59,
                    rejected = 1,
                    targetFps = 60,
                    captureShortEdgeRequested = 960,
                    captureShortEdgeActive = 960,
                    captureWidthActive = 960,
                    captureHeightActive = 2132,
                ),
            ),
        )
        assertEquals("encoder-status", status.getString("type"))
        assertEquals("H.264", status.getString("codec"))
        assertEquals("android-mediaprojection", status.getString("captureSource"))
        assertEquals(2, status.getInt("frameAckWindow"))

        val (outW, outH) = P3D1Protocol.computeOutputDimensions(1080, 2400, 960)
        assertEquals(960, outW)
        assertEquals(2134, outH)
        assertEquals(0, outW % 2)
        assertEquals(0, outH % 2)
    }
}
