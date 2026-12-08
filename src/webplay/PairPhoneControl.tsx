import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatRoomCode } from '../../shared/webPlayProtocol.mjs'
import { NativeDialog } from './NativeDialog'
import { QrCodeSvg } from './QrCodeSvg'
import type { SharedRoomController } from './useSharedRoom'

export function PairPhoneControl({
  sharedRoom,
  className = '',
  activeMode = 'showcase',
  open: controlledOpen,
  onOpenChange,
}: {
  sharedRoom: SharedRoomController
  className?: string
  activeMode?: 'showcase' | 'webplay'
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [internalOpen, setInternalOpen] = useState(false)
  const qrOpen = controlledOpen ?? internalOpen
  const setQrOpen = useCallback(
    (next: boolean) => {
      onOpenChange?.(next)
      if (controlledOpen === undefined) {
        setInternalOpen(next)
      }
    },
    [controlledOpen, onOpenChange],
  )

  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const pairUrl = useMemo(() => {
    if (typeof window === 'undefined') return `https://phone3d.popcornnn.xyz/?pair=${sharedRoom.roomCode}`
    const u = new URL(window.location.href)
    u.search = `?pair=${sharedRoom.roomCode}`
    u.hash = ''
    return u.toString()
  }, [sharedRoom.roomCode])

  const isLoopbackHost = useMemo(() => {
    if (typeof window === 'undefined') return false
    const host = window.location.hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  }, [])

  const handleCopyLink = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(pairUrl)
      setCopied(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* ignore */
    }
  }, [pairUrl])

  const isConnected = sharedRoom.paired
  const hasError =
    sharedRoom.status === 'replaced' ||
    sharedRoom.status === 'unavailable' ||
    sharedRoom.status === 'closed'
  const peerLabel = sharedRoom.peerDevice?.modelHint
    ? sharedRoom.peerDevice.modelHint
    : sharedRoom.peerDevice?.platform === 'ios'
      ? 'iPhone'
      : sharedRoom.peerDevice?.platform === 'android'
        ? 'Android'
        : null

  const buttonLabel = isConnected
    ? sharedRoom.status === 'paired-p2p'
      ? 'Paired · P2P'
      : 'Paired · Relay'
    : 'Pair Phone'

  const statusText = isConnected
    ? `CONNECTED · ${sharedRoom.status === 'paired-p2p' ? 'DIRECT P2P' : 'CLOUD RELAY'}${peerLabel ? ` · ${peerLabel.toUpperCase()}` : ''}`
    : sharedRoom.status === 'replaced'
      ? 'ROOM REPLACED BY ANOTHER SESSION'
      : sharedRoom.status === 'unavailable'
        ? 'SIGNALING SERVER UNREACHABLE'
        : sharedRoom.status === 'closed'
          ? 'ROOM DISCONNECTED'
          : sharedRoom.status === 'connecting' || sharedRoom.status === 'idle'
            ? 'CONNECTING TO SIGNALING SERVER…'
            : `WAITING FOR PHONE SCAN · ROOM ${formatRoomCode(sharedRoom.roomCode)}`

  return (
    <>
      <button
        type="button"
        className={
          'webplay-glass-pill igloo-bracket-btn pair-cta-btn' +
          (isConnected ? ' is-paired' : '') +
          (className ? ` ${className}` : '')
        }
        aria-expanded={qrOpen}
        onClick={() => setQrOpen(true)}
      >
        <span
          className={
            'webplay-status-dot' +
            (isConnected ? ' is-paired' : ' pair-cta-pulse')
          }
          aria-hidden="true"
        />
        <span>{buttonLabel}</span>
        <code className="webplay-code-chip">{formatRoomCode(sharedRoom.roomCode)}</code>
      </button>

      <NativeDialog
        open={qrOpen}
        title="////// Pair Your Phone"
        className="pair-guide-dialog"
        onClose={() => setQrOpen(false)}
      >
        <div
          className={
            'pair-guide-banner' +
            (isConnected ? ' is-paired' : hasError ? ' is-error' : '')
          }
          role="status"
        >
          <span
            className={'webplay-status-dot' + (isConnected ? ' is-paired' : !hasError ? ' pair-cta-pulse' : '')}
            aria-hidden="true"
          />
          <span>{statusText}</span>
        </div>

        <ol className="pair-guide-stepper" aria-label="Pairing steps">
          <li className={isConnected ? 'is-done' : 'is-active'}>01 · Scan QR</li>
          <li className={isConnected ? 'is-done' : ''}>02 · Allow Motion</li>
          <li className={isConnected ? 'is-done' : ''}>03 · Live Control</li>
        </ol>

        <div className="pair-guide-grid">
          <div className="pair-guide-qr-col">
            <div className="webplay-dialog-qr">
              <QrCodeSvg value={pairUrl} size={184} label="Large QR pairing code" />
              <div className="webplay-room-code">{formatRoomCode(sharedRoom.roomCode)}</div>
            </div>
            <p className="pair-guide-caption">
              No app install required · Mobile browser WebRTC
            </p>
          </div>

          <div className="pair-guide-steps-col">
            <h2 className="pair-guide-subhead">/// How To Connect</h2>
            <ol className="pair-guide-steps">
              <li>
                <strong>01 · Scan QR Code</strong>
                <span>Point your iPhone Camera or Android scanner at this code (or send the copied link).</span>
              </li>
              <li>
                <strong>02 · Allow Motion Access</strong>
                <span>Tap Enable Motion &amp; Connect on your phone to stream 60 Hz gyroscope tilt.</span>
              </li>
              <li>
                <strong>03 · Tilt &amp; Control Live</strong>
                <span>
                  {activeMode === 'webplay'
                    ? 'Tilt your phone to roll the marble and flick upward to toss.'
                    : 'Rotate the 3D device live, auto-match your phone hardware, and switch screens remotely.'}
                </span>
              </li>
            </ol>
            {isLoopbackHost && (
              <p className="pair-guide-loopback">
                <strong>// Local Preview Notice:</strong> Loopback host{' '}
                <code>{window.location.hostname}</code> only resolves on this Mac. For a real phone scan, open the LAN / HTTPS deploy URL (iOS gyro sensors require HTTPS).
              </p>
            )}
          </div>
        </div>

        <div className="webplay-dialog-actions">
          <button type="button" onClick={() => void handleCopyLink()}>
            {copied ? 'Copied link' : 'Copy URL'}
          </button>
          <button type="button" onClick={sharedRoom.regenerateRoom}>
            New code
          </button>
          <button
            type="button"
            className="pair-dialog-done"
            autoFocus
            onClick={() => setQrOpen(false)}
          >
            {isConnected ? 'Start Controlling' : 'Done'}
          </button>
        </div>
      </NativeDialog>
    </>
  )
}
