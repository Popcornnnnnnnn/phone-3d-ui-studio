import { useState } from 'react'
import { formatFinishLabel, useI18n } from '../i18n'
import {
  PHONE_FINISHES,
  PHONE_PROFILES,
  type PhoneFinishId,
  type PhoneProfileId,
} from '../../shared/phoneGeometry.mjs'
import { ALL_PUBLIC_ATTRIBUTIONS } from '../model/publicPhoneAssets'
import type { PhoneAppearanceState } from '../model/usePhoneAppearance'
import { StudioSelect } from '../workspace/StudioSelect'
import { NativeDialog } from './NativeDialog'

const ORDERED_PROFILES: readonly PhoneProfileId[] = [
  'iphone-17-pro',
  'iphone-17-pro-max',
  'iphone-17',
  'iphone-16-pro',
  'iphone-16-pro-max',
  'iphone-16',
  'iphone-16-plus',
  'pixel-9',
  'pixel-9-pro',
  'pixel-9-pro-xl',
  'android-adaptive',
]

export function DeviceAppearancePicker({
  appearance,
  onUserChange,
  onFinishChange,
  onAutoMatch,
  compact = false,
}: {
  appearance: PhoneAppearanceState
  onUserChange?: (profileId: PhoneProfileId) => void
  onFinishChange?: (finishId: PhoneFinishId) => void
  onAutoMatch?: () => void
  compact?: boolean
}) {
  const { locale, t } = useI18n()
  const [creditsOpen, setCreditsOpen] = useState(false)

  return (
    <section className={compact ? 'device-picker-card is-compact' : 'workspace-section device-picker-card'} aria-label="Phone model and finish">
      <div className="device-picker-header">
        <h2>{t.secHardware}</h2>
        {appearance.detectedLabel && (
          <span className="device-detected-pill" title={appearance.detectedLabel}>
            {appearance.autoMatch ? appearance.detectedLabel : t.manual}
          </span>
        )}
      </div>

      <div className="workspace-select-row device-model-select">
        <span>{t.model}</span>
        <StudioSelect
          ariaLabel="Phone model"
          variant="drawer"
          align="right"
          value={appearance.profileId}
          options={ORDERED_PROFILES.map((id) => ({
            value: id,
            label:
              id === 'android-adaptive' && appearance.detectedDevice?.modelHint
                ? `Android (${appearance.detectedDevice.modelHint})`
                : PHONE_PROFILES[id].name,
          }))}
          onChange={(nextValue) => {
            const id = nextValue as PhoneProfileId
            appearance.setProfileId(id)
            onUserChange?.(id)
          }}
        />
      </div>

      <div className="device-finish-row" role="group" aria-label="Chassis finish">
        {PHONE_FINISHES.map((finish) => {
          const active = appearance.finishId === finish.id
          const localizedLabel = formatFinishLabel(locale, finish.id, finish.label)
          return (
            <button
              key={finish.id}
              type="button"
              className={'device-swatch' + (active ? ' is-active' : '')}
              aria-pressed={active}
              aria-label={localizedLabel}
              title={localizedLabel}
              style={{ backgroundColor: finish.swatch }}
              onClick={() => {
                appearance.setFinishId(finish.id)
                onFinishChange?.(finish.id)
              }}
            />
          )
        })}
        <span className="device-finish-name">
          {formatFinishLabel(locale, appearance.finishId, appearance.finish.label)}
        </span>
      </div>

      <div className="device-picker-foot">
        {(appearance.detectedDevice || appearance.detectedLabel) && !appearance.autoMatch ? (
          <button
            type="button"
            className="device-link-btn"
            onClick={() => {
              appearance.resetToDetected()
              onAutoMatch?.()
            }}
          >
            {t.autoMatchPhone}
          </button>
        ) : (
          <span className="device-dim-label">
            {appearance.profile.bodyMm.width} × {appearance.profile.bodyMm.height} mm
          </span>
        )}
        <button
          type="button"
          className="device-link-btn"
          onClick={() => setCreditsOpen(true)}
        >
          {t.creditsLink}
        </button>
      </div>

      <NativeDialog
        open={creditsOpen}
        title={t.creditsTitle}
        onClose={() => setCreditsOpen(false)}
      >
        <p>
          {t.creditsIntro}
        </p>
        <ul className="device-credits-list">
          {ALL_PUBLIC_ATTRIBUTIONS.map((item) => (
            <li key={item.id}>
              <strong>
                <a href={item.modelUrl} target="_blank" rel="noreferrer">
                  {item.title}
                </a>
              </strong>{' '}
              by{' '}
              <a href={item.creatorUrl} target="_blank" rel="noreferrer">
                {item.creator}
              </a>{' '}
              (
              <a href={item.licenseUrl} target="_blank" rel="noreferrer">
                {item.licenseName}
              </a>
              )
              <span className="device-credit-mod">{item.modifications}</span>
            </li>
          ))}
        </ul>
        <p className="device-credit-disclaimer">
          {t.creditsDisclaimer}
        </p>
        <div className="webplay-dialog-actions">
          <button type="button" autoFocus onClick={() => setCreditsOpen(false)}>
            {t.close}
          </button>
        </div>
      </NativeDialog>
    </section>
  )
}
