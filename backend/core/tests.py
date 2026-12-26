import json
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone

import os

from . import ai
from .models import AIRequestLog, Plan, ProviderConfig, Subscription, UsageDay

User = get_user_model()
GOOD = json.dumps({"matches": [{"book": "Psalms", "chapter": 23, "verse": 1, "verseEnd": None, "confidence": 0.95}]})
GOOD_CTX = json.dumps({"matches": [{"book": "1 Peter", "chapter": 5, "verse": 7, "confidence": 0.9, "timing": "upcoming", "reason": "anxiety"}]})


def fake_gemini(text):
    return json.dumps({"candidates": [{"content": {"parts": [{"text": text}]}}]})


def fake_openai(text):
    return json.dumps({"choices": [{"message": {"content": text}}]})


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.free = Plan.objects.create(slug="free", name="Free", daily_ai_requests=0, is_default=True)
        self.basic = Plan.objects.create(slug="basic", name="Basic", daily_ai_requests=3, allow_context=True)
        self.pro = Plan.objects.create(slug="pro", name="Pro", daily_ai_requests=100, allow_context=True)

    def signup(self, email="a@example.com", plan=None):
        r = self.client.post("/api/auth/register", {"email": email, "password": "correct-horse-9"}, content_type="application/json")
        self.assertEqual(r.status_code, 201, r.content)
        token = r.json()["token"]
        if plan:
            Subscription.objects.filter(user__email=email).update(plan=plan)
        return token

    def provider(self, name="G", kind="gemini", priority=10, key="secret-key-123", plans=(), **kw):
        env = f"TEST_KEY_{name}"
        if key:
            os.environ[env] = key
            self.addCleanup(os.environ.pop, env, None)
        p = ProviderConfig(name=name, kind=kind, model="m", priority=priority, base_url=kw.get("base_url", ""), enabled=kw.get("enabled", True), env_key_name=env)
        p.save()
        p.plans.set(plans)
        return p

    def post(self, path, data, token):
        return self.client.post(path, data, content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}")


class AuthAndPlanTests(Base):
    def test_new_user_gets_default_plan(self):
        self.signup()
        self.assertEqual(Subscription.objects.get().plan, self.free)

    def test_bad_login_and_weak_password(self):
        r = self.client.post("/api/auth/login", {"email": "x@example.com", "password": "nope"}, content_type="application/json")
        self.assertEqual(r.status_code, 401)
        r = self.client.post("/api/auth/register", {"email": "b@example.com", "password": "123"}, content_type="application/json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()["code"], "weak_password")

    def test_me_requires_token_and_reports_plan(self):
        self.assertEqual(self.client.get("/api/me").status_code, 401)
        t = self.signup(plan=self.basic)
        me = self.client.get("/api/me", HTTP_AUTHORIZATION=f"Bearer {t}").json()
        self.assertEqual(me["plan"]["slug"], "basic")
        self.assertEqual(me["usage"]["usedToday"], 0)

    def test_expired_subscription_falls_back_to_default(self):
        t = self.signup(plan=self.pro)
        Subscription.objects.update(active_until=timezone.now() - timezone.timedelta(days=1))
        me = self.client.get("/api/me", HTTP_AUTHORIZATION=f"Bearer {t}").json()
        self.assertEqual(me["plan"]["slug"], "free")


class IdentifyTests(Base):
    def test_free_plan_gets_402_and_no_provider_call(self):
        self.provider()
        t = self.signup()
        with mock.patch("core.ai.http_post") as hp:
            r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 402)
        self.assertEqual(r.json()["code"], "plan_required")
        hp.assert_not_called()

    def test_paid_plan_gets_matches_and_usage_counts(self):
        self.provider()
        t = self.signup(plan=self.basic)
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD), {})) as hp:
            r = self.post("/api/v1/identify", {"context": "the lord is my shepherd", "candidates": [{"ref": "Psalms 23:1", "text": "The LORD is my shepherd"}]}, t)
        self.assertEqual(r.status_code, 200, r.content)
        m = r.json()["matches"][0]
        self.assertEqual((m["book"], m["chapter"], m["verse"]), ("Psalms", 23, 1))
        self.assertNotIn("text", m)  # the server never returns verse text
        self.assertEqual(UsageDay.objects.get().count, 1)
        self.assertEqual(AIRequestLog.objects.get().ok, True)
        # the Gemini key travels in a header, not in the URL
        url, headers = hp.call_args[0][0], hp.call_args[0][1]
        self.assertNotIn("secret-key-123", url)
        self.assertEqual(headers["x-goog-api-key"], "secret-key-123")

    def test_daily_limit_returns_429_with_retry_after(self):
        self.provider()
        t = self.signup(plan=self.basic)  # limit 3
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD), {})):
            codes = [self.post("/api/v1/identify", {"context": f"some words {i}"}, t).status_code for i in range(4)]
        self.assertEqual(codes, [200, 200, 200, 429])
        r = self.post("/api/v1/identify", {"context": "more words"}, t)
        self.assertEqual(r.json()["code"], "daily_limit")
        self.assertGreater(int(r["Retry-After"]), 0)

    def test_failed_provider_call_is_refunded(self):
        self.provider()
        t = self.signup(plan=self.basic)
        with mock.patch("core.ai.http_post", return_value=(500, "boom", {})):
            r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 503)
        self.assertEqual(UsageDay.objects.get().count, 0)
        self.assertIn("bad_response", ProviderConfig.objects.get().last_error)

    def test_fallback_to_next_provider_by_priority(self):
        self.provider("Primary", priority=1, key="k1")
        self.provider("Backup", kind="openai_compatible", priority=2, key="k2", base_url="https://api.example.com/v1")
        t = self.signup(plan=self.basic)

        def fake(url, headers, body, timeout):
            if "generativelanguage" in url:
                return 429, json.dumps({"error": {"message": "quota"}}), {"Retry-After": "30"}
            return 200, fake_openai(GOOD), {}

        with mock.patch("core.ai.http_post", side_effect=fake):
            r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(AIRequestLog.objects.get().provider.name, "Backup")
        self.assertEqual(UsageDay.objects.get().count, 1)

    def test_garbage_output_falls_through_to_next_provider(self):
        self.provider("A", priority=1)
        self.provider("B", kind="openai_compatible", priority=2, key="k2", base_url="https://api.example.com/v1")
        t = self.signup(plan=self.basic)

        def fake(url, headers, body, timeout):
            return (200, fake_gemini("sorry I cannot help"), {}) if "generativelanguage" in url else (200, fake_openai(GOOD), {})

        with mock.patch("core.ai.http_post", side_effect=fake):
            r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(AIRequestLog.objects.get().provider.name, "B")

    def test_no_provider_configured_is_503_and_free_of_charge(self):
        t = self.signup(plan=self.basic)
        r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 503)
        self.assertEqual(UsageDay.objects.count(), 0)

    def test_provider_restricted_to_plan(self):
        self.provider("ProOnly", plans=[self.pro])
        t = self.signup(plan=self.basic)
        r = self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(r.status_code, 503)  # the only provider is not allowed for Basic

    def test_disabled_or_keyless_provider_is_skipped(self):
        self.provider("Off", enabled=False)
        self.provider("NoKey", key="")
        t = self.signup(plan=self.basic)
        self.assertEqual(self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t).status_code, 503)

    def test_rotating_the_key_takes_effect_immediately(self):
        p = self.provider(key="old-key")
        t = self.signup(plan=self.basic)
        seen = []

        def fake(url, headers, body, timeout):
            seen.append(headers["x-goog-api-key"])
            return 200, fake_gemini(GOOD), {}

        with mock.patch("core.ai.http_post", side_effect=fake):
            self.post("/api/v1/identify", {"context": "first request here"}, t)
            os.environ["TEST_KEY_G"] = "new-key"
            self.post("/api/v1/identify", {"context": "second request here"}, t)
        self.assertEqual(seen, ["old-key", "new-key"])

    def test_context_is_clipped_before_reaching_provider(self):
        self.provider()
        t = self.signup(plan=self.basic)
        sent = {}

        def fake(url, headers, body, timeout):
            sent["body"] = body
            return 200, fake_gemini(GOOD), {}

        with mock.patch("core.ai.http_post", side_effect=fake):
            self.post("/api/v1/identify", {"context": "word " * 5000}, t)
        self.assertLess(len(sent["body"]), 6000)

    def test_transcript_text_is_not_stored(self):
        self.provider()
        t = self.signup(plan=self.basic)
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD), {})):
            self.post("/api/v1/identify", {"context": "UNIQUE-SERMON-PHRASE-XYZ"}, t)
        dump = " ".join(str(v) for v in AIRequestLog.objects.values())
        self.assertNotIn("UNIQUE-SERMON-PHRASE-XYZ", dump)

    def test_requires_auth_and_context(self):
        self.assertEqual(self.client.post("/api/v1/identify", {"context": "abc def"}, content_type="application/json").status_code, 401)
        t = self.signup(plan=self.basic)
        self.assertEqual(self.post("/api/v1/identify", {}, t).status_code, 400)


class ContextEndpointTests(Base):
    def test_requires_context_permission(self):
        self.provider()
        self.basic.allow_context = False
        self.basic.save()
        t = self.signup(plan=self.basic)
        r = self.post("/api/v1/context", {"context": "talking about anxiety", "recent": "do not worry"}, t)
        self.assertEqual(r.status_code, 402)

    def test_returns_timing_and_reason(self):
        self.provider()
        t = self.signup(plan=self.pro)
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD_CTX), {})):
            r = self.post("/api/v1/context", {"context": "talking about anxiety", "recent": "do not worry", "onScreen": "Psalms 23:1", "avoid": ["John 3:16"]}, t)
        self.assertEqual(r.status_code, 200, r.content)
        m = r.json()["matches"][0]
        self.assertEqual((m["timing"], m["reason"]), ("upcoming", "anxiety"))


class KeySecurityTests(Base):
    def test_key_comes_only_from_environment(self):
        p = self.provider(key="sk-very-secret")
        self.assertEqual(p.get_api_key(), "sk-very-secret")
        self.assertNotIn("sk-very-secret", " ".join(str(v) for v in ProviderConfig.objects.values()))
        os.environ.pop("TEST_KEY_G")
        self.assertEqual(p.get_api_key(), "")
        self.assertFalse(p.has_key)

    def test_provider_without_secret_is_skipped(self):
        self.provider(name="NoKey", key="", priority=1)
        self.provider(name="G2", key="real", priority=2)
        t = self.signup(plan=self.basic)
        used = []

        def fake(url, headers, body, timeout):
            used.append(headers["x-goog-api-key"])
            return 200, fake_gemini(GOOD), {}

        with mock.patch("core.ai.http_post", side_effect=fake):
            self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t)
        self.assertEqual(used, ["real"])

    def test_no_endpoint_ever_returns_the_key(self):
        self.provider(key="sk-leak-check")
        t = self.signup(plan=self.basic)
        bodies = [self.client.get("/api/me", HTTP_AUTHORIZATION=f"Bearer {t}").content]
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD), {})):
            bodies.append(self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t).content)
        for b in bodies:
            self.assertNotIn(b"sk-leak-check", b)

    def test_no_editable_key_field_exists(self):
        names = [f.name for f in ProviderConfig._meta.fields if f.editable]
        self.assertNotIn("api_key_encrypted", names)
        self.assertFalse([n for n in names if "key" in n and n != "env_key_name"])
        self.assertIn("env_key_name", names)

    def test_seed_providers_stores_names_not_keys(self):
        from django.core.management import call_command

        call_command("seed_providers")
        self.assertEqual(ProviderConfig.objects.count(), 4)
        self.assertTrue(all(p.env_key_name.endswith("_API_KEY") for p in ProviderConfig.objects.all()))
        call_command("seed_providers")
        self.assertEqual(ProviderConfig.objects.count(), 4)


@override_settings(DEEPGRAM_API_KEY="dg-server-secret")
class SpeechTokenTests(Base):
    def setUp(self):
        super().setUp()
        self.basic.allow_speech = True
        self.basic.save()

    def test_free_plan_is_refused(self):
        t = self.signup()
        self.assertEqual(self.post("/api/v1/speech-token", {}, t).status_code, 402)

    def test_paid_plan_gets_short_lived_token_not_the_key(self):
        t = self.signup(plan=self.basic)
        seen = {}

        def fake(url, headers, body, timeout):
            seen.update(url=url, auth=headers["Authorization"], body=json.loads(body))
            return 200, json.dumps({"access_token": "tmp.jwt.token", "expires_in": 120}), {}

        with mock.patch("core.ai.http_post", side_effect=fake):
            r = self.post("/api/v1/speech-token", {}, t)
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json(), {"token": "tmp.jwt.token", "expiresIn": 120})
        self.assertNotIn(b"dg-server-secret", r.content)
        self.assertEqual(seen["auth"], "Token dg-server-secret")
        self.assertEqual(seen["body"]["ttl_seconds"], 120)

    def test_upstream_failure_is_refunded(self):
        t = self.signup(plan=self.basic)
        with mock.patch("core.ai.http_post", return_value=(500, "oops", {})):
            r = self.post("/api/v1/speech-token", {}, t)
        self.assertEqual(r.status_code, 503)
        self.assertEqual(UsageDay.objects.get(kind="speech").count, 0)

    @override_settings(SPEECH_TOKENS_PER_DAY=2)
    def test_daily_cap(self):
        t = self.signup(plan=self.basic)
        with mock.patch("core.ai.http_post", return_value=(200, json.dumps({"access_token": "x", "expires_in": 120}), {})):
            codes = [self.post("/api/v1/speech-token", {}, t).status_code for _ in range(3)]
        self.assertEqual(codes, [200, 200, 429])

    @override_settings(DEEPGRAM_API_KEY="")
    def test_unconfigured_server(self):
        t = self.signup(plan=self.basic)
        self.assertEqual(self.post("/api/v1/speech-token", {}, t).status_code, 503)

    def test_requires_login(self):
        self.assertEqual(self.client.post("/api/v1/speech-token", {}, content_type="application/json").status_code, 401)


class DatabaseUrlTests(TestCase):
    def test_supabase_url_is_parsed(self):
        from config import settings as cfg

        with mock.patch.dict(os.environ, {"DATABASE_URL": "postgresql://postgres.abc:p%40ss@aws-0-eu.pooler.supabase.com:6543/postgres"}):
            d = cfg._database()
        self.assertEqual((d["USER"], d["PASSWORD"], d["HOST"], d["PORT"]), ("postgres.abc", "p@ss", "aws-0-eu.pooler.supabase.com", "6543"))
        self.assertEqual(d["OPTIONS"]["sslmode"], "require")


class ParserTests(TestCase):
    def test_parse_handles_fences_and_bad_shapes(self):
        raw = '```json\n{"matches":[{"book":"John","chapter":3,"verse":16,"confidence":7},{"book":"X"}]}\n```'
        out = ai.parse_matches(raw)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["confidence"], 1.0)
        with self.assertRaises(ai.ProviderError):
            ai.parse_matches("no json here")
        self.assertEqual(ai.parse_matches('{"matches":[{"book":"John","chapter":true,"verse":1}]}'), [])
