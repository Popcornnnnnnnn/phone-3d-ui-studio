import { useSyncExternalStore } from 'react'

export type Locale = 'en' | 'zh'

const LOCALE_STORAGE_KEY = 'phone3d.lang.v1'
const LOCALE_CHANGE_EVENT = 'phone-studio-locale-change'

function parseLocaleTag(raw: string | null | undefined): Locale | null {
  if (!raw) return null
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'zh' || normalized.startsWith('zh-') || normalized === 'cn') return 'zh'
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en'
  return null
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase()
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

export function resolveInitialLocale(input: {
  search: string
  saved?: string | null
  envDefault?: string | null
  hostname: string
  navigatorLanguage?: string | null
}): Locale {
  const params = new URLSearchParams(input.search)
  const fromQuery = parseLocaleTag(params.get('lang'))
  if (fromQuery) return fromQuery

  const fromSaved = parseLocaleTag(input.saved)
  if (fromSaved) return fromSaved

  const fromEnv = parseLocaleTag(input.envDefault)
  if (fromEnv) return fromEnv

  const host = input.hostname.trim().toLowerCase()
  if (host.endsWith('.cn')) return 'zh'
  if (host && !isLoopbackHost(host)) return 'en'

  return parseLocaleTag(input.navigatorLanguage) ?? 'en'
}

export const translations = {
  en: {
    docTitle: 'Phone 3D UI Studio',
    hudKicker: '// Spatial Hardware Stage',
    navStudio: '01 Studio',
    navTray: '02 Tray',
    navArkit: '03 ARKit',
    controls: 'Controls',
    settings: 'Settings',
    themePrefix: 'Theme',
    themeMist: 'Mist',
    themeCryo: 'Cryo',
    themeAuto: 'Auto',
    manifestoTitle: '////// Stage Manifesto',
    manifestoShowcase: 'Interactive 3D iPhone UI & live spatial sensor playground.',
    manifestoTray: '120 Hz Rapier physics on live 3D phone glass, solo or QR-paired.',
    introLine: 'PHONE 3D // INITIALIZING STAGE',
    introSub: 'WEBRTC · RAPIER 3D · SPATIAL STAGE',
    pairPhone: 'Pair Phone',
    pairedP2P: 'Paired · P2P',
    pairedRelay: 'Paired · Relay',
    pairCalloutTitle: '// Live Phone Link',
    pairCalloutDismiss: 'Dismiss pair phone tip',
    pairCalloutShowcase: 'Scan QR with your real phone to tilt this 3D hardware live & auto-match your model.',
    pairCalloutTray: 'Scan QR with your real phone to tilt & flick marbles live.',
    pairCalloutAction: 'Open QR Guide →',
    pairModalTitle: '////// Pair Your Phone',
    pairStep1: '01 · Scan QR',
    pairStep2: '02 · Allow Motion',
    pairStep3: '03 · Live Control',
    pairQrLabel: 'Large QR pairing code',
    pairCaption: 'No app install required · Mobile browser WebRTC',
    pairHowTo: '/// How To Connect',
    pairGuide1Title: '01 · Scan QR Code',
    pairGuide1Body: 'Point your iPhone Camera or Android scanner at this code (or send the copied link).',
    pairGuide2Title: '02 · Allow Motion Access',
    pairGuide2Body: 'Tap Enable Motion & Connect on your phone to stream 60 Hz gyroscope tilt.',
    pairGuide3Title: '03 · Tilt & Control Live',
    pairGuide3BodyShowcase: 'Rotate the 3D device live, auto-match your phone hardware, and switch screens remotely.',
    pairGuide3BodyTray: 'Tilt your phone to roll the marble and flick upward to toss.',
    pairLoopbackTitle: '// Local Preview Notice:',
    pairLoopbackBodyA: 'Loopback host',
    pairLoopbackBodyB: 'only resolves on this Mac. For a real phone scan, open the LAN / HTTPS deploy URL (iOS gyro sensors require HTTPS).',
    copyUrl: 'Copy URL',
    copiedLink: 'Copied link',
    newCode: 'New code',
    done: 'Done',
    startControlling: 'Start Controlling',
    pairStatusConnectedP2P: 'CONNECTED · DIRECT P2P',
    pairStatusConnectedRelay: 'CONNECTED · CLOUD RELAY',
    pairStatusReplaced: 'ROOM REPLACED BY ANOTHER SESSION',
    pairStatusUnavailable: 'SIGNALING SERVER UNREACHABLE',
    pairStatusClosed: 'ROOM DISCONNECTED',
    pairStatusConnecting: 'CONNECTING TO SIGNALING SERVER…',
    pairStatusWaiting: 'WAITING FOR PHONE SCAN · ROOM',
    viewportLabel: 'Interactive 3D phone viewport',
    quickToolbarLabel: 'Quick studio controls',
    quickSourceGroup: 'Quick source',
    quickViewGroup: 'Quick view',
    quickDemo: 'Demo',
    quickMp4: 'MP4',
    quickTab: 'Tab',
    quickWeb: 'Web',
    quickPhone: 'Phone',
    quickHero: 'Hero',
    quickFront: 'Front',
    quickSide: 'Side',
    quickBack: 'Back',
    reset: 'Reset',
    expand: 'Expand',
    restore: 'Restore',
    exit: 'Exit',
    resetView: 'Reset view',
    expandView: 'Expand view',
    restoreView: 'Restore view',
    fullScreen: 'Full screen',
    exitFullScreen: 'Exit full screen',
    escToExit: 'Esc to exit',
    dragOrbitZoom: 'Drag to orbit · Scroll to zoom',
    motionLabel: 'Motion',
    motionLive: 'Live',
    motionOn: 'On',
    motionOff: 'Off',
    statusPairedLive: 'Phone Paired · Live screen',
    statusPairedDemo: 'Phone Paired · Demo',
    statusDemo: 'Interactive Demo',
    statusPairedLocal: 'Phone Paired · Local video',
    statusLocalVideo: 'Local video',
    statusPairedTab: 'Phone Paired · Shared Tab',
    statusTab: 'Shared Tab',
    statusPairedWeb: 'Phone Paired · Web / Figma',
    statusWeb: 'Web / Figma',
    statusScreenPaused: 'Screen paused',
    statusLiveScreen: 'Live screen',
    statusPreview: 'Preview',
    statusPairedTiltActive: 'Paired phone tilt active',
    statusEmbedActive: 'Embedded preview active',
    studioKicker: '////// 3D Studio',
    studioTitle: '3D Studio',
    studioDesc: 'Catch live phone movement and screen feeds, preview interactive UIs, or play a local recording.',
    close: 'Close',
    closeControls: 'Close controls',
    closeSettings: 'Close settings',
    secScreenSource: '/// Screen Source',
    srcDemo: 'Demo UI',
    srcLocal: 'Local MP4',
    srcCapture: 'Tab / Window',
    srcEmbed: 'Web / Figma',
    srcLive: 'Local Phone',
    srcStopToSwitchTitle: 'Stop sharing from the paired phone to switch screen source',
    pairedP2PHelp: 'Receiving live full-screen video and pose directly over WebRTC P2P from your paired companion app. Stop sharing on your phone to switch screen sources.',
    play: 'Play',
    pause: 'Pause',
    prev: 'Prev',
    next: 'Next',
    weatherAurora: 'aurora',
    weatherSunny: 'sunny',
    weatherRain: 'rain',
    focusNextCard: 'Focus Next Card',
    demoPairedHelp: 'Paired phone is tilting this 3D phone and can control this UI remotely.',
    demoUnpairedHelp: 'Click Pair Phone above to tilt this model with your phone and auto-match your hardware, or drag to orbit.',
    shareTabBtn: 'Share tab or window',
    stopTabBtn: 'Stop sharing tab / window',
    captureHelp: 'Captures any Figma prototype, localhost app, or Simulator window onto the real 3D WebGL screen.',
    embedPlaceholder: 'https://figma.com/proto/... or localhost:3000',
    embedLoad: 'Load embed',
    embedClear: 'Clear',
    orientPortrait: 'portrait',
    orientLandscape: 'landscape',
    embedHelp: 'Auto-converts Figma links to /embed. If a website blocks iframe embedding, use Tab / Window instead.',
    replaceVideo: 'Replace local video',
    chooseVideo: 'Choose local video',
    secCameraView: '/// Camera View',
    viewCalibration: 'Calibration',
    viewHero: 'Hero',
    viewSide: 'Side',
    viewFront: 'Front',
    viewBack: 'Back',
    sideViewHelp: 'Side uses an orthographic camera and horizontal grid so a physical 45° lift appears as a true 45° profile.',
    secScene: '/// Scene',
    background: 'Background',
    ambientMotion: 'Ambient motion',
    grid: 'Grid',
    axes: 'Axes',
    secMotion: '/// Motion',
    ready: 'Ready',
    paused: 'Paused',
    stale: 'Stale',
    waiting: 'Waiting',
    drivenByPaired: 'Driven by paired phone',
    pauseMotion: 'Pause motion',
    resumeMotion: 'Resume motion',
    secDiagnostics: '/// Diagnostics',
    streamDetails: 'Stream details',
    secDeviceDetails: '/// Device Details',
    model: 'Model',
    body: 'Body',
    depth: 'Depth',
    finish: 'Finish',
    prototypeFootnote: 'Prototype · physical validation pending',
    secHardware: '/// Hardware',
    manual: 'Manual',
    autoMatchPhone: 'Auto-match phone',
    creditsLink: '3D Credits (CC-BY 4.0)',
    creditsTitle: '3D Model Credits (CC-BY 4.0)',
    creditsIntro: 'Interactive iPhone hardware models are adapted from open-source Sketchfab assets under Creative Commons Attribution 4.0.',
    creditsDisclaimer: 'The Android Adaptive model is an original parametric mesh. iPhone is a trademark of Apple Inc.; this project is not affiliated with or endorsed by Apple Inc.',
    trayTitle: 'Elastic Tray',
    trayDrawerKicker: '////// Studio Settings',
    trayLoading: 'Loading 120 Hz Rapier physics…',
    trayReady: '// Ready',
    trayPressStart: 'Press Start',
    trayCatchSingular: 'catch',
    trayCatchPlural: 'catches',
    trayBalls: 'balls',
    trayStatusP2P: 'Phone Paired · P2P',
    trayStatusRelay: 'Phone Paired · Relay',
    trayStatusReplaced: 'Room replaced · Generate new code',
    trayStatusSolo: 'Solo · Drag pad or Keys',
    trayBallSize: 'Ball size',
    trayBounce: 'Bounce',
    trayFlick: 'Flick boost',
    trayResetDefaults: 'Reset defaults',
    trayStartGame: 'Start game',
    trayToss: 'Toss',
    trayAddBall: 'Add ball',
    traySound: 'Sound',
    trayMuted: 'Muted',
    localTray: 'Local Elastic Tray',
    localMirroring: 'Local Mirroring',
    mobileHeaderController: 'Phone Controller',
    mobileHeaderTray: 'Phone 3D · Tray',
    mobileHintMotion: 'Tilt to roll · Flick up to toss',
    mobileHintDrag: 'Drag screen to tilt',
    mobileBtnDevice: 'Device',
    mobileBtnDesktop: 'Desktop',
    mobileBtnSolo: 'Solo',
    mobileBtnPair: 'Pair',
    mobileGateTitlePaired: 'Connect Motion Controller',
    mobileGateTitleSolo: 'Play Elastic Tray',
    mobileGateDescPaired: 'Allow motion access so your phone tilts the 3D model and auto-matches your hardware live on desktop.',
    mobileGateDescSolo: 'Tilt your phone to roll the marble through the right exit, or flick upward to toss and catch it.',
    mobileGateBtnPaired: 'Enable Motion & Connect',
    mobileGateBtnSolo: 'Enable Motion & Play',
    mobileGateBtnDrag: 'Play with Touch Drag',
    mobileRecenter: 'Recenter',
    mobileRemoteTitle: '3D Studio Remote',
    mobileRemoteVideoHelp: 'Tilt your phone to rotate the 3D model playing your local video on desktop.',
    mobileRemoteDemoHelp: 'Tilt your phone to rotate the 3D phone on desktop, and tap below to control the screen live.',
    mobileSwitchWeather: 'Switch Weather',
    mobileNextCard: 'Next Card',
    mobilePairTitle: 'Pair with Desktop',
    mobilePairDesc: 'Enter the 6-character code shown in the desktop top-right corner.',
    mobileConnect: 'Connect',
    mobileCancel: 'Cancel',
    mobileCodeInvalid: 'Enter a valid 6-character code (for example ABC-234).',
    mobileTouchMode: 'Touch drag mode',
    mobileTapAddBall: 'Tap Add ball',
    mobileInAir: 'In air',
    mobileOnTray: 'On tray',
  },
  zh: {
    docTitle: 'Phone 3D 交互展台',
    hudKicker: '// 空间硬件舞台',
    navStudio: '01 展台',
    navTray: '02 托盘',
    navArkit: '03 ARKit',
    controls: '控制',
    settings: '设置',
    themePrefix: '主题',
    themeMist: '冰雾',
    themeCryo: '极夜',
    themeAuto: '自动',
    manifestoTitle: '////// 舞台宣言',
    manifestoShowcase: '交互式 3D iPhone 界面展示与实时空间体感舞台。',
    manifestoTray: '基于 120 Hz Rapier 物理引擎，支持单机或手机扫码同屏游玩。',
    introLine: 'PHONE 3D // 正在初始化舞台',
    introSub: 'WEBRTC · RAPIER 3D · 空间交互引擎',
    pairPhone: '配对手机',
    pairedP2P: '已配对 · 直连',
    pairedRelay: '已配对 · 中继',
    pairCalloutTitle: '// 手机实时联动',
    pairCalloutDismiss: '关闭配对提示',
    pairCalloutShowcase: '用真机扫码即可实时操控 3D 机身倾斜，并自动匹配你的手机型号与配色。',
    pairCalloutTray: '用真机扫码即可实时倾斜手机、上挑抛接玻璃弹珠。',
    pairCalloutAction: '打开扫码引导 →',
    pairModalTitle: '////// 手机扫码配对',
    pairStep1: '01 · 扫二维码',
    pairStep2: '02 · 授权体感',
    pairStep3: '03 · 实时联动',
    pairQrLabel: '配对二维码',
    pairCaption: '无需安装 App · 手机浏览器直连 WebRTC',
    pairHowTo: '/// 三步完成连接',
    pairGuide1Title: '01 · 扫描二维码',
    pairGuide1Body: '使用 iPhone 相机或安卓扫码打开配对链接（也可复制链接发送到手机）。',
    pairGuide2Title: '02 · 授权体感权限',
    pairGuide2Body: '在手机页面点击开启体感，实时传输 60 Hz 陀螺仪姿态。',
    pairGuide3Title: '03 · 实时体感操控',
    pairGuide3BodyShowcase: '转动真实手机即可同步旋转 3D 机身，自动识别型号并远程切换屏幕。',
    pairGuide3BodyTray: '倾斜手机滚动弹珠，向上轻甩即可将弹珠抛向空中再接住。',
    pairLoopbackTitle: '// 本地预览提示：',
    pairLoopbackBodyA: '当前回环地址',
    pairLoopbackBodyB: '仅限本机访问；真机扫码请使用局域网或 HTTPS 部署链接（iOS 陀螺仪需 HTTPS）。',
    copyUrl: '复制链接',
    copiedLink: '已复制',
    newCode: '换新码',
    done: '完成',
    startControlling: '开始操控',
    pairStatusConnectedP2P: '已连接 · P2P 直连',
    pairStatusConnectedRelay: '已连接 · 云端中继',
    pairStatusReplaced: '当前房间已被其他会话接管',
    pairStatusUnavailable: '信令服务器暂不可达',
    pairStatusClosed: '房间连接已断开',
    pairStatusConnecting: '正在连接信令服务器…',
    pairStatusWaiting: '等待手机扫码加入 · 房间',
    viewportLabel: '交互式 3D 手机视口',
    quickToolbarLabel: '快捷展台控制',
    quickSourceGroup: '快捷画面源',
    quickViewGroup: '快捷视角',
    quickDemo: '演示',
    quickMp4: '视频',
    quickTab: '录屏',
    quickWeb: '网页',
    quickPhone: '本机',
    quickHero: '主视',
    quickFront: '正面',
    quickSide: '侧面',
    quickBack: '背面',
    reset: '重置',
    expand: '全屏',
    restore: '还原',
    exit: '退出',
    resetView: '重置视角',
    expandView: '放大视口',
    restoreView: '恢复视口',
    fullScreen: '全屏显示',
    exitFullScreen: '退出全屏',
    escToExit: '按 Esc 退出',
    dragOrbitZoom: '拖动旋转视角 · 滚轮缩放',
    motionLabel: '动效',
    motionLive: '实时',
    motionOn: '开启',
    motionOff: '暂停',
    statusPairedLive: '已配对 · 实时投屏',
    statusPairedDemo: '已配对 · 演示画面',
    statusDemo: '交互式演示 UI',
    statusPairedLocal: '已配对 · 本地视频',
    statusLocalVideo: '本地视频',
    statusPairedTab: '已配对 · 窗口共享',
    statusTab: '窗口共享',
    statusPairedWeb: '已配对 · 网页嵌入',
    statusWeb: '网页 / Figma',
    statusScreenPaused: '投屏已暂停',
    statusLiveScreen: '实时投屏',
    statusPreview: '预览',
    statusPairedTiltActive: '已配对真机倾斜联动',
    statusEmbedActive: '网页嵌入预览运行中',
    studioKicker: '////// 3D 展台',
    studioTitle: '3D 展台',
    studioDesc: '接收手机实时姿态与投屏画面，预览交互式演示 UI 或播放本地录屏视频。',
    close: '关闭',
    closeControls: '关闭控制面板',
    closeSettings: '关闭设置面板',
    secScreenSource: '/// 屏幕画面源',
    srcDemo: '演示 UI',
    srcLocal: '本地视频',
    srcCapture: '共享窗口',
    srcEmbed: '网页嵌入',
    srcLive: '本机投屏',
    srcStopToSwitchTitle: '请先在已配对手机端停止共享，再切换画面源',
    pairedP2PHelp: '正在通过 WebRTC P2P 直接接收已配对伴侣端传来的实时画面与姿态；如需切换画面源，请先在手机端停止共享。',
    play: '播放',
    pause: '暂停',
    prev: '上一首',
    next: '下一首',
    weatherAurora: '极光',
    weatherSunny: '晴朗',
    weatherRain: '雨夜',
    focusNextCard: '切换下一张卡片',
    demoPairedHelp: '已配对手机正在控制本 3D 机身倾斜，并可远程切换交互画面。',
    demoUnpairedHelp: '点击上方“配对手机”用真机旋转模型并自动匹配硬件，或直接拖动舞台预览。',
    shareTabBtn: '共享标签页或窗口',
    stopTabBtn: '停止共享窗口',
    captureHelp: '将任意 Figma 原型、本地调试页面或模拟器窗口实时投射到 3D 手机玻璃屏幕上。',
    embedPlaceholder: '输入 https://figma.com/proto/... 或 localhost:3000',
    embedLoad: '加载网页',
    embedClear: '清空',
    orientPortrait: '竖屏',
    orientLandscape: '横屏',
    embedHelp: '自动将 Figma 链接转为 /embed；若目标站点禁止 iframe 嵌入，请改用“共享窗口”。',
    replaceVideo: '更换本地视频',
    chooseVideo: '选择本地视频',
    secCameraView: '/// 镜头视角',
    viewCalibration: '校准',
    viewHero: '主视角',
    viewSide: '正侧',
    viewFront: '正前',
    viewBack: '背面',
    sideViewHelp: '正侧视角使用正交相机与水平网格，物理抬起 45° 时画面会严格呈现 45° 侧影。',
    secScene: '/// 舞台场景',
    background: '背景预设',
    ambientMotion: '环境微动效',
    grid: '参考网格',
    axes: '坐标轴',
    secMotion: '/// 姿态运动',
    ready: '就绪',
    paused: '已暂停',
    stale: '信号停滞',
    waiting: '等待中',
    drivenByPaired: '由已配对手机驱动',
    pauseMotion: '暂停演示旋转',
    resumeMotion: '恢复演示旋转',
    secDiagnostics: '/// 诊断遥测',
    streamDetails: '推流详情',
    secDeviceDetails: '/// 设备规格',
    model: '机型',
    body: '机身尺寸',
    depth: '厚度',
    finish: '配色',
    prototypeFootnote: '原型版本 · 物理校准参数持续验证中',
    secHardware: '/// 硬件外观',
    manual: '手动',
    autoMatchPhone: '恢复自动识别',
    creditsLink: '3D 模型署名 (CC-BY 4.0)',
    creditsTitle: '3D 模型署名 (CC-BY 4.0)',
    creditsIntro: '交互式 iPhone 硬件模型改编自 Sketchfab 的 CC-BY 4.0 开源资产。',
    creditsDisclaimer: 'Android 自适应模型为原创参数化网格；iPhone 为 Apple Inc. 注册商标，本项目与其无从属或背书关系。',
    trayTitle: '弹力托盘',
    trayDrawerKicker: '////// 舞台设置',
    trayLoading: '正在加载 120 Hz Rapier 物理引擎…',
    trayReady: '// 就绪',
    trayPressStart: '点击开始',
    trayCatchSingular: '次接住',
    trayCatchPlural: '次接住',
    trayBalls: '颗球',
    trayStatusP2P: '已配对 · P2P 直连',
    trayStatusRelay: '已配对 · 云端中继',
    trayStatusReplaced: '房间被接管 · 请刷新配对码',
    trayStatusSolo: '单机 · 拖动控制板或方向键',
    trayBallSize: '弹珠直径',
    trayBounce: '弹性系数',
    trayFlick: '抛球力度',
    trayResetDefaults: '恢复默认参数',
    trayStartGame: '开始游戏',
    trayToss: '抛球',
    trayAddBall: '加一球',
    traySound: '音效',
    trayMuted: '静音',
    localTray: '本地弹力托盘',
    localMirroring: '本地镜像投屏',
    mobileHeaderController: '手机控制器',
    mobileHeaderTray: 'Phone 3D · 弹力托盘',
    mobileHintMotion: '倾斜滚动 · 上甩抛球',
    mobileHintDrag: '拖动屏幕控制倾斜',
    mobileBtnDevice: '机型',
    mobileBtnDesktop: '桌面版',
    mobileBtnSolo: '单人',
    mobileBtnPair: '配对',
    mobileGateTitlePaired: '连接手机体感控制器',
    mobileGateTitleSolo: '开始弹力托盘',
    mobileGateDescPaired: '授权访问运动传感器，即可用手机实时转动桌面端 3D 模型并自动匹配你的手机外观。',
    mobileGateDescSolo: '倾斜手机让弹珠穿过右侧出口，或向上甩动手机将弹珠抛起再接住。',
    mobileGateBtnPaired: '授权体感并连接',
    mobileGateBtnSolo: '授权体感并开玩',
    mobileGateBtnDrag: '改用触屏拖动游玩',
    mobileRecenter: '回正',
    mobileRemoteTitle: '3D 展台遥控器',
    mobileRemoteVideoHelp: '倾斜手机即可旋转桌面端正在播放本地视频的 3D 手机。',
    mobileRemoteDemoHelp: '倾斜手机即可旋转桌面端 3D 手机，也可点击下方按钮实时控制屏幕交互。',
    mobileSwitchWeather: '切换天气',
    mobileNextCard: '下张卡片',
    mobilePairTitle: '输入桌面配对码',
    mobilePairDesc: '请输入桌面端右上角展示的 6 位配对码。',
    mobileConnect: '连接',
    mobileCancel: '取消',
    mobileCodeInvalid: '请输入有效的 6 位配对码（例如 ABC-234）。',
    mobileTouchMode: '触屏拖动模式',
    mobileTapAddBall: '点击加一球',
    mobileInAir: '滞空中',
    mobileOnTray: '托盘上',
  },
} as const

export type TranslationKey = keyof typeof translations.en

let currentLocale: Locale = 'en'

function applyDocumentLocale(locale: Locale) {
  currentLocale = locale
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale === 'zh' ? 'zh-CN' : 'en'
    document.title = translations[locale].docTitle
  }
}

export function initializeLocale() {
  if (typeof window === 'undefined') return
  const saved = (() => {
    try {
      return window.localStorage.getItem(LOCALE_STORAGE_KEY)
    } catch {
      return null
    }
  })()
  const initial = resolveInitialLocale({
    search: window.location.search,
    saved,
    envDefault: import.meta.env.VITE_DEFAULT_LANG,
    hostname: window.location.hostname,
    navigatorLanguage: window.navigator?.language,
  })
  applyDocumentLocale(initial)
}

export function setLocale(next: Locale) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
  const url = new URL(window.location.href)
  url.searchParams.set('lang', next)
  window.history.replaceState(null, '', url)
  if (currentLocale === next) return
  applyDocumentLocale(next)
  window.dispatchEvent(new CustomEvent(LOCALE_CHANGE_EVENT, { detail: next }))
}

function subscribeLocale(listener: () => void) {
  window.addEventListener(LOCALE_CHANGE_EVENT, listener)
  return () => window.removeEventListener(LOCALE_CHANGE_EVENT, listener)
}

export function useLocale(): Locale {
  return useSyncExternalStore(subscribeLocale, () => currentLocale)
}

export function useI18n() {
  const locale = useLocale()
  return {
    locale,
    setLocale,
    toggleLocale: () => setLocale(locale === 'zh' ? 'en' : 'zh'),
    t: translations[locale],
  }
}

export function formatDemoScreenLabel(locale: Locale, id: string, fallback: string): string {
  if (locale === 'zh') {
    if (id === 'audio') return '音频播放'
    if (id === 'weather') return '天气卡片'
    if (id === 'notifications') return '层叠卡片'
  }
  return fallback
}

export function formatPresetName(locale: Locale, id: string, fallback: string): string {
  if (locale === 'zh') {
    if (id === 'studio') return '冰原展台'
    if (id === 'pearl') return '晴空日光'
    if (id === 'warm') return '深蓝极夜'
  }
  return fallback
}
