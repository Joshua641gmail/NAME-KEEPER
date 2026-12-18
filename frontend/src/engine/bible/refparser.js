// Finds Scripture references in spoken or typed text.
// Handles: "John 3:16", "Romans eight twenty eight", "first John four", "Psalm 23 verse 1 to 3",
// and verse-only mentions ("verse 16") which need context from the caller.

import { BOOK_ALIASES } from "./bible.js";

const UNITS = new Map(Object.entries({
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
}));
const TENS = new Map(Object.entries({
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}));

const NUMBERED = "samuel|kings|chronicles|corinthians|thessalonians|timothy|peter|john";
const ORDINAL_RE = new RegExp(`\\b(first|1st|second|2nd|third|3rd)\\s+(${NUMBERED})\\b`, "g");
const ORDINAL_VAL = { first: "1", "1st": "1", second: "2", "2nd": "2", third: "3", "3rd": "3" };

export function tokenize(text) {
  let t = String(text).toLowerCase();
  t = t.replace(ORDINAL_RE, (_, o, b) => `${ORDINAL_VAL[o]} ${b}`);
  t = t.replace(/(\d+)\s*[:.]\s*(\d+)/g, "$1 $2"); // 3:16 -> 3 16
  t = t.replace(/(\d+)\s*[-\u2013\u2014]\s*(\d+)/g, "$1 to $2"); // 16-18 -> 16 to 18
  return t.match(/[a-z0-9]+/g) || [];
}

function parseSub100(tok, i) {
  const t = tok[i];
  if (TENS.has(t)) {
    const u = UNITS.get(tok[i + 1]);
    if (u >= 1 && u <= 9) return [TENS.get(t) + u, i + 2];
    return [TENS.get(t), i + 1];
  }
  if (UNITS.has(t)) return [UNITS.get(t), i + 1];
  return null;
}

/** Parses one number (digits or words) at tok[i]. Returns [value, nextIndex] or null. */
export function parseNumber(tok, i) {
  const t = tok[i];
  if (t === undefined) return null;
  if (/^\d+$/.test(t)) return [parseInt(t, 10), i + 1];
  if (UNITS.has(t) && tok[i + 1] === "hundred") {
    let val = UNITS.get(t) * 100;
    let j = i + 2;
    if (tok[j] === "and") j++;
    const r = parseSub100(tok, j);
    if (r) { val += r[0]; j = r[1]; }
    return [val, j];
  }
  return parseSub100(tok, i);
}

function matchBookAt(tok, i) {
  for (const n of [3, 2, 1]) {
    if (i + n > tok.length) continue;
    const key = tok.slice(i, i + n).join(" ");
    if (BOOK_ALIASES.has(key)) return { b: BOOK_ALIASES.get(key), len: n };
  }
  return null;
}

const SKIP_CHAPTER = new Set(["chapter", "chapters"]);
const SKIP_VERSE = new Set(["verse", "verses", "vs", "v"]);
const RANGE = new Set(["to", "through", "thru"]);

/**
 * @returns {{b:number,c:number,v:number|null,vEnd:number|null,index:number}[]}
 *   v === null means a chapter-only mention ("Psalm 23").
 */
export function findReferences(text) {
  const tok = tokenize(text);
  const out = [];
  for (let i = 0; i < tok.length; i++) {
    const book = matchBookAt(tok, i);
    if (!book) continue;
    let j = i + book.len;
    if (SKIP_CHAPTER.has(tok[j])) j++;
    const ch = parseNumber(tok, j);
    if (!ch) continue; // a bare book name ("mark my words") is not a reference
    const chapter = ch[0];
    j = ch[1];
    let verse = null;
    let vEnd = null;
    let k = j;
    if (SKIP_VERSE.has(tok[k])) k++;
    const vr = parseNumber(tok, k);
    // A bare number after the chapter is only a verse if it was spoken with "verse" or directly follows
    if (vr && (k > j || true)) {
      verse = vr[0];
      k = vr[1];
      if (RANGE.has(tok[k])) {
        const e = parseNumber(tok, k + 1);
        if (e && e[0] > verse) { vEnd = e[0]; k = e[1]; }
      }
      j = k;
    }
    out.push({ b: book.b, c: chapter, v: verse, vEnd, index: i });
    i = Math.max(i, j - 1);
  }
  return out;
}

/** "verse 16" / "verses 16 to 18" without a book; the caller supplies the book and chapter. */
export function findVerseOnly(text) {
  const tok = tokenize(text);
  for (let i = tok.length - 1; i >= 0; i--) {
    if (!SKIP_VERSE.has(tok[i]) || tok[i] === "v") continue;
    if (i > 0 && matchBookAt(tok, i - 1)) continue;
    const n = parseNumber(tok, i + 1);
    if (!n) continue;
    let vEnd = null;
    if (RANGE.has(tok[n[1]])) {
      const e = parseNumber(tok, n[1] + 1);
      if (e && e[0] > n[0]) vEnd = e[0];
    }
    return { v: n[0], vEnd };
  }
  return null;
}
