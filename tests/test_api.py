from __future__ import annotations

import base64
import json
import unittest
from unittest.mock import AsyncMock, MagicMock, patch

from fastapi.testclient import TestClient

from api.config import settings
from api.index import app
from api.llm import _extract_structured, _safe_prefix_len
from api.rate_limit import reset_rate_limiter
from api.schemas import ChatRequest, EventItem, TaskItem


def sample_payload(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {
        "message": "Planeja uma revisão para hoje",
        "mode": "estudos",
        "context_id": "front",
        "context_name": "Estudo de Front-end",
        "skill": "Programação",
        "selected_day": "2027-01-01",
        "today": "2027-01-01",
        "now_time": "17:30",
        "tasks": [
            {"id": "t1", "text": "Revisar HTML e CSS", "done": True},
            {"id": "t2", "text": "Estudar JavaScript", "done": False},
        ],
        "events": [
            {
                "id": "e1",
                "title": "Estudar JS",
                "day": "2027-01-01",
                "start": "09:00",
                "end": "10:00",
                "description": "",
                "google": False,
            }
        ],
        "history": [],
    }
    base.update(overrides)
    return base


class TestAssistenteAPI(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self._orig_auth = settings.require_auth
        self._orig_emails = set(settings.allowed_emails)
        self._orig_key = settings.gemini_api_key
        self._orig_rate = settings.rate_limit_per_minute
        settings.require_auth = False
        settings.allowed_emails = set()
        settings.gemini_api_key = "test-key"
        settings.rate_limit_per_minute = 0
        reset_rate_limiter()

    def tearDown(self) -> None:
        settings.require_auth = self._orig_auth
        settings.allowed_emails = self._orig_emails
        settings.gemini_api_key = self._orig_key
        settings.rate_limit_per_minute = self._orig_rate
        reset_rate_limiter()

    # ---------- Health ----------
    def test_health_endpoint(self) -> None:
        res = self.client.get("/api/health")
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["provider"], "gemini")
        self.assertEqual(body["framework"], "fastapi+langchain")
        self.assertIn("auth_required", body)

    # ---------- Structured actions & past-time guard ----------
    def test_extract_structured_actions_and_rejects_past_time(self) -> None:
        req = ChatRequest(
            message="Ajusta meu dia",
            mode="estudos",
            context_id="front",
            context_name="Estudo de Front-end",
            selected_day="2027-01-01",
            today="2027-01-01",
            now_time="17:30",
            tasks=[TaskItem(id="t2", text="Estudar JavaScript", done=False)],
            events=[EventItem(id="e1", title="Estudar JS", day="2027-01-01", start="09:00", end="10:00")],
        )
        raw = (
            "Organizei seu plano!\n"
            "<<<ACOES\n"
            "[\n"
            '  {"type":"criar_atividade","day":"2027-01-01","start":"14:00","end":"15:00","title":"No passado"},\n'
            '  {"type":"criar_atividade","day":"2027-01-01","start":"19:00","end":"20:00","title":"Revisão JS","items":["t2","inexistente"]},\n'
            '  {"type":"adicionar_item","text":"Praticar Fetch API"},\n'
            '  {"type":"concluir_item","task_id":"t2","done":true},\n'
            '  {"type":"reagendar_atividade","event_id":"e1","day":"2027-01-01","start":"10:00","end":"11:00"},\n'
            '  {"type":"reagendar_atividade","event_id":"e1","day":"2027-01-01","start":"20:30","end":"21:30"}\n'
            "]\n"
            ">>>"
        )
        reply, _, actions = _extract_structured(raw, req)
        self.assertEqual(reply, "Organizei seu plano!")
        self.assertEqual(len(actions), 4)
        self.assertEqual(actions[0].type, "criar_atividade")
        self.assertEqual(actions[0].title, "Revisão JS")
        self.assertEqual(actions[0].items, ["t2"])
        self.assertEqual(actions[1].type, "adicionar_item")
        self.assertEqual(actions[2].type, "concluir_item")
        self.assertEqual(actions[3].type, "reagendar_atividade")

    def test_safe_prefix_hides_partial_and_full_markers(self) -> None:
        self.assertEqual(_safe_prefix_len("Olá mundo!"), len("Olá mundo!"))
        self.assertEqual(_safe_prefix_len("Texto normal<<<ACO"), len("Texto normal"))
        self.assertEqual(_safe_prefix_len("Texto normal<<<ACOES [...]>>>"), len("Texto normal"))
        self.assertEqual(_safe_prefix_len("Texto normal<<<PROPOSTA {}>>>"), len("Texto normal"))

    # ---------- Chat & Streaming endpoints ----------
    def test_chat_endpoint_returns_reply_and_actions(self) -> None:
        fake_resp = MagicMock(
            content='Beleza!\n<<<ACOES\n[{"type":"adicionar_item","text":"Estudar Promises"}]\n>>>'
        )
        fake_llm = MagicMock()
        fake_llm.ainvoke = AsyncMock(return_value=fake_resp)

        with patch("api.llm._get_llm", return_value=fake_llm):
            res = self.client.post("/api/chat", json=sample_payload())

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(body["reply"], "Beleza!")
        self.assertEqual(len(body["actions"]), 1)
        self.assertEqual(body["actions"][0]["text"], "Estudar Promises")

    def test_chat_stream_hides_actions_marker_in_deltas(self) -> None:
        async def fake_astream(_messages: object):
            for piece in [
                "Oi! ",
                "Vou criar ",
                "um item<<<ACO",
                'ES[{"type":"adicionar_item","text":"Testar SSE"}]>>>',
            ]:
                yield MagicMock(content=piece)

        fake_llm = MagicMock()
        fake_llm.astream = fake_astream

        with patch("api.llm._get_llm", return_value=fake_llm):
            res = self.client.post("/api/chat/stream", json=sample_payload())

        self.assertEqual(res.status_code, 200)
        events = [
            json.loads(line[6:])
            for line in res.text.splitlines()
            if line.startswith("data: ")
        ]
        deltas = "".join(e["text"] for e in events if e["type"] == "delta")
        self.assertNotIn("<<<", deltas)
        done_events = [e for e in events if e["type"] == "done"]
        self.assertEqual(len(done_events), 1)
        self.assertEqual(done_events[0]["reply"], "Oi! Vou criar um item")
        self.assertEqual(done_events[0]["actions"][0]["text"], "Testar SSE")

    # ---------- Transcribe ----------
    def test_transcribe_strips_noise_marker(self) -> None:
        fake_client = MagicMock()
        fake_client.models.generate_content.return_value = MagicMock(text="  <noise>  ")
        audio_b64 = base64.b64encode(b"fake-audio-bytes-1234567890").decode()

        with patch("api.llm.genai.Client", return_value=fake_client):
            res = self.client.post(
                "/api/transcribe",
                json={"audio_base64": audio_b64, "mime_type": "audio/webm;codecs=opus"},
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["text"], "")

    def test_transcribe_rejects_invalid_base64_with_400(self) -> None:
        res = self.client.post(
            "/api/transcribe",
            json={"audio_base64": "!!!base64-invalido-aqui!!!", "mime_type": "audio/webm"},
        )
        self.assertEqual(res.status_code, 400)

    # ---------- Firebase Auth Guard ----------
    def test_auth_required_blocks_missing_and_invalid_token(self) -> None:
        settings.require_auth = True

        for path, payload in [
            ("/api/chat", sample_payload()),
            ("/api/chat/stream", sample_payload()),
            ("/api/transcribe", {"audio_base64": base64.b64encode(b"x" * 32).decode()}),
        ]:
            res = self.client.post(path, json=payload)
            self.assertEqual(res.status_code, 401, f"{path} deveria exigir token")

        with patch("api.auth._verify_token_sync", side_effect=ValueError("bad token")):
            res = self.client.post(
                "/api/chat",
                json=sample_payload(),
                headers={"Authorization": "Bearer token-invalido"},
            )
            self.assertEqual(res.status_code, 401)

    def test_auth_required_allows_valid_token_and_enforces_email_allowlist(self) -> None:
        settings.require_auth = True
        settings.allowed_emails = {"guilherme@exemplo.com"}

        fake_llm = MagicMock()
        fake_llm.ainvoke = AsyncMock(return_value=MagicMock(content="Tudo certo!"))

        # E-mail não autorizado -> 403
        with patch(
            "api.auth._verify_token_sync",
            return_value={"uid": "u1", "email": "outro@exemplo.com", "email_verified": True},
        ):
            res = self.client.post(
                "/api/chat",
                json=sample_payload(),
                headers={"Authorization": "Bearer valid-other"},
            )
            self.assertEqual(res.status_code, 403)

        # E-mail autorizado -> 200
        with (
            patch(
                "api.auth._verify_token_sync",
                return_value={"uid": "u2", "email": "guilherme@exemplo.com", "email_verified": True},
            ),
            patch("api.llm._get_llm", return_value=fake_llm),
        ):
            res = self.client.post(
                "/api/chat",
                json=sample_payload(),
                headers={"Authorization": "Bearer valid-owner"},
            )
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["reply"], "Tudo certo!")

    # ---------- Rate Limit ----------
    def test_rate_limit_returns_429_when_exceeded(self) -> None:
        settings.rate_limit_per_minute = 2
        fake_llm = MagicMock()
        fake_llm.ainvoke = AsyncMock(return_value=MagicMock(content="Ok"))

        with patch("api.llm._get_llm", return_value=fake_llm):
            self.assertEqual(self.client.post("/api/chat", json=sample_payload()).status_code, 200)
            self.assertEqual(self.client.post("/api/chat", json=sample_payload()).status_code, 200)
            res3 = self.client.post("/api/chat", json=sample_payload())
            self.assertEqual(res3.status_code, 429)

    # ---------- Validation ----------
    def test_chat_validation_rejects_empty_message(self) -> None:
        res = self.client.post("/api/chat", json=sample_payload(message=""))
        self.assertEqual(res.status_code, 422)


if __name__ == "__main__":
    unittest.main()
