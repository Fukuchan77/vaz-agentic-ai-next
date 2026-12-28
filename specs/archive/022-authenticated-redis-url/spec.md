# 022-authenticated-redis-url

## Project Description

`REDIS_URL` は未設定だと `redis://redis:6379`(認証なし)になった。設計判断は [ADR-0013](../../../docs/adr/0013-api-access-guard.md) の追記。

## Requirements

- **R1 (既定値なし)**: `REDIS_URL` はパスワードのある `redis://` / `rediss://` URL だけを受け付ける。エラーに値を含めない。
- **R2 (worker)**: 満たさなければ起動に失敗する。
- **R3 (DB だけの処理)**: web の DB と ingest CLI は `REDIS_URL` を要求しない。
- **R4 (開発環境)**: `mise run up` の dev サーバーは `.env.local` の値を受け取る。

## Out of Scope

- `services/api` の `REDIS_URL`(別の設定)。
