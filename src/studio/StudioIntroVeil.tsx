import { useEffect, useState } from 'react'

/** Non-blocking web-only stage reveal inspired by terminal boot sequences. */
export function StudioIntroVeil() {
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
        <span className="studio-intro-line">PHONE 3D // INITIALIZING STAGE</span>
        <span className="studio-intro-sub">WEBRTC · RAPIER 3D · SPATIAL STAGE</span>
      </div>
    </div>
  )
}
