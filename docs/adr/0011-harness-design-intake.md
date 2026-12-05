# ADR-0011: 外部ハーネス設計書の取り込み方 — ハブはレビューと採否、検証は Python ベータレーン

- **Status**: Proposed
- **Date**: 2026-12-05
- **仕様根拠**: [`specs/014-harness-design-intake/spec.md`](../../specs/014-harness-design-intake/spec.md) R1〜R4、[ADR-0003](./0003-consolidation-direction.md)、[`dependency-policy.md`](../dependency-policy.md) §8
- **承認者**: GitHub アカウント `Fukuchan77`(2026-12-05、配置の 3 段階を承認)

散文は日本語、識別子・型・パス・コードは英語(`spec.json` `language: ja`)。

## Context

承認者が「OSS・ローカル実行中心の Agentic AI ハーネス・検証基盤 実装設計書」(Python 主軸)を持ち込んだ。差分は [`agentic-harness-design-review.md`](../agentic-harness-design-review.md) にまとめた。要点は次のとおり。

- 6 層のうち L2(永続・HITL)・L5(評価)・L6(監査)は、ハブに対応する実装がある。
- Cedar 認可、時間窓の累積ガード、MCP ツール定義のピン留め、ハッシュ連鎖の監査台帳、層境界テスト(Python)は、ハブにも兄弟リポジトリにも無い。
- 耐久実行は設計書が DBOS、ハブが Inngest(ADR-0005)で、選択が異なる。
- 設計書の版指定は古く、現行の lock と合わない。

## Decision

1. **新規リポジトリは作らない。** 設計書の範囲は既存 6 リポジトリの役割に収まり、7 つ目を作ると spec・ADR・CI・Dependabot の保守が二重になる(ADR-0003 の統合方針に反する)。
2. **ハブは差分レビューと採否の記録だけを持つ。** 設計書の実装コードはハブへ直接入れない。
3. **未実装 5 項目の実装検証は `pydantic-ai-sandbox`(Python ベータレーン)で行う。** 項目は Cedar 認可、時間窓の累積ガード、MCP ピン留め、ハッシュ連鎖台帳、層境界テスト。検証記録を持って、ハブへ 1 項目 1 PR で取り込む(`dependency-policy.md` §8.2)。
4. **DBOS への置き換えは採らない。** ADR-0005 の判断を維持する。
5. **TypeScript 版(設計書 §7)は今は実装しない。** Cedar の `.cedar` が sandbox で固まった後、`next-agentic-stack` で `@cedar-policy/cedar-wasm` を試す。

## 再検討条件

- sandbox の spec 015 で 5 項目のいずれかが緑になり、取り込み PR を出すとき(その項目の Accepted / Rejected を決める)。
- Inngest が ADR-0005 の撤退基準に該当したとき(DBOS を再比較する)。
- ADR-0001 の MCP 採用トリガーが成立したとき(ピン留めを先に取り込む)。

## 帰結

- 本 ADR は Proposed のまま、各項目の取り込み PR ごとに Status と本文を更新する。
- 設計書のうち外部事実に依存する主張は、取り込み時に一次情報で再検証する。
