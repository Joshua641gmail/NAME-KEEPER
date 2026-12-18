// Operator console <-> projector window messaging (same browser, same origin).
const NAME = "scriptureai-projector";
const STATE_KEY = "scriptureai.projectorState";

export function openChannel(onMessage) {
  const bc = "BroadcastChannel" in window ? new BroadcastChannel(NAME) : null;
  if (bc && onMessage) bc.onmessage = (e) => onMessage(e.data);
  return {
    send(msg) {
      if (bc) bc.postMessage(msg);
      if (msg.t === "show" || msg.t === "clear" || msg.t === "config") {
        try {
          const cur = JSON.parse(localStorage.getItem(STATE_KEY) || "{}");
          if (msg.t === "show") cur.show = msg;
          if (msg.t === "clear") cur.show = null;
          if (msg.t === "config") cur.config = msg;
          localStorage.setItem(STATE_KEY, JSON.stringify(cur));
        } catch { /* storage unavailable */ }
      }
    },
  };
}

export function readSavedProjectorState() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY) || "{}"); } catch { return {}; }
}
