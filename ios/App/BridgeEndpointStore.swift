import Foundation

enum BridgeEndpointStore {
    private static let key = "pairedBridgeEndpoint"

    static var embedded: BridgeEndpoint? {
        (Bundle.main.object(forInfoDictionaryKey: "LiveBridgeURL") as? String)
            .flatMap { try? BridgeEndpoint($0) }
    }

    static var current: BridgeEndpoint? {
        if let saved = UserDefaults.standard.string(forKey: key),
           let endpoint = try? BridgeEndpoint(saved) { return endpoint }
        return embedded
    }

    static func save(_ endpoint: BridgeEndpoint) {
        UserDefaults.standard.set(endpoint.url.absoluteString, forKey: key)
    }
}

enum PairingTargetStore {
    private static let key = "pairedTargetInput"

    static var current: PairingTarget? {
        if let saved = UserDefaults.standard.string(forKey: key),
           let target = try? PairingTarget.parse(saved) {
            return target
        }
        return BridgeEndpointStore.current.map { .localBridge($0) }
    }

    static func save(_ target: PairingTarget) {
        UserDefaults.standard.set(target.displayValue, forKey: key)
        if case let .localBridge(endpoint) = target {
            BridgeEndpointStore.save(endpoint)
        }
    }
}
