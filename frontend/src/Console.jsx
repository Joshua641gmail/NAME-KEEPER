import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { API } from "./api.js";
import { loadBible } from "./bibleData.js";
import { formatRef, refKey } from "./engine/bible/bible.js";
import { findReferences } from "./engine/bible/refparser.js";
import { VerseSearch } from "./engine/bible/search.js";
import { Matcher } from "./engine/matcher.js";
import { ReadAlong } from "./engine/follow.js";
import { SermonContext } from "./engine/context.js";
import { RollingTranscript } from "./engine/transcript.js";
import { BackendProvider } from "./engine/ai/backend.js";
import { DeepgramStream } from "./engine/speech.js";
import { openChannel } from "./engine/channel.js";

const SOURCE = { reference: "Reference", local: "Text match", ai: "AI", follow: "Read-along", context: "Sermon context" };
const HOLD_MS = 3000;

function VerseRow({ bible, item, onProject, onDismiss }) {
  const text = bible.text(item.ref) || "";
  return (
    <li className={"item" + (item.ready ? " ready" : "")}>
      <div>
        <div className="ref">{formatRef(item.ref)}</div>
        <div className="meta">
          {item.timing && <span className={"tag " + item.timing}>{item.timing === "now" ? "Fits now" : "Likely next"}</span>}
          {item.ready && <span className="tag">Ready</span>}
          {item.source && <span className="tag">{SOURCE[item.source] || item.source}</span>}
          <span className="conf"><i style={{ width: Math.round(item.confidence * 100) + "%" }} /></span>
          <span>{Math.round(item.confidence * 100)}%</span>
        </div>
      </div>
      <div className="acts">
        <button className="btn primary sm" onClick={() => onProject(item.ref)}>Project</button>
        <button className="btn ghost sm" onClick={() => onDismiss(item)}>Dismiss</button>
      </div>
      {item.reason && <div className="reason">{item.reason}</div>}
      <div className="vtext">{text.length > 200 ? text.slice(0, 200) + "…" : text}</div>
    </li>
  );
}

export default function Console({ token, me, refreshMe, onLogout }) {
  const [bible, setBible] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [mode, setMode] = useState("auto");
  const [shown, setShown] = useState(null);
  const [suggestions, setSuggestions] = useState([]);
  const [contextItems, setContextItems] = useState([]);
  const [transcriptText, setTranscriptText] = useState("");
  const [sim, setSim] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [micState, setMicState] = useState("off");
  const [dgKey, setDgKey] = useState(() => { try { return sessionStorage.getItem("scriptureai.dg") || ""; } catch { return ""; } });
  const [notice, setNotice] = useState("");
  const [aiState, setAiState] = useState("");

  // Mutable engine state lives in a ref so async callbacks always see current values.
  const E = useRef({ shown: null, shownAt: 0, mode: "auto", cooldown: new Map(), busy: false, rerun: null, asking: false, ctx: [], sug: [] });
  const engine = useRef(null);
  const channel = useRef(null);
  const stream = useRef(null);

  const aiAllowed = me.plan.dailyAiRequests > 0;
  const provider = useMemo(() => (aiAllowed ? new BackendProvider({ endpoint: `${API}/api`, token }) : null), [aiAllowed, token]);

  useEffect(() => { E.current.mode = mode; }, [mode]);

  useEffect(() => {
    channel.current = openChannel((m) => { if (m.t === "hello" && E.current.shown) send(E.current.shown); });
    let alive = true;
    loadBible().then((b) => {
      if (!alive) return;
      setBible(b);
      engine.current = {
        bible: b,
        search: new VerseSearch(b),
        follow: new ReadAlong(b),
        transcript: new RollingTranscript(),
        sermon: new SermonContext(),
      };
    }).catch((e) => setLoadError(e.message));
    return () => { alive = false; if (stream.current) stream.current.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!engine.current) return;
    engine.current.matcher = new Matcher({ bible: engine.current.bible, search: engine.current.search, getProvider: () => provider });
  }, [bible, provider]);

  const send = (ref) => {
    const b = engine.current.bible;
    channel.current.send({ t: "show", ref: formatRef(ref), text: b.text(ref), tr: b.id });
  };

  const project = useCallback((ref, via = "") => {
    const en = engine.current, s = E.current;
    if (!en || !en.bible.exists(ref)) return;
    s.shown = ref; s.shownAt = Date.now();
    s.cooldown.set(refKey(ref), s.shownAt);
    en.follow.setCurrent(ref, { keepHeard: via === "follow" });
    send(ref);
    s.sug = s.sug.filter((x) => refKey(x.ref) !== refKey(ref));
    s.ctx = s.ctx.filter((x) => refKey(x.ref) !== refKey(ref));
    setShown(ref); setSuggestions(s.sug); setContextItems(s.ctx);
  }, []);

  const clearScreen = () => {
    const en = engine.current, s = E.current;
    s.shown = null; en.follow.setCurrent(null); en.transcript.reset(); channel.current.send({ t: "clear" });
    setShown(null); setTranscriptText("");
  };

  const addSuggestion = (item) => {
    const s = E.current, k = refKey(item.ref);
    const last = s.cooldown.get(k);
    if (last && Date.now() - last < 60000) return;
    const ex = s.sug.find((x) => refKey(x.ref) === k);
    if (ex) { ex.confidence = Math.max(ex.confidence, item.confidence); ex.ready = ex.ready || item.ready; }
    else s.sug.unshift(item);
    s.sug.sort((a, b) => (b.ready - a.ready) || (b.confidence - a.confidence));
    s.sug = s.sug.slice(0, 6);
    setSuggestions([...s.sug]);
  };

  const route = (res) => {
    const en = engine.current, s = E.current, k = refKey(res.ref);
    if (s.shown && k === refKey(s.shown)) return;
    const last = s.cooldown.get(k);
    if (last && Date.now() - last < 60000) return;
    if (res.kind === "confident" && res.source !== "reference" && en.follow.analyze().reading) res = { ...res, kind: "suggest" };
    if (res.kind === "confident") {
      if (s.mode === "auto" && (!s.shown || Date.now() - s.shownAt >= HOLD_MS)) { project(res.ref, res.source); return; }
      addSuggestion({ ref: res.ref, confidence: res.confidence, source: res.source, ready: true });
    } else {
      addSuggestion({ ref: res.ref, confidence: res.confidence, source: res.source, ready: false });
    }
  };

  const analyze = async (allowAI) => {
    const en = engine.current, s = E.current;
    s.busy = true;
    const before = en.matcher.stats.aiRequests;
    try {
      const res = await en.matcher.analyze(en.transcript.context(), { allowAI, currentRef: s.shown });
      if (res.kind !== "none") {
        route(res);
        if (res.source === "reference") en.transcript.reset(); else if (res.kind === "confident") en.transcript.trimAfterMatch();
        setTranscriptText(en.transcript.context());
      }
      setAiState(en.matcher.aiStatus().state === "paused" ? en.matcher.aiStatus().message : "");
    } finally {
      s.busy = false;
      if (en.matcher.stats.aiRequests !== before) refreshMe().catch(() => {});
      if (s.rerun) { const r = s.rerun; s.rerun = null; analyze(r.allowAI); }
    }
  };

  const checkFollow = () => {
    const en = engine.current, s = E.current;
    if (!s.shown) return;
    const a = en.follow.analyze();
    if (!a.shouldAdvance || !a.nextRef) return;
    if (s.mode === "auto") project(a.nextRef, "follow");
    else addSuggestion({ ref: a.nextRef, confidence: 0.9, source: "follow", ready: true });
  };

  const maybeAskContext = async (isFinal) => {
    const en = engine.current, s = E.current;
    if (!isFinal || !me.plan.allowContext || s.asking || en.matcher.aiStatus().state !== "ready" || !en.sermon.due()) return;
    s.asking = true; en.sermon.markAsked();
    const before = en.matcher.stats.aiRequests;
    try {
      const avoid = s.ctx.map((c) => c.ref);
      const out = await en.matcher.suggestFromContext({ context: en.sermon.context(), recent: en.sermon.recent(30), currentRef: s.shown, avoidRefs: avoid });
      const now = Date.now();
      for (const it of out) {
        const k = refKey(it.ref);
        if (s.shown && k === refKey(s.shown)) continue;
        const last = s.cooldown.get(k);
        if (last && now - last < 60000) continue;
        const ex = s.ctx.find((c) => refKey(c.ref) === k);
        if (ex) Object.assign(ex, it, { at: now }); else s.ctx.unshift({ ...it, source: "context", at: now });
      }
      s.ctx = s.ctx.filter((c) => now - c.at < 180000).slice(0, 5);
      setContextItems([...s.ctx]);
      setAiState(en.matcher.aiStatus().state === "paused" ? en.matcher.aiStatus().message : "");
    } finally {
      s.asking = false;
      if (en.matcher.stats.aiRequests !== before) refreshMe().catch(() => {});
    }
  };

  const onTranscript = useCallback(({ text, isFinal }) => {
    const en = engine.current, s = E.current;
    if (!en || !en.matcher) return;
    setTranscriptText(en.transcript.push(text, isFinal));
    en.follow.push(text, isFinal);
    en.sermon.push(text, isFinal);
    checkFollow();
    maybeAskContext(isFinal);
    if (s.busy) s.rerun = { allowAI: isFinal || (s.rerun && s.rerun.allowAI) }; else analyze(isFinal);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me]);

  const toggleMic = async () => {
    if (stream.current) { stream.current.stop(); stream.current = null; return; }
    if (!dgKey) { setNotice("Paste your Deepgram key first. Server-issued speech keys are planned."); return; }
    try { sessionStorage.setItem("scriptureai.dg", dgKey); } catch { /* ignore */ }
    setNotice("");
    stream.current = new DeepgramStream({
      apiKey: dgKey, language: "en", onTranscript,
      onStatus: ({ state, message }) => { setMicState(state === "stopped" ? "off" : state); if (state === "error") { setNotice(message); stream.current = null; } },
    });
    try { await stream.current.start(); } catch { stream.current = null; }
  };

  const feedSim = (e) => {
    e.preventDefault();
    if (!sim.trim()) return;
    onTranscript({ text: sim.trim(), isFinal: true });
    setSim("");
  };

  const doSearch = (e) => {
    e.preventDefault();
    const en = engine.current; const q = query.trim();
    if (!q) return setResults([]);
    const refs = findReferences(q);
    if (refs.length) {
      const r = refs[0], ref = { b: r.b, c: r.c, v: r.v || 1, vEnd: r.vEnd || undefined };
      if (en.bible.exists(ref)) { project(ref); setQuery(""); setResults([]); return; }
    }
    setResults(en.search.search(q, { k: 6, tail: 40 }).map((h) => ({ b: h.b, c: h.c, v: h.v })));
  };

  const step = (dir) => { const n = shown && bible.step({ b: shown.b, c: shown.c, v: shown.v }, dir); if (n) project(n); };
  const dismiss = (list) => (item) => {
    const s = E.current; s.cooldown.set(refKey(item.ref), Date.now());
    if (list === "ctx") { s.ctx = s.ctx.filter((x) => x !== item); setContextItems([...s.ctx]); }
    else { s.sug = s.sug.filter((x) => x !== item); setSuggestions([...s.sug]); }
  };

  if (loadError) return <div className="center error">{loadError}</div>;
  if (!bible) return <div className="center muted">Loading Bible…</div>;

  const limit = me.plan.dailyAiRequests;
  const used = me.usage.usedToday;
  const mic = { off: "Start listening", connecting: "Connecting…", live: "Stop listening", reconnecting: "Reconnecting…", error: "Start listening" }[micState];

  return (
    <div className="app">
      <header className="top">
        <div className="brand"><img src="/icon.svg" alt="" width="28" height="28" /><span>Scripture<b>AI</b></span></div>
        <div className="plan">
          <span className="tag strong">{me.plan.name} plan</span>
          {aiAllowed ? (
            <span className="usage" title="AI requests used today">
              <span className="meter"><i style={{ width: Math.min(100, (used / limit) * 100) + "%" }} /></span>
              AI today: {used} / {limit}
            </span>
          ) : <span className="muted">Local matching only. AI matching needs a paid plan.</span>}
          {aiState && <span className="warn">{aiState}</span>}
        </div>
        <div className="row">
          <button className="btn" onClick={() => window.open("/projector/index.html", "scriptureai-projector", "popup=yes,width=1280,height=720")}>Open projector</button>
          <button className="btn ghost" onClick={onLogout}>Log out</button>
        </div>
      </header>

      <main className="grid">
        <section className="col">
          <article className="card">
            <div className="head"><h2>Listening</h2>
              <div className="seg" role="group" aria-label="Mode">
                <button className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>Auto</button>
                <button className={mode === "preview" ? "on" : ""} onClick={() => setMode("preview")}>Preview</button>
              </div>
            </div>
            <div className="row">
              <input type="password" placeholder="Deepgram key (kept for this tab)" value={dgKey} onChange={(e) => setDgKey(e.target.value)} aria-label="Deepgram key" />
              <button className={"btn " + (micState === "live" ? "live" : "")} onClick={toggleMic}>{mic}</button>
            </div>
            {notice && <p className="error" role="alert">{notice}</p>}
            <div className="transcript" data-testid="transcript">{transcriptText || <span className="muted">Heard speech appears here.</span>}</div>
            <form className="row" onSubmit={feedSim}>
              <input placeholder="No microphone? Type what the preacher says…" value={sim} onChange={(e) => setSim(e.target.value)} aria-label="Simulated speech" />
              <button className="btn">Say it</button>
            </form>
          </article>

          <article className="card">
            <div className="head"><h2>Detected</h2></div>
            <ul className="list" data-testid="detected">
              {suggestions.length === 0 && <li className="muted">Matches appear here. Uncertain ones wait for you.</li>}
              {suggestions.map((s) => <VerseRow key={refKey(s.ref)} bible={bible} item={s} onProject={(r) => project(r)} onDismiss={dismiss("sug")} />)}
            </ul>
          </article>

          <article className="card">
            <div className="head"><h2>Sermon context</h2><span className="muted">{me.plan.allowContext ? "Suggesting" : "Not in your plan"}</span></div>
            <ul className="list" data-testid="context">
              {contextItems.length === 0 && <li className="muted">{me.plan.allowContext ? "Suggestions appear as the sermon's theme develops." : "Upgrade to get verses that fit the point being made."}</li>}
              {contextItems.map((s) => <VerseRow key={refKey(s.ref)} bible={bible} item={s} onProject={(r) => project(r, "context")} onDismiss={dismiss("ctx")} />)}
            </ul>
          </article>
        </section>

        <section className="col">
          <article className="card">
            <div className="head"><h2>On screen</h2>
              <div className="row">
                <button className="btn ghost sm" onClick={() => step(-1)} disabled={!shown}>‹ Prev</button>
                <button className="btn ghost sm" onClick={() => step(1)} disabled={!shown}>Next ›</button>
                <button className="btn danger sm" onClick={clearScreen}>Clear</button>
              </div>
            </div>
            <div className="onscreen" data-testid="onscreen">
              {shown ? (<><div className="ref">{formatRef(shown)} ({bible.id})</div><p className="vtext big">{bible.text(shown)}</p></>) : <span className="muted">Nothing on screen.</span>}
            </div>
          </article>

          <article className="card">
            <div className="head"><h2>Find a verse</h2></div>
            <form className="row" onSubmit={doSearch}>
              <input placeholder="John 3:16, or words from the verse" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search" />
              <button className="btn">Find</button>
            </form>
            <ul className="list">
              {results.map((r) => (
                <li key={refKey(r)}><button className="item btn-row" onClick={() => { project(r); setResults([]); setQuery(""); }}>
                  <span className="ref">{formatRef(r)}</span><span className="vtext">{bible.text(r)}</span></button></li>
              ))}
            </ul>
          </article>
        </section>
      </main>
    </div>
  );
}
