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

export interface RoomConnectionOptions {
  roomCode: string
  role: WebPlayRole
  signalingOrigin?: string
  onStatus?: (status: RoomConnectionStatus) => void
  onMessage?: (message: WebPlayGameMessage) => void
  onRemoteVideoStream?: (stream: MediaStream | null) => void
  onError?: (reason: string) => void
  WebSocketCtor?: typeof WebSocket
  RTCPeerConnectionCtor?: typeof RTCPeerConnection
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] },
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
  private attempt = 0
  private remoteDescriptionSet = false
  private pendingIceCandidates: RTCIceCandidateInit[] = []

  constructor(options: RoomConnectionOptions) {
    this.options = options
  }

  getStatus(): RoomConnectionStatus {
    return this.status
  }

  private setStatus(next: RoomConnectionStatus) {
    if (this.status === next) return
    this.status = next
    this.options.onStatus?.(next)
  }

  connect() {
    this.closedByUser = false
    this.replaced = false
    clearTimeout(this.retryTimer)
    this.openSocket()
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
      this.handleRawPayload(event.data)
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

  private handleRawPayload(raw: unknown) {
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
        this.teardownPeer()
        if (msg.peerConnected) {
          this.setStatus('paired-relay')
          if (this.options.role === 'desktop') void this.startPeerAsOfferer()
        } else {
          this.setStatus('waiting-peer')
        }
        return
      case 'peer-joined':
        this.teardownPeer()
        this.setStatus('paired-relay')
        if (this.options.role === 'desktop') void this.startPeerAsOfferer()
        return
      case 'peer-left':
        this.teardownPeer()
        this.setStatus('waiting-peer')
        return
      case 'rtc-offer':
        if (this.options.role === 'phone') void this.acceptOffer(msg.sdp)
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
        if (this.pc) {
          if (this.remoteDescriptionSet) {
            void this.pc.addIceCandidate(msg.candidate).catch(() => {})
          } else if (this.pendingIceCandidates.length < MAX_PENDING_ICE_CANDIDATES) {
            this.pendingIceCandidates.push(msg.candidate)
          }
        }
        return
      case 'room-error':
        this.options.onError?.(msg.message)
        return
      case 'ping':
        this.sendSignal({ type: 'pong', atMs: msg.atMs })
        return
      case 'pong':
        return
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

  private createPeerConnection(): RTCPeerConnection | null {
    const PC = this.options.RTCPeerConnectionCtor ?? globalThis.RTCPeerConnection
    if (!PC) return null
    this.teardownPeer()
    const pc = new PC({ iceServers: ICE_SERVERS })
    this.pc = pc

    pc.onicecandidate = (event) => {
      if (event.candidate && this.pc === pc) {
        this.sendSignal({ type: 'rtc-ice', candidate: event.candidate.toJSON() })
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
      if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
        if (pc.connectionState === 'failed') {
          this.clearRemoteVideoStream()
        }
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
      this.handleRawPayload(event.data)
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
      }
    } catch {
      // Relay remains active seamlessly.
    }
  }

  private async acceptOffer(sdp: string) {
    const pc = this.createPeerConnection()
    if (!pc) return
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

  private teardownPeer() {
    this.remoteDescriptionSet = false
    this.pendingIceCandidates = []
    this.closeDataChannel(this.reliableChannel)
    this.reliableChannel = null
    this.closeDataChannel(this.unreliableChannel)
    this.unreliableChannel = null
    this.clearRemoteVideoStream()
    if (this.pc) {
      this.pc.onicecandidate = null
      this.pc.onconnectionstatechange = null
      this.pc.ondatachannel = null
      this.pc.ontrack = null
      try { this.pc.close() } catch { /* ignore */ }
      this.pc = null
    }
  }

  private sendSignal(msg: WebPlaySignalMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  send(msg: WebPlayGameMessage, options?: { droppable?: boolean }): boolean {
    const payload = JSON.stringify(msg)
    if (options?.droppable && this.unreliableChannel?.readyState === 'open') {
      if (this.unreliableChannel.bufferedAmount > 4096) return false
      this.unreliableChannel.send(payload)
      return true
    }
    if (this.reliableChannel?.readyState === 'open') {
      if (options?.droppable && this.reliableChannel.bufferedAmount > 4096) return false
      this.reliableChannel.send(payload)
      return true
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      if (options?.droppable && this.ws.bufferedAmount > 16384) return false
      this.ws.send(payload)
      return true
    }
    return false
  }

  close() {
    this.closedByUser = true
    this.replaced = false
    clearTimeout(this.retryTimer)
    this.teardownPeer()
    this.closeCurrentSocket()
    this.setStatus('closed')
  }
}
