import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Euler, MathUtils, Quaternion, type Group } from 'three'
import { PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { useAppearance } from '../appearance'
import { formatDemoScreenLabel, useI18n } from '../i18n'
import { IPhone17Model } from '../scene/IPhone17Model'
import { StudioEnvironment } from '../scene/StudioEnvironment'
import { DemoScreenRenderer, type DemoScreenId } from '../studio/demoScreens'
import { findStudioPreset } from '../studio/presets'

export type ShowreelChapterId = 'sync' | 'screen' | 'pose'

const SHOWREEL_CHAPTERS: readonly ShowreelChapterId[] = ['sync', 'screen', 'pose']
const CHAPTER_DURATION_MS = 6400

interface TelemetrySample {
  pitchDeg: number
  rollDeg: number
  yawDeg: number
  xCm: number
  yCm: number
  zCm: number
  dx: number
  dy: number
}

function ShowreelRig({
  chapter,
  playing,
  renderer,
  onTelemetrySample,
  onActiveScreenChange,
}: {
  chapter: ShowreelChapterId
  playing: boolean
  renderer: DemoScreenRenderer
  onTelemetrySample: (sample: TelemetrySample) => void
  onActiveScreenChange: (screenId: DemoScreenId) => void
}) {
  const rigRef = useRef<Group>(null)
  const targetQuat = useMemo(() => new Quaternion(), [])
  const targetEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const clockRef = useRef(0)
  const chapterElapsedRef = useRef(0)
  const lastScreenSwapRef = useRef<DemoScreenId>('audio')
  const lastTelemetryFlushRef = useRef(0)
  const profile = PHONE_PROFILES['iphone-17-pro']

  useEffect(() => {
    chapterElapsedRef.current = 0
    const nextScreen: DemoScreenId =
      chapter === 'sync' ? 'audio' : chapter === 'screen' ? 'weather' : 'notifications'
    renderer.handleControl('select-screen', nextScreen)
    lastScreenSwapRef.current = nextScreen
    onActiveScreenChange(nextScreen)
  }, [chapter, onActiveScreenChange, renderer])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    if (playing) {
      clockRef.current += dt
      chapterElapsedRef.current += dt
    }
    const t = clockRef.current
    const ct = chapterElapsedRef.current

    let pitch: number
    let yaw: number
    let roll: number
    let posX = 0
    let posY: number
    let posZ = 0

    if (chapter === 'sync') {
      pitch = Math.sin(t * 2.25) * 0.25 + Math.cos(t * 1.15) * 0.08
      yaw = Math.sin(t * 1.55) * 0.44
      roll = Math.cos(t * 2.25) * 0.27
      posY = 0.22 + Math.sin(t * 1.8) * 0.04
    } else if (chapter === 'screen') {
      pitch = Math.sin(t * 0.95) * 0.09
      yaw = Math.sin(t * 0.72) * 0.28
      roll = Math.cos(t * 0.85) * 0.06
      posY = 0.22 + Math.sin(t * 1.1) * 0.025

      const screenCycle: DemoScreenId[] = ['weather', 'audio', 'notifications']
      const nextScreen = screenCycle[Math.floor(ct / 2.1) % screenCycle.length]
      if (nextScreen !== lastScreenSwapRef.current) {
        lastScreenSwapRef.current = nextScreen
        renderer.handleControl('select-screen', nextScreen)
        onActiveScreenChange(nextScreen)
      }
    } else {
      pitch = -0.26 + Math.sin(t * 1.15) * 0.24
      yaw = Math.sin(t * 0.85) * 0.78 + 0.25
      roll = Math.sin(t * 1.35) * 0.2
      posX = Math.sin(t * 0.95) * 0.22
      posY = 0.34 + Math.sin(t * 1.35) * 0.12
      posZ = Math.cos(t * 1.05) * 0.14
    }

    targetEuler.set(pitch, yaw, roll, 'YXZ')
    targetQuat.setFromEuler(targetEuler)

    if (rigRef.current) {
      const slerpAlpha = 1 - Math.exp(-dt * 12)
      rigRef.current.quaternion.slerp(targetQuat, slerpAlpha)
      rigRef.current.position.x += (posX - rigRef.current.position.x) * slerpAlpha
      rigRef.current.position.y += (posY - rigRef.current.position.y) * slerpAlpha
      rigRef.current.position.z += (posZ - rigRef.current.position.z) * slerpAlpha
    }

    const tiltX = MathUtils.clamp(yaw * 0.85, -1, 1)
    const tiltY = MathUtils.clamp(pitch * 1.1, -1, 1)
    renderer.draw(state.clock.elapsedTime * 1000, { x: tiltX, y: tiltY })

    const nowMs = state.clock.elapsedTime * 1000
    if (nowMs - lastTelemetryFlushRef.current >= 50) {
      lastTelemetryFlushRef.current = nowMs
      onTelemetrySample({
        pitchDeg: (pitch * 180) / Math.PI,
        rollDeg: (roll * 180) / Math.PI,
        yawDeg: (yaw * 180) / Math.PI,
        xCm: posX * 12,
        yCm: (posY - 0.22) * 12,
        zCm: posZ * 12,
        dx: MathUtils.clamp(roll * 44, -14, 14),
        dy: MathUtils.clamp(-pitch * 44, -14, 14),
      })
    }
  })

  return (
    <group ref={rigRef} position={[0, 0.22, 0]}>
      <IPhone17Model
        externallyDriven
        animate={false}
        view="hero"
        orientation="portrait"
        screenMedia={renderer.media}
        profile={profile}
        finishId="natural"
      />
    </group>
  )
}

export function HeroShowreelStage({
  onTryInStudio,
}: {
  onTryInStudio: (chapter: ShowreelChapterId) => void
}) {
  const { colorScheme } = useAppearance()
  const { locale, t } = useI18n()
  const [chapter, setChapter] = useState<ShowreelChapterId>('sync')
  const [activeScreenId, setActiveScreenId] = useState<DemoScreenId>('audio')
  const [playing, setPlaying] = useState(() => {
    if (typeof window === 'undefined') return true
    return !(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  })
  const [isInteracting, setIsInteracting] = useState(false)
  const [stageVisible, setStageVisible] = useState(true)
  const frameRef = useRef<HTMLDivElement | null>(null)
  const interactingRef = useRef(false)
  const pitchRef = useRef<HTMLSpanElement | null>(null)
  const rollRef = useRef<HTMLSpanElement | null>(null)
  const yawRef = useRef<HTMLSpanElement | null>(null)
  const xyzRef = useRef<HTMLSpanElement | null>(null)
  const dotRef = useRef<HTMLSpanElement | null>(null)

  const handleTelemetrySample = useCallback((sample: TelemetrySample) => {
    const fmt = (deg: number) => `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`
    const fmtCm = (cm: number) => `${cm >= 0 ? '+' : ''}${cm.toFixed(1)}`
    if (pitchRef.current) pitchRef.current.textContent = fmt(sample.pitchDeg)
    if (rollRef.current) rollRef.current.textContent = fmt(sample.rollDeg)
    if (yawRef.current) yawRef.current.textContent = fmt(sample.yawDeg)
    if (xyzRef.current) {
      xyzRef.current.textContent = `${fmtCm(sample.xCm)} / ${fmtCm(sample.yCm)} / ${fmtCm(sample.zCm)} cm`
    }
    if (dotRef.current) {
      dotRef.current.style.transform = `translate(${sample.dx.toFixed(1)}px, ${sample.dy.toFixed(1)}px)`
    }
  }, [])

  const renderer = useMemo(() => new DemoScreenRenderer(), [])
  useEffect(() => () => renderer.dispose(), [renderer])

  const preset = useMemo(
    () => findStudioPreset(colorScheme === 'dark' ? 'warm' : 'studio'),
    [colorScheme],
  )

  useEffect(() => {
    const node = frameRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setStageVisible(entry.isIntersecting)
      },
      { threshold: 0.05 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!playing || isInteracting || !stageVisible) return
    const timer = window.setTimeout(() => {
      setChapter((prev) => {
        const idx = SHOWREEL_CHAPTERS.indexOf(prev)
        return SHOWREEL_CHAPTERS[(idx + 1) % SHOWREEL_CHAPTERS.length]
      })
    }, CHAPTER_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [playing, chapter, isInteracting, stageVisible])

  const chapterMeta = useMemo(
    () => ({
      sync: {
        tab: t.landingChap1Tab,
        badge: t.landingChap1Badge,
        title: t.landingChap1Title,
        body: t.landingChap1Body,
      },
      screen: {
        tab: t.landingChap2Tab,
        badge: t.landingChap2Badge,
        title: t.landingChap2Title,
        body: t.landingChap2Body,
      },
      pose: {
        tab: t.landingChap3Tab,
        badge: t.landingChap3Badge,
        title: t.landingChap3Title,
        body: t.landingChap3Body,
      },
    }),
    [t],
  )

  const activeMeta = chapterMeta[chapter]
  const activeScreenLabel = formatDemoScreenLabel(
    locale,
    activeScreenId,
    activeScreenId === 'audio' ? 'Audio Deck' : activeScreenId === 'weather' ? 'Weather Card' : 'Stack Cards',
  )
  const reelRunning = playing && !isInteracting && stageVisible

  return (
    <div ref={frameRef} className="landing-reel-frame" aria-label={t.landingReelKicker}>
      <div className="landing-reel-topbar">
        <span className="landing-reel-kicker">
          <i className="landing-live-dot" aria-hidden="true" />
          {t.landingReelKicker}
        </span>
        <div className="landing-reel-top-actions">
          <span className="landing-reel-badge">{activeMeta.badge}</span>
          <button
            type="button"
            className="landing-reel-toggle"
            aria-pressed={!playing}
            onClick={() => setPlaying((v) => !v)}
          >
            {playing ? t.landingReelPause : t.landingReelPlay}
          </button>
        </div>
      </div>

      <div className="landing-reel-canvas-wrap">
        <Canvas
          frameloop={stageVisible ? 'always' : 'demand'}
          dpr={[1, 2]}
          camera={{ position: [2.4, 1.05, 5.75], fov: 33, near: 0.1, far: 80 }}
          gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
        >
          <StudioEnvironment
            preset={preset}
            ambientMotion={playing}
            interactingRef={interactingRef}
            showGrid={chapter === 'pose'}
            showAxes={chapter === 'pose'}
            showShadows
          />
          <hemisphereLight
            color={preset.keyColor}
            groundColor={preset.backgroundBottom}
            intensity={0.85}
          />
          <ambientLight intensity={0.48} />
          <rectAreaLight
            color={preset.keyColor}
            height={5.2}
            intensity={preset.keyLight}
            position={[0.6, 5.5, 1.4]}
            rotation={[-Math.PI / 2, 0, 0]}
            width={4.8}
          />
          <rectAreaLight
            color={preset.fillColor}
            height={3.8}
            intensity={preset.fillLight}
            position={[-2.8, 0.8, 4.8]}
            rotation={[0, 0, 0]}
            width={2.6}
          />
          <directionalLight
            color={preset.rimColor}
            intensity={1.1}
            position={[3.8, 3.2, -3.6]}
          />
          <ShowreelRig
            chapter={chapter}
            playing={playing}
            renderer={renderer}
            onTelemetrySample={handleTelemetrySample}
            onActiveScreenChange={setActiveScreenId}
          />
          <OrbitControls
            makeDefault
            enablePan={false}
            enableZoom={false}
            minPolarAngle={0.45}
            maxPolarAngle={2.5}
            target={[0, 0.24, 0]}
            onStart={() => {
              interactingRef.current = true
              setIsInteracting(true)
            }}
            onEnd={() => {
              interactingRef.current = false
              setIsInteracting(false)
            }}
          />
        </Canvas>

        {/* Live coupled gyro reticle + chapter-aware telemetry overlay */}
        <div className="landing-reel-telemetry" aria-hidden="true">
          <div className="landing-reel-reticle">
            <span className="landing-reel-reticle-dot" ref={dotRef} />
          </div>
          <div className="landing-reel-angles">
            <span>P <strong ref={pitchRef}>+0.0°</strong></span>
            <span>R <strong ref={rollRef}>+0.0°</strong></span>
            <span>Y <strong ref={yawRef}>+0.0°</strong></span>
          </div>
        </div>

        <div className="landing-reel-live-chip" aria-hidden="true">
          {chapter === 'sync' ? (
            <>
              <i className="landing-live-dot" />
              <span>{t.landingReelSyncPill}</span>
            </>
          ) : chapter === 'screen' ? (
            <>
              <span>{t.landingReelScreenLabel}</span>
              <strong>{activeScreenLabel}</strong>
            </>
          ) : (
            <>
              <span>{t.landingReelPoseLabel}</span>
              <strong ref={xyzRef}>+0.0 / +0.0 / +0.0 cm</strong>
            </>
          )}
        </div>

        <span className="landing-reel-orbit-hint">{t.landingReelOrbitHint}</span>
      </div>

      <div className="landing-reel-footer">
        <div className="landing-reel-tabs" role="tablist" aria-label="Showreel chapters">
          {SHOWREEL_CHAPTERS.map((id) => {
            const selected = id === chapter
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={'landing-reel-tab' + (selected ? ' is-active' : '')}
                onClick={() => {
                  setChapter(id)
                }}
              >
                <span>{chapterMeta[id].tab}</span>
                <i
                  className={
                    'landing-reel-progress' +
                    (selected && reelRunning ? ' is-running' : selected ? ' is-paused' : '')
                  }
                  key={selected ? `${id}-${reelRunning}` : id}
                  aria-hidden="true"
                />
              </button>
            )
          })}
        </div>

        <div className="landing-reel-caption-row">
          <div className="landing-reel-caption">
            <strong>{activeMeta.title}</strong>
            <p>{activeMeta.body}</p>
          </div>
          <button
            type="button"
            className="landing-reel-try-btn"
            onClick={() => onTryInStudio(chapter)}
          >
            {t.landingReelTryChapter}
          </button>
        </div>
      </div>
    </div>
  )
}
