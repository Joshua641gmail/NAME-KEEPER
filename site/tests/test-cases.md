# Test plan

Automated: `node tests/matcher.test.mjs` (no network, no keys). It covers parsing, local matching, thresholds, AI verification, quota/network handling.
Everything below is **manual and not yet run with real audio or live keys**. Fill the result columns yourself.

## Setup
Serve the site (or open the Pages URL), add a Deepgram key (and optionally an AI key), open the projector window on the second screen, set Mode to **Preview** for the first pass. No microphone? Use `scriptureai.feed("text")` in the browser console (this skips speech recognition).

## Cases
| # | Say | Expected | Auto? | Result | Latency |
|---|---|---|---|---|---|
| 1 | "The Lord is my shepherd, I shall not want." | Psalm 23:1 | yes (local) | | |
| 2 | "God will provide everything I need." | Suggestion Philippians 4:19 / Genesis 22:8; needs AI | no | | |
| 3 | "Be still and know…" | Psalm 46:10 | suggestion | | |
| 4 | Talk about forgiving "seventy times seven" | Matthew 18:22 | yes/suggest | | |
| 5 | Three verses in one paragraph | latest verse shown; the others in Detected | | | |
| 6 | "Good morning, please turn off your phones." | nothing | | | |
| 7 | "Turn with me to Romans eight twenty eight" | Romans 8:28 | yes | | |
| 8 | "Romans 28 verse 45" / "John chapter 99" | nothing (not a real verse) | | | |
| 9 | "Psalm 23" | suggestion for 23:1, never auto | | | |
| 10 | After John 3:16, "look at verse 17" | suggestion John 3:17 | | | |
| 11 | "I did a good job three years ago" | must NOT project Job 3 (at most a low suggestion) | | | |

## Measure
Accuracy (correct verse / expected), false positives per 30 min of ordinary preaching, missed references, latency from end of phrase to screen,
AI requests per 30 min (shown under Listening; the app caps at 10/min), screen replacements per sermon.

## Failure behaviour
- Unplug the network mid-sermon: status shows reconnecting, screen keeps the current verse, listening resumes when back.
- Use an invalid AI key: chip shows "AI paused: key rejected", local matching and manual search keep working.
- Exhaust a free quota (or use a key with very low limits): chip shows "AI paused: rate limit or quota reached" and recovers after the pause.
- Block the microphone: banner explains how to allow it.
- Run a full 60-minute sermon: memory stays flat, no duplicate projections of the same verse within a minute.
