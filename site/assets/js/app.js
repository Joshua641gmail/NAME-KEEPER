// ScriptureAI operator console.
import { TRANSLATION_MANIFEST, loadTranslation, formatRef, refKey } from "./bible/bible.js";
import { VerseSearch } from "./bible/search.js";
import { findReferences } from "./bible/refparser.js";
import { Matcher } from "./matcher.js";
import { RollingTranscript } from "./transcript.js";
import { DeepgramStream } from "./speech.js";
import { GeminiProvider } from "./ai/gemini.js";
import { OpenAICompatibleProvider, OPENAI_COMPATIBLE_PRESETS } from "./ai/openai-compatible.js";
import { BackendProvider } from "./ai/backend.js";
import { openChannel } from "./channel.js";
import { store } from "./storage.js";
import { ReadAlong } from "./follow.js";
import { SermonContext } from "./context.js";
import { DemoProvider, runSampleSermon } from "./demo.js";

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

// ---------- state ----------
const bibles = new Map();
let bible = null;
let matcher = null;
let stream = null;
const transcript = new RollingTranscript();
let mode = store.get("mode", "auto");
let translationId = store.get("translation", "KJV");
let shown = null;           // ref currently on screen
let shownAt = 0;
let selected = null;        // ref chosen in "Find a verse"
let suggestions = [];       // {ref, confidence, source, ready, note}
let history = [];
const cooldown = new Map(); // refKey -> time shown
let micState = "off";
let projectorSeenAt = 0;
let found = 0;
let follow = null;          // ReadAlong, created once the Bible is loaded
const sermon = new SermonContext();
let contextItems = [];      // {ref, confidence, timing, reason, at}
let askingContext = false;
let demoRun = null;         // {cancelled:boolean} while the sample sermon plays
let busy = false;
let rerun = null;

const prefs = {
  autoThreshold: store.get("autoThreshold", 0.8),
  holdMs: store.get("holdMs", 3000),
  useAI: store.get("useAI", true),
  layout: store.get("layout", "lower"),
  bg: store.get("bg", "dark"),
  fontScale: store.get("fontScale", 1),
  showTranslation: store.get("showTranslation", true),
  aiProvider: store.get("aiProvider", "none"),
  aiModel: store.get("aiModel", ""),
  aiUrl: store.get("aiUrl", ""),
  followMode: store.get("followMode", "auto"),
  contextMode: store.get("contextMode", "suggest"),
  backendUrl: store.get("backendUrl", ""),
};

const channel = openChannel((m) => {
  if (m.t === "hello") { sendConfig(); resendShown(); }
  if (m.t === "alive") projectorSeenAt = Date.now();
});

// ---------- providers ----------
function buildProvider() {
  const key = store.get("aiKey", "") || "";
  switch (prefs.aiProvider) {
    case "gemini": return new GeminiProvider({ apiKey: key, model: prefs.aiModel });
    case "groq": case "openrouter": case "deepseek": case "custom":
      return new OpenAICompatibleProvider({ presetId: prefs.aiProvider, apiKey: key, baseUrl: prefs.aiUrl, model: prefs.aiModel });
    case "backend": return new BackendProvider({ endpoint: prefs.backendUrl, token: store.get("backendToken", "") || "" });
    default: return null;
  }
}
let provider = buildProvider();

// ---------- chips & banner ----------
function setChip(id, state, text) {
  const c = $(id);
  c.dataset.state = state;
  c.lastElementChild.textContent = text;
}
function refreshChips() {
  const micText = { off: "Mic off", connecting: "Connecting…", live: "Listening", reconnecting: "Reconnecting…", error: "Mic problem" }[micState] || "Mic off";
  setChip("chip-mic", micState === "live" ? "ok" : micState === "error" ? "bad" : micState === "off" ? "off" : "warn", micText);
  if (matcher) {
    const s = matcher.aiStatus();
    setChip("chip-ai", s.state === "ready" ? "ok" : s.state === "paused" ? "warn" : "off", s.state === "off" ? "Local matching" : s.message);
  }
  const alive = Date.now() - projectorSeenAt < 5000;
  setChip("chip-proj", alive ? "ok" : "off", alive ? "Projector connected" : "Projector not open");
  $("stat-line").textContent = `Verses found: ${found} · AI requests: ${matcher ? matcher.stats.aiRequests : 0}`;
}
function banner(text, bad = false) {
  const b = $("banner");
  if (!text) { b.hidden = true; return; }
  b.textContent = text;
  b.className = "banner" + (bad ? " bad" : "");
  b.hidden = false;
}

// ---------- projection ----------
function sendConfig() {
  channel.send({ t: "config", layout: prefs.layout, bg: prefs.bg, fontScale: prefs.fontScale, showTranslation: prefs.showTranslation });
}
function payload(ref) {
  return { t: "show", ref: formatRef(ref), text: bible.text(ref), tr: bible.id };
}
function resendShown() {
  if (shown) channel.send(payload(shown));
}

function project(ref, { auto = false, via = "" } = {}) {
  if (!ref || !bible.exists(ref)) return;
  shown = ref;
  shownAt = Date.now();
  if (follow) follow.setCurrent(ref, { keepHeard: via === "follow" });
  cooldown.set(refKey(ref), shownAt);
  channel.send(payload(ref));
  suggestions = suggestions.filter((s) => refKey(s.ref) !== refKey(ref));
  history = [{ ref, at: shownAt, auto, via }, ...history.filter((h) => refKey(h.ref) !== refKey(ref))].slice(0, 8);
  contextItems = contextItems.filter((c) => refKey(c.ref) !== refKey(ref));
  renderDetected();
  renderHistory();
  renderContext();
  updateFollowUI(null);
}

function clearScreen() {
  shown = null;
  if (follow) follow.setCurrent(null);
  updateFollowUI(null);
  channel.send({ t: "clear" });
  transcript.reset();
  renderTranscript("");
}

// ---------- transcript & analysis ----------
function renderTranscript(ctx, interimStart = -1) {
  const box = $("transcript");
  box.replaceChildren();
  if (!ctx) {
    box.append(el("span", "placeholder", micState === "live" ? "Listening…" : "The sermon will appear here as it is heard. Add your Deepgram key in Settings, then press Start listening."));
    return;
  }
  const fin = transcript.finals.join(" ");
  box.append(document.createTextNode(fin ? fin + " " : ""));
  if (transcript.interim) box.append(el("span", "interim", transcript.interim));
  box.scrollTop = box.scrollHeight;
}

function onTranscript({ text, isFinal }) {
  const ctx = transcript.push(text, isFinal);
  renderTranscript(ctx);
  if (follow) follow.push(text, isFinal);
  sermon.push(text, isFinal);
  checkFollow();
  maybeAskContext(isFinal);
  queueAnalysis(isFinal);
}

// ---------- read-along: move on before the preacher recites the next verse ----------
function updateFollowUI(a) {
  const box = $("follow");
  if (!follow || prefs.followMode === "off" || !shown) { box.hidden = true; return; }
  box.hidden = false;
  const next = follow.nextRef;
  $("follow-fill").style.width = Math.round((a ? a.progress : 0) * 100) + "%";
  const how = prefs.followMode === "auto" && mode === "auto" ? "moves on automatically" : "ready for your approval";
  $("follow-text").textContent = next
    ? `${a && a.reading ? "Reading along" : "Listening for the reading"} · next: ${formatRef(next)} (${how})`
    : "End of chapter: the next verse will not be shown automatically.";
}

function checkFollow() {
  if (!follow || prefs.followMode === "off" || !shown) return;
  const a = follow.analyze();
  updateFollowUI(a);
  if (!a.shouldAdvance || !a.nextRef) return;
  if (prefs.followMode === "auto" && mode === "auto") {
    project(a.nextRef, { auto: true, via: "follow" });
  } else {
    addSuggestion({ ref: a.nextRef, confidence: 0.9, source: "follow", ready: true });
  }
}

// ---------- sermon context: verses that fit the point being made ----------
function maybeAskContext(isFinal) {
  if (!isFinal || prefs.contextMode === "off" || !prefs.useAI || askingContext || !matcher) return;
  if (matcher.aiStatus().state !== "ready" || !sermon.due()) return;
  askContext();
}

async function askContext() {
  askingContext = true;
  sermon.markAsked();
  try {
    const avoid = [...history.slice(0, 5).map((h) => h.ref), ...contextItems.map((c) => c.ref)];
    const out = await matcher.suggestFromContext({ context: sermon.context(), recent: sermon.recent(30), currentRef: shown, avoidRefs: avoid });
    handleContext(out);
  } finally {
    askingContext = false;
    refreshChips();
  }
}

function handleContext(out) {
  const now = Date.now();
  for (const it of out) {
    const k = refKey(it.ref);
    if (shown && k === refKey(shown)) continue;
    const last = cooldown.get(k);
    if (last && now - last < 60000) continue;
    const existing = contextItems.find((c) => refKey(c.ref) === k);
    if (existing) Object.assign(existing, it, { at: now });
    else contextItems.unshift({ ...it, at: now });
    const reading = follow && follow.analyze().reading;
    if (prefs.contextMode === "auto" && mode === "auto" && it.timing === "now" && it.confidence >= 0.9 && !reading && (now - shownAt >= prefs.holdMs || !shown)) {
      project(it.ref, { auto: true, via: "context" });
      transcript.trimAfterMatch();
    }
  }
  contextItems = contextItems.filter((c) => now - c.at < 180000).slice(0, 5);
  renderContext();
}

function renderContext() {
  const ul = $("context-list");
  $("context-state").textContent = prefs.contextMode === "off" ? "Off" : prefs.contextMode === "auto" ? "Auto (experimental)" : "Suggesting";
  ul.replaceChildren();
  if (!contextItems.length) {
    const ready = matcher && matcher.aiStatus().state !== "off";
    ul.append(el("li", "empty", prefs.contextMode === "off" ? "Sermon context is off (Settings → Matching)."
      : ready ? "Listening to the sermon's theme. Suggestions appear when a verse fits the point being made."
      : "Needs an AI helper (Settings). It follows the sermon's theme and suggests verses that fit the point being made, or that the preacher is heading towards."));
    return;
  }
  for (const it of contextItems) {
    const li = el("li", "item");
    const head = el("div");
    head.append(el("div", "ref", formatRef(it.ref)));
    const meta = el("div", "meta");
    meta.append(el("span", `tag ${it.timing}`, it.timing === "now" ? "Fits now" : "Likely next"));
    const bar = el("span", "conf"); const fill = document.createElement("i"); fill.style.width = Math.round(it.confidence * 100) + "%"; bar.append(fill);
    meta.append(bar, el("span", null, Math.round(it.confidence * 100) + "%"));
    head.append(meta);
    const acts = el("div", "acts");
    const go = el("button", "btn btn-primary btn-sm", "Project"); go.onclick = () => project(it.ref);
    const no = el("button", "btn btn-ghost btn-sm", "Dismiss");
    no.onclick = () => { contextItems = contextItems.filter((x) => x !== it); cooldown.set(refKey(it.ref), Date.now()); renderContext(); };
    acts.append(go, no);
    li.append(head, acts);
    if (it.reason) li.append(el("div", "reason", it.reason));
    const t = bible.text(it.ref);
    if (t) li.append(el("div", "text", t.length > 200 ? t.slice(0, 200) + "…" : t));
    ul.append(li);
  }
}

function queueAnalysis(allowAI) {
  if (busy) { rerun = { allowAI: allowAI || (rerun && rerun.allowAI) }; return; }
  analyze(allowAI);
}

async function analyze(allowAI) {
  busy = true;
  try {
    const ctx = transcript.context();
    const res = await matcher.analyze(ctx, { allowAI: allowAI && prefs.useAI, currentRef: shown });
    handleResult(res);
  } catch (e) {
    console.error(e);
  } finally {
    busy = false;
    refreshChips();
    if (rerun) { const r = rerun; rerun = null; analyze(r.allowAI); }
  }
}

function handleResult(res) {
  if (res.kind === "none") return;
  route(res);
  // Consume the words that produced this match so a stale reference cannot hide the next one.
  if (res.source === "reference") transcript.reset();
  else if (res.kind === "confident") transcript.trimAfterMatch();
  renderTranscript(transcript.context());
}

function route(res) {
  const k = refKey(res.ref);
  if (shown && k === refKey(shown)) return;                         // already on screen
  const last = cooldown.get(k);
  if (last && Date.now() - last < 60000) return;                   // shown in the last minute
  if (res.kind === "confident" && res.source !== "reference" && follow && follow.analyze().reading) {
    res = { ...res, kind: "suggest" };               // the preacher is mid-reading: do not switch verses on a text match
  }
  if (res.kind === "confident") {
    found++;
    const mayReplace = Date.now() - shownAt >= prefs.holdMs || !shown;
    if (mode === "auto" && mayReplace) {
      project(res.ref, { auto: true, via: res.source });
      return;
    }
    addSuggestion({ ...res, ready: true });
  } else {
    addSuggestion({ ...res, ready: false });
  }
  for (const alt of res.alternatives || []) {
    if (alt.confidence >= 0.3) addSuggestion({ ref: alt.ref, confidence: alt.confidence, source: alt.source, ready: false }, true);
  }
}

function addSuggestion(s, quiet = false) {
  const k = refKey(s.ref);
  if (cooldown.has(k) && Date.now() - cooldown.get(k) < 60000) return;
  const existing = suggestions.find((x) => refKey(x.ref) === k);
  if (existing) { existing.confidence = Math.max(existing.confidence, s.confidence); existing.ready = existing.ready || s.ready; }
  else suggestions.unshift({ ref: s.ref, confidence: s.confidence, source: s.source, ready: s.ready, note: s.note });
  suggestions.sort((a, b) => (b.ready - a.ready) || (b.confidence - a.confidence));
  suggestions = suggestions.slice(0, 6);
  renderDetected();
  if (!quiet) $("transcript").scrollTop = $("transcript").scrollHeight;
}

// ---------- rendering ----------
const SOURCE_LABEL = { reference: "Reference", local: "Text match", ai: "AI", follow: "Read-along", context: "Sermon context" };

function verseRow(ref, { confidence, source, ready, note }, actions) {
  const li = el("li", "item" + (ready ? " ready" : ""));
  const head = el("div");
  head.append(el("div", "ref", formatRef(ref)));
  const meta = el("div", "meta");
  if (ready) meta.append(el("span", "tag", "Ready"));
  meta.append(el("span", "tag", SOURCE_LABEL[source] || source));
  const bar = el("span", "conf"); const fill = document.createElement("i"); fill.style.width = Math.round(confidence * 100) + "%"; bar.append(fill);
  meta.append(bar, el("span", null, Math.round(confidence * 100) + "%"));
  if (note === "chapter_only") meta.append(el("span", null, "· chapter only, showing verse 1"));
  if (note === "verse_only") meta.append(el("span", null, "· same chapter as on screen"));
  head.append(meta);
  li.append(head, actions);
  const t = bible.text(ref);
  if (t) li.append(el("div", "text", t.length > 200 ? t.slice(0, 200) + "…" : t));
  return li;
}

function renderDetected() {
  const ul = $("detected");
  ul.replaceChildren();
  if (!suggestions.length) {
    ul.append(el("li", "empty", "Matches appear here. Confident ones go to the screen in Auto mode; uncertain ones wait for your approval."));
    return;
  }
  for (const s of suggestions) {
    const acts = el("div", "acts");
    const go = el("button", "btn btn-primary btn-sm", "Project");
    go.onclick = () => project(s.ref);
    const no = el("button", "btn btn-ghost btn-sm", "Dismiss");
    no.onclick = () => { suggestions = suggestions.filter((x) => x !== s); cooldown.set(refKey(s.ref), Date.now()); renderDetected(); };
    acts.append(go, no);
    ul.append(verseRow(s.ref, s, acts));
  }
}

function renderHistory() {
  const ul = $("history");
  ul.replaceChildren();
  if (!history.length) { ul.append(el("li", "empty", "Nothing shown yet.")); return; }
  for (const h of history) {
    const li = el("li", "item");
    const d = el("div");
    d.append(el("div", "ref", formatRef(h.ref)), el("div", "meta", (h.via === "follow" ? "Read-along · " : h.via === "context" ? "Sermon context · " : h.auto ? "Auto · " : "Manual · ") + new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })));
    const b = el("button", "btn btn-ghost btn-sm", "Show again");
    b.onclick = () => project(h.ref);
    li.append(d, b);
    ul.append(li);
  }
}

function renderSelected() {
  const box = $("selected");
  if (!selected) { box.hidden = true; return; }
  $("sel-ref").textContent = `${formatRef(selected)} (${bible.id})`;
  $("sel-text").textContent = bible.text(selected);
  box.hidden = false;
}

function setMode(m) {
  mode = m;
  store.set("mode", m);
  $("mode-auto").classList.toggle("on", m === "auto");
  $("mode-preview").classList.toggle("on", m === "preview");
  $("mode-auto").setAttribute("aria-pressed", m === "auto");
  $("mode-preview").setAttribute("aria-pressed", m === "preview");
}

// ---------- manual search ----------
function manualSearch(q) {
  const list = $("results");
  list.replaceChildren();
  q = q.trim();
  if (!q) { list.hidden = true; return; }
  const refs = findReferences(q);
  if (refs.length) {
    const r = refs[0];
    const ref = { b: r.b, c: r.c, v: r.v || 1, vEnd: r.vEnd || undefined };
    if (bible.exists(ref)) { selected = ref; renderSelected(); list.hidden = true; return; }
  }
  const hits = matcher.search.search(q, { k: 8, tail: 40 });
  list.hidden = false;
  if (!hits.length) { list.append(el("li", "empty", "No verse found. Try a reference such as “John 3:16”, or different words.")); return; }
  for (const h of hits) {
    const ref = { b: h.b, c: h.c, v: h.v };
    const li = el("li");
    const b = el("button", "item"); b.type = "button";
    const d = el("div"); d.append(el("div", "ref", formatRef(ref)));
    b.append(d, el("span"), el("div", "text", bible.text(ref)));
    b.onclick = () => { selected = ref; renderSelected(); };
    li.append(b);
    list.append(li);
  }
}

function stepVerse(ref, dir) {
  return ref ? bible.step({ b: ref.b, c: ref.c, v: ref.v }, dir) : null;
}

// ---------- microphone ----------
async function toggleMic() {
  if (stream && micState !== "off" && micState !== "error") { stream.stop(); stream = null; return; }
  const key = store.get("deepgramKey", "");
  if (!key) { banner("Add your Deepgram key in Settings to start listening."); openSettings(); return; }
  if (!DeepgramStream.supported()) { banner("This browser cannot capture audio. Use a current Chrome, Edge or Safari.", true); return; }
  banner("");
  stream = new DeepgramStream({
    apiKey: key,
    language: "en",
    onTranscript,
    onLevel: (l) => { $("meter-fill").style.width = Math.round(l * 100) + "%"; },
    onStatus: ({ state, message }) => {
      micState = state === "stopped" ? "off" : state;
      $("btn-mic").setAttribute("aria-pressed", String(state === "live" || state === "reconnecting" || state === "connecting"));
      $("mic-label").textContent = micState === "off" || micState === "error" ? "Start listening" : "Stop listening";
      if (state === "error") banner(message, true);
      else if (state === "reconnecting") banner(message);
      else banner("");
      refreshChips();
      if (state === "live") renderTranscript(transcript.context());
    },
  });
  try { await stream.start(); } catch { stream = null; }
}

// ---------- settings ----------
function openSettings() {
  $("f-dg-key").value = store.get("deepgramKey", "") || "";
  $("f-ai-provider").value = prefs.aiProvider;
  $("f-ai-key").value = store.get("aiKey", "") || "";
  $("f-ai-model").value = prefs.aiModel;
  $("f-ai-url").value = prefs.aiUrl;
  $("f-backend-url").value = prefs.backendUrl;
  $("f-backend-token").value = store.get("backendToken", "") || "";
  $("f-remember").checked = store.hasPersistedSecrets();
  $("f-auto").value = Math.round(prefs.autoThreshold * 100);
  $("f-hold").value = Math.round(prefs.holdMs / 1000);
  $("f-use-ai").checked = prefs.useAI;
  $("f-follow").value = prefs.followMode;
  $("f-context").value = prefs.contextMode;
  $("f-layout").value = prefs.layout;
  $("f-bg").value = prefs.bg;
  $("f-font").value = Math.round(prefs.fontScale * 100);
  $("f-show-tr").checked = prefs.showTranslation;
  $("test-result").textContent = "";
  syncSettingsLabels();
  $("settings").showModal();
}

function syncSettingsLabels() {
  $("v-auto").textContent = $("f-auto").value + "%";
  $("v-hold").textContent = $("f-hold").value + " s";
  $("v-font").textContent = $("f-font").value + "%";
  const p = $("f-ai-provider").value;
  const show = (name, on) => document.querySelectorAll(`[data-for="${name}"]`).forEach((n) => { n.hidden = !on; });
  show("key", p !== "none" && p !== "backend");
  show("model", p !== "none" && p !== "backend");
  show("url", p === "custom");
  show("backend", p === "backend");
  $("btn-test-ai").parentElement.hidden = p === "none";
  const preset = OPENAI_COMPATIBLE_PRESETS[p];
  $("f-ai-model").placeholder = p === "gemini" ? "gemini-3.5-flash-lite" : preset && preset.model ? preset.model : "model name";
}

function readProviderFromForm() {
  const p = $("f-ai-provider").value;
  const key = $("f-ai-key").value.trim();
  const model = $("f-ai-model").value.trim();
  if (p === "gemini") return new GeminiProvider({ apiKey: key, model });
  if (p === "backend") return new BackendProvider({ endpoint: $("f-backend-url").value.trim(), token: $("f-backend-token").value.trim() });
  if (p === "none") return null;
  return new OpenAICompatibleProvider({ presetId: p, apiKey: key, baseUrl: $("f-ai-url").value.trim(), model });
}

function saveSettings() {
  const remember = $("f-remember").checked;
  store.set("deepgramKey", $("f-dg-key").value.trim(), { persistSecrets: remember });
  store.set("aiKey", $("f-ai-key").value.trim(), { persistSecrets: remember });
  store.set("backendToken", $("f-backend-token").value.trim(), { persistSecrets: remember });
  Object.assign(prefs, {
    aiProvider: $("f-ai-provider").value,
    aiModel: $("f-ai-model").value.trim(),
    aiUrl: $("f-ai-url").value.trim(),
    backendUrl: $("f-backend-url").value.trim(),
    autoThreshold: Number($("f-auto").value) / 100,
    holdMs: Number($("f-hold").value) * 1000,
    useAI: $("f-use-ai").checked,
    followMode: $("f-follow").value,
    contextMode: $("f-context").value,
    layout: $("f-layout").value,
    bg: $("f-bg").value,
    fontScale: Number($("f-font").value) / 100,
    showTranslation: $("f-show-tr").checked,
  });
  for (const k of ["aiProvider", "aiModel", "aiUrl", "backendUrl", "autoThreshold", "holdMs", "useAI", "followMode", "contextMode", "layout", "bg", "fontScale", "showTranslation"]) store.set(k, prefs[k]);
  provider = buildProvider();
  matcher.config.autoThreshold = prefs.autoThreshold;
  matcher.resetPause();
  sendConfig();
  updateFollowUI(null);
  renderContext();
  refreshChips();
}

async function testAI() {
  const out = $("test-result");
  const p = readProviderFromForm();
  out.className = "test-result";
  if (!p || !p.isConfigured()) { out.textContent = "Fill in the required fields first."; out.classList.add("bad"); return; }
  out.textContent = "Testing…";
  const r = await p.checkAvailability();
  out.textContent = r.message;
  out.classList.add(r.ok ? "ok" : "bad");
}

// ---------- sample sermon (simulated speech + AI, no keys) ----------
function demoNote(text) {
  const n = $("demo-note");
  n.textContent = text;
  n.hidden = !text;
}

async function playDemo() {
  if (demoRun) { demoRun.cancelled = true; return; }
  if (micState === "live" || micState === "connecting" || micState === "reconnecting") { banner("Stop listening before playing the sample sermon."); return; }
  const run = { cancelled: false };
  demoRun = run;
  const saved = { provider, useAI: prefs.useAI, context: prefs.contextMode, follow: prefs.followMode, mode, minNew: sermon.minNewWords, minGap: sermon.minIntervalMs };
  provider = new DemoProvider();
  matcher.resetPause();
  prefs.useAI = true;
  if (prefs.contextMode === "off") prefs.contextMode = "suggest";
  if (prefs.followMode === "off") prefs.followMode = "auto";
  setMode("auto");
  sermon.minNewWords = 14; sermon.minIntervalMs = 3000; sermon.reset();
  clearScreen(); suggestions = []; contextItems = []; cooldown.clear(); found = 0;
  renderDetected(); renderContext();
  $("btn-demo").textContent = "\u25A0 Stop sample";
  banner("Sample sermon: simulated speech and a simulated AI. No microphone, keys or network are used.");
  try {
    await runSampleSermon({ feed: (t, f) => onTranscript({ text: t, isFinal: f }), bible, cancelled: () => run.cancelled, note: demoNote });
  } finally {
    provider = saved.provider; prefs.useAI = saved.useAI; prefs.contextMode = saved.context; prefs.followMode = saved.follow;
    sermon.minNewWords = saved.minNew; sermon.minIntervalMs = saved.minGap;
    setMode(saved.mode);
    matcher.resetPause();
    demoRun = null;
    $("btn-demo").innerHTML = "&#9654; Sample sermon";
    banner("");
    if (run.cancelled) demoNote("");
    renderContext(); updateFollowUI(null); refreshChips();
  }
}

// ---------- preview scaling ----------
function scalePreview() {
  const wrap = $("preview-wrap");
  $("preview").style.transform = `scale(${wrap.clientWidth / 1280})`;
}

// ---------- boot ----------
function typing() {
  const t = document.activeElement && document.activeElement.tagName;
  return t === "INPUT" || t === "SELECT" || t === "TEXTAREA" || $("settings").open;
}

function wire() {
  $("btn-mic").onclick = toggleMic;
  $("btn-demo").onclick = playDemo;
  $("mode-auto").onclick = () => setMode("auto");
  $("mode-preview").onclick = () => setMode("preview");
  $("btn-clear").onclick = clearScreen;
  $("btn-clear-detected").onclick = () => { suggestions = []; renderDetected(); };
  $("btn-open-projector").onclick = () => {
    window.open("projector.html", "scriptureai-projector", "popup=yes,width=1280,height=720");
  };
  $("btn-settings").onclick = openSettings;
  $("btn-prev").onclick = () => { const n = stepVerse(shown, -1); if (n) project(n); };
  $("btn-next").onclick = () => { const n = stepVerse(shown, 1); if (n) project(n); };
  $("search-form").onsubmit = (e) => { e.preventDefault(); manualSearch($("search-input").value); };
  $("sel-project").onclick = () => selected && project(selected);
  $("sel-prev").onclick = () => { const n = stepVerse(selected, -1); if (n) { selected = n; renderSelected(); } };
  $("sel-next").onclick = () => { const n = stepVerse(selected, 1); if (n) { selected = n; renderSelected(); } };

  $("settings-form").onsubmit = (e) => {
    if (e.submitter && e.submitter.value === "save") saveSettings();
  };
  $("btn-test-ai").onclick = testAI;
  $("btn-forget").onclick = () => { store.forgetSecrets(); $("f-dg-key").value = ""; $("f-ai-key").value = ""; $("f-backend-token").value = ""; $("f-remember").checked = false; };
  for (const id of ["f-auto", "f-hold", "f-font", "f-ai-provider"]) $(id).oninput = syncSettingsLabels;
  document.querySelectorAll(".tab").forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("on", x === t));
      document.querySelectorAll(".tabpane").forEach((p) => { p.hidden = p.dataset.pane !== t.dataset.tab; });
    };
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("settings").open) { if (typing()) document.activeElement.blur(); else clearScreen(); return; }
    if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight") { const n = stepVerse(shown, 1); if (n) project(n); }
    else if (e.key === "ArrowLeft") { const n = stepVerse(shown, -1); if (n) project(n); }
    else if (e.key === "Enter") {
      if (selected) project(selected);
      else if (suggestions[0]) project(suggestions[0].ref);
    } else if (e.key === "m" || e.key === "M") toggleMic();
    else if (e.key === "a" || e.key === "A") setMode(mode === "auto" ? "preview" : "auto");
    else if (e.key === "/") { e.preventDefault(); $("search-input").focus(); }
  });

  new ResizeObserver(scalePreview).observe($("preview-wrap"));
  scalePreview();
  setInterval(refreshChips, 1500);
}

async function boot() {
  wire();
  setMode(mode);
  renderHistory();
  banner("Loading Bible data…");
  try {
    for (const entry of TRANSLATION_MANIFEST) bibles.set(entry.id, await loadTranslation(entry, "../"));
  } catch (e) {
    banner("Could not load Bible data: " + e.message + ". If you opened this file directly, serve it over http (see README).", true);
    return;
  }
  bible = bibles.get(translationId) || bibles.values().next().value;
  translationId = bible.id;
  const sel = $("sel-translation");
  for (const b of bibles.values()) { const o = document.createElement("option"); o.value = b.id; o.textContent = `${b.id} · ${b.label}`; sel.append(o); }
  sel.value = translationId;
  sel.onchange = () => { bible = bibles.get(sel.value); store.set("translation", bible.id); if (shown) project(shown); renderSelected(); renderDetected(); };

  const search = new VerseSearch(bible);
  matcher = new Matcher({ bible, search, getProvider: () => provider, config: { autoThreshold: prefs.autoThreshold } });
  follow = new ReadAlong(bible);
  banner("");
  sendConfig();
  renderContext();
  refreshChips();
  if (new URLSearchParams(location.search).get("demo") === "1") setTimeout(playDemo, 600);
}

boot();

// Test hook: lets you simulate speech from the browser console, e.g. scriptureai.feed("for God so loved the world")
window.scriptureai = { feed: (text, isFinal = true) => onTranscript({ text, isFinal }) };
