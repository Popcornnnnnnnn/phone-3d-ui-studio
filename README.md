<div align="center">
  <img src="public/icon-192.png" alt="Phone 3D UI Studio icon" width="88" />
  <h1>Phone 3D UI Studio</h1>
  <p>
    <strong>Interactive 3D iPhone UI showcase &amp; browser-playable Elastic Tray physics playground — plus a local Mac + ARKit 6DoF Pro mode.</strong><br />
    Play solo on mobile, scan a QR code from desktop to drive the 3D phone live over WebRTC, or preview interactive 3D UI screens right in your browser.
  </p>

  <p>
    <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  </p>

  <p>
    <a href="https://phone3d.popcornnn.xyz"><img src="https://img.shields.io/badge/Play_Online-phone3d.popcornnn.xyz-0D96F6?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Play Online at phone3d.popcornnn.xyz" /></a>
    <a href="https://github.com/Popcornnnnnnnn/phone-3d-ui-studio/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Popcornnnnnnnn/phone-3d-ui-studio/ci.yml?style=for-the-badge&label=CI" alt="CI status" /></a>
    <a href="https://github.com/Popcornnnnnnnn/phone-3d-ui-studio/releases/tag/v0.2.1-alpha.1"><img src="https://img.shields.io/badge/Preview-v0.2.1--alpha.1-FF9F0A?style=for-the-badge" alt="Latest preview release" /></a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Three.js-React_Three_Fiber-111111?style=flat-square&logo=threedotjs&logoColor=white" alt="Three.js + React Three Fiber" />
    <img src="https://img.shields.io/badge/Physics-Rapier_120Hz-0A84FF?style=flat-square" alt="Rapier 120Hz physics" />
    <img src="https://img.shields.io/badge/Cloudflare-Workers_%2B_Durable_Objects-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare Workers + Durable Objects" />
    <img src="https://img.shields.io/badge/iOS_Pro-Swift_%2B_ARKit-F05138?style=flat-square&logo=swift&logoColor=white" alt="Swift + ARKit companion" />
  </p>

  <p>
    <a href="https://phone3d.popcornnn.xyz">Play Online</a> ·
    <a href="#zero-install-online-web-playground">Web Playground</a> ·
    <a href="#spatial-interaction--in-motion">Spatial Demo</a> ·
    <a href="#local-arkit-6dof-pro--native-mac-preview">Local Pro Mode</a> ·
    <a href="#development-and-verification">Development</a>
  </p>
</div>

---

## Zero-install Online Web Playground

Open **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)** directly in any modern browser — no Xcode or app install required:

- **Desktop Online Playground (`Play Online`):** Drag the interactive **Tilt Pad** (or use Arrow/`WASD` + `Space` to toss, `B` to add a ball, `R` to reset) powered by **120 Hz Rapier WASM physics** (`shared/marbleWorld.mjs`) running entirely client-side.
- **QR Phone Pairing (`?pair=<CODE>`):** Scan the on-screen QR code with any iPhone or Android browser to drive the desktop 3D phone via **3DoF gyroscope orientation** and **flick-to-toss acceleration** over an **unordered WebRTC DataChannel** (`phone3d-pose`, avoiding packet-loss HoL stalls) with automatic WebSocket relay fallback via `/api/room/:code`.
- **Zero-PC-Install Live Screen P2P (L1 Companion Room Mode):** Prefer mirroring any real native iOS/Android app directly onto [phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz) without installing Node.js? Scan the exact same desktop **Pair Phone** QR code inside the [Android companion app](android/README.md) or iOS companion app to stream live full-screen WebRTC video + 60 Hz tabletop pose directly over LAN P2P.
- **Realistic Open-Source 3D Models & Auto Device Adaptation:** Includes compressed **CC-BY 4.0** 3D hardware silhouettes (**iPhone 17 Pro / Pro Max**, **iPhone 17 / 16 / 16 Plus**, **iPhone 16 Pro / Pro Max**) plus parametric **Pixel 9, Pixel 9 Pro and Pixel 9 Pro XL** shells and an adaptive fallback for other Android phones. Paired phones report screen geometry and Android `userAgentData` / `Build.MODEL` hints via `web-device` to auto-match the 3D shell and physics dimensions, with a 1-click **Phone Model & Finish** switcher (**Obsidian**, **Silver**, **Natural**, **Deep Blue**, **Sage**, **Cosmic Orange**). See [3D Assets & Credits](docs/ASSETS.md).
- **Phone-Only Solo Mode:** Mobile visitors opening the site directly get an immediate full-screen **Elastic Tray** playground with handheld gyro calibration, touch-drag fallback, Web Audio catch/drop feedback, and a **Pair Desktop** modal.
- **Interactive 3D UI Showcase (`3D Studio`):** Switch between 3 built-in real-time Canvas2D demo screens (**Audio Deck**, **Weather Card**, **Stack Cards** — controllable remotely from a paired phone), drop in a **Local MP4**, share any browser **Tab / Window** (`getDisplayMedia`) onto the 3D WebGL screen, or embed a **Web / Figma** prototype URL.

## Run locally or set up ARKit 6DoF Pro with your AI agent

Just want to try it? Open **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)** in your browser. Want to run the studio locally, deploy your own Cloudflare Worker, or build the **Native Mac + iPhone ARKit 6DoF Pro** companion? Send this to **Claude Code, Codex, Cursor, or any coding agent**:

```text
Clone and set up https://github.com/Popcornnnnnnnn/phone-3d-ui-studio locally. Ask me whether I want the local Web Playground (`npm ci && npm run dev`), my own Cloudflare Workers deploy, or the Native Mac + iPhone ARKit 6DoF Pro setup (following docs/QUICKSTART.zh-CN.md and ios/README.md), handle the build and verification (`npm run check`), and pause only for Xcode signing or device pairing.
```

<details>
<summary><strong>Manual local run &amp; Cloudflare deploy commands (for agents or contributors)</strong></summary>

### Run & Deploy the Web Playground

```sh
npm ci
npm run dev -- --host 0.0.0.0   # Local Vite server + /api/room/:code WebSocket relay
npm run build:public            # Builds dist/ (base /) and strips private public/local-assets/
```

Cloudflare deployment uses single-origin **Workers Static Assets + Durable Object (`RoomRelay`)** configured in [`worker/wrangler.toml`](worker/wrangler.toml) and [`worker/src/index.ts`](worker/src/index.ts), with [`public/.assetsignore`](public/.assetsignore) excluding `local-assets/`. Processed public GLBs live in `public/models/` alongside self-hosted Three.js Draco decoders in `public/draco/`.

</details>

### 3D Model Credits (CC-BY 4.0)

Bundled iPhone silhouettes are adapted under [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) from Sketchfab creators **Ranguel**, **Zvoni10**, and **MajdyModels**. Full source links and modifications are documented in [`docs/ASSETS.md`](docs/ASSETS.md). Not affiliated with Apple Inc.

---

## Spatial interaction — in motion

A preview of the **S2.1 Elastic Tray** experience: lift the tray to toss a ball off the screen, move or tilt to catch it, and tap **Add ball** after a miss.

![Scripted S2.1 demo: a gentle lift tosses one ball, which returns to the tray through a physical collision.](docs/media/toss-and-catch.gif)

<table>
<tr>
<td width="50%"><strong>Your phone, in space</strong><br />Translation and rotation in a shared 3D workspace.</td>
<td width="50%"><strong>Miss it. Add one. Go again.</strong><br />A new active ball; the old ball remains on the ground.</td>
</tr>
<tr>
<td><a href="docs/media/spatial-movement.gif"><img src="docs/media/spatial-movement.gif" alt="Scripted demo of moving and rotating the phone through the Web workspace." width="100%" /></a></td>
<td><a href="docs/media/land-and-add.gif"><img src="docs/media/land-and-add.gif" alt="Scripted demo of a ball falling through the side opening, landing, and a new ball being added on the phone." width="100%" /></a></td>
</tr>
</table>

> **Render note:** These animations are **scripted renders** driven by the project's procedural phone model and Rapier physics to illustrate interaction behavior; they are not camera footage or wireless reliability evidence ([media details and limitations](docs/media/README.md)).

---

## Local Pro Mode (Android & iOS) & Native Mac Preview

For full 60 fps low-latency Annex-B `H.264` (`P3D1` TCP) mirroring, 60–200 Hz IMU/pose streaming (`android-mediaprojection` & iOS ScreenCaptureKit), and full ARKit 6DoF spatial translation:

- **Android Companion (`Android 10+`):** Supports both **L1 Room QR WebRTC P2P** (zero PC install) and **L2 Local Bridge** (Wi-Fi QR via `Pair Local Phone` in Studio, or wired USB via `adb reverse`). See [`android/README.md`](android/README.md).
- **Native Mac app (`Apple Silicon`):** `npm run app:build && open "build/macos/Phone 3D Studio.app"` (ad-hoc signed; see [Mac setup & pairing notes](docs/MAC_APP.zh-CN.md)).
- **Local Node bridge + Vite:** `npm start` (starts WebSocket/TCP bridge and studio server; requires **Node.js 24+**, plus **Xcode 27 / iOS 27** for iOS builds).
- **Docs & specs:** [Android companion](android/README.md) · [Setup guide](docs/QUICKSTART.zh-CN.md) · [iPhone build details](ios/README.md) · [Product goal](docs/PRODUCT_GOAL.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](ROADMAP.md) · [S2.1 evidence](docs/ELASTIC_TRAY.md)

## Development and verification

```sh
npm run check
npx tsc -p worker/tsconfig.json --noEmit
swift test --package-path ios
(cd android && ./gradlew testDebugUnitTest assembleDebug --no-daemon)
```

- GitHub repository: <https://github.com/Popcornnnnnnnn/phone-3d-ui-studio>
- Delivery board: <https://github.com/users/Popcornnnnnnnn/projects/3>
- Issues: <https://github.com/Popcornnnnnnnn/phone-3d-ui-studio/issues>
- Community: [LINUX DO](https://linux.do/)
