# Security

## Rules
- Never commit keys. `.gitignore` excludes `.env*`, `*.key`, `.dev.vars`. There is no key in this repository.
- GitHub Pages serves everything publicly. Anything in the repo, HTML or JS is readable by anyone.
- **Your own production keys must not be placed in this frontend, ever.** Use a backend (see API_DESIGN.md).

## What BYOK (bring your own key) does and does not protect
Keys typed into Settings go to `sessionStorage` (or `localStorage` if "Remember" is ticked) and are sent straight to Deepgram / the AI provider.
- Not sent to ScriptureAI or GitHub, and not in the URL (Gemini key goes in a request header).
- **Not encrypted.** Browser extensions, other people using the same profile, or any script injected into the page (XSS) could read them.
- Mitigate: use a dedicated key, set a spending cap, revoke it when finished, do not tick "Remember" on shared computers, use "Forget all saved keys".
- The page renders text with `textContent` only (no `innerHTML`), which removes the usual XSS route.

## Microphone
Needs HTTPS (or localhost) and the user's permission. If blocked, the app says how to allow it. Audio goes only to Deepgram, directly from the browser.

## CORS
Browser calls to Deepgram and Gemini work cross-origin. Other providers may block browser calls; if so use a backend. A future backend must allow only your own origin.

## Quota and failure handling
`429` pauses the AI for the provider's `Retry-After` (minimum 30 s), `401/403` pauses for 10 minutes, network errors for 10 s. Local matching keeps running throughout.

## Licensing
Only the public-domain KJV is bundled. Confirm licence terms before adding NKJV, NIV or any other translation, especially for commercial distribution.
