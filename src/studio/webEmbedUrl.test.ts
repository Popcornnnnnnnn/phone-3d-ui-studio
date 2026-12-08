import { describe, expect, it } from 'vitest'
import { normalizeWebEmbedUrl } from './webEmbedUrl'

describe('normalizeWebEmbedUrl', () => {
  it('normalizes bare domains and preserves valid http/https links', () => {
    expect(normalizeWebEmbedUrl('example.com/demo')).toEqual({
      ok: true,
      url: 'https://example.com/demo',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('example.com:8080/demo')).toEqual({
      ok: true,
      url: 'https://example.com:8080/demo',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('http://127.0.0.1:3000/app')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:3000/app',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('localhost:3000')).toEqual({
      ok: true,
      url: 'http://localhost:3000/',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('localhost:3000/app')).toEqual({
      ok: true,
      url: 'http://localhost:3000/app',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('127.0.0.1:4317/demo')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:4317/demo',
      kind: 'web',
    })
    expect(normalizeWebEmbedUrl('[::1]:5173')).toEqual({
      ok: true,
      url: 'http://[::1]:5173/',
      kind: 'web',
    })
  })

  it('converts Figma design/proto/deck URLs to official embed URLs and preserves existing embed links', () => {
    const raw = 'https://www.figma.com/proto/abc123/My-App?node-id=1-2'
    expect(normalizeWebEmbedUrl(raw)).toEqual({
      ok: true,
      url: `https://www.figma.com/embed?embed_host=phone3d&url=${encodeURIComponent(raw)}`,
      kind: 'figma',
    })

    const already = 'https://www.figma.com/embed?embed_host=share&url=https%3A%2F%2Fwww.figma.com%2Ffile%2Fabc'
    expect(normalizeWebEmbedUrl(already)).toEqual({
      ok: true,
      url: already,
      kind: 'figma',
    })
  })

  it('rejects empty inputs and unsafe non-HTTP(S) schemes', () => {
    expect(normalizeWebEmbedUrl('   ').ok).toBe(false)
    expect(normalizeWebEmbedUrl('tel:12345').ok).toBe(false)
    expect(normalizeWebEmbedUrl('javascript:alert(1)').ok).toBe(false)
    expect(normalizeWebEmbedUrl('data:text/html,hi').ok).toBe(false)
    expect(normalizeWebEmbedUrl('file:///etc/passwd').ok).toBe(false)
  })
})
