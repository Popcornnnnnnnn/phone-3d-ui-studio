import CoreMedia
import CoreVideo
import Foundation
import UIKit
import WebRTC

/// Zero-PC-install L1 Room WebRTC P2P streamer:
/// Connects signaling WebSocket to `/api/room/<CODE>?role=phone`, honors close
/// code `4001` (`Replaced by new connection`), answers desktop `recvonly` offers
/// with ScreenCaptureKit video (default VP8 path), and streams 60 Hz calibrated
/// `web-pose` over `'phone3d-pose'` (falling back to `'phone3d'` -> WS).
final class WebPlayRoomStreamer: NSObject {
    enum State: String {
        case idle
        case connecting
        case waitingPeer = "waiting-peer"
        case pairedRelay = "paired-relay"
        case pairedP2P = "paired-p2p"
        case replaced
        case failed
    }

    var onStateChange: ((State, String?) -> Void)?

    private static let factory: RTCPeerConnectionFactory = {
        RTCInitializeSSL()
        return RTCPeerConnectionFactory(
            encoderFactory: RTCDefaultVideoEncoderFactory(),
            decoderFactory: RTCDefaultVideoDecoderFactory()
        )
    }()

    private static let maxPendingIceCandidates = 64
    private static let maxDataChannelBufferedBytes: UInt64 = 4_096
    private static let poseIntervalSeconds: TimeInterval = 1.0 / 60.0

    private let queue = DispatchQueue(label: "Phone3D.WebPlayRoom", qos: .userInteractive)
    private let videoSource: RTCVideoSource
    private let capturer: RTCVideoCapturer
    private let videoTrack: RTCVideoTrack

    private var urlSession: URLSession?
    private var socketTask: URLSessionWebSocketTask?
    private var peerConnection: RTCPeerConnection?
    private var reliableChannel: RTCDataChannel?
    private var poseChannel: RTCDataChannel?

    private var activeSignalingURL: URL?
    private var socketGeneration: UInt64 = 0
    private var retryAttempt = 0
    private var reconnectWorkItem: DispatchWorkItem?
    private var active = false
    private var replaced = false
    private var peerConnected = false
    private var iceConnected = false
    private var hasRemoteDescription = false
    private var pendingRemoteCandidates: [RTCIceCandidate] = []

    private var calibrationYaw: [Double]?
    private var lastPoseSentUptime: TimeInterval = 0
    private var poseSeq: Int64 = 0

    private var deviceWidth = 393
    private var deviceHeight = 852
    private var deviceScale = 3.0
    private var deviceModelHint = "iPhone"

    private(set) var state: State = .idle

    override init() {
        let source = Self.factory.videoSource(forScreenCast: true)
        source.adaptOutputFormat(toWidth: 960, height: 2_088, fps: 30)
        videoSource = source
        capturer = RTCVideoCapturer(delegate: source)
        videoTrack = Self.factory.videoTrack(with: source, trackId: "iphone-screen")
        super.init()
    }

    func connect(
        to signalingURL: URL,
        screenWidth: Int,
        screenHeight: Int,
        dpr: Double,
        modelHint: String
    ) {
        queue.async { [weak self] in
            guard let self else { return }
            self.disconnectLocked()
            self.deviceWidth = screenWidth
            self.deviceHeight = screenHeight
            self.deviceScale = dpr
            self.deviceModelHint = modelHint
            self.activeSignalingURL = signalingURL
            self.active = true
            self.replaced = false
            self.retryAttempt = 0
            self.publishStateLocked(.connecting)
            self.openSocketLocked()
        }
    }

    func disconnect() {
        queue.async { [weak self] in
            self?.disconnectLocked()
        }
    }

    func push(pixelBuffer: CVPixelBuffer, timestamp: CMTime) {
        let timestampNs: Int64
        if timestamp.isValid {
            timestampNs = Int64((CMTimeGetSeconds(timestamp) * 1_000_000_000).rounded())
        } else {
            timestampNs = Int64(ProcessInfo.processInfo.systemUptime * 1_000_000_000)
        }
        let frame = RTCVideoFrame(
            buffer: RTCCVPixelBuffer(pixelBuffer: pixelBuffer),
            rotation: ._0,
            timeStampNs: timestampNs
        )
        videoSource.capturer(capturer, didCapture: frame)
    }

    func pushPose(quaternion rawSensorQuat: [Double]) {
        queue.async { [weak self] in
            guard let self, self.active, self.peerConnected else { return }
            let now = ProcessInfo.processInfo.systemUptime
            guard now - self.lastPoseSentUptime >= Self.poseIntervalSeconds else { return }
            self.lastPoseSentUptime = now

            let worldBody = WebPlayPoseMath.sensorToWorldBody(rawSensorQuat)
            let yaw = self.calibrationYaw ?? WebPlayPoseMath.calibrateTabletopYaw(worldBody)
            self.calibrationYaw = yaw
            let calibrated = WebPlayPoseMath.applyTabletopYaw(worldBody, calibrationYaw: yaw)

            self.poseSeq &+= 1
            let sentAtMs = Int64(Date().timeIntervalSince1970 * 1_000)
            guard let json = WebPlayRoomCodec.buildWebPoseJson(
                seq: self.poseSeq,
                sentAtMs: sentAtMs,
                quaternion: calibrated
            ) else { return }
            self.sendGamePayloadLocked(json, droppable: true)
        }
    }

    private func disconnectLocked() {
        active = false
        replaced = false
        peerConnected = false
        activeSignalingURL = nil
        socketGeneration &+= 1
        reconnectWorkItem?.cancel()
        reconnectWorkItem = nil
        closeSocketLocked()
        teardownPeerLocked()
        calibrationYaw = nil
        lastPoseSentUptime = 0
        poseSeq = 0
        publishStateLocked(.idle)
    }

    private func openSocketLocked() {
        guard active, !replaced, let url = activeSignalingURL else { return }
        closeSocketLocked()
        socketGeneration &+= 1
        let gen = socketGeneration
        let session = URLSession(configuration: .default, delegate: self, delegateQueue: nil)
        urlSession = session
        let task = session.webSocketTask(with: url)
        socketTask = task
        task.resume()
        receiveNextMessageLocked(task: task, generation: gen)
    }

    private func closeSocketLocked() {
        socketTask?.cancel(with: .normalClosure, reason: nil)
        socketTask = nil
        urlSession?.invalidateAndCancel()
        urlSession = nil
    }

    private func receiveNextMessageLocked(task: URLSessionWebSocketTask, generation: UInt64) {
        task.receive { [weak self] result in
            self?.queue.async {
                guard let self, self.active, self.socketGeneration == generation,
                      self.socketTask === task else { return }
                switch result {
                case let .success(message):
                    if case let .string(text) = message {
                        self.handleSignalingTextLocked(text)
                    }
                    self.receiveNextMessageLocked(task: task, generation: generation)
                case let .failure(error):
                    self.handleSocketClosedLocked(
                        generation: generation,
                        closeCode: task.closeCode.rawValue,
                        reason: error.localizedDescription
                    )
                }
            }
        }
    }

    private func handleSocketClosedLocked(generation: UInt64, closeCode: Int, reason: String?) {
        guard socketGeneration == generation else { return }
        closeSocketLocked()
        teardownPeerLocked()
        peerConnected = false
        guard active else { return }
        if closeCode == WebPlayRoomCodec.roomReplacedCloseCode {
            replaced = true
            reconnectWorkItem?.cancel()
            reconnectWorkItem = nil
            publishStateLocked(.replaced, error: reason?.isEmpty == false ? reason : "Replaced by another session")
            return
        }
        retryAttempt += 1
        publishStateLocked(.connecting)
        let delay = min(0.8 * pow(2.0, Double(min(retryAttempt - 1, 4))), 6.0)
        reconnectWorkItem?.cancel()
        let workItem = DispatchWorkItem { [weak self] in
            self?.openSocketLocked()
        }
        reconnectWorkItem = workItem
        queue.asyncAfter(deadline: .now() + delay, execute: workItem)
    }

    private func handleSignalingTextLocked(_ text: String) {
        guard let msg = WebPlayRoomCodec.parseIncoming(text) else { return }
        switch msg {
        case let .roomJoined(_, _, peerConnected):
            retryAttempt = 0
            teardownPeerLocked()
            self.peerConnected = peerConnected
            publishStateLocked(peerConnected ? .pairedRelay : .waitingPeer)
            if peerConnected { sendDeviceInfoLocked() }

        case .peerJoined:
            teardownPeerLocked()
            peerConnected = true
            publishStateLocked(.pairedRelay)
            sendDeviceInfoLocked()

        case .peerLeft:
            teardownPeerLocked()
            peerConnected = false
            publishStateLocked(.waitingPeer)

        case let .rtcOffer(sdp):
            acceptOfferLocked(sdp)

        case let .rtcIce(payload):
            let candidate = RTCIceCandidate(
                sdp: payload.candidate,
                sdpMLineIndex: Int32(payload.sdpMLineIndex ?? 0),
                sdpMid: payload.sdpMid
            )
            if let pc = peerConnection, hasRemoteDescription {
                pc.add(candidate) { _ in }
            } else if pendingRemoteCandidates.count < Self.maxPendingIceCandidates {
                pendingRemoteCandidates.append(candidate)
            }

        case let .ping(atMs):
            if let pong = WebPlayRoomCodec.buildPongJson(atMs: atMs) {
                sendSignalLocked(pong)
            }

        case let .roomError(_, message):
            publishStateLocked(.failed, error: message)
        }
    }

    private func acceptOfferLocked(_ sdp: String) {
        teardownPeerLocked()
        let config = RTCConfiguration()
        config.sdpSemantics = .unifiedPlan
        config.continualGatheringPolicy = .gatherContinually
        config.iceTransportPolicy = .all
        config.iceServers = [
            RTCIceServer(urlStrings: [
                "stun:stun.cloudflare.com:3478",
                "stun:stun.l.google.com:19302",
            ])
        ]
        config.enableDscp = true
        let constraints = RTCMediaConstraints(
            mandatoryConstraints: nil,
            optionalConstraints: ["DtlsSrtpKeyAgreement": "true"]
        )
        guard let pc = Self.factory.peerConnection(
            with: config,
            constraints: constraints,
            delegate: self
        ) else {
            publishStateLocked(.failed, error: "Could not initialize WebRTC peer connection.")
            return
        }
        peerConnection = pc

        let offer = RTCSessionDescription(type: .offer, sdp: sdp)
        pc.setRemoteDescription(offer) { [weak self, weak pc] error in
            self?.queue.async {
                guard let self, let pc, self.peerConnection === pc, error == nil else { return }
                self.hasRemoteDescription = true
                for candidate in self.pendingRemoteCandidates {
                    pc.add(candidate) { _ in }
                }
                self.pendingRemoteCandidates.removeAll(keepingCapacity: true)

                self.attachVideoTrackLocked(to: pc)
                let answerConstraints = RTCMediaConstraints(
                    mandatoryConstraints: [
                        "OfferToReceiveAudio": "false",
                        "OfferToReceiveVideo": "false",
                    ],
                    optionalConstraints: nil
                )
                pc.answer(for: answerConstraints) { [weak self, weak pc] answer, err in
                    self?.queue.async {
                        guard let self, let pc, self.peerConnection === pc, let answer, err == nil else { return }
                        pc.setLocalDescription(answer) { [weak self, weak pc] setErr in
                            self?.queue.async {
                                guard let self, let pc, self.peerConnection === pc, setErr == nil else { return }
                                if let json = WebPlayRoomCodec.buildRtcAnswerJson(sdp: answer.sdp) {
                                    self.sendSignalLocked(json)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    private func attachVideoTrackLocked(to pc: RTCPeerConnection) {
        let sender: RTCRtpSender?
        if let transceiver = pc.transceivers.first(where: { $0.mediaType == .video && !$0.isStopped }) {
            transceiver.sender.track = videoTrack
            var dirError: NSError?
            transceiver.setDirection(.sendOnly, error: &dirError)
            sender = transceiver.sender
        } else {
            sender = pc.add(videoTrack, streamIds: ["iphone-screen"])
        }
        guard let sender else { return }
        let params = sender.parameters
        for encoding in params.encodings {
            encoding.minBitrateBps = 1_500_000
            encoding.maxBitrateBps = 6_000_000
            encoding.maxFramerate = 30
            encoding.bitratePriority = 2
            encoding.networkPriority = .high
        }
        params.degradationPreference = NSNumber(value: RTCDegradationPreference.maintainFramerate.rawValue)
        sender.parameters = params
    }

    private func teardownPeerLocked() {
        hasRemoteDescription = false
        iceConnected = false
        pendingRemoteCandidates.removeAll(keepingCapacity: true)
        reliableChannel?.delegate = nil
        reliableChannel?.close()
        reliableChannel = nil
        poseChannel?.delegate = nil
        poseChannel?.close()
        poseChannel = nil
        peerConnection?.delegate = nil
        peerConnection?.close()
        peerConnection = nil
    }

    private func sendDeviceInfoLocked() {
        guard let json = WebPlayRoomCodec.buildWebDeviceJson(
            screenWidth: deviceWidth,
            screenHeight: deviceHeight,
            dpr: deviceScale,
            modelHint: deviceModelHint
        ) else { return }
        sendGamePayloadLocked(json, droppable: false)
    }

    private func sendGamePayloadLocked(_ json: String, droppable: Bool) {
        if let data = json.data(using: .utf8) {
            if droppable, let poseDc = poseChannel, poseDc.readyState == .open {
                if poseDc.bufferedAmount > Self.maxDataChannelBufferedBytes { return }
                _ = poseDc.sendData(RTCDataBuffer(data: data, isBinary: false))
                return
            }
            if let relDc = reliableChannel, relDc.readyState == .open {
                if droppable && relDc.bufferedAmount > Self.maxDataChannelBufferedBytes { return }
                _ = relDc.sendData(RTCDataBuffer(data: data, isBinary: false))
                return
            }
        }
        sendSignalLocked(json)
    }

    private func sendSignalLocked(_ json: String) {
        guard let task = socketTask else { return }
        task.send(.string(json)) { _ in }
    }

    private func hasOpenDataChannelLocked() -> Bool {
        reliableChannel?.readyState == .open || poseChannel?.readyState == .open
    }

    private func refreshPairedStateLocked() {
        guard active, !replaced else { return }
        if !peerConnected {
            publishStateLocked(.waitingPeer)
        } else if hasOpenDataChannelLocked() || iceConnected {
            publishStateLocked(.pairedP2P)
        } else {
            publishStateLocked(.pairedRelay)
        }
    }

    private func publishStateLocked(_ next: State, error: String? = nil) {
        state = next
        DispatchQueue.main.async { [weak self] in
            self?.onStateChange?(next, error)
        }
    }
}

extension WebPlayRoomStreamer: URLSessionWebSocketDelegate {
    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didOpenWithProtocol protocol: String?
    ) {
        queue.async { [weak self] in
            guard let self, self.socketTask === webSocketTask else { return }
            self.retryAttempt = 0
        }
    }

    func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        let reasonText = reason.flatMap { String(data: $0, encoding: .utf8) }
        queue.async { [weak self] in
            guard let self, self.socketTask === webSocketTask else { return }
            self.handleSocketClosedLocked(
                generation: self.socketGeneration,
                closeCode: closeCode.rawValue,
                reason: reasonText
            )
        }
    }
}

extension WebPlayRoomStreamer: RTCPeerConnectionDelegate {
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}

    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) {
        queue.async { [weak self, weak peerConnection] in
            guard let self, let pc = peerConnection, self.peerConnection === pc else { return }
            self.iceConnected = newState == .connected || newState == .completed
            self.refreshPairedStateLocked()
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {
        queue.async { [weak self, weak peerConnection] in
            guard let self, let pc = peerConnection, self.peerConnection === pc else { return }
            let payload = WebPlayRoomCodec.IceCandidatePayload(
                candidate: candidate.sdp,
                sdpMid: candidate.sdpMid,
                sdpMLineIndex: Int(candidate.sdpMLineIndex)
            )
            if let json = WebPlayRoomCodec.buildRtcIceJson(payload) {
                self.sendSignalLocked(json)
            }
        }
    }

    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {
        queue.async { [weak self, weak peerConnection] in
            guard let self, let pc = peerConnection, self.peerConnection === pc else {
                dataChannel.close()
                return
            }
            dataChannel.delegate = self
            if dataChannel.label == WebPlayRoomCodec.poseChannelLabel {
                self.poseChannel?.delegate = nil
                self.poseChannel = dataChannel
            } else {
                self.reliableChannel?.delegate = nil
                self.reliableChannel = dataChannel
            }
            if dataChannel.readyState == .open {
                self.sendDeviceInfoLocked()
                self.refreshPairedStateLocked()
            }
        }
    }
}

extension WebPlayRoomStreamer: RTCDataChannelDelegate {
    func dataChannelDidChangeState(_ dataChannel: RTCDataChannel) {
        queue.async { [weak self] in
            guard let self else { return }
            guard dataChannel === self.reliableChannel || dataChannel === self.poseChannel else { return }
            if dataChannel.readyState == .open {
                self.sendDeviceInfoLocked()
            }
            self.refreshPairedStateLocked()
        }
    }

    func dataChannel(_ dataChannel: RTCDataChannel, didReceiveMessageWith buffer: RTCDataBuffer) {}
}
