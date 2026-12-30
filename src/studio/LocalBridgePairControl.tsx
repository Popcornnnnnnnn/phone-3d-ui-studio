import { useCallback, useState } from 'react'
import { useI18n } from '../i18n'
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
  const { locale, t } = useI18n()
  const zh = locale === 'zh'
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
      const detail = err instanceof Error && err.message ? ` (${err.message})` : ''
      setError(
        zh
          ? `无法连接本地桥接服务${detail}。请先在电脑终端运行 npm start 或 npm run bridge。`
          : `Could not reach the local bridge${detail}. Run npm start or npm run bridge locally first.`,
      )
    } finally {
      setLoading(false)
    }
  }, [zh])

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
        {locale === 'zh' ? '本地桥接配对（局域网扫码 / USB）' : 'Pair Local Phone (QR / USB)'}
      </button>

      <NativeDialog
        open={open}
        title={zh ? '本地桥接配对（Wi-Fi 扫码 / USB）' : 'Pair Local Phone (Wi-Fi QR or USB)'}
        className="local-bridge-dialog"
        onClose={() => setOpen(false)}
      >
        {loading && <p>{zh ? '正在查询本地桥接配对地址…' : 'Querying local bridge pairing endpoints…'}</p>}
        {error && <p role="alert">{error}</p>}
        {selectedEndpoint ? (
          <>
            <p>
              {zh
                ? '使用同一 Wi-Fi 下的 iPhone 或 Android 伴侣 App 扫码，或通过 USB 数据线连接 Android。'
                : 'Scan with the iPhone or Android companion app on the same Wi-Fi network, or connect Android over USB.'}
            </p>
            {payload && payload.endpoints.length > 1 && (
              <div className="workspace-select-row">
                <span>{zh ? '网卡接口' : 'Interface'}</span>
                <StudioSelect
                  ariaLabel={zh ? '网卡接口' : 'Interface'}
                  variant="drawer"
                  align="right"
                  value={String(selectedIndex)}
                  options={payload.endpoints.map((ep, idx) => ({
                    value: String(idx),
                    label: `${ep.name} · ${ep.url.replace(/^wss?:\/\//, '').replace(/\/$/, '')}`,
                  }))}
                  onChange={(value) => setSelectedIndex(Number(value))}
                />
              </div>
            )}
            <div className="webplay-dialog-qr">
              <QrCodeSvg
                value={selectedEndpoint.pairingURL}
                size={200}
                label={zh ? '本地桥接配对二维码' : 'Local bridge QR pairing code'}
              />
              <code>{selectedEndpoint.url}</code>
            </div>
            <div className="experience-guide-cmd local-bridge-cmd">
              <span>{zh ? 'Android USB 有线连接：' : 'Android USB command:'}</span>
              <code>{adbCommand}</code>
            </div>
          </>
        ) : (
          !loading &&
          !error && (
            <p>
              {zh
                ? '未检测到非回环局域网 IPv4 地址，请通过 USB 连接：'
                : 'No non-loopback LAN IPv4 interface found. Connect via USB: '}
              <code>{adbCommand}</code>
            </p>
          )
        )}
        <div className="webplay-dialog-actions">
          {selectedEndpoint && (
            <button type="button" onClick={() => void copyText('url', selectedEndpoint.url)}>
              {copiedKey === 'url'
                ? (zh ? '已复制 WS 地址' : 'Copied WS URL')
                : (zh ? '复制 WS 地址' : 'Copy WS URL')}
            </button>
          )}
          <button type="button" onClick={() => void copyText('adb', adbCommand)}>
            {copiedKey === 'adb'
              ? (zh ? '已复制 adb 命令' : 'Copied adb command')
              : (zh ? '复制 adb reverse' : 'Copy adb reverse')}
          </button>
          <button type="button" onClick={() => void loadPairing()}>
            {zh ? '刷新' : 'Refresh'}
          </button>
          <button type="button" className="pair-dialog-done" autoFocus onClick={() => setOpen(false)}>
            {t.done}
          </button>
        </div>
      </NativeDialog>
    </>
  )
}
