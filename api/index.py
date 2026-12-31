from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .config import PUBLIC_DIR, settings
from .llm import generate_chat_reply
from .schemas import ChatRequest, ChatResponse, HealthResponse

logger = logging.getLogger("assistente.api")

app = FastAPI(
    title="Assistente IA API",
    version="1.0.0",
    docs_url="/api/docs",
    openapi_url="/api/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        ok=True,
        provider="gemini",
        framework="fastapi+langchain",
        model=settings.gemini_model,
        credentials=settings.has_credentials,
    )


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest) -> ChatResponse:
    if not settings.has_credentials:
        raise HTTPException(
            status_code=503,
            detail="Servidor sem GEMINI_API_KEY configurada. Defina a variável de ambiente na Vercel ou no .env local.",
        )

    try:
        logger.info("Chamando Gemini (%s)...", settings.gemini_model)
        reply, proposal, used_model = await generate_chat_reply(req)
        if not reply:
            reply = "Não consegui formular uma resposta agora. Tente reformular seu pedido."
        return ChatResponse(reply=reply, proposal=proposal, model=used_model)
    except Exception as exc:
        logger.exception("Erro ao chamar Gemini via LangChain")
        msg = str(exc)
        if "API_KEY" in msg.upper() or "401" in msg or "403" in msg:
            raise HTTPException(status_code=401, detail="Chave da API do Gemini inválida ou sem permissão.") from exc
        if "503" in msg or "UNAVAILABLE" in msg.upper():
            raise HTTPException(
                status_code=503,
                detail="Os servidores do Gemini estão com pico de demanda agora. Tente novamente em alguns segundos.",
            ) from exc
        if "429" in msg or "RESOURCE_EXHAUSTED" in msg.upper():
            hint = (
                "A conta/chave exige créditos ou faturamento ativo (#prepay) para este modelo."
                if "prepay" in msg.lower() or "billing" in msg.lower()
                else "Aguarde alguns segundos ou teste outro GEMINI_MODEL."
            )
            raise HTTPException(
                status_code=429,
                detail=f"Cota/limite atingido no Gemini ({settings.gemini_model}). {hint}",
            ) from exc
        if "404" in msg or "NOT_FOUND" in msg.upper():
            raise HTTPException(
                status_code=502,
                detail=f"Modelo '{settings.gemini_model}' indisponível para esta chave. Ajuste GEMINI_MODEL.",
            ) from exc
        raise HTTPException(status_code=502, detail="Falha ao consultar a IA. Tente novamente.") from exc


# Em desenvolvimento local, serve também o frontend estático de public/.
# Na Vercel, a CDN serve public/ diretamente e envia /api/* para esta função.
if not settings.is_vercel and PUBLIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(PUBLIC_DIR), html=True), name="public")
