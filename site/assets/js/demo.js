// Sample sermon: simulated speech and a scripted "AI", so the product can be demonstrated with no microphone and no keys.
import { AIProvider } from "./ai/provider.js";
import { formatRef } from "./bible/bible.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class DemoProvider extends AIProvider {
  constructor() {
    super();
    this.id = "demo";
    this.label = "Sample AI (simulated)";
    this.requiresKey = false;
  }
  isConfigured() { return true; }
  async checkAvailability() { return { ok: true, message: "Simulated" }; }

  async identifyScripture({ context }) {
    await sleep(300);
    if (/darkest valley/i.test(context)) return { matches: [{ book: "Psalms", chapter: 23, verse: 4, confidence: 0.93 }] };
    return { matches: [] };
  }

  async suggestForContext({ recent }) {
    await sleep(400);
    if (/anxious|worry|worrying|worries/i.test(recent)) {
      return {
        matches: [
          { book: "1 Peter", chapter: 5, verse: 7, confidence: 0.9, timing: "now", reason: "Preacher is speaking about handing worries to God" },
          { book: "Philippians", chapter: 4, verse: 6, confidence: 0.82, timing: "upcoming", reason: "Sermon is building towards prayer over anxiety" },
        ],
      };
    }
    return { matches: [] };
  }
}

/**
 * @param {{feed:(text:string,isFinal:boolean)=>void, bible:any, cancelled:()=>boolean, note:(t:string)=>void}} api
 */
export async function runSampleSermon({ feed, bible, cancelled, note }) {
  const say = async (text, pause = 1800) => {
    const words = text.split(" ");
    for (let i = 3; i <= words.length; i += 3) {
      if (cancelled()) return false;
      feed(words.slice(0, i).join(" "), false);
      await sleep(420);
    }
    feed(text, true);
    await sleep(pause);
    return !cancelled();
  };
  const read = async (ref) => {
    const words = bible.text(ref).split(" ");
    for (let i = 1; i <= words.length; i++) {
      if (cancelled()) return false;
      feed(words.slice(0, i).join(" "), i === words.length);
      await sleep(330);
    }
    return !cancelled();
  };

  const steps = [
    () => { note("1/5  Ordinary preaching: nothing is projected."); return say("Good morning church. Today we are talking about trusting God in hard seasons."); },
    () => { note("2/5  A spoken reference is understood and the verse appears."); return say("Turn with me to Psalm twenty three verse one."); },
    () => { note("3/5  Read-along: as the preacher reads, the screen moves to the next verse before he says it."); return read({ b: 18, c: 23, v: 1 }); },
    () => read({ b: 18, c: 23, v: 2 }),
    () => { note("4/5  A paraphrase, matched by AI and verified against the Bible."); return say("Even when you walk through the darkest valley, you do not need to be afraid, because He is with you.", 2500); },
    () => { note("5/5  Sermon context: verses that fit the point being made, and the one it is heading towards."); return say("Friends, many of us are anxious tonight. We lie awake worrying about bills, about our children, about tomorrow.", 500); },
    () => say("But the Bible tells us we can hand every worry over to God, because He cares for us.", 3500),
  ];
  for (const step of steps) {
    if (!(await step())) return false;
  }
  note("Sample finished. Try the search box, or add keys in Settings and press Start listening.");
  return true;
}

export { formatRef };
