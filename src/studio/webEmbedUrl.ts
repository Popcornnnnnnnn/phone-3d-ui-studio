export type NormalizedWebEmbedResult =
  | { ok: true; url: string; kind: 'figma' | 'web' }
  | { ok: false; error: string }

const FIGMA_EMBEDDABLE_PREFIX = /^\/(proto|design|file|deck|slides)(\/|$)/i
const EXPLICIT_SCHEME_WITH_SLASHES = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//
const BARE_HOST_PORT =
  /^(?:localhost|\[::1\]|(?:\d{1,3}\.){3}\d{1,3}|[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+):\d{1,5}(?:[/?#]|$)/i
const BARE_LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:[/?#]|$)/i
const ANY_SCHEME_PREFIX = /^[a-zA-Z][a-zA-Z0-9+.-]*:/

export function normalizeWebEmbedUrl(raw: string): NormalizedWebEmbedResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, error: 'Enter an http(s) website or Figma prototype link.' }
  }

  const hasExplicitScheme =
    EXPLICIT_SCHEME_WITH_SLASHES.test(trimmed) ||
    (!BARE_HOST_PORT.test(trimmed) && ANY_SCHEME_PREFIX.test(trimmed))
  const defaultScheme = BARE_LOOPBACK_HOST.test(trimmed) ? 'http://' : 'https://'
  const candidate = hasExplicitScheme ? trimmed : `${defaultScheme}${trimmed}`

  let parsed: URL
  try {
    parsed = new URL(candidate)
  } catch {
    return { ok: false, error: 'Enter a valid website or Figma URL.' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only http:// and https:// URLs are supported.' }
  }

  if (!parsed.hostname) {
    return { ok: false, error: 'Enter a valid hostname.' }
  }

  const host = parsed.hostname.toLowerCase()
  const isFigmaHost = host === 'figma.com' || host === 'www.figma.com'
  if (isFigmaHost) {
    if (parsed.pathname === '/embed') {
      return { ok: true, url: parsed.toString(), kind: 'figma' }
    }
    if (FIGMA_EMBEDDABLE_PREFIX.test(parsed.pathname)) {
      const embedUrl = new URL('https://www.figma.com/embed')
      embedUrl.searchParams.set('embed_host', 'phone3d')
      embedUrl.searchParams.set('url', parsed.toString())
      return { ok: true, url: embedUrl.toString(), kind: 'figma' }
    }
  }

  return { ok: true, url: parsed.toString(), kind: 'web' }
}
