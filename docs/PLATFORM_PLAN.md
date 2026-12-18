# ScriptureAI platform plan: React + Django

Scope: ScriptureAI only. (The products/vendors search and image generation ideas belong to a different project and are not part of this plan.)

## 1. Recommendation in one paragraph

Keep **speech and verse matching in the browser**, move **every paid or secret thing to Django**. The browser already does the expensive-to-run work for free: reference parsing, Bible search over 31,102 verses, read-along prediction. Django owns accounts, plans, quotas, provider API keys and the AI calls. The React app is the operator console; the projector window stays a tiny static page. There is **no free AI assistant**: AI calls (paraphrase matching, sermon-context suggestions) exist only inside a plan. Local matching, manual search, read-along and projection work on every account, because they cost nothing to run.

## 2. What is free and what is in a plan

| Capability | Free account | Basic | Pro |
|---|---|---|---|
| Console, projector, manual search, Auto/Preview | yes | yes | yes |
| Spoken-reference parsing, local quote search | yes | yes | yes |
| Read-along (next verse before it is recited) | yes | yes | yes |
| AI paraphrase matching | no | yes, daily limit | higher limit |
| Sermon-context suggestions | no | yes, shares the limit | higher limit, priority |
| Bring your own AI key (BYOK) | optional, see below | optional | optional |
| Multiple operators / churches | no | 1 church | multi-church |

The numbers (daily requests, price) are **placeholders in the database**, edited from the admin dashboard. No pricing is proposed here because provider costs and your market are not yet known.

Free accounts are a deliberate choice: the free part is zero-marginal-cost, so it can never be abused into a bill. If you later want a taster of AI, add a small trial allowance as a plan row, not as code.

## 3. Architecture

```
Browser (React console)                 Browser (projector.html)
  mic ► Deepgram (user's/own key*)        BroadcastChannel ◄── console
  engine: refparser, search, follow
  AI needed? ──► POST /api/v1/identify ┐
                 POST /api/v1/context  │  Bearer token
                                       ▼
                         Django + DRF (this repo: backend/)
                         ├─ accounts / token auth
                         ├─ plans, subscriptions, daily usage + quota
                         ├─ ProviderConfig (admin-managed, keys encrypted)
                         ├─ AI service: adapters + fallback order
                         └─ Postgres (SQLite in dev)
                                       ▼
                         Gemini / Groq / OpenRouter / DeepSeek / any OpenAI-compatible
```

\* **Speech keys.** Deepgram currently needs a key in the browser. For a managed service you mint a short-lived Deepgram token on the server and give that to the browser (Deepgram supports temporary keys; check current docs). The skeleton leaves this as an endpoint stub (`/api/v1/speech-token`) that returns 501 until you add a Deepgram key in the admin and implement the call. Until then, speech stays BYOK in the browser.

### Why this split
- **Latency and cost:** most matches never leave the browser.
- **Security:** provider keys never reach the browser or GitHub. The browser only holds a revocable user token.
- **Flexibility:** changing providers, models or keys is a database edit, not a deploy.

## 4. Changing the API key or provider without touching code

Django admin (the "dashboard") has a **Provider configs** table:

| Field | Meaning |
|---|---|
| name, kind | display name; `gemini` or `openai_compatible` (covers Groq, OpenRouter, DeepSeek, custom) |
| base_url, model | endpoint and model, editable any time |
| api_key | write-only in the admin, stored **encrypted** (Fernet), never shown again |
| priority | lower number is tried first; failures fall through to the next enabled provider |
| enabled | switch a provider off instantly |
| plans | which plans may use it (e.g. cheap model for Basic, stronger for Pro) |

Rotating a key = open the row, paste the new key, save. The next request uses it. A key can also come from an environment variable (`env_key_name`) if you prefer secrets in the host's secret store instead of the database.

The encryption key itself (`FIELD_ENCRYPTION_KEY`) lives only in the server environment. Losing it makes stored provider keys unreadable, so back it up separately.

## 5. Quotas and metering

- `UsageDay(user, date, kind, count)` is incremented in a transaction **before** the provider call and rolled back if the provider call fails, so failures are not billed to the user.
- `Plan.daily_ai_requests` (0 = no AI). Over the limit returns `429` with `Retry-After` set to the next midnight UTC and `{"error":"quota"}`. The existing browser matcher already treats 429 as "pause AI, keep matching locally", so the UI degrades gracefully.
- Every call also writes an `AIRequestLog` row (provider, latency, success, token counts if the provider returns them). That is your cost and accuracy dashboard.
- Payments: **not implemented**. `Subscription` is a plain table you set in the admin. Stripe (or a local mobile-money provider; check what works in Uganda) plugs in later by creating/updating `Subscription` rows from webhooks.

## 6. Making the AI itself better (what I would do, in order)

1. **Measure first.** Record real sermons (with permission), label the verses by hand, and replay them through the engine. The log table above gives you the numbers. Do not tune blind.
2. **Embeddings for meaning.** Precompute one vector per verse offline, store them in Postgres with `pgvector` (or a static file), embed the last ~30 spoken words at request time, and return the nearest verses as candidates to the LLM. This is the "semantic matching" step from the original brief, and it is what makes "God will provide everything I need" find Philippians 4:19 without guessing. Compare a hosted embedding API against an open model on your labelled set before choosing.
3. **Sermon memory on the server.** Keep a short rolling summary per live session (topic, passages already read) so "upcoming" predictions improve and repeats are avoided. Store it in the session row, expire after the service.
4. **Predict the next passage.** Preachers usually announce a passage a few seconds before reading it, or continue a chapter. The read-along already handles continuation; add "last N passages in this sermon" to the context prompt for the rest.
5. **Cache.** Identical or near-identical context windows hit a small cache (Redis later) before the provider.
6. **Do not train your own model yet.** Collect labelled data through operator corrections (accept/dismiss/manual search are all signals) and revisit when you have thousands of examples.

## 7. Migration path from the current prototype

The static prototype stays as the public demo. The engine code (`bible`, `matcher`, `follow`, `context`) is plain JavaScript and is **copied unchanged** into the React app. `BackendProvider` already speaks to `/v1/identify` and `/v1/context`; the skeleton's API is built to that exact contract, so the matcher does not change.

| Step | Result |
|---|---|
| 1 | Run Django locally, create a plan and a provider config in the admin |
| 2 | Log in from the React app, get a token, AI calls go through Django |
| 3 | Move Deepgram to server-issued temporary keys |
| 4 | Deploy (below) |
| 5 | Payments, then embeddings, then multi-church |

## 8. Deployment sketch (untested here)

- Backend: any host that runs Python and Postgres (Render, Railway, Fly.io, a VPS). Gunicorn behind HTTPS. Set `DEBUG=0`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS` to your site only, `FIELD_ENCRYPTION_KEY`, `SECRET_KEY`, `DATABASE_URL`-style Postgres settings.
- Frontend: static build of the React app on any static host or the same server.
- Custom domain: `app.your-domain` (React), `api.your-domain` (Django).
- Backups: nightly Postgres dump, and the encryption key stored separately.

## 9. Security checklist

- Provider keys: encrypted at rest, never returned by any API, never logged.
- Tokens: revocable per user in the admin; rotate on password change.
- CORS: explicit origin list, no wildcard.
- Throttling: per-user and per-IP DRF throttles on auth and AI endpoints.
- Input size: transcript context is clipped (2,000 characters) before it reaches a provider, so a client cannot run up your bill with giant payloads.
- Prompt injection: the model only returns references that the browser re-verifies against the Bible; the sermon text can never cause text to be displayed other than Bible text.
- Privacy: transcripts are **not stored** by default. Only metadata is logged. Tell users this in the privacy policy, and check each provider's data terms.
- Licensing: only KJV (public domain) is bundled. NKJV, NIV and others need written permission before commercial use.

## 10. Known gaps in the skeleton

Not built: payments, email verification and password reset, Deepgram temporary keys, embeddings, Redis, multi-church membership, React tests, production hardening, CI. Each is a normal next step, listed in the roadmap above.
