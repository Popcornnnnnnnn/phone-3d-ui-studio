import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type PhoneFinishId,
  type PhoneProfileId,
} from '../../shared/phoneGeometry.mjs'
import {
  formatRoomCode,
  normalizeRoomCode,
  type WebDeviceMessage,
  type WebWorldSnapshot,
} from '../../shared/webPlayProtocol.mjs'
import { formatDemoScreenLabel, useI18n } from '../i18n'
import { usePhoneAppearance } from '../model/usePhoneAppearance'
import { DEMO_SCREENS, type DemoScreenId } from '../studio/demoScreens'
import { DeviceAppearancePicker } from './DeviceAppearancePicker'
import {
  detectLocalDeviceInfo,
  inferPhoneFromDeviceInfo,
  type DetectedDeviceInfo,
} from './deviceDetect'
import { NativeDialog } from './NativeDialog'
import {
  applyTabletopYaw,
  calibrateTabletopYaw,
  orientationToBodyQuaternion,
  requestMotionPermissions,
} from './phoneSensors'
import {
  RoomConnection,
  type RoomConnectionStatus,
  type RoomTelemetry,
} from './roomConnection'
import './webplay.css'
import './mobile.css'

const P2P_POSE_INTERVAL_MS = 16
const RELAY_POSE_INTERVAL_FAST_MS = 33
const RELAY_POSE_INTERVAL_MED_MS = 45
const RELAY_POSE_INTERVAL_SLOW_MS = 60
const RELAY_KEEPALIVE_MS = 400
const RELAY_STATIONARY_DOT = 0.999995

function quantizeQuaternion(q: [number, number, number, number]): [number, number, number, number] {
  return [
    Math.round(q[0] * 10_000) / 10_000,
    Math.round(q[1] * 10_000) / 10_000,
    Math.round(q[2] * 10_000) / 10_000,
    Math.round(q[3] * 10_000) / 10_000,
  ]
}

function relayPoseIntervalForRtt(rttMs: number | null): number {
  if (rttMs === null || rttMs <= 90) return RELAY_POSE_INTERVAL_FAST_MS
  if (rttMs <= 180) return RELAY_POSE_INTERVAL_MED_MS
  return RELAY_POSE_INTERVAL_SLOW_MS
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

  const [gateOpen, setGateOpen] = useState(() => initialRoomCode !== null)
  const [motionActive, setMotionActive] = useState(false)
  const [permissionNote, setPermissionNote] = useState<string | null>(null)

  const [roomStatus, setRoomStatus] = useState<RoomConnectionStatus>('idle')
  const [roomTelemetry, setRoomTelemetry] = useState<RoomTelemetry>({
    rttMs: null,
    iceState: 'idle',
    p2pAttempts: 0,
  })
  const [pairedSnapshot, setPairedSnapshot] = useState<WebWorldSnapshot | null>(null)
  const connRef = useRef<RoomConnection | null>(null)
  const roomStatusRef = useRef<RoomConnectionStatus>('idle')
  const rttMsRef = useRef<number | null>(null)
  const lastSentQuatRef = useRef<[number, number, number, number] | null>(null)

  const [codeDraft, setCodeDraft] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)

  const rawBodyQuatRef = useRef<[number, number, number, number] | null>(null)
  const pairedCalRef = useRef<ReturnType<typeof calibrateTabletopYaw>>(null)
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)
  const lastPoseSendMsRef = useRef(0)

  const releaseWakeLock = useCallback(() => {
    const sentinel = wakeLockRef.current
    wakeLockRef.current = null
    if (sentinel) {
      void sentinel.release().catch(() => {})
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      releaseWakeLock()
    }
  }, [releaseWakeLock])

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
    roomStatusRef.current = roomStatus
    if (roomStatus !== 'paired-relay' && roomStatus !== 'paired-p2p') {
      lastSentQuatRef.current = null
    }
  }, [roomStatus])

  useEffect(() => {
    rttMsRef.current = roomTelemetry.rttMs
  }, [roomTelemetry.rttMs])

  useEffect(() => {
    if (!roomCode) {
      connRef.current?.close()
      connRef.current = null
      return
    }

    const conn = new RoomConnection({
      roomCode,
      role: 'phone',
      onStatus: (next) => {
        setRoomStatus(next)
      },
      onTelemetry: (next) => {
        setRoomTelemetry(next)
      },
      onMessage: (msg) => {
        if (msg.type === 'web-world') {
          setPairedSnapshot(msg)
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

  const recenter = useCallback(() => {
    const raw = rawBodyQuatRef.current
    if (!raw) return
    pairedCalRef.current = calibrateTabletopYaw(raw)
  }, [])

  useEffect(() => {
    if (!motionActive || !isPairedMode) return

    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.alpha === null || event.beta === null || event.gamma === null) return
      const screenAngle = window.screen?.orientation?.angle ?? 0
      const body = orientationToBodyQuaternion(event.alpha, event.beta, event.gamma, screenAngle)
      rawBodyQuatRef.current = body

      if (!pairedCalRef.current) pairedCalRef.current = calibrateTabletopYaw(body)
      const calibrated = applyTabletopYaw(body, pairedCalRef.current)

      const isP2P = roomStatusRef.current === 'paired-p2p'
      const intervalMs = isP2P
        ? P2P_POSE_INTERVAL_MS
        : relayPoseIntervalForRtt(rttMsRef.current)
      const now = performance.now()
      const elapsed = now - lastPoseSendMsRef.current
      if (elapsed >= intervalMs) {
        const quantized = quantizeQuaternion(calibrated)
        const prev = lastSentQuatRef.current
        if (!isP2P && prev && elapsed < RELAY_KEEPALIVE_MS) {
          const dot = Math.abs(
            prev[0] * quantized[0] +
            prev[1] * quantized[1] +
            prev[2] * quantized[2] +
            prev[3] * quantized[3],
          )
          if (dot >= RELAY_STATIONARY_DOT) return
        }
        lastPoseSendMsRef.current = now
        lastSentQuatRef.current = quantized
        seqRef.current += 1
        connRef.current?.send(
          { type: 'web-pose', seq: seqRef.current, sentAtMs: Date.now(), quaternion: quantized },
          { droppable: true },
        )
      }
    }

    window.addEventListener('deviceorientation', onOrientation)
    return () => {
      window.removeEventListener('deviceorientation', onOrientation)
    }
  }, [isPairedMode, motionActive])

  const startWithSensors = useCallback(async () => {
    const result = await requestMotionPermissions()
    if (result === 'granted') {
      setMotionActive(true)
      setPermissionNote(null)
    } else {
      setMotionActive(false)
      setPermissionNote(
        result === 'denied'
          ? locale === 'zh'
            ? '未授予运动传感器权限，仍可点击下方按钮遥控桌面端画面。'
            : 'Motion permission was denied. You can still control desktop screens below.'
          : locale === 'zh'
            ? '当前浏览器不支持运动传感器，可使用下方远程遥控按钮。'
            : 'Motion sensors are unavailable here. Use the screen remote controls below.',
      )
    }
    if ('wakeLock' in navigator && !wakeLockRef.current) {
      void navigator.wakeLock
        .request('screen')
        .then((sentinel) => {
          if (!mountedRef.current) {
            void sentinel.release().catch(() => {})
            return
          }
          wakeLockRef.current = sentinel
        })
        .catch(() => {})
    }
    setGateOpen(false)
  }, [locale])

  const roomShort = formatRoomCode(roomCode ?? '')
  const rttSuffix =
    roomTelemetry.rttMs !== null ? ` · ${Math.max(1, roomTelemetry.rttMs)} ms` : ''
  const pairedLabel =
    roomStatus === 'paired-p2p'
      ? locale === 'zh'
        ? `房间 ${roomShort} · P2P 直连${rttSuffix}`
        : `Room ${roomShort} · Direct P2P${rttSuffix}`
      : roomStatus === 'paired-relay'
        ? locale === 'zh'
          ? `房间 ${roomShort} · 云端中继${rttSuffix}`
          : `Room ${roomShort} · Cloud Relay${rttSuffix}`
        : roomStatus === 'waiting-peer'
          ? locale === 'zh'
            ? `房间 ${roomShort} · 等待桌面端`
            : `Room ${roomShort} · Waiting desktop`
          : roomStatus === 'replaced'
            ? locale === 'zh'
              ? `房间 ${roomShort} · 已被新会话接管`
              : `Room ${roomShort} · Replaced`
            : roomStatus === 'unavailable'
              ? locale === 'zh'
                ? '信令服务暂不可达'
                : 'Signaling server unreachable'
              : roomStatus === 'closed'
                ? locale === 'zh'
                  ? '房间已断开'
                  : 'Room disconnected'
                : locale === 'zh'
                  ? '正在连接桌面端…'
                  : 'Connecting to desktop…'

  const handleJoinRoom = (e: React.FormEvent) => {
    e.preventDefault()
    const normalized = normalizeRoomCode(codeDraft)
    if (!normalized) {
      setCodeError(t.mobileCodeInvalid)
      return
    }
    setCodeError(null)
    pairedCalRef.current = null
    setRoomCode(normalized)
    setGateOpen(true)
    const url = new URL(window.location.href)
    url.searchParams.set('pair', normalized)
    window.history.replaceState(null, '', url)
  }

  const leaveRoom = () => {
    setRoomCode(null)
    setRoomStatus('idle')
    setRoomTelemetry({ rttMs: null, iceState: 'idle', p2pAttempts: 0 })
    setPairedSnapshot(null)
    setGateOpen(false)
    setMotionActive(false)
    releaseWakeLock()
    pairedCalRef.current = null
    const url = new URL(window.location.href)
    url.searchParams.delete('pair')
    window.history.replaceState(null, '', url)
  }

  return (
    <div className="mobile-play-shell">
      <header className="mobile-play-header">
        <div className="mobile-play-title">
          <strong>{isPairedMode ? t.mobileHeaderController : t.mobileHeaderStandby}</strong>
          <span>{isPairedMode ? pairedLabel : t.mobileHintStandby}</span>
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
          {isPairedMode ? (
            <button type="button" onClick={leaveRoom}>
              {t.mobileBtnDisconnect}
            </button>
          ) : (
            <button type="button" onClick={onSwitchToDesktop}>
              {t.mobileBtnDesktop}
            </button>
          )}
        </div>
      </header>

      <main className="mobile-play-stage">
        {isPairedMode ? (
          <div className="mobile-showcase-remote">
            {roomStatus === 'paired-relay' && (
              <div className="mobile-relay-banner" role="note">
                {t.mobileRelayHint}
              </div>
            )}
            {permissionNote && (
              <div className="mobile-relay-banner" role="status">
                {permissionNote}
              </div>
            )}
            <h2>{t.mobileRemoteTitle}</h2>
            {pairedSnapshot?.activeScreenId === 'local-video' ? (
              <p className="mobile-remote-copy">{t.mobileRemoteVideoHelp}</p>
            ) : pairedSnapshot?.activeScreenId === 'display-capture' ||
              pairedSnapshot?.activeScreenId === 'web-embed' ? (
              <p className="mobile-remote-copy">{t.mobileRemoteTabHelp}</p>
            ) : (
              <>
                <p className="mobile-remote-copy">{t.mobileRemoteDemoHelp}</p>
                <div className="mobile-remote-row">
                  {DEMO_SCREENS.map((scr) => (
                    <button
                      key={scr.id}
                      type="button"
                      className={pairedSnapshot?.activeScreenId === scr.id ? 'is-primary' : ''}
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: scr.id,
                          control: 'select-screen',
                          value: scr.id,
                        })
                      }
                    >
                      {formatDemoScreenLabel(locale, scr.id, scr.label)}
                    </button>
                  ))}
                </div>
                {((pairedSnapshot?.activeScreenId as DemoScreenId | undefined) ?? 'audio') === 'audio' && (
                  <div className="mobile-remote-row">
                    <button
                      type="button"
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: 'audio',
                          control: 'prev-track',
                        })
                      }
                    >
                      {t.prev}
                    </button>
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: 'audio',
                          control: 'toggle-play',
                        })
                      }
                    >
                      {`${t.play} / ${t.pause}`}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: 'audio',
                          control: 'next-track',
                        })
                      }
                    >
                      {t.next}
                    </button>
                  </div>
                )}
                {pairedSnapshot?.activeScreenId === 'weather' && (
                  <div className="mobile-remote-row">
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: 'weather',
                          control: 'cycle-weather',
                        })
                      }
                    >
                      {t.mobileSwitchWeather}
                    </button>
                  </div>
                )}
                {pairedSnapshot?.activeScreenId === 'notifications' && (
                  <div className="mobile-remote-row">
                    <button
                      type="button"
                      className="is-primary"
                      onClick={() =>
                        connRef.current?.send({
                          type: 'web-ui-event',
                          screenId: 'notifications',
                          control: 'cycle-notification',
                        })
                      }
                    >
                      {t.mobileNextCard}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="mobile-standby-shell">
            <div className="mobile-standby-card">
              <span className="mobile-standby-kicker">{t.mobileStandbyKicker}</span>
              <h1>{t.mobileStandbyTitle}</h1>
              <p>{t.mobileStandbyDesc}</p>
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
                />
                {codeError && <p className="mobile-code-error">{codeError}</p>}
                <button type="submit" className="is-primary">
                  {t.mobileConnect}
                </button>
              </form>
              <button type="button" className="mobile-secondary-cta" onClick={onSwitchToDesktop}>
                {t.mobileStandbyDesktopCta}
              </button>
              <p className="mobile-standby-note">{t.mobileStandbyNote}</p>
            </div>
          </div>
        )}

        {isPairedMode && gateOpen && (
          <div className="mobile-play-gate">
            <div className="mobile-gate-card">
              <h1>{t.mobileGateTitlePaired}</h1>
              <p>{t.mobileGateDescPaired}</p>
              <button type="button" className="is-primary" onClick={() => void startWithSensors()}>
                {t.mobileGateBtnPaired}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMotionActive(false)
                  setGateOpen(false)
                }}
              >
                {t.mobileGateBtnNoGyro}
              </button>
            </div>
          </div>
        )}
      </main>

      {isPairedMode && (
        <footer className="mobile-play-bar">
          {motionActive ? (
            <button type="button" className="is-primary" onClick={recenter}>
              {t.mobileRecenter}
            </button>
          ) : (
            <button type="button" className="is-primary" onClick={() => void startWithSensors()}>
              {t.mobileEnableMotion}
            </button>
          )}
        </footer>
      )}

      <NativeDialog
        open={deviceDialogOpen}
        title={t.mobileBtnDevice}
        onClose={() => setDeviceDialogOpen(false)}
      >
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
    </div>
  )
}
