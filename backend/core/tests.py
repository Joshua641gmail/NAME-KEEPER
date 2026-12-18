import json
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import TestCase, override_settings
from django.utils import timezone

from . import ai, crypto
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
        p = ProviderConfig(name=name, kind=kind, model="m", priority=priority, base_url=kw.get("base_url", ""), enabled=kw.get("enabled", True))
        p.set_api_key(key)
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
            p.set_api_key("new-key")
            p.save()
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
    def test_key_is_encrypted_at_rest_and_roundtrips(self):
        p = self.provider(key="sk-very-secret")
        self.assertNotIn("sk-very-secret", p.api_key_encrypted)
        self.assertEqual(p.get_api_key(), "sk-very-secret")
        self.assertEqual(crypto.decrypt("not-a-valid-token"), "")

    def test_env_key_overrides_database(self):
        p = self.provider(key="db-key")
        p.env_key_name = "TEST_PROVIDER_KEY"
        with mock.patch.dict("os.environ", {"TEST_PROVIDER_KEY": "env-key"}):
            self.assertEqual(p.get_api_key(), "env-key")

    def test_no_endpoint_ever_returns_the_key(self):
        self.provider(key="sk-leak-check")
        t = self.signup(plan=self.basic)
        bodies = [self.client.get("/api/me", HTTP_AUTHORIZATION=f"Bearer {t}").content]
        with mock.patch("core.ai.http_post", return_value=(200, fake_gemini(GOOD), {})):
            bodies.append(self.post("/api/v1/identify", {"context": "the lord is my shepherd"}, t).content)
        for b in bodies:
            self.assertNotIn(b"sk-leak-check", b)

    def test_admin_form_is_write_only_and_blank_keeps_key(self):
        from .admin import ProviderConfigForm

        p = self.provider(key="keep-me")
        form = ProviderConfigForm(instance=p)
        self.assertNotIn("keep-me", str(form["new_api_key"]))
        data = {"name": p.name, "kind": "gemini", "base_url": "", "model": "m2", "new_api_key": "", "env_key_name": "", "priority": 5, "enabled": True, "plans": []}
        f = ProviderConfigForm(data, instance=p)
        self.assertTrue(f.is_valid(), f.errors)
        f.save()
        p.refresh_from_db()
        self.assertEqual((p.model, p.get_api_key()), ("m2", "keep-me"))
        data["new_api_key"] = "rotated-key"
        f = ProviderConfigForm(data, instance=p)
        self.assertTrue(f.is_valid())
        f.save()
        p.refresh_from_db()
        self.assertEqual(p.get_api_key(), "rotated-key")


class ParserTests(TestCase):
    def test_parse_handles_fences_and_bad_shapes(self):
        raw = '```json\n{"matches":[{"book":"John","chapter":3,"verse":16,"confidence":7},{"book":"X"}]}\n```'
        out = ai.parse_matches(raw)
        self.assertEqual(len(out), 1)
        self.assertEqual(out[0]["confidence"], 1.0)
        with self.assertRaises(ai.ProviderError):
            ai.parse_matches("no json here")
        self.assertEqual(ai.parse_matches('{"matches":[{"book":"John","chapter":true,"verse":1}]}'), [])
