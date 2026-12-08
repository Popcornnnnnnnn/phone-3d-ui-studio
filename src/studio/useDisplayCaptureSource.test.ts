import { describe, expect, it, vi } from 'vitest'
import {
  isDisplayCaptureCancellation,
  isMediaStreamLive,
  shouldAcceptDisplayCapture,
  stopMediaStream,
} from './useDisplayCaptureSource'

describe('useDisplayCaptureSource helpers', () => {
  it('stops every track on a MediaStream safely', () => {
    const stopA = vi.fn()
    const stopB = vi.fn()
    const stream = {
      getTracks: () => [{ stop: stopA }, { stop: stopB }],
    } as unknown as MediaStream

    stopMediaStream(stream)
    stopMediaStream(null)
    expect(stopA).toHaveBeenCalledTimes(1)
    expect(stopB).toHaveBeenCalledTimes(1)
  })

  it('recognizes picker cancellations without surfacing an error', () => {
    expect(isDisplayCaptureCancellation({ name: 'NotAllowedError' })).toBe(true)
    expect(isDisplayCaptureCancellation({ name: 'AbortError' })).toBe(true)
    expect(isDisplayCaptureCancellation({ name: 'NotReadableError' })).toBe(false)
    expect(isDisplayCaptureCancellation(null)).toBe(false)
  })

  it('treats stopped or empty streams as not live', () => {
    const liveStream = {
      getVideoTracks: () => [{ readyState: 'live' }],
    } as unknown as MediaStream
    const endedStream = {
      getVideoTracks: () => [{ readyState: 'ended' }],
    } as unknown as MediaStream
    const emptyStream = {
      getVideoTracks: () => [],
    } as unknown as MediaStream

    expect(isMediaStreamLive(liveStream)).toBe(true)
    expect(isMediaStreamLive(endedStream)).toBe(false)
    expect(isMediaStreamLive(emptyStream)).toBe(false)
    expect(isMediaStreamLive(null)).toBe(false)
  })

  it('rejects resolved captures when unmounted, inactive, or superseded', () => {
    expect(
      shouldAcceptDisplayCapture({
        mounted: true,
        active: true,
        currentGeneration: 3,
        requestGeneration: 3,
      }),
    ).toBe(true)
    expect(
      shouldAcceptDisplayCapture({
        mounted: false,
        active: true,
        currentGeneration: 3,
        requestGeneration: 3,
      }),
    ).toBe(false)
    expect(
      shouldAcceptDisplayCapture({
        mounted: true,
        active: false,
        currentGeneration: 3,
        requestGeneration: 3,
      }),
    ).toBe(false)
    expect(
      shouldAcceptDisplayCapture({
        mounted: true,
        active: true,
        currentGeneration: 4,
        requestGeneration: 3,
      }),
    ).toBe(false)
  })
})
