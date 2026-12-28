# 021-chat-headers-and-text-cap

## Project Description

web はセキュリティ応答ヘッダーを返さず、チャットの入力はリクエスト全体の byte 上限しかなかった。設計判断は [ADR-0013](../../../docs/adr/0013-api-access-guard.md) の追記。

## Requirements

- **R1 (ヘッダー)**: 全パスの応答に `X-Content-Type-Options`、`Referrer-Policy`、`X-Frame-Options`、`Permissions-Policy` を付ける。
- **R2 (文字数)**: user の 1 メッセージの text パートの合計が `MAX_USER_TEXT_CHARS`(8000)を超えたら `400`。`text` が文字列でない text パートも `400`。assistant のテキストは数えない。
- **R3 (入力欄)**: チャットの入力欄は同じ値を `maxLength` にする。

## Out of Scope

- script / style を制限する CSP、HSTS。
