from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db.models import Q
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle

from . import ai, quota
from .errors import APIProblem
from .models import AIRequestLog, ProviderConfig

User = get_user_model()


class AIThrottle(UserRateThrottle):
    scope = "ai"


def _me(user):
    plan = quota.plan_for(user)
    return {
        "email": user.email,
        "plan": {"slug": plan.slug, "name": plan.name, "dailyAiRequests": plan.daily_ai_requests, "allowContext": plan.allow_context, "allowSpeech": plan.allow_speech},
        "usage": {"usedToday": quota.used_today(user), "resetsInSeconds": quota.seconds_until_reset()},
    }


def _token_payload(user):
    token, _ = Token.objects.get_or_create(user=user)
    return {"token": token.key, "me": _me(user)}


def _creds(request):
    email = str(request.data.get("email", "")).strip().lower()
    password = str(request.data.get("password", ""))
    return email, password


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ScopedRateThrottle])
def register(request):
    if not getattr(settings, "ALLOW_REGISTRATION", True):
        raise APIProblem(403, "registration_closed", "Registration is closed.")
    email, password = _creds(request)
    try:
        validate_email(email)
    except ValidationError:
        raise APIProblem(400, "bad_email", "Enter a valid email address.")
    try:
        validate_password(password)
    except ValidationError as e:
        raise APIProblem(400, "weak_password", " ".join(e.messages))
    if User.objects.filter(username=email).exists():
        raise APIProblem(400, "email_taken", "An account with this email already exists.")
    user = User.objects.create_user(username=email, email=email, password=password)
    return Response(_token_payload(user), status=201)


register.cls.throttle_scope = "auth"


@api_view(["POST"])
@permission_classes([AllowAny])
@throttle_classes([ScopedRateThrottle])
def login(request):
    email, password = _creds(request)
    user = authenticate(request, username=email, password=password)
    if user is None:
        raise APIProblem(401, "bad_credentials", "Email or password is incorrect.")
    return Response(_token_payload(user))


login.cls.throttle_scope = "auth"


@api_view(["POST"])
def logout(request):
    Token.objects.filter(user=request.user).delete()
    return Response(status=204)


@api_view(["GET"])
def me(request):
    return Response(_me(request.user))


@api_view(["GET"])
@permission_classes([AllowAny])
def health(request):
    return Response({"ok": True})


def _clip(value, limit):
    return str(value or "")[-limit:] if limit else str(value or "")


def _providers_for(plan):
    out = []
    for p in ProviderConfig.objects.filter(enabled=True).prefetch_related("plans"):
        plans = list(p.plans.all())
        if (not plans or plan in plans) and p.has_key:
            out.append(p)
    return out


def _clean_candidates(raw):
    out = []
    for c in (raw if isinstance(raw, list) else [])[: settings.MAX_CANDIDATES]:
        if isinstance(c, dict):
            out.append({"ref": str(c.get("ref", ""))[:40], "text": str(c.get("text", ""))[:220]})
    return out


def _run(request, endpoint, prompt, parse, *, needs_context_plan=False):
    user = request.user
    plan = quota.plan_for(user)
    if needs_context_plan and not plan.allow_context:
        raise APIProblem(402, "plan_required", "Your plan does not include sermon-context suggestions.")
    providers = _providers_for(plan)
    if not providers:
        raise APIProblem(503, "no_provider", "AI is temporarily unavailable. Local matching still works.", retry_after=60)
    quota.consume(user, plan)
    provider, matches, latency, failures = ai.run_with_fallback(providers, prompt, parse)
    for p, err in failures:
        ProviderConfig.objects.filter(pk=p.pk).update(last_error=f"{err.kind}: {err.message}"[:200])
    if provider is None:
        quota.refund(user)  # a failed call does not count against the user
        AIRequestLog.objects.create(user=user, endpoint=endpoint, ok=False, error=(failures[-1][1].message if failures else "")[:200])
        retry = max([e.retry_after for _, e in failures] + [0])
        raise APIProblem(503, "providers_failed", "AI is temporarily unavailable. Local matching still works.", retry_after=retry or 30)
    ProviderConfig.objects.filter(pk=provider.pk).update(last_error="", last_ok_at=timezone.now())
    AIRequestLog.objects.create(user=user, endpoint=endpoint, provider=provider, ok=True, latency_ms=latency, matches_returned=len(matches))
    return Response({"matches": matches})


@api_view(["POST"])
@throttle_classes([AIThrottle])
def identify(request):
    context = _clip(request.data.get("context"), settings.MAX_CONTEXT_CHARS).strip()
    if len(context) < 3:
        raise APIProblem(400, "empty_context", "context is required.")
    prompt = ai.build_identify_prompt(context, _clean_candidates(request.data.get("candidates")))
    return _run(request, "identify", prompt, lambda raw: ai.parse_matches(raw))


@api_view(["POST"])
@throttle_classes([AIThrottle])
def context_suggestions(request):
    context = _clip(request.data.get("context"), settings.MAX_CONTEXT_CHARS).strip()
    recent = _clip(request.data.get("recent"), settings.MAX_RECENT_CHARS).strip()
    if len(context) < 3 or len(recent) < 3:
        raise APIProblem(400, "empty_context", "context and recent are required.")
    avoid = [str(a)[:40] for a in (request.data.get("avoid") or [])[:10]] if isinstance(request.data.get("avoid"), list) else []
    prompt = ai.build_context_prompt(context, recent, str(request.data.get("onScreen") or "")[:40], avoid)
    return _run(request, "context", prompt, lambda raw: ai.parse_matches(raw, with_context=True), needs_context_plan=True)


@api_view(["POST"])
@throttle_classes([AIThrottle])
def speech_token(request):
    """Mint a short-lived Deepgram token. The real key stays on the server; the browser only gets a token that expires in minutes."""
    import json

    plan = quota.plan_for(request.user)
    if not settings.DEEPGRAM_API_KEY:
        raise APIProblem(503, "speech_unavailable", "Live listening is not configured on the server.", retry_after=300)
    quota.consume_speech(request.user, plan)
    status, text, _ = ai.http_post(
        "https://api.deepgram.com/v1/auth/grant",
        {"Content-Type": "application/json", "Authorization": f"Token {settings.DEEPGRAM_API_KEY}"},
        json.dumps({"ttl_seconds": settings.SPEECH_TOKEN_TTL_SECONDS}),
        settings.PROVIDER_TIMEOUT_SECONDS,
    )
    try:
        data = json.loads(text) if status == 200 else {}
        token = data["access_token"]
    except (ValueError, KeyError, TypeError):
        import logging
        logging.getLogger(__name__).warning("deepgram grant failed: status=%s body=%s", status, (text or "")[:200])
        quota.refund(request.user, "speech")
        raise APIProblem(503, "speech_unavailable", "Live listening is temporarily unavailable.", retry_after=30)
    return Response({"token": token, "expiresIn": int(data.get("expires_in") or settings.SPEECH_TOKEN_TTL_SECONDS)})
