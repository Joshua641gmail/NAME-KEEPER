import { AIProvider, AIError, buildPrompt, parseMatches, classifyHttpError, timedFetch } from "./provider.js";

// The prototype used this model name; it is configurable because model names change over time.
export const GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";

export class GeminiProvider extends AIProvider {
  constructor({ apiKey = "", model = GEMINI_DEFAULT_MODEL } = {}) {
    super();
    this.id = "gemini";
    this.label = "Google Gemini";
    this.apiKey = apiKey;
    this.model = model || GEMINI_DEFAULT_MODEL;
  }

  isConfigured() {
    return Boolean(this.apiKey);
  }

  get base() {
    return "https://generativelanguage.googleapis.com/v1beta";
  }

  async #generate(prompt, signal) {
    if (!this.isConfigured()) throw new AIError("config", "Gemini API key missing");
    const res = await timedFetch(
      `${this.base}/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": this.apiKey },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: "application/json" },
        }),
      },
      12000,
      signal,
    );
    if (!res.ok) throw classifyHttpError(res.status, await res.text().catch(() => ""), res.headers.get("retry-after"));
    const data = await res.json();
    const part = data?.candidates?.[0]?.content?.parts?.[0];
    return part ? part.text : "";
  }

  async checkAvailability() {
    try {
      await this.#generate('Reply with {"matches":[]}', undefined);
      return { ok: true, message: `Gemini (${this.model}) reachable` };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  async identifyScripture({ context, candidates = [], signal }) {
    const raw = await this.#generate(buildPrompt({ context, candidates }), signal);
    return { matches: parseMatches(raw) };
  }
}
