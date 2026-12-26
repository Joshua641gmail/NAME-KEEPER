// Settings storage. Secrets (API keys) live in sessionStorage by default and only move to
// localStorage if the user explicitly ticks "Remember on this device". Neither is safe against
// someone with access to the browser profile. See docs/SECURITY.md.

const PREFIX = "scriptureai.";
const SECRET_KEYS = ["deepgramKey", "aiKey", "backendToken"];

function safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

export const store = {
  get(key, fallback = null) {
    const full = PREFIX + key;
    const raw = safe(() => (SECRET_KEYS.includes(key) ? sessionStorage.getItem(full) ?? localStorage.getItem(full) : localStorage.getItem(full)), null);
    if (raw == null) return fallback;
    try { return JSON.parse(raw); } catch { return fallback; }
  },

  set(key, value, { persistSecrets = false } = {}) {
    const full = PREFIX + key;
    const raw = JSON.stringify(value);
    if (SECRET_KEYS.includes(key)) {
      safe(() => sessionStorage.setItem(full, raw));
      if (persistSecrets) safe(() => localStorage.setItem(full, raw));
      else safe(() => localStorage.removeItem(full));
    } else {
      safe(() => localStorage.setItem(full, raw));
    }
  },

  forgetSecrets() {
    for (const k of SECRET_KEYS) {
      safe(() => sessionStorage.removeItem(PREFIX + k));
      safe(() => localStorage.removeItem(PREFIX + k));
    }
  },

  hasPersistedSecrets() {
    return SECRET_KEYS.some((k) => safe(() => localStorage.getItem(PREFIX + k) !== null, false));
  },
};
