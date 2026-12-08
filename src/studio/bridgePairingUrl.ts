import { getDefaultBridgeUrl } from './useLivePhoneSource'

export function resolveBridgePairingHttpUrl(
  bridgeWsUrl = getDefaultBridgeUrl(),
): string {
  const url = new URL(bridgeWsUrl)
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:'
  url.pathname = '/pairing'
  url.search = ''
  url.hash = ''
  return url.toString()
}
