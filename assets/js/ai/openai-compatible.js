import { AIProvider, AIError, buildPrompt, parseMatches, classifyHttpError, timedFetch } from "./provider.js";

/**
 * Works with any "chat completions" style API: Groq, OpenRouter, DeepSeek, OpenAI, local servers.
 * Presets are starting points only. Model names, quotas and prices change: check each provider's current docs.
 */
export const OPENAI_COMPATIBLE_PRESETS = {
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "llama-3.3-70b-versatile" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "meta-llama/llama-3.3-70b-instruct" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" },
  custom: { label: "Custom (OpenAI-compatible)", baseUrl: "", model: "" },
};

export class OpenAICompatibleProvider extends AIProvider {
  constructor({ presetId = "custom", apiKey = "", baseUrl = "", model = "" } = {}) {
    super();
    const preset = OPENAI_COMPATIBLE_PRESETS[presetId] || OPENAI_COMPATIBLE_PRESETS.custom;
    this.id = presetId;
    this.label = preset.label;
    this.apiKey = apiKey;
    this.baseUrl = (baseUrl || preset.baseUrl).replace(/\/+$/, "");
    this.model = model || preset.model;
  }

  isConfigured() {
    return Boolean(this.apiKey && this.baseUrl && this.model);
  }

  async #complete(prompt, signal) {
    if (!this.isConfigured()) throw new AIError("config", `${this.label}: key, URL or model missing`);
    const res = await timedFetch(
      `${this.baseUrl}/chat/completions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" },
        }),
      },
      12000,
      signal,
    );
    if (!res.ok) throw classifyHttpError(res.status, await res.text().catch(() => ""), res.headers.get("retry-after"));
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || "";
  }

  async checkAvailability() {
    try {
      await this.#complete('Reply with {"matches":[]}', undefined);
      return { ok: true, message: `${this.label} (${this.model}) reachable` };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  async identifyScripture({ context, candidates = [], signal }) {
    const raw = await this.#complete(buildPrompt({ context, candidates }), signal);
    return { matches: parseMatches(raw) };
  }
}
