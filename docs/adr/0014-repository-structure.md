# ADR-0014: リポジトリ構成 — submodule も全面 monorepo も採らず、学習リポを `from-genai-to-agentic-ai` に集める

- **Status**: 承認済み(2026-12-13。承認者 GitHub アカウント `Fukuchan77` が方向を決め、本 ADR のマージで承認した)
- **Date**: 2026-12-13
- **仕様根拠**: [`specs/017-repository-structure/spec.md`](../../specs/017-repository-structure/spec.md) R1〜R6、調査記録 [`specs/017-repository-structure/research.md`](../../specs/017-repository-structure/research.md)、
  [ADR-0003](./0003-consolidation-direction.md)(統合の向き)、[ADR-0007](./0007-fastapi-single-source-of-truth.md)(`services/api` の一本化)、
  [`dependency-policy.md`](../dependency-policy.md) §9(版の 3 区分)

散文は日本語、識別子・型・パス・コードは英語(`spec.json` `language: ja`)。

## Context

6 リポジトリ(ハブ、`next-agentic-stack`、`pydantic-ai-sandbox`、`from-genai-to-agentic-ai`、`secure-dev-roadmap`、`genai-lab-ts`)が大きくなり、全体に追いつくのが難しい。
承認者は、ハブを統合リポジトリとして他を git submodule で取り込む案を挙げ、submodule と monorepo の比較と移行工数の見積りを求めた。

2026-12-13 の実測([`research.md`](../../specs/017-repository-structure/research.md) §1):

- 追跡ファイルは合計約 2,540、直近 30 日に **223 PR** が merge された(うち 85 件、38% が Dependabot)。追いつきにくさの主因は構成よりも PR の量と、同じ方針を 6 か所に入れる作業である。
- 6 リポジトリの間に**コード依存は無い**。つながりは文書リンクと、版・CI・クールダウンをそろえる運用ルール(`dependency-policy.md` §9)だけ。
- Python API(`services/api`)と TypeScript の agentic AI(`packages/agents`)は**すでにハブにある**(ADR-0003・ADR-0007)。
- 版方針は 3 区分(本番 stable / 学習 stable / 検証 canary)。pnpm の `minimumReleaseAge`・`overrides`・`allowBuilds` はワークスペース全体の設定で、区分の違うプロジェクトは 1 つのワークスペースに入らない。

## Decision

1. **submodule は採らない。** 結ぶべきコード依存が無く、ハブの `gitleaks git` は submodule の中身を読まず、Dependabot の pin 更新 PR と横断変更の PR が増え、入口が 2 層になるだけで追いつきやすさが改善しないため。
2. **全面 monorepo(6 → 1)は今は採らない。** 約 17 人日(14〜22)・約 30 PR を要し、区分ごとの設定が衝突し、検証側の失敗がハブの `gate` を止める。
3. **段階統合を採る**(`research.md` §5 の案 C):
   - **C0**: ハブに入口を 1 本置く。`docs/ATLAS.md`(6 リポジトリの役割・区分・現状・直近の変更)と、ローカル一括起動の `mise run up`。
   - **C1**: `genai-lab-ts` を `from-genai-to-agentic-ai` の `labs/` に統合する(履歴を保持。同じ学習区分・同じピンで、文書参照が最も濃い組)。
   - **C2**: `secure-dev-roadmap` を `from-genai-to-agentic-ai` の `security/` に統合する。**本番区分から学習区分へ移す**。3 日クールダウン・zizmor・DAST は別ルートと path filter で維持する。
   - **C3**: `dependency-policy.md` §9.1 / §9.4 / §9.5、constitution、cross-repo review の addendum を実態に合わせる。
4. **統合のベースは `from-genai-to-agentic-ai`**(914 ファイル、ワークスペース、curriculum、spec、`.sdd`、mutation・e2e の CI を持つ。動かす量が最少)。`genai-lab-ts` をベースにすると +1〜2 人日、`secure-dev-roadmap` をベースにすると学習 2 リポの方針を合わせる側になり手戻りが大きい。
5. **ハブ、`next-agentic-stack`、`pydantic-ai-sandbox` は独立のまま。** 検証の canary や先行 runtime の失敗がハブの `gate` を止めないこと自体が、検証区分の目的である。
6. 結果は **6 → 4 リポジトリ**(ハブ、`from-genai`(+ `labs/` + `security/`)、`next-agentic-stack`、`pydantic-ai-sandbox`)。見積りは約 6.5〜9 人日・約 14 PR(±30%)。

## Consequences

- C0 は ADR の承認前でも着手できる(構成を変えず、後戻りもない)。C1 以降は、本 ADR のマージと各段の判断ゲートの後に着手する。
- 統合は履歴を保持する(`git subtree` または `git filter-repo` + merge commit)。**squash は使わない**: `.gitleaksignore` の指紋はコミットとパスを含み、取り込み後に `mise run secret-scan:report` で作り直す必要がある。
- `dependabot.yml` はリポジトリルートに 1 つだけなので、統合先で 1 ファイルにまとめる。path filter で必須チェックが pending のままになるのを避けるため、`if: always()` の集約ジョブを置く。
- 統合した旧リポジトリは README を残して archive する。PR・issue・Dependabot 履歴は移らないので、文書中の PR 番号は「旧 repo #NN」と書く。
- `dependency-policy.md` §9.1 の区分表で `secure-dev-roadmap` が本番から学習に移る。クールダウン(§9.5)の行は値を変えない。
- branch protection の必須チェック名の変更は GitHub の設定で、承認者の手作業になる。

## 再検討条件

- Turborepo の Python 対応が GA になった、または pnpm がプロジェクトごとの `minimumReleaseAge` に対応した(ADR-0003 の再評価条件と同じ。単一ワークスペースの制約が外れる)。
- 直近 30 日の merge PR が 223 件から大きく減らない(C0〜C1 の後でも「追いつけない」が続く)。
- 検証 2 リポジトリの成果をハブへ渡す手順(`dependency-policy.md` §8)が、独立のままだと回らなくなった。
- Dependabot の `gitsubmodule` が cooldown に対応し、かつコード依存が生じた(submodule の再検討。現時点では未確認)。

## 実施記録

- 2026-12-13 C0: ハブ PR #279(本 ADR と spec 017)、PR #280(`docs/ATLAS.md`、`mise run up` / `down` / `atlas`)。
- 2026-12-13 C1: `from-genai-to-agentic-ai` PR #121(`labs/genai-lab-ts`、merge commit、spec `007-genai-lab-import`)。
- 2026-12-13 C2: `from-genai-to-agentic-ai` PR #132(`security/`、merge commit、spec `008-secure-dev-import`)。`secure-dev-roadmap` は本番区分から学習区分へ移った。
- 2026-12-13 C3: 本 PR。`dependency-policy.md` §9、ATLAS、AGENTS.md、`docs/README.md` を 4 リポジトリ構成に合わせた。旧 2 リポジトリのリネーム(`-archive`)とアーカイブは承認者の手作業。
- 残り: ブランチ保護の必須チェック名(`Security CI status` を加えるか)は GitHub の設定で、承認者が決める。
