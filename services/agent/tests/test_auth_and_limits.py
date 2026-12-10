"""Spec 016 R10-R12: shared-secret auth, `EvalRequest` caps and `/parse` upload limits."""

from __future__ import annotations

from collections.abc import AsyncIterator, Callable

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

    @pytest.mark.parametrize("configured", ["", "   "])
    async def test_a_blank_configured_key_never_matches_an_empty_header(
        self, anonymous_client: AsyncClient, monkeypatch: pytest.MonkeyPatch, configured: str
    ) -> None:
        # compose injects AGENT_SERVICE_KEY="" when the variable is unset.
        monkeypatch.setenv("AGENT_SERVICE_KEY", configured)

        for headers in ({"X-API-Key": ""}, {}):
            response = await anonymous_client.post(
                "/eval/faithfulness", json=_EVAL_BODY, headers=headers
            )
            assert response.status_code == 401
        parse = await anonymous_client.post(
            "/parse", files={"file": ("d.txt", b"x", "text/plain")}, headers={"X-API-Key": ""}
        )
        assert parse.status_code == 401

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


class TestPreParserGate:
    """The gate runs before FastAPI parses the body (spec 016 R10/R12)."""

    async def test_a_chunked_upload_over_the_cap_is_413_before_the_parser_runs(
        self, async_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(parse_route, "MAX_UPLOAD_BYTES", 1024)

        def _boom(*_a: object, **_k: object) -> object:
            raise AssertionError("conversion must not run for an oversized upload")

        monkeypatch.setattr(parse_route, "convert_document", _boom)

        async def _chunks() -> AsyncIterator[bytes]:
            # No Content-Length: httpx streams an async iterator with chunked encoding.
            boundary = (
                b'--b\r\nContent-Disposition: form-data; name="file"; filename="f.txt"\r\n\r\n'
            )
            yield boundary
            for _ in range(4):
                yield b"x" * (1024 * 1024)
            yield b"\r\n--b--\r\n"

        response = await async_client.post(
            "/parse",
            content=_chunks(),
            headers={"Content-Type": "multipart/form-data; boundary=b"},
        )

        assert response.status_code == 413

    async def test_an_unauthenticated_oversized_upload_is_401_not_read(
        self, anonymous_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(parse_route, "MAX_UPLOAD_BYTES", 1024)

        response = await anonymous_client.post(
            "/parse", files={"file": ("big.txt", b"x" * 4096, "text/plain")}
        )

        assert response.status_code == 401


async def _drive_asgi(
    path: str, chunks: list[bytes], headers: list[tuple[bytes, bytes]]
) -> tuple[int, int]:
    """Run the real app over raw ASGI; return (status, number of receive() calls).

    Reading past the last chunk fails the test, so a gate that stops early is the only
    way to pass; a spy on `receive` is what proves the body was not consumed.
    """
    reads = 0
    status = 0
    queue = list(chunks)

    async def receive() -> dict[str, object]:
        nonlocal reads
        reads += 1
        if not queue:
            return {"type": "http.disconnect"}
        body = queue.pop(0)
        return {"type": "http.request", "body": body, "more_body": bool(queue)}

    async def send(message: dict[str, object]) -> None:
        nonlocal status
        if message["type"] == "http.response.start":
            status = int(message["status"])  # type: ignore[arg-type]

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "headers": headers,
        "client": ("127.0.0.1", 1),
        "server": ("test", 80),
    }
    await app(scope, receive, send)  # type: ignore[arg-type]
    return status, reads


class TestGateReadsNoBodyBeforeDeciding:
    """Direct-ASGI proof that the middleware, not the route, makes the decision."""

    async def test_an_unauthenticated_upload_is_refused_with_zero_body_reads(self) -> None:
        status, reads = await _drive_asgi(
            "/parse",
            [b"x" * 1024] * 8,
            [(b"content-type", b"multipart/form-data; boundary=b")],
        )

        assert status == 401
        assert reads == 0

    async def test_a_chunked_upload_stops_being_read_once_the_cap_is_crossed(
        self, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        monkeypatch.setattr(parse_route, "MAX_UPLOAD_BYTES", 1024)
        mib = 1024 * 1024
        head = b'--b\r\nContent-Disposition: form-data; name="file"; filename="f.txt"\r\n\r\n'
        # No Content-Length: the gate has to count bytes as they arrive.
        chunks = [head, *(b"x" * mib for _ in range(10))]

        status, reads = await _drive_asgi(
            "/parse",
            chunks,
            [
                (b"content-type", b"multipart/form-data; boundary=b"),
                (b"x-api-key", TEST_SERVICE_KEY.encode()),
            ],
        )

        assert status == 413
        # limit = 1 KiB + 1 MiB slack: head + the first 1 MiB chunk stay under it, the
        # second crosses it, so the remaining nine chunks are never requested.
        assert reads <= 3
