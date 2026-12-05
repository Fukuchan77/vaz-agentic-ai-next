# Agentic AI ハーネス設計書(OSS・ローカル実行)の差分レビュー

- **検証日**: 2026-12-05
- **対象**: 承認者 GitHub アカウント `Fukuchan77` が持ち込んだ設計書「OSS・ローカル実行中心の Agentic AI ハーネス・検証基盤 実装設計書」(Python 主軸、TypeScript 対応表つき。以下「設計書」)
- **目的**: 設計書の 6 層(L1〜L6)を、このハブと兄弟リポジトリの現状実装に突き合わせ、「すでにある」「差分あり」「未実装」を分ける。採否は ADR に残す。
- **方法**: 6 リポジトリのソースと文書を直接照合した。設計書が挙げる外部事実(CVE、ツールの版、各社の事例)は一次情報で再検証していない。外部事実に依存する判断は、spec 015 の検証が済むまで確定しない。

散文は日本語、識別子・型・パス・コードは英語。

---

## 1. 結論

- 設計書は新規リポジトリにしない。実装済みの部分はハブにあり、未実装の部分は兄弟の Python レーン `pydantic-ai-sandbox` で先に検証する(ADR-0003 の統合方針、[`dependency-policy.md`](./dependency-policy.md) §8 のベータレーン手順)。
- 設計書をそのままハブへ入れない。理由は 3 つある。(1) 耐久実行がハブは Inngest([ADR-0005](./adr/0005-durable-workflow-engine.md))、設計書は DBOS で、選択が違う。(2) 設計書の版指定(Python 3.12、pydantic-ai 0.1 など)は古く、ハブの現状(`services/api` は Python 3.14)と合わない。(3) Cedar・WORM 台帳・Kata/gVisor は、ハブにも sandbox にもまだ無い。
- 採否の判断は [ADR-0011](./adr/0011-harness-design-intake.md)(Proposed)に残し、実装検証は sandbox の spec 015 に置く。

## 2. 層ごとの対応表

状態の語彙は 3 値: **実装済み** / **差分あり** / **未実装**。

| 層 | 設計書の要求 | ハブ・兄弟の現状 | 状態 |
|---|---|---|---|
| L1 意図・コンテキスト | `AGENTS.md` 200 行以下、`SKILL.md` の段階的開示、ツール 15 個以内、プレフィックス固定 | [`guide/context-engineering.md`](./guide/context-engineering.md) が正本。ハブの `AGENTS.md` は 113 行。行数上限をテストで強制する仕組みは無い | 差分あり |
| L2 永続実行 | DBOS + PydanticAI、冪等性キー、有界リトライ、非同期 HITL | ハブは Inngest で再起動を跨ぐ中断・再開を実装済み([ADR-0005](./adr/0005-durable-workflow-engine.md))。冪等性キーは `submitApproval` が `"<jobId>:<stepId>"` で付与し、書き込みは冪等。DBOS 版は `pydantic-ai-sandbox` の `patterns/hitl` にある | 実装済み(エンジンが別) |
| L2 リトライ上限 | 内側 3 回・外側 2 回、超過で人間へエスカレーション | `stopWhen: isStepCount(5)` と停止理由の語彙([ADR-0004](./adr/0004-stop-reason-vocabulary.md))はある。内側・外側の 2 段上限と `ESCALATED_TO_HUMAN` 状態は無い | 差分あり |
| L3 隔離実行 | 使い捨てサンドボックス(`--network=none`、Kata/gVisor)、Credential Proxy | コンテナ実行の隔離層は無い。egress 方針のガードは `tests/repo/egress-policy-bypass.spec.ts` | 未実装 |
| L3 MCP | STDIO 禁止、ツール定義の SHA-256 ピン留め | MCP の採否は [ADR-0001](./adr/0001-mcp-position.md)。ハッシュピン留めは無い | 未実装 |
| L4 ポリシー | Cedar による引数レベル認可、時間窓の累積ガード、テスト改ざん防止フック | 独立 2 ゲート(HITL の `needsApproval` と `RECIPIENT_ALLOWLIST`)がある([`approval-policy.ts`](../packages/agents/src/approval-policy.ts))。ポリシーはコード内で、Cedar のような外部定義言語は無い。時間窓の累積上限は無い(`JOB_TOKEN_BUDGET` は承認再開時のトークン予算で別物) | 差分あり |
| L5 決定論検証 | Ruff・ty・import-linter、Hypothesis、mutmut | ハブは Biome・tsc・Vitest の 3 層 evals([`packages/evals`](../packages/evals/src/judge.ts))。`services/api` は ruff と ty。Stryker は `from-genai-to-agentic-ai`。import-linter、mutmut は無い | 差分あり |
| L5 評価 | Promptfoo、較正済み PoLL(κ > 0.6) | tier-1〜3 の evals と LLM ジャッジはある。ジャッジの κ 較正と異系統パネルは無い | 差分あり |
| L6 可観測性 | OTel、Arize Phoenix、`corp.agent.*` 属性 | `services/api` は `observability.py`(Logfire)。Phoenix は未導入(継承 spec にのみ記述がある) | 差分あり |
| L6 監査 | 12 項目のハッシュ連鎖台帳、UPDATE/DELETE 権限剥奪、WORM アーカイブ | `audit_log` テーブルと単一発火点の監査フック([`audit-hook.ts`](../packages/agents/src/audit-hook.ts))はある([`schema.ts`](../packages/db/src/schema.ts))。ハッシュ連鎖・権限剥奪・WORM は無い | 差分あり |
| L6 PII | 4 層マスキング | ログは生プロンプトを出さない契約(`AGENTS.md` の Privacy Contract)。PII 検知・トークン化の層は無い | 差分あり |

## 3. 設計書にあって、ハブに無い主要項目

次の 5 つは、独立した検証価値がある未実装項目として spec 015(`pydantic-ai-sandbox`)で試す。

1. **Cedar による引数レベル認可**(`cedarpy`)。ハブの `RECIPIENT_ALLOWLIST` と独立 2 ゲートを置き換えるのではなく、ポリシー定義を外出しできるかを見る。
2. **時間窓の累積ガード**(分割回避=Smurfing 対策)。承認の有無と別に、同一ユーザーの短時間の連続実行を決定論で止める。
3. **MCP ツール定義の SHA-256 ピン留め**。ADR-0001 の再検討条件が満たされたときの前提になる。
4. **ハッシュ連鎖の監査台帳**。`audit_log` の改ざん検知を足す案。ハブの Single-Writer 原則(DB は TS が書く)と衝突するため、Python 側で書く形はハブへ持ち込まない。台帳の形式だけを検証する。
5. **import-linter 相当の層境界テスト**。ハブは TS の一方向依存グラフを持つ。Python レーン(`services/api`)に同じ境界テストが要るかを見る。

## 4. 設計書のうち採らない・保留にするもの

- **DBOS への置き換え**: 採らない。Inngest で R3.7(再起動跨ぎ)・R3.8(翌日承認)が通っており、撤退基準は ADR-0005 にある。DBOS は sandbox の比較用に残す。
- **TypeScript 版の対応表(設計書 §7)**: 今は実装しない。Biome、Vitest、`from-genai-to-agentic-ai` の Stryker で足りる。`@cedar-policy/cedar-wasm` は sandbox で `.cedar` が固まってから `next-agentic-stack` で試す。
- **Kata/gVisor と MinIO WORM**: 本番インフラの話で、ハブの現スコープ(ローカルと CI)を超える。保留。
- **設計書の版指定**: 採らない。現行の lock が正本で、取り込み時に再解決する。

## 5. 取り込みの手順

1. sandbox で spec 015 を進め、各項目を `pytest` の Red → Green で検証する。
2. 検証記録を持って、ハブへ 1 項目 1 PR で取り込む([`dependency-policy.md`](./dependency-policy.md) §8.2)。
3. 取り込むときに ADR-0011 を Accepted または Rejected にし、本書の状態列を更新する。

関連: [`guide/harness-engineering.md`](./guide/harness-engineering.md)、[`agentic-engineering-review.md`](./agentic-engineering-review.md)、[`owasp-agentic-threats-mitigations-mapping.md`](./owasp-agentic-threats-mitigations-mapping.md)、[`cross-repo-adoption-backlog.md`](./cross-repo-adoption-backlog.md)
