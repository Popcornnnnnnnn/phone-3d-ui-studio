import { describe, expect, it } from 'vitest'
import { resolveBridgePairingHttpUrl } from './bridgePairingUrl'

describe('resolveBridgePairingHttpUrl', () => {
  it('derives loopback /pairing HTTP URL from ws:// and wss:// bridge URLs', () => {
    expect(resolveBridgePairingHttpUrl('ws://127.0.0.1:4319/?role=browser&clientId=abc')).toBe(
      'http://127.0.0.1:4319/pairing',
    )
    expect(resolveBridgePairingHttpUrl('wss://localhost:4399/?role=browser')).toBe(
      'https://localhost:4399/pairing',
    )
  })
})
