// Run with: node tests/context.test.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Bible, formatRef } from "../assets/js/bible/bible.js";
import { VerseSearch } from "../assets/js/bible/search.js";
import { Matcher } from "../assets/js/matcher.js";
import { SermonContext } from "../assets/js/context.js";
import { AIProvider, AIError, parseContextMatches } from "../assets/js/ai/provider.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const bible = new Bible({ id: "KJV", label: "KJV", chapters: JSON.parse(fs.readFileSync(path.join(dir, "../assets/data/kjv.json"), "utf8")) });
const search = new VerseSearch(bible);
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(c ? "  ok   " : "  FAIL ", n, c ? "" : d); };

class Mock extends AIProvider {
  constructor(h) { super(); this.h = h; this.calls = 0; }
  isConfigured() { return true; }
  async suggestForContext(i) { this.calls++; return this.h(i); }
}
const mk = (p) => { let t = 1e6; const m = new Matcher({ bible, search, getProvider: () => p, now: () => t }); m.advance = (ms) => (t += ms); return m; };

console.log("SermonContext pacing");
const sc = new SermonContext({ minNewWords: 10, minIntervalMs: 1000 });
sc.push("one two three four five", true);
check("not due with few words", !sc.due(5000));
sc.push("six seven eight nine ten eleven", true);
check("due with enough words", sc.due(5000));
sc.markAsked(5000);
check("not due right after asking", !sc.due(5100));
sc.push("a b c d e f g h i j k", true);
check("not due before interval", !sc.due(5500) && sc.due(6100));
sc.push("interim words here", false);
check("interim counts in recent only", sc.recent(3) === "interim words here" && !sc.context().includes("interim"));

console.log("Matcher.suggestFromContext");
let p = new Mock(async () => ({ matches: [
  { book: "1 Peter", chapter: 5, verse: 7, confidence: 0.9, timing: "now", reason: "casting anxiety on God" },
  { book: "Philippians", chapter: 4, verse: 6, confidence: 0.8, timing: "upcoming", reason: "likely next" },
  { book: "Hezekiah", chapter: 1, verse: 1, confidence: 0.99, timing: "now", reason: "invented" },
  { book: "John", chapter: 99, verse: 1, confidence: 0.99, timing: "now", reason: "not real" },
] }));
let m = mk(p);
let out = await m.suggestFromContext({ context: "anxiety sermon", recent: "cast your cares" });
check("verified suggestions kept, invented/invalid dropped", out.length === 2 && formatRef(out[0].ref) === "1 Peter 5:7" && out[1].timing === "upcoming", JSON.stringify(out));

p = new Mock(async () => { throw new AIError("quota", "429", { retryAfterMs: 60000 }); });
m = mk(p);
out = await m.suggestFromContext({ context: "x", recent: "y" });
check("quota error returns [] and pauses AI", out.length === 0 && m.aiStatus().state === "paused");
check("no provider returns []", (await mk(null).suggestFromContext({ context: "x", recent: "y" })).length === 0);

console.log("Parsing");
const parsed = parseContextMatches('{"matches":[{"book":"John","chapter":3,"verse":16,"confidence":2,"timing":"later","reason":"x"}]}');
check("confidence clamped, unknown timing becomes now", parsed[0].confidence === 1 && parsed[0].timing === "now");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
