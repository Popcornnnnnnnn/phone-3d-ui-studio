package com.phone3dui.studio

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Pure quaternion math helpers shared between `MotionSensorStreamer` and JVM tests.
 */
object MotionSensorMath {
    /**
     * Converts an Android rotation vector (`[x, y, z]` or `[x, y, z, w, ...]`)
     * into a unit quaternion ordered `[x, y, z, w]` as expected by the live
     * studio protocol.
     */
    fun rotationVectorToUnitQuaternion(values: FloatArray): FloatArray {
        if (values.size < 3) return floatArrayOf(0f, 0f, 0f, 1f)
        val x = values[0]
        val y = values[1]
        val z = values[2]
        val w = if (values.size >= 4 && values[3].isFinite()) {
            values[3]
        } else {
            val remainder = 1.0 - (x * x + y * y + z * z)
            if (remainder > 0.0) sqrt(remainder).toFloat() else 0f
        }
        return normalizeQuaternion(x, y, z, w)
    }

    fun normalizeQuaternion(x: Float, y: Float, z: Float, w: Float): FloatArray {
        if (!x.isFinite() || !y.isFinite() || !z.isFinite() || !w.isFinite()) {
            return floatArrayOf(0f, 0f, 0f, 1f)
        }
        val norm = sqrt((x * x + y * y + z * z + w * w).toDouble())
        if (norm <= 1e-9 || !norm.isFinite()) {
            return floatArrayOf(0f, 0f, 0f, 1f)
        }
        return floatArrayOf(
            (x / norm).toFloat(),
            (y / norm).toFloat(),
            (z / norm).toFloat(),
            (w / norm).toFloat(),
        )
    }

    fun resolveRequestedHz(mode: String, requestedHz: Double?): Double {
        if (mode != "ultra") return STANDARD_HZ
        val target = requestedHz?.takeIf { it.isFinite() } ?: ULTRA_MAX_HZ
        return target.coerceIn(STANDARD_HZ, ULTRA_MAX_HZ)
    }

    fun samplingPeriodUs(hz: Double): Int {
        val clampedHz = hz.coerceIn(STANDARD_HZ, ULTRA_MAX_HZ)
        return (1_000_000.0 / clampedHz).toInt().coerceAtLeast(5_000)
    }

    const val STANDARD_HZ = 60.0
    const val ULTRA_MAX_HZ = 200.0
}

/**
 * Streams Android `TYPE_GAME_ROTATION_VECTOR` (fallback `TYPE_ROTATION_VECTOR`)
 * + `TYPE_GYROSCOPE` samples over `PoseWebSocketClient` at 60-200 Hz.
 */
class MotionSensorStreamer(
    context: Context,
    private val producerSessionId: String,
    private val poseClient: PoseWebSocketClient? = null,
    private val onRotationQuaternion: ((FloatArray) -> Unit)? = null,
) : SensorEventListener {
    private val sensorManager =
        context.applicationContext.getSystemService(Context.SENSOR_SERVICE) as SensorManager
    private val rotationSensor: Sensor? =
        sensorManager.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
            ?: sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    private val gyroSensor: Sensor? =
        sensorManager.getDefaultSensor(Sensor.TYPE_GYROSCOPE)

    private val running = AtomicBoolean(false)
    private val configLock = Any()
    private var requestedHz: Double = MotionSensorMath.STANDARD_HZ
    private var lastRotationTimestampNs: Long? = null
    private val latestGyro = FloatArray(3)
    private var sensorThread: HandlerThread? = null
    private var sensorHandler: Handler? = null

    fun start() {
        if (!running.compareAndSet(false, true)) return
        val thread = HandlerThread("P3D1-Motion").apply { start() }
        val handler = Handler(thread.looper)
        sensorThread = thread
        sensorHandler = handler
        lastRotationTimestampNs = null
        registerSensors(handler)
    }

    fun setPresentationMode(mode: String, requestedHz: Double?) {
        val nextHz = MotionSensorMath.resolveRequestedHz(mode, requestedHz)
        val changed = synchronized(configLock) {
            if (this.requestedHz == nextHz) {
                false
            } else {
                this.requestedHz = nextHz
                true
            }
        }
        if (!changed || !running.get()) return
        val handler = sensorHandler ?: return
        handler.post {
            if (!running.get()) return@post
            sensorManager.unregisterListener(this)
            lastRotationTimestampNs = null
            registerSensors(handler)
        }
    }

    fun stop() {
        if (!running.compareAndSet(true, false)) return
        sensorManager.unregisterListener(this)
        sensorHandler?.removeCallbacksAndMessages(null)
        sensorThread?.quitSafely()
        sensorThread = null
        sensorHandler = null
        lastRotationTimestampNs = null
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (!running.get()) return
        when (event.sensor.type) {
            Sensor.TYPE_GYROSCOPE -> {
                if (event.values.size >= 3) {
                    latestGyro[0] = event.values[0]
                    latestGyro[1] = event.values[1]
                    latestGyro[2] = event.values[2]
                }
            }

            Sensor.TYPE_GAME_ROTATION_VECTOR,
            Sensor.TYPE_ROTATION_VECTOR,
            -> {
                val quaternion = MotionSensorMath.rotationVectorToUnitQuaternion(event.values)
                onRotationQuaternion?.invoke(quaternion)
                val wsClient = poseClient ?: return
                val previousNs = lastRotationTimestampNs
                val intervalMs = previousNs?.let { prev ->
                    max(0.0, (event.timestamp - prev) / 1_000_000.0)
                }
                lastRotationTimestampNs = event.timestamp

                val nowWallMs = System.currentTimeMillis()
                val ageMs = ((SystemClock.elapsedRealtimeNanos() - event.timestamp) / 1_000_000L)
                    .coerceIn(0L, 250L)
                val sampledAtMs = nowWallMs - ageMs
                val activeHz = synchronized(configLock) { requestedHz }
                val clock = wsClient.clockEstimate

                val poseJson = P3D1Protocol.buildPoseJson(
                    P3D1Protocol.PoseSample(
                        producerSessionId = producerSessionId,
                        timestampMs = sampledAtMs,
                        quaternion = quaternion,
                        rotationRate = floatArrayOf(latestGyro[0], latestGyro[1], latestGyro[2]),
                        requestedHz = activeHz,
                        sampleIntervalMs = intervalMs,
                        clockOffsetMs = clock?.offsetMs,
                        clockRttMs = clock?.rttMs,
                    ),
                )
                wsClient.sendPose(poseJson)
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit

    private fun registerSensors(handler: Handler) {
        val activeHz = synchronized(configLock) { requestedHz }
        val periodUs = MotionSensorMath.samplingPeriodUs(activeHz)
        rotationSensor?.let {
            sensorManager.registerListener(this, it, periodUs, 0, handler)
        }
        gyroSensor?.let {
            sensorManager.registerListener(this, it, periodUs, 0, handler)
        }
    }
}
