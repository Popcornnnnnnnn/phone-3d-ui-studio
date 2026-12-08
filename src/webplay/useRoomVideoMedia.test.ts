import { describe, expect, it, vi } from 'vitest'
import { bindVideoMediaStream, type VideoMediaElement } from './useRoomVideoMedia'

function createFakeVideo(initialWidth = 0, initialHeight = 0) {
  const listeners = new Map<string, Set<() => void>>()
  let rvfcQueue: Array<{ id: number; cb: () => void }> = []
  let nextRvfcId = 1

  const video = {
    videoWidth: initialWidth,
    videoHeight: initialHeight,
    muted: false,
    playsInline: false,
    autoplay: false,
    srcObject: null as MediaStream | null,
    paused: false,
    play: vi.fn(async () => {}),
    pause: vi.fn(() => {
      video.paused = true
    }),
    addEventListener(type: string, fn: () => void) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(fn)
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn)
    },
    requestVideoFrameCallback(cb: () => void) {
      const id = nextRvfcId++
      rvfcQueue.push({ id, cb })
      return id
    },
    cancelVideoFrameCallback(id: number) {
      rvfcQueue = rvfcQueue.filter((item) => item.id !== id)
    },
    emit(type: string) {
      listeners.get(type)?.forEach((fn) => fn())
    },
    flushNextRvfc() {
      const next = rvfcQueue.shift()
      next?.cb()
    },
    pendingRvfcCount() {
      return rvfcQueue.length
    },
  }
  return video
}

describe('useRoomVideoMedia / bindVideoMediaStream', () => {
  it('tracks portrait and landscape video dimensions and cleans up srcObject on stop', () => {
    const fakeStream = { id: 'stream-1' } as unknown as MediaStream
    const video = createFakeVideo(0, 0)
    const emissions: Array<{ width: number; height: number; orientation: string }> = []
    const onFrame = vi.fn()

    const cleanup = bindVideoMediaStream(
      video as unknown as VideoMediaElement,
      fakeStream,
      'Paired Live Screen',
      {
        onMedia: (media, orientation) => {
          emissions.push({ width: media.width, height: media.height, orientation })
        },
        onFrame,
      },
    )

    expect(video.muted).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(video.srcObject).toBe(fakeStream)
    expect(emissions).toEqual([])

    video.videoWidth = 720
    video.videoHeight = 1560
    video.emit('loadedmetadata')
    expect(emissions).toEqual([{ width: 720, height: 1560, orientation: 'portrait' }])

    // Duplicate resize with same dimensions does not trigger redundant Texture churn.
    video.emit('resize')
    expect(emissions).toHaveLength(1)

    // Frame callback pumps render scheduler and detects rotation to landscape.
    video.videoWidth = 1560
    video.videoHeight = 720
    video.flushNextRvfc()
    expect(onFrame).toHaveBeenCalledTimes(1)
    expect(emissions).toEqual([
      { width: 720, height: 1560, orientation: 'portrait' },
      { width: 1560, height: 720, orientation: 'landscape' },
    ])

    cleanup()
    expect(video.pause).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBeNull()
    expect(video.pendingRvfcCount()).toBe(0)
  })
})
