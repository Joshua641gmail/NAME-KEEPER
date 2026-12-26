import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand

from core.models import Plan, Subscription


class Command(BaseCommand):
    help = "Create the first admin from ADMIN_EMAIL and ADMIN_PASSWORD (server secrets) if it does not exist yet. Lets you skip the command line."

    def handle(self, *args, **opts):
        email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
        password = os.environ.get("ADMIN_PASSWORD", "")
        if not email or not password:
            self.stdout.write("ADMIN_EMAIL / ADMIN_PASSWORD not set: skipping")
            return
        User = get_user_model()
        if User.objects.filter(username=email).exists():
            self.stdout.write("admin exists: unchanged")
            return
        user = User.objects.create_superuser(username=email, email=email, password=password)
        pro = Plan.objects.filter(slug="pro").first()
        if pro:
            Subscription.objects.update_or_create(user=user, defaults={"plan": pro})
        self.stdout.write(f"created admin {email} on the Pro plan")
