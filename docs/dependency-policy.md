# Dependency Advisory Response Runbook

- **関連**: [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)（`overrides`/`allowBuilds`/`minimumReleaseAge` の単一正本）、
  [`AGENTS.md`](../AGENTS.md) の Supply chain gate 項

散文は日本語、識別子・型・パス・コードは英語（`spec.json` `language: ja`）。

---

## 対象

`pnpm audit --audit-level=moderate` が新規 advisory で失敗したとき（CI の `audit` ジョブ、
pre-commit フック、`mise run check` のいずれか）にどう対応するかの定型手順。2026-07-22〜24 に
実際に発生した 19 advisory（`next`/`next-auth`/`sharp`/`js-yaml`/`brace-expansion`）の対応が
本手順の初回実例であり、`pnpm-workspace.yaml` の `overrides` コメントに実例が残っている。

## 1. 検知

CI の `tests` ワークフローが `audit` ジョブ（`unit` から分離済み — 分離前は `unit`
内の直列ステップ）で失敗する。または `.githooks/pre-commit` 経由でローカル `git commit` が
`mise run audit` で止まる。**コード変更が原因でない CI 赤**はまず advisory 起因を疑う。

変更がなくても新規 advisory は降ってくるため、日次の `security-daily` ワークフローが 3 レーン
すべてを見ている: `audit` ジョブ(`pnpm audit`)、`py-audit` ジョブ(`mise run py:audit`)、
`api-audit` ジョブ(`mise run api:audit`)。Python 側は `python.yml` が `services/agent/**`、
`api.yml` が `services/api/**` にパスフィルタされており、そのレーンを触る PR が来ない限り
`py:check` / `api:check` は発火しないため、この 2 ジョブがそれぞれの唯一の常設検知網になる。
`api-audit` は 2026-09-22 の依存更新で追加した — `services/api` は 006 の import 以降この網から
漏れており、**リポジトリ最多の `--ignore-vuln`(9 エントリ / 14 件抑制)を抱えたレーンが無監視**
だった。レーンが抜けても CI は赤にならず「ただ見ていない」だけになるので、
`tests/repo/ci-workflows.spec.ts` が mise の `*:audit` タスクとこのワークフローの対応をガードする。
2026-09-09〜11 の `security-daily` 3 連続失敗(js-yaml GHSA-2883-xcg3-v3hh、head SHA は不変)が
この経路の実例で、原因は「override が pin した 4.3.1 自身に新しい advisory が出た」ことだった。

## 2. 棚卸し

```sh
pnpm audit --audit-level=moderate --json > /tmp/audit.json
```

JSON 出力から各 advisory について次を確認する:

- 影響パッケージが**直接依存**（`apps/web/package.json` 等）か**推移的依存**か
- 修正版が存在するか（`vulnerable_versions` / `patched_versions`）
- 経路（`via` チェーン）— 本番依存経路か dev-only 経路か（対応の緊急度が変わる）

## 3. 対応 4 段階の選択基準

advisory ごとに、上から順に当てはまる最初の手段を選ぶ(番号が小さいほど優先)。

| # | 手段 | 適用条件 | 実装箇所 |
| --- | --- | --- | --- |
| 1 | **直接依存バンプ** | 影響パッケージが直接依存で、修正版が `package.json` の許容範囲内(またはメジャーバンプが許容できる) | `apps/web/package.json`(または該当 `packages/*/package.json`) |
| 2 | **範囲内 lockfile 更新** | 影響パッケージが直接依存の許容範囲内(`^`/`~`)にすでに修正版がある — バンプ不要で `pnpm install`/`pnpm update` のみで解決 | `pnpm-lock.yaml`(コマンド実行のみ、手動編集しない) |
| 3 | **override** | 影響パッケージが**推移的依存**で、上位パッケージ(例: `next`)の依存範囲が修正版を含まない | `pnpm-workspace.yaml` `overrides` |
| 4 | **ignoreGhsas** | 修正版が**存在しない**、または存在するが `minimumReleaseAge`(24h)未達で解決不能 — 一時的な監査除外 | `pnpm-workspace.yaml` `auditConfig.ignoreGhsas` |

4 段階すべてに共通する制約: **env・CI 変数での等価設定は行わない**。すべて
`pnpm-workspace.yaml`(または `package.json`)への committed change とし、理由をコメントで残す。

override を追加する際のコメント規約(既存の 4 件が実例):

```yaml
# <package>: <vulnerable-range> (via <upstream>) has <vuln-summary> (<GHSA-ID>);
# patched in <patched-version>. <撤去条件>.
```

## 4. 検証手順

対応後は必ず以下を通す(順不同ではなく、この順で実行する — audit だけ通しても壊れた
lockfile/依存解決を検出できないため):

```sh
pnpm install                              # lockfile 再解決を確認
mise run check                            # lint + typecheck + test:run + audit + lint:model-ids
NODE_ENV=production mise run build        # next build がクリーンに完走することを確認
mise run test:e2e                         # Playwright 側を触った場合のみ(pre-push と同じゲート)
```

`mise run check` が `audit` を含むため、`pnpm audit --audit-level=moderate` が exit 0 になった
時点で棚卸しした advisory がすべて解消されたことが確認できる。

Python サイドカー(`services/agent`)を触った場合は、上記に加えて:

```sh
mise run py:check                         # uv sync + ruff + pyright + pytest + py:audit
```

`py:check` の最終段が `py:audit`(= `uv run --frozen pip-audit`)なので、これが exit 0 なら
Python 側 advisory も解消済み。`uv lock --upgrade` 後は `pyproject.toml` の floor 引き上げ要否も
判断する — 同ファイル冒頭のコメントどおり、**メジャー跨ぎ、または 0.x のマイナー跨ぎ**のときだけ
引き上げ、同一メジャー内のドリフトは floor を触らない。

## 5. `minimumReleaseAge` / `minimumReleaseAgeExclude` との関係

`pnpm-workspace.yaml` の `minimumReleaseAge: 1440`(24h)は、公開直後の悪意あるパッケージが
検知・撤回される前の危険な窓を避けるための既定ポリシーであり、advisory 対応でも**維持する**。

- 通常の advisory 対応(上記 4 段階)では、選んだ修正版が 24h 超経過していれば
  `minimumReleaseAge` に抵触せず解決できる。
- **抵触するケース**(公開直後の緊急パッチを今すぐ取り込む必要がある場合)は
  `minimumReleaseAgeExclude` に対象パッケージを個別・期限付きで追加する。
  期限を過ぎたら `minimumReleaseAgeExclude` のエントリを削除する(既定ポリシーへ復帰)。
- `minimumReleaseAge` そのものを下げる/無効化することは行わない(「等価な緩和策で
  ポリシーを迂回しない」原則に反する)。

## 6. override / ignoreGhsas / ignore-vuln の撤去条件表

各エントリは撤去条件を宣言し、条件が成立したら**追加コミットで撤去する**(放置しない)。
Python 側の `pip-audit --ignore-vuln`(`mise.toml` の `py:audit` / `api:audit`)も同じ表で追跡する —
置き場所が違うだけで、「一時的な監査除外に再評価期限を付ける」という扱いは共通。除外理由の本文は
`mise.toml` の各タスクのコメントが正本で、この表はそこへの索引と再評価期限の台帳として使う。

| エントリ | 種別 | 撤去条件 | 状態(2026-09-22 再検証) |
| --- | --- | --- | --- |
| `PYSEC-2026-3740` (nltk) | pip-audit `--ignore-vuln`(`py:audit` / `api:audit`) | **撤去済み(2026-11-14)** — `llama-index-core` → `nltk`(推移的)の pathsec sandbox bypass(GHSA-8mgp-746c-j5xp / CVE-2026-81726)。追加時点では修正版が存在しなかった(PyPI 最新 3.10.3 が該当版)。宣言していた撤去条件(「nltk の修正版が公開されたら取り込み、このエントリを撤去する」)が成立 | 撤去済み(2026-11-14 — 両レーンの `uv.lock` が修正版 nltk **3.10.4** に解決済みで、`--ignore-vuln` なしの `pip-audit` が `services/agent` で 0 件、`services/api` で chromadb の 3 件のみ。再評価期限 2026-12-11 より前に条件成立) |
| `PYSEC-2026-161` / `-248` / `-249` / `-2280` / `-2281` (starlette) | pip-audit `--ignore-vuln`(`api:audit`) | **撤去済み(2026-10-03)** — `services/api` の `starlette<1.0` は slowapi 0.1.10 のための load-bearing pin だった。slowapi を `limits` 直結の自前実装(`app/middleware/rate_limit.py`)に置き換えて cap を外し、`starlette>=1.3.1`(5 件すべての修正を含む最初の版)を直接依存として宣言した。検証は `pydantic-ai-sandbox` の `patterns/rate-limit/`(PR #40)と同リポジトリの `docs/hub-intake-2026-10.md` §2 | 撤去済み(2026-10-03 — starlette 1.7.0 に解決、`--ignore-vuln` なしの `pip-audit` で starlette の検出 0 件) |
| `CVE-2026-45830` / `-45831` / `-45833` (chromadb) | pip-audit `--ignore-vuln`(`api:audit`) | chromadb 0.6.3 のマルチテナント認可欠陥 2 件 + `trust_remote_code` 経由の RCE 1 件。**3 件とも `fixed_in: []`** で、affected range は最新版まで覆うため cap(`chromadb<1.0`)を外しても解消しない = #4。`app/stores/vector_store/chroma.py` は `PersistentClient` / `Client()`(組み込み・in-process)しか構築せず、Chroma サーバ・テナント・RBAC を一切使わないため到達不能。**`HttpClient` へ切り替える / 独立 Chroma サーバに接続する変更が入る前に必ず再評価する**(その時点で 3 件すべて reachable になる) | 維持中(再評価期限 2027-01-20。2026-09-22 再検証: chromadb 最新はなお 1.5.9、3 件とも修正リリースなし。除外理由の本文は `mise.toml` の `api:audit` コメント Group 1) |
| `CVE-2026-111182` / `-111186` / `-111189` / `-120506` (orjson) | pip-audit `--ignore-vuln`(`api:audit`) | orjson 3.13.0(chromadb の推移的依存のみ)の key-cache 衝突 1 件、compact serializer のヒープオーバーフロー 2 件、解放済み memoryview の読み出し 1 件(PYSEC-2026-4403〜4406)。**修正版は未公開**(3.13.0 が PyPI 最新、OSV は `last_affected: 3.13.0`)。chromadb が orjson を呼ぶのは HTTP クライアント/サーバのモジュールだけで組み込みクライアントは読み込まず、FastAPI の eager import も `ORJSONResponse` を使わない限り呼ばれない(2026-12-11 計測: 全 1607 テストで loads/dumps 呼び出し 0 回)。**修正版の orjson が公開されたら lock を上げてエントリを撤去する**。`chromadb.HttpClient`・`ORJSONResponse`・`app/` からの直接 import のいずれかを入れる前に再評価する | 維持中(再評価期限 2027-01-20。2026-12-11 追加。除外理由の本文は `mise.toml` の `api:audit` コメント Group 3) |
| `CVE-2026-137940` (pillow) | pip-audit `--ignore-vuln`(`py:audit` / `api:audit`) | pillow 13.0.0 の `ImageMath` 整数除算でプロセスが落ちる。修正版は未公開、`ImageMath` はこのリポジトリにも依存パッケージにも呼び出しがない。**修正版の pillow が公開されたら lock を上げて撤去する**。`PIL.ImageMath` を使う前に再評価する | 維持中(2026-12-22 追加、2026-12-28 再確認、再評価期限 2027-01-20) |
| `rimraf@5>glob` → `14.0.7` | override | **撤去済み(2026-12-22)** — gaxios 8.4.0 に解決され、rimraf@5 / glob@10 が依存ツリーから消えた | 撤去済み |
| `js-yaml@>=4.0.0 <4.3.2` → `^4.3.2` | override | **撤去済み(2026-09-19)** — `openapi-typescript` → `@redocly/openapi-core`(dev-only)の quadratic-CPU DoS 3件: merge-key(GHSA-52cp-r559-cp3m、patched 4.3.0)、`!!omap`(GHSA-5p4m-2wfm-xmqj / CVE-2026-59870、patched 4.3.1)、`maxTotalMergeKeys` が空 merge source に対して CPU を制限しない(GHSA-2883-xcg3-v3hh、patched 4.3.2)。射程は 2 度拡大したが理由は同一で、**この override が pin した patch 版がそのまま実解決版になるため、次の advisory が旧射程の外側に落ちる**(`<4.3.0` は 4.3.0 を、`<4.3.1` は 4.3.1 を取りこぼした)。宣言していた撤去条件(「`openapi-typescript` が pin する `@redocly/openapi-core` の `js-yaml` 範囲が `>=4.3.2` へ上がった時点」)が成立 | 撤去済み(2026-09-19 — `openapi-typescript` 7.13.0 が解決する `@redocly/openapi-core` が 1.34.18 → **1.34.20** に上がり、その `js-yaml` 依存が exact pin `4.3.2` になった。override を外して再解決しても js-yaml は 4.3.2 のままで 4.3.0 に戻らず、`pnpm audit --audit-level=moderate` も clean) |
| `postcss@<8.5.18` | override | **撤去済み(2026-08-08)** — `next` 16.3.0 が `postcss` 8.5.23 を直接 pin し、宣言していた撤去条件(「next の pin が `>=8.5.18` に達したら」)が成立。override 無しで 8.5.23/8.5.25 に解決することを確認 | 撤去済み |
| `sharp@<0.35.0` | override | **撤去済み(2026-08-08)** — `next` 16.3.0 stable の依存範囲が `^0.35.3` になり撤去条件成立。override 無しで 0.35.3 に解決 | 撤去済み |
| `nanoid@<3.3.17` | override | **撤去済み(2026-08-08)** — GHSA-2v37-7h3g-55p8 対応で一時追加(lock の 3.3.16 が patch 前で、推移的依存をコマンドで更新する手段がなかったため)。上記 postcss バンプで subtree が再解決され 3.3.17 に到達、「将来の再解決で自然解消」という撤去条件どおり不要化 | 撤去済み(2026-08-08) |
| `brace-expansion@>=2.0.0 <2.1.2` → `^5.0.8` | override | **撤去済み(2026-08-08)** — `minimatch` の依存側が 2.1.4 に解決され、advisory(GHSA-mh99-v99m-4gvg)が報告されなくなった | 撤去済み |
| `nanoid@<3.3.18` → `^3.3.18` | override | **撤去済み(2026-08-22)** — 2026-08-16 に再追加(GHSA-2v37-7h3g-55p8 の `patched_versions` が `>=3.3.18` へ拡大し、lockfile が 3.3.17 に固定されていたため)。宣言していた撤去条件の後段「override を外した fresh resolve で `pnpm audit` が clean のまま」が成立。`postcss@8.5.23`/`8.5.25` の依存範囲は `^3.3.16` のままだが、fresh resolve は範囲内の最新である 3.3.18 を選ぶため override 無しで clean | 撤去済み(2026-08-22) |

撤去は「override を外す → `pnpm install` で再解決 → `pnpm audit --audit-level=moderate` が clean のままであることを確認」という手順で 1 件ずつ検証した(2026-08-08 / 2026-08-22 / 2026-09-19 とも同手順)。

撤去手順: 対象パッケージの `pnpm why <package>` で依存範囲を確認 → override を削除 →
`pnpm install` → `mise run check` green を確認 → コミット。

### `ignoreGhsas` の書式例

2026-09-19 時点で `pnpm-workspace.yaml` の `overrides` は**ゼロ件**(上表のとおり全件撤去済み)であり、
`pnpm-workspace.yaml` は `auditConfig.ignoreGhsas` も**空で導入していない**(修正版のない
advisory が今のところ存在しないため)。必要になった時点で以下の書式で追加する:

```yaml
auditConfig:
  ignoreGhsas:
    # GHSA-xxxx-xxxx-xxxx: <(a) advisory の内容を1行で>
    # 除外理由: <(b) 修正版が存在しない/minimumReleaseAge 未達 などの具体的理由>
    # 再評価期限: <(c) YYYY-MM-DD — この日までに再度 pnpm audit で解消可否を確認する>
    - GHSA-xxxx-xxxx-xxxx
```

**運用ルール**: `ignoreGhsas` のエントリは**一時的**なものであり、`pnpm-workspace.yaml`
に触れる PR ごとにレビューする(その PR の変更内容と無関係でも、diff に含まれていれば確認
対象とする)。再評価期限を超過したエントリは lint 違反と同等の技術的負債として扱い、
次にその PR で `pnpm-workspace.yaml` を触る際に解消(修正版の再確認・撤去、または期限延長の
明示的な再判断)を行う。期限延長は「延長した」ことが分かるよう日付を更新し、無言での
先延ばしは行わない。

## 7. 自動依存更新ボット(Dependabot)の運用ルール

**導入済み**(X-15、`.github/dependabot.yml`)。npm ワークスペース(`/`)、Python 2 レーン
(`/services/agent`・`/services/api`、uv)、GitHub Actions pin(`/`)、コンテナイメージ
(`docker` = 3 つの Dockerfile / `docker-compose` = `/docker-compose.yml`)を weekly で見る。
`security-daily.yml` は脆弱版を**検知**するだけで更新を提案しないため、その穴を埋めるのが
Dependabot の役割という位置づけ。

コンテナイメージの 2 ecosystem は 2026-09-22 に追加した。base image は `docker build` 時に
解決されどのロックファイルにも現れないため、`pnpm audit` / `pip-audit` / `security-daily.yml` の
**いずれからも見えない** — Dependabot がこのカテゴリの唯一の検知経路になる。実害の証拠として、
`docker-compose.yml` は `inngest/inngest:v1.19.3` に留まり最新 v1.45.1 との差が 26 マイナーに
達していたが、CI の何一つそれを指摘できていなかった。`tests/repo/dependabot.spec.ts` が
「Dockerfile を持つディレクトリはすべて `docker` ブロックで被覆されている」ことをリポジトリ実態から
導出して検証するので、Dockerfile を新設して設定を忘れるとビルドが落ちる。

ただし `apps/worker/Dockerfile` の `FROM node:${NODE_VERSION}-slim` は ARG 補間のため Dependabot が
解決できず、この網の外にある。同ファイルの `ARG NODE_VERSION` / `ARG PNPM_VERSION` は
`mise.toml` の `[tools] node` と root `package.json` の `packageManager` を正本とし、
`tests/repo/container-toolchain-pins.spec.ts` がその一致を固定する。このガードは 2026-09-22 の
pnpm 11→12 更新が Dockerfile を 11.10.0 に置き去りにしたまま全ゲート green だった実例に由来する
(`mise run check` はこのイメージをビルドしないため、deploy まで露見しない)。

> 本節は 2026-07-24 時点では「未導入・将来の採否基準」として書かれていた。X-15 で導入済みと
> なったため、当時の 4 条件を**運用ルール**として書き換えてある。特に「Dependabot は
> `minimumReleaseAge` 同等機能がないため Renovate を優先する材料」という記述は、Dependabot 側に
> `cooldown` が入ったことで前提が消滅した。

- **`minimumReleaseAge` との整合**: ボットが生成する PR は `pnpm-workspace.yaml` の
  `minimumReleaseAge: 1440` より新しいバージョンを提案してはならない。`.github/dependabot.yml`
  の npm / uv ブロックに `cooldown.default-days: 1`(= 1440 分)を設定してこれを実装している。
  どちらか一方だけを緩めない — 24h を変更するなら両方を同じ PR で動かす。
  GitHub Actions ブロックには意図的に `cooldown` を置いていない(理由はファイル内コメント参照)。
  この規約は「先に書かれたブロック」ではなく**パッケージレジストリ系の全 ecosystem**に係る:
  `/services/api` の uv ブロックは source repo から verbatim 移植した際に `cooldown` が欠落して
  いた(移植元に `minimumReleaseAge` 相当のポリシーが無かったため)。`cooldown` の欠落は
  エラーではなく PR が出てしまうという形で現れ無症状なので、2026-09-22 に補い、
  `tests/repo/dependabot.spec.ts` が全レジストリ ecosystem の `cooldown: default-days: 1` を
  検証するようにした。
- **`allowBuilds` との整合**: ボットが新規の install script 付き依存を追加する PR を生成した
  場合、`allowBuilds` に対応エントリ(既定 `false`)が追加されていないと `pnpm install` が
  失敗する。このゲートを迂回する設定(`--ignore-scripts` の既定化等)は行わない —
  ボット PR も人間の PR と同じ audited-decision フローに従う。
- **uv の 24h 窓は pyproject に明記する**: `pnpm` の `minimumReleaseAge` に相当する uv 側の窓として、
  `services/agent` と `services/api` の `[tool.uv]` に `exclude-newer = "24 hours"` を置く。lock には
  `[options] exclude-newer-span = "PT24H"` が記録される。開発者側のグローバル uv 設定(`exclude-newer`)だけに
  頼ると、`uv sync`/`uv run` のたびに lock が書き換わる(2026-12-21 に再現)。`tests/repo/dependabot.spec.ts` が
  pyproject と lock の両方を検証する。古いローカル uv は lock の `revision` を 5→3 に下げるので、コミット前に戻す。
- **`permissions`(skills)の既定は拒否**: pnpm 12 は依存が agent skill を同梱するとき `permissions.<pkg>.skills` の
  承認を求める(`ai` 7.1.15 の `skills/ai-sdk/SKILL.md` など)。`ai` 分は `false` で明示拒否している
  (中身は AGENTS.md の「同梱 docs を読め」と重複し、版ごとに変わる第三者の指示をレビューなしで取り込むため)。
  未承認でも `pnpm install` は exit 0 だが通知が出続けるので、新規の要求は `allowBuilds` と同じく記録して決める。
- **保留中メジャーとの整合**: AGENTS.md の据え置き記述（CLAUDE.md は AGENTS.md を import するだけ）
  (@types/node 26、および root TS 7 / @vaz/schemas TS 6.0.3 隔離構成 ADR-0009)は `.github/dependabot.yml` の `ignore` と
  `tests/repo/dependabot.spec.ts` に写してある。
  据え置き判断を追加・撤回するときは 3 つを同じ PR で更新する。
- **TypeScript 7 手動更新の定期確認 (Fallback hold)**: `typescript` は Fallback hold として Dependabot の ignore に置かれているため、root `package.json` の TypeScript 7.x minor/patch は Dependabot PR が自動作成されない。定期メンテナンスタスク（週次・月次）で root `typescript` の安定版 minor/patch を手動確認して更新する。上流 `openapi-typescript` が TS 7 対応して TS 6 隔離が撤去された段階で semver-major hold に戻す。
- **レビュー負荷**: 自動生成 PR が `pnpm-workspace.yaml`(overrides/allowBuilds)を触る場合、
  §6 の撤去条件表・レビュー運用と重複しないよう、「ボット PR も `pnpm-workspace.yaml`
  変更時レビュー対象」の運用に一本化する。
- **minor/patch の一括 PR(2026-12-13)**: npm・`services/agent` の uv・GitHub Actions の各ブロックは、
  名前付きグループ(ai-sdk / shadcn-ui / tailwind / codeql-action)の**後ろ**に `minor-and-patch`
  (`patterns: ["*"]`、`update-types: [minor, patch]`)を置く。Dependabot は最初に一致したグループへ振り分けるため、
  順序が意味を持つ。メジャーは判断なので個別 PR のまま、`cooldown` は変えない。`services/api` の uv には
  元からある。1 本の PR のどれか 1 件が壊れると PR 全体が赤になる点は、分割して再実行する運用で受ける。
  `tests/repo/dependabot.spec.ts` が 3 ブロックに該当グループがあり、最後の位置にあることを固定する。
- **一括統合という選択肢**: Dependabot のオープン PR 上限(npm は既定 5 件)に当たると、
  提案版が実際の最新より古いまま頭打ちになる。また同一ファイルを触る PR が複数同時に開くと
  2 件目以降がコンフリクトする(2026-09-08 の #13/#15 が実例、どちらも `eval-pr.yml`)。
  個別マージが渋滞したら、1 ブランチで `pnpm update -r` / `uv lock --upgrade` / Actions SHA
  更新をまとめ、main 反映後に Dependabot の自動クローズに任せる方が速く、かつ結果も新しい
  (2026-09-11 の実例)。

## 8. ベータ検証レーンからの取り込み手順


本ハブは**安定版チャネル**である。プレリリース版や新メジャーの検証は、ハブの長命ブランチではなく
兄弟リポジトリで行う。長命ブランチは、本ハブの規模（約 650 ファイル）と週次の Dependabot 更新に
追従しきれず、検証結果が出る前に腐る。

| レーン | リポジトリ | 検証対象（2026-10-03 時点。版の現況は各リポの `package.json` / `mise.toml` が正本） |
|---|---|---|
| TypeScript ベータ | `Fukuchan77/next-agentic-stack` | TypeScript 7.x nightly(確認日 2026-12-06 時点 7.2)、Next.js canary、Playwright alpha（Node 26 LTS はハブへ取り込み済み、2026-11-15。記録は `next-agentic-stack` の `docs/beta-lane/2026-11-15-node-26.md`） |
| Python ベータ | `Fukuchan77/pydantic-ai-sandbox` | Python 3.15(2026-12-28 から全レーンの下限。詳細は §9.6)、pydantic-ai のベータ機能（slowapi を外した starlette 1.x / 最新 FastAPI はハブへ取り込み済み、2026-10-03） |

### 8.1 据え置き中のメジャーと、取り込みに必要な証拠

本ハブが新メジャーを据え置いている理由は、どれも**具体的な障害 1 つ**に帰着する。ベータレーンでは、
その障害が解消したことを示す必要がある。単に「動いた」だけでは足りない。

| 据え置き | 障害（正本） | ベータレーンで示すべきこと |
|---|---|---|
| `typescript` 6.x（@vaz/schemas 隔離） | `openapi-typescript` 7.13.0 が TS 6 compiler API に依存（[ADR-0009](../docs/adr/0009-typescript-7-adoption.md)） | `openapi-typescript` が TS 7 に対応した新版をリリースし、`mise run openapi:gen` が root TS 7 で byte-identical に完走すること |
| `@types/node` `^26` | ランタイムの Node 26 LTS に合わせている | Node のランタイム側を上げる判断が先。型だけを先行させない |
| `services/api` の Python 3.14 固定（3.15 は不採用） | 3.14 は 2026-10-06 に取り込み済み（憲章 2.3.0）。3.15 は `chromadb<1.0` → `onnxruntime` に cp315 の wheel も sdist も無く解決しない（2026-12-28 時点の 1.32.0。`torch` は 2.16.0 が cp315 の wheel を公開済みで障害ではない）。`onnxruntime` を除いた試行では、chromadb の依存 `overrides` 7.7.0 が 3.15 で `DeprecationWarning` を出すため、版上げ時に警告の棚卸しも要る（`services/api/CLAUDE.md`「Dependency pins that are load-bearing」） | 3.15 で `uv sync` と `api:check` が green であること（`pydantic-ai-sandbox`） |

### 8.2 取り込みの手順

1. **ベータレーン側で記録する。** 検証した版、通したゲート（コマンドと結果）、8.1 の障害が
   解消した根拠を、そのリポジトリの PR かドキュメントに残す。
2. **ハブ側は 1 メジャーにつき 1 PR。** PR 本文にベータレーンの記録をリンクする。
   同じ PR で次をまとめて更新する。
   - `.github/dependabot.yml` の `ignore`（§7「保留中メジャーとの整合」）
   - `tests/repo/dependabot.spec.ts` の `HELD_BACK` 表（据え置きを解除するときは該当行を削除する。削除しないと repo ガードが落ちる。次のメジャーへ移すときは `heldMajor` を書き換える）
   - `AGENTS.md` の据え置き記述（`CLAUDE.md` は `AGENTS.md` を import するだけなので、書くのは `AGENTS.md` の 1 か所）
   - 8.1 の表の該当行（据え置きを解除するときは削除する。次のメジャーへ移すときは行を書き換える）
3. **プレリリース版はハブのロックファイルに入れない。** 正式版の公開を待つ。
   `minimumReleaseAge`（24h）と Dependabot の `cooldown` は、ベータレーンで検証済みの版にも適用する。
4. **設定ファイルを丸ごとコピーしない。** ベータレーンの `tsconfig` / `vitest.config` /
   `pyproject.toml` は前提（ワークスペース構成、テスト分割）がハブと違う。ハブでは差分として再構成し、
   ハブ自身のゲート（`mise run check`、`api:check`、`py:check`、`size`）で確認する。

---

## 9. 4 リポジトリの版方針と統一マトリクス

2026-12-06 の棚卸し(承認者 GitHub アカウント `Fukuchan77`)で決めた方針。ハブがこの表の正本で、
他のリポジトリは自分の行を参照する(他リポジトリのパスはコードスパンで書き、リンクにしない)。

2026-12-13 に 6 リポジトリを 4 つにした([ADR-0014](./adr/0014-repository-structure.md))。
`genai-lab-ts` は `from-genai-to-agentic-ai` の `labs/genai-lab-ts` に、`secure-dev-roadmap` は同 `security/` に、履歴つきで移った。
どちらも独立した pnpm / uv のルートで、版・クールダウン・ワークフローを自分で持つ。旧リポジトリはアーカイブされる。
以降の節で旧リポジトリ名が出る記述は、統合前の記録として残してあり、`labs/genai-lab-ts` と `security/` の値を表す。

### 9.1 3 区分

| 区分 | リポジトリ | 版の方針 |
|---|---|---|
| 本番 | `vaz-agentic-ai-next`(ハブ) | npm / PyPI の `latest` の stable を exact または `^` で固定する。`rc` / `beta` / `canary` / `next` タグと、`next-*` などの先行チャネルは入れない |
| 学習 | `from-genai-to-agentic-ai`(ルート、`labs/genai-lab-ts`、`security/`) | main は stable の exact pin(公開から 24 時間以上)。先行版(Node 27 alpha など)はこのリポジトリでは試さない。検証は `next-agentic-stack` に集約する(§9.7)。例外は §9.4 |
| 検証 | `next-agentic-stack`、`pydantic-ai-sandbox` | rc / canary / next の最新を追う。ハブへは §8 の手順で取り込む |

### 9.2 版マトリクス(2026-12-11 時点の最新。公開から 24 時間以上たった版)

| 項目 | 本番・学習の目標 | 検証 | 備考 |
|---|---|---|---|
| Node | 26.15.1(ハブも `mise.toml` で exact。2026-12-17 公開、2026-12-19 にハブへ取り込み) | 26.15.1 | ハブの Dockerfile は `ARG NODE_VERSION` が `mise.toml` の major に一致する(guard あり) |
| pnpm | 12.31.0(npm の `latest`。2026-12-25 公開、2026-12-27 にハブへ取り込み) | 12.31.0 以降 | ハブは `packageManager` と Dockerfile の `PNPM_VERSION` を同時に動かす |
| TypeScript | 7.1.2(stable。2026-12-17 公開、2026-12-22 にハブへ取り込み)。`@vaz/schemas` の 6.0.3 は ADR-0009 の隔離 | 7.2-dev | 7.1 の stable が出たので §9.4 の解除条件は成立した(学習用の更新は各リポジトリで行う) |
| Next.js | 16.5.3 | 16.6 canary | |
| React | 19.3.1 | 19.3.1 | |
| ai / @ai-sdk/react | 7.1.21 / 4.0.217(組で上げる。2026-12-28 にハブへ取り込み) | 同左 | |
| Zod / Tailwind / Vitest | 4.6.7 / 4.3.5 / 5.1.2 | 同左 | |
| Playwright | 1.66.1。ブラウザは chromium と webkit の 2 系 (Firefox は外す) | 1.67 alpha | |
| Biome | 2.6.12 | 同左 | |
| uv | 0.14.0(2026-12-17 公開、2026-12-19 にハブへ取り込み) | `latest` | 0.14 は破壊的変更を含むが、削除・変更されたオプションはハブで使っておらず、両レーンの `uv.lock` は不変。macOS ではシステムの証明書ストアを使うようになる(Linux は同梱の CA のまま) |
| pydantic-ai-slim | 2.84.0(2026-12-23 公開、2026-12-27 にハブへ取り込み) | 同左 | |
| ruff / FastAPI | 0.17.8 / 0.168.5 | 同左 | FastAPI 0.166.0 以降は logfire 6.3.0 以上が必要(6.2.0 以下は `instrument_fastapi` が起動時に落ちる)。`services/api` の下限は `logfire>=6.3.0` |

### 9.3 CI の統一事項

- すべての `uses:` を 40 桁 SHA で固定する。`actions/checkout` は v7.0.1、`jdx/mise-action` は v5.7.1(ハブと検証 2 リポジトリは 2026-12-28 に上げた。`from-genai-to-agentic-ai` は次の定期更新で追随)、`actions/upload-artifact` は v7.0.2 にそろえる。
- すべての `actions/checkout` に `persist-credentials: false` を付ける(ジョブのトークンを `.git/config` に残さない)。ハブは `tests/repo/ci-workflows.spec.ts` が守る。他のリポジトリは 2026-12-11 に同じ変更を入れた(`secure-dev-roadmap` / `from-genai-to-agentic-ai` / `genai-lab-ts` は設定済み)。
- 本番と学習の `runs-on` は `ubuntu-24.04` に固定する。検証は `ubuntu-latest` でよい。
- PR で動くワークフローを持つ(検証の `next-agentic-stack` も `pull_request` を足した)。
- 先行版のレーンは必須チェックに入れない。

この表は更新時に 9.2 の「最新」列を確認し直す。どこかの行を動かすときは、同じ PR で `AGENTS.md` と(該当する場合)ADR を更新する。

### 9.3.1 CI 版マトリクス(2026-12-07 の確認)

6 リポジトリ(2026-12-13 の統合前)と `docling-llamaindex-pipeline`(Python のみ、本番相当)の `.github/workflows` を突き合わせた結果。統合後の 4 リポジトリでは、`genai-lab-ts` と `secure-dev-roadmap` は `from-genai-to-agentic-ai` の `labs/` と `security/` にある。SHA は各リポジトリのコメントの版と一致する。

| 項目 | 目標の版 | 備考 |
|---|---|---|
| `actions/checkout` | v7.0.1 | 全リポジトリ一致 |
| `jdx/mise-action` | v5.7.1(`from-genai-to-agentic-ai` は v5.6.2) | 次の定期更新で解消 |
| `actions/upload-artifact` | v7.0.2 | 全リポジトリ一致 |
| `github/codeql-action` | v4.39.7 | ハブ・`next-agentic-stack`・`pydantic-ai-sandbox`。`secure-dev-roadmap` は 2026-12-07 に導入(`docling-llamaindex-pipeline` も同日)。学習用の `from-genai-to-agentic-ai` と `genai-lab-ts` は 2026-12-11 に導入。言語は §9.3.2 |
| `gitleaks/gitleaks-action` | v3.0.0 | `pydantic-ai-sandbox` を v2.3.9 から更新 |
| `actions/dependency-review-action` | v5.0.1 | ハブ。`pydantic-ai-sandbox` を v5.0.0 から更新 |
| `actions/cache` | v6.1.0 | ハブ(`cache/save`・`cache/restore`)と `pydantic-ai-sandbox` |
| `pnpm/action-setup` | v6.1.1 | pnpm を使うハブのみ |
| `astral-sh/setup-uv` | v5.4.2 | `pydantic-ai-sandbox` のみ。他は `mise` の `uv` を使う |
| `runs-on` | `ubuntu-24.04`(本番・学習)/ `ubuntu-latest`(検証) | §9.3 のとおり |
| gitleaks(バイナリ) | 8.30.1 | `mise.toml`(ハブも 2026-12-07 に exact へ固定) |
| スキャナーの追加(osv-scanner / trivy / semgrep) | osv-scanner 2.7.1 / trivy 0.76.2 / semgrep 1.187.0 | `secure-dev-roadmap` の `mise.toml` で固定。trivy 0.77.0 と semgrep 1.188.0 は公開から 7 日未満のため見送り |
| Juice Shop(DAST の対象) | v20.5.0 | `secure-dev-roadmap` の `labs/docker-compose.yml` と `dast.yml` をそろえた |

残る差分: `pydantic-ai-sandbox` は `uv = "latest"`(検証区分なので許容)。
`docling-llamaindex-pipeline` は `python = "3.14"` / `uv = "0.13"` で、`jdx/mise-action` を v5.5.0 にそろえた。

### 9.3.2 SAST の方針(2026-12-11 の再検証)

- **CodeQL を全リポジトリで回す**。言語は各リポジトリのソース(JS/TS、Python)に加えて `actions`(ワークフローの式注入や過剰な権限を見る)を足す。
- **semgrep は CI に入れない**。2026-12-07 の時点では「ルール運用が要る」という見込みだけの判断だったので、2026-12-11 に各リポジトリの `.sdd/security/reviewed-decisions.md` で裏付けを取り直した。
  semgrep はローカルの `/dependency-security-refresh` などで実行済みで、台帳の semgrep 行(`from-genai-to-agentic-ai` 8 件、ハブ 2 件、`secure-dev-roadmap` 1 件)に本物の脆弱性は 0 件だった。
  コード系ルール(`detect-non-literal-regexp`、logger の資格情報漏えいなど)は誤検知で、依存待機期間のルール(7 日以上を要求)は §9.5 の方針(24h / 3 日)と食い違い、CI に入れると常に red になる。CodeQL と重なる部分も大きい。
- semgrep の扱いは「ローカルで実行し、結果を台帳に記録する」のまま。台帳の `Recheck when` に当たったときに見直す。
- ワークフロー専用の解析は、`from-genai-to-agentic-ai` の `security-ci.yml`(旧 `secure-dev-roadmap`)が zizmor を CI で動かしている。他のリポジトリは CodeQL の `actions` 言語で補う。

### 9.4 例外(2026-12-06 の決定)

- **`security/`(旧 `secure-dev-roadmap`)は 3 日クールダウン**(2026-12-10 に 7 日から短縮。[ADR-0012](./adr/0012-dependency-cooldown-matrix.md)。2026-12-13 に本番区分から学習区分へ移った): 自身の `minimumReleaseAge`(4320 分)と
  Dependabot の cooldown(3 日)を満たす最新にそろえる。`latest` との差は、公開から 3 日たつと次の定期更新で解消する。
- **学習用 2 リポジトリの TypeScript は 7.1 の先行版を exact pin のまま**: `genai-lab-ts`(7.1.0-beta)は
  `tsconfig.json` の `es2026` と、7.1 のコンパイラ API(`typescript/ast`、`typescript/sync`)を読む 26 本のテストが 7.0.2 では通らない。
  `from-genai-to-agentic-ai`(7.1.0-dev の exact pin)は、解説モジュール 1-1 が 7.1 先行版の方針を前提にしている。
  両者とも **7.1.0 の stable が公開されたら stable へ上げる**(解除条件)。それまで 7.0.2 には戻さない。
  2026-12-17 に stable の 7.1.2 が公開され、解除条件は成立した。学習用も 2026-12-22 に 7.1.2 へ上げたので、この例外は終了した。
- **`pnpm`**: npm の `latest` タグ(12.26.0)を採る。`next-12` タグの 12.27.0 は本番・学習には入れない。

### 9.5 クールダウン表(2026-12-10 の決定)

判断の理由は [ADR-0012](./adr/0012-dependency-cooldown-matrix.md)、実装記録は。
ハブがこの表の正本で、他リポジトリは自分の行を参照する(他リポジトリのパスはコードスパンで書き、リンクにしない)。

| リポジトリ | pnpm `minimumReleaseAge` | uv `exclude-newer` | Dependabot `cooldown` |
|---|---|---|---|
| `vaz-agentic-ai-next`(ハブ) | 1440(24h) | なし(Dependabot 側だけ) | 1 日(npm / uv / docker。actions は意図的に無し) |
| `next-agentic-stack` | 1440 | 該当なし | 1 日(npm。actions は無し) |
| `pydantic-ai-sandbox` | 該当なし | ルートと全 `patterns/*` レーンに `1 day` | 1 日(pip 3 ブロック + actions) |
| `from-genai-to-agentic-ai`(ルート) | 1440 | 該当なし | 1 日 |
| `from-genai-to-agentic-ai` の `labs/genai-lab-ts` | 1440(`minimumReleaseAgeStrict`) | 該当なし | 1 日 |
| `from-genai-to-agentic-ai` の `security/` | 4320(3 日) | `3 days` | 3 日 |

- 各ルート(`labs/genai-lab-ts` と `security/` を含む)で、pnpm・uv・Dependabot の 3 つを同じ値に保つ。`dependabot.yml` と zizmor の設定はリポジトリのルートに 1 つだけなので、`security/` の 3 日はルートの `dependabot.yml` の該当エントリに、zizmor の `dependabot-cooldown` のしきい値は 1 日(リポジトリ全体の方針)にしてある。ずれると、Dependabot が pnpm / uv の拒否する版の PR を作る。
- **セキュリティ修正の例外**: Dependabot の security updates は cooldown の対象外。pnpm の `minimumReleaseAgeExclude` と uv の `exclude-newer-package` は、対象パッケージだけを、期限と理由のコメントつきで追加し、導入後に外す(§5)。
- クールダウンはタイポスクワットや長期潜伏型の侵害には効かない。`trustPolicy`、`allowBuilds`、audit と併用する。

### 9.6 `pydantic-ai-sandbox` の Python 下限(2026-12-11)

検証区分の `pydantic-ai-sandbox` は、2026-12-28 にルートと全レーンの `requires-python` 下限を 3.15 にそろえた。
2026-12-11 の時点では下限は 3.14 だった(`patterns/rate-limit` だけが 3.15)。
以前 3.13 を残していた `contracts` / `deep-research` / `rag` / `frameworks/llamaindex` の上限・下限は、
いずれも 3.14 で lint・型検査・テストが緑になることを確認して外した。
2026-12-11 の時点で install を止めていた BeeAI レーンは、2026-12-28 に削除した。
ハブ(`services/api`)の 3.15 は §8 の不採用理由(`onnxruntime` の cp315 wheel が無い)により据え置く。

### 9.7 先行 runtime の検証は `next-agentic-stack` に集約する(2026-12-11)

承認者 GitHub アカウント `Fukuchan77` の決定。学習用 2 リポジトリ(`genai-lab-ts`、`from-genai-to-agentic-ai`)は、
Node 27 alpha の overlay レーン(`mise.node27.toml`、`verify-node27` ジョブ、`docs/node27/`)を外し、stable の exact pin
の一本道にした。先行 runtime や先行機能の検証は、検証区分の `next-agentic-stack` が担う。

| 項目 | 置き場 |
|---|---|
| Node 27 alpha のレーン | `next-agentic-stack` の `mise.node27.toml`(`MISE_ENV=node27`)と CI `node27-lane.yml`(情報用、`continue-on-error`、週 1 回)。 |
| 検証記録(失敗を含む) | `next-agentic-stack` の `docs/beta-lane/`(最初の記録は 2026-12-11 の Node 27 alpha.0.3.0。E2E は `next dev` が落ちて未解消) |
| 学習用の読み方 | 学習用 2 リポジトリは stable で動く内容だけを段・モジュールの解説にする。先行機能は検証記録へのリンクで案内し、本文の学習順序に混ぜない |
| 採否 | ハブと学習用 2 リポジトリがそれぞれ決める。検証区分は証拠を記録するところまで(§8 の手順でハブへ渡す) |

学習用 2 リポジトリの TypeScript 7.1 先行版(§9.4)は、このレーンの対象外の例外のまま。7.1.0 の stable が公開されたら stable へ上げる。

### 9.8 先行版 Python(3.15 beta・3.16 alpha)も `pydantic-ai-sandbox` で検証する(2026-12-11)

§9.7 の Node 27 と同じ構成。先行版 CPython の検証は検証区分の `pydantic-ai-sandbox` に集約し、本番区分(ハブ)と
学習区分(`security/` を含む)は stable の Python のままにする。

| 項目 | 置き場 |
|---|---|
| レーン | `pydantic-ai-sandbox` の `scripts/verify-python-prerelease.sh --python 3.16`（2026-12-28 から 3.15 は通常のゲートが検証する） と、CI `python-prerelease-lane.yml`(情報用、`continue-on-error`、手動と lane ファイルを変える PR だけ。同リポジトリの `test_ci_usage_policy.py` がスケジュールを security 専用に保つので cron は置かない)。 |
| 検証記録(失敗を含む) | `pydantic-ai-sandbox` の `docs/python-prerelease/`(最初の記録は 2026-12-11) |
| 2026-12-11 の結果 | CPython 3.15.0b4 で 11 lane 中 10 lane が sync・ruff・pyright・pytest まで通る。残る 1 lane(2026-12-28 に削除した BeeAI レーン)は install で落ちた。3.16 alpha は uv 0.11.32 が配布しておらず未実行(配布されると同じスクリプトで実測に切り替わる) |
| ハブの 3.15 | §8 の不採用理由(`onnxruntime` の cp315 wheel が無い)により据え置く。ハブ(`services/api`)は 3.14 を維持する |
| 採否 | ハブと各リポジトリが決める。検証区分は証拠を記録するところまで |

## 10. 定例保守と例外の期限(2026-12-28 の決定)

判断の理由は [ADR-0015](./adr/0015-maintenance-cadence.md)。対象は 4 リポジトリで、ハブがこの節の正本。

### 10.1 定例日

**毎月第1・第3水曜日(JST)** に行う。

### 10.2 例外の期限

一時的な例外(監査の除外、クールダウンの除外、版の据え置き)には再評価期限を付ける。

- 期限は定例日(第1・第3水曜日)にする。設定する日から 3 か月以内。
- 期限の当日の定例で、撤去するか、理由を確認して次の定例日へ延長する。延長は承認者がマージする PR で行う。
- ハブでは `tests/repo/audit-exception-deadline.spec.ts` が、`pip-audit` の除外に期限があることと、期限が定例日であることを検査する。期限切れそのものは検査しない(定例で確認する)。

### 10.3 定例日の作業

1. **期限**: すべての例外について、修正版が出ていないかを確認する。出ていれば取り込んで撤去する。
2. **脆弱性スキャン**: 依存の監査(`pnpm audit`、`pip-audit`)、シークレットスキャン、直近の `security-daily` の結果。Dependabot alerts を読めない環境では、そのことを報告に書く。
3. **最新化**: ランタイムとライブラリを、§9 の区分と §9.5 のクールダウンに従って上げる。メジャー更新は承認者に確認する。
4. **反映**: 変更は PR にして CI を通す。マージは承認者が行う。
5. **報告**: 実施内容、残った例外と期限、承認者の操作が要る項目。

critical の修正版が出ている場合は、定例日を待たない。
