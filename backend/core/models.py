from django.conf import settings
from django.db import models
from django.utils import timezone


class Plan(models.Model):
    """A subscription plan. Edit limits in the admin; no deploy needed."""

    slug = models.SlugField(unique=True)
    name = models.CharField(max_length=60)
    daily_ai_requests = models.PositiveIntegerField(
        default=0, help_text="AI requests per user per UTC day. 0 means the plan has no AI access."
    )
    allow_speech = models.BooleanField(
        default=False, help_text="Allow the server to issue short-lived speech-to-text tokens (the speech provider is paid per minute)."
    )
    allow_context = models.BooleanField(
        default=False, help_text="Allow sermon-context suggestions (they share the daily limit)."
    )
    is_default = models.BooleanField(default=False, help_text="Assigned to every new account.")
    price_note = models.CharField(max_length=120, blank=True, help_text="Display text only. No payments are processed.")
    active = models.BooleanField(default=True)

    class Meta:
        ordering = ["daily_ai_requests", "slug"]

    def __str__(self):
        return self.name


class Subscription(models.Model):
    """Which plan a user is on. Set by hand in the admin until payments are connected."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="subscription")
    plan = models.ForeignKey(Plan, on_delete=models.PROTECT, related_name="subscriptions")
    active_until = models.DateTimeField(null=True, blank=True, help_text="Empty means no expiry. After this date the account behaves as the default plan.")

    def __str__(self):
        return f"{self.user} on {self.plan}"

    def effective_plan(self):
        if self.active_until and self.active_until < timezone.now():
            return Plan.objects.filter(is_default=True).first() or self.plan
        return self.plan


class ProviderConfig(models.Model):
    """An AI provider the server may call. Only the NAME of the secret is stored here; the key lives in server environment variables."""

    KIND_CHOICES = [("gemini", "Google Gemini"), ("openai_compatible", "OpenAI-compatible (Groq, OpenRouter, DeepSeek, custom)")]

    name = models.CharField(max_length=80, unique=True)
    kind = models.CharField(max_length=24, choices=KIND_CHOICES)
    base_url = models.URLField(blank=True, help_text="Gemini default: https://generativelanguage.googleapis.com/v1beta. OpenAI-compatible: e.g. https://api.groq.com/openai/v1")
    model = models.CharField(max_length=120, help_text="Model name as the provider spells it. Names change over time; check the provider's docs.")
    env_key_name = models.CharField(max_length=80, help_text="Name of the server environment variable (a GitHub/host secret) that holds this provider's key, e.g. GROQ_API_KEY. The key itself is never stored in the database or shown anywhere.")
    priority = models.PositiveIntegerField(default=10, help_text="Lower numbers are tried first. If one fails the next is used.")
    enabled = models.BooleanField(default=True)
    plans = models.ManyToManyField(Plan, blank=True, related_name="providers", help_text="Leave empty to allow every plan.")
    last_error = models.CharField(max_length=200, blank=True, editable=False)
    last_ok_at = models.DateTimeField(null=True, blank=True, editable=False)

    class Meta:
        ordering = ["priority", "name"]

    def __str__(self):
        return f"{self.name} ({self.model})"

    def get_api_key(self) -> str:
        import os

        return os.environ.get(self.env_key_name, "").strip() if self.env_key_name else ""

    @property
    def has_key(self):
        return bool(self.get_api_key())


class UsageDay(models.Model):
    """Counts AI requests per user, per UTC day, per kind. This is what quotas are enforced against."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="usage_days")
    date = models.DateField()
    kind = models.CharField(max_length=16, default="ai")
    count = models.PositiveIntegerField(default=0)

    class Meta:
        unique_together = [("user", "date", "kind")]
        ordering = ["-date"]


class AIRequestLog(models.Model):
    """Metadata only. Transcript text is deliberately not stored."""

    user = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    endpoint = models.CharField(max_length=16)
    provider = models.ForeignKey(ProviderConfig, null=True, blank=True, on_delete=models.SET_NULL)
    ok = models.BooleanField(default=False)
    error = models.CharField(max_length=200, blank=True)
    latency_ms = models.PositiveIntegerField(default=0)
    matches_returned = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
