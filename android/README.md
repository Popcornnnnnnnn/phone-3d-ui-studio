# Phone 3D UI Studio — Android Companion

Native Android companion app (Android 10+ / API 29+) with offline QR scanning supporting two modes, both reporting Pixel 9, Pixel 9 Pro and Pixel 9 Pro XL for automatic matching. Other Android devices use the adaptive model:

1. **L1 Room QR WebRTC P2P (`?pair=<CODE>`, Zero PC Install):** Scan the **Pair Phone** QR code on [phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz) (or type the 6-char room code `ABC-234`) to stream live full-screen WebRTC video + calibrated 60 Hz motion pose directly to your browser over LAN P2P.
2. **L2 Local Bridge (`P3D1` H.264 TCP + `phone-pose` WebSocket):** Stream 60 fps 960 px Annex-B H.264 video (`MediaProjection` + `MediaCodec`) and 60–200 Hz IMU pose (`TYPE_GAME_ROTATION_VECTOR` + `TYPE_GYROSCOPE`) to `scripts/live-bridge.mjs` over Wi-Fi (`phone3dstudio://pair?bridge=...` QR from Studio's **Pair Local Phone** dialog) or wired USB (`adb reverse`).

## Quick Start (L1 — Zero PC Install)

1. Install `app-debug.apk` on Android (`adb install -r app/build/outputs/apk/debug/app-debug.apk`).
2. Open **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)** in your desktop browser and click **Pair Phone**.
3. Open **Phone 3D UI Studio** on Android, tap **Scan QR Code**, point at the room QR code, and tap **Start Sharing**.

## Wire Protocols

- **Room P2P Mode (`/api/room/<CODE>?role=phone`)**: speaks `shared/webPlayProtocol.mjs` (`rtc-offer`/`rtc-answer`/`rtc-ice` with `4001` eviction protection), sends live `ScreenCapturerAndroid` H.264/VP8 video over the negotiated WebRTC video track, sends `web-device` (`platform: "android"`, `modelHint: Build.MODEL`), and streams 60 Hz calibrated `web-pose` over `'phone3d-pose'`.
- **Local Bridge Mode (`ws://<host>:4319/?role=phone-pose&deviceModel=Android` + TCP `<host>:4320`)**: sends `phone-identity` (Pixel model or `Android` fallback), periodic `clock-sync` v2 rounds, latest-wins `pose` packets (`captureSource: "android-mediaprojection"`), and 1 Hz `encoder-status`; streams `[4-byte BE recordLength]["P3D1"][4-byte BE metadataLength][UTF-8 JSON frame-meta][Annex-B H.264]` records gated by a 2-frame / 512 KiB / 100 ms admission window.

## Quick Start (USB via `adb reverse`)

1. Start the studio bridge on your Mac/PC from the repo root:
   ```sh
   npm start
   ```
2. Connect your Android phone with USB debugging enabled and forward both bridge ports:
   ```sh
   adb reverse tcp:4319 tcp:4319 && adb reverse tcp:4320 tcp:4320
   ```
3. Build and install the debug APK:
   ```sh
   cd android
   ./gradlew assembleDebug
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```
4. Open **Phone 3D UI Studio** on the phone (defaults to `ws://127.0.0.1:4319/`), tap **Start Sharing**, and approve the Android screen-capture prompt.

## Wi-Fi Usage

Enter your Mac/PC bridge address (for example `ws://192.168.1.10:4319/`) or open a `phone3dstudio://pair?bridge=ws%3A%2F%2F192.168.1.10%3A4319%2F` deep link, then tap **Start Sharing**.

## Build & Test

Requires JDK 17–25 (for example Android Studio's bundled JBR) and the Android SDK (`ANDROID_HOME`).

```sh
cd android
./gradlew testDebugUnitTest assembleDebug
```

Debug APK output: `android/app/build/outputs/apk/debug/app-debug.apk`.
