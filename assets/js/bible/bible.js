// Bible data model: books, aliases, verse lookup and navigation.
// A "ref" is { b: 0-based book index, c: chapter (1-based), v: verse (1-based), vEnd?: number }.

export const BOOK_NAMES = [
  "Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges", "Ruth",
  "1 Samuel", "2 Samuel", "1 Kings", "2 Kings", "1 Chronicles", "2 Chronicles", "Ezra",
  "Nehemiah", "Esther", "Job", "Psalms", "Proverbs", "Ecclesiastes", "Song of Solomon",
  "Isaiah", "Jeremiah", "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos",
  "Obadiah", "Jonah", "Micah", "Nahum", "Habakkuk", "Zephaniah", "Haggai", "Zechariah",
  "Malachi", "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians",
  "2 Corinthians", "Galatians", "Ephesians", "Philippians", "Colossians", "1 Thessalonians",
  "2 Thessalonians", "1 Timothy", "2 Timothy", "Titus", "Philemon", "Hebrews", "James",
  "1 Peter", "2 Peter", "1 John", "2 John", "3 John", "Jude", "Revelation",
];

// alias (lowercase, space separated) -> book index
export const BOOK_ALIASES = new Map();
BOOK_NAMES.forEach((n, i) => BOOK_ALIASES.set(n.toLowerCase(), i));
[
  ["psalm", 18], ["psalms", 18], ["song of songs", 21], ["songs of solomon", 21],
  ["song of solomon", 21], ["revelations", 65], ["the revelation", 65],
  ["ecclesiastes", 20], ["philippians", 49], ["acts of the apostles", 43],
].forEach(([a, i]) => BOOK_ALIASES.set(a, i));

export function bookIndex(name) {
  if (typeof name !== "string") return -1;
  const key = name.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return BOOK_ALIASES.has(key) ? BOOK_ALIASES.get(key) : -1;
}

export function displayBook(b) {
  return b === 18 ? "Psalm" : BOOK_NAMES[b];
}

export function formatRef(ref) {
  const end = ref.vEnd && ref.vEnd > ref.v ? `\u2013${ref.vEnd}` : "";
  return `${displayBook(ref.b)} ${ref.c}:${ref.v}${end}`;
}

export function refKey(ref) {
  return `${ref.b}:${ref.c}:${ref.v}:${ref.vEnd || ref.v}`;
}

export class Bible {
  /** @param {{id:string,label:string,chapters:string[][][]}} data  chapters[book][chapter][verse] */
  constructor({ id, label, chapters, license = "" }) {
    this.id = id;
    this.label = label;
    this.license = license;
    this.chapters = chapters;
  }

  chapterCount(b) {
    return this.chapters[b] ? this.chapters[b].length : 0;
  }

  verseCount(b, c) {
    const ch = this.chapters[b] && this.chapters[b][c - 1];
    return ch ? ch.length : 0;
  }

  verse(b, c, v) {
    const ch = this.chapters[b] && this.chapters[b][c - 1];
    return ch && ch[v - 1] ? ch[v - 1] : null;
  }

  exists(ref) {
    if (!ref || !Number.isInteger(ref.b) || !Number.isInteger(ref.c) || !Number.isInteger(ref.v)) return false;
    if (ref.v < 1 || ref.c < 1) return false;
    if (this.verse(ref.b, ref.c, ref.v) == null) return false;
    if (ref.vEnd && this.verse(ref.b, ref.c, ref.vEnd) == null) return false;
    return true;
  }

  /** Text for a verse or a verse range inside one chapter. */
  text(ref) {
    if (!this.exists(ref)) return null;
    const end = ref.vEnd && ref.vEnd > ref.v ? ref.vEnd : ref.v;
    const parts = [];
    for (let v = ref.v; v <= end; v++) parts.push(this.verse(ref.b, ref.c, v));
    return parts.join(" ");
  }

  /** Next / previous single verse, crossing chapter and book boundaries. */
  step(ref, dir) {
    let { b, c, v } = ref;
    v += dir;
    if (v < 1) {
      c -= 1;
      if (c < 1) {
        b -= 1;
        if (b < 0) return null;
        c = this.chapterCount(b);
      }
      v = this.verseCount(b, c);
    } else if (v > this.verseCount(b, c)) {
      c += 1;
      v = 1;
      if (c > this.chapterCount(b)) {
        b += 1;
        if (b >= this.chapters.length) return null;
        c = 1;
      }
    }
    return { b, c, v };
  }

  *allVerses() {
    for (let b = 0; b < this.chapters.length; b++)
      for (let c = 0; c < this.chapters[b].length; c++)
        for (let v = 0; v < this.chapters[b][c].length; v++)
          yield { b, c: c + 1, v: v + 1, text: this.chapters[b][c][v] };
  }
}

/** Translations the app knows how to load. Add entries here (and a data file) to install more. */
export const TRANSLATION_MANIFEST = [
  {
    id: "KJV",
    label: "King James Version",
    file: "assets/data/kjv.json",
    language: "en",
    license: "Public domain",
  },
];

export async function loadTranslation(entry, base = "") {
  const res = await fetch(base + entry.file);
  if (!res.ok) throw new Error(`Could not load ${entry.id} (${res.status})`);
  const chapters = await res.json();
  return new Bible({ id: entry.id, label: entry.label, chapters, license: entry.license });
}
