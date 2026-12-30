# 024-api-model-routing — Traceability

| Requirement | Task | Test |
|-------------|------|------|
| R1 (base URL reaches LiteLLM) | 1, 2 | `services/api/tests/unit/llm/test_model_routing.py` |
| R2 (Ollama default) | 1, 2 | `services/api/tests/unit/llm/test_model_routing.py`, `services/api/tests/unit/agents/test_ollama_base_url_consistency.py` |
| R3 (`ollama_chat` route) | 1, 2 | `services/api/tests/unit/llm/test_model_routing.py`, `services/api/tests/unit/agents/test_chat_agent.py` |
