import { useEffect, useState } from 'react'
import type { ScreenOrientation } from '../model/iphone17'
import type { LiveRenderScheduler } from '../scene/liveRenderScheduler'
import type { VideoScreenMedia } from '../studio/screenMedia'

export interface RoomVideoMediaState {
  media: VideoScreenMedia | null
  orientation: ScreenOrientation
}

export type VideoMediaElement = Pick<
  HTMLVideoElement,
  | 'videoWidth'
  | 'videoHeight'
  | 'muted'
  | 'playsInline'
  | 'autoplay'
  | 'srcObject'
  | 'play'
  | 'pause'
  | 'addEventListener'
  | 'removeEventListener'
> & {
  requestVideoFrameCallback?: (callback: () => void) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export function resolveVideoOrientation(
  width: number,
  height: number,
): ScreenOrientation {
  return width > height ? 'landscape' : 'portrait'
}

export function bindVideoMediaStream(
  video: VideoMediaElement,
  stream: MediaStream,
  name: string,
  callbacks: {
    onMedia: (media: VideoScreenMedia, orientation: ScreenOrientation) => void
    onFrame: () => void
  },
  scheduler: {
    requestAnimationFrame?: (cb: () => void) => number
    cancelAnimationFrame?: (id: number) => void
  } = globalThis,
): () => void {
  let disposed = false
  let lastWidth = 0
  let lastHeight = 0
  let frameKind: 'rvfc' | 'raf' | null = null
  let frameHandle: number | null = null

  const publishIfSized = () => {
    if (disposed) return
    const width = video.videoWidth
    const height = video.videoHeight
    if (width <= 0 || height <= 0) return
    if (width === lastWidth && height === lastHeight) return
    lastWidth = width
    lastHeight = height
    callbacks.onMedia(
      {
        kind: 'video',
        element: video as HTMLVideoElement,
        name,
        width,
        height,
      },
      resolveVideoOrientation(width, height),
    )
  }

  const scheduleNextFrame = () => {
    if (disposed) return
    if (typeof video.requestVideoFrameCallback === 'function') {
      frameKind = 'rvfc'
      frameHandle = video.requestVideoFrameCallback(() => {
        if (disposed) return
        publishIfSized()
        callbacks.onFrame()
        scheduleNextFrame()
      })
      return
    }
    if (typeof scheduler.requestAnimationFrame === 'function') {
      frameKind = 'raf'
      frameHandle = scheduler.requestAnimationFrame(() => {
        if (disposed) return
        publishIfSized()
        callbacks.onFrame()
        scheduleNextFrame()
      })
    }
  }

  const onMetadataOrResize = () => publishIfSized()

  video.muted = true
  video.playsInline = true
  video.autoplay = true
  video.srcObject = stream
  video.addEventListener('loadedmetadata', onMetadataOrResize)
  video.addEventListener('resize', onMetadataOrResize)
  video.addEventListener('playing', onMetadataOrResize)

  publishIfSized()
  void Promise.resolve(video.play()).catch(() => {})
  scheduleNextFrame()

  return () => {
    disposed = true
    if (frameHandle !== null) {
      if (
        frameKind === 'rvfc' &&
        typeof video.cancelVideoFrameCallback === 'function'
      ) {
        video.cancelVideoFrameCallback(frameHandle)
      } else if (
        frameKind === 'raf' &&
        typeof scheduler.cancelAnimationFrame === 'function'
      ) {
        scheduler.cancelAnimationFrame(frameHandle)
      }
      frameHandle = null
      frameKind = null
    }
    video.removeEventListener('loadedmetadata', onMetadataOrResize)
    video.removeEventListener('resize', onMetadataOrResize)
    video.removeEventListener('playing', onMetadataOrResize)
    video.pause()
    video.srcObject = null
  }
}

export function useRoomVideoMedia(
  stream: MediaStream | null,
  liveRenderScheduler: LiveRenderScheduler,
  name = 'Paired Live Screen',
): RoomVideoMediaState {
  const [resolved, setResolved] = useState<{
    stream: MediaStream
    media: VideoScreenMedia
    orientation: ScreenOrientation
  } | null>(null)

  useEffect(() => {
    if (!stream || typeof document === 'undefined') return
    const video = document.createElement('video') as VideoMediaElement
    return bindVideoMediaStream(video, stream, name, {
      onMedia: (media, orientation) => {
        setResolved({ stream, media, orientation })
        liveRenderScheduler.request({
          cause: 'video',
          generation: liveRenderScheduler.generation,
        })
      },
      onFrame: () => {
        liveRenderScheduler.request({
          cause: 'video',
          generation: liveRenderScheduler.generation,
        })
      },
    })
  }, [liveRenderScheduler, name, stream])

  if (!stream || resolved?.stream !== stream) {
    return { media: null, orientation: 'portrait' }
  }
  return {
    media: resolved.media,
    orientation: resolved.orientation,
  }
}
