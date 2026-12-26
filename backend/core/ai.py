"""Server-side AI calls. Mirrors the browser engine's prompts and response format.

The browser re-verifies every reference against its own Bible, so this module never returns verse text.
"""
import json
import time
import urllib.error
import urllib.request

from django.conf import settings

GEMINI_DEFAULT_BASE = "https://generativelanguage.googleapis.com/v1beta"


class ProviderError(Exception):
    """kind: auth | quota | network | bad_response | config"""

    def __init__(self, kind, message, retry_after=0):
        super().__init__(message)
        self.kind, self.message, self.retry_after = kind, message, retry_after


def http_post(url, headers, body, timeout):
    """Single network seam. Tests replace this. Returns (status, response_text, response_headers)."""
    req = urllib.request.Request(url, data=body.encode(), headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 (URL comes from admin-managed config)
            return r.status, r.read().decode("utf-8", "replace"), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace"), dict(e.headers or {})
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ProviderError("network", f"Network error: {e}") from e


# ---------- prompts ----------
def build_identify_prompt(context, candidates):
    hints = ""
    if candidates:
        hints = "Possible matches found by a local text search (may be wrong, may be incomplete):\n" + "\n".join(
            f"- {c['ref']}: {c['text']}" for c in candidates
        ) + "\n\n"
    return f"""You are the Scripture-identification engine of a live church projection system.
A preacher is speaking. Identify the single Bible verse (or short verse range) the speaker is quoting,
paraphrasing, or explicitly referring to in the LATEST words of this transcript. Earlier words are context only.

Transcript (speech-to-text, may contain errors):
\"\"\"{context}\"\"\"

{hints}Rules:
- Only answer when the speaker clearly quotes, paraphrases or cites a specific verse. General sermon talk,
  announcements, greetings, prayers and stories are NOT matches: return an empty list.
- Never invent a reference. If unsure, lower the confidence or return an empty list.
- Use standard book names (e.g. "Psalms", "1 Corinthians", "Song of Solomon"). Do NOT output verse text.
- confidence is 0 to 1: 0.9+ means you are certain; below 0.5 means a guess.
- Return at most 3 matches, best first.

Reply with JSON only, exactly this shape:
{{"matches":[{{"book":"Psalms","chapter":23,"verse":1,"verseEnd":null,"confidence":0.95}}]}}"""


def build_context_prompt(context, recent, on_screen, avoid):
    screen = f"Currently on screen: {on_screen}\n" if on_screen else ""
    skip = f"Do NOT suggest these again: {', '.join(avoid)}\n" if avoid else ""
    return f"""You assist the operator of a church projection screen. Read this sermon transcript (speech-to-text, may contain errors).

Full recent transcript:
\"\"\"{context}\"\"\"

The preacher's latest words:
\"\"\"{recent}\"\"\"

{screen}{skip}
Decide which Bible verses (if any) genuinely fit the point the preacher is making. Do not match on a single shared word; the verse must support the idea being argued, in line with the sermon's theme and flow.
- timing "now": the preacher's latest words are making the point this verse supports, so it is relevant on screen right now.
- timing "upcoming": the sermon is clearly building towards this verse and the preacher will probably turn to it soon.
- Prefer verses the preacher is quoting, paraphrasing or about to read. Never invent references.
- If nothing fits well, return an empty list. Announcements, greetings, prayers, jokes and stories are not matches unless they plainly illustrate a verse.
- At most 3 matches, best first. confidence is 0 to 1. Do NOT output verse text.
- reason: at most 12 words explaining why it fits.

Reply with JSON only:
{{"matches":[{{"book":"1 Peter","chapter":5,"verse":7,"verseEnd":null,"confidence":0.9,"timing":"now","reason":"Preacher is talking about giving anxiety to God"}}]}}"""


# ---------- response parsing ----------
def _extract_json(raw):
    if not isinstance(raw, str) or not raw.strip():
        raise ProviderError("bad_response", "Empty model response")
    s = raw.strip()
    if s.startswith("```"):
        s = s.strip("`")
        s = s[4:] if s.lower().startswith("json") else s
    start, end = s.find("{"), s.rfind("}")
    if start == -1 or end == -1:
        raise ProviderError("bad_response", "Model did not return JSON")
    try:
        return json.loads(s[start : end + 1])
    except json.JSONDecodeError as e:
        raise ProviderError("bad_response", "Model returned malformed JSON") from e


def _is_int(v):
    return isinstance(v, int) and not isinstance(v, bool)


def parse_matches(raw, with_context=False):
    obj = _extract_json(raw)
    out = []
    for m in obj.get("matches", []) if isinstance(obj, dict) else []:
        if not isinstance(m, dict) or not isinstance(m.get("book"), str) or not _is_int(m.get("chapter")) or not _is_int(m.get("verse")):
            continue
        try:
            conf = max(0.0, min(1.0, float(m.get("confidence", 0))))
        except (TypeError, ValueError):
            conf = 0.0
        item = {
            "book": m["book"][:40],
            "chapter": m["chapter"],
            "verse": m["verse"],
            "verseEnd": m["verseEnd"] if _is_int(m.get("verseEnd")) else None,
            "confidence": conf,
        }
        if with_context:
            item["timing"] = "upcoming" if m.get("timing") == "upcoming" else "now"
            item["reason"] = str(m.get("reason", ""))[:140]
        out.append(item)
    return out[:3]


# ---------- provider adapters ----------
def _classify(status, text, headers):
    msg = ""
    try:
        j = json.loads(text)
        e = j.get("error", "")
        msg = e.get("message", "") if isinstance(e, dict) else str(e)
    except (ValueError, AttributeError):
        msg = (text or "")[:160]
    try:
        retry = int(float(headers.get("Retry-After") or headers.get("retry-after") or 0))
    except (TypeError, ValueError):
        retry = 0
    if status in (401, 403):
        return ProviderError("auth", msg or "Key rejected")
    if status == 429:
        return ProviderError("quota", msg or "Rate limit or quota reached", retry_after=retry or 60)
    return ProviderError("bad_response", f"HTTP {status}" + (f": {msg}" if msg else ""))


def complete(provider, prompt):
    """Send a prompt to one ProviderConfig and return the raw model text."""
    key = provider.get_api_key()
    if not key:
        raise ProviderError("config", f"{provider.name}: no API key set")
    timeout = settings.PROVIDER_TIMEOUT_SECONDS
    if provider.kind == "gemini":
        base = (provider.base_url or GEMINI_DEFAULT_BASE).rstrip("/")
        url = f"{base}/models/{provider.model}:generateContent"
        headers = {"Content-Type": "application/json", "x-goog-api-key": key}
        body = json.dumps({
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
        })
        status, text, rh = http_post(url, headers, body, timeout)
        if status != 200:
            raise _classify(status, text, rh)
        try:
            return json.loads(text)["candidates"][0]["content"]["parts"][0]["text"]
        except (KeyError, IndexError, ValueError, TypeError) as e:
            raise ProviderError("bad_response", "Unexpected Gemini response shape") from e
    if provider.kind == "openai_compatible":
        if not provider.base_url:
            raise ProviderError("config", f"{provider.name}: base URL missing")
        url = provider.base_url.rstrip("/") + "/chat/completions"
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {key}"}
        body = json.dumps({
            "model": provider.model,
            "temperature": 0,
            "messages": [{"role": "user", "content": prompt}],
            "response_format": {"type": "json_object"},
        })
        status, text, rh = http_post(url, headers, body, timeout)
        if status != 200:
            raise _classify(status, text, rh)
        try:
            return json.loads(text)["choices"][0]["message"]["content"] or ""
        except (KeyError, IndexError, ValueError, TypeError) as e:
            raise ProviderError("bad_response", "Unexpected provider response shape") from e
    raise ProviderError("config", f"Unknown provider kind: {provider.kind}")


def run_with_fallback(providers, prompt, parse):
    """Try providers in priority order; a provider that errors OR returns unusable output falls through to the next.
    Returns (provider, parsed_matches, latency_ms, failures) where provider is None if every provider failed."""
    failures = []
    for p in providers:
        t0 = time.monotonic()
        try:
            parsed = parse(complete(p, prompt))
            return p, parsed, int((time.monotonic() - t0) * 1000), failures
        except ProviderError as e:
            failures.append((p, e))
    return None, [], 0, failures
