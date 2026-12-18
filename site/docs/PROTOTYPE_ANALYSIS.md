# Analysis of the original `PROJECTOR AI.html`

## Speech recognition
Opens the microphone with `getUserMedia`, connects a WebSocket to Deepgram (`nova-3`, interim results, 300 ms endpointing,
a few biblical keyterms), and streams 120 ms `MediaRecorder` chunks (`audio/webm`). Each message carries a transcript with `is_final`.

## Transcript context
Final chunks are appended to `finalizedHistory`; the buffer is capped at 35 words; 12 s of silence clears it. Interim text is
appended for display only. After a match only the last 4 words are kept. (Kept in `assets/js/transcript.js`.)

## Verse identification
Every new context of 4+ words, at most one request per 2.2 s, is sent to Gemini with a prompt asking for a reference **and the verse text**.
The returned text was displayed directly.

## Problems found
- **Hallucination risk:** verse text came from the model, not a database. NKJV/NIV/Synodal wording could be wrong or altered, and those texts are licensed.
- **API cost:** the AI was called for nearly every speech update, including announcements. No local matching.
- **Keys:** stored in `localStorage` in clear text; Gemini key was put in the URL query string (logged by proxies and browsers).
- **No confidence:** every match was projected; a wrong guess replaced the verse on screen.
- **No dedupe/hold:** the same verse could be re-projected repeatedly.
- **Failure handling:** quota (429) and network errors only showed a status line; no backoff; Deepgram drops ended the session.
- **No keep-alive** on the Deepgram socket during silence.
- Single window: the projection and the control bar shared one screen, so the operator bar was visible to the audience.
- Used `onclick` globals, no structure, no tests.

## Needed for online deployment
HTTPS (Pages provides it), keys entered by the user rather than shipped, a separate projector window, CORS-safe provider calls
(Gemini accepts browser calls with a key header), and a backend path for managed AI later.
