import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame } from '@react-three/fiber'
import { ContactShadows } from '@react-three/drei'
import {
  CanvasTexture,
  Matrix4,
  Quaternion,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Group,
} from 'three'
import { initMarblePhysics } from '../../shared/marbleWorld.mjs'
import { MARBLE_GEOMETRY as G } from '../../shared/marbleMath.mjs'
import {
  type PhoneFinishId,
  type PhoneProfile,
  type PhoneProfileId,
} from '../../shared/phoneGeometry.mjs'
import { SPATIAL_MODEL_SCALE } from '../../shared/spatialMath.mjs'
import { WORLD_VERSION, type WorldSnapshot } from '../../shared/worldProtocol.mjs'
import {
  normalizeRoomCode,
  formatRoomCode,
  type WebDeviceMessage,
  type WebPlayMode,
  type WebWorldSnapshot,
} from '../../shared/webPlayProtocol.mjs'
import { useAppearance } from '../appearance'
import { formatDemoScreenLabel, useI18n } from '../i18n'
import { drawMarbleScreen } from '../marble/drawMarbleScreen'
import { createMarbleMaterialSet } from '../marble/marbleMaterials'
import { fittedPhoneDisplayMetrics } from '../model/publicPhoneAssets'
import { usePhoneAppearance } from '../model/usePhoneAppearance'
import { SpatialPhoneModel } from '../spatial/SpatialPhoneModel'
import { DEMO_SCREENS, type DemoScreenId } from '../studio/demoScreens'
import { WorkspaceLighting } from '../workspace/WorkspaceLighting'
import { DeviceAppearancePicker } from './DeviceAppearancePicker'
import { detectLocalDeviceInfo, inferPhoneFromDeviceInfo, type DetectedDeviceInfo } from './deviceDetect'
import { NativeDialog } from './NativeDialog'
import {
  applyHandheldNeutral,
  applyTabletopYaw,
  calibrateHandheldNeutral,
  calibrateTabletopYaw,
  FlickDetector,
  orientationToBodyQuaternion,
  requestMotionPermissions,
  type HandheldCalibration,
} from './phoneSensors'
import { RoomConnection, type RoomConnectionStatus } from './roomConnection'
import { soundFeedback } from './soundFeedback'
import { DEFAULT_WEB_PLAY_SETTINGS, WebTrayDriver } from './webTrayDriver'
import './webplay.css'
import './mobile.css'

function SoloMobileScene({
  driver,
  profile,
  finishId,
  gyroQuatRef,
  dragTiltRef,
  motionActive,
  onHud,
}: {
  driver: WebTrayDriver
  profile: PhoneProfile
  finishId: PhoneFinishId
  gyroQuatRef: React.RefObject<[number, number, number, number] | null>
  dragTiltRef: React.RefObject<{ x: number; y: number }>
  motionActive: boolean
  onHud: (hitCount: number, canAddBall: boolean, hasActive: boolean) => void
}) {
  const { colorScheme } = useAppearance()
  const isDark = colorScheme === 'dark'
  const phone = useRef<Group>(null)
  const balls = useRef<Array<Group | null>>([])
  const inverse = useMemo(() => new Matrix4(), [])
  const slotGeometry = useMemo(() => new Vector2(G.radius, G.screenZ), [])
  const screenBounds = useMemo(
    () => new Vector3(G.width / 2 - G.cornerRadius, G.height / 2 - G.cornerRadius, G.cornerRadius),
    [],
  )
  const surface = useMemo(() => {
    const { displayWidth, displayHeight } = fittedPhoneDisplayMetrics(profile)
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = Math.round(640 * (displayHeight / displayWidth))
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    texture.anisotropy = 8
    return {
      canvas,
      context: canvas.getContext('2d')!,
      displayWidthMeters: displayWidth * SPATIAL_MODEL_SCALE,
      displayHeightMeters: displayHeight * SPATIAL_MODEL_SCALE,
      media: { kind: 'texture' as const, name: 'Solo Tray', width: canvas.width, height: canvas.height, texture },
    }
  }, [profile])

  const marbleMaterials = useMemo(() => createMarbleMaterialSet(inverse, slotGeometry, screenBounds), [inverse, slotGeometry, screenBounds])
  const surfaceRef = useRef(surface)

  useEffect(() => {
    surfaceRef.current = surface
    return () => surface.media.texture.dispose()
  }, [surface])
  useEffect(() => {
    marbleMaterials.ensureTexturesUploaded()
    return () => marbleMaterials.dispose()
  }, [marbleMaterials])

  const lastHudRef = useRef(0)

  useFrame((_, delta) => {
    if (motionActive && gyroQuatRef.current) {
      driver.setTargetQuaternion(gyroQuatRef.current)
    } else {
      driver.setTiltInput(dragTiltRef.current.x, dragTiltRef.current.y)
    }
    const snap = driver.stepFrame(delta)
    const started = driver.isStarted()
    const curG = driver.getGeometry()
    slotGeometry.set(curG.radius, curG.screenZ)
    screenBounds.set(curG.width / 2 - curG.cornerRadius, curG.height / 2 - curG.cornerRadius, curG.cornerRadius)
    phone.current?.position.set(...snap.phone.position)
    phone.current?.quaternion.set(...snap.phone.quaternion)
    inverse
      .compose(new Vector3(...snap.phone.position), new Quaternion(...snap.phone.quaternion), new Vector3(1, 1, 1))
      .invert()

    balls.current.forEach((group, index) => {
      if (!group) return
      const body = snap.balls[index]
      group.visible = !!body
      if (!body) return
      group.position.set(...body.position)
      group.quaternion.set(...body.quaternion)
      group.scale.setScalar(body.radius / G.radius)
      group.children[0].visible = body.state === 'active'
      group.children[1].visible = body.state !== 'active'
    })

    const drawSnap: WorldSnapshot = {
      type: 'world-snapshot',
      protocolVersion: WORLD_VERSION,
      worldId: 'solo-mobile',
      epoch: 1,
      sequence: 1,
      serverTimeMs: Date.now(),
      phase: started ? 'running' : 'ready',
      reason: '',
      ownerId: null,
      phoneSessionId: null,
      phoneConnectionId: null,
      source: null,
      canStart: !started,
      canAddBall: snap.canAddBall,
      active: started,
      hitCount: snap.hitCount,
      region: snap.region,
      geometry: curG,
      phone: snap.phone,
      balls: snap.balls,
      activeBallId: snap.activeBallId,
      lastImpact: snap.lastImpact,
    }
    const display = surfaceRef.current
    drawMarbleScreen(display.context, display.canvas.width, display.canvas.height, drawSnap, {
      mode: 'surface',
      displayWidthMeters: display.displayWidthMeters,
      displayHeightMeters: display.displayHeightMeters,
    })
    display.media.texture.needsUpdate = true

    const now = performance.now()
    if (now - lastHudRef.current > 100) {
      lastHudRef.current = now
      onHud(snap.hitCount, snap.canAddBall, snap.activeBallId !== null)
    }
  })

  return (
    <>
      <WorkspaceLighting />
      <ContactShadows
        frames={1}
        position={[0, 0.02, 0]}
        opacity={isDark ? 0.52 : 0.24}
        scale={0.7}
        blur={2.1}
        far={0.35}
        resolution={256}
        color={isDark ? '#000000' : '#1b2029'}
      />
      <group ref={phone}>
        <SpatialPhoneModel profile={profile} finishId={finishId} media={surface.media} />
      </group>
      {Array.from({ length: 5 }, (_, index) => (
        <group key={index} ref={(group) => { balls.current[index] = group }} visible={false}>
          <mesh material={marbleMaterials.active}><sphereGeometry args={[G.radius, 48, 32]} /></mesh>
          <mesh material={marbleMaterials.trail}><sphereGeometry args={[G.radius, 32, 24]} /></mesh>
        </group>
      ))}
    </>
  )
}

export function MobilePlayView({
  initialRoomCode,
  onSwitchToDesktop,
}: {
  initialRoomCode: string | null
  onSwitchToDesktop: () => void
}) {
  const { locale, toggleLocale, t } = useI18n()
  const appearance = usePhoneAppearance()
  const { applyDetectedDevice } = appearance
  const [localDevice, setLocalDevice] = useState<DetectedDeviceInfo | null>(null)
  const userPickedProfileRef = useRef<PhoneProfileId | null>(null)
  const userPickedFinishRef = useRef<PhoneFinishId | null>(null)
  const [deviceDialogOpen, setDeviceDialogOpen] = useState(false)

  const [roomCode, setRoomCode] = useState<string | null>(initialRoomCode)
  const isPairedMode = roomCode !== null

  const [gateOpen, setGateOpen] = useState(true)
  const [motionActive, setMotionActive] = useState(false)
  const [permissionNote, setPermissionNote] = useState<string | null>(null)
  const [muted, setMuted] = useState(false)

  // Solo physics state
  const [driver, setDriver] = useState<WebTrayDriver | null>(null)
  const initialProfileRef = useRef(appearance.profile)
  const [soloHud, setSoloHud] = useState({ hitCount: 0, canAddBall: false, hasActive: false })

  // Paired room state
  const [roomStatus, setRoomStatus] = useState<RoomConnectionStatus>('idle')
  const [pairedSnapshot, setPairedSnapshot] = useState<WebWorldSnapshot | null>(null)
  const desktopStateRef = useRef<{ mode: WebPlayMode; phase: 'idle' | 'running' }>({
    mode: 'showcase',
    phase: 'running',
  })
  const connRef = useRef<RoomConnection | null>(null)
  const pairedCanvasRef = useRef<HTMLCanvasElement>(null)

  // Pair modal state (for jumping from Solo -> Paired)
  const [pairDialogOpen, setPairDialogOpen] = useState(false)
  const [codeDraft, setCodeDraft] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)

  // Sensors & calibration refs
  const rawBodyQuatRef = useRef<[number, number, number, number] | null>(null)
  const gyroQuatRef = useRef<[number, number, number, number] | null>(null)
  const soloCalRef = useRef<HandheldCalibration | null>(null)
  const pairedCalRef = useRef<ReturnType<typeof calibrateTabletopYaw>>(null)
  const flickDetectorRef = useRef(new FlickDetector())
  const seqRef = useRef(0)
  const lastPoseSendMsRef = useRef(0)
  const lastImpactPlayedRef = useRef(0)

  // Touch drag fallback tilt (for Solo mode without gyro or desktop testing)
  const dragTiltRef = useRef({ x: 0, y: 0 })
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null)

  const sendLocalDeviceInfo = useCallback(
    (explicitProfileId?: PhoneProfileId | null, explicitFinishId?: PhoneFinishId | null) => {
      if (!localDevice || !connRef.current) return
      const profileOverride =
        explicitProfileId === null
          ? inferPhoneFromDeviceInfo(localDevice).profileId
          : explicitProfileId ?? userPickedProfileRef.current ?? undefined
      const finishOverride =
        explicitFinishId === null
          ? undefined
          : explicitFinishId ?? userPickedFinishRef.current ?? undefined
      const payload: WebDeviceMessage = {
        type: 'web-device',
        platform: localDevice.platform,
        screenWidth: localDevice.screenWidth,
        screenHeight: localDevice.screenHeight,
        dpr: localDevice.dpr,
        ...(localDevice.modelHint ? { modelHint: localDevice.modelHint } : {}),
        ...(profileOverride ? { preferredProfileId: profileOverride } : {}),
        ...(finishOverride ? { preferredFinishId: finishOverride } : {}),
      }
      connRef.current.send(payload)
    },
    [localDevice],
  )

  useEffect(() => {
    let cancelled = false
    void detectLocalDeviceInfo().then((info) => {
      if (cancelled) return
      setLocalDevice(info)
      applyDetectedDevice(info)
    })
    return () => {
      cancelled = true
    }
  }, [applyDetectedDevice])

  useEffect(() => {
    driver?.setProfile(appearance.profile)
  }, [appearance.profile, driver])

  useEffect(() => {
    if (isPairedMode) return
    let cancelled = false
    void initMarblePhysics().then(() => {
      if (cancelled) return
      const instance = new WebTrayDriver(
        DEFAULT_WEB_PLAY_SETTINGS,
        {
          onCatch: () => soundFeedback.playCatch(),
          onDrop: () => soundFeedback.playDrop(),
          onSpawn: () => soundFeedback.playSpawn(),
        },
        initialProfileRef.current,
        { startWithBall: false },
      )
      setDriver(instance)
    })
    return () => {
      cancelled = true
    }
  }, [isPairedMode])

  useEffect(() => {
    if (!isPairedMode && !gateOpen && driver && !driver.isStarted()) {
      driver.startGame()
    }
  }, [driver, gateOpen, isPairedMode])

  useEffect(() => {
    return () => {
      driver?.free()
    }
  }, [driver])

  useEffect(() => {
    if (!roomCode) {
      connRef.current?.close()
      connRef.current = null
      return
    }

    lastImpactPlayedRef.current = 0
    const conn = new RoomConnection({
      roomCode,
      role: 'phone',
      onStatus: (next) => {
        setRoomStatus(next)
        if (next !== 'paired-relay' && next !== 'paired-p2p') {
          lastImpactPlayedRef.current = 0
        }
      },
      onMessage: (msg) => {
        if (msg.type === 'web-world') {
          setPairedSnapshot(msg)
          if (!msg.lastImpact) {
            lastImpactPlayedRef.current = 0
          } else if (msg.lastImpact.sequence > lastImpactPlayedRef.current) {
            lastImpactPlayedRef.current = msg.lastImpact.sequence
            soundFeedback.playCatch()
          }
        }
      },
    })
    connRef.current = conn
    conn.connect()

    return () => {
      conn.close()
      if (connRef.current === conn) connRef.current = null
    }
  }, [roomCode])

  useEffect(() => {
    if ((roomStatus === 'paired-relay' || roomStatus === 'paired-p2p') && localDevice) {
      sendLocalDeviceInfo()
    }
  }, [localDevice, roomStatus, sendLocalDeviceInfo])

  useEffect(() => {
    desktopStateRef.current = {
      mode: pairedSnapshot?.mode ?? 'showcase',
      phase: pairedSnapshot?.phase ?? 'running',
    }
  }, [pairedSnapshot])

  useEffect(() => {
    const canvas = pairedCanvasRef.current
    if (!canvas || !pairedSnapshot || pairedSnapshot.mode !== 'marble') return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const drawSnap: WorldSnapshot = {
      type: 'world-snapshot',
      protocolVersion: WORLD_VERSION,
      worldId: roomCode ?? 'paired',
      epoch: 1,
      sequence: pairedSnapshot.seq,
      serverTimeMs: Date.now(),
      phase: pairedSnapshot.phase === 'idle' ? 'ready' : 'running',
      reason: '',
      ownerId: null,
      phoneSessionId: null,
      phoneConnectionId: null,
      source: null,
      canStart: pairedSnapshot.phase === 'idle',
      canAddBall: pairedSnapshot.canAddBall,
      active: pairedSnapshot.phase !== 'idle',
      hitCount: pairedSnapshot.hitCount,
      region: pairedSnapshot.region,
      geometry: pairedSnapshot.geometry,
      phone: pairedSnapshot.phone,
      balls: pairedSnapshot.balls,
      activeBallId: pairedSnapshot.activeBallId,
      lastImpact: pairedSnapshot.lastImpact,
    }
    drawMarbleScreen(ctx, canvas.width, canvas.height, drawSnap, { mode: '2d' })
  }, [pairedSnapshot, roomCode])

  const recenter = useCallback(() => {
    const raw = rawBodyQuatRef.current
    if (!raw) return
    if (isPairedMode) {
      pairedCalRef.current = calibrateTabletopYaw(raw)
    } else {
      soloCalRef.current = calibrateHandheldNeutral(raw)
    }
  }, [isPairedMode])

  useEffect(() => {
    if (!motionActive) return

    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.alpha === null || event.beta === null || event.gamma === null) return
      const screenAngle = window.screen?.orientation?.angle ?? 0
      const body = orientationToBodyQuaternion(event.alpha, event.beta, event.gamma, screenAngle)
      rawBodyQuatRef.current = body

      if (isPairedMode) {
        if (!pairedCalRef.current) pairedCalRef.current = calibrateTabletopYaw(body)
        const calibrated = applyTabletopYaw(body, pairedCalRef.current)
        gyroQuatRef.current = calibrated

        const now = performance.now()
        if (now - lastPoseSendMsRef.current >= 16) {
          lastPoseSendMsRef.current = now
          seqRef.current += 1
          connRef.current?.send(
            { type: 'web-pose', seq: seqRef.current, sentAtMs: Date.now(), quaternion: calibrated },
            { droppable: true },
          )
        }
      } else {
        if (!soloCalRef.current) soloCalRef.current = calibrateHandheldNeutral(body)
        gyroQuatRef.current = applyHandheldNeutral(body, soloCalRef.current)
      }
    }

    const onMotion = (event: DeviceMotionEvent) => {
      const strength = flickDetectorRef.current.sample(event.acceleration)
      if (!strength) return
      if (isPairedMode) {
        if (desktopStateRef.current.mode === 'marble' && desktopStateRef.current.phase !== 'idle') {
          connRef.current?.send({ type: 'web-action', action: 'toss', strength })
        }
      } else {
        driver?.triggerToss(strength)
      }
    }

    window.addEventListener('deviceorientation', onOrientation)
    window.addEventListener('devicemotion', onMotion)
    return () => {
      window.removeEventListener('deviceorientation', onOrientation)
      window.removeEventListener('devicemotion', onMotion)
    }
  }, [driver, isPairedMode, motionActive])

  const startWithSensors = useCallback(async () => {
    soundFeedback.unlock()
    const result = await requestMotionPermissions()
    if (result === 'granted') {
      setMotionActive(true)
      setPermissionNote(null)
    } else {
      setMotionActive(false)
      setPermissionNote(
        result === 'denied'
          ? 'Motion permission was denied. You can still play by dragging on screen.'
          : 'Motion sensors unavailable here. Drag on screen to tilt.',
      )
    }
    if ('wakeLock' in navigator) {
      void navigator.wakeLock.request('screen').catch(() => {})
    }
    setGateOpen(false)
  }, [])

  const desktopMode: WebPlayMode = pairedSnapshot?.mode ?? 'showcase'
  const roomShort = formatRoomCode(roomCode ?? '')
  const pairedLabel = roomStatus === 'paired-p2p'
    ? (locale === 'zh' ? `房间 ${roomShort} · P2P 直连` : `Room ${roomShort} · Direct P2P`)
    : roomStatus === 'paired-relay'
      ? (locale === 'zh' ? `房间 ${roomShort} · 云端中继` : `Room ${roomShort} · Cloud Relay`)
      : roomStatus === 'waiting-peer'
        ? (locale === 'zh' ? `房间 ${roomShort} · 等待桌面端` : `Room ${roomShort} · Waiting desktop`)
        : roomStatus === 'replaced'
          ? (locale === 'zh' ? `房间 ${roomShort} · 已被新会话接管` : `Room ${roomShort} · Replaced`)
          : roomStatus === 'unavailable'
            ? (locale === 'zh' ? '信令服务暂不可达' : 'Signaling server unreachable')
            : roomStatus === 'closed'
              ? (locale === 'zh' ? '房间已断开' : 'Room disconnected')
              : (locale === 'zh' ? '正在连接桌面端…' : 'Connecting to desktop…')

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = normalizeRoomCode(codeDraft)
    if (!normalized) {
      setCodeError(t.mobileCodeInvalid)
      return
    }
    setCodeError(null)
    setPairDialogOpen(false)
    setDriver(null)
    pairedCalRef.current = null
    lastImpactPlayedRef.current = 0
    setRoomCode(normalized)
    const url = new URL(window.location.href)
    url.searchParams.set('pair', normalized)
    window.history.replaceState(null, '', url)
  }

  return (
    <div className="mobile-play-shell">
      <header className="mobile-play-header">
        <div className="mobile-play-title">
          <strong>{isPairedMode ? t.mobileHeaderController : t.mobileHeaderTray}</strong>
          <span>{isPairedMode ? pairedLabel : motionActive ? t.mobileHintMotion : t.mobileHintDrag}</span>
        </div>
        <div className="mobile-play-header-actions">
          <button
            type="button"
            className="mobile-lang-btn"
            aria-label="Switch language"
            onClick={toggleLocale}
          >
            {locale === 'zh' ? 'EN' : '中'}
          </button>
          <button type="button" onClick={() => setDeviceDialogOpen(true)}>
            {t.mobileBtnDevice}
          </button>
          {!isPairedMode && (
            <button type="button" onClick={onSwitchToDesktop}>
              {t.mobileBtnDesktop}
            </button>
          )}
          {isPairedMode ? (
            <button
              type="button"
              onClick={() => {
                setRoomCode(null)
                setRoomStatus('idle')
                setPairedSnapshot(null)
                lastImpactPlayedRef.current = 0
                pairedCalRef.current = null
                const url = new URL(window.location.href)
                url.searchParams.delete('pair')
                window.history.replaceState(null, '', url)
              }}
            >
              {t.mobileBtnSolo}
            </button>
          ) : (
            <button type="button" onClick={() => setPairDialogOpen(true)}>
              {t.mobileBtnPair}
            </button>
          )}
        </div>
      </header>

      <main
        className="mobile-play-stage"
        onPointerDown={(e) => {
          if (isPairedMode || motionActive) return
          dragOriginRef.current = { x: e.clientX, y: e.clientY }
        }}
        onPointerMove={(e) => {
          if (!dragOriginRef.current) return
          const dx = Math.max(-1, Math.min(1, (e.clientX - dragOriginRef.current.x) / 90))
          const dy = Math.max(-1, Math.min(1, (e.clientY - dragOriginRef.current.y) / 90))
          dragTiltRef.current = { x: dx, y: dy }
        }}
        onPointerUp={() => {
          dragOriginRef.current = null
          dragTiltRef.current = { x: 0, y: 0 }
        }}
        onPointerCancel={() => {
          dragOriginRef.current = null
          dragTiltRef.current = { x: 0, y: 0 }
        }}
      >
        {isPairedMode ? (
          desktopMode === 'showcase' ? (
            pairedSnapshot?.activeScreenId === 'local-video' ? (
              <div className="mobile-showcase-remote">
                <h2>{t.mobileRemoteTitle}</h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  {t.mobileRemoteVideoHelp}
                </p>
              </div>
            ) : (
              <div className="mobile-showcase-remote">
                <h2>{t.mobileRemoteTitle}</h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
                  {t.mobileRemoteDemoHelp}
                </p>
                <div className="mobile-remote-row">
                  {DEMO_SCREENS.map((scr) => (
                    <button
                      key={scr.id}
                      type="button"
                      className={pairedSnapshot?.activeScreenId === scr.id ? 'is-primary' : ''}
                      onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: scr.id, control: 'select-screen', value: scr.id })}
                    >
                      {formatDemoScreenLabel(locale, scr.id, scr.label)}
                    </button>
                  ))}
                </div>
                {((pairedSnapshot?.activeScreenId as DemoScreenId | undefined) ?? 'audio') === 'audio' && (
                  <div className="mobile-remote-row">
                    <button type="button" onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: 'audio', control: 'prev-track' })}>{t.prev}</button>
                    <button type="button" className="is-primary" onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: 'audio', control: 'toggle-play' })}>{`${t.play} / ${t.pause}`}</button>
                    <button type="button" onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: 'audio', control: 'next-track' })}>{t.next}</button>
                  </div>
                )}
                {pairedSnapshot?.activeScreenId === 'weather' && (
                  <div className="mobile-remote-row">
                    <button type="button" className="is-primary" onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: 'weather', control: 'cycle-weather' })}>{t.mobileSwitchWeather}</button>
                  </div>
                )}
                {pairedSnapshot?.activeScreenId === 'notifications' && (
                  <div className="mobile-remote-row">
                    <button type="button" className="is-primary" onClick={() => connRef.current?.send({ type: 'web-ui-event', screenId: 'notifications', control: 'cycle-notification' })}>{t.mobileNextCard}</button>
                  </div>
                )}
              </div>
            )
          ) : (
            <>
              <canvas
                ref={pairedCanvasRef}
                width={390}
                height={844}
                className="mobile-play-canvas-2d"
                aria-label="Paired Elastic Tray display"
              />
              <div className="mobile-play-hud">
                <span className="mobile-hud-pill">{pairedSnapshot?.hitCount ?? 0} {t.trayCatchPlural}</span>
                <span className="mobile-hud-pill">
                  {pairedSnapshot?.phase === 'idle'
                    ? `${t.trayReady} · ${t.trayPressStart}`
                    : pairedSnapshot?.canAddBall
                      ? t.mobileTapAddBall
                      : pairedSnapshot?.region === 'air'
                        ? t.mobileInAir
                        : t.mobileOnTray}
                </span>
              </div>
            </>
          )
        ) : (
          <>
            {driver && (
              <Canvas
                dpr={[1, 2]}
                camera={{ position: [0.05, 0.45, 0.16], fov: 36, near: 0.01, far: 100 }}
                gl={{ antialias: true, alpha: true }}
              >
                <SoloMobileScene
                  driver={driver}
                  profile={appearance.profile}
                  finishId={appearance.finishId}
                  gyroQuatRef={gyroQuatRef}
                  dragTiltRef={dragTiltRef}
                  motionActive={motionActive}
                  onHud={(hitCount, canAddBall, hasActive) => setSoloHud({ hitCount, canAddBall, hasActive })}
                />
              </Canvas>
            )}
            <div className="mobile-play-hud">
              <span className="mobile-hud-pill">{soloHud.hitCount} {t.trayCatchPlural}</span>
              {permissionNote && <span className="mobile-hud-pill">{t.mobileTouchMode}</span>}
            </div>
          </>
        )}

        {gateOpen && (
          <div className="mobile-play-gate">
            <div className="mobile-gate-card">
              <h1>{isPairedMode ? t.mobileGateTitlePaired : t.mobileGateTitleSolo}</h1>
              <p>
                {isPairedMode ? t.mobileGateDescPaired : t.mobileGateDescSolo}
              </p>
              <button type="button" className="is-primary" onClick={() => void startWithSensors()}>
                {isPairedMode ? t.mobileGateBtnPaired : t.mobileGateBtnSolo}
              </button>
              {!isPairedMode && (
                <button
                  type="button"
                  onClick={() => {
                    soundFeedback.unlock()
                    setMotionActive(false)
                    setGateOpen(false)
                  }}
                >
                  {t.mobileGateBtnDrag}
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      <footer className="mobile-play-bar">
        {isPairedMode ? (
          desktopMode === 'showcase' ? (
            <button type="button" onClick={recenter}>
              {t.mobileRecenter}
            </button>
          ) : pairedSnapshot?.phase === 'idle' ? (
            <>
              <button
                type="button"
                className="is-primary"
                onClick={() => {
                  soundFeedback.unlock()
                  connRef.current?.send({ type: 'web-action', action: 'start' })
                }}
              >
                {t.trayStartGame}
              </button>
              <button type="button" onClick={recenter}>
                {t.mobileRecenter}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={pairedSnapshot?.canAddBall ? 'is-primary' : ''}
                disabled={!pairedSnapshot?.canAddBall}
                onClick={() => {
                  soundFeedback.unlock()
                  connRef.current?.send({ type: 'web-action', action: 'add-ball' })
                }}
              >
                {t.trayAddBall}
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFeedback.unlock()
                  connRef.current?.send({ type: 'web-action', action: 'toss', strength: 1 })
                }}
              >
                {t.trayToss}
              </button>
              <button type="button" onClick={recenter}>
                {t.mobileRecenter}
              </button>
            </>
          )
        ) : (
          <>
            <button
              type="button"
              className={soloHud.canAddBall ? 'is-primary' : ''}
              disabled={!driver || !soloHud.canAddBall}
              onClick={() => {
                soundFeedback.unlock()
                driver?.addBall()
              }}
            >
              {t.trayAddBall}
            </button>
            <button
              type="button"
              className={!soloHud.canAddBall ? 'is-primary' : ''}
              disabled={!driver || !soloHud.hasActive}
              onClick={() => {
                soundFeedback.unlock()
                driver?.triggerToss(1)
              }}
            >
              {t.trayToss}
            </button>
            <button type="button" onClick={recenter}>
              {t.mobileRecenter}
            </button>
            <button type="button" onClick={() => driver?.restart(DEFAULT_WEB_PLAY_SETTINGS)}>
              {t.reset}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => {
            const next = !muted
            setMuted(next)
            soundFeedback.setMuted(next)
          }}
        >
          {muted ? t.trayMuted : t.traySound}
        </button>
      </footer>

      <NativeDialog open={deviceDialogOpen} title={t.mobileBtnDevice} onClose={() => setDeviceDialogOpen(false)}>
        <DeviceAppearancePicker
          compact
          appearance={appearance}
          onUserChange={(profileId) => {
            userPickedProfileRef.current = profileId
            if (isPairedMode) sendLocalDeviceInfo(profileId)
          }}
          onFinishChange={(finishId) => {
            userPickedFinishRef.current = finishId
            if (isPairedMode) sendLocalDeviceInfo(undefined, finishId)
          }}
          onAutoMatch={() => {
            userPickedProfileRef.current = null
            if (isPairedMode) sendLocalDeviceInfo(null)
          }}
        />
        <div className="webplay-dialog-actions">
          <button type="button" autoFocus onClick={() => setDeviceDialogOpen(false)}>
            {t.done}
          </button>
        </div>
      </NativeDialog>

      <NativeDialog open={pairDialogOpen} title={t.mobilePairTitle} onClose={() => setPairDialogOpen(false)}>
        <p>{t.mobilePairDesc}</p>
        <form className="mobile-pair-form" onSubmit={handleJoinRoom}>
          <input
            type="text"
            value={codeDraft}
            onChange={(e) => setCodeDraft(e.target.value.toUpperCase())}
            placeholder="ABC-234"
            maxLength={8}
            autoCapitalize="characters"
            autoCorrect="off"
            aria-label="Room code"
            autoFocus
          />
          {codeError && <p style={{ margin: 0, color: 'var(--error)' }}>{codeError}</p>}
          <div className="webplay-dialog-actions">
            <button type="button" onClick={() => setPairDialogOpen(false)}>{t.mobileCancel}</button>
            <button type="submit" className="spatial-primary" style={{ width: 'auto' }}>{t.mobileConnect}</button>
          </div>
        </form>
      </NativeDialog>
    </div>
  )
}
