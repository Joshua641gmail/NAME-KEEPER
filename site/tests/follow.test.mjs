// Run with: node tests/follow.test.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { Bible, formatRef } from "../assets/js/bible/bible.js";
import { ReadAlong } from "../assets/js/follow.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const bible = new Bible({ id: "KJV", label: "KJV", chapters: JSON.parse(fs.readFileSync(path.join(dir, "../assets/data/kjv.json"), "utf8")) });
let pass = 0, fail = 0;
const check = (n, c, d = "") => { c ? pass++ : fail++; console.log(c ? "  ok   " : "  FAIL ", n, c ? "" : d); };

const ps231 = { b: 18, c: 23, v: 1 };
const words = bible.text(ps231).split(" "); // "The LORD is my shepherd; I shall not want."

let f = new ReadAlong(bible);
f.setCurrent(ps231);
check("next verse is Psalm 23:2", formatRef(f.nextRef) === "Psalm 23:2");
check("nothing heard: no advance", !f.analyze().shouldAdvance);

f.push(words.slice(0, 4).join(" "), false);
let a = f.analyze();
check("partway: reading, no advance", a.reading && !a.shouldAdvance, JSON.stringify(a));

f.push(words.slice(0, 8).join(" "), false);
a = f.analyze();
check("80%+ read: advance before the verse ends", a.shouldAdvance && !a.nextStarted, JSON.stringify(a));

f = new ReadAlong(bible); f.setCurrent(ps231);
f.push("He maketh me to lie down in green pastures", false);
a = f.analyze();
check("next verse started: advance", a.shouldAdvance && a.nextStarted, JSON.stringify(a));

f = new ReadAlong(bible); f.setCurrent({ b: 42, c: 11, v: 35 }); // "Jesus wept." (2 words)
f.push("some words before the verse", true);
check("short verse not triggered by unrelated speech", !f.analyze().shouldAdvance);

f = new ReadAlong(bible); f.setCurrent({ b: 18, c: 23, v: 6 }); // last verse of the chapter
check("stops at end of chapter", f.nextRef === null && !f.analyze().shouldAdvance);
f = new ReadAlong(bible, { crossChapter: true }); f.setCurrent({ b: 18, c: 23, v: 6 });
check("can cross chapter when enabled", formatRef(f.nextRef) === "Psalm 24:1");

f = new ReadAlong(bible); f.setCurrent(ps231);
f.push("turn with me", true); f.setCurrent({ b: 18, c: 23, v: 2 });
check("setCurrent clears old buffer", f.heard().length === 0 && formatRef(f.nextRef) === "Psalm 23:3");

f = new ReadAlong(bible); f.setCurrent({ b: 42, c: 3, v: 16, vEnd: 17 });
check("range: next verse follows the end of the range", formatRef(f.nextRef) === "John 3:18");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
