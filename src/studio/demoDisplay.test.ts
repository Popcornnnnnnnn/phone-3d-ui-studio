import { describe, expect, it, vi } from 'vitest'
import { createAdaptiveAndroidProfile, PHONE_PROFILES } from '../../shared/phoneGeometry.mjs'
import { fittedPhoneDisplayMetrics } from '../model/publicPhoneAssets'
import { DEMO_SCREENS, DemoScreenRenderer } from './demoScreens'
import { screenContentScale } from './screenMedia'

const profiles = [
  ...Object.values(PHONE_PROFILES),
  createAdaptiveAndroidProfile({ screenWidth: 412, screenHeight: 720 }),
  createAdaptiveAndroidProfile({ screenWidth: 320, screenHeight: 900 }),
]

describe('demo display fitting', () => {
  it.each(DEMO_SCREENS)('redraws $label edge to edge while switching models', ({ id }) => {
    const fillRect = vi.fn()
    const gradient = { addColorStop() {} }
    const context = new Proxy({
      fillRect,
      createLinearGradient: () => gradient,
      createRadialGradient: () => gradient,
    }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) })
    const canvas = { width: 0, height: 0, getContext: () => context }
    vi.stubGlobal('document', { createElement: () => canvas })
    try {
      const renderer = new DemoScreenRenderer()
      renderer.handleControl('select-screen', id)
      const state = renderer.handleControl('next-track')
      const { media } = renderer
      const dispose = vi.spyOn(media.texture, 'dispose')
      for (const profile of profiles) {
        const { displayWidth, displayHeight } = fittedPhoneDisplayMetrics(profile)
        const aspect = displayWidth / displayHeight
        const oldHeight = canvas.height
        fillRect.mockClear()
        dispose.mockClear()
        media.fitDisplay!(aspect)
        media.fitDisplay!(aspect)
        expect(canvas.height).toBe(Math.round(canvas.width / aspect))
        expect(media.height).toBe(canvas.height)
        expect(screenContentScale(media, aspect)).toEqual([1, 1])
        expect(renderer.getState()).toEqual(state)
        expect(dispose).toHaveBeenCalledTimes(oldHeight === canvas.height ? 0 : 1)
        if (oldHeight !== canvas.height) {
          expect(fillRect).toHaveBeenCalledWith(0, 0, canvas.width, canvas.height)
        }
      }
      renderer.dispose()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('still preserves the aspect of recordings and live screen textures', () => {
    const base = { width: 1920, height: 1080, name: 'Captured screen' }
    const target = 1080 / 2424
    const expected = [1, target / (1920 / 1080)]
    expect(screenContentScale({ ...base, kind: 'texture', texture: {} as import('three').Texture }, target)).toEqual(expected)
    expect(screenContentScale({ ...base, kind: 'video', element: {} as HTMLVideoElement }, target)).toEqual(expected)
  })
})
