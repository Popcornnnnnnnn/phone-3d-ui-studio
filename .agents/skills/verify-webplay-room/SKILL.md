---
name: verify-webplay-room
description: Formally verify WebPlay room relay takeover, Durable Object close deduplication, P2P DataChannel teardown, ICE fallback/retry, relayed peer-ping/peer-pong RTT isolation, stale WebRTC offer suppression, and 4001 reconnect-storm invariants with TLA+ and TLC. Run during any major update or when changing worker/src/index.ts, src/webplay/roomConnection.ts, scripts/webplay-room-relay.mjs, or shared/webPlayProtocol.mjs.
---

# Verify WebPlay Room Protocol State Machine

Checks `formal/WebPlayRoomProtocol.tla` covering the WebPlay room relay and client P2P takeover/retry lifecycle across Cloudflare Durable Objects, the local Node dev relay, and browser clients.

## Coverage & Sync Record

- `sync_commit`: `3ef0238`
- **Covered files & symbols:**
  - `worker/src/index.ts`: `RELAYED_TYPES` (`peer-ping`/`peer-pong`), `RoomRelay.fetch`, `RoomRelay.webSocketMessage`, `RoomRelay.webSocketClose`, `RoomRelay.webSocketError`, `RoomRelay.handleSocketClose`, `RoomRelay.getActiveSockets`
  - `src/webplay/roomConnection.ts`: `RoomConnection.openSocket`, `RoomConnection.handleRawPayload` (`peer-ping`/`peer-pong` and `pong` transport/status RTT gating, `rtc-offer` paired-state guard), `RoomConnection.startPeerAsOfferer`, `RoomConnection.acceptOffer` (retry `paired-p2p` -> `paired-relay` downgrade), `RoomConnection.retryP2P`, `RoomConnection.scheduleAutoP2PRetry`, ICE stall/disconnect fallback handlers, `RoomConnection.teardownPeer`
  - `scripts/webplay-room-relay.mjs`: `RELAYED_TYPES`, `createWebPlayRoomRelay` (`handleUpgrade`, `releaseSocket`)
  - `shared/webPlayProtocol.mjs`: `ROOM_REPLACED_CLOSE_CODE`, `parseWebPlayMessage` (`peer-ping`/`peer-pong`)
- **Check for code drift since last sync:**
  ```sh
  git diff 3ef0238..HEAD -- \
    worker/src/index.ts \
    src/webplay/roomConnection.ts \
    scripts/webplay-room-relay.mjs \
    shared/webPlayProtocol.mjs
  ```

If any covered file changed after `sync_commit`, follow the installed `maintain-formal-verification-skill` before trusting a pass. Advance `sync_commit` only after confirming `formal/WebPlayRoomProtocol.tla` faithfully describes `HEAD` and passes a mutation check.

## Verified Properties (Invariants)

1. **`NoSplitBrainPeerLeft`:** Whenever an active desktop holds the room (`activeDesktop /= "none"`), the phone is never falsely dropped to `waiting-peer`, no `peer-left` notice is emitted, and no `peer-left` is in flight (`~phonePeerLeftPending`).
2. **`NoStaleP2PRouting`:** Once asynchronous WebSocket control delivery settles (`~phonePeerJoinedPending /\ ~phonePeerLeftPending`), neither open WebRTC DataChannel (`phoneDcTarget` reliable `'phone3d'` and `phonePoseDcTarget` unordered `'phone3d-pose'`) nor an active remote P2P video track (`phoneVideoTarget`) on the phone ever points to an evicted or departed desktop, and `phoneStatus = "paired-p2p"` never persists after `teardownPeer()` tears down channels (including when `acceptOffer()` receives a Desktop retry `rtc-offer`). *Propagation window:* while `peer-joined` or `peer-left` is still in flight across WebSocket (and `d1`'s `4001` close is racing across clients), `Phone` may temporarily hold its direct `d1` handles until `PhoneReceivesPeerJoined` or `PhoneReceivesPeerLeft` tears them down via `teardownPeer()`.
3. **`No4001ReconnectStorm`:** A client evicted with close code `4001` (`Replaced by new connection`) never auto-reconnects to evict the active holder.
4. **`NoSupersededMessageRelayed`:** Late frames (pose, `rtc-*`, or `peer-ping`/`peer-pong`) sent on a superseded socket before its close completes are never relayed to the room peer.
5. **`NoStaleOfferSent`:** An in-flight WebRTC `setLocalDescription` (initial or retry offer) whose `RTCPeerConnection` was torn down never sends a stale `rtc-offer`.
6. **`AtMostOnePeerLeft`:** `webSocketError` followed by `webSocketClose` on the active socket emits at most one `peer-left` event (`peerLeftEvents <= 1`).
7. **`NoStaleRelayRttInP2P`:** A relayed `peer-pong` arriving over WebSocket after the client upgraded to `paired-p2p` (or dropped to `waiting-peer`) is ignored and never corrupts P2P RTT telemetry (`~staleRelayPongAccepted`).
8. **`NoDeadlock`:** Every execution reaches the settled terminal state (`Done`) cleanly.

## Bounds, Assumptions & Out-of-Scope

- **Bounds:** Single room (`1` phone + `2` desktop generations: initial `d1` paired over P2P, takeover by `d2`, asynchronous FIFO WebSocket delivery of `peer-joined` and `peer-left` to `phone`, interleaved with `d1`'s delayed server close, `d1`'s late message, `d1`'s `4001` client close, `d2`'s async offer/P2P upgrade, 1 bounded relayed `peer-ping`/`peer-pong` RTT probe racing with P2P upgrade, 1 bounded ICE stall/disconnect fallback + manual `retryP2P()` cycle with `PhoneAcceptsRetryOffer` / `PhoneIceFallbackToRelay`, and `d2`'s error+close or clean disconnect).
- **Out of scope:** Multi-room isolation, sub-millisecond direct-P2P writes during the client's pre-`peer-joined` propagation window, WebRTC ICE candidate buffering ordering and local ICE gating details (covered by Vitest in `src/webplay/roomConnection.test.ts`), Rapier physics state, and LAN/ARKit bridge (`scripts/live-bridge.mjs`).

## Verified Status at `3ef0238`

- **`WebPlayRoomProtocol`:** TLC explores **769 distinct states / 2,826 states generated** (depth 13). `TypeOK`, `NoSplitBrainPeerLeft`, `NoStaleP2PRouting`, `No4001ReconnectStorm`, `NoSupersededMessageRelayed`, `NoStaleOfferSent`, `AtMostOnePeerLeft`, `NoStaleRelayRttInP2P`, and `NoDeadlock` all **hold** (`exit 0`).
- **Mutation proofs:**
  - Mutation D: omitting `phoneStatus' = "paired-relay"` in `PhoneAcceptsRetryOffer` (the exact phantom `paired-p2p` bug fixed in `RoomConnection.acceptOffer`) fails `NoStaleP2PRouting` in 7 steps (`exit 1`).
  - Mutation E: removing the `status === "paired-relay"` guard in `RelayPeerPongHandled` fails `NoStaleRelayRttInP2P` in 6 steps (`exit 1`).
  - Prior mutations A–C (`RelayClosesSupersededD1` emitting `peer-left`, skipping `phoneDcTarget'` / `phonePoseDcTarget'` reset in `PhoneReceivesPeerJoined`) remain covered by unchanged invariants.
- **Vitest regression coverage:** `worker/src/index.test.ts`, `src/webplay/roomConnection.test.ts` (including retry `rtc-offer` downgrade to `paired-relay`, stray `rtc-offer` / stale `pong` suppression while `waiting-peer`, `peer-ping`/`peer-pong` RTT gating, ICE stall/disconnect recovery, and local/incoming ICE gating), and `scripts/webplay-room-relay.test.mjs`.

Treat any failure in these invariants or `NoDeadlock` as a blocker before merging or deploying the Worker.

## How to Run

Run the spec with the installed `/statechart` skill, writing outputs to a fresh directory under `/tmp` (never inside the repository):

- Model: `formal/WebPlayRoomProtocol.tla`
- Config: `formal/WebPlayRoomProtocol.cfg`
- View: `formal/webplay-view.mjs`
- Output: `/tmp/phone3d-statechart-webplay-<run>`

*Contributor fallback (without the `/statechart` skill):* run standard TLC (`java -cp tla2tools.jar tlc2.TLC -config formal/WebPlayRoomProtocol.cfg formal/WebPlayRoomProtocol.tla`).

## Interpreting Results & Upkeep Rules

- **Never weaken an invariant** or shrink bounds solely to make TLC pass.
- **Replay every violation:** Map each TLC counterexample step directly to `worker/src/index.test.ts` or `src/webplay/roomConnection.test.ts`. If the step sequence cannot happen in real runtime execution, fix the model; if it can, fix product code and add a regression test.
- **Separate commits:** Keep formal model and verification skill updates (`formal/`, `.agents/skills/verify-webplay-room/`, `.claude/skills/verify-webplay-room/`) in commits separate from product bug fixes.
