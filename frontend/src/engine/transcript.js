// Rolling transcript context (same behaviour as the prototype: 35-word window, reset after 12 s of silence).
export class RollingTranscript {
  constructor({ maxWords = 35, silenceMs = 12000 } = {}) {
    this.maxWords = maxWords;
    this.silenceMs = silenceMs;
    this.finals = [];
    this.interim = "";
    this.lastSpeech = 0;
  }

  /** @returns {string} the current context (finalized text plus any interim words) */
  push(chunk, isFinal, now = Date.now()) {
    const text = String(chunk || "").trim();
    if (!text) return this.context();
    if (this.lastSpeech && now - this.lastSpeech > this.silenceMs) this.reset();
    this.lastSpeech = now;
    if (isFinal) {
      this.finals.push(text);
      this.interim = "";
      let words = this.finals.join(" ").split(/\s+/);
      if (words.length > this.maxWords) {
        words = words.slice(-this.maxWords);
        this.finals = [words.join(" ")];
      }
    } else {
      this.interim = text;
    }
    return this.context();
  }

  context() {
    return this.finals.concat(this.interim ? [this.interim] : []).join(" ").trim();
  }

  /** After a verse is identified keep only the last few words so the same verse is not matched again. */
  trimAfterMatch(keepWords = 4) {
    const tail = this.context().split(/\s+/).slice(-keepWords).join(" ");
    this.finals = tail ? [tail] : [];
    this.interim = "";
  }

  reset() {
    this.finals = [];
    this.interim = "";
  }
}
