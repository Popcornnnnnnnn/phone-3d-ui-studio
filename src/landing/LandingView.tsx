import { useEffect, useMemo, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import type { StudioLaunchTarget } from '../studio/ExperienceGuideDialog'
import { HeroShowreelStage } from './HeroShowreelStage'
import {
  loadShowreelManifest,
  loadShowreelTrack,
  resolveShowreelAssetUrl,
  type ShowreelChapterId,
  type ShowreelManifest,
  type ShowreelTrackData,
} from './showreelManifest'
import './landing.css'

const REPO_URL = 'https://github.com/Popcornnnnnnnn/phone-3d-ui-studio'
const SHOWREEL_CHAPTERS: readonly ShowreelChapterId[] = ['sync', 'screen', 'pose']
const CHAPTER_DURATION_MS = 6400

function isLocalhostHost(): boolean {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '::1'
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (ev: MediaQueryListEvent) => setReduced(ev.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])

  return reduced
}

function ViewportGatedVideo({
  className,
  src,
  poster,
  reducedMotion,
}: {
  className: string
  src: string
  poster?: string
  reducedMotion: boolean
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (reducedMotion) {
      video.pause()
      return
    }
    let inViewport = false
    const syncPlayback = () => {
      if (inViewport && document.visibilityState === 'visible') {
        void video.play().catch(() => {})
      } else {
        video.pause()
      }
    }
    const observer =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              inViewport = Boolean(entries[0]?.isIntersecting)
              syncPlayback()
            },
            { threshold: 0.2 },
          )
        : null
    if (observer) {
      observer.observe(video)
    } else {
      inViewport = true
      syncPlayback()
    }
    document.addEventListener('visibilitychange', syncPlayback)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', syncPlayback)
      video.pause()
    }
  }, [reducedMotion, src])

  return (
    <video
      ref={videoRef}
      className={className}
      src={src}
      poster={poster}
      preload="metadata"
      muted
      loop
      playsInline
    />
  )
}

function ChapterSchematic({ id }: { id: ShowreelChapterId }) {
  if (id === 'sync') {
    return (
      <div className="landing-schematic is-sync" aria-hidden="true">
        <div className="landing-schematic-stage-row">
          <div className="landing-schematic-node">
            <span className="landing-schematic-phone" />
            <small>HANDHELD · 60 HZ</small>
          </div>
          <div className="landing-schematic-beam">
            <span className="landing-schematic-pulse" />
            <code>WebRTC P2P · &lt; 10 ms</code>
          </div>
          <div className="landing-schematic-node">
            <div className="landing-schematic-rig">
              <span className="landing-schematic-rig-dial" />
            </div>
            <small>3D RIG TWIN</small>
          </div>
        </div>
        <span className="landing-schematic-caption">QUATERNION LOCKSTEP · DIRECT ROLL &amp; YAW COUPLING</span>
      </div>
    )
  }
  if (id === 'screen') {
    return (
      <div className="landing-schematic is-screen" aria-hidden="true">
        <div className="landing-schematic-layers">
          <span>FIGMA · MP4 · 60 FPS H.264</span>
          <div className="landing-schematic-glass">
            <i />
            <i />
            <i />
          </div>
        </div>
        <span className="landing-schematic-caption">TRUE GLASS PROJECTION · NATIVE SWIPE INERTIA</span>
      </div>
    )
  }
  return (
    <div className="landing-schematic is-pose" aria-hidden="true">
      <div className="landing-pose-hud">
        <span>6DOF STAGE</span>
        <code>ΔZ ±1.35m</code>
      </div>
      <div className="landing-pose-stage">
        <div className="landing-pose-floor" />
        <div className="landing-pose-gate" />
        <div className="landing-pose-shadow" />
        <div className="landing-pose-unit">
          <span className="landing-pose-unit-screen" />
        </div>
      </div>
      <span className="landing-schematic-caption">ARKIT 6DOF · Z-AXIS DEPTH TRANSLATION</span>
    </div>
  )
}

export function LandingView({
  isMobile = false,
  onEnterStudio,
  onPairPhone,
  onOpenExploreGuide,
  onOpenProLab,
  onOpenRecorder,
}: {
  isMobile?: boolean
  onEnterStudio: (options?: {
    source?: StudioLaunchTarget
    view?: 'hero' | 'side' | 'calibration'
    showGrid?: boolean
    showAxes?: boolean
    openInspector?: boolean
    openPair?: boolean
  }) => void
  onPairPhone: () => void
  onOpenExploreGuide: () => void
  onOpenProLab: () => void
  onOpenRecorder: (chapter: ShowreelChapterId) => void
}) {
  const { t } = useI18n()
  const reducedMotion = usePrefersReducedMotion()
  const [chapter, setChapter] = useState<ShowreelChapterId>('sync')
  const [playing, setPlaying] = useState(() => !reducedMotion)
  const [isInteracting, setIsInteracting] = useState(false)

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (ev: MediaQueryListEvent) => {
      if (ev.matches) setPlaying(false)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  const [manifest, setManifest] = useState<ShowreelManifest>({ version: 1, chapters: {} })
  const [trackCache, setTrackCache] = useState<Partial<Record<ShowreelChapterId, ShowreelTrackData | null>>>({})
  const showRecorderEntry = useMemo(() => isLocalhostHost(), [])

  useEffect(() => {
    let active = true
    void loadShowreelManifest().then((loaded) => {
      if (!active) return
      setManifest(loaded)
      for (const id of SHOWREEL_CHAPTERS) {
        const asset = loaded.chapters[id]
        if (asset?.trackUrl) {
          void loadShowreelTrack(asset.trackUrl).then((track) => {
            if (!active || !track) return
            setTrackCache((prev) => ({ ...prev, [id]: track }))
          })
        }
      }
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!playing || isInteracting) return
    const timer = window.setTimeout(() => {
      setChapter((prev) => {
        const idx = SHOWREEL_CHAPTERS.indexOf(prev)
        return SHOWREEL_CHAPTERS[(idx + 1) % SHOWREEL_CHAPTERS.length]
      })
    }, CHAPTER_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [chapter, isInteracting, playing])

  const chapterMeta = useMemo(
    () => ({
      sync: {
        tab: t.landingChap1Tab,
        badge: t.landingChap1Badge,
        kicker: t.landingCap1Kicker,
        title: t.landingChap1Title,
        body: t.landingChap1Body,
        cta: t.landingShowcaseCtaSync,
      },
      screen: {
        tab: t.landingChap2Tab,
        badge: t.landingChap2Badge,
        kicker: t.landingCap2Kicker,
        title: t.landingChap2Title,
        body: t.landingChap2Body,
        cta: t.landingShowcaseCtaScreen,
      },
      pose: {
        tab: t.landingChap3Tab,
        badge: t.landingChap3Badge,
        kicker: t.landingCap3Kicker,
        title: t.landingChap3Title,
        body: t.landingChap3Body,
        cta: t.landingShowcaseCtaPose,
      },
    }),
    [t],
  )

  const handleTryChapter = (target: ShowreelChapterId) => {
    if (target === 'sync') {
      if (isMobile) {
        onPairPhone()
      } else {
        onEnterStudio({ source: 'demo', view: 'hero', showGrid: false, showAxes: false, openPair: true })
      }
    } else if (target === 'screen') {
      onEnterStudio({ source: 'demo', view: 'hero', showGrid: false, showAxes: false, openInspector: true })
    } else {
      onEnterStudio({ source: 'demo', view: 'hero', showGrid: true, showAxes: true, openInspector: false })
    }
  }

  const activeMeta = chapterMeta[chapter]
  const reelRunning = playing && !isInteracting

  return (
    <main className="landing-page" aria-label="Phone 3D UI Studio overview">
      {/* Band 1: Full-Bleed 100dvh Architectural Hero Stage */}
      <section className="landing-hero">
        <HeroShowreelStage
          chapter={chapter}
          playing={playing}
          manifest={manifest}
          trackCache={trackCache}
          onInteractingChange={setIsInteracting}
        />

        <div className="landing-hero-scrim" aria-hidden="true" />

        <div className="landing-hero-overlay">
          <div className="landing-hero-copy">
            <span className="landing-eyebrow">{t.landingHeroKicker}</span>
            <h1 className="landing-hero-title">{t.landingHeroTitle}</h1>
            <p className="landing-hero-subtitle">{t.landingHeroSubtitle}</p>

            <div className="landing-hero-actions">
              <button
                type="button"
                className="landing-cta-primary"
                onClick={() => onEnterStudio({ source: 'demo', view: 'hero' })}
              >
                {t.landingLaunchCta}
              </button>
              <button
                type="button"
                className="landing-cta-secondary"
                onClick={onPairPhone}
              >
                {isMobile ? t.landingPairMobileCta : t.landingPairCta}
              </button>
            </div>

            <p className="landing-hero-spec">{t.landingSpecLine}</p>
          </div>
        </div>

        {/* Bottom Architectural Hairline Chapter Scrubber */}
        <div className="landing-hero-scrubber">
          <div className="landing-hero-scrubber-inner">
            <div className="landing-scrubber-tabs" role="tablist" aria-label="Showreel chapters">
              {SHOWREEL_CHAPTERS.map((id) => {
                const selected = id === chapter
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={'landing-scrubber-tab' + (selected ? ' is-active' : '')}
                    onClick={() => setChapter(id)}
                  >
                    <i
                      className={
                        'landing-scrubber-line' +
                        (selected && reelRunning ? ' is-running' : selected ? ' is-paused' : '')
                      }
                      key={selected ? `${id}-${reelRunning}` : id}
                      aria-hidden="true"
                    />
                    <span>{chapterMeta[id].tab}</span>
                  </button>
                )
              })}
            </div>

            <div className="landing-scrubber-bar">
              <p className="landing-scrubber-summary">
                <strong>{activeMeta.title}</strong>
                <span>{activeMeta.body}</span>
              </p>
              <div className="landing-scrubber-controls">
                <button
                  type="button"
                  className="landing-scrubber-link"
                  onClick={() => handleTryChapter(chapter)}
                >
                  {t.landingScrubberTry}
                </button>
                <button
                  type="button"
                  className="landing-scrubber-play-btn"
                  aria-pressed={!playing}
                  onClick={() => setPlaying((v) => !v)}
                >
                  {playing ? t.landingReelPause : t.landingReelPlay}
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Band 2: Three Dedicated Editorial Chapters (Real-World + 3D Video Showcase) */}
      <section className="landing-section landing-showcase-section" aria-labelledby="landing-cap-heading">
        <div className="landing-section-inner">
          <header className="landing-section-head">
            <span className="landing-eyebrow">{t.landingCapSectionKicker}</span>
            <h2 id="landing-cap-heading">{t.landingCapSectionTitle}</h2>
          </header>

          <div className="landing-showcase-list">
            {SHOWREEL_CHAPTERS.map((id, index) => {
              const meta = chapterMeta[id]
              const asset = manifest.chapters[id]
              return (
                <article
                  key={id}
                  className={'landing-showcase-row' + (index % 2 === 1 ? ' is-reversed' : '')}
                >
                  <div className="landing-showcase-copy">
                    <span className="landing-card-index">{meta.kicker}</span>
                    <h3>{meta.title}</h3>
                    <p>{meta.body}</p>
                    <div className="landing-tier-actions">
                      <button
                        type="button"
                        className="landing-tier-btn is-primary"
                        onClick={() => handleTryChapter(id)}
                      >
                        {meta.cta}
                      </button>
                      {showRecorderEntry && (
                        <button
                          type="button"
                          className="landing-tier-btn"
                          onClick={() => onOpenRecorder(id)}
                        >
                          {t.landingRecordCta}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="landing-showcase-media">
                    {asset?.videoUrl ? (
                      <ViewportGatedVideo
                        className={'landing-showcase-video' + (asset.mirrorVideo ? ' is-mirrored' : '')}
                        src={resolveShowreelAssetUrl(asset.videoUrl)}
                        poster={asset.posterUrl ? resolveShowreelAssetUrl(asset.posterUrl) : undefined}
                        reducedMotion={reducedMotion}
                      />
                    ) : asset?.screenVideoUrl ? (
                      <div className={`landing-showcase-phone-stage is-${id}`}>
                        <div className="landing-showcase-phone-bezel">
                          <span className="landing-showcase-phone-island" aria-hidden="true" />
                          <ViewportGatedVideo
                            className={'landing-showcase-phone-video' + (asset.mirrorVideo ? ' is-mirrored' : '')}
                            src={resolveShowreelAssetUrl(asset.screenVideoUrl)}
                            poster={asset.posterUrl ? resolveShowreelAssetUrl(asset.posterUrl) : undefined}
                            reducedMotion={reducedMotion}
                          />
                        </div>
                      </div>
                    ) : (
                      <ChapterSchematic id={id} />
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      </section>

      {/* Band 3: 4-Tier Progressive Experience Path */}
      <section className="landing-section landing-section-tiers" aria-labelledby="landing-guide-heading">
        <div className="landing-section-inner">
          <header className="landing-section-head">
            <span className="landing-eyebrow">{t.landingGuideKicker}</span>
            <h2 id="landing-guide-heading">{t.landingGuideTitle}</h2>
            <p className="landing-section-sub">{t.landingGuideSubtitle}</p>
          </header>

          <div className="landing-tier-grid">
            <article className="landing-tier-card is-featured">
              <span className="landing-tier-tag">{t.landingTier1Tag}</span>
              <h3>{t.landingTier1Title}</h3>
              <p>{t.landingTier1Body}</p>
              <div className="landing-tier-actions">
                <button type="button" className="landing-tier-btn is-primary" onClick={onPairPhone}>
                  {isMobile ? t.landingPairMobileCta : t.landingTier1Cta}
                </button>
              </div>
            </article>

            <article className="landing-tier-card">
              <span className="landing-tier-tag">{t.landingTier2Tag}</span>
              <h3>{t.landingTier2Title}</h3>
              <p>{t.landingTier2Body}</p>
              <div className="landing-tier-actions">
                <button
                  type="button"
                  className="landing-tier-btn is-primary"
                  onClick={() => onEnterStudio({ source: 'capture', openInspector: true })}
                >
                  {t.landingTier2CtaPrimary}
                </button>
                <button
                  type="button"
                  className="landing-tier-btn"
                  onClick={() => onEnterStudio({ source: 'local', openInspector: true })}
                >
                  {t.landingTier2CtaSecondary}
                </button>
              </div>
            </article>

            <article className="landing-tier-card">
              <span className="landing-tier-tag">{t.landingTier3Tag}</span>
              <h3>{t.landingTier3Title}</h3>
              <p>{t.landingTier3Body}</p>
              <div className="landing-tier-actions">
                <button type="button" className="landing-tier-btn" onClick={onOpenExploreGuide}>
                  {t.landingTier3Cta}
                </button>
              </div>
            </article>

            <article className="landing-tier-card">
              <span className="landing-tier-tag">{t.landingTier4Tag}</span>
              <h3>{t.landingTier4Title}</h3>
              <p>{t.landingTier4Body}</p>
              <div className="landing-tier-actions">
                <button type="button" className="landing-tier-btn" onClick={onOpenProLab}>
                  {t.landingTier4Cta}
                </button>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Band 4: Architectural Footer */}
      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <div className="landing-footer-brand">
            <strong>PHONE 3D UI STUDIO</strong>
            <span>{t.landingFooterNote}</span>
          </div>
          <div className="landing-footer-links">
            <button type="button" onClick={() => onEnterStudio({ source: 'demo', view: 'hero' })}>
              {t.navStudio}
            </button>
            <button type="button" onClick={onOpenProLab}>
              {t.navPro}
            </button>
            <button type="button" onClick={onOpenExploreGuide}>
              {t.exploreMore}
            </button>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              {t.landingFooterGithub} ↗
            </a>
          </div>
        </div>
      </footer>
    </main>
  )
}
