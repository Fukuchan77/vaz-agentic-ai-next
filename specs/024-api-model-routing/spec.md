# 024-api-model-routing

## Project Description

`services/api` を実機の Ollama 0.40.26 で確かめたところ、次の 2 点が見つかった。

- アプリは `FallbackModel` でモデルを包むため、モデルの `settings` に入れた接続先が使われず、`LLM_BASE_URL` が無視された。
- LiteLLM の `ollama/` 経路は `/api/generate` を使う。ツールがあると返答が JSON になり、推論の文章が混ざることがあった。

## Requirements

- **R1 (接続先)**: `LLM_BASE_URL` は、`FallbackModel` を通した要求でも LiteLLM に渡る。
- **R2 (Ollama の既定)**: `LLM_BASE_URL` がなければ、Ollama は `http://localhost:11434` を使う。
- **R3 (Ollama の経路)**: `ollama:<model>` は LiteLLM の `ollama_chat/<model>` に変換する。

## Out of Scope

- 設定値 `LLM_MODEL` の書き方(`ollama:` のまま)。
- 埋め込みの接続先(`EMBEDDING_BASE_URL`)。

## Compatibility

- `LLM_BASE_URL` を設定していた環境は、要求の送り先が既定から設定値に変わる。Ollama では末尾に `/v1` を付けない。
- ツールを登録する場合、Ollama のモデルはツール呼び出しに対応している必要がある。
