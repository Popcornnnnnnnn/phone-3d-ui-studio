import { describe, expect, it } from 'vitest'
import { resolveInitialLocale, translations } from './i18n'

describe('resolveInitialLocale', () => {
  it('prioritizes explicit ?lang= query parameters over saved and hostname defaults', () => {
    expect(
      resolveInitialLocale({
        search: '?lang=zh',
        saved: 'en',
        envDefault: 'en',
        hostname: 'phone3d.popcornnn.xyz',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('zh')

    expect(
      resolveInitialLocale({
        search: '?lang=en-US',
        saved: 'zh',
        envDefault: 'zh',
        hostname: 'studio.popcornlab.cn',
        navigatorLanguage: 'zh-CN',
      }),
    ).toBe('en')
  })

  it('respects saved preference when URL omits ?lang=', () => {
    expect(
      resolveInitialLocale({
        search: '',
        saved: 'zh',
        envDefault: 'en',
        hostname: 'phone3d.popcornnn.xyz',
      }),
    ).toBe('zh')
  })

  it('defaults domestic .cn domains to zh and overseas public domains to en', () => {
    expect(
      resolveInitialLocale({
        search: '',
        hostname: 'studio.popcornlab.cn',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('zh')

    expect(
      resolveInitialLocale({
        search: '',
        hostname: 'phone3d.popcornnn.xyz',
        navigatorLanguage: 'zh-CN',
      }),
    ).toBe('en')
  })

  it('uses browser navigator language on loopback preview hosts with English fallback', () => {
    expect(
      resolveInitialLocale({
        search: '',
        hostname: '127.0.0.1',
        navigatorLanguage: 'zh-CN',
      }),
    ).toBe('zh')

    expect(
      resolveInitialLocale({
        search: '',
        hostname: 'localhost',
        navigatorLanguage: 'en-US',
      }),
    ).toBe('en')

    expect(
      resolveInitialLocale({
        search: '',
        hostname: '127.0.0.1',
        navigatorLanguage: null,
      }),
    ).toBe('en')
  })
})

describe('translations parity', () => {
  it('keeps identical non-empty keys in en and zh dictionaries', () => {
    const enKeys = Object.keys(translations.en).sort()
    const zhKeys = Object.keys(translations.zh).sort()
    expect(zhKeys).toEqual(enKeys)

    for (const key of enKeys) {
      const k = key as keyof typeof translations.en
      expect(translations.en[k].trim().length).toBeGreaterThan(0)
      expect(translations.zh[k].trim().length).toBeGreaterThan(0)
    }
  })
})
