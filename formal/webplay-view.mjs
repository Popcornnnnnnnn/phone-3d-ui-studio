export const title = "WebPlay Room Relay, P2P Retry, and Takeover Lifecycle";

export const colors = {
  paired: "teal",
  takeover: "blue",
  waiting: "tan",
  broken: "pink",
};

const hasViolation = (v) => {
  const splitBrain =
    v.activeDesktop !== "none" &&
    (v.phoneStatus === "waiting-peer" || v.peerLeftEvents > 0 || v.phonePeerLeftPending);
  const staleP2P =
    (!v.phonePeerJoinedPending && !v.phonePeerLeftPending) &&
    ((v.phoneDcTarget !== "none" && v.phoneDcTarget !== v.activeDesktop) ||
      (v.phonePoseDcTarget !== "none" && v.phonePoseDcTarget !== v.activeDesktop) ||
      (v.phoneVideoTarget !== "none" && v.phoneVideoTarget !== v.activeDesktop) ||
      (v.phoneStatus === "paired-p2p" &&
        (v.activeDesktop === "none" ||
          v.phoneDcTarget !== v.activeDesktop ||
          v.phonePoseDcTarget !== v.activeDesktop ||
          v.phoneVideoTarget !== v.activeDesktop)));
  const reconnectStorm = v.d1ClientState === "reconnecting";
  const staleRelay = Boolean(v.staleMsgRelayed);
  const staleOffer = Boolean(v.staleOfferSent);
  const dupPeerLeft = v.peerLeftEvents > 1;
  const staleRelayRtt = Boolean(v.staleRelayPongAccepted);
  return {
    splitBrain,
    staleP2P,
    reconnectStorm,
    staleRelay,
    staleOffer,
    dupPeerLeft,
    staleRelayRtt,
  };
};

export const state = (v) => {
  const b = hasViolation(v);
  if (b.splitBrain) return "Split-brain peer-left while Desktop 2 active";
  if (b.staleP2P) return "Stale or phantom P2P state";
  if (b.reconnectStorm) return "Desktop 1 4001 reconnect storm";
  if (b.staleRelay) return "Superseded socket relayed late message";
  if (b.staleOffer) return "Stale WebRTC offer sent after teardown";
  if (b.dupPeerLeft) return "Duplicate peer-left emitted to Phone";
  if (b.staleRelayRtt) return "Stale relay peer-pong accepted in P2P";

  if (v.activeDesktop === "d1") {
    return "Paired P2P with Desktop 1";
  }

  if (v.activeDesktop === "d2") {
    if (v.phonePeerJoinedPending) {
      return "Desktop 2 active, takeover notice in flight";
    }
    if (v.phoneStatus === "paired-p2p") {
      if (v.d2OfferState === "creating" || v.d2OfferState === "sent") {
        return "Desktop 2 retrying P2P, Phone draining old link";
      }
      return "Paired P2P with Desktop 2";
    }
    if (v.d2OfferState === "sent") {
      return "Desktop 2 relay, offer sent";
    }
    return "Desktop 2 relay, offer pending";
  }

  if (v.phonePeerJoinedPending || v.phonePeerLeftPending) {
    return "Desktop 2 gone, peer-left in flight";
  }
  if (v.d2OfferState === "creating") {
    return "Waiting for desktop, offer cancelling";
  }
  if (v.d2ErrorPendingClose) {
    return "Waiting for desktop, error close pending";
  }
  return "Waiting for desktop, settled";
};

export const group = (v) => {
  const b = hasViolation(v);
  if (
    b.splitBrain ||
    b.staleP2P ||
    b.reconnectStorm ||
    b.staleRelay ||
    b.staleOffer ||
    b.dupPeerLeft ||
    b.staleRelayRtt
  ) {
    return "broken";
  }
  if (v.activeDesktop === "d1" || (v.phoneStatus === "paired-p2p" && v.d2OfferState === "open")) {
    return "paired";
  }
  if (v.activeDesktop === "d2") {
    return "takeover";
  }
  return "waiting";
};

export const step = (action, from, to) => {
  switch (action) {
    case "Desktop2TakesOver":
      return "Desktop 2 replaces Desktop 1 (4001)";
    case "PhoneReceivesPeerJoined":
      return "Phone processes peer-joined and drops old P2P";
    case "PhoneReceivesPeerLeft":
      return "Phone processes peer-left and awaits desktop";
    case "SupersededD1SendsMessage":
      return to?.staleMsgRelayed
        ? "superseded Desktop 1 message relayed"
        : "superseded Desktop 1 message dropped";
    case "RelayClosesSupersededD1":
      return to && from && to.peerLeftEvents > from.peerLeftEvents
        ? "superseded Desktop 1 close emits peer-left"
        : "superseded Desktop 1 close ignored";
    case "D1Receives4001Close":
      return to?.d1ClientState === "reconnecting"
        ? "Desktop 1 starts 4001 reconnect"
        : "Desktop 1 enters replaced state";
    case "Desktop2SendsOffer":
      return "Desktop 2 sends WebRTC offer";
    case "PhoneOpensP2PWithD2":
      return "Phone opens P2P with Desktop 2";
    case "Desktop2IceFallbackOrRetry":
      return "Desktop 2 falls back / retries P2P";
    case "PhoneAcceptsRetryOffer":
      return "Phone accepts retry offer and drops old P2P";
    case "PhoneIceFallbackToRelay":
      return "Phone ICE fails / falls back to relay";
    case "RelayPeerPingSent":
      return "relay peer-ping probe sent";
    case "RelayPeerPongHandled":
      return to?.staleRelayPongAccepted
        ? "stale relay peer-pong accepted in P2P"
        : "relay peer-pong handled safely";
    case "Desktop2Errors":
      return "Desktop 2 socket errors (peer-left once)";
    case "Desktop2ClosesCleanly":
      return "Desktop 2 closes cleanly (peer-left once)";
    case "RelayClosesD2AfterError":
      return to && from && to.peerLeftEvents > from.peerLeftEvents
        ? "post-error close emits duplicate peer-left"
        : "post-error close ignored";
    case "Desktop2DropsStaleOffer":
      return to?.staleOfferSent
        ? "stale offer sent after teardown"
        : "stale offer dropped after teardown";
    case "Done":
      return null;
    default:
      return action;
  }
};
