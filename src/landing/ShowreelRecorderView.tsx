import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Euler, Quaternion, type Group } from 'three'
import { PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { useAppearance, type Appearance } from '../appearance'
import { useI18n } from '../i18n'
import { IPhone17Model } from '../scene/IPhone17Model'
import { createBrowserLiveRenderScheduler } from '../scene/liveRenderScheduler'
import { StudioEnvironment } from '../scene/StudioEnvironment'
import { DemoScreenRenderer, type DemoScreenId } from '../studio/demoScreens'
import { findStudioPreset } from '../studio/presets'
import type { ScreenMedia } from '../studio/screenMedia'
import { PairPhoneControl } from '../webplay/PairPhoneControl'
import { useRoomVideoMedia } from '../webplay/useRoomVideoMedia'
import { useSharedRoom } from '../webplay/useSharedRoom'
import { StudioSelect } from '../workspace/StudioSelect'
import {
  sampleShowreelPose,
  type QuaternionTuple,
  type ShowreelChapterId,
  type ShowreelPoseSample,
  type ShowreelTrackData,
  type Vector3Tuple,
} from './showreelManifest'
import './recorder.css'

type DriverMode = 'paired' | 'guided'
type RecorderPhase = 'standby' | 'countdown' | 'recording' | 'review'
type PreviewLayout = 'split' | 'composite'

function computeGuidedPose(
  chapter: ShowreelChapterId,
  elapsedSec: number,
): { q: QuaternionTuple; p: Vector3Tuple; screenId: DemoScreenId; cueIndex: 0 | 1 | 2 | 3 } {
  const loopT = elapsedSec % 8
  const cueIndex: 0 | 1 | 2 | 3 =
    loopT < 2 ? 0 : loopT < 4 ? 1 : loopT < 6 ? 2 : 3

  const euler = new Euler(0, 0, 0, 'YXZ')
  let px = 0
  let py = 0.08
  let pz = 0

  if (chapter === 'sync') {
    const pitch = loopT < 2 ? Math.sin(loopT * Math.PI) * 0.14 : Math.sin((elapsedSec - 2) * 1.9) * 0.28
    const roll = loopT >= 2 && loopT < 6 ? Math.sin((loopT - 2) * (Math.PI / 2)) * 0.42 : Math.cos(elapsedSec * 1.3) * 0.14
    const yaw = Math.sin(elapsedSec * 1.4) * 0.46
    euler.set(pitch, yaw, roll, 'YXZ')
  } else if (chapter === 'screen') {
    euler.set(Math.sin(elapsedSec * 0.9) * 0.12, Math.sin(elapsedSec * 0.75) * 0.34, Math.cos(elapsedSec * 0.8) * 0.08, 'YXZ')
  } else {
    euler.set(
      -0.2 + Math.sin(elapsedSec * 1.2) * 0.25,
      Math.sin(elapsedSec * 0.85) * 0.72,
      Math.sin(elapsedSec * 1.35) * 0.22,
      'YXZ',
    )
    px = Math.sin(elapsedSec * 0.95) * 0.22
    py = 0.16 + Math.sin(elapsedSec * 1.3) * 0.12
    pz = Math.cos(elapsedSec * 1.05) * 0.14
  }

  const q = new Quaternion().setFromEuler(euler)
  const screenId: DemoScreenId =
    chapter === 'sync'
      ? 'audio'
      : chapter === 'screen'
        ? (['weather', 'audio', 'notifications'] as const)[Math.floor(loopT / 2.67) % 3]
        : 'notifications'

  return {
    q: [q.x, q.y, q.z, q.w],
    p: [px, py, pz],
    screenId,
    cueIndex,
  }
}

function RecorderPhoneRig({
  chapter,
  phase,
  driverMode,
  track,
  renderer,
  screenVideoMedia,
  peerPoseRef,
  playbackVideoRef,
  recordingActiveRef,
  recordingStartMsRef,
  samplesBufferRef,
  onCueIndexChange,
}: {
  chapter: ShowreelChapterId
  phase: RecorderPhase
  driverMode: DriverMode
  track: ShowreelTrackData | null
  renderer: DemoScreenRenderer
  screenVideoMedia: ScreenMedia | null
  peerPoseRef: React.RefObject<QuaternionTuple | null>
  playbackVideoRef: React.RefObject<HTMLVideoElement | null>
  recordingActiveRef: React.RefObject<boolean>
  recordingStartMsRef: React.RefObject<number>
  samplesBufferRef: React.RefObject<ShowreelPoseSample[]>
  onCueIndexChange: (cue: 0 | 1 | 2 | 3) => void
}) {
  const rigRef = useRef<Group>(null)
  const targetQuat = useMemo(() => new Quaternion(), [])
  const lastSampleMsRef = useRef(-100)
  const lastScreenRef = useRef<DemoScreenId>('audio')
  const lastCueRef = useRef<0 | 1 | 2 | 3>(0)
  const profile = PHONE_PROFILES['iphone-17-pro']

  useEffect(() => {
    const initialScreen: DemoScreenId =
      chapter === 'sync' ? 'audio' : chapter === 'screen' ? 'weather' : 'notifications'
    renderer.handleControl('select-screen', initialScreen)
    lastScreenRef.current = initialScreen
  }, [chapter, renderer])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const videoEl = playbackVideoRef.current

    if (phase === 'review' && track && track.samples.length > 0 && videoEl) {
      const sampled = sampleShowreelPose(track, videoEl.currentTime)
      if (sampled && rigRef.current) {
        targetQuat.set(sampled.q[0], sampled.q[1], sampled.q[2], sampled.q[3])
        const alpha = 1 - Math.exp(-dt * 28)
        rigRef.current.quaternion.slerp(targetQuat, alpha)
        rigRef.current.position.set(sampled.p[0] * 0.7, 0.08 + sampled.p[1] * 0.7, sampled.p[2] * 0.7)
      }
      if (!screenVideoMedia) {
        renderer.draw(state.clock.elapsedTime * 1000, { x: 0, y: 0 })
      }
      return
    }

    const guided = computeGuidedPose(chapter, state.clock.elapsedTime)
    if (guided.cueIndex !== lastCueRef.current) {
      lastCueRef.current = guided.cueIndex
      onCueIndexChange(guided.cueIndex)
    }
    if (guided.screenId !== lastScreenRef.current && !screenVideoMedia) {
      lastScreenRef.current = guided.screenId
      renderer.handleControl('select-screen', guided.screenId)
    }

    const activePeer = driverMode === 'paired' ? peerPoseRef.current : null
    const qTuple: QuaternionTuple = activePeer ?? guided.q
    const pTuple: Vector3Tuple = activePeer ? [0, 0.08, 0] : guided.p

    targetQuat.set(qTuple[0], qTuple[1], qTuple[2], qTuple[3])
    if (rigRef.current) {
      const alpha = 1 - Math.exp(-dt * 24)
      rigRef.current.quaternion.slerp(targetQuat, alpha)
      rigRef.current.position.set(pTuple[0], pTuple[1], pTuple[2])
    }

    if (recordingActiveRef.current) {
      const nowPerf = performance.now()
      const elapsedMs = Math.max(0, nowPerf - recordingStartMsRef.current)
      if (elapsedMs - lastSampleMsRef.current >= 15.5) {
        lastSampleMsRef.current = elapsedMs
        samplesBufferRef.current.push({
          tMs: Math.round(elapsedMs * 10) / 10,
          q: [
            Number(qTuple[0].toFixed(4)),
            Number(qTuple[1].toFixed(4)),
            Number(qTuple[2].toFixed(4)),
            Number(qTuple[3].toFixed(4)),
          ],
          p: [
            Number(pTuple[0].toFixed(3)),
            Number(pTuple[1].toFixed(3)),
            Number(pTuple[2].toFixed(3)),
          ],
        })
      }
    } else {
      lastSampleMsRef.current = -100
    }

    if (!screenVideoMedia) {
      renderer.draw(state.clock.elapsedTime * 1000, { x: qTuple[2] * 0.8, y: -qTuple[0] * 0.8 })
    }
  })

  return (
    <group ref={rigRef} position={[0, 0.08, 0]}>
      <IPhone17Model
        externallyDriven
        animate={false}
        view="hero"
        orientation="portrait"
        screenMedia={screenVideoMedia ?? renderer.media}
        profile={profile}
        finishId="natural"
      />
    </group>
  )
}

export default function ShowreelRecorderView({
  initialChapter = 'sync',
  onExitRecorder,
}: {
  initialChapter?: ShowreelChapterId
  onExitRecorder: () => void
}) {
  const { appearance, colorScheme } = useAppearance()
  const { locale, toggleLocale, t } = useI18n()
  const sharedRoom = useSharedRoom(true)
  const liveRenderScheduler = useMemo(() => createBrowserLiveRenderScheduler('vsync'), [])
  const roomVideo = useRoomVideoMedia(
    sharedRoom.remoteVideoStream,
    liveRenderScheduler,
    'Paired Phone Screen',
  )
  const renderer = useMemo(() => new DemoScreenRenderer(), [])
  const interactingRef = useRef(false)
  useEffect(() => () => renderer.dispose(), [renderer])

  const preset = useMemo(
    () => findStudioPreset(colorScheme === 'dark' ? 'warm' : 'studio'),
    [colorScheme],
  )

  const [chapter, setChapter] = useState<ShowreelChapterId>(initialChapter)
  const [driverModeOverride, setDriverModeOverride] = useState<DriverMode | null>(null)
  const driverMode: DriverMode = driverModeOverride ?? (sharedRoom.paired ? 'paired' : 'guided')
  const [phase, setPhase] = useState<RecorderPhase>('standby')
  const [previewLayout, setPreviewLayout] = useState<PreviewLayout>('split')
  const [pairDialogOpen, setPairDialogOpen] = useState(false)

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([])
  const [selectedCameraId, setSelectedCameraId] = useState<string>('')
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [mirrorCamera, setMirrorCamera] = useState(true)
  const [durationSec, setDurationSec] = useState<6 | 8 | 12>(8)
  const [countdownVal, setCountdownVal] = useState<number>(3)
  const [sampleCount, setSampleCount] = useState<number>(0)
  const [cueIndex, setCueIndex] = useState<0 | 1 | 2 | 3>(0)

  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null)
  const [recordedIsCameraBlob, setRecordedIsCameraBlob] = useState(false)
  const [videoDurationSec, setVideoDurationSec] = useState(8)
  const [currentTimeSec, setCurrentTimeSec] = useState(0)
  const [reviewPlaying, setReviewPlaying] = useState(true)
  const [track, setTrack] = useState<ShowreelTrackData | null>(null)
  const [screenVideoUrl, setScreenVideoUrl] = useState<string | null>(null)
  const [screenEntry, setScreenEntry] = useState<{ url: string; media: ScreenMedia } | null>(null)
  const localScreenMedia =
    screenVideoUrl && screenEntry?.url === screenVideoUrl ? screenEntry.media : null
  const [copiedCmd, setCopiedCmd] = useState(false)

  const cameraVideoRef = useRef<HTMLVideoElement | null>(null)
  const playbackVideoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const recordingActiveRef = useRef(false)
  const recordingStartMsRef = useRef(0)
  const samplesBufferRef = useRef<ShowreelPoseSample[]>([])
  const countdownTimerRef = useRef<number | null>(null)
  const autoStopTimerRef = useRef<number | null>(null)

  useEffect(() => {
    if (phase !== 'recording') return
    const timer = window.setInterval(() => {
      setSampleCount(samplesBufferRef.current.length)
    }, 100)
    return () => window.clearInterval(timer)
  }, [phase])

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop())
      streamRef.current = null
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null
    }
    setCameraActive(false)
  }, [])

  useEffect(() => {
    return () => {
      if (countdownTimerRef.current !== null) window.clearInterval(countdownTimerRef.current)
      if (autoStopTimerRef.current !== null) window.clearTimeout(autoStopTimerRef.current)
      stopCamera()
    }
  }, [stopCamera])

  useEffect(() => {
    return () => {
      if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl)
    }
  }, [recordedVideoUrl])

  useEffect(() => {
    return () => {
      if (screenVideoUrl) URL.revokeObjectURL(screenVideoUrl)
    }
  }, [screenVideoUrl])

  const startCamera = useCallback(
    async (deviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError(t.recCamUnavailable)
        return
      }
      setCameraError(null)
      stopCamera()
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } }
            : { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
          audio: false,
        })
        streamRef.current = stream
        setCameraActive(true)
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream
          void cameraVideoRef.current.play().catch(() => {})
        }
        const devices = await navigator.mediaDevices.enumerateDevices()
        const videoInputs = devices.filter((d) => d.kind === 'videoinput')
        setCameras(videoInputs)
        const trackDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId
        if (trackDeviceId) setSelectedCameraId(trackDeviceId)
      } catch (err) {
        setCameraError(err instanceof Error ? err.message : t.recCamUnavailable)
      }
    },
    [stopCamera, t.recCamUnavailable],
  )

  useEffect(() => {
    if (cameraActive && cameraVideoRef.current && streamRef.current) {
      cameraVideoRef.current.srcObject = streamRef.current
      void cameraVideoRef.current.play().catch(() => {})
    }
  }, [cameraActive, phase])

  // Secondary screen recording VideoTexture setup for Chapter 02
  useEffect(() => {
    if (!screenVideoUrl) return
    let cancelled = false
    const video = document.createElement('video')
    video.src = screenVideoUrl
    video.muted = true
    video.loop = true
    video.playsInline = true
    const onLoaded = () => {
      if (cancelled) return
      setScreenEntry({
        url: screenVideoUrl,
        media: {
          kind: 'video',
          name: 'Screen Capture',
          width: video.videoWidth || 585,
          height: video.videoHeight || 1266,
          element: video,
        },
      })
      if (reviewPlaying) void video.play().catch(() => {})
    }
    video.addEventListener('loadedmetadata', onLoaded)
    return () => {
      cancelled = true
      video.removeEventListener('loadedmetadata', onLoaded)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  }, [reviewPlaying, screenVideoUrl])

  // Keep secondary screen recording synced to playback video + offsetMs
  useEffect(() => {
    if (phase !== 'review' || !localScreenMedia || localScreenMedia.kind !== 'video') return
    const screenEl = localScreenMedia.element
    const handEl = playbackVideoRef.current
    if (reviewPlaying) void screenEl.play().catch(() => {})
    else screenEl.pause()

    if (!handEl) return
    const timer = window.setInterval(() => {
      const offsetSec = (track?.offsetMs ?? 0) / 1000
      const targetTime = Math.max(0, handEl.currentTime + offsetSec)
      if (Math.abs(screenEl.currentTime - targetTime) > 0.05) {
        screenEl.currentTime = targetTime
      }
    }, 80)
    return () => window.clearInterval(timer)
  }, [localScreenMedia, phase, reviewPlaying, track?.offsetMs])

  const finishRecording = useCallback(() => {
    recordingActiveRef.current = false
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current)
      autoStopTimerRef.current = null
    }
    const collected = [...samplesBufferRef.current]
    const lastMs = collected.length > 0 ? collected[collected.length - 1].tMs : durationSec * 1000
    const nextTrack: ShowreelTrackData = {
      version: 1,
      chapter,
      offsetMs: 0,
      trimStartSec: 0,
      trimEndSec: Number((lastMs / 1000).toFixed(2)),
      gain: 1,
      samples: collected,
    }
    setTrack(nextTrack)
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop()
    } else {
      setPhase('review')
      setReviewPlaying(true)
    }
  }, [chapter, durationSec])

  const beginRecordingNow = useCallback(() => {
    samplesBufferRef.current = []
    setSampleCount(0)
    recordingStartMsRef.current = performance.now()
    recordingActiveRef.current = true
    setPhase('recording')

    if (cameraActive && streamRef.current && typeof MediaRecorder !== 'undefined') {
      chunksRef.current = []
      const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
      const mimeType = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m))
      const recorder = mimeType
        ? new MediaRecorder(streamRef.current, { mimeType, videoBitsPerSecond: 6_000_000 })
        : new MediaRecorder(streamRef.current)
      mediaRecorderRef.current = recorder
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data)
      }
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'video/webm' })
        const url = URL.createObjectURL(blob)
        setRecordedVideoUrl(url)
        setRecordedIsCameraBlob(true)
        setPhase('review')
        setReviewPlaying(true)
      }
      recorder.start(120)
    } else if (recordedVideoUrl && playbackVideoRef.current) {
      playbackVideoRef.current.currentTime = 0
      void playbackVideoRef.current.play().catch(() => {})
    }

    autoStopTimerRef.current = window.setTimeout(() => {
      finishRecording()
    }, durationSec * 1000)
  }, [cameraActive, durationSec, finishRecording, recordedVideoUrl])

  const startCountdownRecording = useCallback(() => {
    if (countdownTimerRef.current !== null) window.clearInterval(countdownTimerRef.current)
    setCountdownVal(3)
    setPhase('countdown')
    let count = 3
    countdownTimerRef.current = window.setInterval(() => {
      count -= 1
      if (count <= 0) {
        if (countdownTimerRef.current !== null) {
          window.clearInterval(countdownTimerRef.current)
          countdownTimerRef.current = null
        }
        beginRecordingNow()
      } else {
        setCountdownVal(count)
      }
    }, 900)
  }, [beginRecordingNow])

  const handleImportHandVideo = (file: File) => {
    stopCamera()
    const url = URL.createObjectURL(file)
    setRecordedVideoUrl(url)
    setRecordedIsCameraBlob(false)
    setPhase('review')
    setReviewPlaying(true)
    if (!track) {
      // Seed a baseline track so the user can either adjust/cheat or record a live pose pass
      const samples: ShowreelPoseSample[] = []
      for (let t = 0; t <= 8000; t += 16) {
        const guided = computeGuidedPose(chapter, t / 1000)
        samples.push({ tMs: t, q: guided.q, p: guided.p })
      }
      setTrack({
        version: 1,
        chapter,
        offsetMs: 0,
        trimStartSec: 0,
        trimEndSec: 8,
        gain: 1,
        samples,
      })
    }
  }

  const handleImportTrackJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as ShowreelTrackData
      if (parsed && parsed.version === 1 && Array.isArray(parsed.samples)) {
        setTrack(parsed)
        setPhase('review')
      }
    } catch {
      /* ignore invalid track json */
    }
  }

  const handleCalibration = () => {
    if (!track) return
    const raw = sampleShowreelPose({ ...track, zeroQuat: undefined, gain: 1 }, currentTimeSec)
    if (!raw) return
    setTrack({ ...track, zeroQuat: raw.q })
  }

  const updateTrackPatch = (patch: Partial<ShowreelTrackData>) => {
    setTrack((prev) => (prev ? { ...prev, ...patch } : prev))
  }

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const handleDownloadTrack = () => {
    if (!track) return
    const payload = JSON.stringify(track, null, 2)
    downloadBlob(new Blob([payload], { type: 'application/json' }), `${chapter}-track.json`)
  }

  const handleDownloadVideo = async () => {
    if (!recordedVideoUrl) return
    const res = await fetch(recordedVideoUrl)
    const blob = await res.blob()
    downloadBlob(blob, `${chapter}-hand.${recordedIsCameraBlob ? 'webm' : 'mp4'}`)
  }

  const installCommand = `node scripts/install-showreel-clip.mjs --chapter ${chapter} --video ~/Downloads/${chapter}-hand.webm --track ~/Downloads/${chapter}-track.json --offset ${track?.offsetMs ?? 0}${mirrorCamera ? ' --mirror' : ''}`

  const cueLabels = [t.recCue1, t.recCue2, t.recCue3, t.recCue4]
  const activeScreenMedia = localScreenMedia ?? roomVideo.media

  return (
    <div className="recorder-shell">
      <header className="recorder-topbar">
        <div className="recorder-topbar-left">
          <button type="button" className="recorder-back-btn" onClick={onExitRecorder}>
            {t.recBackHome}
          </button>
          <div className="recorder-chapter-tabs" role="tablist" aria-label={t.recTitle}>
            {([
              ['sync', t.landingChap1Tab],
              ['screen', t.landingChap2Tab],
              ['pose', t.landingChap3Tab],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={chapter === id}
                className={chapter === id ? 'is-active' : ''}
                onClick={() => setChapter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="recorder-topbar-right">
          <PairPhoneControl
            sharedRoom={sharedRoom}
            open={pairDialogOpen}
            onOpenChange={setPairDialogOpen}
          />
          <StudioSelect
            variant="hud"
            align="right"
            prefix={t.themePrefix}
            ariaLabel={t.themePrefix}
            value={appearance}
            options={[
              { value: 'light', label: t.themeMist },
              { value: 'dark', label: t.themeCryo },
              { value: 'system', label: t.themeAuto },
            ]}
            onChange={(next) => {
              window.phoneStudioSetAppearance(next as Appearance)
            }}
          />
          <button
            type="button"
            className="igloo-bracket-btn lang-toggle-btn"
            aria-label="Switch language"
            onClick={toggleLocale}
          >
            <span className={locale === 'zh' ? 'is-active' : ''}>中</span>
            <span className="lang-sep" aria-hidden="true">/</span>
            <span className={locale === 'en' ? 'is-active' : ''}>EN</span>
          </button>
        </div>
      </header>

      <div className="recorder-controls-strip">
        <div className="recorder-control-group">
          <button
            type="button"
            className={cameraActive ? 'recorder-btn is-active' : 'recorder-btn'}
            onClick={() => void startCamera()}
          >
            {cameraActive ? t.recCamRestart : t.recCamStart}
          </button>
          {cameras.length > 1 && (
            <select
              className="recorder-inline-select"
              aria-label="Camera source"
              value={selectedCameraId}
              onChange={(e) => void startCamera(e.currentTarget.value)}
            >
              {cameras.map((cam, idx) => (
                <option key={cam.deviceId} value={cam.deviceId}>
                  {cam.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}
          <label className="recorder-btn recorder-file-label">
            <span>{t.recImportVideo}</span>
            <input
              type="file"
              accept="video/*"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                if (file) handleImportHandVideo(file)
                e.currentTarget.value = ''
              }}
            />
          </label>
          <label className="recorder-btn recorder-file-label">
            <span>{t.recImportScreen}</span>
            <input
              type="file"
              accept="video/*"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                if (file) setScreenVideoUrl(URL.createObjectURL(file))
                e.currentTarget.value = ''
              }}
            />
          </label>
          <label className="recorder-btn recorder-file-label">
            <span>{t.recImportTrack}</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const file = e.currentTarget.files?.[0]
                if (file) void handleImportTrackJson(file)
                e.currentTarget.value = ''
              }}
            />
          </label>
          <button
            type="button"
            className={mirrorCamera ? 'recorder-btn is-active' : 'recorder-btn'}
            onClick={() => setMirrorCamera((v) => !v)}
          >
            {t.recMirrorToggle}
          </button>
        </div>

        <div className="recorder-control-group">
          <div className="recorder-seg" role="group" aria-label={t.recDriverLabel}>
            <button
              type="button"
              className={driverMode === 'paired' ? 'is-active' : ''}
              disabled={!sharedRoom.paired}
              onClick={() => setDriverModeOverride('paired')}
            >
              {t.recDriverPaired}
            </button>
            <button
              type="button"
              className={driverMode === 'guided' ? 'is-active' : ''}
              onClick={() => setDriverModeOverride('guided')}
            >
              {t.recDriverGuided}
            </button>
          </div>
          <div className="recorder-seg" role="group" aria-label="Recording duration">
            {([6, 8, 12] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                className={durationSec === sec ? 'is-active' : ''}
                onClick={() => setDurationSec(sec)}
              >
                {sec}s
              </button>
            ))}
          </div>
          {phase === 'recording' ? (
            <button type="button" className="recorder-btn is-danger" onClick={finishRecording}>
              {t.recStopRecord}
            </button>
          ) : (
            <button
              type="button"
              className="recorder-btn is-primary"
              disabled={phase === 'countdown' || (!cameraActive && !recordedVideoUrl)}
              onClick={startCountdownRecording}
            >
              {phase === 'countdown'
                ? `${t.recCounting} ${countdownVal}`
                : recordedVideoUrl && !cameraActive
                  ? t.recReRecordPose
                  : t.recStartRecord}
            </button>
          )}
        </div>
      </div>

      {cameraError && (
        <p className="recorder-error-banner" role="alert">
          {cameraError}
        </p>
      )}

      <main className={'recorder-stage' + (previewLayout === 'composite' ? ' is-composite' : '')}>
        <section className="recorder-pane recorder-pane-video">
          <span className="recorder-pane-badge">{t.recPaneRealWorld}</span>
          {phase === 'countdown' && (
            <div className="recorder-countdown-overlay">
              <strong>{countdownVal}</strong>
              <span>{t.recCountdownHint}</span>
            </div>
          )}
          {phase === 'recording' && (
            <div className="recorder-live-badge">● REC · {sampleCount} pts</div>
          )}

          {cameraActive && phase !== 'review' ? (
            <video
              ref={cameraVideoRef}
              className={'recorder-video-el' + (mirrorCamera ? ' is-mirrored' : '')}
              muted
              playsInline
              autoPlay
            />
          ) : recordedVideoUrl ? (
            <video
              ref={playbackVideoRef}
              className={'recorder-video-el' + (mirrorCamera ? ' is-mirrored' : '')}
              src={recordedVideoUrl}
              muted
              loop
              playsInline
              autoPlay
              onLoadedMetadata={(e) => {
                const dur = e.currentTarget.duration
                if (Number.isFinite(dur) && dur > 0) {
                  setVideoDurationSec(dur)
                  setTrack((prev) => (prev ? { ...prev, trimEndSec: Number(dur.toFixed(2)) } : prev))
                }
              }}
              onTimeUpdate={(e) => {
                const ct = e.currentTarget.currentTime
                if (track && track.trimEndSec > track.trimStartSec && ct >= track.trimEndSec) {
                  e.currentTarget.currentTime = track.trimStartSec
                }
                setCurrentTimeSec(e.currentTarget.currentTime)
              }}
            />
          ) : (
            <div className="recorder-empty-pane">
              <p>{t.recEmptyHint}</p>
            </div>
          )}
          <div className="recorder-reticle-guide" aria-hidden="true" />
        </section>

        <section className="recorder-pane recorder-pane-3d">
          <span className="recorder-pane-badge">{t.recPane3dRig}</span>
          {driverMode === 'guided' && phase !== 'review' && (
            <div className="recorder-cue-banner">
              <strong>{t.recCuePrefix}</strong>
              <span>{cueLabels[cueIndex]}</span>
            </div>
          )}
          <Canvas
            dpr={[1, 2]}
            camera={{ position: [1.4, 0.52, 4.9], fov: 33, near: 0.1, far: 80 }}
            gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
          >
            <StudioEnvironment
              preset={preset}
              ambientMotion={false}
              interactingRef={interactingRef}
              showGrid={chapter === 'pose'}
              showAxes={chapter === 'pose'}
              showShadows={previewLayout !== 'composite'}
            />
            <hemisphereLight color={preset.keyColor} groundColor={preset.backgroundBottom} intensity={0.9} />
            <ambientLight intensity={0.5} />
            <rectAreaLight
              color={preset.keyColor}
              height={5.2}
              intensity={preset.keyLight}
              position={[0.6, 5.5, 1.4]}
              rotation={[-Math.PI / 2, 0, 0]}
              width={4.8}
            />
            <directionalLight color={preset.rimColor} intensity={1.15} position={[3.8, 3.2, -3.6]} />
            <RecorderPhoneRig
              chapter={chapter}
              phase={phase}
              driverMode={driverMode}
              track={track}
              renderer={renderer}
              screenVideoMedia={activeScreenMedia}
              peerPoseRef={sharedRoom.peerPoseRef}
              playbackVideoRef={playbackVideoRef}
              recordingActiveRef={recordingActiveRef}
              recordingStartMsRef={recordingStartMsRef}
              samplesBufferRef={samplesBufferRef}
              onCueIndexChange={setCueIndex}
            />
            <OrbitControls
              makeDefault
              enablePan={false}
              enableZoom={false}
              target={[0, 0.08, 0]}
              onStart={() => { interactingRef.current = true }}
              onEnd={() => { interactingRef.current = false }}
            />
          </Canvas>
        </section>
      </main>

      <footer className="recorder-sync-deck">
        <div className="recorder-deck-row">
          <div className="recorder-playback-controls">
            <button
              type="button"
              className="recorder-btn"
              disabled={!recordedVideoUrl}
              onClick={() => {
                const v = playbackVideoRef.current
                if (!v) return
                if (v.paused) {
                  void v.play().catch(() => {})
                  setReviewPlaying(true)
                } else {
                  v.pause()
                  setReviewPlaying(false)
                }
              }}
            >
              {reviewPlaying ? t.landingReelPause : t.landingReelPlay}
            </button>
            <input
              type="range"
              min={0}
              max={Math.max(0.5, videoDurationSec)}
              step={0.01}
              value={Math.min(currentTimeSec, videoDurationSec)}
              disabled={!recordedVideoUrl}
              aria-label="Timeline scrubber"
              onChange={(e) => {
                const val = Number(e.currentTarget.value)
                setCurrentTimeSec(val)
                if (playbackVideoRef.current) playbackVideoRef.current.currentTime = val
              }}
            />
            <span className="recorder-time-readout">
              {currentTimeSec.toFixed(2)}s / {videoDurationSec.toFixed(2)}s
            </span>
          </div>

          <div className="recorder-seg" role="group" aria-label="Preview layout">
            <button
              type="button"
              className={previewLayout === 'split' ? 'is-active' : ''}
              onClick={() => setPreviewLayout('split')}
            >
              {t.recLayoutSplit}
            </button>
            <button
              type="button"
              className={previewLayout === 'composite' ? 'is-active' : ''}
              onClick={() => setPreviewLayout('composite')}
            >
              {t.recLayoutComposite}
            </button>
          </div>
        </div>

        <div className="recorder-cheat-controls">
          <div className="recorder-slider-field">
            <div className="recorder-slider-head">
              <span>{t.recOffsetLabel}</span>
              <strong>{track ? `${track.offsetMs >= 0 ? '+' : ''}${track.offsetMs} ms` : '0 ms'}</strong>
            </div>
            <div className="recorder-slider-row">
              <button
                type="button"
                className="recorder-nudge-btn"
                disabled={!track}
                onClick={() => track && updateTrackPatch({ offsetMs: Math.max(-500, track.offsetMs - 16) })}
              >
                -16ms
              </button>
              <input
                type="range"
                min={-500}
                max={500}
                step={5}
                disabled={!track}
                value={track?.offsetMs ?? 0}
                onChange={(e) => updateTrackPatch({ offsetMs: Number(e.currentTarget.value) })}
              />
              <button
                type="button"
                className="recorder-nudge-btn"
                disabled={!track}
                onClick={() => track && updateTrackPatch({ offsetMs: Math.min(500, track.offsetMs + 16) })}
              >
                +16ms
              </button>
            </div>
          </div>

          <div className="recorder-slider-field">
            <div className="recorder-slider-head">
              <span>{t.recGainLabel}</span>
              <strong>{track ? `${track.gain.toFixed(2)}×` : '1.00×'}</strong>
            </div>
            <input
              type="range"
              min={0.5}
              max={1.5}
              step={0.05}
              disabled={!track}
              value={track?.gain ?? 1}
              onChange={(e) => updateTrackPatch({ gain: Number(e.currentTarget.value) })}
            />
          </div>

          <div className="recorder-cheat-actions">
            <button type="button" className="recorder-btn" disabled={!track} onClick={handleCalibration}>
              {t.recCalibrateZero}
            </button>
            {track?.zeroQuat && (
              <button
                type="button"
                className="recorder-btn"
                onClick={() => updateTrackPatch({ zeroQuat: undefined })}
              >
                {t.recClearZero}
              </button>
            )}
            <button type="button" className="recorder-btn" disabled={!recordedVideoUrl} onClick={() => void handleDownloadVideo()}>
              {t.recDownloadVideo}
            </button>
            <button type="button" className="recorder-btn is-primary" disabled={!track} onClick={handleDownloadTrack}>
              {t.recDownloadTrack}
            </button>
          </div>
        </div>

        <div className="recorder-install-bar">
          <code>{installCommand}</code>
          <button
            type="button"
            className="recorder-btn"
            onClick={() => {
              void navigator.clipboard.writeText(installCommand).then(() => {
                setCopiedCmd(true)
                window.setTimeout(() => setCopiedCmd(false), 1800)
              }).catch(() => {})
            }}
          >
            {copiedCmd ? t.guideCard4Copied : t.guideCard4Copy}
          </button>
        </div>
      </footer>
    </div>
  )
}
