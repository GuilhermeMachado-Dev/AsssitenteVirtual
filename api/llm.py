from __future__ import annotations

import json
import logging
import re
from functools import lru_cache

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage
from langchain_google_genai import ChatGoogleGenerativeAI

from .config import settings
from .schemas import ChatRequest, EventProposal

logger = logging.getLogger("assistente.llm")
PROPOSAL_RE = re.compile(r"<<<PROPOSTA\s*(\{.*?\})\s*>>>", re.DOTALL)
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
            f"{' [Google Agenda]' if e.google else ''}"
            f"{f' ({e.description})' if e.description else ''}"
            for e in req.events[:25]
        )
    else:
        events_lines = "(nenhuma atividade cadastrada para o dia selecionado)"

    return (
        "Você é o Assistente IA, um copiloto pessoal de estudos e projetos em português do Brasil.\n"
        "Seja objetivo, claro, prático e encorajador, sem enrolação.\n\n"
        f"Modo atual: {mode_label}\n"
        f"Contexto atual: {req.context_name} (id: {req.context_id})\n"
        f"{skill_line}\n"
        f"Hoje: {req.today} | Dia selecionado na agenda: {req.selected_day}\n\n"
        f"Checklist do contexto atual:\n{tasks_lines}\n\n"
        f"Atividades na agenda ({req.selected_day}):\n{events_lines}\n\n"
        "Regras:\n"
        "1. Use o checklist, a agenda e a habilidade ativa para dar respostas personalizadas.\n"
        "2. Não invente compromissos que não estejam listados acima.\n"
        "3. Se o usuário pedir para planejar, agendar ou reservar uma sessão/bloco na agenda, "
        "sugira um horário livre (evitando conflitos com os horários listados) e inclua EXATAMENTE no final "
        "da resposta um bloco estruturado no formato abaixo para o usuário revisar e confirmar no painel:\n"
        "<<<PROPOSTA\n"
        '{"day":"YYYY-MM-DD","start":"HH:MM","end":"HH:MM","title":"Título curto","description":"Resumo curto","items":["id_da_tarefa_opcional"]}\n'
        ">>>\n"
        "4. Só inclua o bloco <<<PROPOSTA ... >>> quando fizer sentido criar um novo bloco na agenda. "
        "Para dúvidas gerais, explicações ou próximos passos sem agendamento, responda apenas com texto claro."
    )


def _extract_proposal(raw_text: str, req: ChatRequest) -> tuple[str, EventProposal | None]:
    match = PROPOSAL_RE.search(raw_text)
    if not match:
        return raw_text.strip(), None

    clean_text = PROPOSAL_RE.sub("", raw_text).strip()
    try:
        data = json.loads(match.group(1))
        day = str(data.get("day") or req.selected_day).strip()
        start = str(data.get("start") or "").strip()
        end = str(data.get("end") or "").strip()
        title = str(data.get("title") or "").strip()[:100]
        description = str(data.get("description") or "").strip()[:320]
        valid_task_ids = {t.id for t in req.tasks}
        raw_items = data.get("items") if isinstance(data.get("items"), list) else []
        items = [str(i) for i in raw_items if str(i) in valid_task_ids]

        if not (DATE_RE.match(day) and TIME_RE.match(start) and TIME_RE.match(end) and end > start and title):
            return clean_text, None

        proposal = EventProposal(
            context=req.context_id,
            day=day,
            start=start,
            end=end,
            title=title,
            description=description,
            items=items,
        )
        return clean_text, proposal
    except (ValueError, TypeError, KeyError):
        return clean_text, None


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


async def generate_chat_reply(req: ChatRequest) -> tuple[str, EventProposal | None, str]:
    if not settings.has_credentials:
        raise RuntimeError("GEMINI_API_KEY não configurada no servidor.")

    messages: list[BaseMessage] = [SystemMessage(content=build_system_prompt(req))]
    for item in req.history[-12:]:
        if not item.text.strip():
            continue
        if item.role == "user":
            messages.append(HumanMessage(content=item.text))
        else:
            messages.append(AIMessage(content=item.text))
    messages.append(HumanMessage(content=req.message))

    candidates = [settings.gemini_model] + [
        m for m in settings.gemini_fallback_models if m != settings.gemini_model
    ]
    last_exc: Exception | None = None
    for model_name in candidates:
        try:
            llm = _get_llm(model_name, settings.gemini_api_key, settings.max_output_tokens)
            response = await llm.ainvoke(messages)
            raw_text = _coerce_content(response.content)
            reply, proposal = _extract_proposal(raw_text, req)
            return reply, proposal, model_name
        except Exception as exc:
            last_exc = exc
            msg = str(exc).upper()
            transient = any(code in msg for code in ("503", "UNAVAILABLE", "429", "RESOURCE_EXHAUSTED", "OVERLOADED"))
            if transient and model_name != candidates[-1]:
                logger.warning("Modelo %s indisponível (%s); tentando fallback...", model_name, exc)
                continue
            raise

    assert last_exc is not None
    raise last_exc
