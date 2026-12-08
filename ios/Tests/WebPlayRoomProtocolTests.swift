import Foundation
import XCTest
@testable import Phone3DClockSync

final class WebPlayRoomProtocolTests: XCTestCase {
    func testParsesLocalBridgeAndWebPlayRoomTargets() throws {
        let local = try PairingTarget.parse("phone3dstudio://pair?bridge=ws%3A%2F%2F192.168.1.42%3A4319%2F")
        XCTAssertEqual(local, .localBridge(try BridgeEndpoint("ws://192.168.1.42:4319/")))

        let room = try PairingTarget.parse("https://phone3d.popcornnn.xyz/?pair=abC-234")
        XCTAssertEqual(room.formattedRoomCode, "ABC-234")
        XCTAssertEqual(
            room.signalingWebSocketURL?.absoluteString,
            "wss://phone3d.popcornnn.xyz/api/room/ABC234?role=phone"
        )

        let bare = try PairingTarget.parse("k9m-4p2")
        XCTAssertEqual(
            bare.signalingWebSocketURL?.absoluteString,
            "wss://phone3d.popcornnn.xyz/api/room/K9M4P2?role=phone"
        )

        XCTAssertThrowsError(try PairingTarget.parse("O0I1L!"))
        XCTAssertThrowsError(try PairingTarget.parse("https://example.com/"))
    }

    func testParsesRoomSignalsAndBuildsDevicePoseMessages() {
        let joined = WebPlayRoomCodec.parseIncoming(
            #"{"type":"room-joined","roomCode":"abc-234","role":"phone","peerConnected":true}"#
        )
        XCTAssertEqual(joined, .roomJoined(roomCode: "ABC234", role: "phone", peerConnected: true))
        XCTAssertNil(WebPlayRoomCodec.parseIncoming(#"{"type":"room-joined","roomCode":"O0I1L!"}"#))

        let deviceJson = WebPlayRoomCodec.buildWebDeviceJson(
            screenWidth: 393,
            screenHeight: 852,
            dpr: 3.0,
            modelHint: "iPhone18,2"
        )
        XCTAssertNotNil(deviceJson)
        XCTAssertTrue(deviceJson!.contains(#""platform":"ios""#))
        XCTAssertTrue(deviceJson!.contains(#""modelHint":"iPhone18,2""#))
    }

    func testMatchesBrowserPhoneSensorsGoldenQuaternionVectors() {
        let flatWorld = WebPlayPoseMath.sensorToWorldBody([0, 0, 0, 1])
        let screenNormal = WebPlayPoseMath.rotateVector(flatWorld, [0, 0, 1])
        let phoneTop = WebPlayPoseMath.rotateVector(flatWorld, [0, 1, 0])
        let phoneRight = WebPlayPoseMath.rotateVector(flatWorld, [1, 0, 0])

        XCTAssertEqual(screenNormal[0], 0.0, accuracy: 1e-5)
        XCTAssertEqual(screenNormal[1], 1.0, accuracy: 1e-5)
        XCTAssertEqual(screenNormal[2], 0.0, accuracy: 1e-5)
        XCTAssertEqual(phoneTop[2], -1.0, accuracy: 1e-5)
        XCTAssertEqual(phoneRight[0], 1.0, accuracy: 1e-5)

        let yawRad = 75.0 * Double.pi / 180.0
        let qYawEnu = [0.0, 0.0, sin(yawRad / 2.0), cos(yawRad / 2.0)]
        let rollRad = 25.0 * Double.pi / 180.0
        let qRoll = [0.0, sin(rollRad / 2.0), 0.0, cos(rollRad / 2.0)]

        let neutralWorld = WebPlayPoseMath.sensorToWorldBody(qYawEnu)
        let cal = WebPlayPoseMath.calibrateTabletopYaw(neutralWorld)
        let tiltedSensor = WebPlayPoseMath.multiply(qYawEnu, qRoll)
        let leveled = WebPlayPoseMath.applyTabletopYaw(
            WebPlayPoseMath.sensorToWorldBody(tiltedSensor),
            calibrationYaw: cal
        )

        let tiltedRight = WebPlayPoseMath.rotateVector(leveled, [1, 0, 0])
        let tiltedTop = WebPlayPoseMath.rotateVector(leveled, [0, 1, 0])
        XCTAssertLessThan(tiltedRight[1], -0.35)
        XCTAssertLessThan(tiltedTop[2], -0.9)
    }
}
