// Thin client for the Django API. The token is a revocable user token, never a provider key.
export const API = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/+$/, "");
const TOKEN_KEY = "scriptureai.token";

export const tokenStore = {
  get: () => { try { return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || ""; } catch { return ""; } },
  set: (t, remember) => { try { sessionStorage.setItem(TOKEN_KEY, t); if (remember) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage blocked */ } },
  clear: () => { try { sessionStorage.removeItem(TOKEN_KEY); localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ } },
};

async function call(path, { method = "GET", body, token } = {}) {
  let res;
  try {
    res = await fetch(`${API}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Cannot reach the ScriptureAI server. Check your connection.");
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Request failed (${res.status})`); e.status = res.status; e.code = data.code; throw e; }
  return data;
}

export const api = {
  login: (email, password) => call("/auth/login", { method: "POST", body: { email, password } }),
  register: (email, password) => call("/auth/register", { method: "POST", body: { email, password } }),
  logout: (token) => call("/auth/logout", { method: "POST", token }),
  me: (token) => call("/me", { token }),
  speechToken: (token) => call("/v1/speech-token", { method: "POST", body: {}, token }),
};
