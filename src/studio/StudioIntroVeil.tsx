import { useEffect, useState } from 'react'
import { useI18n } from '../i18n'

/** Non-blocking web-only stage reveal inspired by terminal boot sequences. */
export function StudioIntroVeil() {
  const { t } = useI18n()
  const [phase, setPhase] = useState<'visible' | 'fading' | 'done'>(() => {
    if (typeof window === 'undefined') return 'done'
    const isDesktop = document.documentElement.dataset.desktop === 'true'
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    return isDesktop || reducedMotion ? 'done' : 'visible'
  })

  useEffect(() => {
    if (phase === 'done') return
    const fadeTimer = window.setTimeout(() => setPhase('fading'), 320)
    const doneTimer = window.setTimeout(() => setPhase('done'), 750)
    return () => {
      window.clearTimeout(fadeTimer)
      window.clearTimeout(doneTimer)
    }
  }, [phase])

  if (phase === 'done') return null

  return (
    <div
      className={'studio-intro-veil' + (phase === 'fading' ? ' is-fading' : '')}
      aria-hidden="true"
    >
      <div className="studio-intro-card">
        <span className="studio-intro-line">{t.introLine}</span>
        <span className="studio-intro-sub">{t.introSub}</span>
      </div>
    </div>
  )
}
