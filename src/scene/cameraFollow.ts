import { groundedTabletopPhoneCenterY, TABLETOP_PHONE_CENTER_Y, type ReviewView } from '../model/iphone17'

export const TABLETOP_HERO_OFFSET = [3.1, 2.55, 5.95] as const

export function trackedPhoneCenter(
  view: ReviewView,
  tabletop: boolean,
  quaternion?: readonly [number, number, number, number],
) {
  if (!tabletop || (view !== 'hero' && view !== 'calibration')) return null
  if (!quaternion) return TABLETOP_PHONE_CENTER_Y
  const [x, y, z, w] = quaternion
  return groundedTabletopPhoneCenterY({ x, y, z, w })
}

export interface PhoneCenterFollowStep {
  followedCenterY: number
  shiftY: number
}

export function phoneCenterFollowStep(
  followedCenterY: number,
  targetCenterY: number,
  deltaSeconds: number,
  responseRate = 12,
): PhoneCenterFollowStep {
  const safeDeltaSeconds = Math.max(0, deltaSeconds)
  const safeResponseRate = Math.max(0, responseRate)
  const amount = 1 - Math.exp(-safeDeltaSeconds * safeResponseRate)
  const nextCenterY =
    followedCenterY + (targetCenterY - followedCenterY) * amount

  return {
    followedCenterY: nextCenterY,
    shiftY: nextCenterY - followedCenterY,
  }
}
