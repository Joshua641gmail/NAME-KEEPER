import { Bible } from "./engine/bible/bible.js";

let cached = null;
export async function loadBible() {
  if (cached) return cached;
  const res = await fetch(`${import.meta.env.BASE_URL}data/kjv.json`);
  if (!res.ok) throw new Error(`Could not load the Bible data (${res.status})`);
  cached = new Bible({ id: "KJV", label: "King James Version", chapters: await res.json(), license: "Public domain" });
  return cached;
}
