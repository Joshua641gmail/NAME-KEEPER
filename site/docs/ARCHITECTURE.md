# Architecture

```
mic ─► DeepgramStream ─► RollingTranscript ─► Matcher ─► app.js ─► BroadcastChannel ─► projector.html
                                                │
                                   ┌────────────┼──────────────┐
                              refparser     VerseSearch     AIProvider (optional)
                             (references)  (local quotes)    Gemini | OpenAI-compatible | Backend
                                   └────────────┴──────────────┘
                                          Bible.exists()  ← verification
```

## Decision flow (`matcher.js`)
1. **Reference**: `findReferences` handles digits and spoken numbers. Book + chapter + verse → confident (0.98). Chapter only → suggestion for verse 1. "verse 16" alone → suggestion in the chapter on screen.
2. **Local search**: inverted index with IDF weights over all 31,102 verses; the best of several tails of the transcript is scored by the longest shared word run plus overlap. Confidence combines score and margin over the runner-up.
3. **AI** (only if not confident, the text looks biblical, and the rate limiter allows): receives the context plus local candidates, returns `{book, chapter, verse, confidence}`. Never verse text.
4. **Verification**: every AI reference must resolve to a real verse. Agreement with a local candidate adds 0.1 confidence.
5. **Policy** (`app.js`): `confident` goes to the screen in Auto mode if the hold time has passed; everything else waits in *Detected*. A verse shown in the last 60 s or already on screen is ignored. Matched words are consumed so a stale reference cannot hide the next one.

## Why vanilla JS modules
One developer, no build step, deploys on GitHub Pages as-is. ES modules give structure without tooling. Revisit when a backend and accounts arrive.

## Projector separation
The console never draws the projection itself. It sends `{t:"show", ref, text, tr}` / `{t:"clear"}` / `{t:"config"}` over `BroadcastChannel` and mirrors the last state in `localStorage`, so a projector window opened late or reloaded recovers. The preview in the console is the real `projector.html` in an iframe.

## Provider interface (`ai/provider.js`)
`isConfigured()`, `checkAvailability()`, `identifyScripture({context, candidates})`, `findSimilarVerses()` (returns `[]` until embeddings are built). Errors are typed (`auth`, `quota`, `network`, `bad_response`) so the matcher can pause the AI and keep working locally.

## Subscription-ready seams
`BackendProvider` sends no provider key; a backend can attach a user token, enforce quotas and return `429` with `Retry-After`, which the matcher already honours. No billing code exists yet.

## Read-along and sermon context
- `follow.js` (no AI): while a verse is on screen it tracks the longest run of the verse's words in the latest speech. At 80% read, or when the first words of the next verse are heard, it asks the app to move on. While the preacher is reading, text matches are downgraded to suggestions so a stray phrase cannot replace the verse being read.
- `context.js` + `Matcher.suggestFromContext`: about 180 words of sermon memory, asked at most every 20 s and only after 22 new words. The model returns `timing: now|upcoming` and a short reason; references are verified; suggestions wait for approval unless the experimental Auto setting is on and confidence is 0.9+.
- Backend contract gains `POST /v1/context` (see API_DESIGN.md).
