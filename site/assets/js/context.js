// Longer sermon memory used for context-aware suggestions (separate from the short matching window).
export class SermonContext {
  constructor({ maxWords = 180, minNewWords = 22, minIntervalMs = 20000 } = {}) {
    this.maxWords = maxWords;
    this.minNewWords = minNewWords;
    this.minIntervalMs = minIntervalMs;
    this.words = [];
    this.newWords = 0;
    this.lastAsk = 0;
    this.interim = "";
  }

  /** Only finalized speech extends the memory; interim words are kept for "recent". */
  push(text, isFinal) {
    const t = String(text || "").trim();
    if (!t) return;
    if (!isFinal) { this.interim = t; return; }
    this.interim = "";
    const w = t.split(/\s+/);
    this.words.push(...w);
    this.newWords += w.length;
    if (this.words.length > this.maxWords) this.words = this.words.slice(-this.maxWords);
  }

  context() { return this.words.join(" "); }
  recent(n = 30) { return this.words.concat(this.interim ? this.interim.split(/\s+/) : []).slice(-n).join(" "); }

  /** True when enough new speech has arrived since the last request to be worth asking again. */
  due(now = Date.now()) {
    return this.newWords >= this.minNewWords && now - this.lastAsk >= this.minIntervalMs;
  }

  markAsked(now = Date.now()) {
    this.lastAsk = now;
    this.newWords = 0;
  }

  reset() {
    this.words = [];
    this.interim = "";
    this.newWords = 0;
  }
}
