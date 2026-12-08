package com.phone3dui.studio

import org.json.JSONArray
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.StandardCharsets
import java.util.Locale
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

object P3D1Protocol {
    const val CAPTURE_SOURCE = "android-mediaprojection"
    const val CAPTURE_TIMESTAMP_SOURCE = "mediaprojection-presentation-timestamp"
    const val CAPTURE_TIMESTAMP_FALLBACK = "callback-fallback"
    const val DEFAULT_DEVICE_MODEL = "Android"
    const val FRAME_ENVELOPE_HEADER_BYTES = 8
    const val MAX_METADATA_BYTES = 64 * 1024
    const val MAX_RAW_RECORD_BYTES = 12 * 1024 * 1024

    val MAGIC_BYTES = byteArrayOf(0x50, 0x33, 0x44, 0x31) // ASCII "P3D1"

    data class FrameMeta(
        val producerSessionId: String,
        val frameId: Long,
        val timestampMs: Long,
        val captureAtMs: Long,
        val callbackAtMs: Long,
        val encodeStartedAtMs: Long,
        val encodedAtMs: Long,
        val width: Int,
        val height: Int,
        val payloadBytes: Int,
        val isKeyframe: Boolean,
        val decoderCodec: String?,
        val captureTimestampSource: String = CAPTURE_TIMESTAMP_SOURCE,
        val captureTimestampValid: Boolean = true,
        val captureSampleAgeMs: Double? = 0.0,
        val captureContentStatus: String = "complete",
        val freshContent: Boolean = true,
        val captureStreamGeneration: Long = 1L,
        val h264PipelineEpoch: Long = 1L,
        val clockOffsetMs: Double? = null,
        val clockRttMs: Double? = null,
    ) {
        val orientation: String
            get() = if (width > height) "landscape" else "portrait"

        val shortEdge: Int
            get() = min(width, height)
    }

    data class PoseSample(
        val producerSessionId: String,
        val timestampMs: Long,
        val quaternion: FloatArray,
        val rotationRate: FloatArray,
        val requestedHz: Double,
        val sampleIntervalMs: Double? = null,
        val clockOffsetMs: Double? = null,
        val clockRttMs: Double? = null,
    ) {
        init {
            require(quaternion.size == 4) { "Quaternion must have 4 components [x, y, z, w]" }
            require(rotationRate.size == 3) { "Rotation rate must have 3 components [rx, ry, rz]" }
        }
    }

    data class EncoderStatus(
        val producerSessionId: String,
        val timestampMs: Long,
        val captureState: String,
        val captured: Long,
        val submitted: Long,
        val encoded: Long,
        val accepted: Long,
        val rejected: Long,
        val targetFps: Int,
        val captureShortEdgeRequested: Int,
        val captureShortEdgeActive: Int,
        val captureWidthActive: Int,
        val captureHeightActive: Int,
        val captureStreamGeneration: Long = 1L,
        val captureContentStatus: String = "complete",
        val freshContent: Boolean = true,
        val thermalState: String = "nominal",
        val frameAckWindow: Int = BoundedFrameWindow.DEFAULT_CAPACITY,
    )

    sealed class IncomingControl {
        data class FrameAck(
            val frameId: Long,
            val bridgeReceivedAtMs: Double?,
            val bridgeAckIssuedAtMs: Double?,
        ) : IncomingControl()

        data class RequestKeyframe(val reason: String?) : IncomingControl()

        data class PoseMode(val mode: String, val requestedHz: Double?) : IncomingControl()

        data class ClockSyncReply(
            val requestId: Long,
            val phoneSendAtMs: Double,
            val bridgeReceiveAtMs: Double,
            val bridgeSendAtMs: Double,
        ) : IncomingControl()
    }

    fun buildFrameMetaJson(meta: FrameMeta): String {
        val validSampleAge = meta.captureSampleAgeMs?.takeIf { it.isFinite() }
        val validTimestamp = meta.captureTimestampValid &&
            meta.captureTimestampSource == CAPTURE_TIMESTAMP_SOURCE &&
            validSampleAge != null &&
            validSampleAge in 0.0..1000.0

        val obj = JSONObject()
        obj.put("type", "frame-meta")
        obj.put("producerSessionId", meta.producerSessionId)
        obj.put("captureSource", CAPTURE_SOURCE)
        obj.put("frameId", meta.frameId)
        obj.put("timestampMs", meta.timestampMs)
        obj.put("captureAtMs", meta.captureAtMs)
        obj.put("callbackAtMs", meta.callbackAtMs)
        obj.put("encodeStartedAtMs", meta.encodeStartedAtMs)
        obj.put("encodedAtMs", meta.encodedAtMs)
        obj.put("width", meta.width)
        obj.put("height", meta.height)
        obj.put("orientation", meta.orientation)
        obj.put("jpegBytes", meta.payloadBytes)
        obj.put("codec", "h264")
        obj.put("isKeyframe", meta.isKeyframe)
        if (!meta.decoderCodec.isNullOrBlank()) {
            obj.put("decoderCodec", meta.decoderCodec.lowercase(Locale.US))
        }
        obj.put("h264BitstreamFormat", "annex-b")
        obj.put("decoderDescriptionBase64", JSONObject.NULL)
        obj.put("captureTimestampSource", meta.captureTimestampSource)
        obj.put("captureTimestampValid", validTimestamp)
        if (validSampleAge != null) {
            obj.put("captureSampleAgeMs", validSampleAge)
        } else {
            obj.put("captureSampleAgeMs", JSONObject.NULL)
        }
        obj.put("captureContentStatus", meta.captureContentStatus)
        obj.put("freshContent", meta.freshContent)
        obj.put("captureShortEdgeActive", meta.shortEdge)
        obj.put("captureWidthActive", meta.width)
        obj.put("captureHeightActive", meta.height)
        obj.put("captureStreamGeneration", meta.captureStreamGeneration)
        obj.put("h264PipelineEpoch", meta.h264PipelineEpoch)
        meta.clockOffsetMs?.takeIf { it.isFinite() }?.let { obj.put("clockOffsetMs", it) }
        meta.clockRttMs?.takeIf { it.isFinite() }?.let { obj.put("clockRttMs", it) }
        return obj.toString()
    }

    fun buildPoseJson(sample: PoseSample): String {
        val obj = JSONObject()
        obj.put("type", "pose")
        obj.put("producerSessionId", sample.producerSessionId)
        obj.put("captureSource", CAPTURE_SOURCE)
        obj.put("timestampMs", sample.timestampMs)
        obj.put(
            "quaternion",
            JSONArray().apply {
                for (v in sample.quaternion) put(v.toDouble())
            },
        )
        obj.put(
            "rotationRate",
            JSONArray().apply {
                for (v in sample.rotationRate) put(v.toDouble())
            },
        )
        obj.put("requestedHz", sample.requestedHz)
        sample.sampleIntervalMs?.takeIf { it.isFinite() }?.let { obj.put("sampleIntervalMs", it) }
        sample.clockOffsetMs?.takeIf { it.isFinite() }?.let { obj.put("clockOffsetMs", it) }
        sample.clockRttMs?.takeIf { it.isFinite() }?.let { obj.put("clockRttMs", it) }
        return obj.toString()
    }

    fun buildPhoneIdentityJson(deviceModel: String = DEFAULT_DEVICE_MODEL): String =
        JSONObject()
            .put("type", "phone-identity")
            .put("deviceModel", deviceModel)
            .toString()

    fun buildEncoderStatusJson(status: EncoderStatus): String {
        val obj = JSONObject()
        obj.put("type", "encoder-status")
        obj.put("producerSessionId", status.producerSessionId)
        obj.put("captureSource", CAPTURE_SOURCE)
        obj.put("timestampMs", status.timestampMs)
        obj.put("captureState", status.captureState)
        obj.put("codec", "H.264")
        obj.put("captured", status.captured)
        obj.put("submitted", status.submitted)
        obj.put("encoded", status.encoded)
        obj.put("accepted", status.accepted)
        obj.put("rejected", status.rejected)
        obj.put("targetFps", status.targetFps)
        obj.put("encoderProfileSelected", "low-latency")
        obj.put("encoderProfileActive", "low-latency")
        obj.put("encoderTuningRequested", "default")
        obj.put("encoderTuningActive", "default")
        obj.put("captureContentStatus", status.captureContentStatus)
        obj.put("freshContent", status.freshContent)
        obj.put("captureShortEdgeRequested", status.captureShortEdgeRequested)
        obj.put("captureShortEdgeActive", status.captureShortEdgeActive)
        obj.put("captureWidthActive", status.captureWidthActive)
        obj.put("captureHeightActive", status.captureHeightActive)
        obj.put("captureStreamGeneration", status.captureStreamGeneration)
        obj.put("thermalState", status.thermalState)
        obj.put("frameAckWindow", status.frameAckWindow)
        return obj.toString()
    }

    fun buildClockSyncJson(requestId: Long, phoneSendAtPreciseMs: Double): String =
        JSONObject()
            .put("type", "clock-sync")
            .put("requestId", requestId)
            .put("clockSyncVersion", 2)
            .put("phoneSendAtMs", phoneSendAtPreciseMs.toLong())
            .put("phoneSendAtPreciseMs", phoneSendAtPreciseMs)
            .toString()

    /**
     * Encodes the inner `P3D1` envelope:
     * `["P3D1" (4B)][metadataLength (4B BE)][UTF-8 JSON frame-meta][Annex-B H.264 bytes]`.
     */
    fun encodeFrameEnvelope(metadataJson: String, h264Payload: ByteArray): ByteArray {
        val metadataBytes = metadataJson.toByteArray(StandardCharsets.UTF_8)
        require(metadataBytes.isNotEmpty() && metadataBytes.size <= MAX_METADATA_BYTES) {
            "Invalid metadata size: ${metadataBytes.size}"
        }
        require(h264Payload.isNotEmpty()) { "H.264 payload must not be empty" }

        val envelope = ByteArray(FRAME_ENVELOPE_HEADER_BYTES + metadataBytes.size + h264Payload.size)
        val buffer = ByteBuffer.wrap(envelope).order(ByteOrder.BIG_ENDIAN)
        buffer.put(MAGIC_BYTES)
        buffer.putInt(metadataBytes.size)
        buffer.put(metadataBytes)
        buffer.put(h264Payload)
        return envelope
    }

    /**
     * Encodes the raw TCP record read by `scripts/live-bridge.mjs` on port `wsPort + 1`:
     * `[recordLength (4B BE)]["P3D1"][metadataLength (4B BE)][UTF-8 JSON][Annex-B H.264 bytes]`.
     */
    fun encodeRawTcpRecord(metadataJson: String, h264Payload: ByteArray): ByteArray {
        val metadataBytes = metadataJson.toByteArray(StandardCharsets.UTF_8)
        require(metadataBytes.isNotEmpty() && metadataBytes.size <= MAX_METADATA_BYTES) {
            "Invalid metadata size: ${metadataBytes.size}"
        }
        require(h264Payload.isNotEmpty()) { "H.264 payload must not be empty" }

        val recordLength = FRAME_ENVELOPE_HEADER_BYTES + metadataBytes.size + h264Payload.size
        require(recordLength <= MAX_RAW_RECORD_BYTES) {
            "Raw frame record exceeds bridge limit: $recordLength"
        }

        val record = ByteArray(4 + recordLength)
        val buffer = ByteBuffer.wrap(record).order(ByteOrder.BIG_ENDIAN)
        buffer.putInt(recordLength)
        buffer.put(MAGIC_BYTES)
        buffer.putInt(metadataBytes.size)
        buffer.put(metadataBytes)
        buffer.put(h264Payload)
        return record
    }

    fun parseIncomingControl(jsonText: String): IncomingControl? {
        val obj = try {
            JSONObject(jsonText)
        } catch (_: Exception) {
            return null
        }
        return when (obj.optString("type")) {
            "frame-ack" -> {
                if (!obj.has("frameId") || obj.isNull("frameId")) return null
                val frameId = obj.optLong("frameId", Long.MIN_VALUE)
                if (frameId == Long.MIN_VALUE) return null
                IncomingControl.FrameAck(
                    frameId = frameId,
                    bridgeReceivedAtMs = obj.optFiniteDouble("bridgeReceivedAtMs"),
                    bridgeAckIssuedAtMs = obj.optFiniteDouble("bridgeAckIssuedAtMs"),
                )
            }

            "request-keyframe" -> IncomingControl.RequestKeyframe(
                reason = obj.optString("reason").ifEmpty { null },
            )

            "pose-mode" -> {
                val mode = obj.optString("mode")
                if (mode.isEmpty()) return null
                IncomingControl.PoseMode(
                    mode = mode,
                    requestedHz = obj.optFiniteDouble("requestedHz"),
                )
            }

            "clock-sync-reply" -> {
                if (!obj.has("requestId") || obj.isNull("requestId")) return null
                val requestId = obj.optLong("requestId", Long.MIN_VALUE)
                if (requestId == Long.MIN_VALUE) return null
                val precisePhone = obj.optFiniteDouble("phoneSendAtPreciseMs")
                val preciseRecv = obj.optFiniteDouble("bridgeReceiveAtPreciseMs")
                val preciseSend = obj.optFiniteDouble("bridgeSendAtPreciseMs")
                val phoneSend = if (precisePhone != null && preciseRecv != null && preciseSend != null) {
                    precisePhone
                } else {
                    obj.optFiniteDouble("phoneSendAtMs") ?: return null
                }
                val bridgeRecv = if (precisePhone != null && preciseRecv != null && preciseSend != null) {
                    preciseRecv
                } else {
                    obj.optFiniteDouble("bridgeReceiveAtMs") ?: return null
                }
                val bridgeSend = if (precisePhone != null && preciseRecv != null && preciseSend != null) {
                    preciseSend
                } else {
                    obj.optFiniteDouble("bridgeSendAtMs") ?: return null
                }
                IncomingControl.ClockSyncReply(
                    requestId = requestId,
                    phoneSendAtMs = phoneSend,
                    bridgeReceiveAtMs = bridgeRecv,
                    bridgeSendAtMs = bridgeSend,
                )
            }

            else -> null
        }
    }

    /**
     * Scales source screen dimensions to even output dimensions matching the
     * requested short edge (default 960 px), without upscaling smaller displays.
     */
    fun computeOutputDimensions(
        sourceWidth: Int,
        sourceHeight: Int,
        requestedShortEdge: Int = 960,
    ): Pair<Int, Int> {
        require(sourceWidth > 0 && sourceHeight > 0 && requestedShortEdge >= 2) {
            "Invalid source dimensions: ${sourceWidth}x${sourceHeight}, shortEdge=$requestedShortEdge"
        }
        val sourceShortEdge = min(sourceWidth, sourceHeight).toDouble()
        val targetShortEdge = min(sourceShortEdge, requestedShortEdge.toDouble())
        val scale = targetShortEdge / sourceShortEdge

        fun evenDimension(value: Double): Int {
            val rounded = max(2, Math.round(value).toInt())
            return if (rounded % 2 == 0) rounded else rounded + 1
        }
        return evenDimension(sourceWidth * scale) to evenDimension(sourceHeight * scale)
    }

    private fun JSONObject.optFiniteDouble(key: String): Double? {
        if (!has(key) || isNull(key)) return null
        val value = optDouble(key, Double.NaN)
        return value.takeIf { it.isFinite() }
    }
}

/**
 * Annex-B H.264 NAL inspector and SPS/PPS parameter-set cache.
 * Supports both 3-byte (`00 00 01`) and 4-byte (`00 00 00 01`) start codes,
 * extracts the RFC 6381 `avc1.PPCCLL` codec string from SPS, and ensures
 * every IDR keyframe carries SPS/PPS ahead of the slice payload.
 */
class H264AnnexB {
    data class NalUnit(
        val type: Int,
        val startCodeOffset: Int,
        val payloadOffset: Int,
        val endOffset: Int,
    )

    private var cachedSps: ByteArray? = null
    private var cachedPps: ByteArray? = null
    private var cachedRawConfig: ByteArray? = null

    @Volatile
    var decoderCodec: String? = null
        private set

    fun reset() {
        cachedSps = null
        cachedPps = null
        cachedRawConfig = null
        decoderCodec = null
    }

    fun updateCodecConfig(configBytes: ByteArray) {
        if (configBytes.isEmpty()) return
        cachedRawConfig = configBytes.copyOf()
        observeNalUnits(configBytes)
    }

    fun codecConfigBytes(): ByteArray? {
        val sps = cachedSps
        val pps = cachedPps
        if (sps != null && pps != null) {
            return ByteArray(sps.size + pps.size).also { out ->
                sps.copyInto(out, destinationOffset = 0)
                pps.copyInto(out, destinationOffset = sps.size)
            }
        }
        return cachedRawConfig?.copyOf()
    }

    /**
     * Inspects an encoded Annex-B access unit, updates any in-band SPS/PPS,
     * and prepends cached SPS/PPS before IDR keyframes when absent.
     */
    fun preparePayload(accessUnit: ByteArray, isKeyframeFlag: Boolean): Pair<ByteArray, Boolean> {
        val units = findNalUnits(accessUnit)
        var hasSps = false
        var hasPps = false
        var hasIdr = false
        for (unit in units) {
            when (unit.type) {
                NAL_SPS -> {
                    hasSps = true
                    cachedSps = accessUnit.copyOfRange(unit.startCodeOffset, unit.endOffset)
                    parseAvc1Codec(accessUnit, unit.payloadOffset, unit.endOffset)?.let {
                        decoderCodec = it
                    }
                }

                NAL_PPS -> {
                    hasPps = true
                    cachedPps = accessUnit.copyOfRange(unit.startCodeOffset, unit.endOffset)
                }

                NAL_IDR -> hasIdr = true
            }
        }
        val effectiveKeyframe = isKeyframeFlag || hasIdr
        if (!effectiveKeyframe || (hasSps && hasPps)) {
            return accessUnit to effectiveKeyframe
        }
        val config = codecConfigBytes() ?: return accessUnit to effectiveKeyframe
        val combined = ByteArray(config.size + accessUnit.size)
        config.copyInto(combined, destinationOffset = 0)
        accessUnit.copyInto(combined, destinationOffset = config.size)
        return combined to true
    }

    private fun observeNalUnits(data: ByteArray) {
        for (unit in findNalUnits(data)) {
            when (unit.type) {
                NAL_SPS -> {
                    cachedSps = data.copyOfRange(unit.startCodeOffset, unit.endOffset)
                    parseAvc1Codec(data, unit.payloadOffset, unit.endOffset)?.let {
                        decoderCodec = it
                    }
                }

                NAL_PPS -> {
                    cachedPps = data.copyOfRange(unit.startCodeOffset, unit.endOffset)
                }
            }
        }
    }

    companion object {
        const val NAL_IDR = 5
        const val NAL_SPS = 7
        const val NAL_PPS = 8

        fun findNalUnits(data: ByteArray): List<NalUnit> {
            val starts = ArrayList<Pair<Int, Int>>(4) // (startCodeOffset, payloadOffset)
            var i = 0
            val size = data.size
            while (i + 2 < size) {
                if (data[i] == 0.toByte() && data[i + 1] == 0.toByte()) {
                    if (data[i + 2] == 1.toByte()) {
                        starts.add(i to (i + 3))
                        i += 3
                        continue
                    } else if (i + 3 < size && data[i + 2] == 0.toByte() && data[i + 3] == 1.toByte()) {
                        starts.add(i to (i + 4))
                        i += 4
                        continue
                    }
                }
                i += 1
            }
            if (starts.isEmpty()) return emptyList()

            val result = ArrayList<NalUnit>(starts.size)
            for (idx in starts.indices) {
                val (startCodeOffset, payloadOffset) = starts[idx]
                val endOffset = if (idx + 1 < starts.size) starts[idx + 1].first else size
                if (payloadOffset < endOffset) {
                    val nalType = data[payloadOffset].toInt() and 0x1F
                    result.add(NalUnit(nalType, startCodeOffset, payloadOffset, endOffset))
                }
            }
            return result
        }

        fun extractAvc1Codec(annexBData: ByteArray): String? {
            for (unit in findNalUnits(annexBData)) {
                if (unit.type == NAL_SPS) {
                    parseAvc1Codec(annexBData, unit.payloadOffset, unit.endOffset)?.let { return it }
                }
            }
            return null
        }

        private fun parseAvc1Codec(data: ByteArray, payloadOffset: Int, endOffset: Int): String? {
            if (payloadOffset + 4 > endOffset) return null
            val profileIdc = data[payloadOffset + 1].toInt() and 0xFF
            val constraints = data[payloadOffset + 2].toInt() and 0xFF
            val levelIdc = data[payloadOffset + 3].toInt() and 0xFF
            return String.format(Locale.US, "avc1.%02x%02x%02x", profileIdc, constraints, levelIdc)
        }
    }
}

/**
 * Bounded in-flight video frame window matching `ios/Shared/LiveProtocol.swift`.
 * ACKs are matched by exact `frameId` (never cumulative) because ACKs can arrive
 * over either the raw TCP video socket or the independent pose WebSocket.
 */
class BoundedFrameWindow(
    val capacity: Int = DEFAULT_CAPACITY,
    val byteLimit: Int = DEFAULT_BYTE_LIMIT,
    val maximumFrameBytes: Int = DEFAULT_MAX_FRAME_BYTES,
    val maximumAdmissionAgeMs: Long = DEFAULT_MAX_ADMISSION_AGE_MS,
    val staleRtoMs: Long = DEFAULT_STALE_RTO_MS,
) {
    init {
        require(capacity in 1..3) { "Capacity must be in 1..3: $capacity" }
        require(byteLimit > 0 && maximumFrameBytes >= byteLimit)
        require(maximumAdmissionAgeMs > 0 && staleRtoMs >= maximumAdmissionAgeMs)
    }

    data class Entry(
        val frameId: Long,
        val bytes: Int,
        val sentAtMs: Long,
    )

    data class AckResult(
        val frameId: Long,
        val rttMs: Long,
        val bytes: Int,
    )

    private val entries = LinkedHashMap<Long, Entry>()

    val outstandingCount: Int
        get() = entries.size

    val outstandingBytes: Int
        get() = entries.values.sumOf { it.bytes }

    fun oldestAgeMs(nowMs: Long): Long =
        entries.values.maxOfOrNull { max(0L, nowMs - it.sentAtMs) } ?: 0L

    fun canAdmit(nowMs: Long): Boolean =
        entries.size < capacity &&
            outstandingBytes < byteLimit &&
            oldestAgeMs(nowMs) < maximumAdmissionAgeMs

    fun admit(frameId: Long, bytes: Int, nowMs: Long): Entry? {
        if (entries.containsKey(frameId)) return null
        if (bytes <= 0 || bytes > maximumFrameBytes) return null
        if (!canAdmit(nowMs)) return null
        if (entries.isNotEmpty() && bytes > byteLimit - outstandingBytes) return null

        val entry = Entry(frameId = frameId, bytes = bytes, sentAtMs = nowMs)
        entries[frameId] = entry
        return entry
    }

    fun acknowledge(frameId: Long, nowMs: Long): AckResult? {
        val removed = entries.remove(frameId) ?: return null
        return AckResult(
            frameId = frameId,
            rttMs = max(0L, nowMs - removed.sentAtMs),
            bytes = removed.bytes,
        )
    }

    fun evictStale(nowMs: Long, maxAgeMs: Long = staleRtoMs): List<Long> {
        val evicted = ArrayList<Long>()
        val iterator = entries.entries.iterator()
        while (iterator.hasNext()) {
            val (frameId, entry) = iterator.next()
            if (nowMs - entry.sentAtMs >= maxAgeMs) {
                iterator.remove()
                evicted.add(frameId)
            }
        }
        return evicted
    }

    fun clear() {
        entries.clear()
    }

    companion object {
        const val DEFAULT_CAPACITY = 2
        const val DEFAULT_BYTE_LIMIT = 512 * 1024
        const val DEFAULT_MAX_FRAME_BYTES = 2 * 1024 * 1024
        const val DEFAULT_MAX_ADMISSION_AGE_MS = 100L
        const val DEFAULT_STALE_RTO_MS = 500L
    }
}

/**
 * Minimum-RTT windowed NTP-style clock offset estimator compatible with
 * `live-bridge.mjs` `clock-sync` / `clock-sync-reply` v2 messages.
 */
class ClockSyncEstimator(
    private val maximumCompletedRounds: Int = 3,
) {
    data class Estimate(
        val offsetMs: Double,
        val rttMs: Double,
    )

    private data class PendingRequest(
        val sentAtWallMs: Double,
        val sentAtMonoMs: Double,
        val roundId: Long,
    )

    private data class RoundEstimate(
        val roundId: Long,
        val estimate: Estimate,
    )

    private val pendingRequests = HashMap<Long, PendingRequest>()
    private val completedRounds = ArrayList<RoundEstimate>()
    private var activeRoundId: Long? = null
    private var activeBest: Estimate? = null
    private var publishedEstimate: Estimate? = null
    private var nextRequestId: Long = 0L

    val currentEstimate: Estimate?
        get() = publishedEstimate ?: activeBest

    fun reset() {
        pendingRequests.clear()
        completedRounds.clear()
        activeRoundId = null
        activeBest = null
        publishedEstimate = null
    }

    fun beginRound(roundId: Long) {
        activeRoundId = roundId
        activeBest = null
    }

    fun createRequest(roundId: Long, nowWallMs: Double, nowMonoMs: Double): Pair<Long, String> {
        if (activeRoundId != roundId) {
            beginRound(roundId)
        }
        nextRequestId += 1L
        val requestId = nextRequestId
        pendingRequests[requestId] = PendingRequest(
            sentAtWallMs = nowWallMs,
            sentAtMonoMs = nowMonoMs,
            roundId = roundId,
        )
        return requestId to P3D1Protocol.buildClockSyncJson(requestId, nowWallMs)
    }

    fun handleReply(
        reply: P3D1Protocol.IncomingControl.ClockSyncReply,
        nowWallMs: Double,
        nowMonoMs: Double,
    ): Estimate? {
        val pending = pendingRequests.remove(reply.requestId) ?: return null
        val roundTripElapsedMs = nowMonoMs - pending.sentAtMonoMs
        val estimate = computeExchange(
            phoneSendAtWallMs = pending.sentAtWallMs,
            phoneReceiveAtWallMs = nowWallMs,
            phoneRoundTripElapsedMs = roundTripElapsedMs,
            bridgeReceiveAtMs = reply.bridgeReceiveAtMs,
            bridgeSendAtMs = reply.bridgeSendAtMs,
        ) ?: return null

        record(estimate, pending.roundId)
        return estimate
    }

    fun finishRound(roundId: Long) {
        if (activeRoundId != roundId) return
        val best = activeBest
        activeRoundId = null
        activeBest = null
        if (best != null) {
            completedRounds.add(RoundEstimate(roundId, best))
            while (completedRounds.size > max(1, maximumCompletedRounds)) {
                completedRounds.removeAt(0)
            }
            publishedEstimate = completedRounds.minByOrNull { it.estimate.rttMs }?.estimate
        }
    }

    fun record(estimate: Estimate, roundId: Long): Boolean {
        if (activeRoundId != roundId) return false
        if (!estimate.offsetMs.isFinite() || !estimate.rttMs.isFinite() || estimate.rttMs < 0.0) {
            return false
        }
        val currentBest = activeBest
        if (currentBest == null || estimate.rttMs < currentBest.rttMs) {
            activeBest = estimate
        }
        return true
    }

    companion object {
        fun computeExchange(
            phoneSendAtWallMs: Double,
            phoneReceiveAtWallMs: Double,
            phoneRoundTripElapsedMs: Double,
            bridgeReceiveAtMs: Double,
            bridgeSendAtMs: Double,
        ): Estimate? {
            if (
                !phoneSendAtWallMs.isFinite() ||
                !phoneReceiveAtWallMs.isFinite() ||
                !phoneRoundTripElapsedMs.isFinite() ||
                !bridgeReceiveAtMs.isFinite() ||
                !bridgeSendAtMs.isFinite()
            ) {
                return null
            }
            if (phoneRoundTripElapsedMs < 0.0 || bridgeSendAtMs < bridgeReceiveAtMs) return null

            val bridgeProcessingMs = bridgeSendAtMs - bridgeReceiveAtMs
            val phoneWallElapsedMs = phoneReceiveAtWallMs - phoneSendAtWallMs
            if (bridgeProcessingMs > phoneRoundTripElapsedMs || phoneWallElapsedMs < 0.0) return null
            if (abs(phoneWallElapsedMs - phoneRoundTripElapsedMs) > 5.0) return null

            val offsetMs = (
                (bridgeReceiveAtMs - phoneSendAtWallMs) +
                    (bridgeSendAtMs - phoneReceiveAtWallMs)
                ) / 2.0
            val rttMs = phoneRoundTripElapsedMs - bridgeProcessingMs
            return Estimate(offsetMs = offsetMs, rttMs = rttMs)
        }
    }
}
