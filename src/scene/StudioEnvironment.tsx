import { Environment, Lightformer } from '@react-three/drei'
import { WorkspaceLighting } from '../workspace/WorkspaceLighting'
import { useAppearance } from '../appearance'
import { Grid, Line, useTexture } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { RefObject } from 'react'
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  NormalBlending,
  Vector2,
  type Mesh,
  type ShaderMaterial,
} from 'three'
import { STUDIO_FLOOR_Y } from '../model/iphone17'
import type { StudioPreset } from '../studio/presets'
import {
  OBSERVATORY_STAR_COUNT,
  createObservatoryMeteorEvent,
  createObservatoryStarBufferData,
  type ObservatoryMeteorEvent,
} from './observatoryStarfield'

export interface StudioFootprintPoint {
  x: number
  y: number
  z: number
}

interface StudioEnvironmentProps {
  preset: StudioPreset
  ambientMotion: boolean
  interactingRef: RefObject<boolean>
  showGrid: boolean
  showAxes: boolean
  showShadows: boolean
  guideOffsetX?: number
  footprintPosRef?: RefObject<StudioFootprintPoint>
}

interface EnvironmentMotionState {
  active: boolean
  autoPaused: boolean
  elapsed: number
  frames: number
  lowWindows: number
}

const DAYLIGHT_SKY_URL = `${import.meta.env.BASE_URL}daylight-sky-natural-v2.png`
const DAYLIGHT_SKY_ASPECT = 1672 / 941

const backdropVertexShader = /* glsl */ `
  varying vec3 vPosition;
  varying vec2 vScreenPosition;

  void main() {
    vPosition = position;
    vec4 clipPosition = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vScreenPosition = clipPosition.xy / max(clipPosition.w, 0.0001);
    gl_Position = clipPosition;
  }
`

const backdropFragmentShader = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uBottom;
  uniform vec3 uAccent;
  uniform float uTime;
  uniform float uMotion;
  uniform float uInteractionDim;
  uniform float uDaylight;
  uniform sampler2D uDaylightTexture;
  uniform float uViewportAspect;
  uniform float uDaylightTextureAspect;
  varying vec3 vPosition;
  varying vec2 vScreenPosition;

  void main() {
    // Keep the tonal structure pinned to the viewport. A world-space gradient
    // made the scene cross darker bands while the review camera orbited.
    float vertical = smoothstep(-0.95, 0.85, vScreenPosition.y);
    vec3 base = mix(uBottom, uTop, vertical);

    vec2 daylightUv = vScreenPosition * 0.5 + 0.5;
    if (uViewportAspect > uDaylightTextureAspect) {
      daylightUv.y = (daylightUv.y - 0.5) *
        (uDaylightTextureAspect / uViewportAspect) + 0.5;
    } else {
      daylightUv.x = (daylightUv.x - 0.5) *
        (uViewportAspect / uDaylightTextureAspect) + 0.5;
    }
    daylightUv.y = daylightUv.y * 0.94 + 0.035;

    // Move the photographic sky as one atmosphere. The source crop keeps
    // overscan around the frame, while altitude-based drift makes the cloud
    // bands visibly travel without repeating or mirroring the image.
    float daylightTime = uTime * uMotion;
    daylightUv.x = (daylightUv.x - 0.5) * 0.88 + 0.5;
    float skyDrift = sin(daylightTime * 0.18) * 0.07 +
      sin(daylightTime * 0.071 + 1.7) * 0.025;
    float altitudeParallax = mix(
      1.18,
      0.66,
      smoothstep(0.0, 1.0, daylightUv.y)
    );
    vec2 movingDaylightUv = daylightUv;
    movingDaylightUv.x += skyDrift * altitudeParallax;
    movingDaylightUv.y += cos(daylightTime * 0.13 + 0.6) * 0.018;
    vec3 daylightSky = texture2D(
      uDaylightTexture,
      clamp(movingDaylightUv, vec2(0.012), vec2(0.988))
    ).rgb;

    if (uDaylight > 0.5) {
      float lowerHaze = 1.0 - smoothstep(-0.76, 0.16, vScreenPosition.y);
      float hazeFlow = 0.5 + 0.5 * sin(
        vScreenPosition.x * 2.7 + daylightTime * 0.075 +
        sin(vScreenPosition.y * 2.1 - daylightTime * 0.038)
      );
      daylightSky = mix(
        daylightSky,
        vec3(0.78, 0.90, 0.985),
        lowerHaze * (0.008 + hazeFlow * 0.012) * uMotion
      );
    }
    base = mix(base, daylightSky, uDaylight);

    float drift = uTime * 0.035 * uMotion;
    vec2 accentCenter = vec2(
      -0.34 + sin(drift * 0.71) * 0.18,
      0.2 + cos(drift * 0.53) * 0.12
    );
    float accentDistance = length(vScreenPosition - accentCenter);
    float accentGlow = 1.0 - smoothstep(0.2, 1.42, accentDistance);

    vec2 glowPosition = (vScreenPosition - vec2(0.0, 0.015)) * vec2(0.72, 1.0);
    float phoneGlow = 1.0 - smoothstep(0.05, 0.94, length(glowPosition));
    phoneGlow *= phoneGlow;

    float softWave = sin(vScreenPosition.x * 2.2 + drift) *
      cos(vScreenPosition.y * 1.8 - drift * 0.8);
    float accentGlowStrength = mix(0.055, 0.008, uDaylight);
    float phoneGlowStrength = mix(0.15, 0.06, uDaylight);
    float waveStrength = mix(0.008, 0.0015, uDaylight);
    float accentBlend = accentGlowStrength * accentGlow +
      phoneGlowStrength * phoneGlow + waveStrength * softWave * uMotion;
    vec3 color = mix(base, uAccent, clamp(accentBlend, 0.0, 0.2));

    float vignette = smoothstep(
      0.58,
      1.28,
      length(vScreenPosition * vec2(0.78, 1.0))
    );
    float vignetteStrength = mix(0.20, 0.055, uDaylight);
    color *= 1.0 - vignette * vignetteStrength;
    gl_FragColor = vec4(color * uInteractionDim, 1.0);
    #include <colorspace_fragment>
  }
`

const starVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aOpacity;
  attribute float aMode;
  attribute float aPeriod;
  attribute float aPhase;
  attribute vec2 aDrift;
  attribute float aTint;
  attribute float aKind;

  uniform vec2 uViewport;
  uniform float uPixelRatio;
  uniform float uTime;
  uniform float uMotion;
  uniform vec2 uMeteorOrigin;
  uniform vec2 uMeteorTravel;
  uniform float uMeteorProgress;
  uniform float uMeteorLength;
  uniform float uMeteorActive;

  varying float vOpacity;
  varying float vTint;
  varying float vKind;
  varying vec2 vMeteorDirection;

  void main() {
    vKind = aKind;
    vTint = aTint;

    if (aKind > 0.5) {
      if (uMeteorActive < 0.5) {
        vMeteorDirection = vec2(1.0, -1.0);
        vOpacity = 0.0;
        gl_Position = vec4(2.0, 2.0, 0.999, 1.0);
        gl_PointSize = 1.0;
        return;
      }
      vec2 meteorPosition = uMeteorOrigin + uMeteorTravel * uMeteorProgress;
      vec2 pixelDirection = uMeteorTravel * uViewport;
      vMeteorDirection = normalize(pixelDirection + vec2(0.0001));
      vOpacity = 1.0;
      gl_Position = vec4(meteorPosition, 0.999, 1.0);
      gl_PointSize = uMeteorLength * uPixelRatio;
      return;
    }

    float phase = (uTime / aPeriod) * 6.28318530718 + aPhase;
    vec2 pixelDrift = aDrift * vec2(sin(phase * 0.47), cos(phase * 0.39));
    vec2 ndcDrift = (pixelDrift * 2.0 / uViewport) * uMotion;
    float alpha = aOpacity;

    if (aMode > 0.5 && aMode < 1.5) {
      alpha *= mix(0.68, 1.0, sin(phase) * 0.5 + 0.5);
    } else if (aMode >= 1.5) {
      float flash = pow(max(0.0, sin(phase)), 8.0);
      alpha *= 0.7 + flash * 0.55;
    }

    vOpacity = clamp(alpha, 0.0, 1.0);
    vMeteorDirection = vec2(1.0, -1.0);
    gl_Position = vec4(position.xy + ndcDrift, 0.999, 1.0);
    gl_PointSize = max(1.0, aSize * uPixelRatio);
  }
`

const starFragmentShader = /* glsl */ `
  uniform float uMeteorActive;
  uniform float uMeteorOpacity;
  uniform float uMeteorProgress;
  uniform float uInteractionDim;
  uniform float uDaylight;

  varying float vOpacity;
  varying float vTint;
  varying float vKind;
  varying vec2 vMeteorDirection;

  void main() {
    if (vKind > 0.5) {
      vec2 point = gl_PointCoord - 0.5;
      point.y *= -1.0;
      vec2 direction = normalize(vMeteorDirection);
      float along = dot(point, direction);
      float across = abs(point.x * direction.y - point.y * direction.x);
      float segment = 1.0 - smoothstep(0.37, 0.48, abs(along));
      float core = 1.0 - smoothstep(0.004, 0.018, across);
      float glow = 1.0 - smoothstep(0.008, 0.054, across);
      float head = smoothstep(-0.42, 0.38, along);
      float envelope = sin(clamp(uMeteorProgress, 0.0, 1.0) * 3.14159265359);
      float meteor = clamp(segment * (core * (0.42 + 0.58 * head) + glow * 0.16), 0.0, 1.0);
      float alpha = meteor * envelope * uMeteorOpacity * uMeteorActive *
        uInteractionDim * (1.0 - uDaylight);
      if (alpha < 0.002) discard;
      gl_FragColor = vec4(mix(vec3(0.50, 0.72, 0.95), vec3(0.92, 0.98, 1.0), head), alpha);
      #include <colorspace_fragment>
      return;
    }

    float radius = length(gl_PointCoord - 0.5);
    float star = 1.0 - smoothstep(0.22, 0.5, radius);
    float atmosphereOpacity = 1.0 - uDaylight;
    float alpha = star * vOpacity * uInteractionDim * atmosphereOpacity;
    if (alpha < 0.01) discard;
    vec3 cool = vec3(0.50, 0.69, 0.92);
    vec3 white = vec3(0.92, 0.97, 1.0);
    gl_FragColor = vec4(mix(cool, white, 0.5 + vTint * 0.5), alpha);
    #include <colorspace_fragment>
  }
`

const footprintVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const footprintFragmentShader = /* glsl */ `
  uniform vec3 uShadow;
  uniform vec3 uReflection;
  varying vec2 vUv;

  void main() {
    vec2 point = vUv - 0.5;
    float broadDistance = length(point * vec2(1.0, 1.75));
    float coreDistance = length(point * vec2(1.0, 2.7));
    float broad = 1.0 - smoothstep(0.08, 0.5, broadDistance);
    float core = 1.0 - smoothstep(0.03, 0.28, coreDistance);

    vec2 reflectionPoint = (point - vec2(0.0, 0.09)) * vec2(1.0, 4.1);
    float reflection = 1.0 - smoothstep(0.02, 0.52, length(reflectionPoint));
    reflection *= smoothstep(-0.34, 0.08, point.y);

    float shadowAlpha = broad * 0.11 + core * 0.15;
    float reflectionAlpha = reflection * 0.045;
    float alpha = shadowAlpha + reflectionAlpha;
    vec3 color = mix(
      uShadow,
      uReflection,
      reflectionAlpha / max(alpha, 0.0001)
    );
    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`

function useReducedMotion() {
  const [reduced, setReduced] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => setReduced(media.matches)
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return reduced
}

function easedInteractionDim(
  current: number,
  interacting: boolean,
  delta: number,
  interactingValue = 0.75,
) {
  const target = interacting ? interactingValue : 1
  return current + (target - current) * (1 - Math.exp(-delta * 11))
}

function SeamlessBackdrop({
  preset,
  interactingRef,
  motionStateRef,
}: Pick<StudioEnvironmentProps, 'preset' | 'interactingRef'> & {
  motionStateRef: RefObject<EnvironmentMotionState>
}) {
  const materialRef = useRef<ShaderMaterial>(null)
  const daylightTexture = useTexture(DAYLIGHT_SKY_URL)
  const width = useThree((state) => state.size.width)
  const height = useThree((state) => state.size.height)

  const uniforms = useMemo(
    () => ({
      uTop: { value: new Color(preset.backgroundTop) },
      uBottom: { value: new Color(preset.backgroundBottom) },
      uAccent: { value: new Color(preset.backgroundAccent) },
      uTime: { value: 0 },
      uMotion: { value: 1 },
      uInteractionDim: { value: 1 },
      uDaylight: { value: preset.daylight ? 1 : 0 },
      uDaylightTexture: { value: daylightTexture },
      uViewportAspect: { value: width / Math.max(1, height) },
      uDaylightTextureAspect: { value: DAYLIGHT_SKY_ASPECT },
    }),
    [
      preset.backgroundAccent,
      preset.backgroundBottom,
      preset.backgroundTop,
      preset.daylight,
      daylightTexture,
      height,
      width,
    ],
  )

  useFrame((state, delta) => {
    const material = materialRef.current
    if (!material) return
    const motionActive = motionStateRef.current.active
    material.uniforms.uMotion.value = motionActive ? 1 : 0
    material.uniforms.uTime.value = motionActive ? state.clock.elapsedTime : 0
    material.uniforms.uInteractionDim.value = easedInteractionDim(
      material.uniforms.uInteractionDim.value,
      interactingRef.current,
      delta,
      1,
    )
  })

  return (
    <mesh renderOrder={-10}>
      <sphereGeometry args={[30, 48, 32]} />
      <shaderMaterial
        ref={materialRef}
        side={BackSide}
        uniforms={uniforms}
        vertexShader={backdropVertexShader}
        fragmentShader={backdropFragmentShader}
        depthWrite={false}
      />
    </mesh>
  )
}

function ObservatoryStarfield({
  preset,
  interactingRef,
  motionStateRef,
}: Pick<StudioEnvironmentProps, 'preset' | 'interactingRef'> & {
  motionStateRef: RefObject<EnvironmentMotionState>
}) {
  const materialRef = useRef<ShaderMaterial>(null)
  const width = useThree((state) => state.size.width)
  const height = useThree((state) => state.size.height)
  const pixelRatio = useThree((state) => state.viewport.dpr)
  const geometry = useMemo(() => {
    const field = createObservatoryStarBufferData()
    const nextGeometry = new BufferGeometry()
    nextGeometry.setAttribute('position', new BufferAttribute(field.positions, 3))
    nextGeometry.setAttribute('aSize', new BufferAttribute(field.sizes, 1))
    nextGeometry.setAttribute('aOpacity', new BufferAttribute(field.opacities, 1))
    nextGeometry.setAttribute('aMode', new BufferAttribute(field.modes, 1))
    nextGeometry.setAttribute('aPeriod', new BufferAttribute(field.periods, 1))
    nextGeometry.setAttribute('aPhase', new BufferAttribute(field.phases, 1))
    nextGeometry.setAttribute('aDrift', new BufferAttribute(field.drift, 2))
    nextGeometry.setAttribute('aTint', new BufferAttribute(field.tints, 1))
    nextGeometry.setAttribute('aKind', new BufferAttribute(field.kinds, 1))
    return nextGeometry
  }, [])
  const uniforms = useMemo(
    () => ({
      uViewport: { value: new Vector2(width, height) },
      uPixelRatio: { value: pixelRatio },
      uTime: { value: 0 },
      uMotion: { value: 1 },
      uInteractionDim: { value: 1 },
      uMeteorActive: { value: 0 },
      uMeteorOrigin: { value: new Vector2() },
      uMeteorTravel: { value: new Vector2(0.1, -0.1) },
      uMeteorProgress: { value: 0 },
      uMeteorLength: { value: 60 },
      uMeteorOpacity: { value: 0.45 },
      uDaylight: { value: preset.daylight ? 1 : 0 },
    }),
    [height, pixelRatio, preset.daylight, width],
  )
  const scheduleRef = useRef<{
    current: ObservatoryMeteorEvent | null
    startedAt: number
    nextAt: number
    wasMotionActive: boolean
  }>({
    current: null,
    startedAt: 0,
    nextAt: Number.POSITIVE_INFINITY,
    wasMotionActive: false,
  })

  useEffect(() => () => geometry.dispose(), [geometry])

  useFrame((state, delta) => {
    const material = materialRef.current
    if (!material) return

    const time = state.clock.elapsedTime
    const motionActive = motionStateRef.current.active
    const schedule = scheduleRef.current
    material.uniforms.uMotion.value = motionActive ? 1 : 0
    material.uniforms.uTime.value = motionActive ? time : 0
    material.uniforms.uInteractionDim.value = easedInteractionDim(
      material.uniforms.uInteractionDim.value,
      interactingRef.current,
      delta,
      1,
    )

    if (!motionActive) {
      schedule.wasMotionActive = false
      schedule.current = null
      material.uniforms.uMeteorActive.value = 0
      return
    }

    if (!schedule.wasMotionActive) {
      schedule.wasMotionActive = true
      schedule.nextAt = time + createObservatoryMeteorEvent().delaySeconds
    }

    if (!schedule.current && time >= schedule.nextAt) {
      schedule.current = createObservatoryMeteorEvent()
      schedule.startedAt = time
      material.uniforms.uMeteorOrigin.value.set(...schedule.current.origin)
      material.uniforms.uMeteorTravel.value.set(...schedule.current.travel)
      material.uniforms.uMeteorLength.value = schedule.current.lengthPx
      material.uniforms.uMeteorOpacity.value = schedule.current.peakOpacity
    }

    if (!schedule.current) {
      material.uniforms.uMeteorActive.value = 0
      return
    }

    const progress =
      (time - schedule.startedAt) / schedule.current.durationSeconds
    if (progress >= 1) {
      const nextMeteor = createObservatoryMeteorEvent()
      schedule.current = null
      schedule.nextAt = time + nextMeteor.delaySeconds
      material.uniforms.uMeteorActive.value = 0
      return
    }

    material.uniforms.uMeteorProgress.value = Math.max(0, progress)
    material.uniforms.uMeteorActive.value = 1
  })

  return (
    <points
      geometry={geometry}
      frustumCulled={false}
      renderOrder={-9}
      userData={{
        observatoryDrawCalls: 1,
        starCount: OBSERVATORY_STAR_COUNT,
      }}
    >
      <shaderMaterial
        ref={materialRef}
        transparent
        depthTest
        depthWrite={false}
        blending={AdditiveBlending}
        toneMapped={false}
        uniforms={uniforms}
        vertexShader={starVertexShader}
        fragmentShader={starFragmentShader}
      />
    </points>
  )
}

function StudioFootprint({
  preset,
  guideOffsetX = 0,
  footprintPosRef,
}: {
  preset: StudioPreset
  guideOffsetX?: number
  footprintPosRef?: RefObject<StudioFootprintPoint>
}) {
  const meshRef = useRef<Mesh>(null)
  const uniforms = useMemo(
    () => ({
      uShadow: { value: new Color(preset.shadow) },
      uReflection: { value: new Color(preset.fillColor) },
    }),
    [preset.fillColor, preset.shadow],
  )

  useFrame(() => {
    const mesh = meshRef.current
    if (!mesh) return
    if (footprintPosRef?.current) {
      const pos = footprintPosRef.current
      const lift = Math.max(0, pos.y - 0.08)
      const s = 1 + lift * 0.42
      mesh.position.set(pos.x, STUDIO_FLOOR_Y + 0.006, pos.z)
      mesh.scale.set(3.05 * s, 4.3 * s, 1)
    } else {
      mesh.position.set(guideOffsetX, STUDIO_FLOOR_Y + 0.006, 0)
      mesh.scale.set(3.05, 4.3, 1)
    }
  })

  return (
    <mesh
      ref={meshRef}
      position={[guideOffsetX, STUDIO_FLOOR_Y + 0.006, 0]}
      rotation={[-Math.PI / 2, 0, 0]}
      scale={[3.05, 4.3, 1]}
      renderOrder={-1}
    >
      <planeGeometry args={[1, 1]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        uniforms={uniforms}
        vertexShader={footprintVertexShader}
        fragmentShader={footprintFragmentShader}
      />
    </mesh>
  )
}

function SpatialGuides({
  showGrid,
  showAxes,
  guideOffsetX = 0,
}: Pick<StudioEnvironmentProps, 'showGrid' | 'showAxes' | 'guideOffsetX'>) {
  const { colorScheme } = useAppearance()
  const isDark = colorScheme === 'dark'
  const guideY = STUDIO_FLOOR_Y + 0.014

  return (
    <>
      {showGrid && (
        <Grid
          position={[guideOffsetX, guideY, 0]}
          args={[12, 12]}
          cellColor={isDark ? '#496584' : '#4f647d'}
          cellSize={0.25}
          cellThickness={0.36}
          fadeDistance={7}
          fadeStrength={1.75}
          infiniteGrid
          sectionColor={isDark ? '#7ba4cf' : '#334a66'}
          sectionSize={1}
          sectionThickness={0.58}
        />
      )}
      {showAxes && (
        <group position={[guideOffsetX, guideY + 0.006, 0]}>
          <Line color={isDark ? '#d98693' : '#b24b5b'} lineWidth={1.2} points={[[0, 0, 0], [1.1, 0, 0]]} />
          <Line color={isDark ? '#7dc9a1' : '#2f7f58'} lineWidth={1.2} points={[[0, 0, 0], [0, 1.1, 0]]} />
          <Line color={isDark ? '#7db6eb' : '#2f6aa8'} lineWidth={1.2} points={[[0, 0, 0], [0, 0, 1.1]]} />
        </group>
      )}
    </>
  )
}

const glacialBackdropVertexShader = /* glsl */ `
  varying vec2 vScreenPosition;

  void main() {
    vec4 clipPosition = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    vScreenPosition = clipPosition.xy / max(clipPosition.w, 0.0001);
    gl_Position = clipPosition;
  }
`

const glacialBackdropFragmentShader = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uMid;
  uniform vec3 uBottom;
  uniform vec3 uHalo;
  uniform float uTime;
  uniform float uMotion;
  uniform float uInteractionDim;
  uniform float uIsDark;
  varying vec2 vScreenPosition;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    float y = clamp(vScreenPosition.y * 0.5 + 0.5, 0.0, 1.0);
    vec3 base = mix(uBottom, uMid, smoothstep(0.0, 0.52, y));
    base = mix(base, uTop, smoothstep(0.45, 1.0, y));

    float drift = uTime * 0.045 * uMotion;
    vec2 fogUv = vScreenPosition * vec2(1.15, 0.85) + vec2(drift * 0.42, -drift * 0.16);
    float mistA = noise2(fogUv * 1.9);
    float mistB = noise2(fogUv * 3.8 + vec2(-drift * 0.55, drift * 0.25));
    float mist = mistA * 0.65 + mistB * 0.35;

    // Luminous center-stage glacial halo behind the centered iPhone
    vec2 haloPos = (vScreenPosition - vec2(0.0, 0.03)) * vec2(0.76, 1.05);
    float halo = 1.0 - smoothstep(0.04, 0.96, length(haloPos));
    halo = halo * halo;

    float mistWeight = mix(0.095, 0.065, uIsDark);
    vec3 color = mix(base, uHalo, clamp(halo * mix(0.24, 0.16, uIsDark) + (mist - 0.5) * mistWeight, 0.0, 0.34));

    // Gentle vignette that preserves open horizon clarity
    float edge = smoothstep(0.62, 1.38, length(vScreenPosition * vec2(0.82, 1.0)));
    color *= 1.0 - edge * mix(0.085, 0.22, uIsDark);

    // Subtle anti-banding dither grain
    float grain = (hash12(gl_FragCoord.xy + fract(uTime) * 37.0) - 0.5) * 0.008;
    color = clamp(color + grain, 0.0, 1.0);

    gl_FragColor = vec4(color * uInteractionDim, 1.0);
    #include <colorspace_fragment>
  }
`

const glacialParticleVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute float aOpacity;
  attribute float aSpeed;

  uniform float uTime;
  uniform float uMotion;
  uniform float uPixelRatio;

  varying float vAlpha;

  void main() {
    float t = uTime * aSpeed * uMotion;
    vec3 p = position;
    p.y = mod(position.y + 4.0 + t * 0.18, 8.0) - 4.0;
    p.x += sin(t * 0.6 + aPhase) * 0.18;
    p.z += cos(t * 0.48 + aPhase * 1.3) * 0.16;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    float depthFade = smoothstep(-14.0, -3.2, mvPosition.z);
    vAlpha = aOpacity * depthFade * (0.72 + 0.28 * sin(uTime * 0.8 + aPhase));
    gl_PointSize = clamp((aSize * uPixelRatio * 22.0) / max(1.0, -mvPosition.z), 1.5, 9.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const glacialParticleFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uInteractionDim;
  varying float vAlpha;

  void main() {
    float dist = length(gl_PointCoord - 0.5);
    float disc = 1.0 - smoothstep(0.12, 0.5, dist);
    float alpha = disc * vAlpha * uInteractionDim;
    if (alpha < 0.005) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`

function createGlacialParticleData(count = 140, seed = 0x1910035) {
  let state = seed >>> 0
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4_294_967_296
  }

  const positions = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const phases = new Float32Array(count)
  const opacities = new Float32Array(count)
  const speeds = new Float32Array(count)

  for (let i = 0; i < count; i += 1) {
    const angle = next() * Math.PI * 2
    const radius = 1.65 + next() * 6.2
    positions[i * 3] = Math.cos(angle) * radius
    positions[i * 3 + 1] = -3.8 + next() * 7.6
    positions[i * 3 + 2] = Math.sin(angle) * radius - 1.2
    sizes[i] = 0.75 + next() * 1.45
    phases[i] = next() * Math.PI * 2
    opacities[i] = 0.16 + next() * 0.34
    speeds[i] = 0.45 + next() * 0.85
  }

  return { positions, sizes, phases, opacities, speeds }
}

function GlacialStudioBackdrop({
  interactingRef,
  motionStateRef,
}: Pick<StudioEnvironmentProps, 'interactingRef'> & {
  motionStateRef: RefObject<EnvironmentMotionState>
}) {
  const { colorScheme } = useAppearance()
  const isDark = colorScheme === 'dark'
  const materialRef = useRef<ShaderMaterial>(null)

  const uniforms = useMemo(
    () => ({
      uTop: { value: new Color(isDark ? '#1c2433' : '#bac0cb') },
      uMid: { value: new Color(isDark ? '#111622' : '#9ea5b2') },
      uBottom: { value: new Color(isDark ? '#0a0e16' : '#7f8899') },
      uHalo: { value: new Color(isDark ? '#5473a1' : '#eef4fc') },
      uTime: { value: 0 },
      uMotion: { value: 1 },
      uInteractionDim: { value: 1 },
      uIsDark: { value: isDark ? 1 : 0 },
    }),
    [isDark],
  )

  useFrame((state, delta) => {
    const material = materialRef.current
    if (!material) return
    const motionActive = motionStateRef.current.active
    material.uniforms.uMotion.value = motionActive ? 1 : 0
    material.uniforms.uTime.value = motionActive ? state.clock.elapsedTime : 0
    material.uniforms.uInteractionDim.value = easedInteractionDim(
      material.uniforms.uInteractionDim.value,
      interactingRef.current,
      delta,
      1,
    )
  })

  return (
    <mesh renderOrder={-10}>
      <sphereGeometry args={[30, 48, 32]} />
      <shaderMaterial
        ref={materialRef}
        side={BackSide}
        uniforms={uniforms}
        vertexShader={glacialBackdropVertexShader}
        fragmentShader={glacialBackdropFragmentShader}
        depthWrite={false}
      />
    </mesh>
  )
}

function GlacialMistParticles({
  interactingRef,
  motionStateRef,
}: Pick<StudioEnvironmentProps, 'interactingRef'> & {
  motionStateRef: RefObject<EnvironmentMotionState>
}) {
  const { colorScheme } = useAppearance()
  const isDark = colorScheme === 'dark'
  const pixelRatio = useThree((state) => state.viewport.dpr)
  const materialRef = useRef<ShaderMaterial>(null)

  const geometry = useMemo(() => {
    const data = createGlacialParticleData()
    const nextGeometry = new BufferGeometry()
    nextGeometry.setAttribute('position', new BufferAttribute(data.positions, 3))
    nextGeometry.setAttribute('aSize', new BufferAttribute(data.sizes, 1))
    nextGeometry.setAttribute('aPhase', new BufferAttribute(data.phases, 1))
    nextGeometry.setAttribute('aOpacity', new BufferAttribute(data.opacities, 1))
    nextGeometry.setAttribute('aSpeed', new BufferAttribute(data.speeds, 1))
    return nextGeometry
  }, [])

  useEffect(() => () => geometry.dispose(), [geometry])

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uMotion: { value: 1 },
      uPixelRatio: { value: pixelRatio },
      uColor: { value: new Color(isDark ? '#a8cbff' : '#f4f8ff') },
      uInteractionDim: { value: 1 },
    }),
    [isDark, pixelRatio],
  )

  useFrame((state, delta) => {
    const material = materialRef.current
    if (!material) return
    const motionActive = motionStateRef.current.active
    material.uniforms.uMotion.value = motionActive ? 1 : 0
    material.uniforms.uTime.value = motionActive ? state.clock.elapsedTime : 0
    material.uniforms.uInteractionDim.value = easedInteractionDim(
      material.uniforms.uInteractionDim.value,
      interactingRef.current,
      delta,
      1,
    )
  })

  return (
    <points key={isDark ? 'cryo-motes' : 'mist-motes'} geometry={geometry} frustumCulled={false} renderOrder={-8}>
      <shaderMaterial
        ref={materialRef}
        transparent
        depthTest
        depthWrite={false}
        blending={isDark ? AdditiveBlending : NormalBlending}
        toneMapped={false}
        uniforms={uniforms}
        vertexShader={glacialParticleVertexShader}
        fragmentShader={glacialParticleFragmentShader}
      />
    </points>
  )
}

function GlacialStageReticle({ offsetX = 0 }: { offsetX?: number }) {
  const { colorScheme } = useAppearance()
  const isDark = colorScheme === 'dark'
  const lineColor = isDark ? '#7da2d4' : '#ffffff'
  const lineOpacity = isDark ? 0.22 : 0.26

  const { innerRingPoints, outerRingPoints } = useMemo(() => {
    const makeCircle = (radius: number, segments: number): Array<[number, number, number]> => {
      const pts: Array<[number, number, number]> = []
      for (let i = 0; i <= segments; i += 1) {
        const theta = (i / segments) * Math.PI * 2
        pts.push([Math.cos(theta) * radius, 0, Math.sin(theta) * radius])
      }
      return pts
    }
    return {
      innerRingPoints: makeCircle(1.35, 72),
      outerRingPoints: makeCircle(2.05, 84),
    }
  }, [])

  const tickLength = 0.18
  const tickStart = 2.08
  const tickEnd = tickStart + tickLength

  return (
    <group position={[offsetX, STUDIO_FLOOR_Y + 0.004, 0]}>
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity} transparent points={innerRingPoints} />
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity * 0.65} transparent points={outerRingPoints} />
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity} transparent points={[[tickStart, 0, 0], [tickEnd, 0, 0]]} />
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity} transparent points={[[-tickStart, 0, 0], [-tickEnd, 0, 0]]} />
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity} transparent points={[[0, 0, tickStart], [0, 0, tickEnd]]} />
      <Line color={lineColor} lineWidth={1} opacity={lineOpacity} transparent points={[[0, 0, -tickStart], [0, 0, -tickEnd]]} />
    </group>
  )
}

export function StudioEnvironment(props: StudioEnvironmentProps) {
  const reducedMotion = useReducedMotion()
  const motionStateRef = useRef<EnvironmentMotionState>({
    active: props.ambientMotion && !reducedMotion,
    autoPaused: false,
    elapsed: 0,
    frames: 0,
    lowWindows: 0,
  })

  useEffect(() => {
    const motion = motionStateRef.current
    motion.autoPaused = false
    motion.elapsed = 0
    motion.frames = 0
    motion.lowWindows = 0
    motion.active = props.ambientMotion && !reducedMotion
  }, [props.ambientMotion, reducedMotion])

  useFrame((_, delta) => {
    const motion = motionStateRef.current
    if (!props.ambientMotion || reducedMotion) {
      motion.active = false
      return
    }

    motion.elapsed += delta
    motion.frames += 1
    if (motion.elapsed >= 2) {
      const fps = motion.frames / motion.elapsed
      motion.lowWindows = fps < 40 ? motion.lowWindows + 1 : 0
      if (motion.lowWindows >= 2) motion.autoPaused = true
      motion.elapsed = 0
      motion.frames = 0
    }
    motion.active = !motion.autoPaused
  })

  return (
    <>
      {props.preset.id === 'studio' ? (
        <>
          <WorkspaceLighting />
          <GlacialStudioBackdrop
            interactingRef={props.interactingRef}
            motionStateRef={motionStateRef}
          />
          <GlacialMistParticles
            interactingRef={props.interactingRef}
            motionStateRef={motionStateRef}
          />
          <GlacialStageReticle offsetX={props.guideOffsetX} />
        </>
      ) : (
        <>
          <Environment resolution={128}>
            <Lightformer
              form="rect"
              intensity={props.preset.daylight ? 2.6 : 2.1}
              color={props.preset.keyColor}
              position={[0, 3.2, 1.2]}
              rotation={[Math.PI / 2, 0, 0]}
              scale={[4.5, 5, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.9}
              color={props.preset.fillColor}
              position={[-3.4, 1.0, 1.2]}
              rotation={[0, Math.PI / 2, 0]}
              scale={[2.2, 4.4, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.8}
              color={props.preset.rimColor}
              position={[3.4, 0.8, -2.2]}
              rotation={[0, -Math.PI / 2, 0]}
              scale={[2.4, 4.2, 1]}
            />
            <Lightformer
              form="rect"
              intensity={1.5}
              color={props.preset.rimColor}
              position={[-1.4, 2.2, -3.2]}
              scale={[2.0, 4.6, 1]}
            />
          </Environment>
          <SeamlessBackdrop
            preset={props.preset}
            interactingRef={props.interactingRef}
            motionStateRef={motionStateRef}
          />
          <ObservatoryStarfield
            preset={props.preset}
            interactingRef={props.interactingRef}
            motionStateRef={motionStateRef}
          />
        </>
      )}
      {props.showShadows && (
        <StudioFootprint
          preset={props.preset}
          guideOffsetX={props.guideOffsetX}
          footprintPosRef={props.footprintPosRef}
        />
      )}
      <SpatialGuides
        showGrid={props.showGrid}
        showAxes={props.showAxes}
        guideOffsetX={props.guideOffsetX}
      />
    </>
  )
}
