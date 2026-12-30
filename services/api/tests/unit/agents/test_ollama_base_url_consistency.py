"""Test Ollama base URL consistency between build_model() and OllamaEmbeddingVectorStore.

Verify that the apparent inconsistency is intentional:
- build_model() uses http://localhost:11434 (no /v1) because LiteLLM appends the API path itself
- OllamaEmbeddingVectorStore uses http://localhost:11434/v1 because it calls API directly

This test documents and validates the design decision.
"""

import inspect

from app.agents import chat_agent
from app.agents.chat_agent import build_model
from app.config import Settings
from app.stores import vector_store
from app.stores.vector_store import OllamaEmbeddingVectorStore


def test_ollama_default_base_url_has_no_v1():
    """LiteLLM's `ollama_chat` route appends `/api/chat`, so the base has no `/v1`."""
    from pydantic import SecretStr

    settings = Settings(
        api_key=SecretStr("test-api-key-1234567890"),  # 16+ chars required
        llm_model="ollama:llama3",
        llm_api_key=None,  # Ollama doesn't require API key
        llm_base_url=None,  # Use default
    )

    model = build_model(settings)

    assert model.base_url == "http://localhost:11434"


def test_ollama_embedding_vector_store_needs_v1():
    """Verify that OllamaEmbeddingVectorStore correctly includes /v1 in base URL.

    This test documents that OllamaEmbeddingVectorStore must use
    http://localhost:11434/v1 (WITH /v1) because it calls the Ollama API
    directly without going through LiteLLM.

    Expected behavior:
    - OllamaEmbeddingVectorStore.DEFAULT_BASE_URL = http://localhost:11434/v1
    - Calls POST http://localhost:11434/v1/embeddings directly
    """
    # Verify the default base URL includes /v1
    assert OllamaEmbeddingVectorStore.DEFAULT_BASE_URL == "http://localhost:11434/v1"

    # Verify that when creating a store without explicit base_url,
    # it uses the default WITH /v1
    store = OllamaEmbeddingVectorStore(embedding_model="nomic-embed-text:latest")
    assert store._base_url == "http://localhost:11434/v1"


def test_ollama_consistency_documented_in_code():
    """Verify that the inconsistency is documented with comments in source code.

    After fixing, both files should have comments explaining
    why build_model() uses base_url without /v1 while OllamaEmbeddingVectorStore
    uses base_url with /v1.
    """
    # Check chat_agent.py documents why the Ollama base URL has no /v1
    chat_agent_source = inspect.getsource(chat_agent)
    assert "LiteLLM" in chat_agent_source or "litellm" in chat_agent_source.lower()

    # This test will initially FAIL because documentation is missing
    # After GREEN phase, comments should be added to explain the behavior
    assert "/v1" in chat_agent_source, (
        "chat_agent.py should document why the Ollama base URL has no /v1"
    )

    # Check vector_store.py has documentation about direct API calls
    vector_store_source = inspect.getsource(vector_store.OllamaEmbeddingVectorStore)
    assert "direct" in vector_store_source.lower() or "POST" in vector_store_source, (
        "OllamaEmbeddingVectorStore should document that it calls Ollama API directly"
    )
