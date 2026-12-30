import { describe, expect, it } from 'vitest'
import { detectedInfoFromMessage, inferPhoneFromDeviceInfo, isPhoneViewport } from './deviceDetect'

describe('deviceDetect', () => {
  it('matches iPhone 17 / 17 Pro 6.3-inch CSS viewport cohorts', () => {
    const match = inferPhoneFromDeviceInfo({
      platform: 'ios',
      screenWidth: 402,
      screenHeight: 874,
      dpr: 3,
    })
    expect(match.profileId).toBe('iphone-17-pro')
    expect(match.confidence).toBe('exact-screen')
    expect(match.profile.bodyMm.height).toBeCloseTo(150.0, 1)
  })

  it('matches iPhone 17 Pro Max 6.9-inch CSS viewport cohorts', () => {
    const match = inferPhoneFromDeviceInfo({
      platform: 'ios',
      screenWidth: 440,
      screenHeight: 956,
      dpr: 3,
    })
    expect(match.profileId).toBe('iphone-17-pro-max')
    expect(match.confidence).toBe('exact-screen')
    expect(match.profile.bodyMm.height).toBeCloseTo(163.4, 1)
  })

  it('matches 6.1-inch iPhone 16 and 6.7-inch iPhone 16 Plus cohorts even in landscape order', () => {
    const small = inferPhoneFromDeviceInfo({ platform: 'ios', screenWidth: 852, screenHeight: 393, dpr: 3 })
    expect(small.profileId).toBe('iphone-16')
    const large = inferPhoneFromDeviceInfo({ platform: 'ios', screenWidth: 430, screenHeight: 932, dpr: 3 })
    expect(large.profileId).toBe('iphone-16-plus')
  })

  it('creates an adaptive Android profile preserving real screen aspect ratio and model hint', () => {
    const match = inferPhoneFromDeviceInfo(
      detectedInfoFromMessage({
        type: 'web-device',
        platform: 'android',
        screenWidth: 412,
        screenHeight: 915,
        dpr: 2.625,
        modelHint: 'Pixel 9 Pro Fold',
      }),
    )
    expect(match.profileId).toBe('android-adaptive')
    expect(match.confidence).toBe('adaptive')
    expect(match.label).toContain('Pixel 9 Pro Fold')
    expect(match.profile.name).toBe('Pixel 9 Pro Fold')
    const aspect = match.profile.bodyMm.height / match.profile.bodyMm.width
    expect(aspect).toBeGreaterThan(2.05)
    expect(aspect).toBeLessThan(2.3)
  })

  it.each([
    ['Google Pixel 9', 'pixel-9', 1080, 2424],
    ['Pixel 9 Pro', 'pixel-9-pro', 1280, 2856],
    ['Pixel 9 Pro XL', 'pixel-9-pro-xl', 1344, 2992],
  ] as const)('matches %s by model, even in landscape', (modelHint, id, width, height) => {
    const match = inferPhoneFromDeviceInfo({
      platform: 'android', screenWidth: 915, screenHeight: 412, dpr: 2.6, modelHint,
    })
    expect(match.profileId).toBe(id)
    expect(match.profile.displayPixels).toEqual({ width, height })
    expect(match.confidence).toBe('exact-model')
  })

  it('falls back gracefully for non-phone platforms', () => {
    const match = inferPhoneFromDeviceInfo({
      platform: 'other',
      screenWidth: 1440,
      screenHeight: 900,
      dpr: 2,
    })
    expect(match.profileId).toBe('iphone-17')
    expect(match.confidence).toBe('fallback')
  })

  it('treats touch phones as phones in either orientation, but not tablets or desktops', () => {
    expect(isPhoneViewport(true, 402, 874)).toBe(true)
    expect(isPhoneViewport(true, 844, 390)).toBe(true)
    expect(isPhoneViewport(true, 956, 440)).toBe(true)
    expect(isPhoneViewport(true, 744, 1133)).toBe(false)
    expect(isPhoneViewport(true, 1133, 744)).toBe(false)
    expect(isPhoneViewport(false, 600, 400)).toBe(false)
  })
})
