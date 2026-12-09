import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Euler, MathUtils, Quaternion, type Group } from 'three'
import { PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { useAppearance } from '../appearance'
import { IPhone17Model } from '../scene/IPhone17Model'
import { StudioEnvironment } from '../scene/StudioEnvironment'
import { DemoScreenRenderer, type DemoScreenId } from '../studio/demoScreens'
import { findStudioPreset } from '../studio/presets'
import type { ScreenMedia } from '../studio/screenMedia'
import {
  resolveShowreelAssetUrl,
  sampleShowreelPose,
  type ShowreelChapterAsset,
  type ShowreelChapterId,
  type ShowreelManifest,
  type ShowreelTrackData,
} from './showreelManifest'

function ShowreelRig({
  chapter,
  playing,
  renderer,
  screenVideoMedia,
  expectScreenVideo,
  trackData,
  handVideoRef,
  assetOffsetMs,
  rigOffsetX,
  rigBaseY,
  onActiveScreenChange,
}: {
  chapter: ShowreelChapterId
  playing: boolean
  renderer: DemoScreenRenderer
  screenVideoMedia: ScreenMedia | null
  expectScreenVideo: boolean
  trackData: ShowreelTrackData | null
  handVideoRef: React.RefObject<HTMLVideoElement | null>
  assetOffsetMs: number
  rigOffsetX: number
  rigBaseY: number
  onActiveScreenChange?: (screenId: DemoScreenId) => void
}) {
  const rigRef = useRef<Group>(null)
  const targetQuat = useMemo(() => new Quaternion(), [])
  const targetEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const clockRef = useRef(0)
  const chapterElapsedRef = useRef(0)
  const lastScreenSwapRef = useRef<DemoScreenId>('audio')
  const profile = PHONE_PROFILES['iphone-17-pro']

  useEffect(() => {
    chapterElapsedRef.current = 0
    const nextScreen: DemoScreenId =
      chapter === 'sync' ? 'audio' : chapter === 'screen' ? 'weather' : 'notifications'
    renderer.handleControl('select-screen', nextScreen)
    lastScreenSwapRef.current = nextScreen
    onActiveScreenChange?.(nextScreen)
  }, [chapter, onActiveScreenChange, renderer])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    if (playing) {
      clockRef.current += dt
      chapterElapsedRef.current += dt
    }
    const t = clockRef.current
    const ct = chapterElapsedRef.current

    const videoEl = handVideoRef.current
    if (trackData && trackData.samples.length > 0 && videoEl) {
      const effectiveTrack =
        assetOffsetMs !== 0 && trackData.offsetMs === 0
          ? { ...trackData, offsetMs: assetOffsetMs }
          : trackData
      const sampled = sampleShowreelPose(effectiveTrack, videoEl.currentTime)
      if (sampled && rigRef.current) {
        targetQuat.set(sampled.q[0], sampled.q[1], sampled.q[2], sampled.q[3])
        const slerpAlpha = 1 - Math.exp(-dt * 24)
        rigRef.current.quaternion.slerp(targetQuat, slerpAlpha)
        rigRef.current.position.set(
          rigOffsetX + sampled.p[0] * 0.65,
          rigBaseY + sampled.p[1] * 0.65,
          sampled.p[2] * 0.65,
        )
      }
      if (!screenVideoMedia && !expectScreenVideo) {
        renderer.draw(state.clock.elapsedTime * 1000, { x: 0, y: 0 })
      }
      return
    }

    let pitch: number
    let yaw: number
    let roll: number
    let posX = rigOffsetX
    let posY: number
    let posZ = 0

    if (chapter === 'sync') {
      pitch = Math.sin(t * 2.1) * 0.23 + Math.cos(t * 1.1) * 0.07
      yaw = -0.22 + Math.sin(t * 1.45) * 0.42
      roll = Math.cos(t * 2.1) * 0.24
      posY = rigBaseY + Math.sin(t * 1.7) * 0.04
    } else if (chapter === 'screen') {
      pitch = Math.sin(t * 0.9) * 0.08
      yaw = -0.24 + Math.sin(t * 0.7) * 0.28
      roll = Math.cos(t * 0.85) * 0.06
      posY = rigBaseY + Math.sin(t * 1.05) * 0.025

      const screenCycle: DemoScreenId[] = ['weather', 'audio', 'notifications']
      const nextScreen = screenCycle[Math.floor(ct / 2.1) % screenCycle.length]
      if (nextScreen !== lastScreenSwapRef.current) {
        lastScreenSwapRef.current = nextScreen
        renderer.handleControl('select-screen', nextScreen)
        onActiveScreenChange?.(nextScreen)
      }
    } else {
      pitch = -0.24 + Math.sin(t * 1.15) * 0.22
      yaw = -0.18 + Math.sin(t * 0.85) * 0.72
      roll = Math.sin(t * 1.3) * 0.19
      posX = rigOffsetX + Math.sin(t * 0.9) * 0.2
      posY = rigBaseY + 0.14 + Math.sin(t * 1.3) * 0.11
      posZ = Math.cos(t * 1.0) * 0.14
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

    const tiltX = MathUtils.clamp((yaw + 0.2) * 0.85, -1, 1)
    const tiltY = MathUtils.clamp(pitch * 1.1, -1, 1)
    if (!screenVideoMedia && !expectScreenVideo) {
      renderer.draw(state.clock.elapsedTime * 1000, { x: tiltX, y: tiltY })
    }
  })

  return (
    <group ref={rigRef} position={[rigOffsetX, rigBaseY, 0]}>
      <IPhone17Model
        externallyDriven
        animate={false}
        view="hero"
        orientation="portrait"
        screenMedia={screenVideoMedia ?? (expectScreenVideo ? null : renderer.media)}
        profile={profile}
        finishId="natural"
      />
    </group>
  )
}

export function HeroShowreelStage({
  chapter,
  playing,
  manifest,
  trackCache,
  onActiveScreenChange,
  onInteractingChange,
}: {
  chapter: ShowreelChapterId
  playing: boolean
  manifest: ShowreelManifest
  trackCache: Partial<Record<ShowreelChapterId, ShowreelTrackData | null>>
  onActiveScreenChange?: (screenId: DemoScreenId) => void
  onInteractingChange?: (interacting: boolean) => void
}) {
  const { colorScheme } = useAppearance()
  const stageRef = useRef<HTMLDivElement | null>(null)
  const preloadBinRef = useRef<HTMLDivElement | null>(null)
  const handVideoRef = useRef<HTMLVideoElement | null>(null)
  const interactingRef = useRef(false)
  const [stageVisible, setStageVisible] = useState(true)
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  )
  const [screenVideoCache, setScreenVideoCache] = useState<Record<string, ScreenMedia>>({})

  const asset: ShowreelChapterAsset | undefined = manifest.chapters[chapter]
  const activeScreenUrl =
    asset?.mode === 'composite' || asset?.mode === 'screen' ? asset.screenVideoUrl : undefined
  const screenVideoMedia = activeScreenUrl ? (screenVideoCache[activeScreenUrl] ?? null) : null
  const activeTrack = trackCache[chapter] ?? null
  const renderer = useMemo(() => new DemoScreenRenderer(), [])
  useEffect(() => () => renderer.dispose(), [renderer])

  const preset = useMemo(
    () => findStudioPreset(colorScheme === 'dark' ? 'warm' : 'studio'),
    [colorScheme],
  )

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize, { passive: true })
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const node = stageRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setStageVisible(entry.isIntersecting)
      },
      { threshold: 0.04 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  // Sync optional recorded hand video play/pause state
  useEffect(() => {
    const video = handVideoRef.current
    if (!video) return
    if (playing && stageVisible) {
      void video.play().catch(() => {})
    } else {
      video.pause()
    }
  }, [asset?.videoUrl, playing, stageVisible])

  // Preload and cache all configured chapter screen videos across chapter switches
  useEffect(() => {
    const urls = Array.from(
      new Set(
        Object.values(manifest.chapters)
          .filter(
            (item): item is ShowreelChapterAsset & { screenVideoUrl: string } =>
              Boolean(
                item &&
                  (item.mode === 'composite' || item.mode === 'screen') &&
                  item.screenVideoUrl,
              ),
          )
          .map((item) => item.screenVideoUrl),
      ),
    )
    if (urls.length === 0) return

    let cancelled = false
    const cleanups: Array<() => void> = []

    for (const url of urls) {
      const video = document.createElement('video')
      video.src = resolveShowreelAssetUrl(url)
      video.muted = true
      video.loop = true
      video.playsInline = true
      video.preload = 'auto'
      video.crossOrigin = 'anonymous'

      let primed = false
      const onLoadedData = () => {
        if (cancelled) return
        if (!primed && video.currentTime === 0) {
          primed = true
          try {
            video.currentTime = 0.05
          } catch {
            // ignore seek failure if range not yet buffered
          }
        }
        setScreenVideoCache((prev) => ({
          ...prev,
          [url]: {
            kind: 'video',
            name: 'Recorded Screen',
            width: video.videoWidth || 586,
            height: video.videoHeight || 1274,
            element: video,
          },
        }))
      }

      video.addEventListener('loadeddata', onLoadedData, { once: true })
      ;(preloadBinRef.current ?? stageRef.current)?.appendChild(video)
      video.load()

      cleanups.push(() => {
        video.removeEventListener('loadeddata', onLoadedData)
        video.pause()
        video.removeAttribute('src')
        video.load()
        video.remove()
      })
    }

    return () => {
      cancelled = true
      for (const cleanup of cleanups) {
        cleanup()
      }
    }
  }, [manifest])

  // Play active cached screen video, pause inactive ones, and lock composite sync
  useEffect(() => {
    for (const [url, media] of Object.entries(screenVideoCache)) {
      if (url !== activeScreenUrl && media.kind === 'video') {
        media.element.pause()
      }
    }

    if (!screenVideoMedia || screenVideoMedia.kind !== 'video') return
    const handEl = handVideoRef.current
    const screenEl = screenVideoMedia.element
    if (playing && stageVisible) {
      void screenEl.play().catch(() => {})
    } else {
      screenEl.pause()
    }
    if (!handEl) return
    const syncTimer = window.setInterval(() => {
      const targetTime = Math.max(0, handEl.currentTime + ((asset?.offsetMs ?? 0) / 1000))
      if (Math.abs(screenEl.currentTime - targetTime) > 0.05) {
        screenEl.currentTime = targetTime
      }
    }, 120)
    return () => window.clearInterval(syncTimer)
  }, [activeScreenUrl, asset?.offsetMs, playing, screenVideoCache, screenVideoMedia, stageVisible])

  const isDesktopLayout = viewportWidth >= 960
  const isCompactMobile = viewportWidth < 760
  const rigOffsetX = asset?.mode === 'composite'
    ? (isDesktopLayout ? 1.18 : 0)
    : (isDesktopLayout ? 0.94 : 0)
  const rigBaseY = isDesktopLayout ? 0.08 : isCompactMobile ? 0.66 : 0.34
  const cameraPos: [number, number, number] = isDesktopLayout
    ? [0.24, 0.36, 6.2]
    : isCompactMobile
      ? [0, 0.16, 7.25]
      : [0, 0.28, 6.4]
  const orbitTarget: [number, number, number] = isDesktopLayout
    ? [rigOffsetX * 0.44, 0.08, 0]
    : [0, rigBaseY * 0.65, 0]

  if (asset?.mode === 'video' && asset.videoUrl) {
    return (
      <div ref={stageRef} className="landing-stage-canvas landing-stage-video-wrap">
        <video
          ref={handVideoRef}
          className={'landing-stage-video' + (asset.mirrorVideo ? ' is-mirrored' : '')}
          src={resolveShowreelAssetUrl(asset.videoUrl)}
          poster={asset.posterUrl ? resolveShowreelAssetUrl(asset.posterUrl) : undefined}
          autoPlay
          muted
          loop
          playsInline
        />
      </div>
    )
  }

  return (
    <div ref={stageRef} className="landing-stage-canvas">
      <div ref={preloadBinRef} className="landing-stage-preload-bin" aria-hidden="true" />
      {asset?.mode === 'composite' && asset.videoUrl && (
        <div className="landing-stage-composite-bg" aria-hidden="true">
          <video
            ref={handVideoRef}
            className={'landing-stage-composite-video' + (asset.mirrorVideo ? ' is-mirrored' : '')}
            src={resolveShowreelAssetUrl(asset.videoUrl)}
            poster={asset.posterUrl ? resolveShowreelAssetUrl(asset.posterUrl) : undefined}
            autoPlay
            muted
            loop
            playsInline
          />
        </div>
      )}
      <Canvas
        frameloop={stageVisible ? 'always' : 'demand'}
        dpr={[1, 2]}
        camera={{ position: cameraPos, fov: 33, near: 0.1, far: 80 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <StudioEnvironment
          preset={preset}
          ambientMotion={playing && !(asset?.mode === 'composite')}
          interactingRef={interactingRef}
          showGrid={chapter === 'pose'}
          showAxes={chapter === 'pose'}
          showShadows={asset?.mode !== 'composite'}
        />
        <hemisphereLight
          color={preset.keyColor}
          groundColor={preset.backgroundBottom}
          intensity={0.9}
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
          intensity={1.15}
          position={[3.8, 3.2, -3.6]}
        />
        <ShowreelRig
          chapter={chapter}
          playing={playing}
          renderer={renderer}
          screenVideoMedia={screenVideoMedia}
          expectScreenVideo={Boolean(activeScreenUrl)}
          trackData={asset?.mode === 'composite' ? activeTrack : null}
          handVideoRef={handVideoRef}
          assetOffsetMs={asset?.offsetMs ?? 0}
          rigOffsetX={rigOffsetX}
          rigBaseY={rigBaseY}
          onActiveScreenChange={onActiveScreenChange}
        />
        <OrbitControls
          makeDefault
          enablePan={false}
          enableZoom={false}
          minPolarAngle={0.45}
          maxPolarAngle={2.5}
          target={orbitTarget}
          onStart={() => {
            interactingRef.current = true
            onInteractingChange?.(true)
          }}
          onEnd={() => {
            interactingRef.current = false
            onInteractingChange?.(false)
          }}
        />
      </Canvas>
    </div>
  )
}
