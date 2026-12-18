// Run with: node tests/matcher.test.mjs   (Node 18+, no dependencies)
import fs from "fs";
import { fileURLToPath } from "url";
import path from "path";
import { Bible, formatRef } from "../assets/js/bible/bible.js";
import { VerseSearch } from "../assets/js/bible/search.js";
import { findReferences } from "../assets/js/bible/refparser.js";
import { Matcher } from "../assets/js/matcher.js";
import { AIProvider, AIError, parseMatches } from "../assets/js/ai/provider.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const chapters = JSON.parse(fs.readFileSync(path.join(dir, "../assets/data/kjv.json"), "utf8"));
const bible = new Bible({ id: "KJV", label: "KJV", chapters });
const search = new VerseSearch(bible);

let pass = 0, fail = 0;
function check(name, cond, detail = "") {
  if (cond) { pass++; console.log("  ok   ", name); }
  else { fail++; console.log("  FAIL ", name, detail); }
}

class MockAI extends AIProvider {
  constructor(handler) { super(); this.handler = handler; this.calls = 0; }
  isConfigured() { return true; }
  async identifyScripture(i) { this.calls++; return this.handler(i); }
}

function mk(provider, cfg = {}) {
  let t = 1_000_000;
  const m = new Matcher({ bible, search, getProvider: () => provider, config: cfg, now: () => t });
  m.advance = (ms) => { t += ms; };
  return m;
}

console.log("Bible data");
check("31,102 verses", [...bible.allVerses()].length === 31102);
check("Psalm 23:1 text", bible.verse(18, 23, 1).startsWith("The LORD is my shepherd"));
check("step across chapter", JSON.stringify(bible.step({ b: 42, c: 3, v: 36 }, 1)) === JSON.stringify({ b: 42, c: 4, v: 1 }));
check("step before Genesis 1:1 is null", bible.step({ b: 0, c: 1, v: 1 }, -1) === null);

console.log("Reference parser");
const R = (s) => findReferences(s).map((r) => (r.v === null ? `${r.b}:${r.c}` : formatRef(r)));
check("digits", R("John 3:16")[0] === "John 3:16");
check("spoken numbers", R("Romans eight twenty eight")[0] === "Romans 8:28");
check("ordinal book", R("first John four four")[0] === "1 John 4:4");
check("range", R("Psalm twenty three one to three")[0] === "Psalm 23:1\u20133");
check("hundred", R("Psalm one hundred nineteen one")[0] === "Psalm 119:1");
check("bare book name is not a reference", R("mark my words").length === 0);
check("invalid chapter rejected by Bible", !bible.exists({ b: 42, c: 99, v: 1 }));

console.log("Matcher (no AI)");
const plain = mk(null);
let r = await plain.analyze("turn with me to Romans eight twenty eight", {});
check("explicit reference is confident", r.kind === "confident" && formatRef(r.ref) === "Romans 8:28", JSON.stringify(r));
r = await plain.analyze("Psalm 23", {});
check("chapter-only is a suggestion, never auto", r.kind === "suggest" && r.note === "chapter_only");
r = await plain.analyze("for God so loved the world that he gave his only begotten Son", {});
check("exact quotation John 3:16 confident (local)", r.kind === "confident" && formatRef(r.ref) === "John 3:16" && r.source === "local", JSON.stringify(r));
r = await plain.analyze("the Lord is my shepherd I shall not want", {});
check("exact quotation Psalm 23:1 confident (local)", r.kind === "confident" && formatRef(r.ref) === "Psalm 23:1", JSON.stringify(r));
r = await plain.analyze("be still and know", {});
check("partial quotation is at most a suggestion", r.kind === "suggest" && formatRef(r.ref) === "Psalm 46:10", JSON.stringify(r));
r = await plain.analyze("good morning everyone please welcome our guests and take your seats", {});
check("unrelated talk gives nothing", r.kind === "none", JSON.stringify(r));
r = await plain.analyze("we are going to take an offering today", {});
check("announcement gives nothing", r.kind === "none", JSON.stringify(r));
r = await plain.analyze("and look at verse sixteen", { currentRef: { b: 42, c: 3, v: 1 } });
check("verse-only uses current chapter as suggestion", r.kind === "suggest" && formatRef(r.ref) === "John 3:16");

console.log("Matcher (AI, mocked)");
let ai = new MockAI(async () => ({ matches: [{ book: "Psalms", chapter: 23, verse: 1, confidence: 0.95 }] }));
let m = mk(ai);
r = await m.analyze("God is my shepherd and I will never be in need", { allowAI: true });
check("AI paraphrase verified and used", ai.calls === 1 && r.kind === "confident" && formatRef(r.ref) === "Psalm 23:1" && r.source === "ai", JSON.stringify(r));

ai = new MockAI(async () => ({ matches: [{ book: "Hezekiah", chapter: 3, verse: 4, confidence: 0.99 }] }));
m = mk(ai);
r = await m.analyze("the Lord God is my shepherd and my provider and my strength", { allowAI: true });
check("invented book is discarded", r.kind !== "confident" || r.source !== "ai", JSON.stringify(r));

ai = new MockAI(async () => ({ matches: [{ book: "John", chapter: 99, verse: 1, confidence: 0.99 }] }));
m = mk(ai);
r = await m.analyze("the Lord God is my shepherd and my provider and my strength", { allowAI: true });
check("non-existent chapter is discarded", r.source !== "ai", JSON.stringify(r));

ai = new MockAI(async () => ({ matches: [{ book: "Matthew", chapter: 18, verse: 22, confidence: 0.6 }] }));
m = mk(ai);
r = await m.analyze("Jesus said forgive your brother again and again without ever counting", { allowAI: true });
check("low AI confidence is only a suggestion", r.kind === "suggest" && r.source === "ai", JSON.stringify(r));

ai = new MockAI(async () => ({ matches: [] }));
m = mk(ai);
await m.analyze("we are going to take an offering today", { allowAI: true });
check("irrelevant text does not spend an AI request", ai.calls === 0);

ai = new MockAI(async () => { throw new AIError("quota", "429", { retryAfterMs: 60000 }); });
m = mk(ai);
r = await m.analyze("the Lord God is my shepherd and my provider and my strength", { allowAI: true });
check("quota error pauses AI and falls back to local", m.aiStatus().state === "paused" && r.kind !== "confident");
const before = ai.calls;
m.advance(3000);
await m.analyze("the Lord God is my shepherd and my provider and my strength", { allowAI: true });
check("no AI calls while paused", ai.calls === before);
m.advance(70000);
check("AI resumes after the pause", m.aiStatus().state === "ready");

ai = new MockAI(async () => ({ matches: [] }));
m = mk(ai, { aiMinIntervalMs: 2500, aiMaxPerMinute: 3 });
for (let i = 0; i < 6; i++) { await m.analyze("the Lord God is my shepherd and my provider and my strength " + i, { allowAI: true }); m.advance(2600); }
check("per-minute cap enforced", ai.calls <= 3, `calls=${ai.calls}`);

ai = new MockAI(async () => { throw new AIError("network", "offline"); });
m = mk(ai);
r = await m.analyze("the Lord God is my shepherd and my provider and my strength", { allowAI: true });
check("network failure does not throw", r && m.aiStatus().state === "paused");

console.log("AI response parsing");
check("fenced JSON parsed", parseMatches('```json\n{"matches":[{"book":"John","chapter":3,"verse":16,"confidence":0.9}]}\n```').length === 1);
let threw = false; try { parseMatches("sorry I cannot"); } catch { threw = true; }
check("non-JSON rejected", threw);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
