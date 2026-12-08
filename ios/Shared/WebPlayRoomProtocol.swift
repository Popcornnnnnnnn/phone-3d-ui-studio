import Foundation

/// Unified pairing destination parsed from QR codes, deep links, or manual entry:
/// - `localBridge`: LAN/USB WebSocket + raw P3D1 bridge (`phone3dstudio://pair?bridge=...` or `ws://...`)
/// - `webPlayRoom`: Zero-PC-install WebPlay Room WebRTC P2P (`https://.../?pair=CODE` or 6-char `CODE`)
enum PairingTarget: Equatable {
    case localBridge(BridgeEndpoint)
    case webPlayRoom(origin: URL, roomCode: String)

    static let defaultWebPlayOrigin = URL(string: "https://phone3d.popcornnn.xyz")!

    var formattedRoomCode: String? {
        guard case let .webPlayRoom(_, code) = self else { return nil }
        return WebPlayRoomCodec.formatRoomCode(code)
    }

    var displayValue: String {
        switch self {
        case let .localBridge(endpoint):
            return endpoint.url.absoluteString
        case let .webPlayRoom(origin, code):
            var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
            parts.path = "/"
            parts.queryItems = [URLQueryItem(name: "pair", value: code)]
            return parts.url?.absoluteString ?? code
        }
    }

    var signalingWebSocketURL: URL? {
        guard case let .webPlayRoom(origin, code) = self,
              var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false)
        else { return nil }
        parts.scheme = origin.scheme?.lowercased() == "https" ? "wss" : "ws"
        parts.path = "/api/room/\(code)"
        parts.queryItems = [URLQueryItem(name: "role", value: "phone")]
        return parts.url
    }

    static func parse(_ rawInput: String, defaultOrigin: URL = defaultWebPlayOrigin) throws -> PairingTarget {
        let trimmed = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed.count <= 2_048 else {
            throw PairingError.invalidEndpoint
        }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("phone3dstudio://") {
            return .localBridge(try BridgeEndpoint.pairingLink(trimmed))
        }
        if lower.hasPrefix("https://") || lower.hasPrefix("http://") {
            return try parseWebPlayURL(trimmed)
        }
        if !trimmed.contains("://"), !trimmed.contains(":"), !trimmed.contains("."),
           let roomCode = WebPlayRoomCodec.normalizeRoomCode(trimmed) {
            return .webPlayRoom(origin: try normalizeOrigin(defaultOrigin), roomCode: roomCode)
        }
        return .localBridge(try BridgeEndpoint(trimmed))
    }

    private static func parseWebPlayURL(_ rawURL: String) throws -> PairingTarget {
        guard let parts = URLComponents(string: rawURL),
              let scheme = parts.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              parts.user == nil, parts.password == nil,
              let host = parts.host, !host.isEmpty,
              let pairValue = parts.queryItems?.first(where: { $0.name == "pair" })?.value,
              let roomCode = WebPlayRoomCodec.normalizeRoomCode(pairValue)
        else {
            throw PairingError.invalidLink
        }
        var originParts = URLComponents()
        originParts.scheme = scheme
        originParts.host = host.lowercased()
        originParts.port = parts.port
        guard let origin = originParts.url else { throw PairingError.invalidLink }
        return .webPlayRoom(origin: origin, roomCode: roomCode)
    }

    private static func normalizeOrigin(_ url: URL) throws -> URL {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let scheme = parts.scheme?.lowercased(),
              scheme == "https" || scheme == "http",
              let host = parts.host, !host.isEmpty
        else { throw PairingError.invalidLink }
        var normalized = URLComponents()
        normalized.scheme = scheme
        normalized.host = host.lowercased()
        normalized.port = parts.port
        guard let result = normalized.url else { throw PairingError.invalidLink }
        return result
    }
}

enum WebPlayRoomCodec {
    static let roomCodeAlphabet = Set("ABCDEFGHJKLMNPQRSTUVWXYZ23456789")
    static let roomReplacedCloseCode = 4001
    static let reliableChannelLabel = "phone3d"
    static let poseChannelLabel = "phone3d-pose"

    struct IceCandidatePayload: Equatable {
        let candidate: String
        let sdpMid: String?
        let sdpMLineIndex: Int?
    }

    enum IncomingMessage: Equatable {
        case roomJoined(roomCode: String, role: String, peerConnected: Bool)
        case peerJoined(role: String)
        case peerLeft(role: String)
        case rtcOffer(sdp: String)
        case rtcIce(IceCandidatePayload)
        case ping(atMs: Double)
        case roomError(code: String, message: String)
    }

    static func normalizeRoomCode(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let cleaned = raw
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .uppercased()
            .filter { ($0 >= "A" && $0 <= "Z") || ($0 >= "0" && $0 <= "9") }
        guard cleaned.count == 6 else { return nil }
        guard cleaned.allSatisfy({ roomCodeAlphabet.contains($0) }) else { return nil }
        return cleaned
    }

    static func formatRoomCode(_ code: String) -> String {
        guard let normalized = normalizeRoomCode(code) else { return code }
        let idx = normalized.index(normalized.startIndex, offsetBy: 3)
        return "\(normalized[..<idx])-\(normalized[idx...])"
    }

    static func parseIncoming(_ text: String) -> IncomingMessage? {
        guard let data = text.data(using: .utf8),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = json["type"] as? String
        else { return nil }

        switch type {
        case "room-joined":
            guard let roomCode = normalizeRoomCode(json["roomCode"] as? String),
                  let role = json["role"] as? String,
                  role == "desktop" || role == "phone",
                  let peerConnected = json["peerConnected"] as? Bool
            else { return nil }
            return .roomJoined(roomCode: roomCode, role: role, peerConnected: peerConnected)

        case "peer-joined":
            guard let role = json["role"] as? String, role == "desktop" || role == "phone" else { return nil }
            return .peerJoined(role: role)

        case "peer-left":
            guard let role = json["role"] as? String, role == "desktop" || role == "phone" else { return nil }
            return .peerLeft(role: role)

        case "rtc-offer":
            guard let sdp = json["sdp"] as? String, !sdp.isEmpty, sdp.count <= 65_536 else { return nil }
            return .rtcOffer(sdp: sdp)

        case "rtc-ice":
            guard let cand = json["candidate"] as? [String: Any],
                  let candidate = cand["candidate"] as? String,
                  !candidate.isEmpty
            else { return nil }
            let sdpMid = cand["sdpMid"] as? String
            let sdpMLineIndex = cand["sdpMLineIndex"] as? Int
            return .rtcIce(IceCandidatePayload(candidate: candidate, sdpMid: sdpMid, sdpMLineIndex: sdpMLineIndex))

        case "ping":
            guard let atMs = (json["atMs"] as? NSNumber)?.doubleValue, atMs.isFinite else { return nil }
            return .ping(atMs: atMs)

        case "room-error":
            return .roomError(
                code: (json["code"] as? String) ?? "",
                message: (json["message"] as? String) ?? ""
            )

        default:
            return nil
        }
    }

    static func jsonString(_ object: [String: Any]) -> String? {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func buildRtcAnswerJson(sdp: String) -> String? {
        jsonString(["type": "rtc-answer", "sdp": sdp])
    }

    static func buildRtcIceJson(_ payload: IceCandidatePayload) -> String? {
        var cand: [String: Any] = ["candidate": payload.candidate]
        if let mid = payload.sdpMid { cand["sdpMid"] = mid }
        if let index = payload.sdpMLineIndex { cand["sdpMLineIndex"] = index }
        return jsonString(["type": "rtc-ice", "candidate": cand])
    }

    static func buildPongJson(atMs: Double) -> String? {
        jsonString(["type": "pong", "atMs": atMs])
    }

    static func buildWebPoseJson(seq: Int64, sentAtMs: Int64, quaternion: [Double]) -> String? {
        let q = WebPlayPoseMath.normalize(quaternion)
        return jsonString([
            "type": "web-pose",
            "seq": seq,
            "sentAtMs": sentAtMs,
            "quaternion": q,
        ])
    }

    static func buildWebDeviceJson(
        screenWidth: Int,
        screenHeight: Int,
        dpr: Double,
        modelHint: String?
    ) -> String? {
        var payload: [String: Any] = [
            "type": "web-device",
            "platform": "ios",
            "screenWidth": min(max(screenWidth, 100), 4_000),
            "screenHeight": min(max(screenHeight, 100), 4_000),
            "dpr": ((min(max(dpr, 0.5), 6.0) * 1_000.0).rounded()) / 1_000.0,
        ]
        if let trimmed = modelHint?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty {
            payload["modelHint"] = String(trimmed.prefix(64))
        }
        return jsonString(payload)
    }
}

/// Converts CoreMotion `.xArbitraryZVertical` unit quaternions (`[x, y, z, w]`)
/// into the Three.js WebPlay body frame (+X right, +Y up, -Z forward) and applies
/// tabletop yaw-only calibration matching `src/webplay/phoneSensors.ts`.
enum WebPlayPoseMath {
    private static let sqrtHalf = sqrt(0.5)
    private static let worldFromEnu = [-sqrtHalf, 0.0, 0.0, sqrtHalf]

    static func normalize(_ q: [Double]) -> [Double] {
        guard q.count == 4, q.allSatisfy(\.isFinite) else { return [0, 0, 0, 1] }
        let norm = sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
        guard norm > 1e-9 else { return [0, 0, 0, 1] }
        return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm]
    }

    static func multiply(_ a: [Double], _ b: [Double]) -> [Double] {
        let ax = a[0], ay = a[1], az = a[2], aw = a[3]
        let bx = b[0], by = b[1], bz = b[2], bw = b[3]
        return [
            aw * bx + ax * bw + ay * bz - az * by,
            aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw,
            aw * bw - ax * bx - ay * by - az * bz,
        ]
    }

    static func rotateVector(_ q: [Double], _ v: [Double]) -> [Double] {
        let qx = q[0], qy = q[1], qz = q[2], qw = q[3]
        let vx = v[0], vy = v[1], vz = v[2]
        let ix = qw * vx + qy * vz - qz * vy
        let iy = qw * vy + qz * vx - qx * vz
        let iz = qw * vz + qx * vy - qy * vx
        let iw = -qx * vx - qy * vy - qz * vz
        return [
            ix * qw + iw * -qx + iy * -qz - iz * -qy,
            iy * qw + iw * -qy + iz * -qx - ix * -qz,
            iz * qw + iw * -qz + ix * -qy - iy * -qx,
        ]
    }

    static func sensorToWorldBody(_ sensorQuat: [Double]) -> [Double] {
        normalize(multiply(worldFromEnu, normalize(sensorQuat)))
    }

    static func calibrateTabletopYaw(_ worldBodyQuat: [Double]) -> [Double] {
        let top = rotateVector(worldBodyQuat, [0, 1, 0])
        let horiz = hypot(top[0], top[2])
        let yawAngle = horiz >= 0.15 ? atan2(top[0], -top[2]) : 0.0
        let half = yawAngle * 0.5
        return [0, sin(half), 0, cos(half)]
    }

    static func applyTabletopYaw(_ worldBodyQuat: [Double], calibrationYaw: [Double]?) -> [Double] {
        guard let calibrationYaw else { return normalize(worldBodyQuat) }
        return normalize(multiply(calibrationYaw, worldBodyQuat))
    }
}
