import {
  parseWebPlayMessage,
  ROOM_REPLACED_CLOSE_CODE,
  type WebPlayGameMessage,
  type WebPlayRole,
  type WebPlaySignalMessage,
} from '../../shared/webPlayProtocol.mjs'

export type RoomConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'waiting-peer'
  | 'paired-relay'
  | 'paired-p2p'
  | 'unavailable'
  | 'replaced'
  | 'closed'

export type RoomIceState = RTCIceConnectionState | 'idle'

export interface RoomTelemetry {
  rttMs: number | null
  iceState: RoomIceState
  p2pAttempts: number
}

export interface RoomConnectionOptions {
  roomCode: string
  role: WebPlayRole
  signalingOrigin?: string
  onStatus?: (status: RoomConnectionStatus) => void
  onTelemetry?: (telemetry: RoomTelemetry) => void
  onMessage?: (message: WebPlayGameMessage) => void
  onRemoteVideoStream?: (stream: MediaStream | null) => void
  onError?: (reason: string) => void
  WebSocketCtor?: typeof WebSocket
  RTCPeerConnectionCtor?: typeof RTCPeerConnection
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
]

export function resolveSignalingWsUrl(roomCode: string, role: WebPlayRole, originOverride?: string): string {
  const rawOrigin =
    originOverride ||
    (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SIGNALING_ORIGIN) ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4317')
  const url = new URL(rawOrigin)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.pathname = `/api/room/${encodeURIComponent(roomCode)}`
  url.search = `?role=${encodeURIComponent(role)}`
  return url.toString()
}

const MAX_PENDING_ICE_CANDIDATES = 64
const RELIABLE_CHANNEL_LABEL = 'phone3d'
const UNRELIABLE_POSE_CHANNEL_LABEL = 'phone3d-pose'
const PING_INITIAL_DELAY_MS = 250
const PING_INTERVAL_MS = 2500
const AUTO_P2P_RETRY_DELAY_MS = 2500
const ICE_STALL_TIMEOUT_MS = 6000
const ICE_DISCONNECTED_FALLBACK_MS = 2000
const MAX_AUTO_P2P_RETRIES = 1
const DROPPABLE_DC_BUFFER_LIMIT = 2048
const DROPPABLE_WS_BUFFER_LIMIT = 1024

interface LowLatencyRtpReceiver extends RTCRtpReceiver {
  playoutDelayHint?: number
}

export class RoomConnection {
  private readonly options: RoomConnectionOptions
  private ws: WebSocket | null = null
  private pc: RTCPeerConnection | null = null
  private reliableChannel: RTCDataChannel | null = null
  private unreliableChannel: RTCDataChannel | null = null
  private remoteVideoStream: MediaStream | null = null
  private status: RoomConnectionStatus = 'idle'
  private everOpened = false
  private closedByUser = false
  private replaced = false
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private pingStartTimer: ReturnType<typeof setTimeout> | undefined
  private pingIntervalTimer: ReturnType<typeof setInterval> | undefined
  private p2pRetryTimer: ReturnType<typeof setTimeout> | undefined
  private iceStallTimer: ReturnType<typeof setTimeout> | undefined
  private disconnectFallbackTimer: ReturnType<typeof setTimeout> | undefined
  private attempt = 0
  private autoP2PRetries = 0
  private localDescriptionSent = false
  private pendingLocalIceCandidates: RTCIceCandidateInit[] = []
  private remoteDescriptionSet = false
  private pendingIceCandidates: RTCIceCandidateInit[] = []
  private telemetry: RoomTelemetry = {
    rttMs: null,
    iceState: 'idle',
    p2pAttempts: 0,
  }

  constructor(options: RoomConnectionOptions) {
    this.options = options
  }

  getStatus(): RoomConnectionStatus {
    return this.status
  }

  getTelemetry(): RoomTelemetry {
    return { ...this.telemetry }
  }

  private updateTelemetry(patch: Partial<RoomTelemetry>) {
    const next: RoomTelemetry = {
      rttMs: patch.rttMs !== undefined ? patch.rttMs : this.telemetry.rttMs,
      iceState: patch.iceState !== undefined ? patch.iceState : this.telemetry.iceState,
      p2pAttempts: patch.p2pAttempts !== undefined ? patch.p2pAttempts : this.telemetry.p2pAttempts,
    }
    if (
      next.rttMs === this.telemetry.rttMs &&
      next.iceState === this.telemetry.iceState &&
      next.p2pAttempts === this.telemetry.p2pAttempts
    ) {
      return
    }
    this.telemetry = next
    this.options.onTelemetry?.({ ...next })
  }

  private stopPingLoop() {
    clearTimeout(this.pingStartTimer)
    clearInterval(this.pingIntervalTimer)
    this.pingStartTimer = undefined
    this.pingIntervalTimer = undefined
  }

  private sendPingProbe() {
    if (this.closedByUser || this.replaced) return
    if (this.status !== 'paired-p2p' && this.status !== 'paired-relay') return
    const now = Date.now()
    if (this.status === 'paired-p2p') {
      const channel =
        this.unreliableChannel?.readyState === 'open'
          ? this.unreliableChannel
          : this.reliableChannel?.readyState === 'open'
            ? this.reliableChannel
            : null
      if (channel) {
        try {
          channel.send(JSON.stringify({ type: 'ping', atMs: now }))
        } catch {
          // ignore transient channel send error
        }
        return
      }
    }
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        // Use peer-ping over WebSocket relay so RTT measures true end-to-end
        // Desktop <-> Relay <-> Phone latency rather than single-hop edge echo.
        this.ws.send(JSON.stringify({ type: 'peer-ping', atMs: now }))
      } catch {
        // ignore transient ws send error
      }
    }
  }

  private syncPingLoop(status: RoomConnectionStatus) {
    if (status === 'paired-p2p' || status === 'paired-relay') {
      this.stopPingLoop()
      this.pingStartTimer = setTimeout(() => {
        this.sendPingProbe()
        this.pingIntervalTimer = setInterval(() => {
          this.sendPingProbe()
        }, PING_INTERVAL_MS)
      }, PING_INITIAL_DELAY_MS)
    } else {
      this.stopPingLoop()
      this.updateTelemetry({ rttMs: null })
    }
  }

  private setStatus(next: RoomConnectionStatus) {
    if (this.status === next) return
    const prev = this.status
    this.status = next
    if (next === 'paired-p2p') {
      clearTimeout(this.p2pRetryTimer)
      clearTimeout(this.iceStallTimer)
      clearTimeout(this.disconnectFallbackTimer)
      this.p2pRetryTimer = undefined
      this.iceStallTimer = undefined
      this.disconnectFallbackTimer = undefined
      this.autoP2PRetries = 0
      if (prev === 'paired-relay') {
        this.updateTelemetry({ rttMs: null })
      }
    } else if (next === 'paired-relay' && prev === 'paired-p2p') {
      this.updateTelemetry({ rttMs: null })
    }
    this.syncPingLoop(next)
    this.options.onStatus?.(next)
  }

  connect() {
    this.closedByUser = false
    this.replaced = false
    clearTimeout(this.retryTimer)
    this.openSocket()
  }

  retryP2P(): boolean {
    if (this.closedByUser || this.replaced) return false
    if (this.options.role !== 'desktop') return false
    if (this.status !== 'paired-relay' && this.status !== 'paired-p2p') return false
    if (this.ws?.readyState !== WebSocket.OPEN) return false
    clearTimeout(this.p2pRetryTimer)
    this.p2pRetryTimer = undefined
    this.teardownPeer()
    this.setStatus('paired-relay')
    void this.startPeerAsOfferer()
    return true
  }

  private scheduleAutoP2PRetry() {
    if (this.options.role !== 'desktop' || this.closedByUser || this.replaced) return
    if (this.autoP2PRetries >= MAX_AUTO_P2P_RETRIES) return
    if (this.p2pRetryTimer !== undefined) return
    this.autoP2PRetries += 1
    this.p2pRetryTimer = setTimeout(() => {
      this.p2pRetryTimer = undefined
      if (this.closedByUser || this.replaced) return
      if (this.status === 'paired-relay' && this.ws?.readyState === WebSocket.OPEN) {
        void this.startPeerAsOfferer()
      }
    }, AUTO_P2P_RETRY_DELAY_MS)
  }

  private closeCurrentSocket() {
    if (!this.ws) return
    const prev = this.ws
    this.ws = null
    prev.onopen = null
    prev.onmessage = null
    prev.onerror = null
    prev.onclose = null
    try {
      prev.close()
    } catch {
      // ignore
    }
  }

  private openSocket() {
    const WS = this.options.WebSocketCtor ?? globalThis.WebSocket
    if (!WS) {
      this.setStatus('unavailable')
      return
    }
    this.closeCurrentSocket()
    this.teardownPeer()
    this.autoP2PRetries = 0
    this.setStatus('connecting')
    const url = resolveSignalingWsUrl(this.options.roomCode, this.options.role, this.options.signalingOrigin)
    const socket = new WS(url)
    this.ws = socket

    socket.onopen = () => {
      if (this.ws !== socket || this.closedByUser || this.replaced) return
      this.everOpened = true
      this.attempt = 0
    }

    socket.onmessage = (event) => {
      if (this.ws !== socket || this.closedByUser || this.replaced) return
      this.handleRawPayload(event.data, 'ws')
    }

    socket.onerror = () => {
      // Handled in onclose
    }

    socket.onclose = (event?: { code?: number; reason?: string }) => {
      if (this.ws !== socket) return
      this.ws = null
      this.teardownPeer()
      if (this.closedByUser) {
        this.setStatus('closed')
        return
      }
      if (event?.code === ROOM_REPLACED_CLOSE_CODE) {
        this.replaced = true
        clearTimeout(this.retryTimer)
        this.options.onError?.(event.reason || 'Replaced by new connection')
        this.setStatus('replaced')
        return
      }
      if (!this.everOpened && this.attempt >= 1) {
        this.setStatus('unavailable')
        return
      }
      this.setStatus(this.everOpened ? 'connecting' : 'unavailable')
      const delayMs = Math.min(800 * 2 ** Math.min(this.attempt++, 4), 6000)
      this.retryTimer = setTimeout(() => {
        if (!this.closedByUser && !this.replaced) this.openSocket()
      }, delayMs)
    }
  }

  private handleRawPayload(raw: unknown, via: 'ws' | 'dc' = 'ws') {
    if (typeof raw !== 'string') return
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      return
    }
    const msg = parseWebPlayMessage(parsedJson)
    if (!msg) return

    switch (msg.type) {
      case 'room-joined':
        this.autoP2PRetries = 0
        this.teardownPeer()
        if (msg.peerConnected) {
          this.setStatus('paired-relay')
          if (this.options.role === 'desktop') void this.startPeerAsOfferer()
        } else {
          this.setStatus('waiting-peer')
        }
        return
      case 'peer-joined':
        this.autoP2PRetries = 0
        this.teardownPeer()
        this.setStatus('paired-relay')
        if (this.options.role === 'desktop') void this.startPeerAsOfferer()
        return
      case 'peer-left':
        this.autoP2PRetries = 0
        this.teardownPeer()
        this.setStatus('waiting-peer')
        return
      case 'rtc-offer':
        if (
          this.options.role === 'phone' &&
          (this.status === 'paired-relay' || this.status === 'paired-p2p')
        ) {
          void this.acceptOffer(msg.sdp)
        }
        return
      case 'rtc-answer':
        if (this.options.role === 'desktop' && this.pc) {
          const pc = this.pc
          void pc
            .setRemoteDescription({ type: 'answer', sdp: msg.sdp })
            .then(() => {
              if (this.pc !== pc) return
              this.remoteDescriptionSet = true
              return this.flushPendingIceCandidates(pc)
            })
            .catch(() => {})
        }
        return
      case 'rtc-ice':
        if (this.pc && this.remoteDescriptionSet) {
          void this.pc.addIceCandidate(msg.candidate).catch(() => {})
        } else if (
          (this.pc || this.status === 'paired-relay' || this.status === 'paired-p2p') &&
          this.pendingIceCandidates.length < MAX_PENDING_ICE_CANDIDATES
        ) {
          this.pendingIceCandidates.push(msg.candidate)
        }
        return
      case 'room-error':
        this.options.onError?.(msg.message)
        return
      case 'peer-ping':
        this.sendSignal({ type: 'peer-pong', atMs: msg.atMs })
        return
      case 'peer-pong': {
        if (this.status !== 'paired-relay') return
        const sample = Date.now() - msg.atMs
        if (Number.isFinite(sample) && sample >= 0 && sample < 30_000) {
          const prev = this.telemetry.rttMs
          const smoothed = prev === null ? Math.round(sample) : Math.round(prev * 0.35 + sample * 0.65)
          this.updateTelemetry({ rttMs: smoothed })
        }
        return
      }
      case 'ping': {
        const pongPayload = JSON.stringify({ type: 'pong', atMs: msg.atMs })
        if (via === 'dc') {
          const channel =
            this.unreliableChannel?.readyState === 'open'
              ? this.unreliableChannel
              : this.reliableChannel?.readyState === 'open'
                ? this.reliableChannel
                : null
          if (channel) {
            try {
              channel.send(pongPayload)
            } catch {
              // ignore
            }
            return
          }
        }
        this.sendSignal({ type: 'pong', atMs: msg.atMs })
        return
      }
      case 'pong': {
        if (via === 'dc' && this.status !== 'paired-p2p') return
        if (via === 'ws' && this.status !== 'paired-relay') return
        const sample = Date.now() - msg.atMs
        if (Number.isFinite(sample) && sample >= 0 && sample < 30_000) {
          const prev = this.telemetry.rttMs
          const smoothed = prev === null ? Math.round(sample) : Math.round(prev * 0.35 + sample * 0.65)
          this.updateTelemetry({ rttMs: smoothed })
        }
        return
      }
      default:
        this.options.onMessage?.(msg)
    }
  }

  private async flushPendingIceCandidates(pc: RTCPeerConnection) {
    while (this.pendingIceCandidates.length > 0) {
      if (this.pc !== pc) return
      const candidate = this.pendingIceCandidates.shift()!
      try {
        await pc.addIceCandidate(candidate)
      } catch {
        // ignore stale or invalid candidate
      }
    }
  }

  private flushPendingLocalIceCandidates(pc: RTCPeerConnection) {
    while (this.pendingLocalIceCandidates.length > 0) {
      if (this.pc !== pc) return
      const candidate = this.pendingLocalIceCandidates.shift()!
      this.sendSignal({ type: 'rtc-ice', candidate })
    }
  }

  private hasOpenDataChannel(): boolean {
    return (
      this.reliableChannel?.readyState === 'open' ||
      this.unreliableChannel?.readyState === 'open'
    )
  }

  private clearRemoteVideoStream() {
    if (this.remoteVideoStream === null) return
    this.remoteVideoStream = null
    this.options.onRemoteVideoStream?.(null)
  }

  private createPeerConnection(options?: { keepIncomingIce?: boolean }): RTCPeerConnection | null {
    const PC = this.options.RTCPeerConnectionCtor ?? globalThis.RTCPeerConnection
    if (!PC) return null
    this.teardownPeer(options)
    const pc = new PC({ iceServers: ICE_SERVERS })
    this.pc = pc
    this.localDescriptionSent = false
    this.pendingLocalIceCandidates = []
    this.updateTelemetry({
      iceState: pc.iceConnectionState ?? 'new',
      p2pAttempts: this.telemetry.p2pAttempts + 1,
    })

    pc.onicecandidate = (event) => {
      if (!event.candidate || this.pc !== pc) return
      const candidate =
        typeof event.candidate.toJSON === 'function'
          ? event.candidate.toJSON()
          : (event.candidate as RTCIceCandidateInit)
      if (!candidate.candidate) return
      if (this.localDescriptionSent) {
        this.sendSignal({ type: 'rtc-ice', candidate })
      } else if (this.pendingLocalIceCandidates.length < MAX_PENDING_ICE_CANDIDATES) {
        this.pendingLocalIceCandidates.push(candidate)
      }
    }

    pc.oniceconnectionstatechange = () => {
      if (this.pc !== pc) return
      const nextIce = pc.iceConnectionState
      this.updateTelemetry({ iceState: nextIce })
      if (nextIce === 'connected' || nextIce === 'completed') {
        clearTimeout(this.iceStallTimer)
        clearTimeout(this.disconnectFallbackTimer)
        this.iceStallTimer = undefined
        this.disconnectFallbackTimer = undefined
        return
      }
      if (nextIce === 'failed') {
        clearTimeout(this.iceStallTimer)
        clearTimeout(this.disconnectFallbackTimer)
        this.iceStallTimer = undefined
        this.disconnectFallbackTimer = undefined
        this.clearRemoteVideoStream()
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.teardownPeer()
          this.setStatus('paired-relay')
          this.scheduleAutoP2PRetry()
        }
      } else if (nextIce === 'disconnected') {
        if (!this.hasOpenDataChannel() && this.ws?.readyState === WebSocket.OPEN) {
          this.setStatus('paired-relay')
        }
        if (this.disconnectFallbackTimer === undefined) {
          this.disconnectFallbackTimer = setTimeout(() => {
            this.disconnectFallbackTimer = undefined
            if (this.pc !== pc || this.closedByUser || this.replaced) return
            if (pc.iceConnectionState === 'disconnected') {
              this.teardownPeer()
              if (this.ws?.readyState === WebSocket.OPEN) {
                this.setStatus('paired-relay')
                this.scheduleAutoP2PRetry()
              }
            }
          }, ICE_DISCONNECTED_FALLBACK_MS)
        }
      }
    }

    pc.ontrack = (event) => {
      if (this.pc !== pc || event.track.kind !== 'video') return
      const receiver = event.receiver as LowLatencyRtpReceiver | undefined
      if (receiver) {
        if ('playoutDelayHint' in receiver) {
          receiver.playoutDelayHint = 0
        }
        if ('jitterBufferTarget' in receiver) {
          receiver.jitterBufferTarget = 0
        }
      }
      const stream =
        event.streams?.[0] ??
        (typeof MediaStream === 'function' ? new MediaStream([event.track]) : null)
      if (!stream) return
      this.remoteVideoStream = stream
      this.options.onRemoteVideoStream?.(stream)
      event.track.onended = () => {
        if (this.pc === pc && this.remoteVideoStream === stream) {
          this.clearRemoteVideoStream()
        }
      }
    }

    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return
      if (pc.connectionState === 'failed') {
        this.clearRemoteVideoStream()
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.teardownPeer()
          this.setStatus('paired-relay')
          this.scheduleAutoP2PRetry()
        }
      } else if (pc.connectionState === 'disconnected') {
        if (!this.hasOpenDataChannel() && this.ws?.readyState === WebSocket.OPEN) {
          this.setStatus('paired-relay')
        }
      }
    }

    return pc
  }

  private bindDataChannel(channel: RTCDataChannel, kind: 'reliable' | 'unreliable') {
    if (kind === 'unreliable') {
      this.unreliableChannel = channel
    } else {
      this.reliableChannel = channel
    }
    const isCurrent = () =>
      (kind === 'unreliable' ? this.unreliableChannel : this.reliableChannel) === channel

    channel.onopen = () => {
      if (!isCurrent()) return
      this.setStatus('paired-p2p')
    }
    channel.onclose = () => {
      if (!isCurrent()) return
      if (kind === 'unreliable') {
        this.unreliableChannel = null
      } else {
        this.reliableChannel = null
      }
      if (!this.hasOpenDataChannel() && this.ws?.readyState === WebSocket.OPEN && this.status === 'paired-p2p') {
        this.setStatus('paired-relay')
      }
    }
    channel.onmessage = (event) => {
      if (!isCurrent()) return
      this.handleRawPayload(event.data, 'dc')
    }
    if (channel.readyState === 'open') {
      this.setStatus('paired-p2p')
    }
  }

  private async startPeerAsOfferer() {
    const pc = this.createPeerConnection()
    if (!pc) return
    try {
      if (typeof pc.addTransceiver === 'function') {
        pc.addTransceiver('video', { direction: 'recvonly' })
      }
      const reliable = pc.createDataChannel(RELIABLE_CHANNEL_LABEL, { ordered: true })
      this.bindDataChannel(reliable, 'reliable')
      const unreliable = pc.createDataChannel(UNRELIABLE_POSE_CHANNEL_LABEL, {
        ordered: false,
        maxRetransmits: 0,
      })
      this.bindDataChannel(unreliable, 'unreliable')
      const offer = await pc.createOffer()
      if (this.pc !== pc) return
      await pc.setLocalDescription(offer)
      if (this.pc !== pc) return
      if (offer.sdp) {
        this.sendSignal({ type: 'rtc-offer', sdp: offer.sdp })
        this.localDescriptionSent = true
        this.flushPendingLocalIceCandidates(pc)
        clearTimeout(this.iceStallTimer)
        this.iceStallTimer = setTimeout(() => {
          this.iceStallTimer = undefined
          if (this.pc !== pc || this.closedByUser || this.replaced) return
          if (!this.hasOpenDataChannel() && this.status === 'paired-relay') {
            this.scheduleAutoP2PRetry()
          }
        }, ICE_STALL_TIMEOUT_MS)
      }
    } catch {
      // Relay remains active seamlessly.
    }
  }

  private async acceptOffer(sdp: string) {
    const pc = this.createPeerConnection({ keepIncomingIce: this.pc === null })
    if (!pc) return
    if (this.status === 'paired-p2p' && this.ws?.readyState === WebSocket.OPEN) {
      this.setStatus('paired-relay')
    }
    pc.ondatachannel = (event) => {
      if (this.pc !== pc) return
      const kind =
        event.channel.label === UNRELIABLE_POSE_CHANNEL_LABEL ? 'unreliable' : 'reliable'
      this.bindDataChannel(event.channel, kind)
    }
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp })
      if (this.pc !== pc) return
      this.remoteDescriptionSet = true
      await this.flushPendingIceCandidates(pc)
      if (this.pc !== pc) return
      const answer = await pc.createAnswer()
      if (this.pc !== pc) return
      await pc.setLocalDescription(answer)
      if (this.pc !== pc) return
      if (answer.sdp) {
        this.sendSignal({ type: 'rtc-answer', sdp: answer.sdp })
        this.localDescriptionSent = true
        this.flushPendingLocalIceCandidates(pc)
      }
    } catch {
      // Relay remains active seamlessly.
    }
  }

  private closeDataChannel(channel: RTCDataChannel | null) {
    if (!channel) return
    channel.onopen = null
    channel.onclose = null
    channel.onmessage = null
    try { channel.close() } catch { /* ignore */ }
  }

  private teardownPeer(options?: { keepIncomingIce?: boolean }) {
    clearTimeout(this.p2pRetryTimer)
    clearTimeout(this.iceStallTimer)
    clearTimeout(this.disconnectFallbackTimer)
    this.p2pRetryTimer = undefined
    this.iceStallTimer = undefined
    this.disconnectFallbackTimer = undefined
    this.localDescriptionSent = false
    this.pendingLocalIceCandidates = []
    this.remoteDescriptionSet = false
    if (!options?.keepIncomingIce) {
      this.pendingIceCandidates = []
    }
    this.closeDataChannel(this.reliableChannel)
    this.reliableChannel = null
    this.closeDataChannel(this.unreliableChannel)
    this.unreliableChannel = null
    this.clearRemoteVideoStream()
    if (this.pc) {
      this.pc.onicecandidate = null
      this.pc.oniceconnectionstatechange = null
      this.pc.onconnectionstatechange = null
      this.pc.ondatachannel = null
      this.pc.ontrack = null
      try { this.pc.close() } catch { /* ignore */ }
      this.pc = null
    }
    this.updateTelemetry({ iceState: 'idle' })
  }

  private sendSignal(msg: WebPlaySignalMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  send(msg: WebPlayGameMessage, options?: { droppable?: boolean }): boolean {
    const payload = JSON.stringify(msg)
    if (options?.droppable && this.unreliableChannel?.readyState === 'open') {
      if (this.unreliableChannel.bufferedAmount > DROPPABLE_DC_BUFFER_LIMIT) return false
      this.unreliableChannel.send(payload)
      return true
    }
    if (this.reliableChannel?.readyState === 'open') {
      if (options?.droppable && this.reliableChannel.bufferedAmount > DROPPABLE_DC_BUFFER_LIMIT) return false
      this.reliableChannel.send(payload)
      return true
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (options?.droppable && this.ws.bufferedAmount > DROPPABLE_WS_BUFFER_LIMIT) return false
      this.ws.send(payload)
      return true
    }
    return false
  }

  close() {
    this.closedByUser = true
    this.replaced = false
    clearTimeout(this.retryTimer)
    this.stopPingLoop()
    this.teardownPeer()
    this.closeCurrentSocket()
    this.updateTelemetry({ rttMs: null, iceState: 'idle' })
    this.setStatus('closed')
  }
}
