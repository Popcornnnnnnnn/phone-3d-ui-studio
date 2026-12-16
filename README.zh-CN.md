<div align="center">
  <img src="public/icon-192.png" alt="Phone 3D UI Studio 图标" width="88" />
  <h1>Phone 3D UI Studio</h1>
  <p>
    <strong>零安装在线 3D iPhone UI 展台与 Elastic Tray 物理游乐场 —— 同时保留本地 Mac + ARKit 6DoF 空间交互（Pro）。</strong><br />
    手机打开即玩单机模式，桌面扫码即可用手机陀螺仪通过 WebRTC 实时操控，也可直接在浏览器中预览交互式 3D UI。
  </p>

  <p>
    <a href="README.md">English</a> · <strong>简体中文</strong>
  </p>

  <p>
    <a href="https://phone3d.popcornnn.xyz"><img src="https://img.shields.io/badge/在线游玩-phone3d.popcornnn.xyz-0D96F6?style=for-the-badge&logo=googlechrome&logoColor=white" alt="在线游玩 phone3d.popcornnn.xyz" /></a>
    <a href="https://github.com/Popcornnnnnnnn/phone-3d-ui-studio/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Popcornnnnnnnn/phone-3d-ui-studio/ci.yml?style=for-the-badge&label=CI" alt="CI 状态" /></a>
    <a href="https://github.com/Popcornnnnnnnn/phone-3d-ui-studio/releases/tag/v0.2.1-alpha.1"><img src="https://img.shields.io/badge/开发者预览-v0.2.1--alpha.1-FF9F0A?style=for-the-badge" alt="预览版本" /></a>
  </p>

  <p>
    <a href="https://phone3d.popcornnn.xyz">在线游玩</a> ·
    <a href="#零安装在线游乐场web-playground">在线游乐场</a> ·
    <a href="#空间交互演示">空间演示</a> ·
    <a href="#本地-arkit-6dofpro与原生-mac-预览">本地 Pro 模式</a> ·
    <a href="#开发与验证">开发与验证</a>
  </p>
</div>

---

## 零安装在线游乐场（Web Playground）

直接打开 **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)**，无需 Xcode 或安装任何 App：

- **桌面在线游玩（Play Online）：** 拖动 **Tilt Pad**（或使用方向键/`WASD` 倾斜、`Space` 抛球、`B` 补球、`R` 重置），由浏览器端 **120 Hz Rapier WASM 物理引擎**（`shared/marbleWorld.mjs`）实时驱动。
- **手机扫码配对（`?pair=<CODE>`）：** 用 iPhone 或 Android 手机浏览器扫描页面二维码，通过 **3DoF 陀螺仪姿态**与**上甩加速度抛球**，经 **无序 WebRTC DataChannel（`phone3d-pose`）**（零丢包队头阻塞，并支持 `/api/room/:code` WebSocket 中继自动回退）实时控制桌面 3D 手机。
- **电脑零安装实屏直连（L1 伴侣端 Room 模式）：** 想把真机里**任意 App 的实时画面**直接投到 **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)**，且不在电脑上装 Node.js？用 [Android 伴侣端](android/README.md) 或 iOS 伴侣端直接扫网页上的**同一个房间二维码**，即可在同 Wi-Fi 下自动建立局域网 WebRTC P2P 视频 + 60 Hz 姿态直连。
- **精细开源 3D 模型与连接自适应：** 内置轻量 Draco 压缩的 **CC-BY 4.0** 开源硬件模型（**iPhone 17 Pro / Pro Max**、**iPhone 17 / 16 / 16 Plus**、**iPhone 16 Pro / Pro Max**）以及参数化 **Pixel 9、Pixel 9 Pro 和 Pixel 9 Pro XL** 机身。其他 Android 手机使用自适应模型。手机连接时会发送屏幕规格与型号信息（`web-device`），自动切换最接近的 3D 机型和物理尺寸，并支持一键切换 **机型与质感配色**（Obsidian / Silver / Natural / Deep Blue / Sage / Cosmic Orange）。详见 [3D 资产与致谢](docs/ASSETS.md)。
- **手机端单机模式（Solo Mode）：** 手机直接打开网页即可进入全屏 **Elastic Tray** 游玩界面，内置手持姿态校准、触控拖拽回退、Web Audio 音效反馈，并可随时输入 6 位房间码与桌面配对。
- **交互式 3D UI 展台（3D Studio）：** 支持 3 套实时 Canvas2D 交互屏幕（**Audio Deck**、**Weather Card**、**Stack Cards**，配对后可远程控制）、**Local MP4** 本地录屏，并新增 **Tab / Window 抓屏（`getDisplayMedia`）**与 **Web / Figma 嵌入链接**。

## 让 AI Agent 帮你本地运行或配置 ARKit 6DoF Pro

只想体验？直接打开 **[phone3d.popcornnn.xyz](https://phone3d.popcornnn.xyz)** 即可零安装游玩。如果想本地运行、自己部署到 Cloudflare Workers，或者搭建 **原生 Mac + iPhone ARKit 6DoF Pro** 环境，直接把下面这段话发给 **Claude Code、Codex、Cursor 或任意编程 Agent**：

```text
拉取并帮我本地配置 https://github.com/Popcornnnnnnnn/phone-3d-ui-studio。先问我是想跑本地 Web 游乐场（`npm ci && npm run dev`）、部署自己的 Cloudflare Workers，还是按 docs/QUICKSTART.zh-CN.md 和 ios/README.md 构建原生 Mac + iPhone ARKit 6DoF Pro，完成构建与 `npm run check` 验证，只在需要 Xcode 签名或手机配对时提示我。
```

<details>
<summary><strong>手动本地运行与 Cloudflare 部署命令（供 Agent 或贡献者参考）</strong></summary>

### 本地运行与 Cloudflare 部署

```sh
npm ci
npm run dev -- --host 0.0.0.0   # 启动 Vite 开发服务器及 /api/room/:code 房间中继
npm run build:public            # 构建 dist/（base /）并移除私有 public/local-assets/
```

线上部署采用单域名 **Cloudflare Workers Static Assets + Durable Object（`RoomRelay`）**，配置见 [`worker/wrangler.toml`](worker/wrangler.toml) 与 [`worker/src/index.ts`](worker/src/index.ts)，并通过 [`public/.assetsignore`](public/.assetsignore) 排除 `local-assets/`。公开轻量化 GLB 位于 `public/models/`，Draco 解码器自托管于 `public/draco/`。

</details>

### 3D 模型开源致谢（CC-BY 4.0）

在线版 iPhone 3D 外壳改制自 Sketchfab 创作者 **Ranguel**、**Zvoni10** 与 **MajdyModels** 的 [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) 模型。完整署名链接与改制说明见 [`docs/ASSETS.md`](docs/ASSETS.md)。本项目与 Apple Inc. 无关联。

---

## 空间交互演示

下面展示 **S2.1 Elastic Tray** 体验：轻抬托盘抛起小球，移动或倾斜接住它；没接住时点击 **Add ball** 继续。

![S2.1 脚本演示：轻抬托盘抛起小球，小球通过物理碰撞重新落回托盘。](docs/media/toss-and-catch.gif)

<table>
<tr>
<td width="50%"><strong>空间中的手机</strong><br />在共享三维空间中移动和旋转。</td>
<td width="50%"><strong>没接住？再加一个继续</strong><br />添加新的活动小球，旧球仍留在地面上。</td>
</tr>
<tr>
<td><a href="docs/media/spatial-movement.gif"><img src="docs/media/spatial-movement.gif" alt="在 Web 空间中移动和旋转手机的脚本演示。" width="100%" /></a></td>
<td><a href="docs/media/land-and-add.gif"><img src="docs/media/land-and-add.gif" alt="小球从侧面开口落到地面，并在手机上添加新球的脚本演示。" width="100%" /></a></td>
</tr>
</table>

> **渲染说明：** 上述动图为基于程序化手机模型和 Rapier 物理引擎的**脚本渲染**，用于展示交互设计，并非真机实拍或无线可靠性证明（详见[媒体说明与限制](docs/media/README.md)）。

---

## 本地 Pro 模式（Android & iOS）与原生 Mac 预览

如需完整 60 fps `P3D1` Annex-B `H.264` 硬件流（Wi-Fi 扫码或有线 USB）、60–200 Hz IMU 姿态及 iPhone ARKit 6DoF 空间位移：

- **Android 伴侣端（Android 10+）：** 同时支持 **L1 网页扫码 P2P（电脑 0 安装）** 与 **L2 本地 Bridge 投屏（网页端局域网二维码或 `adb reverse` 有线）**，详见 [`android/README.md`](android/README.md)。
- **原生 Mac 应用（Apple Silicon）：** `npm run app:build && open "build/macos/Phone 3D Studio.app"`（本地 ad-hoc 签名，参见 [Mac 安装、配对与验证边界](docs/MAC_APP.zh-CN.md)）。
- **本地 Node 桥接 + Vite：** `npm start`（启动本地 4319/4320 Bridge 与 Studio 服务；iOS 构建需 **Node.js 24+**、**Xcode 27** 与 **iOS 27**）。
- **文档与架构：** [Android 伴侣端说明](android/README.md) · [中文首次安装指南](docs/QUICKSTART.zh-CN.md) · [iPhone 构建说明](ios/README.md) · [产品目标](docs/PRODUCT_GOAL.md) · [空间架构](docs/ARCHITECTURE.md) · [S2.1 验收记录](docs/ELASTIC_TRAY.md)

## 开发与验证

```sh
npm run check
npx tsc -p worker/tsconfig.json --noEmit
swift test --package-path ios
(cd android && ./gradlew testDebugUnitTest assembleDebug --no-daemon)
```

- GitHub 仓库：<https://github.com/Popcornnnnnnnn/phone-3d-ui-studio>
- 交付看板：<https://github.com/users/Popcornnnnnnnn/projects/3>
- 社区友链：[LINUX DO](https://linux.do/)
