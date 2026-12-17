import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import { Bible } from "../assets/js/bible/bible.js";
import { Follower } from "../assets/js/follow.js";
const bible = new Bible({ id: "KJV", label: "KJV", chapters: JSON.parse(fs.readFileSync(new URL("../assets/data/kjv.json", import.meta.url))) });
test("advances before the verse ends", () => {
  const f = new Follower(bible);
  f.start({ b: 18, c: 23, v: 1 });
  assert.equal(f.hear("The Lord is my", false).next, null);
  assert.equal(f.hear("The Lord is my shepherd I shall", false).next.v, 2);
});
