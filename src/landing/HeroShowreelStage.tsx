import { OrbitControls } from '@react-three/drei'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { type ComponentRef, type RefObject, useEffect, useMemo, useRef, useState } from 'react'
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  EdgesGeometry,
  Euler,
  Line as ThreeLine,
  LineBasicMaterial,
  MathUtils,
  Quaternion,
  Vector3,
  type Group,
} from 'three'
import { PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { useAppearance } from '../appearance'
import { IPhone17Model } from '../scene/IPhone17Model'
import { IPHONE_17_SCENE, STUDIO_FLOOR_Y } from '../model/iphone17'
import { StudioEnvironment, type StudioFootprintPoint } from '../scene/StudioEnvironment'
import { findStudioPreset } from '../studio/presets'
import type { DemoScreenId } from '../studio/demoScreens'
import type { ScreenMedia } from '../studio/screenMedia'
import { HeroInstrumentScreen } from './HeroInstrumentScreen'
import {
  resolveShowreelAssetUrl,
  sampleShowreelPose,
  type ShowreelChapterAsset,
  type ShowreelChapterId,
  type ShowreelManifest,
  type ShowreelTrackData,
} from './showreelManifest'

const SHOWREEL_LOOP_SEC = 6.4
const SYNC_GHOST_LEAD_SEC = 0.09
const TRAIL_POINT_COUNT = 32
const TRAIL_SPAN_SEC = 1.35

interface EulerSample {
  pitch: number
  yaw: number
  roll: number
  snapPulse: number
}

interface PosePointSample {
  x: number
  y: number
  z: number
  pitch: number
  yaw: number
  roll: number
}

function easeInOutCubic(u: number): number {
  const x = MathUtils.clamp(u, 0, 1)
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2
}

function easeOutBackSnap(u: number): number {
  const x = MathUtils.clamp(u, 0, 1)
  const c1 = 1.05
  const c3 = c1 + 1
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2)
}

function seg(t: number, a: number, b: number): number {
  if (t <= a) return 0
  if (t >= b) return 1
  return (t - a) / (b - a)
}

function mix(a: number, b: number, u: number): number {
  return a + (b - a) * u
}

function setVideoCurrentTime(video: HTMLVideoElement, seconds: number) {
  try {
    video.currentTime = seconds
  } catch {
    // ignore if media buffer not yet seekable
  }
}

function evaluateSyncPose(rawTimeSec: number): EulerSample {
  const t = ((rawTimeSec % SHOWREEL_LOOP_SEC) + SHOWREEL_LOOP_SEC) % SHOWREEL_LOOP_SEC

  // 4-beat crisp wrist snaps + explicit lock holds over exact 6.4s loop
  const neutralYaw = -0.14
  const neutralPitch = 0.04
  const neutralRoll = 0

  if (t < 0.08) {
    return { pitch: neutralPitch, yaw: neutralYaw, roll: neutralRoll, snapPulse: 0 }
  }
  if (t < 0.85) {
    const u = easeOutBackSnap(seg(t, 0.08, 0.85))
    return {
      pitch: neutralPitch,
      yaw: neutralYaw,
      roll: mix(0, -0.54, u),
      snapPulse: Math.sin(seg(t, 0.08, 0.85) * Math.PI),
    }
  }
  if (t < 1.35) {
    return { pitch: neutralPitch, yaw: neutralYaw, roll: -0.54, snapPulse: 0 }
  }
  if (t < 2.2) {
    const u = easeOutBackSnap(seg(t, 1.35, 2.2))
    return {
      pitch: neutralPitch,
      yaw: mix(neutralYaw, -0.26, u),
      roll: mix(-0.54, 0.44, u),
      snapPulse: Math.sin(seg(t, 1.35, 2.2) * Math.PI),
    }
  }
  if (t < 2.55) {
    return { pitch: neutralPitch, yaw: -0.26, roll: 0.44, snapPulse: 0 }
  }
  if (t < 3.95) {
    const u = easeOutBackSnap(seg(t, 2.55, 3.95))
    return {
      pitch: neutralPitch,
      yaw: mix(-0.26, 0.72, u),
      roll: mix(0.44, -0.06, u),
      snapPulse: Math.sin(seg(t, 2.55, 3.95) * Math.PI),
    }
  }
  if (t < 4.3) {
    return { pitch: neutralPitch, yaw: 0.72, roll: -0.06, snapPulse: 0 }
  }
  if (t < 5.35) {
    const u = seg(t, 4.3, 5.35)
    const nod =
      u < 0.48
        ? mix(neutralPitch, -0.34, easeOutBackSnap(u / 0.48))
        : mix(-0.34, 0.18, easeOutBackSnap((u - 0.48) / 0.52))
    return {
      pitch: nod,
      yaw: mix(0.72, -0.3, easeInOutCubic(u)),
      roll: mix(-0.06, 0.12, easeInOutCubic(u)),
      snapPulse: Math.sin(u * Math.PI),
    }
  }
  const u = easeInOutCubic(seg(t, 5.35, SHOWREEL_LOOP_SEC))
  return {
    pitch: mix(0.18, neutralPitch, u),
    yaw: mix(-0.3, neutralYaw, u),
    roll: mix(0.12, neutralRoll, u),
    snapPulse: 0,
  }
}

function evaluatePoseTrajectory(
  rawTimeSec: number,
  rigOffsetX: number,
  rigBaseY: number,
  isCompact: boolean,
): PosePointSample {
  const t = ((rawTimeSec % SHOWREEL_LOOP_SEC) + SHOWREEL_LOOP_SEC) % SHOWREEL_LOOP_SEC
  const xScale = isCompact ? 0.62 : 1
  const zScale = isCompact ? 0.72 : 1
  const liftY = isCompact ? 0.04 : 0.08

  // 0.00-1.55s: dramatic forward push from z=-1.12 straight through z=0 gate to +0.98
  if (t < 1.55) {
    const u = easeInOutCubic(seg(t, 0, 1.55))
    return {
      x: rigOffsetX + mix(-0.28, 0.16, u) * xScale,
      y: rigBaseY + liftY + mix(-0.08, 0.12, Math.sin(u * Math.PI * 0.5)),
      z: mix(-1.12, 0.98, u) * zScale,
      pitch: mix(-0.05, -0.15, Math.sin(u * Math.PI)),
      yaw: mix(0.2, -0.22, u),
      roll: mix(0.08, -0.06, u),
    }
  }
  // 1.55-2.30s: close foreground hover rotating slightly to expose titanium edge
  if (t < 2.3) {
    const u = easeInOutCubic(seg(t, 1.55, 2.3))
    return {
      x: rigOffsetX + mix(0.16, 0.34, u) * xScale,
      y: rigBaseY + liftY + mix(0.12, 0.16, u),
      z: mix(0.98, 0.86, u) * zScale,
      pitch: mix(-0.05, 0.04, u),
      yaw: mix(-0.22, 0.42, u),
      roll: mix(-0.06, -0.14, u),
    }
  }
  // 2.30-4.50s: sweeping arc back across z=0 gate to z=-1.18
  if (t < 4.5) {
    const u = easeInOutCubic(seg(t, 2.3, 4.5))
    return {
      x: rigOffsetX + mix(0.34, -0.38, u) * xScale,
      y: rigBaseY + liftY + mix(0.18, -0.1, u) + Math.sin(u * Math.PI) * 0.12,
      z: mix(0.86, -1.18, u) * zScale,
      pitch: mix(0.04, 0.14, Math.sin(u * Math.PI)),
      yaw: mix(0.42, -0.34, u),
      roll: mix(-0.14, 0.2, Math.sin(u * Math.PI)),
    }
  }
  // 4.50-6.40s: elevated return arc cleanly rejoining t=0 state
  const u = easeInOutCubic(seg(t, 4.5, SHOWREEL_LOOP_SEC))
  return {
    x: rigOffsetX + mix(-0.38, -0.28, u) * xScale,
    y: rigBaseY + liftY + mix(-0.1, -0.08, u) + Math.sin(u * Math.PI) * 0.08,
    z: mix(-1.18, -1.12, u) * zScale,
    pitch: mix(0.04, -0.05, u),
    yaw: mix(-0.34, 0.2, u),
    roll: mix(-0.04, 0.08, u),
  }
}

function getFrozenChapterTime(chapter: ShowreelChapterId): number {
  if (chapter === 'sync') return 0.48
  if (chapter === 'pose') return 1.58
  return 0
}

function getCameraChoreography(
  chapter: ShowreelChapterId,
  rigOffsetX: number,
  rigBaseY: number,
  isDesktop: boolean,
  isCompact: boolean,
): { pos: [number, number, number]; target: [number, number, number] } {
  if (chapter === 'screen') {
    if (isDesktop) return { pos: [0.22, 0.3, 5.65], target: [rigOffsetX * 0.46, 0.08, 0] }
    if (isCompact) return { pos: [0, 0.14, 6.75], target: [0, rigBaseY * 0.65, 0] }
    return { pos: [0, 0.24, 5.9], target: [0, rigBaseY * 0.65, 0] }
  }
  if (chapter === 'pose') {
    if (isDesktop) return { pos: [2.15, 1.02, 8.25], target: [rigOffsetX * 0.54, -0.04, 0] }
    if (isCompact) return { pos: [1.18, 0.9, 9.15], target: [0, 0.14, 0] }
    return { pos: [1.55, 0.96, 8.6], target: [0, -0.04, 0] }
  }
  if (isDesktop) return { pos: [0.24, 0.36, 6.2], target: [rigOffsetX * 0.44, 0.08, 0] }
  if (isCompact) return { pos: [0, 0.16, 7.25], target: [0, rigBaseY * 0.65, 0] }
  return { pos: [0, 0.28, 6.4], target: [0, rigBaseY * 0.65, 0] }
}

function stepRigTransform(
  rig: Group,
  quat: Quaternion,
  pos: Vector3,
  alpha: number,
) {
  rig.quaternion.slerp(quat, alpha)
  rig.position.lerp(pos, alpha)
}

function stepSyncGhost(
  ghost: Group,
  timeSec: number,
  targetEuler: Euler,
  targetQuat: Quaternion,
) {
  const lead = evaluateSyncPose(timeSec + SYNC_GHOST_LEAD_SEC)
  targetEuler.set(lead.pitch, lead.yaw, lead.roll, 'YXZ')
  targetQuat.setFromEuler(targetEuler)
  ghost.quaternion.copy(targetQuat)
}

function stepPoseAnchors(
  rigPos: StudioFootprintPoint,
  plumbAttr: BufferAttribute,
  trailAttr: BufferAttribute,
  floorReticle: Group,
  anchorTimeSec: number,
  rigOffsetX: number,
  rigBaseY: number,
  isCompact: boolean,
) {
  const floorY = STUDIO_FLOOR_Y + 0.018
  const phoneBottomY = Math.max(floorY + 0.05, rigPos.y - IPHONE_17_SCENE.height * 0.49)
  plumbAttr.setXYZ(0, rigPos.x, phoneBottomY, rigPos.z)
  plumbAttr.setXYZ(1, rigPos.x, floorY, rigPos.z)
  plumbAttr.needsUpdate = true

  floorReticle.position.set(rigPos.x, floorY, rigPos.z)

  for (let i = 0; i < TRAIL_POINT_COUNT; i += 1) {
    const sampleT = anchorTimeSec - (i / (TRAIL_POINT_COUNT - 1)) * TRAIL_SPAN_SEC
    const pt = evaluatePoseTrajectory(sampleT, rigOffsetX, rigBaseY, isCompact)
    trailAttr.setXYZ(i, pt.x, pt.y, pt.z)
  }
  trailAttr.needsUpdate = true
}

function SyncCouplingGuides({
  visible,
  playing,
  chapterClockRef,
  rigOffsetX,
  rigBaseY,
  isDark,
}: {
  visible: boolean
  playing: boolean
  chapterClockRef: RefObject<number>
  rigOffsetX: number
  rigBaseY: number
  isDark: boolean
}) {
  const ghostRef = useRef<Group>(null)
  const targetEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const targetQuat = useMemo(() => new Quaternion(), [])

  const edgesGeom = useMemo(() => {
    const box = new BoxGeometry(
      IPHONE_17_SCENE.width * 1.03,
      IPHONE_17_SCENE.height * 1.02,
      IPHONE_17_SCENE.depth * 1.25,
    )
    const edges = new EdgesGeometry(box)
    box.dispose()
    return edges
  }, [])

  useEffect(() => () => edgesGeom.dispose(), [edgesGeom])

  useFrame(() => {
    if (!visible || !ghostRef.current) return
    const ct = chapterClockRef.current
    const sampleT = !playing && ct < 0.04 ? getFrozenChapterTime('sync') : ct % SHOWREEL_LOOP_SEC
    stepSyncGhost(ghostRef.current, sampleT, targetEuler, targetQuat)
  })

  if (!visible) return null

  const gimbalColor = isDark ? '#7dd3fc' : '#1d4ed8'
  const ghostColor = isDark ? '#93c5fd' : '#1e40af'

  return (
    <group position={[rigOffsetX, rigBaseY, 0]}>
      {/* Target lead wireframe frame (~90ms ahead of solid body during fast wrist snaps) */}
      <group ref={ghostRef}>
        <lineSegments geometry={edgesGeom}>
          <lineBasicMaterial color={ghostColor} transparent opacity={isDark ? 0.52 : 0.46} />
        </lineSegments>
      </group>

      {/* Subtle orbital gyroscopic ring with cardinal degree ticks */}
      <group rotation={[Math.PI * 0.44, 0, 0]}>
        <mesh>
          <torusGeometry args={[1.94, 0.01, 10, 96]} />
          <meshBasicMaterial color={gimbalColor} transparent opacity={isDark ? 0.28 : 0.24} />
        </mesh>
        {[0, Math.PI * 0.5, Math.PI, Math.PI * 1.5].map((ang) => (
          <mesh key={ang} position={[Math.cos(ang) * 1.94, Math.sin(ang) * 1.94, 0]} rotation={[0, 0, ang]}>
            <boxGeometry args={[0.14, 0.022, 0.022]} />
            <meshBasicMaterial color={gimbalColor} transparent opacity={0.55} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

function PoseSpatialAnchors({
  visible,
  playing,
  chapterClockRef,
  rigPosRef,
  rigOffsetX,
  rigBaseY,
  isCompact,
  isDark,
}: {
  visible: boolean
  playing: boolean
  chapterClockRef: RefObject<number>
  rigPosRef: RefObject<StudioFootprintPoint>
  rigOffsetX: number
  rigBaseY: number
  isCompact: boolean
  isDark: boolean
}) {
  const floorReticleRef = useRef<Group>(null)

  const plumbResources = useMemo(() => {
    const geom = new BufferGeometry()
    const attr = new BufferAttribute(new Float32Array(6), 3)
    geom.setAttribute('position', attr)
    const mat = new LineBasicMaterial({ transparent: true, opacity: 0.72 })
    const line = new ThreeLine(geom, mat)
    return { geom, attr, mat, line }
  }, [])

  const trailResources = useMemo(() => {
    const geom = new BufferGeometry()
    const attr = new BufferAttribute(new Float32Array(TRAIL_POINT_COUNT * 3), 3)
    geom.setAttribute('position', attr)
    const mat = new LineBasicMaterial({ transparent: true, opacity: 0.65 })
    const line = new ThreeLine(geom, mat)
    return { geom, attr, mat, line }
  }, [])

  useEffect(() => {
    plumbResources.mat.color.set(isDark ? '#7dd3fc' : '#1d4ed8')
    trailResources.mat.color.set(isDark ? '#38bdf8' : '#2563eb')
  }, [isDark, plumbResources, trailResources])

  useEffect(
    () => () => {
      plumbResources.geom.dispose()
      plumbResources.mat.dispose()
      trailResources.geom.dispose()
      trailResources.mat.dispose()
    },
    [plumbResources, trailResources],
  )

  useFrame(() => {
    if (!visible || !floorReticleRef.current) return
    const ct = chapterClockRef.current
    const sampleT = !playing && ct < 0.04 ? getFrozenChapterTime('pose') : ct % SHOWREEL_LOOP_SEC
    stepPoseAnchors(
      rigPosRef.current,
      plumbResources.attr,
      trailResources.attr,
      floorReticleRef.current,
      sampleT,
      rigOffsetX,
      rigBaseY,
      isCompact,
    )
  })

  if (!visible) return null

  const gateColor = isDark ? '#7dd3fc' : '#1e40af'
  const pillarX = rigOffsetX + (isCompact ? 0.96 : 1.24)
  const gateCenterY = rigBaseY + (isCompact ? 0.08 : 0.14)

  return (
    <group>
      {/* Fixed z=0 depth gate so forward/backward travel produces real geometric occlusion */}
      <mesh position={[rigOffsetX, gateCenterY, 0]}>
        <torusGeometry args={[isCompact ? 1.52 : 1.72, 0.013, 12, 88]} />
        <meshBasicMaterial color={gateColor} transparent opacity={isDark ? 0.36 : 0.32} />
      </mesh>

      {/* Fixed vertical z=0 calibration post with elevation ticks */}
      <group position={[pillarX, STUDIO_FLOOR_Y + 1.52, 0]}>
        <mesh>
          <boxGeometry args={[0.022, 3.04, 0.022]} />
          <meshBasicMaterial color={gateColor} transparent opacity={isDark ? 0.34 : 0.32} />
        </mesh>
        {[-0.95, -0.32, 0.32, 0.95].map((ty) => (
          <mesh key={ty} position={[-0.08, ty, 0]}>
            <boxGeometry args={[0.14, 0.014, 0.014]} />
            <meshBasicMaterial color={gateColor} transparent opacity={0.55} />
          </mesh>
        ))}
      </group>

      {/* Live plumb drop-line & trail */}
      <primitive object={plumbResources.line} />
      <primitive object={trailResources.line} />

      {/* Floor target crosshair synced to phone's real-time (X, Z) */}
      <group ref={floorReticleRef} position={[rigOffsetX, STUDIO_FLOOR_Y + 0.018, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.19, 0.225, 36]} />
          <meshBasicMaterial color={gateColor} transparent opacity={0.78} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.52, 0.016]} />
          <meshBasicMaterial color={gateColor} transparent opacity={0.78} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, Math.PI / 2]}>
          <planeGeometry args={[0.52, 0.016]} />
          <meshBasicMaterial color={gateColor} transparent opacity={0.78} />
        </mesh>
      </group>
    </group>
  )
}

function ChapterCameraRig({
  chapter,
  rigOffsetX,
  rigBaseY,
  isDesktop,
  isCompact,
  interactingRef,
  controlsRef,
  transitioningRef,
}: {
  chapter: ShowreelChapterId
  rigOffsetX: number
  rigBaseY: number
  isDesktop: boolean
  isCompact: boolean
  interactingRef: RefObject<boolean>
  controlsRef: RefObject<ComponentRef<typeof OrbitControls> | null>
  transitioningRef: RefObject<boolean>
}) {
  const { camera } = useThree()
  const desiredPos = useMemo(() => new Vector3(), [])
  const desiredTarget = useMemo(() => new Vector3(), [])
  const prevKeyRef = useRef<string | null>(null)

  const layoutKey = `${chapter}:${isDesktop ? 1 : 0}:${isCompact ? 1 : 0}:${rigOffsetX.toFixed(2)}`
  useEffect(() => {
    if (prevKeyRef.current !== null && prevKeyRef.current !== layoutKey) {
      transitioningRef.current = true
    }
    prevKeyRef.current = layoutKey
  }, [layoutKey, transitioningRef])

  useFrame((_, delta) => {
    const controls = controlsRef.current
    if (!transitioningRef.current || interactingRef.current || !controls) return
    const cfg = getCameraChoreography(chapter, rigOffsetX, rigBaseY, isDesktop, isCompact)
    desiredPos.set(cfg.pos[0], cfg.pos[1], cfg.pos[2])
    desiredTarget.set(cfg.target[0], cfg.target[1], cfg.target[2])

    const alpha = 1 - Math.exp(-Math.min(delta, 0.05) * 6.5)
    camera.position.lerp(desiredPos, alpha)
    controls.target.lerp(desiredTarget, alpha)
    controls.update()

    if (
      camera.position.distanceTo(desiredPos) < 0.01 &&
      controls.target.distanceTo(desiredTarget) < 0.01
    ) {
      camera.position.copy(desiredPos)
      controls.target.copy(desiredTarget)
      controls.update()
      transitioningRef.current = false
    }
  })

  return null
}

function ShowreelRig({
  chapter,
  playing,
  instrument,
  screenVideoMedia,
  expectScreenVideo,
  trackData,
  handVideoRef,
  assetOffsetMs,
  rigOffsetX,
  rigBaseY,
  isCompact,
  isDark,
  rigPosRef,
  chapterClockRef,
}: {
  chapter: ShowreelChapterId
  playing: boolean
  instrument: HeroInstrumentScreen
  screenVideoMedia: ScreenMedia | null
  expectScreenVideo: boolean
  trackData: ShowreelTrackData | null
  handVideoRef: RefObject<HTMLVideoElement | null>
  assetOffsetMs: number
  rigOffsetX: number
  rigBaseY: number
  isCompact: boolean
  isDark: boolean
  rigPosRef: RefObject<StudioFootprintPoint>
  chapterClockRef: RefObject<number>
}) {
  const rigRef = useRef<Group>(null)
  const targetQuat = useMemo(() => new Quaternion(), [])
  const targetEuler = useMemo(() => new Euler(0, 0, 0, 'YXZ'), [])
  const desiredPos = useMemo(() => new Vector3(rigOffsetX, rigBaseY, 0), [rigBaseY, rigOffsetX])
  const lastDrawKeyRef = useRef<string>('')
  const profile = PHONE_PROFILES['iphone-17-pro']

  useEffect(() => {
    chapterClockRef.current = 0
    lastDrawKeyRef.current = ''
  }, [chapter, chapterClockRef])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    if (playing) {
      chapterClockRef.current += dt
    }
    const ct = chapterClockRef.current
    const sampleT = !playing && ct < 0.04 ? getFrozenChapterTime(chapter) : ct % SHOWREEL_LOOP_SEC

    const videoEl = handVideoRef.current
    if (trackData && trackData.samples.length > 0 && videoEl) {
      const effectiveTrack =
        assetOffsetMs !== 0 && trackData.offsetMs === 0
          ? { ...trackData, offsetMs: assetOffsetMs }
          : trackData
      const sampled = sampleShowreelPose(effectiveTrack, videoEl.currentTime)
      if (sampled && rigRef.current) {
        targetQuat.set(sampled.q[0], sampled.q[1], sampled.q[2], sampled.q[3])
        desiredPos.set(
          rigOffsetX + sampled.p[0] * 0.65,
          rigBaseY + sampled.p[1] * 0.65,
          sampled.p[2] * 0.65,
        )
        const slerpAlpha = 1 - Math.exp(-dt * 28)
        stepRigTransform(rigRef.current, targetQuat, desiredPos, slerpAlpha)
        rigPosRef.current.x = rigRef.current.position.x
        rigPosRef.current.y = rigRef.current.position.y
        rigPosRef.current.z = rigRef.current.position.z
      }
      return
    }

    let pitch: number
    let yaw: number
    let roll: number
    let snapPulse = 0
    let posX = rigOffsetX
    let posY = rigBaseY
    let posZ = 0

    if (chapter === 'sync') {
      const s = evaluateSyncPose(sampleT)
      pitch = s.pitch
      yaw = s.yaw
      roll = s.roll
      snapPulse = s.snapPulse
    } else if (chapter === 'screen') {
      // Quietly reveal specular highlights across glass without distracting from 60fps UI motion
      const u = (sampleT / SHOWREEL_LOOP_SEC) * Math.PI * 2
      yaw = -0.12 + Math.sin(u) * 0.12
      pitch = 0.05 + Math.cos(u) * 0.02
      roll = 0
      posY = rigBaseY + Math.sin(u) * 0.012
    } else {
      const p = evaluatePoseTrajectory(sampleT, rigOffsetX, rigBaseY, isCompact)
      posX = p.x
      posY = p.y
      posZ = p.z
      pitch = p.pitch
      yaw = p.yaw
      roll = p.roll
    }

    targetEuler.set(pitch, yaw, roll, 'YXZ')
    targetQuat.setFromEuler(targetEuler)
    desiredPos.set(posX, posY, posZ)

    if (rigRef.current) {
      const slerpAlpha = playing ? 1 - Math.exp(-dt * 28) : 1
      stepRigTransform(rigRef.current, targetQuat, desiredPos, slerpAlpha)
      rigPosRef.current.x = rigRef.current.position.x
      rigPosRef.current.y = rigRef.current.position.y
      rigPosRef.current.z = rigRef.current.position.z
    }

    if (!screenVideoMedia && !expectScreenVideo) {
      if (chapter === 'sync') {
        const rollDeg = MathUtils.radToDeg(roll)
        const yawDeg = MathUtils.radToDeg(yaw)
        const pitchDeg = MathUtils.radToDeg(pitch)
        const key = `sync:${rollDeg.toFixed(1)}:${yawDeg.toFixed(1)}:${pitchDeg.toFixed(1)}:${snapPulse.toFixed(2)}`
        if (key !== lastDrawKeyRef.current) {
          lastDrawKeyRef.current = key
          instrument.drawSync({ rollDeg, yawDeg, pitchDeg, snapPulse })
        }
      } else if (chapter === 'pose') {
        const dx = rigPosRef.current.x - rigOffsetX
        const dy = rigPosRef.current.y - rigBaseY
        const dz = rigPosRef.current.z
        const yawDeg = MathUtils.radToDeg(yaw)
        const key = `pose:${dx.toFixed(2)}:${dy.toFixed(2)}:${dz.toFixed(2)}:${yawDeg.toFixed(1)}`
        if (key !== lastDrawKeyRef.current) {
          lastDrawKeyRef.current = key
          instrument.drawPose({ x: dx, y: dy, z: dz, yawDeg })
        }
      }
    }
  })

  return (
    <>
      <SyncCouplingGuides
        visible={chapter === 'sync' && !(trackData && trackData.samples.length > 0)}
        playing={playing}
        chapterClockRef={chapterClockRef}
        rigOffsetX={rigOffsetX}
        rigBaseY={rigBaseY}
        isDark={isDark}
      />
      <PoseSpatialAnchors
        visible={chapter === 'pose'}
        playing={playing}
        chapterClockRef={chapterClockRef}
        rigPosRef={rigPosRef}
        rigOffsetX={rigOffsetX}
        rigBaseY={rigBaseY}
        isCompact={isCompact}
        isDark={isDark}
      />
      <group ref={rigRef} position={[rigOffsetX, rigBaseY, 0]}>
        <IPhone17Model
          externallyDriven
          animate={false}
          view="hero"
          orientation="portrait"
          screenMedia={screenVideoMedia ?? (expectScreenVideo ? null : instrument.media)}
          profile={profile}
          finishId="natural"
        />
      </group>
    </>
  )
}

export function HeroShowreelStage({
  chapter,
  playing,
  manifest,
  trackCache,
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
  const isDark = colorScheme === 'dark'
  const stageRef = useRef<HTMLDivElement | null>(null)
  const preloadBinRef = useRef<HTMLDivElement | null>(null)
  const handVideoRef = useRef<HTMLVideoElement | null>(null)
  const interactingRef = useRef(false)
  const transitioningRef = useRef(false)
  const controlsRef = useRef<ComponentRef<typeof OrbitControls> | null>(null)
  const chapterClockRef = useRef(0)
  const prevActiveUrlRef = useRef<string | undefined>(undefined)
  const videoElementsRef = useRef<Record<string, HTMLVideoElement>>({})

  const [stageVisible, setStageVisible] = useState(true)
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1440 : window.innerWidth,
  )
  const [screenVideoCache, setScreenVideoCache] = useState<Record<string, ScreenMedia>>({})

  const isDesktopLayout = viewportWidth >= 960
  const isCompactMobile = viewportWidth < 760
  const asset: ShowreelChapterAsset | undefined = manifest.chapters[chapter]
  const activeScreenUrl =
    asset?.mode === 'composite' || asset?.mode === 'screen' ? asset.screenVideoUrl : undefined
  const screenVideoMedia = activeScreenUrl ? (screenVideoCache[activeScreenUrl] ?? null) : null
  const activeTrack = trackCache[chapter] ?? null

  const rigOffsetX = asset?.mode === 'composite' ? (isDesktopLayout ? 1.18 : 0) : isDesktopLayout ? 0.94 : 0
  const rigBaseY = isDesktopLayout ? 0.08 : isCompactMobile ? 0.66 : 0.34
  const rigPosRef = useRef<StudioFootprintPoint>({ x: rigOffsetX, y: rigBaseY, z: 0 })

  const instrument = useMemo(() => new HeroInstrumentScreen(), [])
  useEffect(() => () => instrument.dispose(), [instrument])

  const preset = useMemo(
    () => findStudioPreset(isDark ? 'warm' : 'studio'),
    [isDark],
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

  useEffect(() => {
    const video = handVideoRef.current
    if (!video) return
    if (playing && stageVisible) {
      void video.play().catch(() => {})
    } else {
      video.pause()
    }
  }, [asset?.videoUrl, playing, stageVisible])

  // Load configured screen videos once and attach into hidden DOM container for reliable WebGL decode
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
      video.preload = urls.length === 1 ? 'auto' : 'metadata'
      video.crossOrigin = 'anonymous'

      let primed = false
      const onLoadedData = () => {
        if (cancelled) return
        if (!primed && video.currentTime === 0) {
          primed = true
          try {
            video.currentTime = 0.05
          } catch {
            // ignore seek error prior to buffer availability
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
      videoElementsRef.current[url] = video
      ;(preloadBinRef.current ?? stageRef.current)?.appendChild(video)
      video.load()

      cleanups.push(() => {
        video.removeEventListener('loadeddata', onLoadedData)
        delete videoElementsRef.current[url]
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

  // Play only active screen video, reset to t=0 on chapter entry, and pause inactive ones
  useEffect(() => {
    for (const [url, el] of Object.entries(videoElementsRef.current)) {
      if (url !== activeScreenUrl) {
        el.pause()
      }
    }

    const screenEl = activeScreenUrl ? videoElementsRef.current[activeScreenUrl] : undefined
    if (!screenEl || !screenVideoMedia) {
      prevActiveUrlRef.current = activeScreenUrl
      return
    }
    if (prevActiveUrlRef.current !== activeScreenUrl && playing) {
      setVideoCurrentTime(screenEl, 0)
    }
    prevActiveUrlRef.current = activeScreenUrl

    const handEl = handVideoRef.current
    if (playing && stageVisible) {
      void screenEl.play().catch(() => {})
    } else {
      screenEl.pause()
    }
    if (!handEl) return
    const syncTimer = window.setInterval(() => {
      const targetTime = Math.max(0, handEl.currentTime + (asset?.offsetMs ?? 0) / 1000)
      if (Math.abs(screenEl.currentTime - targetTime) > 0.05) {
        setVideoCurrentTime(screenEl, targetTime)
      }
    }, 120)
    return () => window.clearInterval(syncTimer)
  }, [activeScreenUrl, asset?.offsetMs, playing, screenVideoMedia, stageVisible])

  const initialCamera = useMemo(
    () => getCameraChoreography('sync', isDesktopLayout ? 0.94 : 0, isDesktopLayout ? 0.08 : isCompactMobile ? 0.66 : 0.34, isDesktopLayout, isCompactMobile),
    [isCompactMobile, isDesktopLayout],
  )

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
        camera={{ position: initialCamera.pos, fov: 33, near: 0.1, far: 80 }}
        gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      >
        <StudioEnvironment
          preset={preset}
          ambientMotion={playing && !(asset?.mode === 'composite')}
          interactingRef={interactingRef}
          showGrid={chapter === 'pose'}
          showAxes={chapter === 'pose'}
          showShadows={asset?.mode !== 'composite'}
          guideOffsetX={rigOffsetX}
          footprintPosRef={rigPosRef}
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
          instrument={instrument}
          screenVideoMedia={screenVideoMedia}
          expectScreenVideo={Boolean(activeScreenUrl)}
          trackData={asset?.mode === 'composite' ? activeTrack : null}
          handVideoRef={handVideoRef}
          assetOffsetMs={asset?.offsetMs ?? 0}
          rigOffsetX={rigOffsetX}
          rigBaseY={rigBaseY}
          isCompact={isCompactMobile}
          isDark={isDark}
          rigPosRef={rigPosRef}
          chapterClockRef={chapterClockRef}
        />
        <ChapterCameraRig
          chapter={chapter}
          rigOffsetX={rigOffsetX}
          rigBaseY={rigBaseY}
          isDesktop={isDesktopLayout}
          isCompact={isCompactMobile}
          interactingRef={interactingRef}
          controlsRef={controlsRef}
          transitioningRef={transitioningRef}
        />
        <OrbitControls
          ref={controlsRef}
          makeDefault
          enablePan={false}
          enableZoom={false}
          minPolarAngle={0.45}
          maxPolarAngle={2.5}
          target={initialCamera.target}
          onStart={() => {
            transitioningRef.current = false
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
