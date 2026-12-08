import { Html, useGLTF } from '@react-three/drei'
import { useEffect, useMemo } from 'react'
import { AdditiveBlending, Mesh, type BufferGeometry } from 'three'
import { IPHONE_17_SCENE, type ScreenOrientation } from '../model/iphone17'
import { createRoundedRectangleGeometry } from '../model/roundedRectangle'
import type { ScreenMedia } from '../studio/screenMedia'
import {
  LOCAL_IPHONE_17_ASSET_URL,
  LOCAL_IPHONE_17_MODEL_SCALE,
} from './LocalIPhone17Asset'
import { ScreenSurfaceMaterial } from './ScreenSurfaceMaterial'

interface ScreenSurfaceProps {
  media: ScreenMedia | null
  orientation: ScreenOrientation
  webEmbedUrl?: string | null
  useImportedGeometry?: boolean
  displayWidth?: number
  displayHeight?: number
  cornerRadius?: number
  surfaceZ?: number
}

const EMBED_CSS_SHORT_EDGE = 390

function ScreenWebEmbedOverlay({
  url,
  orientation,
  displayWidth,
  displayHeight,
  cornerRadius,
  surfaceZ,
}: {
  url: string
  orientation: ScreenOrientation
  displayWidth: number
  displayHeight: number
  cornerRadius: number
  surfaceZ: number
}) {
  const portraitPxHeight = Math.max(
    1,
    Math.round(EMBED_CSS_SHORT_EDGE * (displayHeight / displayWidth)),
  )
  const cssWidth = orientation === 'landscape' ? portraitPxHeight : EMBED_CSS_SHORT_EDGE
  const cssHeight = orientation === 'landscape' ? EMBED_CSS_SHORT_EDGE : portraitPxHeight
  const cssCornerRadius = Math.max(0, Math.round((cornerRadius / displayWidth) * EMBED_CSS_SHORT_EDGE))
  const distanceFactor = (displayWidth / EMBED_CSS_SHORT_EDGE) * 400

  return (
    <group
      position={[0, 0, surfaceZ + 0.0005]}
      rotation={orientation === 'landscape' ? [0, 0, -Math.PI / 2] : [0, 0, 0]}
    >
      <Html
        transform
        distanceFactor={distanceFactor}
        zIndexRange={[10, 1]}
        style={{
          width: `${cssWidth}px`,
          height: `${cssHeight}px`,
          borderRadius: `${cssCornerRadius}px`,
          overflow: 'hidden',
          backgroundColor: '#0b0e14',
          boxShadow: 'inset 0 0 0 1px rgba(255, 255, 255, 0.08)',
          backfaceVisibility: 'hidden',
        }}
      >
        <iframe
          src={url}
          title="Embedded 3D screen URL"
          sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
          allow="fullscreen; autoplay"
          loading="lazy"
          style={{
            width: '100%',
            height: '100%',
            border: '0',
            display: 'block',
            backgroundColor: '#0b0e14',
          }}
        />
      </Html>
    </group>
  )
}

function ScreenGlass({ geometry }: { geometry: BufferGeometry }) {
  return (
    <mesh name="screen-glass" geometry={geometry}>
      {/* A reflection-only coat preserves the display's existing color pipeline.
          Polygon offset stabilizes the shared surface without raising another edge. */}
      <meshPhysicalMaterial
        color="#000000"
        metalness={0}
        roughness={0.18}
        specularIntensity={0.45}
        envMapIntensity={0.6}
        transparent
        opacity={0.18}
        blending={AdditiveBlending}
        depthWrite={false}
        toneMapped={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  )
}

function ProceduralScreenSurface({
  media,
  orientation,
  webEmbedUrl = null,
  displayWidth = IPHONE_17_SCENE.displayWidth,
  displayHeight = IPHONE_17_SCENE.displayHeight,
  cornerRadius = 0.135,
  surfaceZ = IPHONE_17_SCENE.depth / 2 + 0.0008,
}: ScreenSurfaceProps) {
  const geometry = useMemo(
    () =>
      createRoundedRectangleGeometry(
        displayWidth,
        displayHeight,
        cornerRadius,
      ),
    [cornerRadius, displayHeight, displayWidth],
  )

  useEffect(() => () => geometry.dispose(), [geometry])

  return (
    <group position={[0, 0, surfaceZ]}>
      <mesh geometry={geometry} name="screen-mesh">
        <ScreenSurfaceMaterial
          media={webEmbedUrl ? null : media}
          orientation={orientation}
          displayWidth={displayWidth}
          displayHeight={displayHeight}
        />
      </mesh>
      <ScreenGlass geometry={geometry} />
      {webEmbedUrl && (
        <ScreenWebEmbedOverlay
          url={webEmbedUrl}
          orientation={orientation}
          displayWidth={displayWidth}
          displayHeight={displayHeight}
          cornerRadius={cornerRadius}
          surfaceZ={0.0004}
        />
      )}
    </group>
  )
}

function ImportedScreenSurface({
  media,
  orientation,
  webEmbedUrl = null,
  displayWidth = IPHONE_17_SCENE.displayWidth,
  displayHeight = IPHONE_17_SCENE.displayHeight,
  cornerRadius = 0.135,
  surfaceZ = IPHONE_17_SCENE.depth / 2 + 0.0008,
}: ScreenSurfaceProps) {
  const { scene } = useGLTF(LOCAL_IPHONE_17_ASSET_URL)
  const geometry = useMemo(() => {
    const screen = scene.getObjectByName('17-Screen')
    if (!(screen instanceof Mesh)) return null

    const clone = screen.geometry.clone()
    const uvs = clone.getAttribute('uv')

    for (let index = 0; index < uvs.count; index += 1) {
      uvs.setY(index, 1 - uvs.getY(index))
    }

    uvs.needsUpdate = true
    return clone
  }, [scene])

  useEffect(() => () => geometry?.dispose(), [geometry])

  if (!geometry) {
    return (
      <ProceduralScreenSurface
        media={media}
        orientation={orientation}
        webEmbedUrl={webEmbedUrl}
        displayWidth={displayWidth}
        displayHeight={displayHeight}
        cornerRadius={cornerRadius}
        surfaceZ={surfaceZ}
      />
    )
  }

  return (
    <group
      position={[0, 0, 0.0008]}
      scale={LOCAL_IPHONE_17_MODEL_SCALE}
    >
      <mesh geometry={geometry} name="screen-mesh">
        <ScreenSurfaceMaterial media={webEmbedUrl ? null : media} orientation={orientation} />
      </mesh>
      <ScreenGlass geometry={geometry} />
      {webEmbedUrl && (
        <group scale={[1 / LOCAL_IPHONE_17_MODEL_SCALE, 1 / LOCAL_IPHONE_17_MODEL_SCALE, 1 / LOCAL_IPHONE_17_MODEL_SCALE]}>
          <ScreenWebEmbedOverlay
            url={webEmbedUrl}
            orientation={orientation}
            displayWidth={displayWidth}
            displayHeight={displayHeight}
            cornerRadius={cornerRadius}
            surfaceZ={surfaceZ}
          />
        </group>
      )}
    </group>
  )
}

export function ScreenSurface({
  media,
  orientation,
  webEmbedUrl = null,
  useImportedGeometry = false,
  displayWidth,
  displayHeight,
  cornerRadius,
  surfaceZ,
}: ScreenSurfaceProps) {
  if (!useImportedGeometry) {
    return (
      <ProceduralScreenSurface
        media={media}
        orientation={orientation}
        webEmbedUrl={webEmbedUrl}
        displayWidth={displayWidth}
        displayHeight={displayHeight}
        cornerRadius={cornerRadius}
        surfaceZ={surfaceZ}
      />
    )
  }

  return (
    <ImportedScreenSurface
      media={media}
      orientation={orientation}
      webEmbedUrl={webEmbedUrl}
      displayWidth={displayWidth}
      displayHeight={displayHeight}
      cornerRadius={cornerRadius}
      surfaceZ={surfaceZ}
    />
  )
}
