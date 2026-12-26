# Deployment: where every key lives

**Rule: no API key is ever typed into the website or the app, and none is committed to the repo.**

| Thing | Where it lives | Who can read it |
|---|---|---|
| Deepgram key, Gemini / Groq / OpenRouter / DeepSeek keys | **GitHub Actions secrets**, copied by the deploy workflow into the backend host's runtime secrets | The backend process only |
| Supabase database URL | GitHub secret `DATABASE_URL` -> backend host | The backend process only |
| Django `SECRET_KEY` | GitHub secret -> backend host | The backend process only |
| Backend public URL (`API_URL`) | GitHub **variable** (not secret; it is a public address) | Anyone |
| What the browser gets | A user login token, and a speech token that expires in about 2 minutes | The signed-in user |

**Important:** GitHub Secrets can only be read by GitHub Actions while a workflow runs. They are not available to a running website. That is why the keys are copied to the backend host at deploy time: the backend (Django) holds them, and the browser only ever talks to the backend.

## One-time setup

### 1. Supabase (database)
1. Create a project at supabase.com. Save the database password.
2. Project Settings > Database > Connection string > **Transaction pooler**. Copy it. This is `DATABASE_URL` (`postgresql://postgres.xxxx:PASSWORD@...pooler.supabase.com:6543/postgres`).
3. After the first deploy has created the tables, open SQL Editor and run `supabase/enable_rls.sql`. This stops anyone reading your tables through Supabase's public REST API. Run it again whenever you add tables.

### 2. Backend host (Fly.io)
1. Install `flyctl`, then `fly apps create <your-unique-name>`; put that name in `backend/fly.toml`.
2. `fly tokens create deploy` and keep the token as `FLY_API_TOKEN`.

### 3. GitHub repository
Settings > Secrets and variables > Actions.

**Secrets**
- `FLY_API_TOKEN`
- `SECRET_KEY` (generate: `python -c "import secrets;print(secrets.token_urlsafe(64))"`)
- `DATABASE_URL`
- `DEEPGRAM_API_KEY`
- `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `DEEPSEEK_API_KEY`: add only the ones you use; a provider with no key is skipped automatically

**Variables**
- `ALLOWED_HOSTS` e.g. `scriptureai-api.fly.dev`
- `CORS_ALLOWED_ORIGINS` e.g. `https://<you>.github.io` (the origin only: no path, no trailing slash)
- `API_URL` e.g. `https://scriptureai-api.fly.dev`

Settings > Pages > Source: **GitHub Actions**.

### 4. Deploy
Push to `main`. Three workflows run:
- **CI**: backend tests, React build, engine tests, and a scan that fails if a key-like string is committed.
- **Deploy backend**: tests, copies the secrets to Fly, deploys. Migrations and seeding run on start.
- **Deploy site and app**: marketing site at the root, React app at `/console/`.

### 5. First admin and AI switch-on
```
fly ssh console -C "python manage.py createsuperuser"
```
Open `https://<backend>/admin/`:
- **Provider configs**: pick the model for each, set priority, enable/disable. The "Key" column says whether the secret was found. Use "Send a test request".
- **Plans**: set limits and whether a plan includes AI, sermon context and live listening. Free has no AI and no listening on purpose, so it cannot cost you money.
- **Subscriptions**: move a user onto a plan.

## Changing a key or provider later (no code change)
- **Rotate a key:** edit the GitHub secret, then run "Deploy backend" (Actions tab > Run workflow). The new key is live after the deploy.
- **Switch provider or model, or change fallback order:** Django admin > Provider configs. Takes effect immediately.
- **Add a new provider:** add its secret in GitHub and add its name to the `for name in ...` line and the `env:` block in `deploy-backend.yml` (once), then add a Provider config row in the admin that names it.

## Local development
```
cd backend && cp .env.example .env     # fill in only what you need; DEBUG=1 uses local SQLite
python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt
export $(grep -v '^#' .env | xargs) && python manage.py migrate && python manage.py seed_plans && python manage.py seed_providers
python manage.py createsuperuser && python manage.py runserver
# second terminal
cd frontend && npm install && npm run dev
```

## Not verified
Written and unit-tested, but **never run against real services**: the Fly and Pages workflows, the Supabase connection, the Deepgram token endpoint (`/v1/auth/grant`) and the browser's use of that token, and every AI provider. Check each of them on first deploy; the README lists a test order.
