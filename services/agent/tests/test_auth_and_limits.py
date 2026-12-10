"""Spec 016 R10-R12: shared-secret auth, `EvalRequest` caps and `/parse` upload limits."""

from __future__ import annotations

from collections.abc import Callable

import pytest
from httpx import AsyncClient

from app.eval.llama import PydanticAIJudgeLLM
from app.main import app
from app.routes import parse as parse_route
from app.routes.eval import get_judge_llm
from app.schemas import MAX_EVAL_CONTEXTS, MAX_EVAL_TEXT_CHARS
from tests.conftest import TEST_SERVICE_KEY

_EVAL_BODY = {"question": "q", "contexts": ["c"], "answer": "a"}
_PROTECTED = ["/eval/faithfulness", "/eval/relevancy"]


class TestServiceKey:
    @pytest.mark.parametrize("path", _PROTECTED)
    async def test_eval_requires_the_key(self, anonymous_client: AsyncClient, path: str) -> None:
        response = await anonymous_client.post(path, json=_EVAL_BODY)

        assert response.status_code == 401

    @pytest.mark.parametrize("path", _PROTECTED)
    async def test_eval_rejects_a_wrong_key(self, anonymous_client: AsyncClient, path: str) -> None:
        response = await anonymous_client.post(
            path, json=_EVAL_BODY, headers={"X-API-Key": "wrong-key"}
        )

        assert response.status_code == 401

    async def test_a_non_ascii_key_is_a_401_not_a_500(self, anonymous_client: AsyncClient) -> None:
        response = await anonymous_client.post(
            "/eval/faithfulness",
            json=_EVAL_BODY,
            headers=[(b"x-api-key", "k\u00e9y".encode())],
        )

        assert response.status_code == 401

    async def test_parse_requires_the_key(self, anonymous_client: AsyncClient) -> None:
        response = await anonymous_client.post(
            "/parse", files={"file": ("doc.txt", b"hello", "text/plain")}
        )

        assert response.status_code == 401

    async def test_unset_key_fails_closed_even_for_a_matching_header(
        self, anonymous_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.delenv("AGENT_SERVICE_KEY", raising=False)

        response = await anonymous_client.post(
            "/eval/faithfulness", json=_EVAL_BODY, headers={"X-API-Key": TEST_SERVICE_KEY}
        )

        assert response.status_code == 401

    async def test_healthz_stays_open(self, anonymous_client: AsyncClient) -> None:
        response = await anonymous_client.get("/healthz")

        assert response.status_code == 200


class TestEvalRequestLimits:
    @pytest.fixture(autouse=True)
    def _fake_judge(  # pyright: ignore[reportUnusedFunction]
        self, judge_llm_factory: Callable[[str], PydanticAIJudgeLLM]
    ) -> None:
        # Body validation is what is under test; never resolve a real provider.
        app.dependency_overrides[get_judge_llm] = lambda: judge_llm_factory("YES")

    async def test_too_many_contexts_is_a_422(self, async_client: AsyncClient) -> None:
        body = {**_EVAL_BODY, "contexts": ["c"] * (MAX_EVAL_CONTEXTS + 1)}

        response = await async_client.post("/eval/faithfulness", json=body)

        assert response.status_code == 422

    async def test_an_overlong_context_or_answer_is_a_422(self, async_client: AsyncClient) -> None:
        long = "x" * (MAX_EVAL_TEXT_CHARS + 1)

        for body in (
            {**_EVAL_BODY, "contexts": [long]},
            {**_EVAL_BODY, "answer": long},
            {**_EVAL_BODY, "question": "q" * 2_001},
        ):
            response = await async_client.post("/eval/relevancy", json=body)
            assert response.status_code == 422


class TestParseUploadLimit:
    async def test_an_upload_over_the_cap_is_a_413(
        self, async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(parse_route, "MAX_UPLOAD_BYTES", 1024)

        response = await async_client.post(
            "/parse", files={"file": ("big.txt", b"x" * 2048, "text/plain")}
        )

        assert response.status_code == 413

    async def test_conversion_runs_off_the_event_loop(
        self, async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        import asyncio
        import threading

        loop_thread = threading.get_ident()
        seen: list[int] = []

        def _fake_convert(*, filename: str, content: bytes) -> object:
            seen.append(threading.get_ident())
            return object()

        monkeypatch.setattr(parse_route, "convert_document", _fake_convert)

        def _fake_chunk(_doc: object, *, source: str) -> list[object]:
            return []

        monkeypatch.setattr(parse_route, "chunk_document", _fake_chunk)

        response = await async_client.post(
            "/parse", files={"file": ("doc.txt", b"hello", "text/plain")}
        )

        assert response.status_code == 200
        assert response.json() == []
        assert seen
        assert seen[0] != loop_thread
        await asyncio.sleep(0)
