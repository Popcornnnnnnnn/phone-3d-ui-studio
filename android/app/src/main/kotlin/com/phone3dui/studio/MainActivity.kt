package com.phone3dui.studio

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.Locale

class MainActivity : AppCompatActivity() {
    private lateinit var bridgeInput: EditText
    private lateinit var scanQrButton: Button
    private lateinit var usbPresetButton: Button
    private lateinit var toggleButton: Button
    private lateinit var videoStatusText: TextView
    private lateinit var poseStatusText: TextView
    private lateinit var fpsText: TextView
    private lateinit var ackText: TextView
    private lateinit var feedbackText: TextView

    private var pendingStartTarget: PairingTarget? = null

    private val qrScannerLauncher =
        registerForActivityResult(ScanContract()) { result ->
            val contents = result.contents
            if (contents.isNullOrBlank()) {
                feedbackText.text = getString(R.string.status_qr_cancelled)
                return@registerForActivityResult
            }
            applyScannedOrLinkedTarget(contents)
        }

    private val notificationPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            val target = pendingStartTarget ?: return@registerForActivityResult
            pendingStartTarget = null
            launchScreenCapturePrompt(target)
        }

    private val screenCaptureLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data
            if (result.resultCode != RESULT_OK || data == null) {
                feedbackText.text = getString(R.string.status_permission_denied)
                return@registerForActivityResult
            }
            val target = parseAndSaveCurrentTarget() ?: return@registerForActivityResult
            val serviceIntent = Intent(this, ScreenMirrorService::class.java).apply {
                action = ScreenMirrorService.ACTION_START
                putExtra(ScreenMirrorService.EXTRA_TARGET_INPUT, target.canonicalInput)
                putExtra(ScreenMirrorService.EXTRA_RESULT_CODE, result.resultCode)
                putExtra(ScreenMirrorService.EXTRA_RESULT_DATA, data)
            }
            ContextCompat.startForegroundService(this, serviceIntent)
            feedbackText.text = getString(R.string.status_streaming_to, target.summaryLabel)
        }

    private val statusListener: (MirrorStatusSnapshot) -> Unit = { snapshot ->
        runOnUiThread { renderStatus(snapshot) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bridgeInput = findViewById(R.id.bridge_url_input)
        scanQrButton = findViewById(R.id.scan_qr_button)
        usbPresetButton = findViewById(R.id.usb_preset_button)
        toggleButton = findViewById(R.id.toggle_sharing_button)
        videoStatusText = findViewById(R.id.video_status_value)
        poseStatusText = findViewById(R.id.pose_status_value)
        fpsText = findViewById(R.id.fps_value)
        ackText = findViewById(R.id.ack_value)
        feedbackText = findViewById(R.id.feedback_text)

        val savedTarget = prefs().getString(KEY_BRIDGE_URL, BridgeEndpoint.DEFAULT_URL)
            ?: BridgeEndpoint.DEFAULT_URL
        bridgeInput.setText(savedTarget)

        scanQrButton.setOnClickListener {
            val options = ScanOptions().apply {
                setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                setPrompt(getString(R.string.action_scan_qr))
                setBeepEnabled(false)
                setOrientationLocked(false)
            }
            qrScannerLauncher.launch(options)
        }

        usbPresetButton.setOnClickListener {
            bridgeInput.setText(BridgeEndpoint.DEFAULT_URL)
            saveTargetInput(BridgeEndpoint.DEFAULT_URL)
            feedbackText.text = getString(R.string.status_usb_preset_selected)
        }

        toggleButton.setOnClickListener {
            if (MirrorStatusBus.snapshot.streaming) {
                stopMirrorService()
            } else {
                startMirrorFlow()
            }
        }

        handleDeepLinkIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLinkIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        MirrorStatusBus.addListener(statusListener)
    }

    override fun onStop() {
        MirrorStatusBus.removeListener(statusListener)
        super.onStop()
    }

    private fun handleDeepLinkIntent(intent: Intent?) {
        val data = intent?.dataString ?: return
        if (!data.startsWith("phone3dstudio://", ignoreCase = true) && !data.contains("pair=", ignoreCase = true)) {
            return
        }
        applyScannedOrLinkedTarget(data)
    }

    private fun applyScannedOrLinkedTarget(rawValue: String) {
        val target = try {
            PairingTarget.parse(rawValue)
        } catch (error: IllegalArgumentException) {
            feedbackText.text = error.message ?: getString(R.string.status_invalid_bridge)
            return
        }
        bridgeInput.setText(target.canonicalInput)
        saveTargetInput(target.canonicalInput)
        feedbackText.text = getString(R.string.status_paired_endpoint, target.summaryLabel)
    }

    private fun startMirrorFlow() {
        val target = parseAndSaveCurrentTarget() ?: return
        if (
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            pendingStartTarget = target
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            return
        }
        launchScreenCapturePrompt(target)
    }

    private fun launchScreenCapturePrompt(target: PairingTarget) {
        saveTargetInput(target.canonicalInput)
        val projectionManager =
            getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(projectionManager.createScreenCaptureIntent())
    }

    private fun stopMirrorService() {
        val stopIntent = Intent(this, ScreenMirrorService::class.java).apply {
            action = ScreenMirrorService.ACTION_STOP
        }
        startService(stopIntent)
        feedbackText.text = getString(R.string.status_stopped)
    }

    private fun parseAndSaveCurrentTarget(): PairingTarget? {
        val raw = bridgeInput.text?.toString().orEmpty()
        return try {
            val target = PairingTarget.parse(raw)
            bridgeInput.setText(target.canonicalInput)
            saveTargetInput(target.canonicalInput)
            target
        } catch (error: IllegalArgumentException) {
            feedbackText.text = error.message ?: getString(R.string.status_invalid_bridge)
            null
        }
    }

    private fun renderStatus(snapshot: MirrorStatusSnapshot) {
        videoStatusText.text = snapshot.roomStatusLabel ?: snapshot.videoState.name.lowercase(Locale.US)
        poseStatusText.text = snapshot.poseState.name.lowercase(Locale.US)
        fpsText.text = if (snapshot.roomStatusLabel != null) "WebRTC" else String.format(Locale.US, "%.1f fps", snapshot.fps)
        ackText.text = snapshot.lastAckMs?.let { "$it ms" } ?: "--"
        toggleButton.text = if (snapshot.streaming) {
            getString(R.string.action_stop_sharing)
        } else {
            getString(R.string.action_start_sharing)
        }
        bridgeInput.isEnabled = !snapshot.streaming
        scanQrButton.isEnabled = !snapshot.streaming
        usbPresetButton.isEnabled = !snapshot.streaming
        if (!snapshot.errorMessage.isNullOrBlank()) {
            feedbackText.text = snapshot.errorMessage
        }
    }

    private fun prefs() = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun saveTargetInput(value: String) {
        prefs().edit().putString(KEY_BRIDGE_URL, value).apply()
    }

    companion object {
        private const val PREFS_NAME = "phone_3d_ui_studio_prefs"
        private const val KEY_BRIDGE_URL = "bridge_url"
    }
}
