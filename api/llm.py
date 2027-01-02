from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import re
from collections.abc import AsyncIterator
from functools import lru_cache

from google import genai
from google.genai import types
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI

from .config import settings
from .schemas import AssistantAction, ChatRequest, EventProposal

logger = logging.getLogger("assistente.llm")
PROPOSAL_RE = re.compile(r"<<<PROPOSTA\s*(\{.*?\})\s*>>>", re.DOTALL)
ACTIONS_RE = re.compile(r"<<<ACOES\s*(\[.*?\])\s*>>>", re.DOTALL)
HIDDEN_MARKERS = ("<<<ACOES", "<<<PROPOSTA")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TIME_RE = re.compile(r"^(?:[01]\d|2[0-3]):[0-5]\d$")


@lru_cache(maxsize=6)
def _get_llm(model: str, api_key: str, max_tokens: int) -> ChatGoogleGenerativeAI:
    return ChatGoogleGenerativeAI(
        model=model,
        google_api_key=api_key,
        max_output_tokens=max_tokens,
        max_retries=1,
        timeout=30,
    )


def build_system_prompt(req: ChatRequest) -> str:
    mode_label = "Estudos" if req.mode == "estudos" else "Projetos"
    skill_line = f"Habilidade ativa: {req.skill}." if req.skill else "Habilidade ativa: Geral."

    if req.tasks:
        tasks_lines = "\n".join(
            f"- [{'x' if t.done else ' '}] {t.text} (id: {t.id})" for t in req.tasks[:30]
        )
    else:
        tasks_lines = "(nenhum item no checklist ainda)"

    if req.events:
        events_lines = "\n".join(
            f"- {e.day} {e.start}-{e.end} · {e.title}"
            f"{' [Google Agenda]' if e.google else (f' (id: {e.id})' if e.id else '')}"
            f"{f' — {e.description}' if e.description else ''}"
            for e in req.events[:25]
        )
    else:
        events_lines = "(nenhuma atividade cadastrada para o dia selecionado)"

    now_info = f" | Hora atual agora: {req.now_time}" if req.now_time else ""
    time_rule = (
        f"5. REGRA DE HORÁRIO: agora são {req.now_time} de {req.today}. "
        f"Ao sugerir atividades para HOJE ({req.today}), NUNCA sugira um horário de início anterior a {req.now_time}. "
        "Se o restante de hoje já estiver ocupado ou tarde demais, sugira um horário a partir de amanhã.\n"
        if req.now_time
        else ""
    )

    return (
        "Você é o Assistente IA, um copiloto pessoal de estudos e projetos em português do Brasil.\n"
        "Seja objetivo, claro, prático e encorajador, sem enrolação.\n\n"
        f"Modo atual: {mode_label}\n"
        f"Contexto atual: {req.context_name} (id: {req.context_id})\n"
        f"{skill_line}\n"
        f"Hoje: {req.today}{now_info} | Dia selecionado na agenda: {req.selected_day}\n\n"
        f"Checklist do contexto atual:\n{tasks_lines}\n\n"
        f"Atividades na agenda ({req.selected_day}):\n{events_lines}\n\n"
        "Regras:\n"
        "1. Use o checklist, a agenda e a habilidade ativa para dar respostas personalizadas.\n"
        "2. Não invente compromissos ou tarefas que não estejam listados acima.\n"
        "3. Quando o usuário pedir para criar/reagendar atividades na agenda ou adicionar/concluir/reabrir itens do checklist "
        "(inclusive em linguagem natural, como 'monta meu plano de hoje', 'já terminei X', 'muda Y para 19h', 'adiciona 3 passos no checklist'), "
        "explique brevemente a sugestão e inclua EXATAMENTE no final da resposta um bloco JSON no formato abaixo para o usuário confirmar no painel:\n"
        "<<<ACOES\n"
        "[\n"
        '  {"type":"criar_atividade","day":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","title":"Título curto","description":"Resumo","items":["id_tarefa_opcional"]},\n'
        '  {"type":"reagendar_atividade","event_id":"id_da_atividade_existente","day":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM"},\n'
        '  {"type":"adicionar_item","text":"Texto curto do novo item"},\n'
        '  {"type":"concluir_item","task_id":"id_da_tarefa_existente","done":true}\n'
        "]\n"
        ">>>\n"
        "4. Use apenas os tipos necessários (pode combinar vários itens na lista). Nunca inclua eventos do [Google Agenda] em reagendar_atividade.\n"
        f"{time_rule}"
        "6. Só inclua o bloco <<<ACOES ... >>> quando houver ações concretas para aplicar no painel. "
        "Para dúvidas gerais ou explicações sem alteração no painel, responda apenas com texto claro em Markdown."
    )


def _parse_action(raw: object, req: ChatRequest) -> AssistantAction | None:
    if not isinstance(raw, dict):
        return None
    kind = str(raw.get("type") or "").strip()
    valid_tasks = {t.id: t for t in req.tasks}
    valid_events = {e.id: e for e in req.events if e.id and not e.google}

    if kind == "criar_atividade":
        day = str(raw.get("day") or req.selected_day).strip()
        start = str(raw.get("start") or "").strip()
        end = str(raw.get("end") or "").strip()
        title = str(raw.get("title") or "").strip()[:100]
        description = str(raw.get("description") or "").strip()[:320]
        raw_items = raw.get("items") if isinstance(raw.get("items"), list) else []
        items = [str(i) for i in raw_items if str(i) in valid_tasks]
        if not (DATE_RE.match(day) and TIME_RE.match(start) and TIME_RE.match(end) and end > start and title):
            return None
        if day < req.today or (day == req.today and TIME_RE.match(req.now_time) and start < req.now_time):
            return None
        return AssistantAction(
            type="criar_atividade",
            context=req.context_id,
            day=day,
            start=start,
            end=end,
            title=title,
            description=description,
            items=items,
        )

    if kind == "reagendar_atividade":
        event_id = str(raw.get("event_id") or "").strip()
        existing = valid_events.get(event_id)
        if not existing:
            return None
        day = str(raw.get("day") or existing.day).strip()
        start = str(raw.get("start") or "").strip()
        end = str(raw.get("end") or "").strip()
        if not (DATE_RE.match(day) and TIME_RE.match(start) and TIME_RE.match(end) and end > start):
            return None
        if day < req.today or (day == req.today and TIME_RE.match(req.now_time) and start < req.now_time):
            return None
        return AssistantAction(
            type="reagendar_atividade",
            event_id=event_id,
            title=existing.title,
            day=day,
            start=start,
            end=end,
        )

    if kind == "adicionar_item":
        text = str(raw.get("text") or "").strip()[:100]
        if not text:
            return None
        return AssistantAction(type="adicionar_item", text=text)

    if kind == "concluir_item":
        task_id = str(raw.get("task_id") or "").strip()
        existing_task = valid_tasks.get(task_id)
        if not existing_task:
            return None
        done = bool(raw.get("done", True))
        return AssistantAction(
            type="concluir_item",
            task_id=task_id,
            text=existing_task.text,
            done=done,
        )

    return None


def _extract_structured(raw_text: str, req: ChatRequest) -> tuple[str, EventProposal | None, list[AssistantAction]]:
    actions: list[AssistantAction] = []
    clean_text = raw_text

    # 1. Bloco <<<ACOES [...] >>>
    actions_match = ACTIONS_RE.search(clean_text)
    if actions_match:
        clean_text = ACTIONS_RE.sub("", clean_text)
        try:
            parsed = json.loads(actions_match.group(1))
            if isinstance(parsed, list):
                for item in parsed[:8]:
                    act = _parse_action(item, req)
                    if act:
                        actions.append(act)
        except (ValueError, TypeError):
            pass

    # 2. Compatibilidade com bloco <<<PROPOSTA {...} >>>
    proposal_match = PROPOSAL_RE.search(clean_text)
    if proposal_match:
        clean_text = PROPOSAL_RE.sub("", clean_text)
        try:
            data = json.loads(proposal_match.group(1))
            if isinstance(data, dict):
                act = _parse_action({**data, "type": "criar_atividade"}, req)
                if act:
                    actions.append(act)
        except (ValueError, TypeError):
            pass

    # Mantém `proposal` preenchido se houver um único criar_atividade legado sem outras ações.
    proposal: EventProposal | None = None
    if len(actions) == 1 and actions[0].type == "criar_atividade":
        a = actions[0]
        proposal = EventProposal(
            context=a.context or req.context_id,
            day=a.day or req.selected_day,
            start=a.start or "09:00",
            end=a.end or "10:00",
            title=a.title or "",
            description=a.description,
            items=a.items,
        )

    return clean_text.strip(), proposal, actions


def _coerce_content(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict) and "text" in item:
                parts.append(str(item["text"]))
        return "\n".join(parts)
    return str(content)


def _build_messages(req: ChatRequest) -> list[BaseMessage]:
    messages: list[BaseMessage] = [SystemMessage(content=build_system_prompt(req))]
    for item in req.history[-12:]:
        if not item.text.strip():
            continue
        if item.role == "user":
            messages.append(HumanMessage(content=item.text))
        else:
            messages.append(AIMessage(content=item.text))
    messages.append(HumanMessage(content=req.message))
    return messages


def _candidate_models() -> list[str]:
    return [settings.gemini_model] + [
        m for m in settings.gemini_fallback_models if m != settings.gemini_model
    ]


def _is_transient_error(exc: Exception) -> bool:
    msg = str(exc).upper()
    return any(code in msg for code in ("503", "UNAVAILABLE", "429", "RESOURCE_EXHAUSTED", "OVERLOADED"))


def _first_marker_pos(text: str) -> int:
    positions = [text.find(m) for m in HIDDEN_MARKERS if m in text]
    return min(positions) if positions else -1


def _safe_prefix_len(text: str) -> int:
    """Retorna quantos caracteres do início podem ser emitidos sem vazar <<<ACOES ou <<<PROPOSTA."""
    pos = _first_marker_pos(text)
    if pos != -1:
        return pos
    max_hold = min(len(text), max(len(m) for m in HIDDEN_MARKERS) - 1)
    for size in range(max_hold, 0, -1):
        tail = text[-size:]
        if any(m.startswith(tail) for m in HIDDEN_MARKERS):
            return len(text) - size
    return len(text)


async def generate_chat_reply(req: ChatRequest) -> tuple[str, EventProposal | None, list[AssistantAction], str]:
    if not settings.has_credentials:
        raise RuntimeError("GEMINI_API_KEY não configurada no servidor.")

    messages = _build_messages(req)
    candidates = _candidate_models()
    last_exc: Exception | None = None
    for model_name in candidates:
        try:
            llm = _get_llm(model_name, settings.gemini_api_key, settings.max_output_tokens)
            response = await llm.ainvoke(messages)
            raw_text = _coerce_content(response.content)
            reply, proposal, actions = _extract_structured(raw_text, req)
            return reply, proposal, actions, model_name
        except Exception as exc:
            last_exc = exc
            if _is_transient_error(exc) and model_name != candidates[-1]:
                logger.warning("Modelo %s indisponível (%s); tentando fallback...", model_name, exc)
                continue
            raise

    assert last_exc is not None
    raise last_exc


async def stream_chat_reply(req: ChatRequest) -> AsyncIterator[dict[str, object]]:
    """Faz streaming de tokens via LangChain astream, escondendo blocos <<<ACOES>>> e <<<PROPOSTA>>>."""
    if not settings.has_credentials:
        raise RuntimeError("GEMINI_API_KEY não configurada no servidor.")

    messages = _build_messages(req)
    candidates = _candidate_models()
    last_exc: Exception | None = None

    for model_name in candidates:
        emitted_any = False
        full_text = ""
        sent_len = 0
        try:
            llm = _get_llm(model_name, settings.gemini_api_key, settings.max_output_tokens)
            async for chunk in llm.astream(messages):
                piece = _coerce_content(chunk.content)
                if not piece:
                    continue
                full_text += piece
                marker_pos = _first_marker_pos(full_text)
                if marker_pos != -1:
                    if marker_pos > sent_len:
                        delta = full_text[sent_len:marker_pos]
                        sent_len = marker_pos
                        emitted_any = True
                        yield {"type": "delta", "text": delta}
                    continue
                safe_end = _safe_prefix_len(full_text)
                if safe_end > sent_len:
                    delta = full_text[sent_len:safe_end]
                    sent_len = safe_end
                    emitted_any = True
                    yield {"type": "delta", "text": delta}

            reply, proposal, actions = _extract_structured(full_text, req)
            if not reply:
                reply = "Preparei as ações sugeridas abaixo para você revisar e aplicar." if actions else "Não consegui formular uma resposta agora. Tente reformular seu pedido."
            yield {
                "type": "done",
                "reply": reply,
                "proposal": proposal.model_dump() if proposal else None,
                "actions": [a.model_dump() for a in actions],
                "model": model_name,
            }
            return
        except Exception as exc:
            last_exc = exc
            if not emitted_any and _is_transient_error(exc) and model_name != candidates[-1]:
                logger.warning("Modelo %s indisponível no stream (%s); tentando fallback...", model_name, exc)
                continue
            raise

    assert last_exc is not None
    raise last_exc


async def transcribe_audio(audio_base64: str, mime_type: str) -> tuple[str, str]:
    """Transcreve áudio gravado pelo navegador usando o Gemini (com fallback de modelos)."""
    if not settings.has_credentials:
        raise RuntimeError("GEMINI_API_KEY não configurada no servidor.")

    try:
        raw_bytes = base64.b64decode(audio_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Áudio inválido ou corrompido.") from exc
    if not raw_bytes:
        raise ValueError("Áudio vazio.")
    clean_mime = (mime_type.split(";")[0] or "audio/webm").strip().lower()
    if not clean_mime.startswith("audio/"):
        clean_mime = "audio/webm"

    client = genai.Client(api_key=settings.gemini_api_key)
    prompt = (
        "Transcreva fielmente em português do Brasil o que foi falado neste áudio. "
        "Responda APENAS com o texto transcrito, sem aspas, sem explicações e sem formatação extra. "
        "Se não houver fala audível, responda vazio."
    )
    candidates = _candidate_models()
    last_exc: Exception | None = None

    for model_name in candidates:
        try:
            def _call(m: str = model_name) -> str:
                resp = client.models.generate_content(
                    model=m,
                    contents=[
                        types.Part.from_bytes(data=raw_bytes, mime_type=clean_mime),
                        prompt,
                    ],
                )
                return (resp.text or "").strip()

            text = await asyncio.to_thread(_call)
            # Remove marcadores internos de ruído/silêncio retornados por modelos de áudio.
            cleaned = re.sub(r"[<\[\(]\s*(?:noise|silence|sil[êe]ncio|ru[íi]do|music|inaudible|inaud[íi]vel)\s*[>\]\)]", "", text, flags=re.IGNORECASE).strip()
            return cleaned, model_name
        except Exception as exc:
            last_exc = exc
            if _is_transient_error(exc) and model_name != candidates[-1]:
                logger.warning("Modelo %s indisponível na transcrição (%s); tentando fallback...", model_name, exc)
                continue
            raise

    assert last_exc is not None
    raise last_exc
