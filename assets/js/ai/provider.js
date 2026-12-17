// Provider-independent AI interface. The matcher only ever talks to this contract,
// so Gemini, Groq, OpenRouter, a future ScriptureAI backend, etc. are interchangeable.

export class AIError extends Error {
  /** @param {"auth"|"quota"|"network"|"bad_response"|"config"} kind */
  constructor(kind, message, { retryAfterMs = 0, status = 0 } = {}) {
    super(message);
    this.name = "AIError";
    this.kind = kind;
    this.retryAfterMs = retryAfterMs;
    this.status = status;
  }
}

/**
 * @typedef {Object} AIMatch
 * @property {string} book        canonical book name, e.g. "Psalms"
 * @property {number} chapter
 * @property {number} verse
 * @property {number} [verseEnd]
 * @property {number} confidence  0..1 as reported by the model (re-checked by the matcher)
 */

export class AIProvider {
  constructor() {
    this.id = "base";
    this.label = "Base provider";
    this.requiresKey = true;
  }

  /** @returns {boolean} true when the provider has what it needs (key, URL...) to be called. */
  isConfigured() {
    return false;
  }

  /** @returns {Promise<{ok:boolean,message:string}>} cheap connectivity/credential check. */
  async checkAvailability() {
    return { ok: false, message: "Not implemented" };
  }

  /**
   * Identify which Scripture a spoken passage refers to.
   * @param {{context:string, candidates:{ref:string,text:string}[], signal?:AbortSignal}} input
   * @returns {Promise<{matches:AIMatch[]}>}
   */
  // eslint-disable-next-line no-unused-vars
  async identifyScripture(input) {
    throw new AIError("config", "identifyScripture not implemented");
  }

  /**
   * Semantic (embedding) search. Optional: providers without embeddings return [].
   * @returns {Promise<AIMatch[]>}
   */
  // eslint-disable-next-line no-unused-vars
  async findSimilarVerses(input) {
    return [];
  }
}

export function buildPrompt({ context, candidates }) {
  const hints = candidates.length
    ? "Possible matches found by a local text search (may be wrong, may be incomplete):\n" +
      candidates.map((c) => `- ${c.ref}: ${c.text}`).join("\n") + "\n\n"
    : "";
  return `You are the Scripture-identification engine of a live church projection system.
A preacher is speaking. Identify the single Bible verse (or short verse range) the speaker is quoting,
quoting or citing in the LATEST words. If none, pick a verse that directly supports the point the sermon is
making right now and mark it "related": true. Use the earlier sermon to understand that point.

Transcript (speech-to-text, may contain errors):
"""${context}"""

${hints}Rules:
- Announcements, greetings and small talk are NOT matches: return an empty list.
- For related verses, use 0.85+ only when the fit with the current point is unmistakable.
- Never invent a reference. If unsure, lower the confidence or return an empty list.
- Use standard book names (e.g. "Psalms", "1 Corinthians", "Song of Solomon"). Do NOT output verse text.
- confidence is 0 to 1: 0.9+ means you are certain; below 0.5 means a guess.
- Return at most 3 matches, best first.

Reply with JSON only, exactly this shape:
{"matches":[{"book":"Psalms","chapter":23,"verse":1,"verseEnd":null,"confidence":0.95,"related":false}]}`;
}

/** Tolerant parser for model output (handles code fences and stray text). */
export function parseMatches(raw) {
  if (typeof raw !== "string") throw new AIError("bad_response", "Empty model response");
  let s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) throw new AIError("bad_response", "Model did not return JSON");
  let obj;
  try {
    obj = JSON.parse(s.slice(start, end + 1));
  } catch {
    throw new AIError("bad_response", "Model returned malformed JSON");
  }
  const list = Array.isArray(obj.matches) ? obj.matches : [];
  return list
    .filter((m) => m && typeof m.book === "string" && Number.isInteger(m.chapter) && Number.isInteger(m.verse))
    .map((m) => ({
      book: m.book,
      chapter: m.chapter,
      verse: m.verse,
      related: m.related === true,
      verseEnd: Number.isInteger(m.verseEnd) ? m.verseEnd : null,
      confidence: Math.max(0, Math.min(1, Number(m.confidence) || 0)),
    }))
    .slice(0, 3);
}

export function classifyHttpError(status, bodyText, retryAfterHeader) {
  const retry = Number(retryAfterHeader);
  const retryAfterMs = Number.isFinite(retry) && retry > 0 ? retry * 1000 : 0;
  let msg = "";
  try {
    const j = JSON.parse(bodyText);
    msg = (j.error && (j.error.message || j.error)) || "";
    if (typeof msg !== "string") msg = JSON.stringify(msg);
  } catch {
    msg = (bodyText || "").slice(0, 160);
  }
  if (status === 401 || status === 403) return new AIError("auth", msg || "Key rejected", { status });
  if (status === 429) return new AIError("quota", msg || "Rate limit or quota reached", { status, retryAfterMs: retryAfterMs || 60000 });
  if (status === 400 && /api key/i.test(msg)) return new AIError("auth", msg, { status });
  return new AIError("bad_response", `HTTP ${status}${msg ? `: ${msg}` : ""}`, { status });
}

export async function timedFetch(url, init, timeoutMs, outerSignal) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  if (outerSignal) outerSignal.addEventListener("abort", () => ctrl.abort(), { once: true });
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (e) {
    throw new AIError("network", e.name === "AbortError" ? "Request timed out" : "Network error: " + e.message);
  } finally {
    clearTimeout(timer);
  }
}
