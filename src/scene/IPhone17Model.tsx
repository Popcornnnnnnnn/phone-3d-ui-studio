import { Html, RoundedBox } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { Suspense, useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { Color, DoubleSide, ExtrudeGeometry, Quaternion, type Group } from 'three'
import {
  IPHONE_17_SCENE,
  TABLETOP_PHONE_CENTER_Y,
  groundedTabletopPhoneCenterY,
  millimetersToScene,
  type ReviewView,
  type ScreenOrientation,
} from '../model/iphone17'
import { createRoundedRectangleGeometry, createRoundedRectangleShape } from '../model/roundedRectangle'
import { useLocalAssetAvailability } from '../model/useLocalAssetAvailability'
import type { PoseSample } from '../studio/contracts'
import type { QuaternionTuple } from '../studio/liveProtocol'
import {
  highResolutionEpochNowMs,
  type PoseRenderMeasurementSample,
} from '../studio/liveMeasurement'
import {
  MAX_POSE_PREDICTION_MS,
  posePredictionHorizonMs,
  predictQuaternion,
} from '../studio/posePrediction'
import type { ScreenMedia } from '../studio/screenMedia'
import type {
  LivePoseKinematics,
  PoseRenderDiagnostics,
} from '../studio/useLivePhoneSource'
import {
  DEFAULT_PHONE_FINISH_ID,
  DEFAULT_PHONE_PROFILE,
  type PhoneFinishId,
  type PhoneProfile,
} from '../../shared/phoneGeometry.mjs'
import {
  demoDisplayMetrics,
  fittedPhoneDisplayMetrics,
  publicPhoneAssetForProfile,
} from '../model/publicPhoneAssets'
import { AppleMark } from './AppleMark'
import { AdaptiveAndroidShell } from './AdaptiveAndroidShell'
import { LocalIPhone17Asset } from './LocalIPhone17Asset'
import { PhoneShell } from './PhoneShell'
import { PhoneGlbErrorBoundary, PublicPhoneGlbAsset } from './PublicPhoneGlbAsset'
import { RearCameraSystem } from './RearCameraSystem'
import { ScreenSurface } from './ScreenSurface'

interface IPhone17ModelProps {
  externallyDriven?: boolean
  animate: boolean
  view: ReviewView
  orientation: ScreenOrientation
  screenMedia: ScreenMedia | null
  webEmbedUrl?: string | null
  profile?: PhoneProfile
  finishId?: PhoneFinishId
  livePoseRef?: RefObject<PoseSample | null>
  livePoseKinematicsRef?: RefObject<LivePoseKinematics | null>
  livePoseSmoothingRate?: number
  onRenderedPoseChange?: (quaternion: QuaternionTuple) => void
  onPoseRenderDiagnostics?: (diagnostics: PoseRenderDiagnostics) => void
  onPoseRenderSample?: (sample: PoseRenderMeasurementSample) => void
  useTabletopStandard?: boolean
}

const viewRotations: Record<ReviewView, [number, number, number]> = {
  calibration: [0, 0, 0],
  hero: [0.055, 0.08, -0.025],
  side: [0, 0, 0],
  front: [0, 0, 0],
  back: [0, 0, 0],
}

const importedDynamicIsland = {
  width: millimetersToScene(18.2),
  height: millimetersToScene(5.1),
  centerY: millimetersToScene(67.2),
} as const

function SideButton({
  name,
  side,
  y,
  height,
}: {
  name: string
  side: -1 | 1
  y: number
  height: number
}) {
  return (
    <RoundedBox
      name={name}
      args={[0.022, height, 0.065]}
      radius={0.011}
      smoothness={6}
      position={[side * (IPHONE_17_SCENE.width / 2 + 0.009), y, 0]}
    >
      <meshPhysicalMaterial
        color="#363735"
        clearcoat={0.35}
        metalness={0.92}
        roughness={0.22}
      />
    </RoundedBox>
  )
}

function ProceduralIPhone17Shell() {
  const { height } = IPHONE_17_SCENE

  return (
    <>
      <PhoneShell />
      <AppleMark />
      <RearCameraSystem />

      <SideButton name="action-button" side={-1} y={0.82} height={0.16} />
      <SideButton name="volume-up" side={-1} y={0.47} height={0.23} />
      <SideButton name="volume-down" side={-1} y={0.15} height={0.23} />
      <SideButton name="side-button" side={1} y={0.4} height={0.34} />
      <SideButton name="camera-control" side={1} y={-0.65} height={0.34} />

      <RoundedBox
        name="usb-c-port"
        args={[0.23, 0.018, 0.052]}
        radius={0.009}
        smoothness={4}
        position={[0, -height / 2 - 0.006, 0]}
      >
        <meshBasicMaterial color="#030407" />
      </RoundedBox>
    </>
  )
}

function PhoneLoadingPlaceholder() {
  return (
    <Html center role="status" style={{ color: 'var(--text-secondary)', fontSize: 12, whiteSpace: 'nowrap', pointerEvents: 'none' }}>
      Loading phone…
    </Html>
  )
}

function DynamicIslandSurface({
  centerY = importedDynamicIsland.centerY,
  surfaceZ = IPHONE_17_SCENE.depth / 2 + 0.0014,
}: {
  centerY?: number
  surfaceZ?: number
}) {
  const geometry = useMemo(
    () =>
      createRoundedRectangleGeometry(
        importedDynamicIsland.width,
        importedDynamicIsland.height,
        importedDynamicIsland.height / 2,
        32,
      ),
    [],
  )

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <group name="dynamic-island" position={[0, centerY, surfaceZ]}>
      <mesh geometry={geometry}>
        <meshBasicMaterial color="#020305" toneMapped={false} />
      </mesh>
      <mesh position={[importedDynamicIsland.width * 0.27, 0, 0.00025]}>
        <circleGeometry args={[importedDynamicIsland.height * 0.28, 24]} />
        <meshBasicMaterial
          color="#0c1322"
          toneMapped={false}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>
      <mesh position={[importedDynamicIsland.width * 0.27, 0, 0.0005]}>
        <circleGeometry args={[importedDynamicIsland.height * 0.14, 20]} />
        <meshBasicMaterial
          color="#050810"
          toneMapped={false}
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-2}
          polygonOffsetUnits={-2}
        />
      </mesh>
    </group>
  )
}

/**
 * Watertight Ceramic Shield black glass bezel nestled flush against the GLB metal lip
 * and extending slightly into the chassis cavity to eliminate side-angle gaps or recessed trenches.
 */
function FrontGlassBezel({
  width,
  height,
  cornerRadius,
  surfaceZ,
}: {
  width: number
  height: number
  cornerRadius: number
  surfaceZ: number
}) {
  const geometry = useMemo(() => {
    const bevel = 0.0022
    const extrudeDepth = 0.014
    const innerWidth = Math.max(0.1, width - bevel * 2)
    const innerHeight = Math.max(0.1, height - bevel * 2)
    const innerRadius = Math.max(0.01, cornerRadius - bevel)
    const shape = createRoundedRectangleShape(innerWidth, innerHeight, innerRadius)
    const extruded = new ExtrudeGeometry(shape, {
      depth: extrudeDepth,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 3,
      curveSegments: 28,
      steps: 1,
    })
    extruded.translate(0, 0, -(extrudeDepth + bevel))
    return extruded
  }, [cornerRadius, height, width])

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <mesh geometry={geometry} name="front-glass-bezel" position={[0, 0, surfaceZ]}>
      <meshPhysicalMaterial
        color="#050608"
        metalness={0.04}
        roughness={0.14}
        clearcoat={0.65}
        clearcoatRoughness={0.08}
        envMapIntensity={0.35}
      />
    </mesh>
  )
}

const bottomFaceVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const bottomFaceFragmentShader = /* glsl */ `
  uniform vec3 centerColor;
  uniform vec3 edgeColor;
  varying vec2 vUv;

  void main() {
    vec2 centered = abs(vUv - 0.5) * 2.0;
    float horizontalFade = smoothstep(0.7, 1.0, centered.x);
    float verticalFade = smoothstep(0.35, 1.0, centered.y);
    float edgeFade = max(horizontalFade, verticalFade);
    float softSheen = exp(-pow((vUv.y - 0.58) * 4.2, 2.0)) * 0.028;
    float alpha = 1.0 - smoothstep(0.72, 1.0, centered.x);
    vec3 color = mix(centerColor, edgeColor, edgeFade) + softSheen;
    gl_FragColor = vec4(color, alpha);
  }
`

const bottomSpeakerCenters = [
  -0.321136,
  -0.275929,
  -0.230702,
  0.230702,
  0.275923,
  0.321143,
  0.366364,
  0.41157,
] as const

function ImportedBottomFace() {
  const { height } = IPHONE_17_SCENE
  const faceY = -height / 2 + 0.014
  const faceGeometry = useMemo(
    () => createRoundedRectangleGeometry(1.02, 0.1, 0.045, 28),
    [],
  )
  const portRimGeometry = useMemo(
    () => createRoundedRectangleGeometry(0.185, 0.046, 0.023, 24),
    [],
  )
  const portOpeningGeometry = useMemo(
    () => createRoundedRectangleGeometry(0.164, 0.034, 0.017, 24),
    [],
  )
  const gradientUniforms = useMemo(
    () => ({
      centerColor: { value: new Color('#2c333b') },
      edgeColor: { value: new Color('#11161c') },
    }),
    [],
  )

  useEffect(
    () => () => {
      faceGeometry.dispose()
      portRimGeometry.dispose()
      portOpeningGeometry.dispose()
    },
    [faceGeometry, portOpeningGeometry, portRimGeometry],
  )

  return (
    <group name="rebuilt-bottom-face">
      <mesh
        geometry={faceGeometry}
        name="bottom-face-gradient"
        position={[0, faceY, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      >
        <shaderMaterial
          fragmentShader={bottomFaceFragmentShader}
          side={DoubleSide}
          toneMapped={false}
          transparent
          uniforms={gradientUniforms}
          vertexShader={bottomFaceVertexShader}
          depthWrite={false}
        />
      </mesh>

      {bottomSpeakerCenters.map((x) => (
        <mesh
          key={x}
          name="speaker-cavity"
          position={[x, faceY - 0.007, 0]}
        >
          <cylinderGeometry args={[0.014, 0.014, 0.018, 32]} />
          <meshBasicMaterial color="#010204" toneMapped={false} />
        </mesh>
      ))}

      {[-0.145, 0.145].map((x) => (
        <mesh
          key={x}
          position={[x, faceY - 0.0012, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <circleGeometry args={[0.009, 24]} />
          <meshBasicMaterial color="#343a42" toneMapped={false} />
        </mesh>
      ))}

      <mesh
        geometry={portRimGeometry}
        name="usb-c-rim"
        position={[0, faceY - 0.002, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      >
        <meshBasicMaterial color="#4b525b" toneMapped={false} />
      </mesh>
      <mesh
        geometry={portOpeningGeometry}
        name="usb-c-inner-tunnel"
        position={[0, faceY - 0.003, 0]}
        rotation={[Math.PI / 2, 0, 0]}
      >
        <meshBasicMaterial color="#000103" toneMapped={false} />
      </mesh>
    </group>
  )
}

export function IPhone17Model({
  externallyDriven = false,
  animate,
  view,
  orientation,
  screenMedia,
  webEmbedUrl = null,
  profile = DEFAULT_PHONE_PROFILE,
  finishId = DEFAULT_PHONE_FINISH_ID,
  livePoseRef,
  livePoseKinematicsRef,
  livePoseSmoothingRate = 20,
  onRenderedPoseChange,
  onPoseRenderDiagnostics,
  onPoseRenderSample,
  useTabletopStandard = false,
}: IPhone17ModelProps) {
  const group = useRef<Group>(null)
  const targetQuaternion = useRef(new Quaternion())
  const lastPosePublishAt = useRef(-Infinity)
  const renderDiagnostics = useRef({ elapsedSeconds: 0, frames: 0 })
  const localAssetAvailability = useLocalAssetAvailability()

  useFrame((state, delta) => {
    if (!group.current || externallyDriven) return

    let predictionMs: number | null = null
    let sampleAgeMs: number | null = null
    let angularSpeedDegreesPerSecond: number | null = null
    const renderedAtMs = highResolutionEpochNowMs()
    renderDiagnostics.current.elapsedSeconds += delta
    renderDiagnostics.current.frames += 1

    const publishRenderDiagnostics = () => {
      if (
        !onPoseRenderDiagnostics ||
        renderDiagnostics.current.elapsedSeconds < 0.5
      ) {
        return
      }
      onPoseRenderDiagnostics({
        predictionMs,
        renderFps:
          renderDiagnostics.current.frames /
          renderDiagnostics.current.elapsedSeconds,
      })
      renderDiagnostics.current.elapsedSeconds = 0
      renderDiagnostics.current.frames = 0
    }

    const publishRenderedPose = () => {
      if (
        !onRenderedPoseChange ||
        state.clock.elapsedTime - lastPosePublishAt.current < 0.1
      ) {
        return
      }
      lastPosePublishAt.current = state.clock.elapsedTime
      onRenderedPoseChange([
        group.current!.quaternion.x,
        group.current!.quaternion.y,
        group.current!.quaternion.z,
        group.current!.quaternion.w,
      ])
    }

    const livePose = livePoseRef?.current
    if (livePose) {
      const kinematics = livePoseKinematicsRef?.current
      if (kinematics) {
        sampleAgeMs = Math.max(0, renderedAtMs - kinematics.sampledAtMacMs)
        angularSpeedDegreesPerSecond =
          (Math.hypot(...kinematics.rotationRate) * 180) / Math.PI
        predictionMs = posePredictionHorizonMs(
          kinematics.sampledAtMacMs,
          renderedAtMs,
        )
        targetQuaternion.current.set(
          ...predictQuaternion(
            kinematics.quaternion,
            kinematics.rotationRate,
            predictionMs,
          ),
        )
      } else {
        targetQuaternion.current.set(...livePose.quaternion)
      }
      if (Number.isFinite(livePoseSmoothingRate)) {
        group.current.quaternion.slerp(
          targetQuaternion.current,
          1 - Math.exp(-delta * livePoseSmoothingRate),
        )
        group.current.position.y +=
          (groundedTabletopPhoneCenterY(group.current.quaternion) -
            group.current.position.y) *
          (1 - Math.exp(-delta * 12))
      } else {
        group.current.quaternion.copy(targetQuaternion.current)
        group.current.position.y = groundedTabletopPhoneCenterY(
          group.current.quaternion,
        )
      }
      publishRenderedPose()
      onPoseRenderSample?.({
        renderedAtMs,
        frameIntervalMs: delta * 1_000,
        sampleAgeMs,
        predictionMs,
        angularSpeedDegreesPerSecond,
        predictionCapped:
          predictionMs !== null &&
          predictionMs >= MAX_POSE_PREDICTION_MS - 0.001,
      })
      publishRenderDiagnostics()
      return
    }

    if (useTabletopStandard) {
      targetQuaternion.current.set(-Math.SQRT1_2, 0, 0, Math.SQRT1_2)
      group.current.quaternion.slerp(
        targetQuaternion.current,
        1 - Math.exp(-delta * 20),
      )
      group.current.position.y +=
        (groundedTabletopPhoneCenterY(group.current.quaternion) -
          group.current.position.y) *
        (1 - Math.exp(-delta * 12))
      publishRenderedPose()
      publishRenderDiagnostics()
      return
    }

    const target = viewRotations[view]
    const time = state.clock.elapsedTime
    const idleYaw = animate && view === 'hero' ? Math.sin(time * 0.62) * 0.12 : 0
    const idlePitch = animate && view === 'hero' ? Math.sin(time * 0.45) * 0.035 : 0
    const easing = 1 - Math.exp(-delta * 5)

    group.current.rotation.x += (target[0] + idlePitch - group.current.rotation.x) * easing
    group.current.rotation.y += (target[1] + idleYaw - group.current.rotation.y) * easing
    const orientationRotation = orientation === 'landscape' ? Math.PI / 2 : 0
    group.current.rotation.z +=
      (target[2] + orientationRotation - group.current.rotation.z) * easing
    group.current.position.y =
      0.1 + (animate && view === 'hero' ? Math.sin(time * 0.8) * 0.025 : 0)
    publishRenderedPose()
    publishRenderDiagnostics()
  })

  const demo = screenMedia?.kind === 'texture' && !!screenMedia.fitDisplay && !webEmbedUrl
  const displayMetrics = useMemo(
    () => demo ? demoDisplayMetrics(profile) : fittedPhoneDisplayMetrics(profile),
    [demo, profile],
  )
  const {
    bodyDepth,
    bezelWidth,
    bezelHeight,
    bezelCornerRadius,
    displayWidth: fittedDisplayWidth,
    displayHeight: fittedDisplayHeight,
    displayCornerRadius: screenCornerRadius,
    islandOffsetFromTop,
  } = displayMetrics
  const bezelSurfaceZ = bodyDepth / 2 + 0.00035
  const screenSurfaceZ = bodyDepth / 2 + 0.0008
  const islandCenterY = fittedDisplayHeight / 2 - islandOffsetFromTop
  const islandSurfaceZ = bodyDepth / 2 + 0.0014
  const publicAsset = publicPhoneAssetForProfile(profile.id)
  const useLocalProModel =
    profile.id === 'iphone-17' && finishId === 'obsidian' && localAssetAvailability === true
  const awaitingLocalCheck =
    profile.id === 'iphone-17' && finishId === 'obsidian' && localAssetAvailability === undefined

  return (
    <group
      name="iphone-17-root"
      ref={group}
      rotation={externallyDriven ? [0, 0, 0] : [
        useTabletopStandard ? -Math.PI / 2 : viewRotations[view][0],
        useTabletopStandard ? 0 : viewRotations[view][1],
        useTabletopStandard
          ? 0
          : viewRotations[view][2] +
            (orientation === 'landscape' ? Math.PI / 2 : 0),
      ]}
      position={externallyDriven ? [0, 0, 0] : [0, useTabletopStandard ? TABLETOP_PHONE_CENTER_Y : 0.1, 0]}
    >
      {profile.id === 'android-adaptive' || profile.id.startsWith('pixel-') ? (
        <>
          <AdaptiveAndroidShell profile={profile} finishId={finishId} display={displayMetrics} />
          <ScreenSurface
            media={screenMedia}
            orientation={orientation}
            webEmbedUrl={webEmbedUrl}
            displayWidth={fittedDisplayWidth}
            displayHeight={fittedDisplayHeight}
            cornerRadius={screenCornerRadius}
            surfaceZ={screenSurfaceZ}
          />
        </>
      ) : awaitingLocalCheck ? (
        <PhoneLoadingPlaceholder />
      ) : useLocalProModel ? (
        <Suspense fallback={<PhoneLoadingPlaceholder />}>
          <LocalIPhone17Asset />
          <ImportedBottomFace />
          <ScreenSurface
            media={screenMedia}
            orientation={orientation}
            webEmbedUrl={webEmbedUrl}
            useImportedGeometry={!demo}
            displayWidth={demo ? fittedDisplayWidth : undefined}
            displayHeight={demo ? fittedDisplayHeight : undefined}
            cornerRadius={demo ? screenCornerRadius : undefined}
          />
          <DynamicIslandSurface />
        </Suspense>
      ) : publicAsset ? (
        <PhoneGlbErrorBoundary
          fallback={
            <>
              <ProceduralIPhone17Shell />
              <ScreenSurface media={screenMedia} orientation={orientation} webEmbedUrl={webEmbedUrl} />
              <DynamicIslandSurface />
            </>
          }
        >
          <Suspense
            fallback={
              <>
                <ProceduralIPhone17Shell />
                <ScreenSurface media={screenMedia} orientation={orientation} webEmbedUrl={webEmbedUrl} />
                <DynamicIslandSurface />
              </>
            }
          >
            <PublicPhoneGlbAsset
              asset={publicAsset}
              profile={profile}
              finishId={finishId}
            />
            <FrontGlassBezel
              width={bezelWidth}
              height={bezelHeight}
              cornerRadius={bezelCornerRadius}
              surfaceZ={bezelSurfaceZ}
            />
            <ScreenSurface
              media={screenMedia}
              orientation={orientation}
              webEmbedUrl={webEmbedUrl}
              displayWidth={fittedDisplayWidth}
              displayHeight={fittedDisplayHeight}
              cornerRadius={screenCornerRadius}
              surfaceZ={screenSurfaceZ}
            />
            <DynamicIslandSurface
              centerY={islandCenterY}
              surfaceZ={islandSurfaceZ}
            />
          </Suspense>
        </PhoneGlbErrorBoundary>
      ) : (
        <>
          <ProceduralIPhone17Shell />
          <ScreenSurface media={screenMedia} orientation={orientation} webEmbedUrl={webEmbedUrl} />
          <DynamicIslandSurface />
        </>
      )}
    </group>
  )
}
