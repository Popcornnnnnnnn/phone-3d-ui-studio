import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatRoomCode } from '../../shared/webPlayProtocol.mjs'
import { useI18n } from '../i18n'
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
  const { locale, t } = useI18n()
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
    if (typeof window === 'undefined') {
      return `https://phone3d.popcornnn.xyz/?pair=${sharedRoom.roomCode}&lang=${locale}`
    }
    const u = new URL(window.location.href)
    u.search = `?pair=${sharedRoom.roomCode}&lang=${locale}`
    u.hash = ''
    return u.toString()
  }, [locale, sharedRoom.roomCode])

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
      ? t.pairedP2P
      : t.pairedRelay
    : t.pairPhone

  const statusText = isConnected
    ? `${sharedRoom.status === 'paired-p2p' ? t.pairStatusConnectedP2P : t.pairStatusConnectedRelay}${peerLabel ? ` · ${peerLabel.toUpperCase()}` : ''}`
    : sharedRoom.status === 'replaced'
      ? t.pairStatusReplaced
      : sharedRoom.status === 'unavailable'
        ? t.pairStatusUnavailable
        : sharedRoom.status === 'closed'
          ? t.pairStatusClosed
          : sharedRoom.status === 'connecting' || sharedRoom.status === 'idle'
            ? t.pairStatusConnecting
            : `${t.pairStatusWaiting} ${formatRoomCode(sharedRoom.roomCode)}`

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
        title={t.pairModalTitle}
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
          <li className={isConnected ? 'is-done' : 'is-active'}>{t.pairStep1}</li>
          <li className={isConnected ? 'is-done' : ''}>{t.pairStep2}</li>
          <li className={isConnected ? 'is-done' : ''}>{t.pairStep3}</li>
        </ol>

        <div className="pair-guide-grid">
          <div className="pair-guide-qr-col">
            <div className="webplay-dialog-qr">
              <QrCodeSvg value={pairUrl} size={184} label={t.pairQrLabel} />
              <div className="webplay-room-code">{formatRoomCode(sharedRoom.roomCode)}</div>
            </div>
            <p className="pair-guide-caption">{t.pairCaption}</p>
          </div>

          <div className="pair-guide-steps-col">
            <h2 className="pair-guide-subhead">{t.pairHowTo}</h2>
            <ol className="pair-guide-steps">
              <li>
                <strong>{t.pairGuide1Title}</strong>
                <span>{t.pairGuide1Body}</span>
              </li>
              <li>
                <strong>{t.pairGuide2Title}</strong>
                <span>{t.pairGuide2Body}</span>
              </li>
              <li>
                <strong>{t.pairGuide3Title}</strong>
                <span>
                  {activeMode === 'webplay'
                    ? t.pairGuide3BodyTray
                    : t.pairGuide3BodyShowcase}
                </span>
              </li>
            </ol>
            {isLoopbackHost && (
              <p className="pair-guide-loopback">
                <strong>{t.pairLoopbackTitle}</strong> {t.pairLoopbackBodyA}{' '}
                <code>{window.location.hostname}</code> {t.pairLoopbackBodyB}
              </p>
            )}
          </div>
        </div>

        <div className="webplay-dialog-actions">
          <button type="button" onClick={() => void handleCopyLink()}>
            {copied ? t.copiedLink : t.copyUrl}
          </button>
          <button type="button" onClick={sharedRoom.regenerateRoom}>
            {t.newCode}
          </button>
          <button
            type="button"
            className="pair-dialog-done"
            autoFocus
            onClick={() => setQrOpen(false)}
          >
            {isConnected ? t.startControlling : t.done}
          </button>
        </div>
      </NativeDialog>
    </>
  )
}
