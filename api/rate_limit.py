from __future__ import annotations

import time
from collections import defaultdict, deque
from typing import Any

from fastapi import Depends, HTTPException, Request

from .auth import require_firebase_user
from .config import settings

# Janela deslizante em memória por instância (complementar ao WAF/Redis em produção).
_WINDOW_SECONDS = 60.0
_buckets: dict[str, deque[float]] = defaultdict(deque)


def reset_rate_limiter() -> None:
    _buckets.clear()


def _client_key(request: Request, user: dict[str, Any] | None) -> str:
    if user and user.get("uid"):
        return f"uid:{user['uid']}"
    forwarded = request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    if forwarded:
        return f"ip:{forwarded}"
    host = request.client.host if request.client else "unknown"
    return f"ip:{host}"


async def enforce_rate_limit(
    request: Request,
    user: dict[str, Any] | None = Depends(require_firebase_user),
) -> dict[str, Any] | None:
    limit = settings.rate_limit_per_minute
    if limit <= 0:
        return user

    key = _client_key(request, user)
    now = time.monotonic()
    cutoff = now - _WINDOW_SECONDS
    bucket = _buckets[key]
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()

    if len(bucket) >= limit:
        raise HTTPException(
            status_code=429,
            detail=f"Muitas requisições em pouco tempo (limite: {limit}/min). Aguarde alguns segundos.",
        )

    bucket.append(now)
    return user
