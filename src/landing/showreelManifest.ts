export type ShowreelChapterId = 'sync' | 'screen' | 'pose'

export type QuaternionTuple = [number, number, number, number]
export type Vector3Tuple = [number, number, number]

export interface ShowreelPoseSample {
  tMs: number
  q: QuaternionTuple
  p?: Vector3Tuple
}

export interface ShowreelTrackData {
  version: 1
  chapter: ShowreelChapterId
  offsetMs: number
  trimStartSec: number
  trimEndSec: number
  gain: number
  zeroQuat?: QuaternionTuple
  samples: ShowreelPoseSample[]
}

export interface ShowreelChapterAsset {
  mode: 'video' | 'composite' | 'screen'
  videoUrl?: string
  posterUrl?: string
  screenVideoUrl?: string
  trackUrl?: string
  offsetMs?: number
  mirrorVideo?: boolean
}

export interface ShowreelManifest {
  version: 1
  chapters: Partial<Record<ShowreelChapterId, ShowreelChapterAsset>>
}

const EMPTY_MANIFEST: ShowreelManifest = { version: 1, chapters: {} }

function normalizeQuat(q: QuaternionTuple): QuaternionTuple {
  const len = Math.hypot(q[0], q[1], q[2], q[3])
  if (len < 1e-8) return [0, 0, 0, 1]
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

function multiplyQuat(a: QuaternionTuple, b: QuaternionTuple): QuaternionTuple {
  const [ax, ay, az, aw] = a
  const [bx, by, bz, bw] = b
  return normalizeQuat([
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ])
}

function conjugateQuat(q: QuaternionTuple): QuaternionTuple {
  const [x, y, z, w] = normalizeQuat(q)
  return [-x, -y, -z, w]
}

function slerpQuat(aRaw: QuaternionTuple, bRaw: QuaternionTuple, t: number): QuaternionTuple {
  const a = normalizeQuat(aRaw)
  let b = normalizeQuat(bRaw)
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]

  // Keep shortest arc across antipodal quaternions.
  if (dot < 0) {
    dot = -dot
    b = [-b[0], -b[1], -b[2], -b[3]]
  }

  if (dot > 0.9995) {
    return normalizeQuat([
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
      a[3] + (b[3] - a[3]) * t,
    ])
  }

  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)))
  const sinTheta0 = Math.sin(theta0)
  const theta = theta0 * t
  const sinTheta = Math.sin(theta)
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0
  const s1 = sinTheta / sinTheta0

  return normalizeQuat([
    s0 * a[0] + s1 * b[0],
    s0 * a[1] + s1 * b[1],
    s0 * a[2] + s1 * b[2],
    s0 * a[3] + s1 * b[3],
  ])
}

function applyGainQuat(qRaw: QuaternionTuple, gain: number): QuaternionTuple {
  if (!Number.isFinite(gain) || Math.abs(gain - 1) < 1e-4) {
    return normalizeQuat(qRaw)
  }
  const qNorm = normalizeQuat(qRaw)
  const q: QuaternionTuple =
    qNorm[3] < 0 ? [-qNorm[0], -qNorm[1], -qNorm[2], -qNorm[3]] : qNorm
  const halfAngle = Math.acos(Math.min(1, Math.max(-1, q[3])))
  if (halfAngle < 1e-6) return [0, 0, 0, 1]
  const sinHalf = Math.sin(halfAngle)
  const scaledHalf = Math.min(Math.PI, Math.max(0, halfAngle * gain))
  const scale = Math.sin(scaledHalf) / sinHalf
  return normalizeQuat([
    q[0] * scale,
    q[1] * scale,
    q[2] * scale,
    Math.cos(scaledHalf),
  ])
}

export function sampleShowreelPose(
  track: ShowreelTrackData,
  videoTimeSec: number,
): { q: QuaternionTuple; p: Vector3Tuple } | null {
  const samples = track.samples
  if (!samples || samples.length === 0) return null

  const first = samples[0]
  const last = samples[samples.length - 1]
  const rawTargetMs = videoTimeSec * 1000 + (track.offsetMs ?? 0)
  const targetMs = Math.min(last.tMs, Math.max(first.tMs, rawTargetMs))

  let q: QuaternionTuple
  let p: Vector3Tuple

  if (samples.length === 1 || targetMs <= first.tMs) {
    q = normalizeQuat(first.q)
    p = first.p ? [...first.p] : [0, 0, 0]
  } else if (targetMs >= last.tMs) {
    q = normalizeQuat(last.q)
    p = last.p ? [...last.p] : [0, 0, 0]
  } else {
    let lo = 0
    let hi = samples.length - 1
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1
      if (samples[mid].tMs <= targetMs) lo = mid
      else hi = mid
    }
    const a = samples[lo]
    const b = samples[hi]
    const span = Math.max(1e-6, b.tMs - a.tMs)
    const alpha = Math.min(1, Math.max(0, (targetMs - a.tMs) / span))
    q = slerpQuat(a.q, b.q, alpha)
    const pa = a.p ?? [0, 0, 0]
    const pb = b.p ?? pa
    p = [
      pa[0] + (pb[0] - pa[0]) * alpha,
      pa[1] + (pb[1] - pa[1]) * alpha,
      pa[2] + (pb[2] - pa[2]) * alpha,
    ]
  }

  if (track.zeroQuat) {
    q = multiplyQuat(conjugateQuat(track.zeroQuat), q)
  }

  const gain = track.gain ?? 1
  q = applyGainQuat(q, gain)
  if (Math.abs(gain - 1) > 1e-4) {
    p = [p[0] * gain, p[1] * gain, p[2] * gain]
  }

  return { q, p }
}

let manifestPromise: Promise<ShowreelManifest> | null = null
const trackPromiseCache = new Map<string, Promise<ShowreelTrackData | null>>()

function resolveAssetPath(path: string): string {
  const base = import.meta.env.BASE_URL || './'
  const normalizedBase = base.endsWith('/') ? base : `${base}/`
  return path.startsWith('./')
    ? `${normalizedBase}${path.slice(2)}`
    : path.startsWith('/')
      ? path
      : `${normalizedBase}${path}`
}

export function loadShowreelManifest(): Promise<ShowreelManifest> {
  if (manifestPromise) return manifestPromise
  manifestPromise = fetch(resolveAssetPath('showreel/manifest.json'))
    .then(async (res) => {
      if (!res.ok) return EMPTY_MANIFEST
      const data = (await res.json()) as Partial<ShowreelManifest>
      if (!data || data.version !== 1 || typeof data.chapters !== 'object' || !data.chapters) {
        return EMPTY_MANIFEST
      }
      return { version: 1 as const, chapters: data.chapters }
    })
    .catch(() => EMPTY_MANIFEST)
  return manifestPromise
}

export function loadShowreelTrack(url: string): Promise<ShowreelTrackData | null> {
  if (!url) return Promise.resolve(null)
  const existing = trackPromiseCache.get(url)
  if (existing) return existing
  const promise = fetch(resolveAssetPath(url))
    .then(async (res) => {
      if (!res.ok) return null
      const data = (await res.json()) as Partial<ShowreelTrackData>
      if (!data || data.version !== 1 || !Array.isArray(data.samples)) return null
      return data as ShowreelTrackData
    })
    .catch(() => null)
  trackPromiseCache.set(url, promise)
  return promise
}

export function resolveShowreelAssetUrl(url: string): string {
  return resolveAssetPath(url)
}
