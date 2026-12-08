import { describe, expect, it } from 'vitest'
import { pairingEndpoints } from './pairingEndpoints.mjs'

describe('pairingEndpoints', () => {
  it('filters out internal, non-IPv4, tunnel, and Apple AWDL/bridge interfaces', () => {
    const endpoints = pairingEndpoints(4319, {
      lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
      awdl0: [{ family: 'IPv4', internal: false, address: '169.254.1.2' }],
      utun4: [{ family: 'IPv4', internal: false, address: '10.0.0.2' }],
      bridge100: [{ family: 'IPv4', internal: false, address: '192.168.2.1' }],
      en0: [
        { family: 'IPv6', internal: false, address: 'fe80::1' },
        { family: 'IPv4', internal: false, address: '192.168.100.111' },
      ],
    })

    expect(endpoints).toEqual([
      {
        name: 'en0',
        url: 'ws://192.168.100.111:4319/',
        pairingURL: 'phone3dstudio://pair?bridge=ws%3A%2F%2F192.168.100.111%3A4319%2F',
      },
    ])
  })
})
