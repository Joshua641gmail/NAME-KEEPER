// Hybrid Scripture matcher.
//   1. explicit reference parsing   (free, instant)
//   2. local verse text search      (free, instant)
//   3. AI interpretation            (only when 1 and 2 are not confident; rate limited)
//   4. verification                 (every reference is checked against the Bible; only database text is shown)

import { bookIndex, BOOK_NAMES } from "./bible/bible.js";
import { findReferences, findVerseOnly } from "./bible/refparser.js";
import { AIError } from "./ai/provider.js";

export const DEFAULT_CONFIG = {
  autoThreshold: 0.8,     // >= this: "confident" (projected immediately in AUTO mode)
  suggestThreshold: 0.3,  // >= this: shown as a suggestion for manual approval
  aiMinIntervalMs: 2500,  // minimum gap between AI calls
  aiMaxPerMinute: 10,     // hard cap on AI calls per rolling minute
  aiMinWords: 4,
  aiGateScore: 9,         // local score that justifies asking the AI about a possible paraphrase
};

const CUE_WORDS = new Set(("god lord jesus christ spirit scripture scriptures bible word verse faith grace sin sins heaven " +
  "holy pray prayer saved salvation kingdom cross blood love forgive forgiveness mercy covenant gospel righteous " +
  "righteousness blessed shepherd father son lamb sword armor strength hope truth light").split(" "));

export function confidenceFromLocal(top, second) {
  if (!top) return 0;
  const base = Math.max(0, Math.min(1, (top.score - 7) / 14));
  const margin = second ? (top.score - second.score) / top.score : 1;
  const factor = Math.max(0.3, Math.min(1, margin / 0.35));
  return base * factor;
}

export class Matcher {
  /**
   * @param {{bible:import("./bible/bible.js").Bible, search:import("./bible/search.js").VerseSearch,
   *          getProvider:()=>import("./ai/provider.js").AIProvider|null, config?:object, now?:()=>number}} deps
   */
  constructor({ bible, search, getProvider, config = {}, now = () => Date.now() }) {
    this.bible = bible;
    this.search = search;
    this.getProvider = getProvider;
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.now = now;
    this.aiCalls = [];
    this.pausedUntil = 0;
    this.pauseReason = "";
    this.stats = { aiRequests: 0, aiErrors: 0, localMatches: 0, referenceMatches: 0 };
  }

  aiStatus() {
    const p = this.getProvider();
    if (!p || !p.isConfigured()) return { state: "off", message: "Local matching only (no AI configured)" };
    if (this.now() < this.pausedUntil) return { state: "paused", message: this.pauseReason };
    return { state: "ready", message: `${p.label} ready` };
  }

  resetPause() {
    this.pausedUntil = 0;
    this.pauseReason = "";
  }

  #aiAllowed() {
    const p = this.getProvider();
    if (!p || !p.isConfigured()) return false;
    const t = this.now();
    if (t < this.pausedUntil) return false;
    this.aiCalls = this.aiCalls.filter((x) => t - x < 60000);
    if (this.aiCalls.length >= this.config.aiMaxPerMinute) return false;
    const last = this.aiCalls[this.aiCalls.length - 1];
    if (last && t - last < this.config.aiMinIntervalMs) return false;
    return true;
  }

  /**
   * @param {string} context  rolling transcript
   * @param {{allowAI?:boolean, currentRef?:object|null, signal?:AbortSignal}} opts
   * @returns {Promise<{kind:"confident"|"suggest"|"none", ref?:object, confidence:number, source?:string,
   *   alternatives:{ref:object,confidence:number,source:string}[], note?:string}>}
   */
  async analyze(context, { allowAI = false, currentRef = null, signal } = {}) {
    const none = (note) => ({ kind: "none", confidence: 0, alternatives: [], note });
    const words = context.trim().split(/\s+/).filter(Boolean);
    if (words.length < 2) return none("too_short");

    // 1. explicit references ("Romans eight twenty eight")
    const refs = findReferences(context);
    const last = refs[refs.length - 1];
    if (last) {
      if (last.v !== null) {
        const ref = { b: last.b, c: last.c, v: last.v, vEnd: last.vEnd || undefined };
        if (this.bible.exists(ref)) {
          this.stats.referenceMatches++;
          return { kind: "confident", ref, confidence: 0.98, source: "reference", alternatives: [] };
        }
        return none("invalid_reference");
      }
      // chapter only ("Psalm 23"): never auto-projected, offered as a suggestion for verse 1
      const ref = { b: last.b, c: last.c, v: 1 };
      if (this.bible.exists(ref)) {
        return { kind: "suggest", ref, confidence: 0.55, source: "reference", note: "chapter_only", alternatives: [] };
      }
    }

    // verse-only follow-up ("... verse sixteen") relies on the passage already on screen
    const vo = findVerseOnly(context);
    if (vo && currentRef) {
      const ref = { b: currentRef.b, c: currentRef.c, v: vo.v, vEnd: vo.vEnd || undefined };
      if (this.bible.exists(ref)) {
        return { kind: "suggest", ref, confidence: 0.7, source: "reference", note: "verse_only", alternatives: [] };
      }
    }

    // 2. local text search
    // Search the whole window and several short tails of it, then keep the window that gives the most
    // confident answer, so a fresh quote is not drowned out by older speech still in the buffer.
    const windows = [context, words.slice(-10).join(" "), words.slice(-5).join(" "), words.slice(-4).join(" ")];
    let local = [];
    let bestConf = -1;
    for (const w of windows) {
      const res = this.search.search(w, { k: 5 });
      const c = res.length ? confidenceFromLocal(res[0], res[1]) : 0;
      if (c > bestConf) { bestConf = c; local = res; }
    }
    const alternatives = local.slice(0, 3).map((r, i) => ({
      ref: { b: r.b, c: r.c, v: r.v },
      confidence: confidenceFromLocal(r, local[i + 1]),
      source: "local",
    }));
    const localConf = local.length ? confidenceFromLocal(local[0], local[1]) : 0;
    if (localConf >= this.config.autoThreshold) {
      this.stats.localMatches++;
      return { kind: "confident", ref: alternatives[0].ref, confidence: localConf, source: "local", alternatives: alternatives.slice(1) };
    }

    // 3. AI interpretation (gated)
    let best = local.length && localConf >= this.config.suggestThreshold
      ? { kind: "suggest", ref: alternatives[0].ref, confidence: localConf, source: "local", alternatives: alternatives.slice(1) }
      : none("no_match");

    const cueCount = words.filter((w) => CUE_WORDS.has(w.toLowerCase().replace(/[^a-z]/g, ""))).length;
    const worthAsking = (local[0] && local[0].score >= this.config.aiGateScore) || cueCount >= 2;
    if (allowAI && words.length >= this.config.aiMinWords && worthAsking && this.#aiAllowed()) {
      const ai = await this.#askAI(context, local, signal);
      if (ai) best = this.#merge(best, ai, alternatives);
    }
    return best;
  }

  async #askAI(context, local, signal) {
    const provider = this.getProvider();
    const candidates = local.slice(0, 5).map((r) => ({
      ref: `${BOOK_NAMES[r.b]} ${r.c}:${r.v}`,
      text: this.bible.verse(r.b, r.c, r.v).slice(0, 220),
    }));
    this.aiCalls.push(this.now());
    this.stats.aiRequests++;
    try {
      const { matches } = await provider.identifyScripture({ context, candidates, signal });
      const verified = [];
      for (const m of matches) {
        const b = bookIndex(m.book);
        if (b < 0) continue;
        const ref = { b, c: m.chapter, v: m.verse, vEnd: m.verseEnd || undefined };
        if (!this.bible.exists(ref)) continue; // never trust an unverified reference
        const agrees = local.slice(0, 3).some((r) => r.b === b && r.c === m.chapter && r.v === m.verse);
        const conf = Math.min(1, m.confidence + (agrees ? 0.1 : 0));
        verified.push({ ref, confidence: conf });
      }
      return verified;
    } catch (e) {
      this.#onAIError(e);
      return null;
    }
  }

  #onAIError(e) {
    this.stats.aiErrors++;
    if (!(e instanceof AIError)) return;
    if (e.kind === "quota") {
      this.pausedUntil = this.now() + Math.max(e.retryAfterMs, 30000);
      this.pauseReason = "AI paused: rate limit or quota reached";
    } else if (e.kind === "auth") {
      this.pausedUntil = this.now() + 10 * 60000;
      this.pauseReason = "AI paused: key rejected. Check Settings";
    } else if (e.kind === "network") {
      this.pausedUntil = this.now() + 10000;
      this.pauseReason = "AI paused: network problem, retrying shortly";
    } else {
      this.pausedUntil = this.now() + 5000;
      this.pauseReason = `AI error: ${e.message}`;
    }
    this.lastError = e;
  }

  /**
   * Sermon-context suggestions: verses that fit the point being made (timing "now") or that the sermon is heading
   * towards ("upcoming"). Every reference is verified. Nothing here is ever projected without the caller's policy.
   * @returns {Promise<{ref:object, confidence:number, timing:"now"|"upcoming", reason:string}[]>}
   */
  async suggestFromContext({ context, recent, currentRef = null, avoidRefs = [], signal } = {}) {
    const provider = this.getProvider();
    if (!provider || typeof provider.suggestForContext !== "function" || !this.#aiAllowed()) return [];
    this.aiCalls.push(this.now());
    this.stats.aiRequests++;
    try {
      const { matches } = await provider.suggestForContext({
        context,
        recent,
        onScreen: currentRef ? `${BOOK_NAMES[currentRef.b]} ${currentRef.c}:${currentRef.v}` : "",
        avoid: avoidRefs.map((r) => `${BOOK_NAMES[r.b]} ${r.c}:${r.v}`),
        signal,
      });
      const out = [];
      for (const m of matches) {
        const b = bookIndex(m.book);
        if (b < 0) continue;
        const ref = { b, c: m.chapter, v: m.verse, vEnd: m.verseEnd || undefined };
        if (!this.bible.exists(ref)) continue;
        out.push({ ref, confidence: m.confidence, timing: m.timing, reason: m.reason });
      }
      this.stats.contextSuggestions = (this.stats.contextSuggestions || 0) + out.length;
      return out;
    } catch (e) {
      this.#onAIError(e);
      return [];
    }
  }

  #merge(best, aiMatches, localAlts) {
    if (!aiMatches.length) return best;
    const top = aiMatches[0];
    const alts = [
      ...aiMatches.slice(1).map((m) => ({ ref: m.ref, confidence: m.confidence, source: "ai" })),
      ...localAlts,
    ].slice(0, 3);
    if (top.confidence < this.config.suggestThreshold) return best;
    const kind = top.confidence >= this.config.autoThreshold ? "confident" : "suggest";
    return { kind, ref: top.ref, confidence: top.confidence, source: "ai", alternatives: alts };
  }
}
