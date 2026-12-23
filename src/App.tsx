import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAppearance, type Appearance } from './appearance'
import { formatDemoScreenLabel, formatPresetName, useI18n } from './i18n'
import { WorkspaceConnection, WorkspaceInspector, WorkspaceStatus } from './workspace/WorkspaceUI'
import { StudioSelect } from './workspace/StudioSelect'
import { SpatialViewport } from './spatial/SpatialViewport'
import { SpatialWorkspace } from './spatial/SpatialWorkspace'
import { MarbleWorkspace } from './marble/MarbleWorkspace'
import { MobilePlayView } from './webplay/MobilePlayView'
import { DeviceAppearancePicker } from './webplay/DeviceAppearancePicker'
import { PairPhoneControl } from './webplay/PairPhoneControl'
import { useSharedRoom, type SharedRoomController } from './webplay/useSharedRoom'
import { normalizeRoomCode } from '../shared/webPlayProtocol.mjs'
import { MARBLE_GEOMETRY } from '../shared/marbleMath.mjs'
import { SPATIAL_START } from '../shared/spatialMath.mjs'
import { DEMO_SCREENS } from './studio/demoScreens'
import { useDemoScreen } from './studio/useDemoScreen'
import { useDisplayCaptureSource } from './studio/useDisplayCaptureSource'
import { LocalBridgePairControl } from './studio/LocalBridgePairControl'
import { normalizeWebEmbedUrl } from './studio/webEmbedUrl'
import { useRoomVideoMedia } from './webplay/useRoomVideoMedia'
import { usePhoneAppearance } from './model/usePhoneAppearance'
import type { ReviewView, ScreenOrientation } from './model/iphone17'
import { StudioScene } from './scene/StudioScene'
import { createBrowserLiveRenderScheduler } from './scene/liveRenderScheduler'
import { findStudioPreset, studioPresets } from './studio/presets'
import type { PoseSample } from './studio/contracts'
import type { CaptureState, QuaternionTuple } from './studio/liveProtocol'
import type { DetailedMetricSummary } from './studio/liveMeasurement'
import {
  buildPoseAccuracySnapshot,
  type PoseAccuracySnapshot,
} from './studio/poseDiagnostics'
import { POSE_SMOOTHING_RATE } from './studio/posePresentation'
import { studioRenderConfigurationFromSearch } from './studio/renderConfiguration'
import { useLivePhoneSource } from './studio/useLivePhoneSource'
import { useLocalVideoSource } from './studio/useLocalVideoSource'
import { StudioIntroVeil } from './studio/StudioIntroVeil'
import { ExperienceGuideDialog, type StudioLaunchTarget } from './studio/ExperienceGuideDialog'
import { LandingView } from './landing/LandingView'
import { isPhoneViewport } from './webplay/deviceDetect'
import type { ShowreelChapterId } from './landing/showreelManifest'

const ShowreelRecorderView = lazy(() => import('./landing/ShowreelRecorderView'))

type ScreenSourceMode = 'demo' | 'local' | 'capture' | 'embed' | 'live'
type WebWorkspaceTab = 'landing' | 'showcase' | 'local'

function formatLatency(value: number | null) {
  return value === null ? '—' : `${Math.round(value)} ms`
}

function formatDuration(value: number) {
  const seconds = Math.floor(value / 1_000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function formatRate(value: number | null, suffix: string) {
  return value === null ? '—' : `${value.toFixed(1)} ${suffix}`
}

function formatPercent(value: number | null) {
  return value === null ? '—' : `${value.toFixed(2)}%`
}

function formatPoseSyncMode(value: 'live' | 'frame-clock' | 'estimated') {
  if (value === 'frame-clock') return 'Frame clock'
  if (value === 'estimated') return 'Receiver estimate'
  return 'Latest pose'
}

function formatDegrees(value: number) {
  return `${value.toFixed(1)}°`
}

function formatCaptureState(value: CaptureState | null) {
  if (value === 'choosing') return 'Select Full Display'
  if (value === 'starting') return 'Starting'
  if (value === 'streaming') return 'Streaming'
  if (value === 'failed') return 'Needs attention'
  if (value === 'idle') return 'Idle'
  return 'Waiting'
}

function formatMetricTail(
  metric: DetailedMetricSummary,
  formatter: (value: number | null) => string = formatLatency,
) {
  return `${formatter(metric.p95Ms)} / ${formatter(metric.p99Ms)} / ${formatter(metric.maxMs)}`
}

function formatAxis(value: readonly [number, number, number]) {
  return value.map((component) => component.toFixed(2)).join(', ')
}

function formatPoseVerdict(value: PoseAccuracySnapshot['verdict']) {
  const labels: Record<PoseAccuracySnapshot['verdict'], string> = {
    Ready: 'Ready at 0°',
    'Rotate to 90°': 'Rotate to 90°',
    'Hold steady': 'Hold steady',
    'Transform mismatch': 'Transform mismatch',
    'Axis mismatch': 'Axis mismatch',
    Pass: '90° check passed',
  }
  return labels[value]
}

function StudioWordmark() {
  return (
    <svg
      className="studio-wordmark-svg"
      width="132"
      height="20"
      viewBox="0 0 132 20"
      fill="none"
      role="img"
      aria-label="PHONE 3D"
    >
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M2 2H11.5C15.1 2 17.5 4.1 17.5 7.4C17.5 10.7 15.1 12.8 11.5 12.8H6.4V18H2V2ZM6.4 9.3H11C12.3 9.3 13.1 8.6 13.1 7.4C13.1 6.2 12.3 5.5 11 5.5H6.4V9.3ZM20.5 2H24.9V8.1H31.1V2H35.5V18H31.1V11.8H24.9V18H20.5V2ZM38.5 7.5C38.5 3.9 41.3 1.7 45.8 1.7C50.3 1.7 53.1 3.9 53.1 7.5V12.5C53.1 16.1 50.3 18.3 45.8 18.3C41.3 18.3 38.5 16.1 38.5 12.5V7.5ZM42.9 12.4C42.9 13.9 44 14.7 45.8 14.7C47.6 14.7 48.7 13.9 48.7 12.4V7.6C48.7 6.1 47.6 5.3 45.8 5.3C44 5.3 42.9 6.1 42.9 7.6V12.4ZM56.2 2H60.8L66.8 11.1V2H71.1V18H66.6L60.5 8.8V18H56.2V2ZM74.5 2H87.2V5.6H78.9V8.2H86.1V11.6H78.9V14.4H87.4V18H74.5V2ZM95.6 2H106.5C109.7 2 111.7 3.7 111.7 6.3C111.7 8 110.7 9.2 109.1 9.8C111 10.3 112.1 11.7 112.1 13.6C112.1 16.4 109.9 18.3 106.5 18.3H95.6V14.5H105.7C107 14.5 107.7 13.9 107.7 13C107.7 12.1 107 11.5 105.7 11.5H99.2V8.2H105.4C106.6 8.2 107.3 7.6 107.3 6.8C107.3 5.9 106.6 5.4 105.4 5.4H95.6V2ZM115.2 2H122.4C127.6 2 130.6 4.7 130.6 10C130.6 15.3 127.6 18 122.4 18H115.2V2ZM119.6 5.7V14.3H122.3C124.8 14.3 126.1 12.9 126.1 10C126.1 7.1 124.8 5.7 122.3 5.7H119.6Z"
        fill="currentColor"
      />
    </svg>
  )
}

function detectMobileBrowser(): boolean {
  if (typeof window === 'undefined') return false
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false
  return isPhoneViewport(coarse, window.innerWidth, window.innerHeight)
}

export function App() {
  const desktop = document.documentElement.dataset.desktop === 'true'
  const initialParams = useMemo(() => new URLSearchParams(location.search), [])
  const initialPairCode = useMemo(() => normalizeRoomCode(initialParams.get('pair') ?? ''), [initialParams])
  const hasExplicitLocalParam = useMemo(
    () => initialParams.has('bridge') || initialParams.get('mode') === 'local',
    [initialParams],
  )
  const [mobileScreen] = useState(detectMobileBrowser)
  const [mobileControllerOpen, setMobileControllerOpen] = useState(() => initialPairCode !== null)

  const [mode, setMode] = useState(() => {
    const paramMode = initialParams.get('mode')
    const tabParam = initialParams.get('tab')
    if (paramMode === 'spatial' || tabParam === 'arkit') return 'spatial'
    return desktop ? 'spatial' : 'mirroring'
  })
  const [experience, setExperience] = useState<'tracking' | 'marble'>(() =>
    initialParams.get('experience') === 'tracking' || initialParams.get('tab') === 'arkit'
      ? 'tracking'
      : 'marble',
  )
  const [webTab, setWebTab] = useState<WebWorkspaceTab>(() => {
    const tabParam = initialParams.get('tab')
    if (hasExplicitLocalParam || tabParam === 'pro' || tabParam === 'local' || tabParam === 'arkit') return 'local'
    if (tabParam === 'studio' || tabParam === 'showcase') return 'showcase'
    return 'landing'
  })

  const [recorderOpen, setRecorderOpen] = useState(
    () => !desktop && initialParams.get('recorder') === 'showreel',
  )
  const [recorderChapter, setRecorderChapter] = useState<ShowreelChapterId>(() => {
    const ch = initialParams.get('chapter')
    return ch === 'screen' || ch === 'pose' ? ch : 'sync'
  })
  const [landingScrolled, setLandingScrolled] = useState(false)

  const showMobileController = !desktop && !recorderOpen && mobileControllerOpen
  const [roomActivated, setRoomActivated] = useState(() => webTab === 'showcase')
  const sharedRoom = useSharedRoom(!desktop && !recorderOpen && !showMobileController && roomActivated)

  const activeWorkspace = mode === 'mirroring' ? 'mirroring' : experience
  const [visited, setVisited] = useState(() => new Set([activeWorkspace]))
  const [studioSourceMode, setStudioSourceMode] = useState<ScreenSourceMode>('demo')
  const [studioView, setStudioView] = useState<ReviewView>('hero')
  const [studioShowGrid, setStudioShowGrid] = useState(false)
  const [studioShowAxes, setStudioShowAxes] = useState(false)
  const [studioInspectorOpen, setStudioInspectorOpen] = useState(false)
  const [pairDialogOpen, setPairDialogOpen] = useState(false)
  const [exploreGuideOpen, setExploreGuideOpen] = useState(false)
  const [pairCalloutDismissed, setPairCalloutDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem('phone3d.pairCalloutDismissed.v1') === '1'
    } catch {
      return false
    }
  })
  const { appearance } = useAppearance()
  const { locale, toggleLocale, t } = useI18n()

  const selectWebTab = useCallback((nextTab: WebWorkspaceTab) => {
    setWebTab(nextTab)
    if (nextTab === 'showcase') {
      setRoomActivated(true)
    }
    const url = new URL(location.href)
    if (nextTab === 'landing') {
      url.searchParams.delete('tab')
    } else if (nextTab === 'showcase') {
      url.searchParams.set('tab', 'studio')
    } else {
      url.searchParams.set('tab', 'pro')
    }
    history.replaceState(null, '', url)
    if (nextTab === 'landing') {
      window.scrollTo({ top: 0, behavior: 'auto' })
    }
  }, [])

  const enterStudio = useCallback(
    (options?: {
      source?: StudioLaunchTarget
      view?: 'hero' | 'side' | 'calibration'
      showGrid?: boolean
      showAxes?: boolean
      openInspector?: boolean
      openPair?: boolean
    }) => {
      if (options?.source) setStudioSourceMode(options.source)
      if (options?.view) {
        setStudioView(options.view)
        if (options.showGrid === undefined) {
          setStudioShowGrid(options.view === 'side')
        }
      }
      if (options?.showGrid !== undefined) {
        setStudioShowGrid(options.showGrid)
      }
      if (options?.showAxes !== undefined) {
        setStudioShowAxes(options.showAxes)
      }
      if (options?.openPair) {
        setRoomActivated(true)
        setStudioInspectorOpen(false)
        setPairDialogOpen(true)
      } else if (options?.openInspector !== undefined) {
        setStudioInspectorOpen(options.openInspector)
      }
      selectWebTab('showcase')
    },
    [selectWebTab],
  )

  useEffect(() => {
    if (!studioInspectorOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.fullscreenElement) {
        setStudioInspectorOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [studioInspectorOpen])
  const navigate = useCallback((nextMode: string, nextExperience = experience) => {
    setMode(nextMode)
    setExperience(nextExperience)
    const nextWorkspace = nextMode === 'mirroring' ? 'mirroring' : nextExperience
    setVisited((current) => current.has(nextWorkspace) ? current : new Set([...current, nextWorkspace]))
    const url = new URL(location.href)
    url.searchParams.set('mode', nextMode)
    url.searchParams.set('experience', nextExperience)
    history.replaceState(null, '', url)
  }, [experience])
  useEffect(() => {
    window.phoneStudioSetWorkspace = (workspace) => {
      if (workspace === 'mirroring') navigate('mirroring')
      else if (workspace === 'marble' || workspace === 'tracking') navigate('spatial', workspace)
    }
    return () => { delete window.phoneStudioSetWorkspace }
  }, [navigate])

  const dismissPairCallout = useCallback(() => {
    setPairCalloutDismissed(true)
    try {
      window.sessionStorage.setItem('phone3d.pairCalloutDismissed.v1', '1')
    } catch {
      /* ignore */
    }
  }, [])

  const openRecorder = useCallback((chapter: ShowreelChapterId = 'sync') => {
    setRecorderChapter(chapter)
    setRecorderOpen(true)
    const url = new URL(location.href)
    url.searchParams.set('recorder', 'showreel')
    url.searchParams.set('chapter', chapter)
    history.replaceState(null, '', url)
  }, [])

  const closeRecorder = useCallback(() => {
    setRecorderOpen(false)
    const url = new URL(location.href)
    url.searchParams.delete('recorder')
    url.searchParams.delete('chapter')
    history.replaceState(null, '', url)
  }, [])

  useEffect(() => {
    if (desktop || recorderOpen || showMobileController || webTab !== 'landing') return
    const onScroll = () => setLandingScrolled(window.scrollY > 48)
    const raf = window.requestAnimationFrame(onScroll)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.cancelAnimationFrame(raf)
      window.removeEventListener('scroll', onScroll)
    }
  }, [desktop, recorderOpen, showMobileController, webTab])

  if (!desktop && recorderOpen) {
    return (
      <Suspense fallback={<div style={{ minHeight: '100dvh', background: 'var(--app-background)' }} />}>
        <ShowreelRecorderView initialChapter={recorderChapter} onExitRecorder={closeRecorder} />
      </Suspense>
    )
  }

  if (showMobileController) {
    return (
      <MobilePlayView
        initialRoomCode={initialPairCode}
        onSwitchToDesktop={() => {
          setMobileControllerOpen(false)
          const url = new URL(location.href)
          url.searchParams.delete('pair')
          history.replaceState(null, '', url)
        }}
      />
    )
  }

  if (desktop) {
    return (
      <div className="studio-app">
        <div className="studio-panels">
          {(['marble', 'tracking', 'mirroring'] as const).map((workspace) => visited.has(workspace) &&
            <div key={workspace} className={'studio-panel' + (workspace === activeWorkspace ? ' is-active' : '')}
              aria-hidden={workspace !== activeWorkspace} inert={workspace !== activeWorkspace}>
              {workspace === 'marble' ? <MarbleWorkspace active={workspace === activeWorkspace} />
                : workspace === 'tracking' ? <SpatialWorkspace active={workspace === activeWorkspace} />
                  : <MirroringApp active={workspace === activeWorkspace} />}
            </div>)}
        </div>
      </div>
    )
  }

  const isLanding = webTab === 'landing'
  const rightDrawerOpen = webTab === 'showcase' && studioInspectorOpen
  const showPairCallout =
    !rightDrawerOpen &&
    webTab === 'showcase' &&
    !sharedRoom.paired &&
    !pairCalloutDismissed

  return (
    <div className={'studio-app' + (isLanding ? ' is-landing' : '')}>
      <StudioIntroVeil />
      <nav
        className={
          'studio-mode-nav' +
          (isLanding ? ' is-landing-nav' + (landingScrolled ? ' is-scrolled' : '') : '')
        }
        aria-label="Studio mode"
      >
        <div className="studio-hud-left">
          <button
            type="button"
            className="studio-brand studio-brand-btn"
            aria-label="Phone 3D Overview"
            onClick={() => selectWebTab('landing')}
          >
            <StudioWordmark />
          </button>
          {!isLanding && <span className="studio-hud-kicker">{t.hudKicker}</span>}
          <div className="studio-nav-pills">
            <button aria-pressed={webTab === 'landing'} onClick={() => selectWebTab('landing')}>
              {t.navOverview}
            </button>
            <button aria-pressed={webTab === 'showcase'} onClick={() => selectWebTab('showcase')}>
              {t.navStudio}
            </button>
            <button aria-pressed={webTab === 'local'} onClick={() => selectWebTab('local')}>
              {t.navPro}
            </button>
          </div>
        </div>
        <div className="studio-hud-right">
          <div className="studio-hud-actions">
            {isLanding && (
              <button
                type="button"
                className="igloo-bracket-btn pair-cta-btn"
                onClick={() => enterStudio({ source: 'demo', view: 'hero' })}
              >
                {t.landingLaunchCta}
              </button>
            )}
            {webTab === 'showcase' && (
              <div className="pair-callout-anchor">
                <PairPhoneControl
                  sharedRoom={sharedRoom}
                  open={pairDialogOpen}
                  onOpenChange={setPairDialogOpen}
                  onOpenExploreMore={() => setExploreGuideOpen(true)}
                />
                {showPairCallout && (
                  <aside className="pair-guide-callout" aria-label={t.pairCalloutTitle}>
                    <div className="pair-guide-callout-arrow" aria-hidden="true" />
                    <div className="pair-guide-callout-head">
                      <span>{t.pairCalloutTitle}</span>
                      <button
                        type="button"
                        className="pair-guide-callout-close"
                        aria-label={t.pairCalloutDismiss}
                        onClick={dismissPairCallout}
                      >
                        ×
                      </button>
                    </div>
                    <p className="pair-guide-callout-copy">{t.pairCalloutShowcase}</p>
                    <button
                      type="button"
                      className="pair-guide-callout-cta"
                      onClick={() => setPairDialogOpen(true)}
                    >
                      {t.pairCalloutAction}
                    </button>
                  </aside>
                )}
              </div>
            )}
            {!isLanding && (
              <button
                type="button"
                className="igloo-bracket-btn"
                aria-expanded={exploreGuideOpen}
                onClick={() => setExploreGuideOpen(true)}
              >
                {t.exploreMore}
              </button>
            )}
            {webTab === 'showcase' && (
              <button
                type="button"
                className="igloo-bracket-btn"
                aria-expanded={studioInspectorOpen}
                onClick={() => setStudioInspectorOpen((v) => !v)}
              >
                {t.controls}
              </button>
            )}
            <StudioSelect
              variant="hud"
              align="right"
              prefix={t.themePrefix}
              ariaLabel={t.themePrefix}
              value={appearance}
              options={[
                { value: 'light', label: t.themeMist },
                { value: 'dark', label: t.themeCryo },
                { value: 'system', label: t.themeAuto },
              ]}
              onChange={(nextValue) => {
                const value = nextValue as Appearance
                window.phoneStudioSetAppearance(value)
                const url = new URL(location.href)
                url.searchParams.set('appearance', value)
                history.replaceState(null, '', url)
              }}
            />
            <button
              type="button"
              className="igloo-bracket-btn lang-toggle-btn"
              aria-label="Switch language"
              onClick={toggleLocale}
            >
              <span className={locale === 'zh' ? 'is-active' : ''}>中</span>
              <span className="lang-sep" aria-hidden="true">/</span>
              <span className={locale === 'en' ? 'is-active' : ''}>EN</span>
            </button>
          </div>
          {webTab === 'showcase' && (
            <div
              className={
                'studio-manifesto' +
                (showPairCallout || rightDrawerOpen ? ' is-hidden' : '')
              }
              aria-hidden={showPairCallout || rightDrawerOpen}
            >
              <p className="studio-manifesto-title">{t.manifestoTitle}</p>
              <p className="studio-manifesto-copy">{t.manifestoShowcase}</p>
            </div>
          )}
        </div>
      </nav>
      {webTab === 'landing' ? (
        <LandingView
          isMobile={mobileScreen}
          onEnterStudio={enterStudio}
          onPairPhone={() => {
            if (mobileScreen) {
              setMobileControllerOpen(true)
            } else {
              enterStudio({ openPair: true })
            }
          }}
          onOpenExploreGuide={() => setExploreGuideOpen(true)}
          onOpenProLab={() => selectWebTab('local')}
          onOpenRecorder={openRecorder}
        />
      ) : webTab === 'showcase' ? (
        <MirroringApp
          active
          defaultSourceMode="demo"
          sourceMode={studioSourceMode}
          onSourceModeChange={setStudioSourceMode}
          view={studioView}
          onViewChange={setStudioView}
          showGrid={studioShowGrid}
          onShowGridChange={setStudioShowGrid}
          showAxes={studioShowAxes}
          onShowAxesChange={setStudioShowAxes}
          sharedRoom={sharedRoom}
          overlayMode
          inspectorOpen={studioInspectorOpen}
          onInspectorOpenChange={setStudioInspectorOpen}
          hideViewportPairControl
        />
      ) : (
        <div className="local-arkit-shell">
          <div className="spatial-experience-nav" role="group" aria-label="Local Mac bridge workspace">
            <button aria-pressed={mode === 'mirroring'} onClick={() => navigate('mirroring')}>
              {t.localMirroring}
            </button>
            <button aria-pressed={mode === 'spatial'} onClick={() => navigate('spatial', 'tracking')}>
              {t.localSpatial}
            </button>
          </div>
          {mode === 'spatial' ? <SpatialWorkspace active /> : <MirroringApp />}
        </div>
      )}
      <ExperienceGuideDialog
        open={exploreGuideOpen}
        onClose={() => setExploreGuideOpen(false)}
        onLaunchStudioSource={(source) =>
          enterStudio({ source, openInspector: true })
        }
        onOpenProLab={() => selectWebTab('local')}
      />
    </div>
  )
}

function MirroringApp({
  active = true,
  defaultSourceMode = 'live',
  sourceMode: controlledSourceMode,
  onSourceModeChange,
  view: controlledView,
  onViewChange,
  showGrid: controlledShowGrid,
  onShowGridChange,
  showAxes: controlledShowAxes,
  onShowAxesChange,
  sharedRoom,
  overlayMode = false,
  inspectorOpen = true,
  onInspectorOpenChange,
  hideViewportPairControl = false,
}: {
  active?: boolean
  defaultSourceMode?: ScreenSourceMode
  sourceMode?: ScreenSourceMode
  onSourceModeChange?: (mode: ScreenSourceMode) => void
  view?: ReviewView
  onViewChange?: (view: ReviewView) => void
  showGrid?: boolean
  onShowGridChange?: (show: boolean) => void
  showAxes?: boolean
  onShowAxesChange?: (show: boolean) => void
  sharedRoom?: SharedRoomController
  overlayMode?: boolean
  inspectorOpen?: boolean
  onInspectorOpenChange?: (open: boolean) => void
  hideViewportPairControl?: boolean
}) {
  const { locale, t } = useI18n()
  const [presetId, setPresetId] = useState('studio')
  const [animate, setAnimate] = useState(true)
  const [ambientMotion, setAmbientMotion] = useState(true)
  const [internalShowGrid, setInternalShowGrid] = useState(false)
  const showGrid = controlledShowGrid ?? internalShowGrid
  const setShowGrid = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      const next = typeof updater === 'function' ? updater(showGrid) : updater
      onShowGridChange?.(next)
      if (controlledShowGrid === undefined) setInternalShowGrid(next)
    },
    [controlledShowGrid, onShowGridChange, showGrid],
  )
  const [internalShowAxes, setInternalShowAxes] = useState(false)
  const showAxes = controlledShowAxes ?? internalShowAxes
  const setShowAxes = useCallback(
    (updater: boolean | ((prev: boolean) => boolean)) => {
      const next = typeof updater === 'function' ? updater(showAxes) : updater
      onShowAxesChange?.(next)
      if (controlledShowAxes === undefined) setInternalShowAxes(next)
    },
    [controlledShowAxes, onShowAxesChange, showAxes],
  )
  const [internalView, setInternalView] = useState<ReviewView>('hero')
  const view = controlledView ?? internalView
  const setView = useCallback(
    (next: ReviewView) => {
      onViewChange?.(next)
      if (controlledView === undefined) setInternalView(next)
    },
    [controlledView, onViewChange],
  )
  const [cameraResetRevision, setCameraResetRevision] = useState(0)
  const [orientation, setOrientation] = useState<ScreenOrientation>('portrait')
  const [internalSourceMode, setInternalSourceMode] = useState<ScreenSourceMode>(defaultSourceMode)
  const sourceMode = controlledSourceMode ?? internalSourceMode
  const setSourceMode = useCallback(
    (next: ScreenSourceMode) => {
      onSourceModeChange?.(next)
      if (controlledSourceMode === undefined) setInternalSourceMode(next)
    },
    [controlledSourceMode, onSourceModeChange],
  )
  const [embedDraft, setEmbedDraft] = useState('')
  const [embedUrl, setEmbedUrl] = useState<string | null>(null)
  const [embedError, setEmbedError] = useState<string | null>(null)
  const [renderedPose, setRenderedPose] = useState<QuaternionTuple | null>(null)
  const [renderConfiguration] = useState(() =>
    studioRenderConfigurationFromSearch(
      window.location.search,
      window.devicePixelRatio,
    ),
  )
  const [liveRenderScheduler] = useState(() =>
    createBrowserLiveRenderScheduler(
      renderConfiguration.renderScheduleMode,
      renderConfiguration.renderScheduleCapHz ?? undefined,
    ),
  )
  const preset = useMemo(() => findStudioPreset(presetId), [presetId])
  const showBrowserBridgePairing = document.documentElement.dataset.desktop !== 'true'
  const appearance = usePhoneAppearance()
  const { applyRemoteDevice, applyBridgeDeviceProfile } = appearance
  const demoScreen = useDemoScreen(active && sourceMode === 'demo', sharedRoom)
  const localVideo = useLocalVideoSource(active && sourceMode === 'local')
  const displayCapture = useDisplayCaptureSource(active && sourceMode === 'capture')
  const captureVideo = useRoomVideoMedia(
    displayCapture.stream,
    liveRenderScheduler,
    'Shared Tab / Window',
  )
  const roomVideo = useRoomVideoMedia(
    sourceMode !== 'live' ? (sharedRoom?.remoteVideoStream ?? null) : null,
    liveRenderScheduler,
    'Paired Live Screen',
  )
  const livePhone = useLivePhoneSource(renderConfiguration, liveRenderScheduler, active && sourceMode === 'live')

  const peerDevice = sharedRoom?.peerDevice ?? null
  useEffect(() => {
    applyRemoteDevice(sourceMode === 'live' ? null : peerDevice)
  }, [applyRemoteDevice, peerDevice, sourceMode])

  useEffect(() => {
    applyBridgeDeviceProfile(sourceMode === 'live' ? livePhone.deviceProfile : null)
  }, [applyBridgeDeviceProfile, livePhone.deviceProfile, sourceMode])

  const pairedPoseRef = useRef<PoseSample | null>(null)
  const roomPaired = Boolean(sharedRoom?.paired)
  const roomPeerPoseRef = sharedRoom?.peerPoseRef
  const roomSubscribeMessages = sharedRoom?.subscribeMessages
  const roomSendWorldSnapshot = sharedRoom?.sendWorldSnapshot

  useEffect(() => {
    if (!active || sourceMode === 'live' || !roomPaired || !roomSubscribeMessages) {
      pairedPoseRef.current = null
      return
    }
    if (roomPeerPoseRef?.current) {
      pairedPoseRef.current = {
        timestampMs: Date.now(),
        quaternion: roomPeerPoseRef.current,
      }
    }
    return roomSubscribeMessages((msg) => {
      if (msg.type === 'web-pose') {
        pairedPoseRef.current = {
          timestampMs: Date.now(),
          quaternion: msg.quaternion,
        }
        liveRenderScheduler.request({
          cause: 'pose',
          generation: liveRenderScheduler.generation,
          poseSequence: msg.seq,
        })
      }
    })
  }, [active, liveRenderScheduler, roomPaired, roomPeerPoseRef, roomSubscribeMessages, sourceMode])

  const pairedVideoActive = sourceMode !== 'live' && roomVideo.media !== null

  useEffect(() => {
    if (!active || sourceMode === 'live' || !roomPaired || !roomSendWorldSnapshot) return
    const sendShowcaseSnapshot = () => {
      roomSendWorldSnapshot({
        phone: { position: [...SPATIAL_START], quaternion: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2] },
        balls: [],
        activeBallId: null,
        hitCount: 0,
        lastImpact: null,
        canAddBall: false,
        region: 'tray',
        geometry: MARBLE_GEOMETRY,
        mode: 'showcase',
        activeScreenId: pairedVideoActive
          ? 'paired-video'
          : sourceMode === 'demo'
            ? demoScreen.demoState.screenId
            : sourceMode === 'capture'
              ? 'display-capture'
              : sourceMode === 'embed'
                ? 'web-embed'
                : 'local-video',
      })
    }
    sendShowcaseSnapshot()
    const timer = setInterval(sendShowcaseSnapshot, 2500)
    return () => clearInterval(timer)
  }, [active, demoScreen.demoState.screenId, pairedVideoActive, roomPaired, roomSendWorldSnapshot, sourceMode])

  const screenMedia = pairedVideoActive
    ? roomVideo.media
    : sourceMode === 'demo'
      ? demoScreen.media
      : sourceMode === 'local'
        ? localVideo.media
        : sourceMode === 'capture'
          ? captureVideo.media
          : sourceMode === 'live'
            ? livePhone.media
            : null
  const activeWebEmbedUrl = !pairedVideoActive && sourceMode === 'embed' ? embedUrl : null
  const sourceReady = pairedVideoActive || screenMedia !== null || activeWebEmbedUrl !== null
  const webPairedPose = sourceMode !== 'live' && Boolean(sharedRoom?.paired)
  const sourceStatus = pairedVideoActive
    ? t.statusPairedLive
    : sourceMode === 'demo'
      ? webPairedPose ? t.statusPairedTiltActive : t.statusDemo
      : sourceMode === 'live' && livePhone.screenStale
        ? t.stale
        : sourceMode === 'live'
          ? livePhone.status
          : sourceMode === 'capture'
            ? displayCapture.status
            : sourceMode === 'embed'
              ? (activeWebEmbedUrl ? t.statusEmbedActive : 'idle')
              : localVideo.status
  const sourceError =
    sourceMode === 'live'
      ? livePhone.error
      : sourceMode === 'local'
        ? localVideo.error
        : sourceMode === 'capture'
          ? displayCapture.error
          : sourceMode === 'embed'
            ? embedError
            : null
  const activeOrientation = pairedVideoActive
    ? roomVideo.orientation
    : sourceMode === 'live'
      ? livePhone.orientation
      : sourceMode === 'capture'
        ? captureVideo.media
          ? captureVideo.orientation
          : orientation
        : sourceMode === 'demo'
          ? 'portrait'
          : orientation
  const poseAccuracy =
    sourceMode === 'live' && livePhone.poseDiagnostics && renderedPose
      ? buildPoseAccuracySnapshot(
          livePhone.poseDiagnostics.latestSensorRelative,
          livePhone.poseDiagnostics.targetQuaternion,
          renderedPose,
        )
      : null

  const stageStatusText = pairedVideoActive
    ? t.statusPairedLive
    : sourceMode === 'demo'
      ? webPairedPose ? t.statusPairedDemo : t.statusDemo
      : sourceMode === 'local'
        ? webPairedPose ? t.statusPairedLocal : sourceReady ? t.statusLocalVideo : t.statusPreview
        : sourceMode === 'capture'
          ? webPairedPose ? t.statusPairedTab : sourceReady ? t.statusTab : t.statusPreview
          : sourceMode === 'embed'
            ? webPairedPose ? t.statusPairedWeb : sourceReady ? t.statusWeb : t.statusPreview
            : livePhone.screenStale ? t.statusScreenPaused : sourceReady ? t.statusLiveScreen : t.statusPreview
  const stageLive =
    sourceMode === 'demo' ||
    webPairedPose ||
    (sourceReady && (sourceMode !== 'live' || !livePhone.screenStale))

  return (
    <main className="workspace-shell mirroring-workspace">
      <div className={overlayMode ? 'workspace-content is-overlay' : 'workspace-content'}>
        <SpatialViewport
          label={t.viewportLabel}
          onReset={() => setCameraResetRevision((value) => value + 1)}
          controls={null}
          renderToolbar={
            overlayMode
              ? ({ expanded, desktop, toggleFullscreen }) => (
                  <div className="studio-quick-bar" role="toolbar" aria-label={t.quickToolbarLabel}>
                    <div className="studio-quick-group" role="group" aria-label={t.quickSourceGroup}>
                      {([
                        ['demo', t.quickDemo],
                        ['local', t.quickMp4],
                        ['capture', t.quickTab],
                        ['embed', t.quickWeb],
                        ['live', t.quickPhone],
                      ] as const).map(([item, label]) => (
                        <button
                          key={item}
                          type="button"
                          className={item === sourceMode ? 'is-active' : ''}
                          disabled={pairedVideoActive && item !== 'live'}
                          aria-pressed={item === sourceMode}
                          onClick={() => {
                            setSourceMode(item)
                            if (item !== 'demo') onInspectorOpenChange?.(true)
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="studio-quick-divider" aria-hidden="true" />
                    <div className="studio-quick-group" role="group" aria-label={t.quickViewGroup}>
                      {([
                        ['hero', t.quickHero],
                        ['front', t.quickFront],
                        ['side', t.quickSide],
                        ['back', t.quickBack],
                      ] as const).map(([item, label]) => (
                        <button
                          key={item}
                          type="button"
                          className={item === view ? 'is-active' : ''}
                          aria-pressed={item === view}
                          onClick={() => {
                            setView(item)
                            if (item === 'side') setShowGrid(true)
                            setCameraResetRevision((value) => value + 1)
                          }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <span className="studio-quick-divider studio-hide-narrow" aria-hidden="true" />
                    <div className="studio-quick-group studio-hide-narrow">
                      <button
                        type="button"
                        onClick={() => setCameraResetRevision((value) => value + 1)}
                      >
                        {t.reset}
                      </button>
                      <button
                        type="button"
                        aria-pressed={expanded}
                        onClick={toggleFullscreen}
                      >
                        {desktop ? (expanded ? t.restore : t.expand) : (expanded ? t.exit : t.expand)}
                      </button>
                    </div>
                  </div>
                )
              : undefined
          }
        >
          <StudioScene
            active={active}
            preset={preset}
            animate={sourceMode !== 'live' && !webPairedPose && animate}
            ambientMotion={ambientMotion}
            showGrid={showGrid}
            showAxes={showAxes}
            view={view}
            orientation={activeOrientation}
            screenMedia={screenMedia}
            webEmbedUrl={activeWebEmbedUrl}
            profile={appearance.profile}
            finishId={appearance.finishId}
            livePoseRef={
              webPairedPose
                ? pairedPoseRef
                : sourceMode === 'live' && livePhone.poseReady
                  ? livePhone.poseRef
                  : undefined
            }
            livePoseKinematicsRef={
              sourceMode === 'live' && livePhone.poseReady
                ? livePhone.ultraPoseKinematicsRef
                : undefined
            }
            livePoseSmoothingRate={
              sourceMode === 'live'
                ? POSE_SMOOTHING_RATE[livePhone.posePresentationMode]
                : webPairedPose
                  ? sharedRoom?.status === 'paired-relay'
                    ? 24
                    : 48
                  : 24
            }
            onRenderedPoseChange={
              sourceMode === 'live' ? setRenderedPose : undefined
            }
            onPoseRenderDiagnostics={
              sourceMode === 'live'
                ? livePhone.reportPoseRenderDiagnostics
                : undefined
            }
            onPoseRenderSample={
              sourceMode === 'live'
                ? livePhone.recordPoseRenderSample
                : undefined
            }
            liveFrameRenderRef={
              sourceMode === 'live' ? livePhone.liveFrameRenderRef : undefined
            }
            onLiveFrameRendered={
              sourceMode === 'live' ? livePhone.markFrameRendered : undefined
            }
            cameraResetRevision={cameraResetRevision}
            liveRenderScheduler={liveRenderScheduler}
            renderConfiguration={renderConfiguration}
            useTabletopStandard={sourceMode === 'live' || webPairedPose}
          />
          {overlayMode && (
            <div className="stage-corner-reticles" aria-hidden="true">
              <span className="reticle-tl" />
              <span className="reticle-tr" />
              <span className="reticle-bl" />
              <span className="reticle-br" />
            </div>
          )}
          {overlayMode ? (
            <div className="studio-hud-bottom-left">
              <WorkspaceStatus live={stageLive}>
                {`// ${stageStatusText}`}
              </WorkspaceStatus>
              <span className="studio-hud-hint">{t.dragOrbitZoom}</span>
              <button
                type="button"
                className="studio-hud-motion-btn"
                disabled={sourceMode === 'live' || webPairedPose}
                onClick={() => setAnimate((value) => !value)}
              >
                <span
                  className={
                    'studio-motion-bars' +
                    (webPairedPose || sourceMode === 'live' || animate ? ' is-active' : '')
                  }
                  aria-hidden="true"
                >
                  <i /><i /><i />
                </span>
                <span>
                  {t.motionLabel}:{' '}
                  {webPairedPose || sourceMode === 'live'
                    ? t.motionLive
                    : animate
                      ? t.motionOn
                      : t.motionOff}
                </span>
              </button>
            </div>
          ) : (
            <WorkspaceStatus live={stageLive}>
              {stageStatusText}
            </WorkspaceStatus>
          )}
          {sharedRoom && !hideViewportPairControl && (
            <div className="studio-viewport-actions">
              <PairPhoneControl sharedRoom={sharedRoom} />
            </div>
          )}
        </SpatialViewport>
        <WorkspaceInspector
          title={t.studioTitle}
          kicker={overlayMode ? t.studioKicker : undefined}
          description={t.studioDesc}
          drawer={overlayMode}
          open={overlayMode ? inspectorOpen : true}
          onClose={overlayMode && onInspectorOpenChange ? () => onInspectorOpenChange(false) : undefined}
        >
          {sourceMode === 'live' && !livePhone.stats.phones && (
            <WorkspaceConnection description={locale === 'zh' ? '请连接 iPhone 或 Android 伴侣 App，然后开启屏幕共享。' : 'Pair your iPhone or Android app, then start screen sharing.'} />
          )}
          {sourceMode === 'live' && showBrowserBridgePairing && <LocalBridgePairControl />}
          {sourceMode === 'live' &&
            livePhone.poseReady &&
            livePhone.stats.poseArrivalGapP95Ms !== null &&
            livePhone.stats.poseArrivalGapP95Ms >= 65 && (
              <p className="workspace-notice" role="status">
                Periodic Wi-Fi stalls detected (pose p95 {Math.round(livePhone.stats.poseArrivalGapP95Ms)} ms) — likely macOS AirDrop/AWDL channel hopping. Use a USB cable or pause AirDrop / Universal Control for smoother 60 fps motion.
              </p>
            )}
          <section className="workspace-section">
            <h2>{t.secScreenSource}</h2>
            {sourceReady && <p className="workspace-notice">{sourceStatus}</p>}
            <div className="view-switcher" role="group" aria-label="Screen source mode" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(78px, 1fr))' }}>
              {([
                ['demo', t.srcDemo],
                ['local', t.srcLocal],
                ['capture', t.srcCapture],
                ['embed', t.srcEmbed],
                ['live', t.srcLive],
              ] as const).map(([item, label]) => (
                <button
                  className={item === sourceMode ? 'view-button active' : 'view-button'}
                  key={item}
                  type="button"
                  disabled={pairedVideoActive && item !== 'live'}
                  title={
                    pairedVideoActive && item !== 'live'
                      ? t.srcStopToSwitchTitle
                      : undefined
                  }
                  aria-pressed={item === sourceMode}
                  onClick={() => setSourceMode(item)}
                >
                  {label}
                </button>
              ))}
            </div>
            {pairedVideoActive && (
              <p className="source-description">{t.pairedP2PHelp}</p>
            )}
            {!pairedVideoActive && sourceMode === 'demo' && (
              <>
                <div className="webplay-demo-grid" role="group" aria-label="Demo screen presets">
                  {DEMO_SCREENS.map((scr) => (
                    <button
                      key={scr.id}
                      type="button"
                      className={demoScreen.demoState.screenId === scr.id ? 'view-button active' : 'view-button'}
                      aria-pressed={demoScreen.demoState.screenId === scr.id}
                      onClick={() => demoScreen.dispatchControl('select-screen', scr.id)}
                    >
                      {formatDemoScreenLabel(locale, scr.id, scr.label)}
                    </button>
                  ))}
                </div>
                {demoScreen.demoState.screenId === 'audio' && (
                  <div className="webplay-demo-controls">
                    <button type="button" onClick={() => demoScreen.dispatchControl('prev-track')}>{t.prev}</button>
                    <button type="button" className="spatial-primary" style={{ flex: 2 }} onClick={() => demoScreen.dispatchControl('toggle-play')}>
                      {demoScreen.demoState.playing ? t.pause : t.play}
                    </button>
                    <button type="button" onClick={() => demoScreen.dispatchControl('next-track')}>{t.next}</button>
                  </div>
                )}
                {demoScreen.demoState.screenId === 'weather' && (
                  <div className="webplay-demo-controls">
                    {([
                      ['aurora', t.weatherAurora],
                      ['sunny', t.weatherSunny],
                      ['rain', t.weatherRain],
                    ] as const).map(([cond, condLabel]) => (
                      <button
                        key={cond}
                        type="button"
                        className={demoScreen.demoState.weather === cond ? 'view-button active' : 'view-button'}
                        onClick={() => demoScreen.dispatchControl('set-weather', cond)}
                      >
                        {condLabel}
                      </button>
                    ))}
                  </div>
                )}
                {demoScreen.demoState.screenId === 'notifications' && (
                  <div className="webplay-demo-controls">
                    <button type="button" className="spatial-primary" onClick={() => demoScreen.dispatchControl('cycle-notification')}>
                      {t.focusNextCard}
                    </button>
                  </div>
                )}
                <p className="source-description">
                  {sharedRoom?.paired ? t.demoPairedHelp : t.demoUnpairedHelp}
                </p>
              </>
            )}
            {!pairedVideoActive && sourceMode === 'capture' && (
              <>
                <div className="source-actions">
                  <button
                    className="wide-button"
                    type="button"
                    onClick={
                      displayCapture.status === 'capturing'
                        ? displayCapture.stopCapture
                        : () => void displayCapture.startCapture()
                    }
                  >
                    {displayCapture.status === 'capturing'
                      ? t.stopTabBtn
                      : t.shareTabBtn}
                  </button>
                </div>
                <p className="source-description">{t.captureHelp}</p>
              </>
            )}
            {!pairedVideoActive && sourceMode === 'embed' && (
              <>
                <form
                  style={{ display: 'grid', gap: 8, marginTop: 10 }}
                  onSubmit={(event) => {
                    event.preventDefault()
                    const normalized = normalizeWebEmbedUrl(embedDraft)
                    if (!normalized.ok) {
                      setEmbedError(normalized.error)
                      return
                    }
                    setEmbedError(null)
                    setEmbedUrl(normalized.url)
                    setEmbedDraft(normalized.url)
                  }}
                >
                  <input
                    aria-label="Website or Figma URL"
                    placeholder={t.embedPlaceholder}
                    style={{
                      width: '100%',
                      minHeight: 30,
                      padding: '5px 8px',
                      border: '1px solid var(--border)',
                      borderRadius: 6,
                      background: 'var(--surface-secondary)',
                      color: 'var(--text-primary)',
                      font: 'inherit',
                    }}
                    type="text"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    value={embedDraft}
                    onChange={(event) => setEmbedDraft(event.currentTarget.value)}
                  />
                  <div className="source-actions">
                    <button className="view-button" type="submit">{t.embedLoad}</button>
                    <button
                      className="view-button"
                      disabled={!embedUrl && !embedDraft}
                      type="button"
                      onClick={() => {
                        setEmbedUrl(null)
                        setEmbedDraft('')
                        setEmbedError(null)
                      }}
                    >
                      {t.embedClear}
                    </button>
                  </div>
                </form>
                <div className="view-switcher two-column" role="group" aria-label="Embed orientation" style={{ marginTop: 8 }}>
                  {([
                    ['portrait', t.orientPortrait],
                    ['landscape', t.orientLandscape],
                  ] as const).map(([item, label]) => (
                    <button
                      className={item === orientation ? 'view-button active' : 'view-button'}
                      key={item}
                      type="button"
                      aria-pressed={item === orientation}
                      onClick={() => setOrientation(item)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className="source-description">{t.embedHelp}</p>
              </>
            )}
            {!pairedVideoActive && sourceMode === 'local' ? (
              <label className="wide-button file-button">
                <span>{sourceReady ? t.replaceVideo : t.chooseVideo}</span>
                <input
                  accept="video/*"
                  aria-label="Choose a local screen recording"
                  type="file"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0]
                    if (file) localVideo.selectFile(file)
                    event.currentTarget.value = ''
                  }}
                />
              </label>
            ) : null}
            {screenMedia && (
              <p className="source-meta" title={sourceMode === 'demo' && screenMedia.name === 'Interactive 3D UI Demo' ? t.statusDemo : screenMedia.name}>
                <span>{sourceMode === 'demo' && screenMedia.name === 'Interactive 3D UI Demo' ? t.statusDemo : screenMedia.name}</span>
                <span>{screenMedia.width} × {screenMedia.height}</span>
              </p>
            )}
            {sourceError && <p className="source-error" role="alert">{sourceError}</p>}
            {!pairedVideoActive && sourceMode === 'local' ? (
              <>
                <div className="source-actions" role="group" aria-label="Video playback">
                  <button
                    className="view-button"
                    disabled={!sourceReady || localVideo.status === 'playing'}
                    onClick={() => void localVideo.play()}
                    type="button"
                  >
                    {t.play}
                  </button>
                  <button
                    className="view-button"
                    disabled={!sourceReady || localVideo.status !== 'playing'}
                    onClick={localVideo.pause}
                    type="button"
                  >
                    {t.pause}
                  </button>
                  <button
                    className="view-button"
                    disabled={!sourceReady}
                    onClick={localVideo.reset}
                    type="button"
                  >
                    {t.reset}
                  </button>
                </div>
                <div className="view-switcher two-column" role="group" aria-label="Screen orientation">
                  {([
                    ['portrait', t.orientPortrait],
                    ['landscape', t.orientLandscape],
                  ] as const).map(([item, label]) => (
                    <button
                      className={item === orientation ? 'view-button active' : 'view-button'}
                      key={item}
                      type="button"
                      aria-pressed={item === orientation}
                      onClick={() => setOrientation(item)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
            {sourceMode === 'live' && livePhone.stats.captureState === 'choosing' && (
              <p className="source-description">
                The iPhone is connected, but capture has not started. Select Full Display in the iOS system sheet.
              </p>
            )}
            {sourceMode === 'live' && livePhone.stats.captureState === 'starting' && (
              <p className="source-description">
                The display was selected and the first video frame is starting.
              </p>
            )}
            {sourceMode === 'live' && livePhone.stats.codec === 'webrtc' && (
              <p className="source-description">
                Receive estimate covers jitter buffering, decode, and half RTT—not iPhone capture/encode or the final 3D paint.
              </p>
            )}
          </section>

          <section className="workspace-section">
            <h2>{t.secCameraView}</h2>
            <div className="view-switcher model-views" role="group" aria-label="Model review view">
              {([
                ['calibration', t.viewCalibration],
                ['hero', t.viewHero],
                ['side', t.viewSide],
                ['front', t.viewFront],
                ['back', t.viewBack],
              ] as const).map(([item, label]) => (
                <button
                  className={item === view ? 'view-button active' : 'view-button'}
                  key={item}
                  type="button"
                  aria-pressed={item === view}
                  onClick={() => {
                    setView(item)
                    if (item === 'side') setShowGrid(true)
                    setCameraResetRevision((value) => value + 1)
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {view === 'side' && <p className="source-description">{t.sideViewHelp}</p>}
          </section>

          <DeviceAppearancePicker appearance={appearance} />

          <details className="workspace-disclosure">
            <summary>{t.secScene}</summary>
            <div className="workspace-select-row">
              <span>{t.background}</span>
              <StudioSelect
                ariaLabel={t.background}
                variant="drawer"
                align="right"
                value={presetId}
                options={studioPresets.map((item) => ({
                  value: item.id,
                  label: formatPresetName(locale, item.id, item.name),
                }))}
                onChange={setPresetId}
              />
            </div>
            <div className="scene-toggle-grid" role="group" aria-label="Scene helpers">
              <button
                className="scene-toggle"
                role="switch"
                type="button"
                aria-checked={ambientMotion}
                onClick={() => setAmbientMotion((value) => !value)}
              >
                <span>{t.ambientMotion}</span>
                <span className="toggle-track" aria-hidden="true"><span /></span>
              </button>
              <button
                className="scene-toggle"
                role="switch"
                type="button"
                aria-checked={showGrid}
                onClick={() => setShowGrid((value) => !value)}
              >
                <span>{t.grid}</span>
                <span className="toggle-track" aria-hidden="true"><span /></span>
              </button>
              <button
                className="scene-toggle"
                role="switch"
                type="button"
                aria-checked={showAxes}
                onClick={() => setShowAxes((value) => !value)}
              >
                <span>{t.axes}</span>
                <span className="toggle-track" aria-hidden="true"><span /></span>
              </button>
            </div>
          </details>

          <details className="workspace-disclosure">
            <summary>{t.secMotion}</summary>
            <span className={sourceMode !== 'live' || (livePhone.poseReady && !livePhone.poseStale) ? 'chip ready' : 'chip'}>
              {sourceMode !== 'live'
                ? webPairedPose
                  ? t.pairedP2P
                  : animate
                    ? t.ready
                    : t.paused
                : livePhone.poseStale
                  ? t.stale
                  : livePhone.poseReady
                    ? t.ready
                    : t.waiting}
            </span>
            {sourceMode !== 'live' ? (
              <button
                className="wide-button"
                type="button"
                disabled={webPairedPose}
                onClick={() => setAnimate((value) => !value)}
              >
                {webPairedPose ? t.drivenByPaired : animate ? t.pauseMotion : t.resumeMotion}
              </button>
            ) : (
              <>
                <div
                  className="view-switcher two-column"
                  role="group"
                  aria-label="Pose presentation mode"
                >
                  <button
                    className={
                      livePhone.posePresentationMode === 'synchronized'
                        ? 'view-button active'
                        : 'view-button'
                    }
                    type="button"
                    aria-pressed={
                      livePhone.posePresentationMode === 'synchronized'
                    }
                    onClick={() =>
                      livePhone.setPosePresentationMode('synchronized')
                    }
                  >
                    Synchronized
                  </button>
                  <button
                    className={
                      livePhone.posePresentationMode === 'low-latency'
                        ? 'view-button active'
                        : 'view-button'
                    }
                    type="button"
                    aria-pressed={
                      livePhone.posePresentationMode === 'low-latency'
                    }
                    onClick={() =>
                      livePhone.setPosePresentationMode('low-latency')
                    }
                  >
                    Low latency
                  </button>
                  <button
                    className={
                      livePhone.posePresentationMode === 'instant'
                        ? 'view-button active'
                        : 'view-button'
                    }
                    type="button"
                    aria-pressed={
                      livePhone.posePresentationMode === 'instant'
                    }
                    onClick={() =>
                      livePhone.setPosePresentationMode('instant')
                    }
                  >
                    Instant
                  </button>
                  <button
                    className={
                      livePhone.posePresentationMode === 'ultra'
                        ? 'view-button active'
                        : 'view-button'
                    }
                    type="button"
                    aria-pressed={
                      livePhone.posePresentationMode === 'ultra'
                    }
                    onClick={() =>
                      livePhone.setPosePresentationMode('ultra')
                    }
                  >
                    Ultra
                  </button>
                </div>
                <p className="source-description">
                  {livePhone.posePresentationMode === 'synchronized'
                    ? 'Matches the model pose to each displayed video frame.'
                    : livePhone.posePresentationMode === 'low-latency'
                      ? 'Uses the newest motion sample and faster model tracking; the screen may trail the shell.'
                      : livePhone.posePresentationMode === 'instant'
                        ? 'Uses the newest 60 Hz sample with no 3D smoothing.'
                        : 'Requests the device ceiling, predicts to the next render, and applies no 3D smoothing.'}
                </p>
                <button
                  className="wide-button"
                  disabled={!livePhone.poseReady}
                  type="button"
                  onClick={livePhone.calibratePose}
                >
                  Calibrate tabletop pose
                </button>
                <button
                  className="wide-button"
                  disabled={!livePhone.poseReady}
                  type="button"
                  onClick={() => {
                    livePhone.calibratePose()
                    setView('front')
                    setShowGrid(true)
                    setShowAxes(true)
                    setCameraResetRevision((value) => value + 1)
                  }}
                >
                  Prepare 90° pose check
                </button>
                <p className="source-description">
                  Lay the iPhone screen-up with the Dynamic Island pointing toward the Mac, then calibrate. Synchronized mode aligns motion to the screen frame&apos;s capture time.
                </p>
                {livePhone.hasManualLevel && poseAccuracy && (
                  <>
                    <p className="source-description">
                      Keep the phone flat, rotate it exactly 90° on the table, then hold for two seconds.
                    </p>
                    <div
                      className="measurement-results pose-diagnostics"
                      aria-label="Pose accuracy check"
                    >
                      <div>
                        <span>Check</span>
                        <strong>{formatPoseVerdict(poseAccuracy.verdict)}</strong>
                      </div>
                      <div>
                        <span>Latest sensor delta</span>
                        <strong>{formatDegrees(poseAccuracy.sensorAngleDegrees)}</strong>
                      </div>
                      <div>
                        <span>Video-synced target</span>
                        <strong>{formatDegrees(poseAccuracy.targetAngleDegrees)}</strong>
                      </div>
                      <div>
                        <span>Rendered model</span>
                        <strong>{formatDegrees(poseAccuracy.renderedAngleDegrees)}</strong>
                      </div>
                      <div>
                        <span>Sensor plane tilt</span>
                        <strong>{formatDegrees(poseAccuracy.sensorPlaneInclinationDegrees)}</strong>
                      </div>
                      <div>
                        <span>Target plane tilt</span>
                        <strong>{formatDegrees(poseAccuracy.targetPlaneInclinationDegrees)}</strong>
                      </div>
                      <div>
                        <span>Rendered plane tilt</span>
                        <strong>{formatDegrees(poseAccuracy.renderedPlaneInclinationDegrees)}</strong>
                      </div>
                      <div>
                        <span>Target tracking error</span>
                        <strong>{formatDegrees(poseAccuracy.trackingErrorDegrees)}</strong>
                      </div>
                      <div>
                        <span>Table-axis alignment</span>
                        <strong>
                          {poseAccuracy.tableAxisAlignmentPercent.toFixed(1)}%
                        </strong>
                      </div>
                      <div>
                        <span>Target world axis · X, Y, Z</span>
                        <strong>{formatAxis(poseAccuracy.targetWorldAxis)}</strong>
                      </div>
                    </div>
                  </>
                )}
                <p className="source-meta">
                  <span>Level reference</span>
                  <span>{livePhone.hasManualLevel ? 'Manual · set' : 'Automatic'}</span>
                </p>
                <p className="source-meta">
                  <span>Pose latency</span>
                  <span>{formatLatency(livePhone.stats.poseLatencyMs)}</span>
                </p>
                <p className="source-meta">
                  <span>Pose sample rate</span>
                  <span>
                    {formatRate(livePhone.stats.poseActualHz, 'Hz')}
                    {livePhone.stats.poseRequestedHz === null
                      ? ''
                      : ` · requested ${Math.round(livePhone.stats.poseRequestedHz)}`}
                  </span>
                </p>
                {livePhone.posePresentationMode === 'ultra' && (
                  <>
                    <p className="source-meta">
                      <span>Pose prediction</span>
                      <span>{formatLatency(livePhone.stats.posePredictionMs)}</span>
                    </p>
                    <p className="source-meta">
                      <span>3D render rate</span>
                      <span>{formatRate(livePhone.stats.renderFps, 'fps')}</span>
                    </p>
                    <p className="source-meta">
                      <span>Pose arrival gap p95</span>
                      <span>{formatLatency(livePhone.stats.poseArrivalGapP95Ms)}</span>
                    </p>
                    <p className="source-meta">
                      <span>Prediction correction</span>
                      <span>
                        {livePhone.stats.posePredictionCorrectionDegrees === null
                          ? '—'
                          : formatDegrees(
                              livePhone.stats.posePredictionCorrectionDegrees,
                            )}
                      </span>
                    </p>
                  </>
                )}
                <p className="source-meta">
                  <span>Pose alignment</span>
                  <span>{formatPoseSyncMode(livePhone.stats.poseSyncMode)}</span>
                </p>
                <p className="source-meta">
                  <span>Video-aligned delay</span>
                  <span>{formatLatency(livePhone.stats.poseSyncDelayMs)}</span>
                </p>
                <p className="source-meta">
                  <span>Nearest pose sample</span>
                  <span>{formatLatency(livePhone.stats.poseSyncErrorMs)}</span>
                </p>
              </>
            )}
          </details>

          {sourceMode === 'live' && (
            <details className="workspace-disclosure">
              <summary>{t.secDiagnostics}</summary>
              <details className="workspace-disclosure workspace-subdetails"><summary>{t.streamDetails}</summary>
              <dl className="live-stats">
                <div><dt>Phone</dt><dd>{livePhone.stats.phones ? 'Connected' : 'Waiting'}</dd></div>
                <div><dt>Capture</dt><dd>{formatCaptureState(livePhone.stats.captureState)}</dd></div>
                <div><dt>Codec</dt><dd>{livePhone.stats.codec?.toUpperCase() ?? '—'}</dd></div>
                <div><dt>Frames</dt><dd>{livePhone.stats.frames}</dd></div>
                {livePhone.stats.codec === 'webrtc' ? (
                  <>
                    <div><dt>Negotiated video</dt><dd>{livePhone.stats.webRTCCodecMimeType?.replace('video/', '') ?? '—'}</dd></div>
                    <div>
                      <dt title="Jitter buffer + decode + half of network RTT; excludes iPhone capture/encode and the final 3D paint.">
                        Receive estimate
                      </dt>
                      <dd>{formatLatency(livePhone.stats.frameLatencyMs)}</dd>
                    </div>
                    <div><dt>Video FPS (10s)</dt><dd>{formatRate(livePhone.stats.webRTCFps, 'fps')}</dd></div>
                    <div><dt>Bitrate</dt><dd>{formatRate(livePhone.stats.webRTCBitrateMbps, 'Mbps')}</dd></div>
                    <div><dt>Network RTT</dt><dd>{formatLatency(livePhone.stats.webRTCRoundTripMs)}</dd></div>
                    <div><dt>Jitter buffer</dt><dd>{formatLatency(livePhone.stats.webRTCJitterBufferMs)}</dd></div>
                    <div><dt>Jitter minimum</dt><dd>{formatLatency(livePhone.stats.webRTCJitterMinimumMs)}</dd></div>
                    <div><dt>Jitter target</dt><dd>{formatLatency(livePhone.stats.webRTCJitterTargetMs)}</dd></div>
                    <div><dt>Decode</dt><dd>{formatLatency(livePhone.stats.webRTCDecodeMs)}</dd></div>
                    <div><dt>Packet loss</dt><dd>{formatPercent(livePhone.stats.webRTCPacketLossPercent)}</dd></div>
                    <div><dt>Dropped frames</dt><dd>{livePhone.stats.webRTCFramesDropped}</dd></div>
                  </>
                ) : (
                  <div><dt>Frame latency</dt><dd>{formatLatency(livePhone.stats.frameLatencyMs)}</dd></div>
                )}
              </dl>
              <button
                className="wide-button"
                type="button"
                onClick={
                  livePhone.status === 'idle' || livePhone.status === 'error'
                    ? livePhone.connect
                    : livePhone.disconnect
                }
              >
                {livePhone.status === 'idle' || livePhone.status === 'error'
                  ? 'Connect local bridge'
                  : 'Disconnect live input'}
              </button>
              </details>
              <span
                className={
                  livePhone.measurement.status === 'running'
                    ? 'chip ready'
                    : 'chip'
                }
              >
                {livePhone.measurement.status}
              </span>
              <p className="source-description">
                Records screen timing plus every pose packet and 3D render sample. The report contains timing and motion numbers only—never screen pixels.
              </p>
              {livePhone.measurement.status === 'running' ? (
                <button
                  className="wide-button"
                  type="button"
                  onClick={livePhone.finishMeasurement}
                >
                  Stop and analyze
                </button>
              ) : (
                <button
                  className="wide-button"
                  disabled={livePhone.status !== 'ready' || !livePhone.poseReady}
                  type="button"
                  onClick={() => livePhone.startMeasurement()}
                >
                  {livePhone.measurement.status === 'complete'
                    ? 'Start new recording'
                    : 'Start diagnostic recording'}
                </button>
              )}
              <dl className="live-stats">
                <div>
                  <dt>Elapsed</dt>
                  <dd>{formatDuration(livePhone.measurement.elapsedMs)}</dd>
                </div>
                <div>
                  <dt>Screen samples</dt>
                  <dd>
                    {livePhone.measurement.renderedFrames} / {livePhone.measurement.receivedFrames}
                  </dd>
                </div>
                <div>
                  <dt>Pose samples</dt>
                  <dd>{livePhone.measurement.poseSamples}</dd>
                </div>
                <div>
                  <dt>3D render samples</dt>
                  <dd>{livePhone.measurement.poseRenderSamples}</dd>
                </div>
              </dl>
              {livePhone.measurement.report && (
                <>
                  <div className="measurement-results" aria-label="Latency result">
                    <div>
                      <span>Screen p50 / p95</span>
                      <strong>
                        {formatLatency(
                          livePhone.measurement.report.screen.captureToRender.p50Ms,
                        )}{' '}
                        /{' '}
                        {formatLatency(
                          livePhone.measurement.report.screen.captureToRender.p95Ms,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Capture timestamp coverage</span>
                      <strong>
                        {formatPercent(
                          livePhone.measurement.report.screen.captureTimestamp
                            .coveragePercent,
                        )}{' '}
                        ({formatPercent(
                          livePhone.measurement.report.screen.captureTimestamp
                            .futureToleratedPercent,
                        )}{' '}
                        future-tolerated)
                      </strong>
                    </div>
                    <div>
                      <span>Pose p50 / p95</span>
                      <strong>
                        {formatLatency(
                          livePhone.measurement.report.pose.phoneToBrowser.p50Ms,
                        )}{' '}
                        /{' '}
                        {formatLatency(
                          livePhone.measurement.report.pose.phoneToBrowser.p95Ms,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Rendered rate</span>
                      <strong>
                        {formatRate(
                          livePhone.measurement.report.screen.renderedFps,
                          'fps',
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Screen / pose skew p95</span>
                      <strong>
                        {formatLatency(
                          livePhone.measurement.report.synchronization.screenPoseSkew
                            .p95Ms,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Render gap p95 / p99 / max</span>
                      <strong>
                        {formatMetricTail(
                          livePhone.measurement.report.render.frameInterval,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Pose arrival p95 / p99 / max</span>
                      <strong>
                        {formatMetricTail(
                          livePhone.measurement.report.pose.arrivalGap,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Sample age p95 / p99 / max</span>
                      <strong>
                        {formatMetricTail(
                          livePhone.measurement.report.render.sampleAge,
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Correction p95 / p99 / max</span>
                      <strong>
                        {formatMetricTail(
                          livePhone.measurement.report.pose
                            .predictionCorrectionDegrees,
                          (value) =>
                            value === null ? '—' : formatDegrees(value),
                        )}
                      </strong>
                    </div>
                    <div>
                      <span>Peak angular speed</span>
                      <strong>
                        {livePhone.measurement.report.pose
                          .angularSpeedDegreesPerSecond.maxMs === null
                          ? '—'
                          : `${Math.round(
                              livePhone.measurement.report.pose
                                .angularSpeedDegreesPerSecond.maxMs,
                            )}°/s`}
                      </strong>
                    </div>
                    <div>
                      <span>Prediction cap hits</span>
                      <strong>
                        {livePhone.measurement.report.render.predictionCapHitPercent.toFixed(
                          1,
                        )}%
                      </strong>
                    </div>
                  </div>
                  <button
                    className="wide-button"
                    type="button"
                    onClick={livePhone.downloadMeasurementReport}
                  >
                    Download JSON report
                  </button>
                </>
              )}
            </details>
          )}

          <details className="workspace-disclosure metrics">
            <summary>{t.secDeviceDetails}</summary>
            <dl>
              <div>
                <dt>{t.model}</dt>
                <dd>{appearance.profile.name}</dd>
              </div>
              <div>
                <dt>{t.body}</dt>
                <dd>{appearance.profile.bodyMm.width} × {appearance.profile.bodyMm.height} mm</dd>
              </div>
              <div>
                <dt>{t.depth}</dt>
                <dd>{appearance.profile.bodyMm.depth} mm</dd>
              </div>
              <div>
                <dt>{t.finish}</dt>
                <dd>{appearance.finish.label}</dd>
              </div>
            </dl>
          </details>
          <p className="workspace-footnote">{t.prototypeFootnote}</p>
        </WorkspaceInspector>
      </div>
    </main>
  )
}
