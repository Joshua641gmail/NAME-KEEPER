// Read-along predictor.
// While a verse is on screen, listen for the preacher reading it aloud. When they are nearly done (or have already
// started the next verse) the next verse is identified so the screen can move on BEFORE they begin reciting it.
// Pure logic, no network, no AI.

import { normalizeWords } from "./bible/search.js";

export const FOLLOW_DEFAULTS = {
  advanceAt: 0.8,       // fraction of the verse heard before the next one is prepared / shown
  readingFrom: 0.2,     // above this the preacher is considered to be reading the verse aloud
  startWords: 3,        // words of the next verse that count as "they have started it"
  crossChapter: false,  // stop at the end of a chapter instead of flowing into the next one
};

/** Largest p such that curWords[p-n..p) appears contiguously inside the last words of tail. */
function furthestRead(curWords, tail, n) {
  const look = tail.slice(-(n + 6));
  for (let p = curWords.length; p >= n; p--) {
    const seq = curWords.slice(p - n, p);
    for (let i = 0; i + n <= look.length; i++) {
      let ok = true;
      for (let k = 0; k < n; k++) if (look[i + k] !== seq[k]) { ok = false; break; }
      if (ok) return p;
    }
  }
  return 0;
}

export class ReadAlong {
  constructor(bible, config = {}) {
    this.bible = bible;
    this.config = { ...FOLLOW_DEFAULTS, ...config };
    this.setCurrent(null);
  }

  /** Call whenever a verse goes on screen (or the screen is cleared with null). Starts a fresh listening buffer
   *  unless keepHeard is set (used when advancing mid-sentence so words already spoken still count). */
  setCurrent(ref, { keepHeard = false } = {}) {
    this.ref = ref;
    if (!keepHeard || !this.finals) { this.finals = []; this.interim = ""; }
    this.curWords = ref ? normalizeWords(this.bible.text(ref) || "") : [];
    const last = ref ? { b: ref.b, c: ref.c, v: ref.vEnd || ref.v } : null;
    let next = last ? this.bible.step(last, 1) : null;
    if (next && !this.config.crossChapter && (next.b !== last.b || next.c !== last.c)) next = null;
    this.nextRef = next;
    this.nextWords = next ? normalizeWords(this.bible.text(next) || "") : [];
  }

  /** Feed raw speech-to-text output. Only words heard since setCurrent() count. */
  push(text, isFinal) {
    const t = String(text || "").trim();
    if (!t) return;
    if (isFinal) { this.finals.push(t); this.interim = ""; }
    else this.interim = t;
    if (this.finals.length > 6) this.finals = this.finals.slice(-6);
  }

  heard() {
    return normalizeWords(this.finals.concat(this.interim ? [this.interim] : []).join(" "));
  }

  /**
   * @returns {{progress:number, reading:boolean, nextStarted:boolean, shouldAdvance:boolean, nextRef:object|null}}
   */
  analyze() {
    const none = { progress: 0, reading: false, nextStarted: false, shouldAdvance: false, nextRef: this.nextRef };
    if (!this.ref || !this.curWords.length) return none;
    const tail = this.heard();
    if (!tail.length) return none;

    const n = Math.min(3, this.curWords.length);
    const p = furthestRead(this.curWords, tail, n);
    const progress = p / this.curWords.length;

    let nextStarted = false;
    if (this.nextWords.length) {
      const m = Math.min(this.config.startWords, this.nextWords.length);
      const start = this.nextWords.slice(0, m);
      const look = tail.slice(-20);
      for (let i = 0; i + m <= look.length && !nextStarted; i++) {
        nextStarted = start.every((w, k) => look[i + k] === w);
      }
    }
    const reading = progress >= this.config.readingFrom && progress < this.config.advanceAt;
    const shouldAdvance = Boolean(this.nextRef) && (progress >= this.config.advanceAt || nextStarted);
    return { progress, reading, nextStarted, shouldAdvance, nextRef: this.nextRef };
  }
}
