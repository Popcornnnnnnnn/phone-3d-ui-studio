import { useCallback, useEffect, useRef, useState } from 'react'

export type DisplayCaptureStatus = 'idle' | 'capturing' | 'error'

export function stopMediaStream(stream: MediaStream | null) {
  if (!stream) return
  for (const track of stream.getTracks()) {
    track.stop()
  }
}

export function isDisplayCaptureCancellation(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: unknown }).name
  return name === 'NotAllowedError' || name === 'AbortError'
}

export function isMediaStreamLive(stream: MediaStream | null): boolean {
  if (!stream) return false
  return stream.getVideoTracks().some((track) => track.readyState !== 'ended')
}

export function shouldAcceptDisplayCapture(state: {
  mounted: boolean
  active: boolean
  currentGeneration: number
  requestGeneration: number
}): boolean {
  return (
    state.mounted &&
    state.active &&
    state.currentGeneration === state.requestGeneration
  )
}

export function useDisplayCaptureSource(active = true) {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [prevActive, setPrevActive] = useState(active)
  const activeStreamRef = useRef<MediaStream | null>(null)
  const activeRef = useRef(active)
  const captureGenerationRef = useRef(0)
  const mountedRef = useRef(true)

  if (prevActive !== active) {
    setPrevActive(active)
    if (!active) {
      setStream(null)
      setError(null)
    }
  }

  const stopCapture = useCallback(() => {
    captureGenerationRef.current += 1
    const current = activeStreamRef.current
    activeStreamRef.current = null
    stopMediaStream(current)
    setStream(null)
    setError(null)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      captureGenerationRef.current += 1
      stopMediaStream(activeStreamRef.current)
      activeStreamRef.current = null
    }
  }, [])

  useEffect(() => {
    activeRef.current = active
    if (active) return
    captureGenerationRef.current += 1
    stopMediaStream(activeStreamRef.current)
    activeStreamRef.current = null
  }, [active])

  const startCapture = useCallback(async () => {
    if (!activeRef.current) return
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getDisplayMedia !== 'function'
    ) {
      setError('Tab / window screen capture is not supported in this browser.')
      return
    }

    const requestGeneration = ++captureGenerationRef.current
    stopMediaStream(activeStreamRef.current)
    activeStreamRef.current = null
    setStream(null)
    setError(null)

    try {
      const captured = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 60 },
        },
        audio: false,
      })

      if (
        !shouldAcceptDisplayCapture({
          mounted: mountedRef.current,
          active: activeRef.current,
          currentGeneration: captureGenerationRef.current,
          requestGeneration,
        })
      ) {
        stopMediaStream(captured)
        return
      }

      const [videoTrack] = captured.getVideoTracks()
      if (!videoTrack) {
        stopMediaStream(captured)
        setError('No video track was shared.')
        return
      }

      videoTrack.addEventListener(
        'ended',
        () => {
          if (activeStreamRef.current !== captured) return
          activeStreamRef.current = null
          setStream(null)
        },
        { once: true },
      )

      activeStreamRef.current = captured
      setStream(captured)
    } catch (err) {
      if (
        !shouldAcceptDisplayCapture({
          mounted: mountedRef.current,
          active: activeRef.current,
          currentGeneration: captureGenerationRef.current,
          requestGeneration,
        })
      ) {
        return
      }
      setStream(null)
      if (!isDisplayCaptureCancellation(err)) {
        setError(
          err instanceof Error && err.message
            ? err.message
            : 'Could not start tab or window capture.',
        )
      }
    }
  }, [])

  const effectiveStream = active && isMediaStreamLive(stream) ? stream : null
  const effectiveError = active ? error : null
  const status: DisplayCaptureStatus =
    effectiveError !== null ? 'error' : effectiveStream !== null ? 'capturing' : 'idle'

  return {
    stream: effectiveStream,
    status,
    error: effectiveError,
    startCapture,
    stopCapture,
  }
}
