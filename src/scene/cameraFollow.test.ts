import { describe, expect, it } from 'vitest'
import { PerspectiveCamera, Quaternion, Vector3 } from 'three'
import { PHONE_PROFILES, millimetersToScene } from '../../shared/phoneGeometry.mjs'
import { groundedTabletopPhoneCenterY } from '../model/iphone17'
import { phoneCenterFollowStep, TABLETOP_HERO_OFFSET, trackedPhoneCenter } from './cameraFollow'

describe('phoneCenterFollowStep', () => {
  it('moves the camera pivot toward the grounded phone center', () => {
    const step = phoneCenterFollowStep(0.2, 0.8, 1 / 60)

    expect(step.shiftY).toBeGreaterThan(0)
    expect(step.followedCenterY).toBeCloseTo(0.2 + step.shiftY)
    expect(step.followedCenterY).toBeLessThan(0.8)
  })

  it('preserves the user camera-to-target offset when the shift is shared', () => {
    const cameraY = 2.4
    const targetY = 0.65
    const originalOffset = cameraY - targetY
    const { shiftY } = phoneCenterFollowStep(0.5, 0.9, 1 / 60)

    expect(cameraY + shiftY - (targetY + shiftY)).toBeCloseTo(
      originalOffset,
    )
  })

  it('does not move on a paused or invalid negative frame delta', () => {
    expect(phoneCenterFollowStep(0.4, 0.9, 0).shiftY).toBe(0)
    expect(phoneCenterFollowStep(0.4, 0.9, -1).shiftY).toBe(0)
  })
})

describe('live hero framing', () => {
  it.each(['pixel-9', 'pixel-9-pro', 'pixel-9-pro-xl', 'iphone-17-pro-max'])(
    'keeps the entire %s in view through a tabletop lift and roll',
    (id) => {
      const phone = PHONE_PROFILES[id].bodyMm
      const camera = new PerspectiveCamera(34, 4 / 3, 0.1, 100)
      for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 0, 1)]) {
        for (let i = 0; i <= 18; i++) {
          const q = new Quaternion().setFromAxisAngle(axis, -i * Math.PI / 36)
          const y = trackedPhoneCenter('hero', true, q.toArray())!
          expect(y).toBeCloseTo(groundedTabletopPhoneCenterY(q))
          camera.position.set(...TABLETOP_HERO_OFFSET)
          camera.position.y += y
          camera.lookAt(0, y, 0)
          camera.updateMatrixWorld()
          for (const x of [-1, 1]) for (const h of [-1, 1]) for (const z of [-1, 1]) {
            const corner = new Vector3(x * phone.width, h * phone.height, z * phone.depth)
              .multiplyScalar(millimetersToScene(0.5)).applyQuaternion(q)
            corner.y += y
            corner.project(camera)
            expect(Math.abs(corner.x)).toBeLessThan(1)
            expect(Math.abs(corner.y)).toBeLessThan(0.9)
          }
        }
      }
    },
  )

  it('leaves unpaired and fixed review cameras alone', () => {
    expect(trackedPhoneCenter('hero', false)).toBeNull()
    expect(trackedPhoneCenter('back', true)).toBeNull()
  })
})
