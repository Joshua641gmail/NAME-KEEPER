from django.core.management.base import BaseCommand

from core.models import ProviderConfig

# name, kind, base_url, model, secret name, priority. Model names change over time: confirm each in the provider's docs,
# then edit them in the admin. A provider with no secret set on the server is skipped automatically.
PROVIDERS = [
    ("Gemini", "gemini", "", "gemini-3.5-flash-lite", "GEMINI_API_KEY", 10),
    ("Groq", "openai_compatible", "https://api.groq.com/openai/v1", "llama-3.3-70b-versatile", "GROQ_API_KEY", 20),
    ("OpenRouter", "openai_compatible", "https://openrouter.ai/api/v1", "meta-llama/llama-3.3-70b-instruct", "OPENROUTER_API_KEY", 30),
    ("DeepSeek", "openai_compatible", "https://api.deepseek.com/v1", "deepseek-chat", "DEEPSEEK_API_KEY", 40),
]


class Command(BaseCommand):
    help = "Create the provider slots. Keys are NOT stored: each slot names the server secret it reads. Never overwrites edits."

    def handle(self, *args, **opts):
        for name, kind, base, model, env, prio in PROVIDERS:
            _, created = ProviderConfig.objects.get_or_create(
                name=name, defaults={"kind": kind, "base_url": base, "model": model, "env_key_name": env, "priority": prio},
            )
            self.stdout.write(f"{'created' if created else 'exists '} {name} (secret: {env})")
