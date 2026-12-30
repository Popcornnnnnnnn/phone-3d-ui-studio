import { useEffect, useRef, type ReactNode } from 'react'
import { useI18n } from '../i18n'
import './workspace.css'

export function WorkspaceInspector({
  title,
  description,
  children,
  drawer = false,
  open = true,
  onClose,
  kicker,
}: {
  title: string
  description: string
  children: ReactNode
  drawer?: boolean
  open?: boolean
  onClose?: () => void
  kicker?: string
}) {
  const { t } = useI18n()
  const indicator = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  if (drawer && !open) return null

  function showIndicator(element: HTMLDivElement) {
    if (!indicator.current) return
    const { clientHeight, scrollHeight, scrollTop } = element
    const height = Math.max(28, clientHeight * clientHeight / scrollHeight)
    indicator.current.style.height = `${height}px`
    indicator.current.style.transform = `translateY(${scrollTop / Math.max(1, scrollHeight - clientHeight) * (clientHeight - height)}px)`
    indicator.current.style.opacity = scrollHeight > clientHeight ? '1' : '0'
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { if (indicator.current) indicator.current.style.opacity = '0' }, 800)
  }

  return <aside className={'workspace-inspector' + (drawer ? ' is-drawer' : '')} aria-label={`${title} controls`}>
    <div className="workspace-inspector-scroll" onScroll={(event) => showIndicator(event.currentTarget)}>
      <header className="workspace-inspector-heading">
        {kicker && <p className="workspace-inspector-kicker">{kicker}</p>}
        <div className="workspace-inspector-head-row">
          <h1>{title}</h1>
          {onClose && (
            <button
              type="button"
              className="igloo-bracket-btn inspector-close-btn"
              aria-label={t.closeControls}
              onClick={onClose}
            >
              {t.close}
            </button>
          )}
        </div>
        <p>{description}</p>
      </header>
      {children}
    </div>
    <div className="workspace-scroll-indicator" ref={indicator} aria-hidden="true" />
  </aside>
}

export function WorkspaceConnection({ description, status, nextStep }: { description: string; status?: string; nextStep?: string }) {
  const { locale } = useI18n()
  const desktop = document.documentElement.dataset.desktop === 'true'
  return <section className="workspace-connection">
    <div className="workspace-connection-title"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="7" y="2" width="10" height="20" rx="3" /><path d="M10 5h4M10 19h4M3 8c-1.5 2-1.5 6 0 8M21 8c1.5 2 1.5 6 0 8" strokeLinecap="round" /></svg><h2>{locale === 'zh' ? '连接真机伴侣端' : 'Connect your phone'}</h2></div>
    <p>{description}</p>
    {status && <p role="status"><strong>{status}</strong>{nextStep && <> · {nextStep}</>}</p>}
    {desktop && <button className="workspace-primary" onClick={() => window.webkit?.messageHandlers?.studio?.postMessage('connect-phone')}>{locale === 'zh' ? '连接 iPhone' : 'Connect iPhone'}</button>}
    <span className="workspace-connection-footnote">{locale === 'zh' ? '同局域网 Wi-Fi 或 USB 数据线' : 'Same Wi-Fi · or USB cable'}</span>
  </section>
}

export function WorkspaceStatus({ children, live = false }: { children: ReactNode; live?: boolean }) {
  return <div className={'workspace-stage-status' + (live ? ' is-live' : '')} role="status"><i aria-hidden="true" /><span>{children}</span></div>
}
