// Deepgram live transcription over WebSocket, with keep-alive and automatic reconnect.
// The browser sends audio straight to Deepgram using a SHORT-LIVED token issued by our server.
// The real Deepgram key never reaches the browser. A fresh token is requested on every (re)connect.

const DG_URL = "wss://api.deepgram.com/v1/listen";
const KEYTERMS = ["transgressions", "iniquities", "righteousness", "sanctification", "Romans", "Ephesians", "Corinthians", "Psalms",
  "Thessalonians", "Galatians", "Philippians", "Colossians", "Deuteronomy", "Leviticus"];

export class DeepgramStream {
  /**
   * @param {{getToken:()=>Promise<string>, language:string, onTranscript:(t:{text:string,isFinal:boolean})=>void,
   *          onStatus:(s:{state:"connecting"|"live"|"reconnecting"|"stopped"|"error", message:string})=>void,
   *          onLevel?:(level:number)=>void}} o
   */
  constructor(o) {
    this.o = o;
    this.ws = null;
    this.recorder = null;
    this.stream = null;
    this.ctx = null;
    this.keepAlive = null;
    this.wanted = false;
    this.attempt = 0;
    this.levelTimer = null;
  }

  static supported() {
    return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder && window.WebSocket);
  }

  async start() {
    this.wanted = true;
    this.attempt = 0;
    this.o.onStatus({ state: "connecting", message: "Requesting microphone…" });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (e) {
      this.wanted = false;
      const msg = e.name === "NotAllowedError" ? "Microphone blocked. Allow it in the browser's address bar."
        : e.name === "NotFoundError" ? "No microphone found." : "Microphone error: " + e.message;
      this.o.onStatus({ state: "error", message: msg });
      throw e;
    }
    this.#startLevelMeter();
    this.#connect();
  }

  #url() {
    const p = new URLSearchParams({
      model: "nova-3", language: this.o.language, smart_format: "false", interim_results: "true", endpointing: "300",
    });
    let url = `${DG_URL}?${p}`;
    if (this.o.language === "en") url += KEYTERMS.map((k) => `&keyterm=${encodeURIComponent(k)}`).join("");
    return url;
  }

  async #connect() {
    this.o.onStatus({ state: this.attempt ? "reconnecting" : "connecting", message: this.attempt ? "Reconnecting to speech service…" : "Connecting to speech service…" });
    let token;
    try {
      token = await this.o.getToken();
    } catch (e) {
      // Plan or server problems are final; network blips retry.
      if (e && (e.status === 402 || e.status === 429 || e.status === 503 || e.status === 401)) {
        this.wanted = false;
        this.#release();
        this.o.onStatus({ state: "error", message: e.message });
        return;
      }
      this.attempt++;
      if (this.attempt >= 3) { this.wanted = false; this.#release(); this.o.onStatus({ state: "error", message: "Could not reach the ScriptureAI server." }); return; }
      setTimeout(() => { if (this.wanted) this.#connect(); }, Math.min(8000, 800 * 2 ** this.attempt));
      return;
    }
    if (!this.wanted) return;
    const ws = new WebSocket(this.#url(), ["bearer", token]);
    this.ws = ws;
    let opened = false;

    ws.onopen = () => {
      opened = true;
      this.attempt = 0;
      this.o.onStatus({ state: "live", message: "Listening" });
      const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((m) => MediaRecorder.isTypeSupported(m));
      this.recorder = new MediaRecorder(this.stream, mime ? { mimeType: mime } : undefined);
      this.recorder.ondataavailable = (e) => {
        if (e.data.size > 0 && ws.readyState === WebSocket.OPEN) ws.send(e.data);
      };
      this.recorder.start(120);
      clearInterval(this.keepAlive);
      this.keepAlive = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "KeepAlive" }));
      }, 8000);
    };

    ws.onmessage = (m) => {
      let d;
      try { d = JSON.parse(m.data); } catch { return; }
      const text = d?.channel?.alternatives?.[0]?.transcript;
      if (text && text.trim()) this.o.onTranscript({ text: text.trim(), isFinal: d.is_final === true });
    };

    ws.onerror = () => { /* onclose follows and handles recovery */ };

    ws.onclose = (ev) => {
      clearInterval(this.keepAlive);
      if (this.recorder && this.recorder.state !== "inactive") { try { this.recorder.stop(); } catch { /* ignore */ } }
      if (!this.wanted) return;
      if (!opened && (ev.code === 1006 || ev.code === 4001 || ev.code === 1008)) {
        this.attempt++;
        if (this.attempt >= 3) {
          this.wanted = false;
          this.#release();
          this.o.onStatus({ state: "error", message: "Could not connect. Check your internet connection." });
          return;
        }
      } else {
        this.attempt++;
      }
      const delay = Math.min(8000, 800 * 2 ** Math.min(this.attempt, 4));
      this.o.onStatus({ state: "reconnecting", message: `Connection lost. Retrying in ${Math.round(delay / 1000)}s…` });
      setTimeout(() => { if (this.wanted) this.#connect(); }, delay);
    };
  }

  #startLevelMeter() {
    if (!this.o.onLevel) return;
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(this.stream);
      const an = this.ctx.createAnalyser();
      an.fftSize = 512;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      this.levelTimer = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let peak = 0;
        for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
        this.o.onLevel(Math.min(1, peak / 64));
      }, 80);
    } catch { /* meter is optional */ }
  }

  #release() {
    clearInterval(this.levelTimer);
    clearInterval(this.keepAlive);
    if (this.recorder && this.recorder.state !== "inactive") { try { this.recorder.stop(); } catch { /* ignore */ } }
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.ctx) this.ctx.close().catch(() => {});
    this.stream = null; this.ctx = null; this.recorder = null;
    if (this.o.onLevel) this.o.onLevel(0);
  }

  stop() {
    this.wanted = false;
    if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } }
    this.#release();
    this.o.onStatus({ state: "stopped", message: "Microphone off" });
  }
}
