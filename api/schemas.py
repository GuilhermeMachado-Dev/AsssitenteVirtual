from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field


class TaskItem(BaseModel):
    id: str
    text: str
    done: bool = False


class EventItem(BaseModel):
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


class ChatResponse(BaseModel):
    reply: str
    proposal: EventProposal | None = None
    model: str


class HealthResponse(BaseModel):
    ok: bool
    provider: str
    framework: str
    model: str
    credentials: bool
