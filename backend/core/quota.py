from datetime import datetime, time, timedelta, timezone as dt_timezone

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from .errors import APIProblem
from .models import Plan, Subscription, UsageDay


def plan_for(user) -> Plan:
    sub = Subscription.objects.select_related("plan").filter(user=user).first()
    if sub:
        return sub.effective_plan()
    return default_plan()


def default_plan() -> Plan:
    plan = Plan.objects.filter(is_default=True, active=True).first()
    if plan:
        return plan
    plan, _ = Plan.objects.get_or_create(slug="free", defaults={"name": "Free", "is_default": True, "daily_ai_requests": 0})
    return plan


def seconds_until_reset():
    now = timezone.now()
    tomorrow = datetime.combine(now.date() + timedelta(days=1), time.min, tzinfo=dt_timezone.utc)
    return max(1, int((tomorrow - now).total_seconds()))


def used_today(user, kind="ai") -> int:
    row = UsageDay.objects.filter(user=user, date=timezone.now().date(), kind=kind).first()
    return row.count if row else 0


def consume(user, plan: Plan, kind="ai"):
    """Reserve one AI request or raise APIProblem. Call refund() if the provider call then fails."""
    if plan.daily_ai_requests <= 0:
        raise APIProblem(402, "plan_required", "Your plan does not include AI matching. Local matching still works.")
    today = timezone.now().date()
    with transaction.atomic():
        row, _ = UsageDay.objects.select_for_update().get_or_create(user=user, date=today, kind=kind)
        if row.count >= plan.daily_ai_requests:
            raise APIProblem(
                429, "daily_limit",
                f"Daily AI limit of {plan.daily_ai_requests} reached. It resets at midnight UTC.",
                retry_after=seconds_until_reset(),
            )
        row.count = F("count") + 1
        row.save(update_fields=["count"])


def refund(user, kind="ai"):
    UsageDay.objects.filter(user=user, date=timezone.now().date(), kind=kind, count__gt=0).update(count=F("count") - 1)
