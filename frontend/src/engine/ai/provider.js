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
   * Sermon-context suggestions: which verses fit what the preacher is saying right now, and which one they are
   * probably heading towards. Default implementation uses complete(); providers without it override this.
   * @param {{context:string, recent:string, onScreen:string, avoid:string[], signal?:AbortSignal}} input
   * @returns {Promise<{matches:(AIMatch & {timing:"now"|"upcoming", reason:string})[]}>}
   */
  async suggestForContext(input) {
    if (typeof this.complete !== "function") throw new AIError("config", "suggestForContext not implemented");
    const raw = await this.complete(buildContextPrompt(input), input.signal);
    return { matches: parseContextMatches(raw) };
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
paraphrasing, or explicitly referring to in the LATEST words of this transcript. Earlier words are context only.

Transcript (speech-to-text, may contain errors):
"""${context}"""

${hints}Rules:
- Only answer when the speaker clearly quotes, paraphrases or cites a specific verse. General sermon talk,
  announcements, greetings, prayers and stories are NOT matches: return an empty list.
- Never invent a reference. If unsure, lower the confidence or return an empty list.
- Use standard book names (e.g. "Psalms", "1 Corinthians", "Song of Solomon"). Do NOT output verse text.
- confidence is 0 to 1: 0.9+ means you are certain; below 0.5 means a guess.
- Return at most 3 matches, best first.

Reply with JSON only, exactly this shape:
{"matches":[{"book":"Psalms","chapter":23,"verse":1,"verseEnd":null,"confidence":0.95}]}`;
}

export function buildContextPrompt({ context, recent, onScreen = "", avoid = [] }) {
  return `You assist the operator of a church projection screen. Read this sermon transcript (speech-to-text, may contain errors).

Full recent transcript:
"""${context}"""

The preacher's latest words:
"""${recent}"""

${onScreen ? `Currently on screen: ${onScreen}\n` : ""}${avoid.length ? `Do NOT suggest these again: ${avoid.join(", ")}\n` : ""}
Decide which Bible verses (if any) genuinely fit the point the preacher is making. Do not match on a single shared word; the verse must support the idea being argued, in line with the sermon's theme and flow.
- timing "now": the preacher's latest words are making the point this verse supports, so it is relevant on screen right now.
- timing "upcoming": the sermon is clearly building towards this verse and the preacher will probably turn to it soon.
- Prefer verses the preacher is quoting, paraphrasing or about to read. Never invent references.
- If nothing fits well, return an empty list. Announcements, greetings, prayers, jokes and stories are not matches unless they plainly illustrate a verse.
- At most 3 matches, best first. confidence is 0 to 1. Do NOT output verse text.
- reason: at most 12 words explaining why it fits.

Reply with JSON only:
{"matches":[{"book":"1 Peter","chapter":5,"verse":7,"verseEnd":null,"confidence":0.9,"timing":"now","reason":"Preacher is talking about giving anxiety to God"}]}`;
}

function extractJson(raw) {
  if (typeof raw !== "string") throw new AIError("bad_response", "Empty model response");
  const s = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start === -1 || end === -1) throw new AIError("bad_response", "Model did not return JSON");
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    throw new AIError("bad_response", "Model returned malformed JSON");
  }
}

export function parseContextMatches(raw) {
  const obj = extractJson(raw);
  const list = Array.isArray(obj.matches) ? obj.matches : [];
  return list
    .filter((m) => m && typeof m.book === "string" && Number.isInteger(m.chapter) && Number.isInteger(m.verse))
    .map((m) => ({
      book: m.book,
      chapter: m.chapter,
      verse: m.verse,
      verseEnd: Number.isInteger(m.verseEnd) ? m.verseEnd : null,
      confidence: Math.max(0, Math.min(1, Number(m.confidence) || 0)),
      timing: m.timing === "upcoming" ? "upcoming" : "now",
      reason: typeof m.reason === "string" ? m.reason.slice(0, 140) : "",
    }))
    .slice(0, 3);
}

/** Tolerant parser for model output (handles code fences and stray text). */
export function parseMatches(raw) {
  const obj = extractJson(raw);
  const list = Array.isArray(obj.matches) ? obj.matches : [];
  return list
    .filter((m) => m && typeof m.book === "string" && Number.isInteger(m.chapter) && Number.isInteger(m.verse))
    .map((m) => ({
      book: m.book,
      chapter: m.chapter,
      verse: m.verse,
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
  if (status === 402) return new AIError("quota", msg || "Your plan does not include AI matching", { status, retryAfterMs: retryAfterMs || 10 * 60000 });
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
