// Follows a reading word by word and signals the next verse shortly before the current one ends.
import { normalizeWords, STOP } from "./bible/search.js";

export class Follower {
  constructor(bible, { advanceAt = 0.75 } = {}) { this.bible = bible; this.advanceAt = advanceAt; this.skip = 0; this.stop(); }
  start(ref) {
    this.ref = ref;
    this.words = normalizeWords(this.bible.text(ref) || "");
    this.pos = 0; this.hits = 0;
  }
  stop() { this.ref = null; this.words = []; this.pos = 0; this.hits = 0; }

  /** Interim chunks repeat the whole utterance, so progress is only committed on final ones. */
  hear(text, isFinal) {
    const all = normalizeWords(text);
    const heard = all.slice(this.skip);
    if (isFinal) this.skip = 0;
    const out = { reading: false, next: null, progress: 0 };
    if (!this.ref) return out;
    let pos = this.pos, hits = this.hits, got = 0;
    for (const w of heard) {
      const reach = STOP.has(w) ? 1 : 6; // common words may not jump ahead
      const i = this.words.slice(pos, pos + reach).indexOf(w);
      if (i >= 0) { pos += i + 1; hits++; got++; }
    }
    out.reading = got >= 2 && got >= heard.length * 0.5;
    out.progress = pos / (this.words.length || 1);
    if (isFinal) { this.pos = pos; this.hits = hits; }
    if (out.progress >= this.advanceAt && hits >= Math.min(4, this.words.length * 0.6)) {
      const n = this.bible.step({ ...this.ref, v: this.ref.vEnd || this.ref.v }, 1);
      // stay inside the chapter: a finished chapter should not roll into the next one
      if (n && n.c === this.ref.c && n.b === this.ref.b) {
        out.next = n;
        this.skip = isFinal ? 0 : all.length;
      }
    }
    return out;
  }
}
