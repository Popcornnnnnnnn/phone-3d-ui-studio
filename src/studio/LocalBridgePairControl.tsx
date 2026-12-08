import { useCallback, useState } from 'react'
import { NativeDialog } from '../webplay/NativeDialog'
import { QrCodeSvg } from '../webplay/QrCodeSvg'
import { StudioSelect } from '../workspace/StudioSelect'
import { resolveBridgePairingHttpUrl } from './bridgePairingUrl'

interface BridgePairingEndpoint {
  name: string
  url: string
  pairingURL: string
}

interface BridgePairingPayload {
  ok: true
  bridgePort: number
  framePort: number
  endpoints: BridgePairingEndpoint[]
}

export function LocalBridgePairControl() {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [payload, setPayload] = useState<BridgePairingPayload | null>(null)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [copiedKey, setCopiedKey] = useState<'url' | 'adb' | null>(null)

  const loadPairing = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await fetch(resolveBridgePairingHttpUrl())
      if (!response.ok) {
        throw new Error(`Local bridge returned HTTP ${response.status}`)
      }
      const data = (await response.json()) as Partial<BridgePairingPayload>
      if (!data.ok || !Array.isArray(data.endpoints)) {
        throw new Error('Unexpected pairing response from local bridge.')
      }
      setPayload({
        ok: true,
        bridgePort: data.bridgePort ?? 4319,
        framePort: data.framePort ?? 4320,
        endpoints: data.endpoints,
      })
      setSelectedIndex(0)
    } catch (err) {
      setPayload(null)
      setError(
        err instanceof Error && err.message
          ? `Could not reach the local bridge (${err.message}). Run npm start or npm run bridge locally first.`
          : 'Could not reach the local bridge. Run npm start or npm run bridge locally first.',
      )
    } finally {
      setLoading(false)
    }
  }, [])

  const openDialog = useCallback(() => {
    setOpen(true)
    void loadPairing()
  }, [loadPairing])

  const selectedEndpoint = payload?.endpoints[selectedIndex] ?? payload?.endpoints[0] ?? null
  const adbCommand = payload
    ? `adb reverse tcp:${payload.bridgePort} tcp:${payload.bridgePort} && adb reverse tcp:${payload.framePort} tcp:${payload.framePort}`
    : 'adb reverse tcp:4319 tcp:4319 && adb reverse tcp:4320 tcp:4320'

  const copyText = useCallback(async (key: 'url' | 'adb', text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1600)
    } catch {
      /* ignore clipboard failure */
    }
  }, [])

  return (
    <>
      <button
        className="wide-button"
        type="button"
        onClick={openDialog}
      >
        Pair Local Phone (QR / USB)
      </button>

      <NativeDialog
        open={open}
        title="Pair Local Phone (Wi-Fi QR or USB)"
        onClose={() => setOpen(false)}
      >
        {loading && <p>Querying local bridge pairing endpoints…</p>}
        {error && <p role="alert">{error}</p>}
        {selectedEndpoint ? (
          <>
            <p>
              Scan with the iPhone or Android companion app on the same Wi-Fi network, or connect Android over USB.
            </p>
            {payload && payload.endpoints.length > 1 && (
              <div className="workspace-select-row">
                <span>Interface</span>
                <StudioSelect
                  ariaLabel="Interface"
                  variant="drawer"
                  align="right"
                  value={String(selectedIndex)}
                  options={payload.endpoints.map((ep, idx) => ({
                    value: String(idx),
                    label: `${ep.name} · ${ep.url}`,
                  }))}
                  onChange={(value) => setSelectedIndex(Number(value))}
                />
              </div>
            )}
            <div className="webplay-dialog-qr">
              <QrCodeSvg
                value={selectedEndpoint.pairingURL}
                size={200}
                label="Local bridge QR pairing code"
              />
              <code>{selectedEndpoint.url}</code>
            </div>
            <p className="source-description">
              Android USB: <code>{adbCommand}</code>
            </p>
          </>
        ) : (
          !loading &&
          !error && (
            <p>
              No non-loopback LAN IPv4 interface found. Connect via USB: <code>{adbCommand}</code>
            </p>
          )
        )}
        <div className="webplay-dialog-actions">
          {selectedEndpoint && (
            <button type="button" onClick={() => void copyText('url', selectedEndpoint.url)}>
              {copiedKey === 'url' ? 'Copied WS URL' : 'Copy WS URL'}
            </button>
          )}
          <button type="button" onClick={() => void copyText('adb', adbCommand)}>
            {copiedKey === 'adb' ? 'Copied adb command' : 'Copy adb reverse'}
          </button>
          <button type="button" onClick={() => void loadPairing()}>
            Refresh
          </button>
          <button type="button" autoFocus onClick={() => setOpen(false)}>
            Done
          </button>
        </div>
      </NativeDialog>
    </>
  )
}
