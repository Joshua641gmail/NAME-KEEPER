# ScriptureAI platform (React + Django)

```
backend/    Django + DRF API: accounts, plans, quotas, admin-managed AI providers
frontend/   React (Vite) operator console, reuses the browser matching engine
site/       Static marketing site + the original no-login demo (GitHub Pages ready)
docs/PLATFORM_PLAN.md   architecture, plans, security, how to improve the AI
```

**Model:** speech and verse matching run in the browser (free). AI calls (paraphrase matching, sermon-context suggestions) run only on the server and only inside a paid plan. There is no free AI assistant. Provider keys live encrypted in the database and are managed from the Django admin: change provider, model or key there, no code change or redeploy.

## Run it locally

Backend (Python 3.11+):
```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
export DEBUG=1
python manage.py migrate
python manage.py seed_plans        # Free / Basic / Pro placeholders; edit limits in the admin
python manage.py createsuperuser
python manage.py runserver 8000
```
Open http://localhost:8000/admin/ and add a **Provider config** (kind, model, base URL, paste the API key). Give a test user the Basic plan under **Subscriptions**.

Frontend (Node 18+):
```bash
cd frontend
cp .env.example .env
npm install
npm run dev                        # http://localhost:5173
```
Register an account, then type "what the preacher says" in the box (or add a Deepgram key and use the microphone).

Tests: `cd backend && DEBUG=1 python manage.py test core` (24 tests, no network, no keys).

## What was verified
- 24 backend tests: plan gating, daily quota and Retry-After, refund on provider failure, priority fallback, keys encrypted and never returned, admin key field write-only, input clipping, no transcript storage.
- A real-browser run against a running server with a **fake local AI provider**: a Free account got local matching and made zero AI calls; after upgrading to Basic, a paraphrase matched through the server, the usage meter counted, and sermon-context suggestions appeared.

## Not verified / not built
- Never run against a real Gemini/Groq/etc. key. Use the admin action "Send a test request" to confirm each provider.
- Not built: payments, email verification and password reset, server-issued Deepgram keys (`/api/v1/speech-token` returns 501; speech is still the user's own Deepgram key), embeddings, multi-church accounts, React tests, deployment configuration, CI.
- Production needs `DEBUG=0`, `SECRET_KEY`, `FIELD_ENCRYPTION_KEY` (back it up separately: without it stored keys are unreadable), Postgres, HTTPS and an explicit `CORS_ALLOWED_ORIGINS`.
- Plan limits and prices are placeholders. Licensing for any translation other than KJV must be checked.
