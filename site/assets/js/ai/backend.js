import { AIProvider, AIError, parseMatches, parseContextMatches, classifyHttpError, timedFetch } from "./provider.js";

/**
 * Future managed ScriptureAI service. No provider key ever reaches the browser:
 * the browser sends transcript context to YOUR backend, which holds the keys, applies quotas
 * and calls the AI provider. See docs/API_DESIGN.md for the contract.
 *
 * Works today if you deploy a backend that implements POST {endpoint}/v1/identify.
 */
export class BackendProvider extends AIProvider {
  constructor({ endpoint = "", token = "" } = {}) {
    super();
    this.id = "backend";
    this.label = "ScriptureAI service";
    this.requiresKey = false;
    this.endpoint = endpoint.replace(/\/+$/, "");
    this.token = token; // a user/session token issued by the backend, NOT a provider key
  }

  isConfigured() {
    return Boolean(this.endpoint);
  }

  #headers() {
    const h = { "Content-Type": "application/json" };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    return h;
  }

  async checkAvailability() {
    if (!this.isConfigured()) return { ok: false, message: "Backend URL not set" };
    try {
      const res = await timedFetch(`${this.endpoint}/v1/health`, { headers: this.#headers() }, 6000);
      return res.ok ? { ok: true, message: "ScriptureAI service reachable" } : { ok: false, message: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  }

  async suggestForContext({ context, recent, onScreen = "", avoid = [], signal }) {
    if (!this.isConfigured()) throw new AIError("config", "Backend URL not set");
    const res = await timedFetch(
      `${this.endpoint}/v1/context`,
      { method: "POST", headers: this.#headers(), body: JSON.stringify({ context, recent, onScreen, avoid }) },
      15000,
      signal,
    );
    if (!res.ok) throw classifyHttpError(res.status, await res.text().catch(() => ""), res.headers.get("retry-after"));
    return { matches: parseContextMatches(JSON.stringify(await res.json())) };
  }

  async identifyScripture({ context, candidates = [], signal }) {
    if (!this.isConfigured()) throw new AIError("config", "Backend URL not set");
    const res = await timedFetch(
      `${this.endpoint}/v1/identify`,
      { method: "POST", headers: this.#headers(), body: JSON.stringify({ context, candidates }) },
      12000,
      signal,
    );
    if (!res.ok) throw classifyHttpError(res.status, await res.text().catch(() => ""), res.headers.get("retry-after"));
    const data = await res.json();
    return { matches: parseMatches(JSON.stringify(data)) };
  }
}
