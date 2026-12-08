package com.phone3dui.studio

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Pure Kotlin wire codec matching `shared/webPlayProtocol.mjs`.
 */
object WebPlayRoomProtocol {
    const val ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    const val ROOM_REPLACED_CLOSE_CODE = 4001
    const val CHANNEL_RELIABLE = "phone3d"
    const val CHANNEL_POSE = "phone3d-pose"

    data class IceCandidatePayload(
        val candidate: String,
        val sdpMid: String?,
        val sdpMLineIndex: Int?,
    ) {
        fun toJsonObject(): JSONObject = JSONObject().apply {
            put("candidate", candidate)
            if (sdpMid != null) put("sdpMid", sdpMid)
            if (sdpMLineIndex != null) put("sdpMLineIndex", sdpMLineIndex)
        }
    }

    sealed class IncomingMessage {
        data class RoomJoined(val roomCode: String, val role: String, val peerConnected: Boolean) :
            IncomingMessage()

        data class PeerJoined(val role: String) : IncomingMessage()
        data class PeerLeft(val role: String) : IncomingMessage()
        data class RtcOffer(val sdp: String) : IncomingMessage()
        data class RtcIce(val candidate: IceCandidatePayload) : IncomingMessage()
        data class Ping(val atMs: Double) : IncomingMessage()
        data class RoomError(val code: String, val message: String) : IncomingMessage()
    }

    fun normalizeRoomCode(raw: String?): String? {
        if (raw == null) return null
        val cleaned = raw.trim().uppercase().replace(Regex("[^A-Z0-9]"), "")
        if (cleaned.length != 6) return null
        for (ch in cleaned) {
            if (ch !in ROOM_CODE_ALPHABET) return null
        }
        return cleaned
    }

    fun formatRoomCode(code: String): String {
        val normalized = normalizeRoomCode(code) ?: return code
        return "${normalized.substring(0, 3)}-${normalized.substring(3)}"
    }

    fun parseIncoming(rawText: String): IncomingMessage? {
        val json = runCatching { JSONObject(rawText) }.getOrNull() ?: return null
        return when (json.optString("type")) {
            "room-joined" -> {
                val roomCode = normalizeRoomCode(json.optString("roomCode")) ?: return null
                val role = json.optString("role")
                if (role != "desktop" && role != "phone") return null
                if (!json.has("peerConnected")) return null
                IncomingMessage.RoomJoined(roomCode, role, json.optBoolean("peerConnected"))
            }

            "peer-joined" -> {
                val role = json.optString("role")
                if (role != "desktop" && role != "phone") return null
                IncomingMessage.PeerJoined(role)
            }

            "peer-left" -> {
                val role = json.optString("role")
                if (role != "desktop" && role != "phone") return null
                IncomingMessage.PeerLeft(role)
            }

            "rtc-offer" -> {
                val sdp = json.optString("sdp")
                if (sdp.isEmpty() || sdp.length > 65536) return null
                IncomingMessage.RtcOffer(sdp)
            }

            "rtc-ice" -> {
                val candObj = json.optJSONObject("candidate") ?: return null
                val candidate = candObj.optString("candidate")
                if (candidate.isEmpty()) return null
                val sdpMid = if (!candObj.has("sdpMid") || candObj.isNull("sdpMid")) {
                    null
                } else {
                    candObj.optString("sdpMid")
                }
                val sdpMLineIndex = if (candObj.has("sdpMLineIndex") && !candObj.isNull("sdpMLineIndex")) {
                    candObj.optInt("sdpMLineIndex")
                } else {
                    null
                }
                IncomingMessage.RtcIce(IceCandidatePayload(candidate, sdpMid, sdpMLineIndex))
            }

            "ping" -> {
                val atMs = json.optDouble("atMs", Double.NaN)
                if (!atMs.isFinite()) return null
                IncomingMessage.Ping(atMs)
            }

            "room-error" -> IncomingMessage.RoomError(
                code = json.optString("code"),
                message = json.optString("message"),
            )

            else -> null
        }
    }

    fun buildRtcAnswerJson(sdp: String): String = JSONObject().apply {
        put("type", "rtc-answer")
        put("sdp", sdp)
    }.toString()

    fun buildRtcIceJson(candidate: IceCandidatePayload): String = JSONObject().apply {
        put("type", "rtc-ice")
        put("candidate", candidate.toJsonObject())
    }.toString()

    fun buildPongJson(atMs: Double): String = JSONObject().apply {
        put("type", "pong")
        put("atMs", atMs)
    }.toString()

    fun buildWebPoseJson(
        seq: Long,
        sentAtMs: Long,
        quaternion: FloatArray,
    ): String {
        val normalized = MotionSensorMath.normalizeQuaternion(
            quaternion.getOrElse(0) { 0f },
            quaternion.getOrElse(1) { 0f },
            quaternion.getOrElse(2) { 0f },
            quaternion.getOrElse(3) { 1f },
        )
        return JSONObject().apply {
            put("type", "web-pose")
            put("seq", seq)
            put("sentAtMs", sentAtMs)
            put(
                "quaternion",
                JSONArray().apply {
                    for (v in normalized) put(v.toDouble())
                },
            )
        }.toString()
    }

    fun buildWebDeviceJson(
        screenWidthDp: Int,
        screenHeightDp: Int,
        dpr: Double,
        modelHint: String?,
        preferredProfileId: String = "android-adaptive",
    ): String {
        val clampedWidth = screenWidthDp.coerceIn(100, 4000)
        val clampedHeight = screenHeightDp.coerceIn(100, 4000)
        val clampedDpr = (dpr.coerceIn(0.5, 6.0) * 1000.0).let { kotlin.math.round(it) / 1000.0 }
        return JSONObject().apply {
            put("type", "web-device")
            put("platform", "android")
            put("screenWidth", clampedWidth)
            put("screenHeight", clampedHeight)
            put("dpr", clampedDpr)
            if (!modelHint.isNullOrBlank()) {
                put("modelHint", modelHint.trim().take(64))
            }
            put("preferredProfileId", preferredProfileId)
        }.toString()
    }
}

/**
 * Transforms ENU device-orientation unit quaternions (`[x, y, z, w]`) into the
 * Three.js WebPlay workspace frame (+X right, +Y up, -Z forward) and applies
 * tabletop yaw-only calibration matching `src/webplay/phoneSensors.ts`.
 */
object WebPlayPoseMath {
    private val SQRT_HALF = sqrt(0.5).toFloat()
    // rotX(-90 deg) = [-sqrt(0.5), 0, 0, sqrt(0.5)]
    private val WORLD_FROM_ENU = floatArrayOf(-SQRT_HALF, 0f, 0f, SQRT_HALF)

    fun multiply(a: FloatArray, b: FloatArray): FloatArray {
        val ax = a[0]
        val ay = a[1]
        val az = a[2]
        val aw = a[3]
        val bx = b[0]
        val by = b[1]
        val bz = b[2]
        val bw = b[3]
        return floatArrayOf(
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        )
    }

    fun rotateVector(q: FloatArray, v: FloatArray): FloatArray {
        val qx = q[0]
        val qy = q[1]
        val qz = q[2]
        val qw = q[3]
        val vx = v[0]
        val vy = v[1]
        val vz = v[2]
        val ix = qw * vx + qy * vz - qz * vy
        val iy = qw * vy + qz * vx - qx * vz
        val iz = qw * vz + qx * vy - qy * vx
        val iw = -qx * vx - qy * vy - qz * vz
        return floatArrayOf(
            ix * qw + iw * -qx + iy * -qz - iz * -qy,
            iy * qw + iw * -qy + iz * -qx - ix * -qz,
            iz * qw + iw * -qz + ix * -qy - iy * -qx,
        )
    }

    fun normalize(q: FloatArray): FloatArray =
        MotionSensorMath.normalizeQuaternion(
            q.getOrElse(0) { 0f },
            q.getOrElse(1) { 0f },
            q.getOrElse(2) { 0f },
            q.getOrElse(3) { 1f },
        )

    fun sensorToWorldBody(sensorQuat: FloatArray): FloatArray =
        normalize(multiply(WORLD_FROM_ENU, normalize(sensorQuat)))

    /**
     * Returns the yaw-correction quaternion that aligns the phone's top vector
     * (`+Y` in body space) toward world `-Z` while preserving pitch/roll.
     */
    fun calibrateTabletopYaw(worldBodyQuat: FloatArray): FloatArray {
        val top = rotateVector(worldBodyQuat, floatArrayOf(0f, 1f, 0f))
        val horiz = hypot(top[0].toDouble(), top[2].toDouble())
        val yawAngle = if (horiz >= 0.15) atan2(top[0].toDouble(), -top[2].toDouble()) else 0.0
        val half = yawAngle * 0.5
        return floatArrayOf(0f, sin(half).toFloat(), 0f, cos(half).toFloat())
    }

    fun applyTabletopYaw(worldBodyQuat: FloatArray, yawCorrectionQuat: FloatArray?): FloatArray {
        if (yawCorrectionQuat == null) return normalize(worldBodyQuat)
        return normalize(multiply(yawCorrectionQuat, worldBodyQuat))
    }
}
