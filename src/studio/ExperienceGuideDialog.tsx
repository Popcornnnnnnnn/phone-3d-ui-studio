import { useCallback, useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n'
import { NativeDialog } from '../webplay/NativeDialog'

const REPO_URL = 'https://github.com/Popcornnnnnnnn/phone-3d-ui-studio'
const COMPANION_GUIDE_URL = `${REPO_URL}#local-pro-mode-android--ios--native-mac-preview`
const LOCAL_QUICKSTART_CMD =
  'git clone https://github.com/Popcornnnnnnnn/phone-3d-ui-studio.git && cd phone-3d-ui-studio && npm ci && npm start'

export type StudioLaunchTarget = 'demo' | 'capture' | 'embed' | 'local'

export function ExperienceGuideDialog({
  open,
  onClose,
  onLaunchStudioSource,
  onOpenProLab,
}: {
  open: boolean
  onClose: () => void
  onLaunchStudioSource: (source: StudioLaunchTarget) => void
  onOpenProLab: () => void
}) {
  const { t } = useI18n()
  const [copiedCmd, setCopiedCmd] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const handleCopyCommand = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(LOCAL_QUICKSTART_CMD)
      setCopiedCmd(true)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedCmd(false), 1800)
    } catch {
      /* ignore clipboard error */
    }
  }, [])

  return (
    <NativeDialog
      open={open}
      title={t.guideModalTitle}
      className="experience-guide-dialog"
      onClose={onClose}
    >
      <p className="experience-guide-intro">{t.guideModalIntro}</p>

      <div className="experience-guide-grid">
        <article className="experience-guide-card">
          <span className="experience-guide-badge">{t.guideCard1Badge}</span>
          <h2>{t.guideCard1Title}</h2>
          <p>{t.guideCard1Body}</p>
          <div className="experience-guide-card-actions">
            <button
              type="button"
              className="is-accent"
              onClick={() => {
                onClose()
                onLaunchStudioSource('capture')
              }}
            >
              {t.guideCard1Action}
            </button>
          </div>
        </article>

        <article className="experience-guide-card">
          <span className="experience-guide-badge">{t.guideCard2Badge}</span>
          <h2>{t.guideCard2Title}</h2>
          <p>{t.guideCard2Body}</p>
          <div className="experience-guide-card-actions">
            <button
              type="button"
              className="is-accent"
              onClick={() => {
                onClose()
                onLaunchStudioSource('embed')
              }}
            >
              {t.guideCard2ActionWeb}
            </button>
            <button
              type="button"
              onClick={() => {
                onClose()
                onLaunchStudioSource('local')
              }}
            >
              {t.guideCard2ActionMp4}
            </button>
          </div>
        </article>

        <article className="experience-guide-card">
          <span className="experience-guide-badge">{t.guideCard3Badge}</span>
          <h2>{t.guideCard3Title}</h2>
          <p>{t.guideCard3Body}</p>
          <div className="experience-guide-card-actions">
            <a
              className="experience-guide-link-btn"
              href={COMPANION_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
            >
              {t.guideCard3Action}
            </a>
          </div>
        </article>

        <article className="experience-guide-card">
          <span className="experience-guide-badge">{t.guideCard4Badge}</span>
          <h2>{t.guideCard4Title}</h2>
          <p>{t.guideCard4Body}</p>
          <div className="experience-guide-cmd">
            <span>{t.guideCard4CmdLabel}</span>
            <code>npm ci &amp;&amp; npm start</code>
          </div>
          <div className="experience-guide-card-actions">
            <button
              type="button"
              className="is-accent"
              onClick={() => {
                onClose()
                onOpenProLab()
              }}
            >
              {t.guideCard4Action}
            </button>
            <button type="button" onClick={() => void handleCopyCommand()}>
              {copiedCmd ? t.guideCard4Copied : t.guideCard4Copy}
            </button>
          </div>
        </article>
      </div>

      <div className="webplay-dialog-actions">
        <button type="button" className="pair-dialog-done" autoFocus onClick={onClose}>
          {t.done}
        </button>
      </div>
    </NativeDialog>
  )
}
