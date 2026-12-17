# Roadmap

**v0.1 (this release)**: console + projector, hybrid matching, provider interface, Deepgram, KJV, tests, Pages deploy.

**v0.2: prove it in church**
- Record real sermons, build a labelled set of quotes, measure the numbers in tests/test-cases.md, tune thresholds.
- Add a second public-domain translation (e.g. WEB) after checking its text file against the KJV verse numbering.
- Operator-only "Hold / lock" button, song-lyric and countdown slides if requested.

**v0.3: better matching**
- Offline-computed verse embeddings + `findSimilarVerses()`; compare Cloudflare Workers AI, Gemini and open models on a test set (check current quotas first).
- Speech-to-text correction for common Bible-name mishearings.

**v0.4: backend**
- Small Worker/API implementing `docs/API_DESIGN.md`; auth, per-user quotas, usage logs. Custom domain.

**Later**: licensed translations, other languages (needs per-language Bible and book names), multi-church accounts, plans (Free/BYOK, Basic, Pro), own models.
