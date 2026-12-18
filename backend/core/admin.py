from django import forms
from django.contrib import admin, messages

from . import ai
from .models import AIRequestLog, Plan, ProviderConfig, Subscription, UsageDay


class ProviderConfigForm(forms.ModelForm):
    new_api_key = forms.CharField(
        required=False,
        widget=forms.PasswordInput(render_value=False, attrs={"autocomplete": "off"}),
        label="API key",
        help_text="Paste a new key to set or replace it. Stored encrypted. It is never shown again; leave blank to keep the current key.",
    )

    class Meta:
        model = ProviderConfig
        fields = ["name", "kind", "base_url", "model", "new_api_key", "env_key_name", "priority", "enabled", "plans"]

    def save(self, commit=True):
        obj = super().save(commit=False)
        key = self.cleaned_data.get("new_api_key")
        if key:
            obj.set_api_key(key)
        if commit:
            obj.save()
            self.save_m2m()
        return obj


@admin.register(ProviderConfig)
class ProviderConfigAdmin(admin.ModelAdmin):
    form = ProviderConfigForm
    list_display = ("name", "kind", "model", "priority", "enabled", "key_status", "last_ok_at", "last_error")
    list_editable = ("priority", "enabled")
    readonly_fields = ("last_error", "last_ok_at")
    actions = ["send_test_request"]

    @admin.display(description="Key")
    def key_status(self, obj):
        return "set" if obj.has_key else "missing"

    @admin.action(description="Send a test request (uses a few tokens)")
    def send_test_request(self, request, queryset):
        for p in queryset:
            try:
                ai.complete(p, 'Reply with exactly {"matches":[]}')
                self.message_user(request, f"{p.name}: working", messages.SUCCESS)
            except ai.ProviderError as e:
                self.message_user(request, f"{p.name}: {e.kind}, {e.message}", messages.ERROR)


@admin.register(Plan)
class PlanAdmin(admin.ModelAdmin):
    list_display = ("name", "slug", "daily_ai_requests", "allow_context", "is_default", "price_note", "active")
    list_editable = ("daily_ai_requests", "allow_context", "is_default", "active")
    prepopulated_fields = {"slug": ("name",)}


@admin.register(Subscription)
class SubscriptionAdmin(admin.ModelAdmin):
    list_display = ("user", "plan", "active_until")
    list_filter = ("plan",)
    search_fields = ("user__email", "user__username")
    raw_id_fields = ("user",)


@admin.register(UsageDay)
class UsageDayAdmin(admin.ModelAdmin):
    list_display = ("user", "date", "kind", "count")
    list_filter = ("date", "kind")
    search_fields = ("user__email",)

    def has_add_permission(self, request):
        return False


@admin.register(AIRequestLog)
class AIRequestLogAdmin(admin.ModelAdmin):
    list_display = ("created_at", "user", "endpoint", "provider", "ok", "latency_ms", "matches_returned", "error")
    list_filter = ("ok", "endpoint", "provider")

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False
