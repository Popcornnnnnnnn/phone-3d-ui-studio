package com.phone3dui.studio

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingTargetTest {
    @Test
    fun parsesLocalBridgeAndRoomQrUrlsAndBareCodes() {
        val qrLocal = PairingTarget.parse("phone3dstudio://pair?bridge=ws%3A%2F%2F192.168.1.42%3A4319%2F")
        assertTrue(qrLocal is PairingTarget.LocalBridge)
        assertEquals("ws://192.168.1.42:4319/", qrLocal.canonicalInput)

        val qrRoom = PairingTarget.parse("https://phone3d.popcornnn.xyz/?pair=abC-234")
        assertTrue(qrRoom is PairingTarget.WebPlayRoom)
        val room = qrRoom as PairingTarget.WebPlayRoom
        assertEquals("https://phone3d.popcornnn.xyz", room.origin)
        assertEquals("ABC234", room.roomCode)
        assertEquals("wss://phone3d.popcornnn.xyz/api/room/ABC234?role=phone", room.signalingWsUrl)

        val localVite = PairingTarget.parse("http://192.168.1.2:4317/?pair=XYZ789") as PairingTarget.WebPlayRoom
        assertEquals("ws://192.168.1.2:4317/api/room/XYZ789?role=phone", localVite.signalingWsUrl)

        val bareCode = PairingTarget.parse("k9m-4p2") as PairingTarget.WebPlayRoom
        assertEquals("K9M4P2", bareCode.roomCode)
        assertEquals("wss://phone3d.popcornnn.xyz/api/room/K9M4P2?role=phone", bareCode.signalingWsUrl)
    }

    @Test
    fun rejectsAmbiguousCharsAndInvalidUrls() {
        assertNull(PairingTarget.parseOrNull("O0I1L!"))
        assertThrows(IllegalArgumentException::class.java) {
            PairingTarget.parse("https://example.com/")
        }
    }
}
