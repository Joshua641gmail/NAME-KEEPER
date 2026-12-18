# API design

## Provider contract (browser side)
See `assets/js/ai/provider.js`. Add a provider by subclassing `AIProvider` and registering it in `app.js` (`buildProvider`).

## Backend contract (future managed service)
`BackendProvider` expects:

`GET  {endpoint}/v1/health` → `200`

`POST {endpoint}/v1/identify`
```json
{ "context": "…last ~35 spoken words…", "candidates": [{"ref": "Psalms 23:1", "text": "…"}] }
```
→ `200`
```json
{ "matches": [{ "book": "Psalms", "chapter": 23, "verse": 1, "verseEnd": null, "confidence": 0.93 }] }
```
Errors: `401/403` bad or expired token, `429` quota (send `Retry-After` seconds), other codes are treated as transient.
The browser re-verifies every reference against its own Bible, so the backend never needs to return verse text.

`POST {endpoint}/v1/context`
```json
{ "context": "…~180 words…", "recent": "…last ~30 words…", "onScreen": "Psalms 23:1", "avoid": ["John 3:16"] }
```
→ `200` `{ "matches": [{ "book": "1 Peter", "chapter": 5, "verse": 7, "confidence": 0.9, "timing": "now", "reason": "short why" }] }` (`timing` is `now` or `upcoming`).

## Deploying it independently (example: Cloudflare Workers)
The backend is a separate project and not a dependency of the frontend. A Worker would: check the user token, look up the plan's quota (KV or D1),
call the chosen model with a secret stored via `wrangler secret put`, and reply in the shape above. Restrict CORS to your site origin
(`Access-Control-Allow-Origin: https://your-domain`), never `*`. This design is **untested**; verify current Workers AI model names, limits and pricing before building.

## Semantic search (planned)
Precompute an embedding for every verse offline, ship the vectors as a static file (or store in a vector index), embed the spoken window at runtime, and return the nearest verses as extra `candidates`. `findSimilarVerses()` is the reserved hook.
