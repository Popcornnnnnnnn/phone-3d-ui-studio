import { describe, expect, it } from 'vitest'
import { sampleShowreelPose, type ShowreelTrackData } from './showreelManifest'

function makeTrack(overrides: Partial<ShowreelTrackData> = {}): ShowreelTrackData {
  const half45 = Math.sin(Math.PI / 8)
  const cos45 = Math.cos(Math.PI / 8)
  const half90 = Math.sin(Math.PI / 4)
  const cos90 = Math.cos(Math.PI / 4)

  return {
    version: 1,
    chapter: 'sync',
    offsetMs: 0,
    trimStartSec: 0,
    trimEndSec: 2,
    gain: 1,
    samples: [
      { tMs: 0, q: [0, 0, 0, 1], p: [0, 0, 0] },
      { tMs: 1000, q: [0, half45, 0, cos45], p: [0.2, 0.4, -0.2] },
      { tMs: 2000, q: [0, half90, 0, cos90], p: [0.4, 0.8, -0.4] },
    ],
    ...overrides,
  }
}

describe('sampleShowreelPose', () => {
  it('returns null when track has no samples', () => {
    expect(sampleShowreelPose(makeTrack({ samples: [] }), 0.5)).toBeNull()
  })

  it('clamps out-of-range timestamps and returns exact sample values', () => {
    const track = makeTrack()
    const before = sampleShowreelPose(track, -1)
    expect(before?.q).toEqual([0, 0, 0, 1])
    expect(before?.p).toEqual([0, 0, 0])

    const mid = sampleShowreelPose(track, 1)
    expect(mid?.q[1]).toBeCloseTo(Math.sin(Math.PI / 8), 5)
    expect(mid?.q[3]).toBeCloseTo(Math.cos(Math.PI / 8), 5)
    expect(mid?.p).toEqual([0.2, 0.4, -0.2])

    const after = sampleShowreelPose(track, 5)
    expect(after?.q[1]).toBeCloseTo(Math.sin(Math.PI / 4), 5)
    expect(after?.p).toEqual([0.4, 0.8, -0.4])
  })

  it('interpolates midpoint SLERP cleanly and respects antipodal shortest arc', () => {
    const s = Math.sin(Math.PI / 4)
    const c = Math.cos(Math.PI / 4)
    const track = makeTrack({
      samples: [
        { tMs: 0, q: [0, 0, 0, 1], p: [0, 0, 0] },
        // Negated quaternion represents identical 90deg Y rotation on opposite hemisphere.
        { tMs: 1000, q: [0, -s, 0, -c], p: [1, 2, 3] },
      ],
    })
    const mid = sampleShowreelPose(track, 0.5)
    expect(mid).not.toBeNull()
    expect(mid!.q[1]).toBeCloseTo(Math.sin(Math.PI / 8), 5)
    expect(mid!.q[3]).toBeCloseTo(Math.cos(Math.PI / 8), 5)
    expect(mid!.p[0]).toBeCloseTo(0.5, 5)
    expect(mid!.p[1]).toBeCloseTo(1.0, 5)
    expect(mid!.p[2]).toBeCloseTo(1.5, 5)
  })

  it('applies positive and negative offsetMs sync shifts accurately', () => {
    const trackPositive = makeTrack({ offsetMs: 500 })
    const sampleAhead = sampleShowreelPose(trackPositive, 0.5)
    expect(sampleAhead?.p).toEqual([0.2, 0.4, -0.2])

    const trackNegative = makeTrack({ offsetMs: -500 })
    const sampleBehind = sampleShowreelPose(trackNegative, 1.5)
    expect(sampleBehind?.p).toEqual([0.2, 0.4, -0.2])
  })

  it('applies zeroQuat calibration and rotation gain multiplier', () => {
    const half45 = Math.sin(Math.PI / 8)
    const cos45 = Math.cos(Math.PI / 8)
    const calibrated = sampleShowreelPose(
      makeTrack({ zeroQuat: [0, half45, 0, cos45] }),
      1,
    )
    expect(calibrated?.q[0]).toBeCloseTo(0, 5)
    expect(calibrated?.q[1]).toBeCloseTo(0, 5)
    expect(calibrated?.q[2]).toBeCloseTo(0, 5)
    expect(calibrated?.q[3]).toBeCloseTo(1, 5)

    const amplified = sampleShowreelPose(makeTrack({ gain: 1.5 }), 1)
    // 45deg * 1.5 = 67.5deg -> half-angle = 33.75deg (3*pi/16)
    expect(amplified?.q[1]).toBeCloseTo(Math.sin((3 * Math.PI) / 16), 5)
    expect(amplified?.q[3]).toBeCloseTo(Math.cos((3 * Math.PI) / 16), 5)
    expect(amplified?.p[0]).toBeCloseTo(0.3, 5)
  })
})
