import { useI18n } from '../i18n'
import type { StudioLaunchTarget } from '../studio/ExperienceGuideDialog'
import { HeroShowreelStage, type ShowreelChapterId } from './HeroShowreelStage'
import './landing.css'

const REPO_URL = 'https://github.com/Popcornnnnnnnn/phone-3d-ui-studio'

export function LandingView({
  isMobile = false,
  onEnterStudio,
  onPairPhone,
  onOpenExploreGuide,
  onOpenProLab,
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
}) {
  const { t } = useI18n()

  const handleTryChapter = (chapter: ShowreelChapterId) => {
    if (chapter === 'sync') {
      if (isMobile) {
        onPairPhone()
      } else {
        onEnterStudio({ source: 'demo', view: 'hero', showGrid: false, showAxes: false, openPair: true })
      }
    } else if (chapter === 'screen') {
      onEnterStudio({ source: 'demo', view: 'hero', showGrid: false, showAxes: false, openInspector: true })
    } else {
      onEnterStudio({ source: 'demo', view: 'hero', showGrid: true, showAxes: true, openInspector: false })
    }
  }

  return (
    <main className="landing-page" aria-label="Phone 3D UI Studio overview">
      <section className="landing-hero">
        <div className="landing-hero-inner">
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

            <dl className="landing-hero-stats" aria-label="Performance telemetry highlights">
              <div>
                <dt>{t.landingStat1Value}</dt>
                <dd>{t.landingStat1Label}</dd>
              </div>
              <div>
                <dt>{t.landingStat2Value}</dt>
                <dd>{t.landingStat2Label}</dd>
              </div>
              <div>
                <dt>{t.landingStat3Value}</dt>
                <dd>{t.landingStat3Label}</dd>
              </div>
            </dl>
          </div>

          <div className="landing-hero-stage">
            <HeroShowreelStage onTryInStudio={handleTryChapter} />
          </div>
        </div>
      </section>

      <section className="landing-section" aria-labelledby="landing-cap-heading">
        <div className="landing-section-inner">
          <header className="landing-section-head">
            <span className="landing-eyebrow">{t.landingCapSectionKicker}</span>
            <h2 id="landing-cap-heading">{t.landingCapSectionTitle}</h2>
          </header>

          <div className="landing-cap-grid">
            <article className="landing-arch-card">
              <span className="landing-card-index">{t.landingCap1Kicker}</span>
              <h3>{t.landingCap1Title}</h3>
              <p>{t.landingCap1Body}</p>
            </article>
            <article className="landing-arch-card">
              <span className="landing-card-index">{t.landingCap2Kicker}</span>
              <h3>{t.landingCap2Title}</h3>
              <p>{t.landingCap2Body}</p>
            </article>
            <article className="landing-arch-card">
              <span className="landing-card-index">{t.landingCap3Kicker}</span>
              <h3>{t.landingCap3Title}</h3>
              <p>{t.landingCap3Body}</p>
            </article>
          </div>
        </div>
      </section>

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
