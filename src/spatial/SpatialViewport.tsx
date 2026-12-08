import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n'

export interface ViewportToolbarContext {
  expanded: boolean
  desktop: boolean
  toggleFullscreen: () => void
}

interface Props {
  label: string
  children: ReactNode
  onReset: () => void
  controls: ReactNode
  renderToolbar?: (context: ViewportToolbarContext) => ReactNode
}

interface ToolbarSlotProps {
  expanded: boolean
  desktop: boolean
  toggleFullscreen: () => void
  renderToolbar: (context: ViewportToolbarContext) => ReactNode
}

function ViewportToolbarSlot({
  expanded,
  desktop,
  toggleFullscreen,
  renderToolbar,
}: ToolbarSlotProps) {
  return <>{renderToolbar({ expanded, desktop, toggleFullscreen })}</>
}

/** Expands the existing canvas in place, preserving its camera and live connection. */
export function SpatialViewport({ label, children, onReset, controls, renderToolbar }: Props) {
  const { t } = useI18n()
  const desktop = document.documentElement.dataset.desktop === 'true'
  const element = useRef<HTMLElement>(null)
  const nativeFullscreen = useRef(false)
  const [expanded, setExpanded] = useState(false)
  useEffect(() => {
    const change = () => {
      if (document.fullscreenElement === element.current) {
        nativeFullscreen.current = true; setExpanded(true)
      } else if (nativeFullscreen.current) {
        nativeFullscreen.current = false; setExpanded(false)
      }
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.fullscreenElement === element.current) {
        void document.exitFullscreen().catch(() => {})
      } else if (!document.fullscreenElement) setExpanded(false)
    }
    document.addEventListener('fullscreenchange', change)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('fullscreenchange', change)
      document.removeEventListener('keydown', escape)
    }
  }, [])
  useEffect(() => {
    if (!expanded) return
    const overflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    return () => { document.documentElement.style.overflow = overflow }
  }, [expanded])
  const toggleFullscreen = useCallback(async () => {
    if (expanded) {
      if (document.fullscreenElement === element.current) {
        try { await document.exitFullscreen() } catch { return }
      }
      setExpanded(false)
    } else {
      setExpanded(true)
      // WKWebView's separate fullscreen window emits a temporary hidden event
      // on exit, which correctly pauses a live world. Expand in the existing
      // Mac window instead so presentation does not interrupt play.
      if (!desktop && document.fullscreenEnabled && element.current?.requestFullscreen) {
        try { await element.current.requestFullscreen() } catch { /* Full-window fallback. */ }
      }
    }
  }, [desktop, expanded])

  const handleToggleFullscreen = useCallback(() => {
    void toggleFullscreen()
  }, [toggleFullscreen])

  return <section ref={element} className={'spatial-viewport' + (expanded ? ' is-expanded' : '')} aria-label={label}>
    {children}
    {renderToolbar ? (
      <>
        <ViewportToolbarSlot
          expanded={expanded}
          desktop={desktop}
          toggleFullscreen={handleToggleFullscreen}
          renderToolbar={renderToolbar}
        />
        {expanded && (
          <div className="spatial-viewport-toolbar">
            <button
              className="igloo-bracket-btn"
              aria-pressed={expanded}
              onClick={handleToggleFullscreen}
              title={t.escToExit}
            >
              {desktop ? t.restore : t.exit}
            </button>
          </div>
        )}
      </>
    ) : (
      <div className="spatial-viewport-toolbar">
        <span className="spatial-navigation-hint">{t.dragOrbitZoom}</span>
        <button onClick={onReset}>{t.resetView}</button>
        <button aria-pressed={expanded} onClick={() => void toggleFullscreen()} title={expanded ? t.escToExit : t.expandView}>
          {desktop ? expanded ? t.restoreView : t.expandView : expanded ? t.exitFullScreen : t.fullScreen}
        </button>
      </div>
    )}
    {expanded && controls && <div className="spatial-fullscreen-controls" aria-label="Fullscreen controls">{controls}<span className="spatial-fullscreen-exit-hint">{t.escToExit}</span></div>}
  </section>
}
