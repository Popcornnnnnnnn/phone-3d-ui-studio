import { useEffect, useLayoutEffect, useMemo } from 'react'
import {
  ClampToEdgeWrapping,
  LinearFilter,
  SRGBColorSpace,
  VideoTexture,
} from 'three'
import { IPHONE_17_SCENE, type ScreenOrientation } from '../model/iphone17'
import {
  screenContentScale,
  getScreenTargetAspect,
  type ScreenMedia,
} from '../studio/screenMedia'
import { screenFragmentShader, screenVertexShader } from './screenSurfaceShader'

function bindVideoFrameSync(texture: VideoTexture, el: HTMLVideoElement): () => void {
  const markDirty = () => {
    if (el.readyState >= 2) {
      texture.needsUpdate = true
    }
  }
  markDirty()
  el.addEventListener('loadeddata', markDirty)
  el.addEventListener('seeked', markDirty)
  return () => {
    el.removeEventListener('loadeddata', markDirty)
    el.removeEventListener('seeked', markDirty)
    texture.dispose()
  }
}

interface ScreenSurfaceMaterialProps {
  media: ScreenMedia | null
  orientation: ScreenOrientation
  displayWidth?: number
  displayHeight?: number
}

export function ScreenSurfaceMaterial({
  media,
  orientation,
  displayWidth = IPHONE_17_SCENE.displayWidth,
  displayHeight = IPHONE_17_SCENE.displayHeight,
}: ScreenSurfaceMaterialProps) {
  const videoTexture = useMemo(() => {
    if (!media || media.kind !== 'video') return null

    const nextTexture = new VideoTexture(media.element)
    nextTexture.colorSpace = SRGBColorSpace
    nextTexture.minFilter = LinearFilter
    nextTexture.magFilter = LinearFilter
    nextTexture.generateMipmaps = false
    nextTexture.wrapS = ClampToEdgeWrapping
    nextTexture.wrapT = ClampToEdgeWrapping
    if (media.element.readyState >= 2) {
      nextTexture.needsUpdate = true
    }
    return nextTexture
  }, [media])

  useEffect(() => {
    if (!videoTexture) return
    if (!media || media.kind !== 'video') {
      return () => videoTexture.dispose()
    }
    return bindVideoFrameSync(videoTexture, media.element)
  }, [media, videoTexture])

  const texture = media?.kind === 'texture' ? media.texture : videoTexture

  const targetAspect = getScreenTargetAspect(displayWidth, displayHeight, orientation)
  useLayoutEffect(() => {
    if (media?.kind === 'texture') media.fitDisplay?.(targetAspect)
  }, [media, targetAspect])

  const uniforms = useMemo(() => {
    if (!media || !texture) return null

    return {
      contentScale: { value: screenContentScale(media, targetAspect) },
      decodeVideoTexture: { value: texture instanceof VideoTexture ? 1 : 0 },
      landscape: { value: orientation === 'landscape' ? 1 : 0 },
      screenTexture: { value: texture },
    }
  }, [media, orientation, targetAspect, texture])

  if (!uniforms) {
    return <meshBasicMaterial color="#0b0e14" toneMapped={false} />
  }

  return (
    <shaderMaterial
      fragmentShader={screenFragmentShader}
      toneMapped={false}
      uniforms={uniforms}
      vertexShader={screenVertexShader}
    />
  )
}
