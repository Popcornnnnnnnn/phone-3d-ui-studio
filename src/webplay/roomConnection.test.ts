import { describe, expect, it, vi } from 'vitest'
import { generateRoomCode, normalizeRoomCode, formatRoomCode, parseWebPlayMessage } from '../../shared/webPlayProtocol.mjs'
import { RoomConnection, type RoomConnectionStatus } from './roomConnection'

class FakeDataChannel {
  readonly label: string
  readonly options?: RTCDataChannelInit
  readyState: RTCDataChannelState = 'connecting'
  bufferedAmount = 0
  sent: string[] = []
  onopen: (() => void) | null = null
  onclose: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  constructor(label = 'phone3d', options?: RTCDataChannelInit) {
    this.label = label
    this.options = options
  }
  send(data: string) { this.sent.push(data) }
  close() { this.readyState = 'closed'; this.onclose?.() }
  open() { this.readyState = 'open'; this.onopen?.() }
}

class FakeWebSocket {
  static OPEN = 1
  readyState = 1
  bufferedAmount = 0
  sent: string[] = []
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((ev: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  onclose: ((ev?: { code?: number; reason?: string }) => void) | null = null
  send(data: string) { this.sent.push(data) }
  close(code?: number, reason?: string) {
    this.closed = true
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
  emitOpen() { this.onopen?.() }
  emitJson(obj: unknown) { this.onmessage?.({ data: JSON.stringify(obj) }) }
  emitClose(code = 1006, reason = '') {
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
}

describe('webPlayProtocol and RoomConnection', () => {
  it('generates, normalizes, and formats 6-character unambiguous room codes', () => {
    const code = generateRoomCode()
    expect(code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/)
    expect(normalizeRoomCode(` ${code.slice(0, 3).toLowerCase()}-${code.slice(3).toLowerCase()} `)).toBe(code)
    expect(formatRoomCode(code)).toBe(`${code.slice(0, 3)}-${code.slice(3)}`)
    expect(normalizeRoomCode('O0I1L!')).toBeNull()
  })

  it('validates web-pose, web-action, web-ui-event, and web-device packets', () => {
    expect(parseWebPlayMessage({ type: 'web-action', action: 'toss', strength: 1.1 })).toEqual({
      type: 'web-action',
      action: 'toss',
      strength: 1.1,
    })
    expect(parseWebPlayMessage({ type: 'web-pose', seq: 1, sentAtMs: 100, quaternion: [0, 0, 0, 1] })).not.toBeNull()
    expect(parseWebPlayMessage({ type: 'web-pose', seq: -1, sentAtMs: 100, quaternion: [0, 0, 0, 1] })).toBeNull()
    expect(parseWebPlayMessage({
      type: 'web-device',
      platform: 'android',
      screenWidth: 412,
      screenHeight: 915,
      dpr: 2.625,
      modelHint: 'Pixel 9 Pro',
      preferredProfileId: 'android-adaptive',
      preferredFinishId: 'deep-blue',
    })).toEqual({
      type: 'web-device',
      platform: 'android',
      screenWidth: 412,
      screenHeight: 915,
      dpr: 2.625,
      modelHint: 'Pixel 9 Pro',
      preferredProfileId: 'android-adaptive',
      preferredFinishId: 'deep-blue',
    })
    expect(parseWebPlayMessage({ type: 'web-device', platform: 'ios', screenWidth: 50, screenHeight: 800, dpr: 3 })).toBeNull()
  })

  it('transitions waiting-peer -> paired-relay -> paired-p2p and routes messages over DataChannel once open', async () => {
    const statuses: RoomConnectionStatus[] = []
    const received: unknown[] = []
    let socketInstance: FakeWebSocket | null = null
    const channels = new Map<string, FakeDataChannel>()

    function MockWS() {
      const ws = new FakeWebSocket()
      socketInstance = ws
      return ws
    }
    class MockPC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      createDataChannel(label: string, options?: RTCDataChannelInit) {
        const dc = new FakeDataChannel(label, options)
        channels.set(label, dc)
        return dc
      }
      async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\n' } }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'desktop',
      signalingOrigin: 'https://example.com',
      onStatus: (s) => statuses.push(s),
      onMessage: (m) => received.push(m),
      WebSocketCtor: MockWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: MockPC as unknown as typeof RTCPeerConnection,
    })

    conn.connect()
    socketInstance!.emitOpen()
    socketInstance!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: false })
    expect(conn.getStatus()).toBe('waiting-peer')

    socketInstance!.emitJson({ type: 'peer-joined', role: 'phone' })
    expect(conn.getStatus()).toBe('paired-relay')
    await vi.waitFor(() => expect(channels.get('phone3d')).toBeDefined())
    const dcInstance = channels.get('phone3d')!

    // Before DataChannel opens, messages travel over WebSocket relay.
    conn.send({ type: 'web-action', action: 'add-ball' })
    expect(socketInstance!.sent.some((s) => s.includes('add-ball'))).toBe(true)

    // Once DataChannel opens, messages switch to DataChannel.
    dcInstance.open()
    expect(conn.getStatus()).toBe('paired-p2p')
    conn.send({ type: 'web-action', action: 'toss' })
    expect(dcInstance.sent.some((s) => s.includes('toss'))).toBe(true)

    dcInstance.onmessage?.({ data: JSON.stringify({ type: 'web-action', action: 'recenter' }) })
    expect(received).toHaveLength(1)
    expect(statuses).toEqual(['connecting', 'waiting-peer', 'paired-relay', 'paired-p2p'])
    conn.close()
  })

  it('stops auto-reconnecting when closed with code 4001 (Replaced by new connection)', () => {
    vi.useFakeTimers()
    try {
      const sockets: FakeWebSocket[] = []
      const statuses: RoomConnectionStatus[] = []
      const errors: string[] = []

      function MockWS() {
        const ws = new FakeWebSocket()
        sockets.push(ws)
        return ws
      }

      const conn = new RoomConnection({
        roomCode: 'ABCDEF',
        role: 'desktop',
        signalingOrigin: 'https://example.com',
        onStatus: (s) => statuses.push(s),
        onError: (e) => errors.push(e),
        WebSocketCtor: MockWS as unknown as typeof WebSocket,
      })

      conn.connect()
      expect(sockets).toHaveLength(1)
      sockets[0].emitOpen()
      sockets[0].emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: false })
      expect(conn.getStatus()).toBe('waiting-peer')

      // Server evicts this socket with 4001
      sockets[0].emitClose(4001, 'Replaced by new connection')
      expect(conn.getStatus()).toBe('replaced')
      expect(errors).toEqual(['Replaced by new connection'])

      // Advancing timers well past backoff must NOT open another WebSocket
      vi.advanceTimersByTime(60_000)
      expect(sockets).toHaveLength(1)
      expect(statuses).toEqual(['connecting', 'waiting-peer', 'replaced'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('tears down existing P2P DataChannel on peer-joined so phone does not route to evicted desktop', async () => {
    const statuses: RoomConnectionStatus[] = []
    let socketInstance: FakeWebSocket | null = null
    let closedPcCount = 0
    const createdChannels: FakeDataChannel[] = []

    function MockWS() {
      const ws = new FakeWebSocket()
      socketInstance = ws
      return ws
    }
    class MockPC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: ((ev: { channel: FakeDataChannel }) => void) | null = null
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nanswer' } }
      async setLocalDescription() {}
      async addIceCandidate() {}
      close() { closedPcCount += 1 }
      emitIncomingChannel() {
        const dc = new FakeDataChannel()
        createdChannels.push(dc)
        this.ondatachannel?.({ channel: dc })
        return dc
      }
    }

    let lastPc: MockPC | null = null
    function MockPCCtor() {
      lastPc = new MockPC()
      return lastPc
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      onStatus: (s) => statuses.push(s),
      WebSocketCtor: MockWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: MockPCCtor as unknown as typeof RTCPeerConnection,
    })

    conn.connect()
    socketInstance!.emitOpen()
    socketInstance!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: true })
    socketInstance!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer-1' })
    await vi.waitFor(() => expect(lastPc).not.toBeNull())

    const oldDc = lastPc!.emitIncomingChannel()
    oldDc.open()
    expect(conn.getStatus()).toBe('paired-p2p')

    // Desktop 2 replaces Desktop 1 -> relay sends peer-joined without peer-left
    socketInstance!.emitJson({ type: 'peer-joined', role: 'desktop' })
    expect(conn.getStatus()).toBe('paired-relay')
    expect(closedPcCount).toBe(1)
    expect(oldDc.readyState).toBe('closed')

    // Subsequent sends MUST go over WebSocket relay to Desktop 2, NOT the evicted oldDc
    oldDc.sent.length = 0
    socketInstance!.sent.length = 0
    expect(conn.send({ type: 'web-action', action: 'toss' })).toBe(true)
    expect(oldDc.sent).toHaveLength(0)
    expect(socketInstance!.sent.some((s) => s.includes('toss'))).toBe(true)

    expect(statuses).toEqual(['connecting', 'paired-relay', 'paired-p2p', 'paired-relay'])
    conn.close()
  })

  it('suppresses stale rtc-offer and rtc-answer if peer is torn down during setLocalDescription', async () => {
    // 1) Desktop offerer race during setLocalDescription
    let desktopSocket: FakeWebSocket | null = null
    let resolveDesktopSetLocal!: () => void
    const desktopSetLocalPromise = new Promise<void>((res) => { resolveDesktopSetLocal = res })

    function DesktopWS() {
      desktopSocket = new FakeWebSocket()
      return desktopSocket
    }
    class SlowDesktopPC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      createDataChannel() { return new FakeDataChannel() }
      async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\nstale-offer' } }
      async setLocalDescription() { await desktopSetLocalPromise }
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
    }

    const desktopConn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'desktop',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: DesktopWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: SlowDesktopPC as unknown as typeof RTCPeerConnection,
    })

    desktopConn.connect()
    desktopSocket!.emitOpen()
    desktopSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: true })
    await Promise.resolve()
    // Peer leaves while setLocalDescription is still in flight
    desktopSocket!.emitJson({ type: 'peer-left', role: 'phone' })
    resolveDesktopSetLocal()
    await Promise.resolve()
    await Promise.resolve()
    expect(desktopSocket!.sent.some((s) => s.includes('stale-offer'))).toBe(false)
    desktopConn.close()

    // 2) Phone answerer race during setLocalDescription
    let phoneSocket: FakeWebSocket | null = null
    let resolvePhoneSetLocal!: () => void
    const phoneSetLocalPromise = new Promise<void>((res) => { resolvePhoneSetLocal = res })

    function PhoneWS() {
      phoneSocket = new FakeWebSocket()
      return phoneSocket
    }
    class SlowPhonePC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nstale-answer' } }
      async setLocalDescription() { await phoneSetLocalPromise }
      async addIceCandidate() {}
      close() {}
    }

    const phoneConn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: PhoneWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: SlowPhonePC as unknown as typeof RTCPeerConnection,
    })

    phoneConn.connect()
    phoneSocket!.emitOpen()
    phoneSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: true })
    phoneSocket!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer-1' })
    await Promise.resolve()
    await Promise.resolve()
    phoneSocket!.emitJson({ type: 'peer-left', role: 'desktop' })
    resolvePhoneSetLocal()
    await Promise.resolve()
    await Promise.resolve()
    expect(phoneSocket!.sent.some((s) => s.includes('stale-answer'))).toBe(false)
    phoneConn.close()
  })

  it('buffers early rtc-ice candidates until setRemoteDescription resolves and closes previous socket on reconnect', async () => {
    const sockets: FakeWebSocket[] = []
    const addedCandidates: RTCIceCandidateInit[] = []
    let resolveRemoteDesc!: () => void
    const remoteDescPromise = new Promise<void>((res) => { resolveRemoteDesc = res })
    let remoteDescDone = false

    function MockWS() {
      const ws = new FakeWebSocket()
      sockets.push(ws)
      return ws
    }
    class DeferredRemotePC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      async setRemoteDescription() {
        await remoteDescPromise
        remoteDescDone = true
      }
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nanswer' } }
      async setLocalDescription() {}
      async addIceCandidate(c: RTCIceCandidateInit) {
        if (!remoteDescDone) {
          throw new Error('InvalidStateError: remote description not set yet')
        }
        addedCandidates.push(c)
      }
      close() {}
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: MockWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: DeferredRemotePC as unknown as typeof RTCPeerConnection,
    })

    // Calling connect() twice must cleanly close the first socket
    conn.connect()
    expect(sockets).toHaveLength(1)
    conn.connect()
    expect(sockets).toHaveLength(2)
    expect(sockets[0].closed).toBe(true)

    sockets[1].emitOpen()
    sockets[1].emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: true })
    sockets[1].emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer' })

    // Early ICE candidates arrive before setRemoteDescription resolves
    const cand1 = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0 }
    const cand2 = { candidate: 'candidate:2', sdpMid: '0', sdpMLineIndex: 0 }
    sockets[1].emitJson({ type: 'rtc-ice', candidate: cand1 })
    sockets[1].emitJson({ type: 'rtc-ice', candidate: cand2 })
    expect(addedCandidates).toEqual([])

    resolveRemoteDesc()
    await vi.waitFor(() => expect(addedCandidates).toEqual([cand1, cand2]))
    await vi.waitFor(() => expect(sockets[1].sent.some((s) => s.includes('rtc-answer'))).toBe(true))
    conn.close()
  })

  it('routes droppable pose updates over unordered phone3d-pose channel and cleans up remote video track on teardown', async () => {
    const streams: Array<MediaStream | null> = []
    let socketInstance: FakeWebSocket | null = null
    const transceivers: Array<{ kind: string; init?: RTCRtpTransceiverInit }> = []
    const createdChannels: FakeDataChannel[] = []
    let activePc: MockVideoPC | null = null

    function MockWS() {
      socketInstance = new FakeWebSocket()
      return socketInstance
    }

    class MockVideoPC {
      onicecandidate: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      ontrack: ((ev: { track: { kind: string; onended: (() => void) | null }; streams?: MediaStream[]; receiver?: Record<string, unknown> }) => void) | null = null
      addTransceiver(kind: string, init?: RTCRtpTransceiverInit) {
        transceivers.push({ kind, init })
      }
      createDataChannel(label: string, options?: RTCDataChannelInit) {
        const dc = new FakeDataChannel(label, options)
        createdChannels.push(dc)
        return dc
      }
      async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\n' } }
      async setLocalDescription() {}
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
      emitRemoteVideoTrack(fakeStream: MediaStream) {
        const track = { kind: 'video', onended: null as (() => void) | null }
        const receiver = { playoutDelayHint: 0.2, jitterBufferTarget: 50 }
        this.ontrack?.({ track, streams: [fakeStream], receiver })
        return { track, receiver }
      }
    }

    function MockPCCtor() {
      activePc = new MockVideoPC()
      return activePc
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'desktop',
      signalingOrigin: 'https://example.com',
      onRemoteVideoStream: (stream) => streams.push(stream),
      WebSocketCtor: MockWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: MockPCCtor as unknown as typeof RTCPeerConnection,
    })

    conn.connect()
    socketInstance!.emitOpen()
    socketInstance!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: true })

    await vi.waitFor(() => expect(createdChannels).toHaveLength(2))
    expect(transceivers).toEqual([{ kind: 'video', init: { direction: 'recvonly' } }])

    const reliable = createdChannels.find((c) => c.label === 'phone3d')!
    const unreliable = createdChannels.find((c) => c.label === 'phone3d-pose')!
    expect(reliable.options).toEqual({ ordered: true })
    expect(unreliable.options).toEqual({ ordered: false, maxRetransmits: 0 })

    // Backward-compatible fallback: before phone3d-pose opens, droppable falls back cleanly when reliable is open.
    reliable.open()
    conn.send({ type: 'web-pose', seq: 1, sentAtMs: 100, quaternion: [0, 0, 0, 1] }, { droppable: true })
    expect(reliable.sent).toHaveLength(1)

    // Once phone3d-pose is open, droppable prefers phone3d-pose while reliable sends stay on phone3d.
    unreliable.open()
    conn.send({ type: 'web-pose', seq: 2, sentAtMs: 116, quaternion: [0, 0, 0, 1] }, { droppable: true })
    conn.send({ type: 'web-action', action: 'toss' })
    expect(unreliable.sent).toHaveLength(1)
    expect(reliable.sent).toHaveLength(2)

    // Remote video track emission sets receiver low-latency hints and clears on peer-left.
    const fakeStream = { id: 'remote-screen' } as unknown as MediaStream
    const emitted = activePc!.emitRemoteVideoTrack(fakeStream)
    expect(emitted.receiver.playoutDelayHint).toBe(0)
    expect(emitted.receiver.jitterBufferTarget).toBe(0)
    expect(streams).toEqual([fakeStream])

    socketInstance!.emitJson({ type: 'peer-left', role: 'phone' })
    expect(reliable.readyState).toBe('closed')
    expect(unreliable.readyState).toBe('closed')
    expect(streams).toEqual([fakeStream, null])
    conn.close()
  })

  it('gates outgoing rtc-ice until rtc-offer is sent and buffers early incoming rtc-ice before rtc-offer on phone', async () => {
    let desktopSocket: FakeWebSocket | null = null
    function DesktopWS() {
      desktopSocket = new FakeWebSocket()
      return desktopSocket
    }

    class EarlyLocalIcePC {
      iceConnectionState: RTCIceConnectionState = 'new'
      onicecandidate: ((ev: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null = null
      oniceconnectionstatechange: (() => void) | null = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      createDataChannel(label: string, options?: RTCDataChannelInit) {
        return new FakeDataChannel(label, options)
      }
      async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\noffer-gated' } }
      async setLocalDescription() {
        // Emit a local LAN host candidate BEFORE setLocalDescription resolves
        this.onicecandidate?.({
          candidate: {
            toJSON: () => ({ candidate: 'candidate:early-lan-host', sdpMid: '0', sdpMLineIndex: 0 }),
          },
        })
      }
      async setRemoteDescription() {}
      async addIceCandidate() {}
      close() {}
    }

    const desktopConn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'desktop',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: DesktopWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: EarlyLocalIcePC as unknown as typeof RTCPeerConnection,
    })

    desktopConn.connect()
    desktopSocket!.emitOpen()
    desktopSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: true })

    await vi.waitFor(() => expect(desktopSocket!.sent.length).toBeGreaterThanOrEqual(2))
    const types = desktopSocket!.sent.map((raw) => (JSON.parse(raw) as { type: string }).type)
    expect(types[0]).toBe('rtc-offer')
    expect(types[1]).toBe('rtc-ice')
    desktopConn.close()

    // Phone side: rtc-ice arrives BEFORE rtc-offer while this.pc is still null
    let phoneSocket: FakeWebSocket | null = null
    const appliedByPhone: RTCIceCandidateInit[] = []
    function PhoneWS() {
      phoneSocket = new FakeWebSocket()
      return phoneSocket
    }
    class PhonePC {
      iceConnectionState: RTCIceConnectionState = 'new'
      onicecandidate: unknown = null
      oniceconnectionstatechange: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: unknown = null
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nanswer' } }
      async setLocalDescription() {}
      async addIceCandidate(c: RTCIceCandidateInit) {
        appliedByPhone.push(c)
      }
      close() {}
    }

    const phoneConn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: PhoneWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: PhonePC as unknown as typeof RTCPeerConnection,
    })

    phoneConn.connect()
    phoneSocket!.emitOpen()
    phoneSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: true })

    const preOfferCandidate = { candidate: 'candidate:pre-offer', sdpMid: '0', sdpMLineIndex: 0 }
    phoneSocket!.emitJson({ type: 'rtc-ice', candidate: preOfferCandidate })
    phoneSocket!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer-from-desktop' })

    await vi.waitFor(() => expect(appliedByPhone).toEqual([preOfferCandidate]))
    phoneConn.close()
  })

  it('caps droppable relay bufferbloat, retries failed ICE once automatically, supports manual retryP2P, and measures RTT', async () => {
    vi.useFakeTimers()
    try {
      let socket: FakeWebSocket | null = null
      const pcs: RetryMockPC[] = []
      const telemetries: Array<{ rttMs: number | null; iceState: string; p2pAttempts: number }> = []

      function MockWS() {
        socket = new FakeWebSocket()
        return socket
      }

      class RetryMockPC {
        iceConnectionState: RTCIceConnectionState = 'checking'
        connectionState: RTCPeerConnectionState = 'connecting'
        onicecandidate: unknown = null
        oniceconnectionstatechange: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        ondatachannel: unknown = null
        closed = false
        channels: FakeDataChannel[] = []
        createDataChannel(label: string, options?: RTCDataChannelInit) {
          const dc = new FakeDataChannel(label, options)
          this.channels.push(dc)
          return dc
        }
        async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\nretry-offer' } }
        async setLocalDescription() {}
        async setRemoteDescription() {}
        async addIceCandidate() {}
        close() { this.closed = true }
      }

      function MockPCCtor() {
        const pc = new RetryMockPC()
        pcs.push(pc)
        return pc
      }

      const conn = new RoomConnection({
        roomCode: 'ABCDEF',
        role: 'desktop',
        signalingOrigin: 'https://example.com',
        onTelemetry: (t) => telemetries.push(t),
        WebSocketCtor: MockWS as unknown as typeof WebSocket,
        RTCPeerConnectionCtor: MockPCCtor as unknown as typeof RTCPeerConnection,
      })

      conn.connect()
      socket!.emitOpen()
      socket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: true })
      await Promise.resolve()
      await Promise.resolve()
      expect(pcs).toHaveLength(1)

      // Relay backpressure cap: drops droppable pose above 1024 bytes, keeps reliable actions
      socket!.bufferedAmount = 2048
      expect(conn.send({ type: 'web-pose', seq: 1, sentAtMs: 100, quaternion: [0, 0, 0, 1] }, { droppable: true })).toBe(false)
      expect(conn.send({ type: 'web-action', action: 'recenter' })).toBe(true)
      socket!.bufferedAmount = 0

      // ICE failure schedules one automatic retry after 2500ms
      pcs[0].iceConnectionState = 'failed'
      pcs[0].oniceconnectionstatechange?.()
      await vi.advanceTimersByTimeAsync(2500)
      expect(pcs).toHaveLength(2)
      expect(pcs[0].closed).toBe(true)

      // Manual retryP2P creates a fresh peer connection
      expect(conn.retryP2P()).toBe(true)
      await Promise.resolve()
      expect(pcs).toHaveLength(3)
      expect(pcs[1].closed).toBe(true)

      // DataChannel ping replies over DataChannel and pong updates RTT telemetry
      const poseDc = pcs[2].channels.find((c) => c.label === 'phone3d-pose')!
      poseDc.open()
      expect(conn.getStatus()).toBe('paired-p2p')
      poseDc.onmessage?.({ data: JSON.stringify({ type: 'ping', atMs: Date.now() }) })
      expect(poseDc.sent.some((s) => s.includes('"type":"pong"'))).toBe(true)

      const now = Date.now()
      poseDc.onmessage?.({ data: JSON.stringify({ type: 'pong', atMs: now - 14 }) })
      expect(conn.getTelemetry().rttMs).toBe(14)
      expect(telemetries.some((t) => t.rttMs === 14)).toBe(true)

      conn.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('measures true end-to-end relay RTT via peer-ping/peer-pong, skips empty ICE candidates, and recovers from stalled or disconnected ICE', async () => {
    vi.useFakeTimers()
    try {
      let socket: FakeWebSocket | null = null
      const pcs: RecoveryMockPC[] = []

      function MockWS() {
        socket = new FakeWebSocket()
        return socket
      }

      class RecoveryMockPC {
        iceConnectionState: RTCIceConnectionState = 'checking'
        connectionState: RTCPeerConnectionState = 'connecting'
        onicecandidate: ((ev: { candidate: { toJSON(): RTCIceCandidateInit } | null }) => void) | null = null
        oniceconnectionstatechange: (() => void) | null = null
        onconnectionstatechange: (() => void) | null = null
        ondatachannel: unknown = null
        closed = false
        channels: FakeDataChannel[] = []
        createDataChannel(label: string, options?: RTCDataChannelInit) {
          const dc = new FakeDataChannel(label, options)
          this.channels.push(dc)
          return dc
        }
        async createOffer() { return { type: 'offer' as const, sdp: 'v=0\r\nrecovery-offer' } }
        async setLocalDescription() {
          // Empty end-of-candidates signal must be skipped
          this.onicecandidate?.({
            candidate: { toJSON: () => ({ candidate: '', sdpMid: '0', sdpMLineIndex: 0 }) },
          })
        }
        async setRemoteDescription() {}
        async addIceCandidate() {}
        close() { this.closed = true }
      }

      function MockPCCtor() {
        const pc = new RecoveryMockPC()
        pcs.push(pc)
        return pc
      }

      const conn = new RoomConnection({
        roomCode: 'ABCDEF',
        role: 'desktop',
        signalingOrigin: 'https://example.com',
        WebSocketCtor: MockWS as unknown as typeof WebSocket,
        RTCPeerConnectionCtor: MockPCCtor as unknown as typeof RTCPeerConnection,
      })

      conn.connect()
      socket!.emitOpen()
      socket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'desktop', peerConnected: true })
      await Promise.resolve()
      await Promise.resolve()
      expect(pcs).toHaveLength(1)

      // Empty end-of-candidates must NOT be transmitted
      expect(socket!.sent.some((s) => s.includes('"type":"rtc-ice"'))).toBe(false)

      // After 250ms in paired-relay, Desktop sends peer-ping (not server-only ping)
      await vi.advanceTimersByTimeAsync(260)
      expect(socket!.sent.some((s) => s.includes('"type":"peer-ping"'))).toBe(true)

      // Incoming peer-ping gets echoed back as peer-pong, and peer-pong updates relay RTT
      socket!.emitJson({ type: 'peer-ping', atMs: 12345 })
      expect(socket!.sent.some((s) => s.includes('"type":"peer-pong"') && s.includes('12345'))).toBe(true)
      socket!.emitJson({ type: 'peer-pong', atMs: Date.now() - 88 })
      expect(conn.getTelemetry().rttMs).toBe(88)

      // Stalled ICE in 'checking' triggers 1 bounded auto-retry after 6000ms + 2500ms
      await vi.advanceTimersByTimeAsync(8500)
      expect(pcs).toHaveLength(2)
      expect(pcs[0].closed).toBe(true)

      // Open P2P on pc2, then simulate ICE 'disconnected' while DataChannel still claims 'open'
      const poseDc = pcs[1].channels.find((c) => c.label === 'phone3d-pose')!
      poseDc.open()
      expect(conn.getStatus()).toBe('paired-p2p')

      // Stale peer-pong over WS while paired-p2p must be ignored
      socket!.emitJson({ type: 'peer-pong', atMs: Date.now() - 999 })
      expect(conn.getTelemetry().rttMs).toBeNull()

      // Brief disconnect that recovers within 2s stays on P2P
      pcs[1].iceConnectionState = 'disconnected'
      pcs[1].oniceconnectionstatechange?.()
      await vi.advanceTimersByTimeAsync(1000)
      pcs[1].iceConnectionState = 'connected'
      pcs[1].oniceconnectionstatechange?.()
      await vi.advanceTimersByTimeAsync(1500)
      expect(conn.getStatus()).toBe('paired-p2p')
      expect(pcs[1].closed).toBe(false)

      // Persistent disconnect (>2s) tears down dead peer and falls back to paired-relay
      pcs[1].iceConnectionState = 'disconnected'
      pcs[1].oniceconnectionstatechange?.()
      await vi.advanceTimersByTimeAsync(2100)
      expect(pcs[1].closed).toBe(true)
      expect(conn.getStatus()).toBe('paired-relay')

      // Sends now route cleanly over WS relay instead of blackholing into dead DC
      socket!.sent.length = 0
      expect(conn.send({ type: 'web-action', action: 'recenter' })).toBe(true)
      expect(socket!.sent.some((s) => s.includes('recenter'))).toBe(true)

      conn.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('transitions phone back to paired-relay when accepting a retry rtc-offer while previously paired-p2p', async () => {
    let phoneSocket: FakeWebSocket | null = null
    const pcs: RetryAnswerPC[] = []
    const statuses: RoomConnectionStatus[] = []

    function PhoneWS() {
      phoneSocket = new FakeWebSocket()
      return phoneSocket
    }
    class RetryAnswerPC {
      iceConnectionState: RTCIceConnectionState = 'new'
      connectionState: RTCPeerConnectionState = 'new'
      onicecandidate: unknown = null
      oniceconnectionstatechange: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: ((ev: { channel: FakeDataChannel }) => void) | null = null
      closed = false
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nretry-answer' } }
      async setLocalDescription() {}
      async addIceCandidate() {}
      close() { this.closed = true }
      emitChannel(label: string) {
        const dc = new FakeDataChannel(label)
        this.ondatachannel?.({ channel: dc })
        return dc
      }
    }
    function MockPCCtor() {
      const pc = new RetryAnswerPC()
      pcs.push(pc)
      return pc
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      onStatus: (s) => statuses.push(s),
      WebSocketCtor: PhoneWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: MockPCCtor as unknown as typeof RTCPeerConnection,
    })

    conn.connect()
    phoneSocket!.emitOpen()
    phoneSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: true })
    phoneSocket!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer-1' })
    await vi.waitFor(() => expect(pcs).toHaveLength(1))
    const dc1 = pcs[0].emitChannel('phone3d-pose')
    dc1.open()
    expect(conn.getStatus()).toBe('paired-p2p')

    // Desktop initiates retryP2P() -> sends fresh rtc-offer before Phone's own ICE times out
    phoneSocket!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\noffer-retry-2' })
    await vi.waitFor(() => expect(pcs).toHaveLength(2))

    // Old peer and DataChannel must be closed and status must NOT stay falsely stuck in paired-p2p
    expect(pcs[0].closed).toBe(true)
    expect(dc1.readyState).toBe('closed')
    expect(conn.getStatus()).toBe('paired-relay')

    // Relayed peer-pong RTT and sends work cleanly while awaiting the replacement DataChannel
    phoneSocket!.emitJson({ type: 'peer-pong', atMs: Date.now() - 62 })
    expect(conn.getTelemetry().rttMs).toBe(62)
    phoneSocket!.sent.length = 0
    expect(conn.send({ type: 'web-action', action: 'recenter' })).toBe(true)
    expect(phoneSocket!.sent.some((s) => s.includes('recenter'))).toBe(true)

    // Once replacement DataChannel opens, Phone upgrades cleanly back to paired-p2p
    const dc2 = pcs[1].emitChannel('phone3d-pose')
    dc2.open()
    expect(conn.getStatus()).toBe('paired-p2p')
    expect(statuses).toEqual(['connecting', 'paired-relay', 'paired-p2p', 'paired-relay', 'paired-p2p'])
    conn.close()
  })

  it('ignores stray rtc-offer and stale pong telemetry while waiting-peer or mismatched transport', async () => {
    let phoneSocket: FakeWebSocket | null = null
    let pcCount = 0

    function PhoneWS() {
      phoneSocket = new FakeWebSocket()
      return phoneSocket
    }
    class CountingPC {
      iceConnectionState: RTCIceConnectionState = 'new'
      connectionState: RTCPeerConnectionState = 'new'
      onicecandidate: unknown = null
      oniceconnectionstatechange: unknown = null
      onconnectionstatechange: unknown = null
      ondatachannel: ((ev: { channel: FakeDataChannel }) => void) | null = null
      constructor() { pcCount += 1 }
      async setRemoteDescription() {}
      async createAnswer() { return { type: 'answer' as const, sdp: 'v=0\r\nanswer' } }
      async setLocalDescription() {}
      async addIceCandidate() {}
      close() {}
    }

    const conn = new RoomConnection({
      roomCode: 'ABCDEF',
      role: 'phone',
      signalingOrigin: 'https://example.com',
      WebSocketCtor: PhoneWS as unknown as typeof WebSocket,
      RTCPeerConnectionCtor: CountingPC as unknown as typeof RTCPeerConnection,
    })

    conn.connect()
    phoneSocket!.emitOpen()
    phoneSocket!.emitJson({ type: 'room-joined', roomCode: 'ABCDEF', role: 'phone', peerConnected: false })
    expect(conn.getStatus()).toBe('waiting-peer')

    // Stray rtc-offer while waiting-peer must be ignored without creating a PeerConnection
    phoneSocket!.emitJson({ type: 'rtc-offer', sdp: 'v=0\r\nstray-offer' })
    await Promise.resolve()
    expect(pcCount).toBe(0)
    expect(conn.getStatus()).toBe('waiting-peer')

    // Stale WS pong while waiting-peer must not populate rttMs
    phoneSocket!.emitJson({ type: 'pong', atMs: Date.now() - 123 })
    expect(conn.getTelemetry().rttMs).toBeNull()

    conn.close()
  })
})
