// Projector window: shows what the operator console sends. Holds no keys and makes no network calls.
import { openChannel, readSavedProjectorState } from "./channel.js";

const params = new URLSearchParams(location.search);
const isPreview = params.get("preview") === "1";
const card = document.getElementById("card");
const refEl = document.getElementById("ref");
const textEl = document.getElementById("text");
let cfg = { layout: "lower", bg: "dark", fontScale: 1, showTranslation: true };
let current = null;

if (isPreview) document.body.classList.add("is-preview");

function applyConfig(c) {
  cfg = { ...cfg, ...c };
  document.body.dataset.layout = cfg.layout;
  document.body.dataset.bg = cfg.bg;
  if (current) draw();
}

/** Largest font size (in vh) at which the verse still fits its box. */
function fit() {
  const full = cfg.layout === "full";
  const max = (full ? 9 : 6.2) * cfg.fontScale;
  const min = 2.2;
  const limit = window.innerHeight * (full ? 0.78 : 0.6);
  let size = max;
  textEl.style.fontSize = size + "vh";
  while (size > min && textEl.scrollHeight > limit) {
    size -= 0.25;
    textEl.style.fontSize = size + "vh";
  }
  textEl.style.maxHeight = limit + "px";
  refEl.style.fontSize = Math.max(2.4, Math.min(size * 0.72, 5 * cfg.fontScale)) + "vh";
}

function draw() {
  const label = cfg.showTranslation && current.tr ? `${current.ref} (${current.tr})` : current.ref;
  refEl.textContent = label;
  textEl.textContent = current.text;
  card.classList.add("visible");
  fit();
}

function show(msg) {
  current = msg;
  draw();
}

function clear() {
  current = null;
  card.classList.remove("visible");
}

const channel = openChannel((m) => {
  if (m.t === "show") show(m);
  else if (m.t === "clear") clear();
  else if (m.t === "config") applyConfig(m);
});

const saved = readSavedProjectorState();
if (saved.config) applyConfig(saved.config);
if (saved.show) show(saved.show);
channel.send({ t: "hello", preview: isPreview });

if (!isPreview) {
  setInterval(() => channel.send({ t: "alive" }), 2000);
  const toggleFs = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  };
  document.addEventListener("dblclick", toggleFs);
  document.addEventListener("keydown", (e) => { if (e.key === "f" || e.key === "F") toggleFs(); });
  setTimeout(() => document.body.classList.add("quiet"), 6000);
}

window.addEventListener("resize", () => { if (current) fit(); });
