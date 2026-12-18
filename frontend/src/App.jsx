import React, { useCallback, useEffect, useState } from "react";
import { api, tokenStore } from "./api.js";
import Login from "./Login.jsx";
import Console from "./Console.jsx";

export default function App() {
  const [token, setToken] = useState(tokenStore.get());
  const [me, setMe] = useState(null);
  const [booting, setBooting] = useState(Boolean(token));

  const refreshMe = useCallback(async (t = token) => {
    const m = await api.me(t);
    setMe(m);
    return m;
  }, [token]);

  useEffect(() => {
    if (!token) return;
    refreshMe(token).catch(() => { tokenStore.clear(); setToken(""); }).finally(() => setBooting(false));
  }, [token, refreshMe]);

  const onAuthed = (payload, remember) => {
    tokenStore.set(payload.token, remember);
    setToken(payload.token);
    setMe(payload.me);
    setBooting(false);
  };

  const logout = async () => {
    try { await api.logout(token); } catch { /* token may already be invalid */ }
    tokenStore.clear();
    setToken(""); setMe(null);
  };

  if (booting) return <div className="center muted">Loading…</div>;
  if (!token || !me) return <Login onAuthed={onAuthed} />;
  return <Console token={token} me={me} refreshMe={refreshMe} onLogout={logout} />;
}
