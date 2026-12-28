# 019-chat-abort-and-limits

## Project Description

`POST /api/chat` は、クライアントが中断してもモデル呼び出しを続け、クライアントが書いた `file` パートの URL をサーバーが取得し、出力トークンと実行時間に上限がなかった。この 3 点を直す。設計判断は [ADR-0013](../../../docs/adr/0013-api-access-guard.md) の追記。

## Requirements

- **R1 (中断)**: クライアントの中断(停止ボタン、切断)で、プロバイダへの生成要求も中断する。
- **R2 (パート型)**: role ごとの許可リストにないパート型は `400` にし、モデルを呼ばない。user は `text`。assistant は `text`、`reasoning`、`step-start`、登録ツールの `tool-<name>`、`dynamic-tool`。
- **R3 (出力上限)**: 1 ステップの出力は `MAX_CHAT_OUTPUT_TOKENS`(2048)まで。
- **R4 (時間上限)**: 1 回の実行は `CHAT_TIMEOUT_MS`(120 秒)まで。
- **R5 (観測)**: 中断または時間切れの実行は、span 属性 `vaz.aborted` とログに残す。ログに本文やツール引数を出さない。

## Design

- route は `req.signal` を `createChatAgent(deps).stream({ abortSignal })` に渡す。
- `@vaz/agents` は `streamText` に `abortSignal`、`maxOutputTokens`、`timeout.totalMs`、`onAbort` を渡す。
- 許可リストは `@vaz/schemas` の `chatRequestSchema` に持つ。`@vaz/tools` は参照できない(依存方向)ので名前を列挙し、登録ツールとのずれはテストで検出する。
- `dynamic-tool` は、モデルが存在しないツールを呼んだときに SDK が作る型。拒否すると、その会話の以後の要求がすべて `400` になる。
- 停止理由の 4 値は変えない([ADR-0004](../../../docs/adr/0004-stop-reason-vocabulary.md))。

## Out of Scope

- セキュリティヘッダー、1 入力の文字数上限。
- 実行指標の DB 保存(`AuditSink.recordRun` を実装する sink がない)。
- 上限で切れた回答の画面通知。
- クライアントが送る assistant のツール結果の真正性(ステートレスな経路の既存の性質)。
