from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles

from .auth import require_firebase_user
from .config import PUBLIC_DIR, settings
from .llm import generate_chat_reply, stream_chat_reply, transcribe_audio
from .schemas import ChatRequest, ChatResponse, HealthResponse, TranscribeRequest, TranscribeResponse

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
        auth_required=settings.require_auth,
    )


def _map_llm_error(exc: Exception) -> tuple[int, str]:
    msg = str(exc)
    if "API_KEY" in msg.upper() or "401" in msg or "403" in msg:
        return 401, "Chave da API do Gemini inválida ou sem permissão."
    if "503" in msg or "UNAVAILABLE" in msg.upper():
        return 503, "Os servidores do Gemini estão com pico de demanda agora. Tente novamente em alguns segundos."
    if "429" in msg or "RESOURCE_EXHAUSTED" in msg.upper():
        hint = (
            "A conta/chave exige créditos ou faturamento ativo (#prepay) para este modelo."
            if "prepay" in msg.lower() or "billing" in msg.lower()
            else "Aguarde alguns segundos ou teste outro GEMINI_MODEL."
        )
        return 429, f"Cota/limite atingido no Gemini ({settings.gemini_model}). {hint}"
    if "404" in msg or "NOT_FOUND" in msg.upper():
        return 502, f"Modelo '{settings.gemini_model}' indisponível para esta chave. Ajuste GEMINI_MODEL."
    return 502, "Falha ao consultar a IA. Tente novamente."


@app.post("/api/chat", response_model=ChatResponse)
async def chat(req: ChatRequest, _user: dict | None = Depends(require_firebase_user)) -> ChatResponse:
    if not settings.has_credentials:
        raise HTTPException(
            status_code=503,
            detail="Servidor sem GEMINI_API_KEY configurada. Defina a variável de ambiente na Vercel ou no .env local.",
        )

    try:
        logger.info("Chamando Gemini (%s)...", settings.gemini_model)
        reply, proposal, actions, used_model = await generate_chat_reply(req)
        if not reply:
            reply = "Preparei as ações sugeridas abaixo para você revisar e aplicar." if actions else "Não consegui formular uma resposta agora. Tente reformular seu pedido."
        return ChatResponse(reply=reply, proposal=proposal, actions=actions, model=used_model)
    except Exception as exc:
        logger.exception("Erro ao chamar Gemini via LangChain")
        code, detail = _map_llm_error(exc)
        raise HTTPException(status_code=code, detail=detail) from exc


@app.post("/api/chat/stream")
async def chat_stream(req: ChatRequest, _user: dict | None = Depends(require_firebase_user)) -> StreamingResponse:
    if not settings.has_credentials:
        raise HTTPException(
            status_code=503,
            detail="Servidor sem GEMINI_API_KEY configurada. Defina a variável de ambiente na Vercel ou no .env local.",
        )

    async def event_generator() -> AsyncIterator[str]:
        try:
            logger.info("Iniciando stream Gemini (%s)...", settings.gemini_model)
            async for event in stream_chat_reply(req):
                yield f"data: {json.dumps(event, ensure_ascii=False)}\n\n"
        except Exception as exc:
            logger.exception("Erro no streaming Gemini via LangChain")
            _, detail = _map_llm_error(exc)
            yield f"data: {json.dumps({'type': 'error', 'detail': detail}, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.post("/api/transcribe", response_model=TranscribeResponse)
async def transcribe(req: TranscribeRequest, _user: dict | None = Depends(require_firebase_user)) -> TranscribeResponse:
    if not settings.has_credentials:
        raise HTTPException(
            status_code=503,
            detail="Servidor sem GEMINI_API_KEY configurada para transcrição de áudio.",
        )
    try:
        logger.info("Transcrevendo áudio com Gemini (%s)...", settings.gemini_model)
        text, used_model = await transcribe_audio(req.audio_base64, req.mime_type)
        return TranscribeResponse(text=text, model=used_model)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Erro ao transcrever áudio com Gemini")
        code, detail = _map_llm_error(exc)
        raise HTTPException(status_code=code, detail=detail) from exc


# Em desenvolvimento local, serve também o frontend estático de public/.
# Na Vercel, a CDN serve public/ diretamente e envia /api/* para esta função.
if not settings.is_vercel and PUBLIC_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(PUBLIC_DIR), html=True), name="public")
