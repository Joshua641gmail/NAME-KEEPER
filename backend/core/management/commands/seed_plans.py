from django.core.management.base import BaseCommand

from core.models import Plan

PLANS = [
    # slug, name, daily AI requests, allow_context, default, note. Speech is on for paid plans. Numbers are placeholders: edit them in the admin.
    ("free", "Free", 0, False, True, "Console, local matching, read-along"),
    ("basic", "Basic", 300, True, False, "Placeholder: set your price"),
    ("pro", "Pro", 2000, True, False, "Placeholder: set your price"),
]


class Command(BaseCommand):
    help = "Create the starter plans if they do not exist. Safe to run repeatedly; never overwrites edits."

    def handle(self, *args, **opts):
        for slug, name, limit, ctx, default, note in PLANS:
            speech = slug != "free"
            _, created = Plan.objects.get_or_create(
                slug=slug,
                defaults={"name": name, "daily_ai_requests": limit, "allow_context": ctx, "is_default": default, "allow_speech": speech, "price_note": note},
            )
            self.stdout.write(f"{'created' if created else 'exists '} {slug}")
