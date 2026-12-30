import { describe, expect, it } from 'vitest'
import { createAdaptiveAndroidProfile, millimetersToScene, PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { demoDisplayMetrics, fittedPhoneDisplayMetrics } from './publicPhoneAssets'

describe('fittedPhoneDisplayMetrics', () => {
  it.each(Object.values(PHONE_PROFILES))(
    'computes concentric slim bezels strictly inside the $name body',
    (profile) => {
      const m = fittedPhoneDisplayMetrics(profile)

      expect(m.bezelWidth).toBeGreaterThan(m.displayWidth)
      expect(m.bezelWidth).toBeLessThan(m.bodyWidth)
      expect(m.bezelHeight).toBeGreaterThan(m.displayHeight)
      expect(m.bezelHeight).toBeLessThan(m.bodyHeight)

      // Concentric corner rounding: bezel corner radius exceeds display corner radius by ~side margin
      expect(m.bezelCornerRadius).toBeGreaterThan(m.displayCornerRadius)

      // Slim flagship side bezel (< 4% of body width per side)
      const sideBezelRatio = (m.bezelWidth - m.displayWidth) / (2 * m.bodyWidth)
      expect(sideBezelRatio).toBeGreaterThan(0.005)
      expect(sideBezelRatio).toBeLessThan(0.03)

      // Dynamic Island / camera sits inside the upper portion of the display
      expect(m.islandOffsetFromTop).toBeGreaterThan(0)
      expect(m.islandOffsetFromTop).toBeLessThan(m.displayHeight * 0.1)
    },
  )

  it('preserves adaptive Android display proportions without iPhone clamping', () => {
    const android = createAdaptiveAndroidProfile({
      screenWidth: 412,
      screenHeight: 915,
      dpr: 3,
      modelLabel: 'Pixel 9 Pro',
    })
    const m = fittedPhoneDisplayMetrics(android)

    expect(m.displayWidth / m.displayHeight).toBeCloseTo(
      android.displayMm.width / android.displayMm.height,
      3,
    )
    expect(m.bezelWidth).toBeGreaterThan(m.displayWidth)
    expect(m.bezelHeight).toBeGreaterThan(m.displayHeight)
  })
})

describe('interactive demo glass', () => {
  it.each([
    ...Object.values(PHONE_PROFILES),
    createAdaptiveAndroidProfile({ screenWidth: 320, screenHeight: 720 }),
  ])('keeps a uniform narrow rim even at the corners of $name', (profile) => {
    const m = demoDisplayMetrics(profile)
    const inset = (m.bodyWidth - m.displayWidth) / 2
    const glassLip = (m.bezelWidth - m.displayWidth) / 2
    expect(inset).toBeLessThanOrEqual(millimetersToScene(1))
    expect(inset).toBeCloseTo((m.bodyHeight - m.displayHeight) / 2, 8)
    expect(glassLip).toBeGreaterThan(0)
    expect(glassLip).toBeLessThan(inset)
    expect(glassLip).toBeCloseTo((m.bezelHeight - m.displayHeight) / 2, 8)
    expect(glassLip).toBeCloseTo(m.bezelCornerRadius - m.displayCornerRadius, 8)
  })
})
