from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT_DIR / "public"

# Carrega .env local se existir (na Vercel, usa as Environment Variables do projeto).
if not os.getenv("VERCEL"):
    load_dotenv(ROOT_DIR / ".env", override=True)


class Settings:
    def __init__(self) -> None:
        self.gemini_api_key: str = (os.getenv("GEMINI_API_KEY") or "").strip()
        self.gemini_model: str = (os.getenv("GEMINI_MODEL") or "gemini-3.5-flash-lite").strip()
        self.gemini_fallback_models: list[str] = [
            m.strip()
            for m in os.getenv("GEMINI_FALLBACK_MODELS", "gemini-3.1-flash-lite,gemini-helium").split(",")
            if m.strip()
        ]
        self.max_output_tokens: int = int(os.getenv("GEMINI_MAX_TOKENS", "2048"))
        self.allowed_origins: list[str] = [
            o.strip()
            for o in os.getenv("ALLOWED_ORIGINS", "*").split(",")
            if o.strip()
        ]
        self.firebase_project_id: str = (os.getenv("FIREBASE_PROJECT_ID") or "assistente-ia-ep").strip()
        self.require_auth: bool = (os.getenv("REQUIRE_AUTH") or "false").strip().lower() in ("1", "true", "yes", "on")
        self.allowed_emails: set[str] = {
            e.strip().lower()
            for e in os.getenv("ALLOWED_EMAILS", "").split(",")
            if e.strip()
        }
        self.rate_limit_per_minute: int = int(os.getenv("RATE_LIMIT_PER_MINUTE", "20"))
        self.is_vercel: bool = bool(os.getenv("VERCEL"))

    @property
    def has_credentials(self) -> bool:
        return bool(self.gemini_api_key)


settings = Settings()
