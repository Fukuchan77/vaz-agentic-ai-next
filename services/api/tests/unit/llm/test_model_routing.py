"""What the app's model chain actually hands to LiteLLM.

Asserts on the `acompletion` call rather than on model attributes: the chain is
built through `FallbackModel`, which does not apply a member model's own
`settings` at request time, so a value can sit on the model and never be sent.
"""

from unittest.mock import AsyncMock
from unittest.mock import patch

import pytest
from litellm import ModelResponse
from pydantic_ai import Agent
from pydantic_ai import models

from app.llm.factory import build_fallback_model
from tests.conftest import build_test_settings


async def _completion_kwargs(**overrides: object) -> dict[str, object]:
    """Run one request through the app's model chain with LiteLLM stubbed out."""
    settings = build_test_settings(**overrides)
    response = ModelResponse(
        choices=[{"message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}],
        usage={"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
    )
    completion = AsyncMock(return_value=response)
    with (
        patch("pydantic_ai_litellm.litellm_model.acompletion", completion),
        models.override_allow_model_requests(True),
    ):
        await Agent(build_fallback_model(settings)).run("hi")
    assert completion.await_args is not None
    return completion.await_args.kwargs


@pytest.mark.parametrize(
    ("llm_model", "base_url", "expected"),
    [
        ("ollama:llama3.2", None, "http://localhost:11434"),
        ("ollama:llama3.2", "http://localhost:12345", "http://localhost:12345"),
        ("openai:gpt-4o", "https://proxy.example.com/v1", "https://proxy.example.com/v1"),
    ],
)
async def test_base_url_reaches_litellm(
    llm_model: str, base_url: str | None, expected: str
) -> None:
    """The configured (or Ollama default) endpoint is the one LiteLLM is called with."""
    kwargs = await _completion_kwargs(llm_model=llm_model, llm_base_url=base_url)

    assert kwargs["api_base"] == expected


async def test_ollama_uses_the_chat_endpoint_route() -> None:
    """`ollama/` emulates tools in the prompt; `ollama_chat/` sends them natively."""
    kwargs = await _completion_kwargs(llm_model="ollama:granite4.2:8b", llm_base_url=None)

    assert kwargs["model"] == "ollama_chat/granite4.2:8b"
