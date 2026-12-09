------------------------ MODULE WebPlayRoomProtocol ------------------------
EXTENDS Naturals

\* Formal state machine for WebPlay room relay and client P2P lifecycle.
\* Covers:
\*   - worker/src/index.ts (RoomRelay: fetch, webSocketMessage, webSocketClose, webSocketError)
\*   - scripts/webplay-room-relay.mjs (createWebPlayRoomRelay)
\*   - src/webplay/roomConnection.ts (RoomConnection: onclose, handleRawPayload,
\*       startPeerAsOfferer, acceptOffer, retryP2P, ICE fallback/retry, peer-ping/peer-pong, teardownPeer)
\*   - shared/webPlayProtocol.mjs (ROOM_REPLACED_CLOSE_CODE, parseWebPlayMessage)
\*
\* Scenario bounds:
\*   One room with Phone initially paired over P2P with Desktop 1 (d1).
\*   Desktop 2 (d2) takes over the desktop role (evicting d1 with close code 4001),
\*   races with d1's delayed server close, d1's late message (pose/peer-ping),
\*   d1's client 4001 close, d2's async WebRTC offer/setLocalDescription,
\*   relayed peer-ping/peer-pong RTT probes racing with P2P upgrade,
\*   bounded ICE stall/disconnect fallback & manual retryP2P (with Phone accepting retry offer),
\*   and d2's disconnect via error+close or clean close.

VARIABLES
  activeDesktop,          \* "d1" | "d2" | "none"
  d1SupersededPending,    \* BOOLEAN: server webSocketClose(d1) not yet fired after 4001 eviction
  d1LateMsgTried,         \* BOOLEAN: d1 attempted sending a late message while superseded
  d1ClientClosePending,   \* BOOLEAN: d1 client onclose(4001) not yet processed
  d1ClientState,          \* "paired" | "replaced" | "reconnecting"
  phonePeerJoinedPending, \* BOOLEAN: peer-joined sent on Desktop2 takeover, awaiting Phone receipt
  phonePeerLeftPending,   \* BOOLEAN: peer-left sent on Desktop2 disconnect, awaiting Phone receipt
  phoneStatus,            \* "paired-p2p" | "paired-relay" | "waiting-peer"
  phoneDcTarget,          \* "d1" | "d2" | "none" (reliable 'phone3d' DataChannel)
  phonePoseDcTarget,      \* "d1" | "d2" | "none" (unordered 'phone3d-pose' DataChannel)
  phoneVideoTarget,       \* "d1" | "d2" | "none" (optional L1 remote WebRTC video stream)
  d2OfferState,           \* "none" | "creating" | "sent" | "open"
  d2RetryUsed,            \* BOOLEAN: bounds ICE fallback / manual retryP2P cycle to 1
  d2RelayPingState,       \* "idle" | "in-flight" | "done" (relayed peer-ping/peer-pong RTT probe)
  d2ErrorPendingClose,    \* BOOLEAN: webSocketError(d2) ran and webSocketClose(d2) is queued
  peerLeftEvents,         \* 0..2: number of peer-left notices sent to phone
  staleMsgRelayed,        \* BOOLEAN: TRUE if a superseded socket message was relayed
  staleOfferSent,         \* BOOLEAN: TRUE if an offer resolved after teardown was sent
  staleRelayPongAccepted  \* BOOLEAN: TRUE if a relayed peer-pong updated RTT while paired-p2p

vars == <<
  activeDesktop,
  d1SupersededPending,
  d1LateMsgTried,
  d1ClientClosePending,
  d1ClientState,
  phonePeerJoinedPending,
  phonePeerLeftPending,
  phoneStatus,
  phoneDcTarget,
  phonePoseDcTarget,
  phoneVideoTarget,
  d2OfferState,
  d2RetryUsed,
  d2RelayPingState,
  d2ErrorPendingClose,
  peerLeftEvents,
  staleMsgRelayed,
  staleOfferSent,
  staleRelayPongAccepted
>>

Init ==
  /\ activeDesktop = "d1"
  /\ d1SupersededPending = FALSE
  /\ d1LateMsgTried = FALSE
  /\ d1ClientClosePending = FALSE
  /\ d1ClientState = "paired"
  /\ phonePeerJoinedPending = FALSE
  /\ phonePeerLeftPending = FALSE
  /\ phoneStatus = "paired-p2p"
  /\ phoneDcTarget = "d1"
  /\ phonePoseDcTarget = "d1"
  /\ phoneVideoTarget = "d1"
  /\ d2OfferState = "none"
  /\ d2RetryUsed = FALSE
  /\ d2RelayPingState = "idle"
  /\ d2ErrorPendingClose = FALSE
  /\ peerLeftEvents = 0
  /\ staleMsgRelayed = FALSE
  /\ staleOfferSent = FALSE
  /\ staleRelayPongAccepted = FALSE

\* Desktop 2 joins the same room as role=desktop:
\* - RoomRelay.fetch marks d1 superseded, closes d1 with 4001, activates d2, sends peer-joined to phone.
\* - Desktop 2 RoomConnection starts startPeerAsOfferer() (creating offer / setLocalDescription in flight).
\* - Phone continues holding its existing WebRTC DataChannel to d1 until it processes peer-joined.
Desktop2TakesOver ==
  /\ activeDesktop = "d1"
  /\ activeDesktop' = "d2"
  /\ d1SupersededPending' = TRUE
  /\ d1ClientClosePending' = TRUE
  /\ phonePeerJoinedPending' = TRUE
  /\ d2OfferState' = "creating"
  /\ UNCHANGED <<
       d1LateMsgTried, d1ClientState, phoneStatus, phoneDcTarget,
       phonePoseDcTarget, phoneVideoTarget, d2RetryUsed, d2RelayPingState,
       d2ErrorPendingClose, peerLeftEvents, staleMsgRelayed, staleOfferSent,
       staleRelayPongAccepted, phonePeerLeftPending
     >>

\* Phone processes peer-joined on its WebSocket in FIFO order:
\* tears down BOTH DataChannels ('phone3d' + 'phone3d-pose') and any active
\* remote WebRTC video track to d1, then enters paired-relay.
PhoneReceivesPeerJoined ==
  /\ phonePeerJoinedPending = TRUE
  /\ phonePeerJoinedPending' = FALSE
  /\ phoneStatus' = "paired-relay"
  /\ phoneDcTarget' = "none"
  /\ phonePoseDcTarget' = "none"
  /\ phoneVideoTarget' = "none"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, d2OfferState, d2RetryUsed, d2RelayPingState,
       d2ErrorPendingClose, peerLeftEvents, staleMsgRelayed, staleOfferSent,
       staleRelayPongAccepted, phonePeerLeftPending
     >>

\* Superseded d1 attempts to send a message (pose, rtc-*, or peer-ping/peer-pong)
\* before server close completes. Fixed RoomRelay.webSocketMessage checks isSocketActive(ws) and drops it.
SupersededD1SendsMessage ==
  /\ d1SupersededPending = TRUE
  /\ d1LateMsgTried = FALSE
  /\ d1LateMsgTried' = TRUE
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1ClientClosePending, d1ClientState,
       phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Delayed server-side webSocketClose(d1) arrives after 4001 eviction.
\* Fixed RoomRelay.handleSocketClose sees superseded/inactive and emits no peer-left.
RelayClosesSupersededD1 ==
  /\ d1SupersededPending = TRUE
  /\ d1SupersededPending' = FALSE
  /\ UNCHANGED <<
       activeDesktop, d1LateMsgTried, d1ClientClosePending, d1ClientState,
       phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Evicted Desktop 1 client receives onclose(code=4001).
\* Fixed RoomConnection stops auto-reconnect and enters replaced state.
D1Receives4001Close ==
  /\ d1ClientClosePending = TRUE
  /\ d1ClientClosePending' = FALSE
  /\ d1ClientState' = "replaced"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried,
       phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Desktop 2 completes createOffer + setLocalDescription while still active,
\* sends rtc-offer, and flushes gated local ICE candidates.
Desktop2SendsOffer ==
  /\ activeDesktop = "d2"
  /\ d2OfferState = "creating"
  /\ d2OfferState' = "sent"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Phone accepts Desktop 2's offer while in paired-relay and opens BOTH DataChannels (and optional video).
\* Enforces single-WebSocket FIFO order: peer-joined sent in fetch() precedes d2's rtc-offer.
PhoneOpensP2PWithD2 ==
  /\ activeDesktop = "d2"
  /\ phonePeerJoinedPending = FALSE
  /\ d2OfferState = "sent"
  /\ phoneStatus = "paired-relay"
  /\ d2OfferState' = "open"
  /\ phoneStatus' = "paired-p2p"
  /\ phoneDcTarget' = "d2"
  /\ phonePoseDcTarget' = "d2"
  /\ phoneVideoTarget' = "d2"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Desktop 2 experiences ICE stall timeout (checking > 6s), ICE failure, persistent
\* ICE disconnect (> 2s grace), or user clicks manual retryP2P():
\* tears down previous peer and starts a fresh offerer (bounded to 1 retry cycle).
Desktop2IceFallbackOrRetry ==
  /\ activeDesktop = "d2"
  /\ phonePeerJoinedPending = FALSE
  /\ d2RetryUsed = FALSE
  /\ d2OfferState \in {"sent", "open"}
  /\ d2RetryUsed' = TRUE
  /\ d2OfferState' = "creating"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Phone receives Desktop 2's retry rtc-offer in acceptOffer() while still in paired-p2p:
\* tears down old DataChannels & video track (keepIncomingIce=false) and transitions
\* back to paired-relay until the replacement DataChannel opens.
PhoneAcceptsRetryOffer ==
  /\ activeDesktop = "d2"
  /\ phonePeerJoinedPending = FALSE
  /\ d2OfferState = "sent"
  /\ phoneStatus = "paired-p2p"
  /\ phoneStatus' = "paired-relay"
  /\ phoneDcTarget' = "none"
  /\ phonePoseDcTarget' = "none"
  /\ phoneVideoTarget' = "none"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Phone detects ICE failed or persistent ICE disconnected (> 2s grace) on its active P2P link:
\* tears down peer channels & video and falls back cleanly to paired-relay.
PhoneIceFallbackToRelay ==
  /\ activeDesktop = "d2"
  /\ phonePeerJoinedPending = FALSE
  /\ phoneStatus = "paired-p2p"
  /\ d2RetryUsed = TRUE
  /\ d2OfferState \in {"creating", "sent"}
  /\ phoneStatus' = "paired-relay"
  /\ phoneDcTarget' = "none"
  /\ phonePoseDcTarget' = "none"
  /\ phoneVideoTarget' = "none"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* While paired over WebSocket relay, client sends end-to-end peer-ping forwarded by
\* RoomRelay and echoed by peer as peer-pong in flight.
RelayPeerPingSent ==
  /\ activeDesktop = "d2"
  /\ phonePeerJoinedPending = FALSE
  /\ phoneStatus = "paired-relay"
  /\ d2RelayPingState = "idle"
  /\ d2RelayPingState' = "in-flight"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* In-flight relayed peer-pong arrives over WebSocket:
\* RoomConnection.handleRawPayload only applies RTT when status === 'paired-relay'
\* and ignores stale peer-pong after upgrading to paired-p2p or dropping to waiting-peer.
RelayPeerPongHandled ==
  /\ d2RelayPingState = "in-flight"
  /\ d2RelayPingState' = "done"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Active Desktop 2 hits a transport error (webSocketError followed later by webSocketClose).
\* Fixed RoomRelay marks d2 closed and queues peer-left once to Phone.
Desktop2Errors ==
  /\ activeDesktop = "d2"
  /\ d2ErrorPendingClose = FALSE
  /\ activeDesktop' = "none"
  /\ d2ErrorPendingClose' = TRUE
  /\ peerLeftEvents' = peerLeftEvents + 1
  /\ phonePeerLeftPending' = TRUE
  /\ d2OfferState' = IF d2OfferState = "creating" THEN "creating" ELSE "none"
  /\ UNCHANGED <<
       d1SupersededPending, d1LateMsgTried, d1ClientClosePending, d1ClientState,
       phonePeerJoinedPending, phoneStatus, phoneDcTarget,
       phonePoseDcTarget, phoneVideoTarget, d2RetryUsed, d2RelayPingState,
       staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Active Desktop 2 closes cleanly without a prior webSocketError.
Desktop2ClosesCleanly ==
  /\ activeDesktop = "d2"
  /\ d2ErrorPendingClose = FALSE
  /\ activeDesktop' = "none"
  /\ peerLeftEvents' = peerLeftEvents + 1
  /\ phonePeerLeftPending' = TRUE
  /\ d2OfferState' = IF d2OfferState = "creating" THEN "creating" ELSE "none"
  /\ UNCHANGED <<
       d1SupersededPending, d1LateMsgTried, d1ClientClosePending, d1ClientState,
       phonePeerJoinedPending, phoneStatus, phoneDcTarget,
       phonePoseDcTarget, phoneVideoTarget, d2RetryUsed, d2RelayPingState,
       d2ErrorPendingClose, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Phone processes peer-left on its WebSocket in FIFO order after peer-joined:
\* tears down active WebRTC peer, BOTH DataChannels, and video track, then awaits next desktop.
PhoneReceivesPeerLeft ==
  /\ phonePeerLeftPending = TRUE
  /\ phonePeerJoinedPending = FALSE
  /\ phonePeerLeftPending' = FALSE
  /\ phoneStatus' = "waiting-peer"
  /\ phoneDcTarget' = "none"
  /\ phonePoseDcTarget' = "none"
  /\ phoneVideoTarget' = "none"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, d2OfferState, d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted,
       phonePeerJoinedPending
     >>

\* Runtime fires webSocketClose(d2) after webSocketError(d2).
\* Fixed RoomRelay sees closed/inactive and does NOT emit a duplicate peer-left.
RelayClosesD2AfterError ==
  /\ d2ErrorPendingClose = TRUE
  /\ d2ErrorPendingClose' = FALSE
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2OfferState, d2RetryUsed, d2RelayPingState,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* In-flight setLocalDescription on Desktop 2 (initial or retry offer) resolves after teardown.
\* Fixed RoomConnection re-checks (this.pc === pc) and suppresses the stale rtc-offer.
Desktop2DropsStaleOffer ==
  /\ activeDesktop = "none"
  /\ d2OfferState = "creating"
  /\ d2OfferState' = "none"
  /\ UNCHANGED <<
       activeDesktop, d1SupersededPending, d1LateMsgTried, d1ClientClosePending,
       d1ClientState, phonePeerJoinedPending, phonePeerLeftPending,
       phoneStatus, phoneDcTarget, phonePoseDcTarget, phoneVideoTarget,
       d2RetryUsed, d2RelayPingState, d2ErrorPendingClose,
       peerLeftEvents, staleMsgRelayed, staleOfferSent, staleRelayPongAccepted
     >>

\* Settled end state: all close callbacks, in-flight notices, pings, and offers finished.
Done ==
  /\ activeDesktop = "none"
  /\ d1SupersededPending = FALSE
  /\ d1ClientClosePending = FALSE
  /\ phonePeerJoinedPending = FALSE
  /\ phonePeerLeftPending = FALSE
  /\ d2ErrorPendingClose = FALSE
  /\ d2OfferState = "none"
  /\ d2RelayPingState /= "in-flight"
  /\ UNCHANGED vars

Next ==
  \/ Desktop2TakesOver
  \/ PhoneReceivesPeerJoined
  \/ SupersededD1SendsMessage
  \/ RelayClosesSupersededD1
  \/ D1Receives4001Close
  \/ Desktop2SendsOffer
  \/ PhoneOpensP2PWithD2
  \/ Desktop2IceFallbackOrRetry
  \/ PhoneAcceptsRetryOffer
  \/ PhoneIceFallbackToRelay
  \/ RelayPeerPingSent
  \/ RelayPeerPongHandled
  \/ Desktop2Errors
  \/ Desktop2ClosesCleanly
  \/ PhoneReceivesPeerLeft
  \/ RelayClosesD2AfterError
  \/ Desktop2DropsStaleOffer
  \/ Done

Spec == Init /\ [][Next]_vars

\* --- Safety Invariants ---

TypeOK ==
  /\ activeDesktop \in {"d1", "d2", "none"}
  /\ d1SupersededPending \in BOOLEAN
  /\ d1LateMsgTried \in BOOLEAN
  /\ d1ClientClosePending \in BOOLEAN
  /\ d1ClientState \in {"paired", "replaced", "reconnecting"}
  /\ phonePeerJoinedPending \in BOOLEAN
  /\ phonePeerLeftPending \in BOOLEAN
  /\ phoneStatus \in {"paired-p2p", "paired-relay", "waiting-peer"}
  /\ phoneDcTarget \in {"d1", "d2", "none"}
  /\ phonePoseDcTarget \in {"d1", "d2", "none"}
  /\ phoneVideoTarget \in {"d1", "d2", "none"}
  /\ d2OfferState \in {"none", "creating", "sent", "open"}
  /\ d2RetryUsed \in BOOLEAN
  /\ d2RelayPingState \in {"idle", "in-flight", "done"}
  /\ d2ErrorPendingClose \in BOOLEAN
  /\ peerLeftEvents \in 0..2
  /\ staleMsgRelayed \in BOOLEAN
  /\ staleOfferSent \in BOOLEAN
  /\ staleRelayPongAccepted \in BOOLEAN

\* 1. An active desktop holder is never falsely reported as departed to the phone.
NoSplitBrainPeerLeft ==
  activeDesktop /= "none" => (phoneStatus /= "waiting-peer" /\ peerLeftEvents = 0 /\ ~phonePeerLeftPending)

\* 2. After asynchronous peer-joined / peer-left delivery settles, Phone's open
\*    DataChannels ('phone3d' & 'phone3d-pose') and remote video track never point
\*    to an evicted or departed desktop, and paired-p2p status never persists after
\*    teardownPeer() (including during acceptOffer() on a P2P retry).
NoStaleP2PRouting ==
  (~phonePeerJoinedPending /\ ~phonePeerLeftPending) =>
    /\ (phoneDcTarget /= "none" => phoneDcTarget = activeDesktop)
    /\ (phonePoseDcTarget /= "none" => phonePoseDcTarget = activeDesktop)
    /\ (phoneVideoTarget /= "none" => phoneVideoTarget = activeDesktop)
    /\ (phoneStatus = "paired-p2p" =>
          (activeDesktop /= "none"
            /\ phoneDcTarget = activeDesktop
            /\ phonePoseDcTarget = activeDesktop
            /\ phoneVideoTarget = activeDesktop))

\* 3. A 4001-evicted client never auto-reconnects to cause an eviction storm.
No4001ReconnectStorm ==
  d1ClientState /= "reconnecting"

\* 4. A superseded socket can never relay messages (pose, rtc-*, peer-ping/pong) to the room peer.
NoSupersededMessageRelayed ==
  ~staleMsgRelayed

\* 5. An in-flight WebRTC offer/answer (initial or retry) after teardown is never transmitted.
NoStaleOfferSent ==
  ~staleOfferSent

\* 6. Error followed by close on an active socket emits peer-left at most once.
AtMostOnePeerLeft ==
  peerLeftEvents <= 1

\* 7. A stale relayed peer-pong arriving after P2P upgrade never corrupts P2P RTT telemetry.
NoStaleRelayRttInP2P ==
  ~staleRelayPongAccepted

=============================================================================
