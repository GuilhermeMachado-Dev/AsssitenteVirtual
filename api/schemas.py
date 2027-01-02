from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class TaskItem(BaseModel):
    id: str
    text: str
    done: bool = False


class EventItem(BaseModel):
    id: str = ""
    title: str
    day: str
    start: str
    end: str
    description: str = ""
    google: bool = False


class HistoryItem(BaseModel):
    role: Literal["user", "agent"]
    text: str


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    mode: Literal["estudos", "projetos"] = "estudos"
    context_id: str = Field(..., min_length=1, max_length=120)
    context_name: str = Field(..., min_length=1, max_length=120)
    skill: str | None = None
    selected_day: str = Field(..., min_length=10, max_length=10)
    today: str = Field(..., min_length=10, max_length=10)
    now_time: str = ""
    tasks: list[TaskItem] = Field(default_factory=list)
    events: list[EventItem] = Field(default_factory=list)
    history: list[HistoryItem] = Field(default_factory=list)


class EventProposal(BaseModel):
    context: str
    day: str
    start: str
    end: str
    title: str
    description: str = ""
    items: list[str] = Field(default_factory=list)


class AssistantAction(BaseModel):
    type: Literal["criar_atividade", "reagendar_atividade", "adicionar_item", "concluir_item"]
    # Para criar_atividade / reagendar_atividade
    context: str | None = None
    event_id: str | None = None
    day: str | None = None
    start: str | None = None
    end: str | None = None
    title: str | None = None
    description: str = ""
    items: list[str] = Field(default_factory=list)
    # Para adicionar_item / concluir_item
    task_id: str | None = None
    text: str | None = None
    done: bool | None = None


class ChatResponse(BaseModel):
    reply: str
    proposal: EventProposal | None = None
    actions: list[AssistantAction] = Field(default_factory=list)
    model: str


class HealthResponse(BaseModel):
    ok: bool
    provider: str
    framework: str
    model: str
    credentials: bool
    auth_required: bool = False


class TranscribeRequest(BaseModel):
    audio_base64: str = Field(..., min_length=16, max_length=6_000_000)
    mime_type: str = Field(default="audio/webm", max_length=80)


class TranscribeResponse(BaseModel):
    text: str
    model: str
