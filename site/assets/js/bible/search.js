// Local verse search: inverted index + longest-contiguous-run scoring.
// Finds verses that are quoted (fully or partly) in the transcript without calling any AI.

import { tokenize } from "./refparser.js";

const STOP = new Set(("a an and are as at be but by for from had has have he her him his i if in into is it its me my " +
  "no not of on or our out she so than that the their them then there these they this those to up us was we were what " +
  "when which who will with you your am do does did said say says unto upon shall").split(" "));

export function normalizeWords(text) {
  return String(text).toLowerCase().replace(/[\u2019']/g, "").match(/[a-z]+/g) || [];
}

export class VerseSearch {
  constructor(bible) {
    this.bible = bible;
    this.verses = [];
    this.tokens = [];
    this.postings = new Map();
    this.idfCache = new Map();
    for (const v of bible.allVerses()) {
      const id = this.verses.length;
      this.verses.push({ b: v.b, c: v.c, v: v.v });
      const toks = normalizeWords(v.text);
      this.tokens.push(toks);
      for (const t of new Set(toks)) {
        if (STOP.has(t)) continue;
        let list = this.postings.get(t);
        if (!list) this.postings.set(t, (list = []));
        list.push(id);
      }
    }
    this.N = this.verses.length;
  }

  idf(w) {
    let v = this.idfCache.get(w);
    if (v === undefined) {
      const df = this.postings.has(w) ? this.postings.get(w).length : 0;
      v = df === 0 ? 0 : Math.log(this.N / df);
      this.idfCache.set(w, v);
    }
    return v;
  }

  /** Longest run of consecutive words shared by query q and verse tokens t. */
  longestRun(q, t) {
    let best = { len: 0, idf: 0 };
    const prev = new Array(t.length + 1).fill(0);
    const prevIdf = new Array(t.length + 1).fill(0);
    for (let i = 1; i <= q.length; i++) {
      let diag = 0, diagIdf = 0;
      for (let j = 1; j <= t.length; j++) {
        const keepP = prev[j], keepI = prevIdf[j];
        if (q[i - 1] === t[j - 1]) {
          prev[j] = diag + 1;
          prevIdf[j] = diagIdf + (STOP.has(q[i - 1]) ? 0 : this.idf(q[i - 1]));
          if (prevIdf[j] > best.idf || (prevIdf[j] === best.idf && prev[j] > best.len)) {
            best = { len: prev[j], idf: prevIdf[j] };
          }
        } else {
          prev[j] = 0;
          prevIdf[j] = 0;
        }
        diag = keepP;
        diagIdf = keepI;
      }
    }
    return best;
  }

  /**
   * @param {string} text  spoken context (only the tail ~24 words are used)
   * @returns {{b,c,v,score,run,runWords}[]} best first
   */
  search(text, { k = 5, tail = 24 } = {}) {
    const q = normalizeWords(text).slice(-tail);
    if (q.length < 2) return [];
    const acc = new Map();
    for (const w of new Set(q)) {
      if (STOP.has(w)) continue;
      const list = this.postings.get(w);
      if (!list || list.length > 4000) continue;
      const weight = this.idf(w);
      for (const id of list) acc.set(id, (acc.get(id) || 0) + weight);
    }
    const cand = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 150);
    const results = [];
    for (const [id, bag] of cand) {
      const run = this.longestRun(q, this.tokens[id]);
      if (run.len < 2) continue;
      // run score dominates; bag-of-words overlap adds a little for paraphrased quotes
      const score = run.idf + 0.35 * bag;
      results.push({ ...this.verses[id], score, run: run.idf, runWords: run.len });
    }
    results.sort((a, b) => b.score - a.score);
    return results.slice(0, k);
  }
}

export { STOP };
