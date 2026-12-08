package com.phone3dui.studio

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

class WebPlayRoomProtocolTest {
    @Test
    fun parsesRoomSignalsAndBuildsWebDeviceAndPoseJson() {
        val joined = WebPlayRoomProtocol.parseIncoming(
            """{"type":"room-joined","roomCode":"abc-234","role":"phone","peerConnected":true}""",
        ) as WebPlayRoomProtocol.IncomingMessage.RoomJoined
        assertEquals("ABC234", joined.roomCode)
        assertTrue(joined.peerConnected)

        val offer = WebPlayRoomProtocol.parseIncoming(
            """{"type":"rtc-offer","sdp":"v=0\r\n"}""",
        ) as WebPlayRoomProtocol.IncomingMessage.RtcOffer
        assertEquals("v=0\r\n", offer.sdp)

        assertNull(WebPlayRoomProtocol.parseIncoming("""{"type":"room-joined","roomCode":"O0I1L!"}"""))

        val device = JSONObject(
            WebPlayRoomProtocol.buildWebDeviceJson(
                screenWidthDp = 412,
                screenHeightDp = 915,
                dpr = 2.625,
                modelHint = "Pixel 9 Pro",
            ),
        )
        assertEquals("web-device", device.getString("type"))
        assertEquals("android", device.getString("platform"))
        assertEquals("android-adaptive", device.getString("preferredProfileId"))
        assertEquals("Pixel 9 Pro", device.getString("modelHint"))

        val pose = JSONObject(
            WebPlayRoomProtocol.buildWebPoseJson(seq = 7, sentAtMs = 12345L, quaternion = floatArrayOf(0f, 0f, 0f, 1f)),
        )
        assertEquals("web-pose", pose.getString("type"))
        assertEquals(7L, pose.getLong("seq"))
        assertEquals(1.0, pose.getJSONArray("quaternion").getDouble(3), 1e-4)
    }

    @Test
    fun mapsFlatAndYawedSensorQuaternionsIdenticallyToBrowserPhoneSensors() {
        val flatWorld = WebPlayPoseMath.sensorToWorldBody(floatArrayOf(0f, 0f, 0f, 1f))
        val screenNormal = WebPlayPoseMath.rotateVector(flatWorld, floatArrayOf(0f, 0f, 1f))
        val phoneTop = WebPlayPoseMath.rotateVector(flatWorld, floatArrayOf(0f, 1f, 0f))
        val phoneRight = WebPlayPoseMath.rotateVector(flatWorld, floatArrayOf(1f, 0f, 0f))

        assertEquals(0.0, screenNormal[0].toDouble(), 1e-4)
        assertEquals(1.0, screenNormal[1].toDouble(), 1e-4)
        assertEquals(0.0, screenNormal[2].toDouble(), 1e-4)

        assertEquals(0.0, phoneTop[0].toDouble(), 1e-4)
        assertEquals(0.0, phoneTop[1].toDouble(), 1e-4)
        assertEquals(-1.0, phoneTop[2].toDouble(), 1e-4)

        assertEquals(1.0, phoneRight[0].toDouble(), 1e-4)

        // Yaw 75 deg around ENU +Z, then roll +25 deg around phone +Y:
        // matches `phoneSensors.test.ts` golden expectations.
        val yawRad = 75.0 * PI / 180.0
        val qYawEnu = floatArrayOf(0f, 0f, sin(yawRad / 2.0).toFloat(), cos(yawRad / 2.0).toFloat())
        val rollRad = 25.0 * PI / 180.0
        val qRoll = floatArrayOf(0f, sin(rollRad / 2.0).toFloat(), 0f, cos(rollRad / 2.0).toFloat())

        val neutralWorld = WebPlayPoseMath.sensorToWorldBody(qYawEnu)
        val cal = WebPlayPoseMath.calibrateTabletopYaw(neutralWorld)
        val tiltedSensor = WebPlayPoseMath.multiply(qYawEnu, qRoll)
        val leveled = WebPlayPoseMath.applyTabletopYaw(WebPlayPoseMath.sensorToWorldBody(tiltedSensor), cal)

        val tiltedRight = WebPlayPoseMath.rotateVector(leveled, floatArrayOf(1f, 0f, 0f))
        val tiltedTop = WebPlayPoseMath.rotateVector(leveled, floatArrayOf(0f, 1f, 0f))
        assertTrue(tiltedRight[1] < -0.35f)
        assertTrue(tiltedTop[2] < -0.9f)
    }
}
