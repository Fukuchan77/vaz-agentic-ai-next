# 014-harness-design-intake

## Project Description

承認者 `Fukuchan77` が持ち込んだ Agentic AI ハーネス設計書(Python 主軸、6 層)を、新規リポジトリを作らずに既存の 6 リポジトリへ配置する。ハブは差分レビューと採否の記録を持ち、実装検証は Python ベータレーン `pydantic-ai-sandbox` が持つ。

背景: 設計書の L2・L5・L6 はハブに対応する実装がある。Cedar 認可、時間窓の累積ガード、MCP ピン留め、ハッシュ連鎖台帳、層境界テストは未実装である。耐久実行は設計書が DBOS、ハブが Inngest(ADR-0005)で選択が違い、設計書の版指定は現行の lock と合わない。

## Requirements

- **R1 (差分レビュー)**: [`docs/agentic-harness-design-review.md`](../../../docs/agentic-harness-design-review.md) が 6 層ごとに「実装済み / 差分あり / 未実装」を示し、各判定の根拠をハブのソースか兄弟リポジトリの記録に結びつける。
- **R2 (採否の記録)**: [ADR-0011](../../../docs/adr/0011-harness-design-intake.md) が新規リポジトリを作らない判断、DBOS 置き換えを採らない判断、検証の置き場、再検討条件を残す。Status は取り込み PR ごとに更新する。
- **R3 (登録)**: `docs/README.md` の正本の選び方に、本レビューと ADR-0011 を載せる。文書はすべて相対リンクで到達できる(`tests/repo/doc-links.spec.ts`)。
- **R4 (取り込み手順)**: 兄弟リポジトリの検証結果は、`dependency-policy.md` §8.2 の手順(1 項目 1 PR、検証記録へのリンク付き、設定ファイルのコピー禁止)でだけハブへ入れる。

## Non-Functional Requirements

- **NFR-1**: アプリのコード、CI、依存は変更しない(文書のみ)。
- **NFR-2**: 設計書が挙げる外部事実は、取り込み時に一次情報で再検証するまで確定しない。

## Verification

- `tests/repo/doc-links.spec.ts`(相対リンクの到達性)。
- Out of Scope / Future Work: 実装検証は `pydantic-ai-sandbox` の spec 015 で行う。TypeScript 版(設計書 §7)は Cedar の `.cedar` が固まった後に `next-agentic-stack` で試す。
