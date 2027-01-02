from __future__ import annotations

import asyncio
import logging
from typing import Any

from fastapi import Header, HTTPException
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from .config import settings

logger = logging.getLogger("assistente.auth")
_google_request = google_requests.Request()


def _verify_token_sync(token: str, project_id: str) -> dict[str, Any]:
    claims = id_token.verify_firebase_token(token, _google_request, audience=project_id)
    if not isinstance(claims, dict):
        raise ValueError("Token sem claims válidas.")
    expected_iss = f"https://securetoken.google.com/{project_id}"
    if claims.get("iss") != expected_iss:
        raise ValueError("Emissor do token inválido.")
    return claims


async def require_firebase_user(authorization: str | None = Header(default=None)) -> dict[str, Any] | None:
    """Exige Firebase ID Token válido quando REQUIRE_AUTH=true."""
    if not settings.require_auth:
        return None

    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=401,
            detail="Faça login com sua conta Google (botão Entrar) para usar a IA.",
        )

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(
            status_code=401,
            detail="Token de autenticação ausente. Entre novamente na sua conta.",
        )

    try:
        claims = await asyncio.to_thread(_verify_token_sync, token, settings.firebase_project_id)
    except Exception as exc:
        logger.warning("Falha na verificação do Firebase ID Token: %s", exc)
        raise HTTPException(
            status_code=401,
            detail="Sessão expirada ou inválida. Entre novamente na sua conta.",
        ) from exc

    if settings.allowed_emails:
        email = str(claims.get("email") or "").strip().lower()
        email_verified = bool(claims.get("email_verified"))
        if not email or not email_verified or email not in settings.allowed_emails:
            raise HTTPException(
                status_code=403,
                detail="Esta conta não tem permissão para usar a API deste assistente.",
            )

    return claims
