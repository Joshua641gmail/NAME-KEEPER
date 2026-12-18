# ScriptureAI

Product website at the site root (`index.html`). The working prototype lives in `app/` and is where the website's demo buttons lead (`app/?demo=1` plays a sample sermon with no keys).

Live Scripture projection for churches. ScriptureAI listens to the sermon, works out which verse the preacher is
quoting, paraphrasing or citing, checks it against a local Bible database, and puts the real verse text on the projector.

Static site (HTML, CSS, vanilla JS modules). No build step. Runs on GitHub Pages.

## What is in v0.1

- **Operator console** (`app/index.html`): live transcript, mode switch (Auto / Preview), detected-verse queue with confidence, manual verse search, prev/next verse, history, settings.
- **Projector window** (`app/projector.html`): separate window for the second screen. Lower-third or full-screen layout, dark / black / green-screen / transparent backgrounds, auto-fitting text. Double-click or press `F` for full screen.
- **Hybrid matching** (`assets/js/matcher.js`):
  1. spoken or typed references ("Romans eight twenty eight", "first John four four")
  2. local text search over the whole Bible (free, instant, no AI)
  3. optional AI helper for paraphrases, only when the first two are not confident, rate limited
  4. every result verified against the Bible database; only database text is ever shown
- **Read-along** (`assets/js/follow.js`): hears how far the preacher has read the verse on screen and shows the next verse just before it is read (or queues it, per setting). Stops at chapter end.
- **Sermon context** (`assets/js/context.js`, `matcher.suggestFromContext`): the AI helper reads a longer window of the sermon and suggests verses that fit the point being made ("fits now") or that it is heading towards ("likely next"). Suggest by default; Auto is experimental. Every reference is verified.
- **Sample sermon** (`assets/js/demo.js`): simulated speech and a scripted AI for demos.
- **Swappable AI providers** (`assets/js/ai/`): Gemini, Groq, OpenRouter, DeepSeek, any OpenAI-compatible API, or your own backend.
- **Speech**: Deepgram streaming with keep-alive and automatic reconnect.

## Quick start (local)

Browsers block ES modules and `fetch` on `file://`, so serve the folder:

```bash
cd scriptureai
python3 -m http.server 8000      # or: npx serve .
```

Open http://localhost:8000 for the website and http://localhost:8000/app/ for the app, then **Settings → Services** and paste a Deepgram key. Press **Start listening**.
Click **Open projector** and drag that window to the projector screen.

No microphone handy? Open the browser console and type `scriptureai.feed("for God so loved the world that he gave his only begotten Son")`.

## Deploy to GitHub Pages

1. Create a repository on GitHub (e.g. `scriptureai`). Public is simplest; Pages on private repos needs a paid plan.
2. Upload the contents of this folder (the files must be at the repository root, including the hidden `.nojekyll`). With git:
   ```bash
   git init && git add . && git commit -m "ScriptureAI v0.1"
   git branch -M main
   git remote add origin https://github.com/<you>/scriptureai.git
   git push -u origin main
   ```
3. Repository **Settings → Pages → Build and deployment → Source: Deploy from a branch**, branch `main`, folder `/ (root)`, Save.
4. After a minute the site is at `https://<you>.github.io/scriptureai/`. HTTPS is required for microphone access and GitHub Pages provides it.
5. Custom domain later: Settings → Pages → Custom domain, plus a DNS record at your registrar.

## Required services

| Service | Needed for | Required? |
|---|---|---|
| Deepgram | speech-to-text | Yes, for live listening |
| An AI provider (Gemini, Groq, …) | paraphrase matching | No. Local matching works without it |

Check each provider's current free-tier limits and commercial terms yourself. Nothing here assumes a permanent free allowance.

## Configuration strategy

There is no config file with secrets, by design. Keys are typed into **Settings** and kept in `sessionStorage`
(forgotten when the tab closes) unless you tick **Remember keys on this device**. Non-secret preferences use `localStorage`.
See [docs/SECURITY.md](docs/SECURITY.md) for exactly what that does and does not protect.

## Tests

```bash
for f in tests/*.test.mjs; do node $f; done   # Node 18+, no dependencies
```
Manual and church-environment test plan: [tests/test-cases.md](tests/test-cases.md).

## Bible translations and licensing

Only the **King James Version** (public domain) is bundled. NKJV and NIV from the prototype were removed because
the old approach asked an AI to recite the text from memory (unverified, possibly altered) and both are licensed.
To add a translation, obtain it with permission, convert it to `chapters[book][chapter][verse]` JSON (see `assets/data/kjv.json`),
and add an entry to `TRANSLATION_MANIFEST` in `assets/js/bible/bible.js`. Verse numbering must match the KJV/Protestant canon.

## Known limitations

- English only. The prototype's Russian mic mode was dropped: matching needs a Russian Bible and Russian book names.
- Local search is strongest on KJV wording. Modern paraphrases rely on the AI helper. Embedding-based semantic search is designed for but **not yet built** ([roadmap](docs/DEVELOPMENT_ROADMAP.md)).
- Keys live in the browser, which is not secure for anything you cannot revoke ([SECURITY](docs/SECURITY.md)).
- The projector window and console must be in the same browser on the same computer (BroadcastChannel). Use OBS or a video capture of the projector window for remote screens.
- Browser audio capture depends on the browser; test on the exact machine used in church.
- Not yet tested with real sermon audio or live API keys. Those tests are in the test plan.

## Layout

```
index.html            product website
app/index.html        operator console (the demo)
app/projector.html    projector output
assets/css/           site.css, app.css, projector.css
assets/js/            app.js, matcher.js, speech.js, transcript.js, follow.js, context.js, demo.js, channel.js, storage.js
assets/js/ai/         provider.js (interface) gemini.js openai-compatible.js backend.js
assets/js/bible/      bible.js refparser.js search.js
assets/data/kjv.json  public-domain Bible
docs/                 architecture, roadmap, API design, security, prototype analysis
tests/                automated matcher tests, manual test plan
```
