# リポジトリ構成の比較: submodule 案 / monorepo 案 と移行工数

作成日: 2026-12-13 / 対象: 6 リポジトリ(hub = `vaz-agentic-ai-next`)/ 種別: 分析のみ(コード変更なし)
採用が決まった場合の次の一手: hub に ADR を起票する(§9)。

## 0. 結論(先に)

1. **submodule 案は勧めない。** 6 リポジトリの間に**コードの依存が無い**(後述)ため、submodule で「統合」しても結ぶものが無く、入口が 1 つ増えるだけで、PR・CI・Dependabot の負担が増える。
2. **全面 monorepo(6 → 1)も今は勧めない。** 工数は約 17 人日(14〜22)・約 30 PR。しかも版方針の 3 区分(本番 stable / 学習 stable / 検証 canary)が 1 つの pnpm ワークスペース設定(`minimumReleaseAge`・`overrides`・`allowBuilds` は全体共通)と合わず、結局「ルートが複数ある monorepo」になる。
3. **推奨は段階案(案 C): まず入口を 1 本にして、学習リポを `from-genai-to-agentic-ai` に集める。** 6 → 4 リポジトリ(hub・学習 1・検証 2)、約 6.5〜9 人日・約 14 PR。第 0 段(約 2 人日)だけでも「追いつけない」問題の大半に効く見込み。検証 2 リポジトリは独立のまま残す。
   - **2026-12-13 の決定(Kaz)**: 統合のベースは `from-genai-to-agentic-ai`。`secure-dev-roadmap` は本番区分から学習区分へ移す。`genai-lab-ts` → `labs/`、`secure-dev-roadmap` → `security/` に取り込む。
4. 前提の訂正: Python API は**すでに hub に統合済み**(`services/api`、ADR-0003・ADR-0007)。TypeScript の agentic AI も hub の `packages/agents` にある。submodule 化の対象になり得るのは `secure-dev-roadmap`・`from-genai-to-agentic-ai`・`genai-lab-ts` などで、残りは検証・学習用。

## 1. 実測した現状(2026-12-13、`git ls-files` と GitHub API)

| リポジトリ | 区分 | 追跡ファイル | コミット | TS 行 | Py 行 | Markdown 行 | spec 数 | ADR | CI ワークフロー(ジョブ) | フック | 直近 30 日の merge PR(うち Dependabot) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `vaz-agentic-ai-next`(hub) | 本番 | 775 | 212 | 29k | 47k | 44k | 16 + inherited | 13 | 9(unit・audit・e2e・bundle-size・worker-image・gate、api-check、py-check、secret-scan ほか) | `.githooks` pre-commit / pre-push | 65(35) |
| `from-genai-to-agentic-ai` | 学習 | 914 | 172 | 123k | 0 | 32k | 6 + curriculum | 0(`.sdd`) | 3(gate・secret-scan・audit・mutation・e2e・client-bundle・ci-status) | `.githooks` pre-commit | 32(13) |
| `pydantic-ai-sandbox` | 検証 | 529 | 154 | 0 | 41k | 38k | 19 | 0 | 9(`patterns-ci` は 8 レーン、ollama / watsonx 結合) | なし | 23(0) |
| `genai-lab-ts` | 学習 | 143 | 306 | 28k | 0 | 4k | 0(`docs/design`) | 0 | 3 | lefthook | 36(5) |
| `next-agentic-stack` | 検証 | 116 | 136 | 4k | 0 | 4k | 2 | 0 | 5(node27 レーン含む) | なし | 38(18) |
| `secure-dev-roadmap` | 本番 | 62 | 82 | 0.2k | 0.5k | 2k | 0 | 0 | 4(ci・codeql・dast・sca) | なし | 29(14) |
| 合計 | | 約 2,540 | 1,062 | | | | | | | | **223(85 = 38% が Dependabot)** |

- 6 つとも public、open PR は 0。可視性の違いによる制約は無い。
- 直近 30 日で **223 PR が merge** されている。追いつきにくさの主因は構成よりも「PR の量」と「同じ方針を 6 か所に入れる作業」(例: 12-10 のクールダウン変更は 3 PR、12-11 の監査是正は 15 PR)。

### コードの結合はほぼ無い

- 6 リポジトリ間に `@vaz/*` などの**パッケージ依存や import は無い**。`next-agentic-stack`・`pydantic-ai-sandbox`・`secure-dev-roadmap` は他リポジトリのコードを参照しない。
- あるのは**文書リンクだけ**: 他リポジトリのパスを書いたファイルは hub 17、`from-genai` 16、`genai-lab-ts` 12。最も濃いのは `genai-lab-ts` → `from-genai`(23 回参照)と `from-genai` → hub(18 回)。
- 結合の中身は「版・CI・クールダウンを同じにそろえる」という**運用ルール**(hub `docs/dependency-policy.md` §9)。
- 重複は 1 か所: `from-genai` の `@platform/ai-core` と hub の `@vaz/agents`(役割が近いが別実装、`specs/005-hub-alignment` が差分を記録)。
- 先例: hub は `services/api` を `git subtree` で取り込み済み(spec 006 / ADR-0007)。取り込み後 3 日で元リポジトリ側にセキュリティ修正が分岐した、という二重保守の失敗も記録されている。ADR-0003 は Turborepo とルート uv workspace を**採らない**と決めている(Python 対応が experimental)。

## 2. 案の定義

- **案 A: submodule**(コーディネーターの変形): hub に stable な部品だけを tag 固定で submodule として載せる。検証 2 リポジトリは外に置く。`mise run up` で一括起動。
- **案 B: monorepo**(全 6 を hub に取り込む)。
  - **B1(ルート複数)**: 各リポジトリをサブディレクトリにして、それぞれ自分の `pnpm-workspace.yaml`・lockfile・`mise.toml` を持つ。
  - **B2(完全統合)**: B1 に加えて 1 つの pnpm / uv ワークスペースと 1 つの lockfile に統合する。
- **案 C(推奨): 段階統合**。入口を 1 本化し、同じ区分で結合の強い組だけを monorepo 化する。

## 3. どこに何が動くか

| 要素 | 案 A | 案 B1 | 案 C |
|---|---|---|---|
| `secure-dev-roadmap`(62 ファイル) | `external/secure-dev-roadmap` | `security/roadmap/` | 第 2 段で `from-genai` の `security/`(学習区分へ変更、3 日クールダウンは別ルートで維持) |
| `from-genai-to-agentic-ai`(914) | submodule | `learning/from-genai/`(`apps/web` が hub と衝突するためサブルート) | **ベース**(学習の本拠。リポジトリ名・URL・履歴を維持) |
| `genai-lab-ts`(143) | submodule | `learning/lab/` | **第 1 段で `from-genai` の `labs/` に統合** |
| `next-agentic-stack`(116) | 対象外 | `verification/nas/` | 独立のまま |
| `pydantic-ai-sandbox`(529) | 対象外 | `verification/sandbox/`(lockfile 11 本) | 独立のまま |
| hub 自身(`apps/*`・`packages/*`・`services/*`) | 変更なし | 変更なし | 変更なし |
| 起動入口 | `mise run up`(compose を束ねる) | 同左 | 同左 + 第 0 段の atlas |

## 4. 比較

### 4.1 CI ゲート

| ゲート | 案 A | 案 B(B1) | 案 C |
|---|---|---|---|
| unit / lint | hub の jobs は submodule を既定では見ない。biome・vitest の glob が submodule に入り込むため除外設定が要る。submodule 側の CI は元のリポジトリで走る(= 6 か所の CI がそのまま残る) | 1 つの `gate` に集約。path filter が必要で、**スキップされた必須チェックが pending のままになる**典型事故を避けるため `if: always()` の集約ジョブにする | 統合した組(lab → from-genai)だけ。hub は変わらない |
| e2e(Playwright) | submodule の e2e は hub から走らない | 4 つの Next アプリが全部 3000 番を使う。matrix で直列化。pre-push の E2E フックは重くなる | 統合する組は 1 本に |
| bundle-size | hub の `.size-limit.json` は hub のみ | プロジェクトごとに維持(hub / from-genai / nas で別) | 同左 |
| **secret-scan** | **hub の `gitleaks git` は submodule の中身を読まない**(gitlink の SHA のみ)。結局各リポジトリで走らせ続ける | 全履歴を 1 回で走査。`.gitleaksignore` は**パスとコミットを含む指紋**なので、取り込み後に `mise run secret-scan:report` で作り直し(hub の既存 244 件 + 他リポジトリ分) | 統合する組だけ作り直し |
| CodeQL | `submodules: recursive` が要る。各リポジトリのものも残る | 言語 matrix(javascript-typescript・python・actions)に統合 | 組ごと |

### 4.2 版方針・クールダウン・Dependabot

| 観点 | 案 A | 案 B1 / B2 | 案 C |
|---|---|---|---|
| 3 区分の版方針 | 各リポジトリが自分で守る。hub が pin する SHA は**常に stable の tag**だけにする規則が追加で要る。方針自体は維持できる | B1 は区分ごとのルートで維持できる。**B2 は破綻**: `minimumReleaseAge` は pnpm の全体設定で、本番 3 日(secure-dev)と他 24 時間が混在できない。TS 7.1 先行版(学習)と 7.0.2(本番)も 1 つの `overrides` で縛られる。検証の canary は stable と同じ lockfile に載せられない | 学習 2 つは同じ区分・同じピン(node 26.15.0 / pnpm 12.29.0 / 24h)で、統合しても方針が変わらない |
| クールダウン | submodule は pnpm・uv の対象外。Dependabot の `gitsubmodule` が cooldown に対応するかは**未確認**(実装前に要確認) | 各ルートに今の設定を保つ。3 つ(pnpm・uv・Dependabot)を同じ値にする規則は維持 | 同左 |
| Dependabot | `gitsubmodule` ecosystem の PR が submodule ごとに増える。hub の 7 ecosystem は不変 | **`dependabot.yml` はリポジトリルートに 1 つだけ**。6 リポジトリ分の約 21 ブロック(sandbox の `patterns/*` lockfile 10 本含む)を 1 ファイルに集める。`tests/repo/dependabot.spec.ts` の更新が要る | 学習 2 つを 1 ファイルに |
| 先行版の取り込み(§8) | 検証が外にあるため手順は不変 | 同じリポジトリ内の PR になり、手順が短くなる | 不変 |

### 4.3 spec 駆動の文書(spec / ADR / traceability)

| 観点 | 案 A | 案 B | 案 C |
|---|---|---|---|
| spec の番号 | 各リポジトリのまま。衝突なし | **衝突する**: hub 001〜016、sandbox 001〜015、from-genai 001〜006、nas 001〜002。`specs/<project>/NNN-…` に移し、約 160 ディレクトリのパスと相互リンクを書き換え | 統合する組(lab は spec 0 件)は影響が小さい |
| ADR | hub の 13 本のみ | 他は ADR 0 件なので衝突なし。ADR は hub に一本化できる | 同左 |
| constitution | 6 つのまま(`AGENTS.md`・`CLAUDE.md` の一体変更規則も 6 組) | hub の constitution に統一する改正が要る。区分ごとの例外(検証は canary 可)を明記 | 組の分だけ |
| リンクの保全 | 他リポジトリのパスは**コードスパン**のまま(hub の doc-links ガードの規則) | 文書の他リポジトリ参照(hub 17 + from-genai 16 + lab 12 + 他、計約 50 ファイル)を**相対リンクに変える**。ガードが保証する。**`#99` のような PR 番号は新リポジトリの別 PR を指すようになる**ので、番号は「旧 repo #99」と書き換える | lab → from-genai の 23 参照が相対リンクになる |
| traceability.md | 変更なし | spec の移動で更新 | 小 |

### 4.4 フック・開発体験

- **案 A**: clone は `--recursive` が要り、**追いつくための clone が遅くなる**。1 つの横断変更が「submodule 側 PR + hub の pin 更新 PR」の 2 本以上になる。
- **案 B**: 横断変更は 1 PR。hub の pre-commit(gitleaks + biome + tsc + vitest + audit + model-ids)は全体に走るため、**変更パスで絞る**改修が要る。genai-lab-ts の lefthook は `.githooks` に統一する。pre-push の E2E は、クラウドの sandbox で WebKit を取得できず**push ごとに Kaz の承認でバイパスしている**現状が、対象が増えて悪化する。
- **案 C**: 統合する組だけ。

### 4.5 リスク

| リスク | 案 A | 案 B | 案 C |
|---|---|---|---|
| 「追いつきやすさ」が改善しない | **高**: PR 数は減らず、入口が 2 層になる | 中: PR は 1 リポジトリに集まるが、総量(223 件 / 月)は変わらず、1 つの PR 一覧が長くなる | 低: 入口 1 本 + 統合 |
| 巻き込み障害 | 低 | **高**: 検証の canary 失敗やクラウドの E2E 失敗が hub の `gate` を止める | 低(検証は独立) |
| 履歴・メタデータの損失 | なし | PR・issue・Dependabot 履歴・スター・Actions 履歴は移らない。旧 repo は archive して READMEで誘導 | 組の分だけ |
| 必須チェック名(branch protection) | 変更なし | 設定は Kaz の手作業。`gate` 等の名前変更が要る | 組の分だけ |
| gitleaks 指紋の再生成 | 不要 | 要(全リポジトリ) | 統合する組だけ |
| 二重保守 | submodule の pin が古いまま気づかない(ADR-0007 と同型) | なし | なし |
| クラウドセッションの対象リポジトリ | 変わらない | 6 → 1 に減り、セッション起動が簡単 | 6 → 4 |

## 5. 工数見積り(人日 = Claude の実装 + Kaz のレビュー・承認を含む実作業。PR は目安)

見積りの根拠: 追跡ファイル数・workflow 数・lockfile 数・文書参照数(上の実測)と、hub の既存ガード(`tests/repo/*` 12 本)の更新量。実績との突き合わせはしていないため、**±30% の幅**で見る。

### 案 A: submodule(約 4.5〜6 人日 / 8〜11 PR)

| 段 | 内容 | 人日 | PR |
|---|---|---|---|
| A0 | ADR + spec 起票(どれを pin するか、stable tag の規則) | 0.5〜1 | 1〜2 |
| A1 | submodule 3 つを追加、biome・vitest・doc-links・cross-repo ガードの除外 | 1〜1.5 | 2〜3 |
| A2 | CI(`submodules: recursive`、pin の鮮度チェック)、Dependabot `gitsubmodule`、CodeQL | 1 | 2 |
| A3 | 文書(AGENTS.md・README・dependency-policy §9) | 1 | 2 |
| A4 | `mise run up`(3000 番ポートの衝突解消を含む) | 1〜1.5 | 1〜2 |
| 継続 | 各リリースごとに pin 更新 PR(月 5〜10 件の見込み) | 月 0.5 | 月 5〜10 |

### 案 B1: 全面 monorepo(約 17 人日(14〜22)/ 26〜32 PR)

| 段 | 内容 | 人日 | PR |
|---|---|---|---|
| B0 | ADR-0014 + spec 017(履歴の扱い、ディレクトリ配置、必須チェック名、spec の番号体系) | 1〜1.5 | 2 |
| B1 | `secure-dev-roadmap`(workflow 4、DAST・zizmor 設定、3 日クールダウン、gitleaks 再生成) | 1.5〜2 | 3 |
| B2 | `genai-lab-ts`(lefthook → `.githooks`、`es2026` / TS 7.1 のルート) | 1.5 | 3 |
| B3 | `next-agentic-stack`(canary ルート、node27 レーン、beta-lane ガード) | 1.5 | 3 |
| B4 | `from-genai-to-agentic-ai`(914 ファイル、Stryker、e2e、`@platform/*`、spec 6 本) | 3〜4 | 5〜6 |
| B5 | `pydantic-ai-sandbox`(529 ファイル、lockfile 11 本、9 workflow、結合テストの secret) | 3〜4 | 5 |
| B6 | 横断: Dependabot 1 ファイル化、CodeQL matrix、`gate` 集約、フック統一、ガード更新、spec 番号の移行、constitution 改正、リンク約 50 ファイルの書き換え、旧 repo の archive | 3〜5 | 6〜8 |

- **B2(完全統合)を選ぶ場合の追加**: lockfile 統合、catalog 化、クールダウンと TS の版差の解消で +5〜8 人日。区分ごとの方針が保てないため、**非推奨**。

### 案 C: 段階統合(推奨、約 6.5〜9 人日 / 約 14 PR)

| 段 | 内容 | 人日 | PR | 判断ゲート |
|---|---|---|---|---|
| C0 | **入口の 1 本化**: hub に `docs/ATLAS.md`(6 リポジトリの役割・区分・現状・直近の変更・リンク)。週次の GitHub Actions で自動更新(直近 merge PR・open PR・CI 状態)。`mise run up` | 1.5〜2 | 2〜3 | なし。すぐ着手可 |
| C1 | `genai-lab-ts` → `from-genai-to-agentic-ai` に統合(同区分・同ピン・23 参照・lab は spec 0 件、143 ファイル。履歴は保持) | 2〜3 | 4〜5 | C0 の後、Kaz が可否を判断 |
| C2 | `secure-dev-roadmap` → `from-genai` の `security/`(本番 → 学習へ区分変更。3 日クールダウン・zizmor・DAST は別ルート・path filter で維持。hub は本番のまま CI を増やさない) | 2〜3 | 4〜5 | C1 の結果を見て着手(区分変更は決定済み) |
| C3 | 全体文書の更新(hub `dependency-policy` §9.1 / §9.4 / §9.5 の区分変更、cross-repo-adoption-review の addendum、constitution の追記) | 1 | 2 | C1・C2 の後 |

- 結果: 6 → 4 リポジトリ(hub、from-genai(+ lab + secure-dev)、nas、sandbox)。検証 2 つは独立。C2 を見送れば 6 → 5。
- ベースを `genai-lab-ts` にする場合は +1〜2 人日(ワークスペース化と 914 ファイルの移動)。`secure-dev-roadmap` をベースにすると学習 2 リポの方針を合わせる側にまわり手戻りが大きい。どちらも不採用。

## 6. 推奨とその理由

1. **C0 を最初にやる**: 「大きくなって追いつけない」の主因は、入口が無いことと PR が多いこと。入口の自動化は、どの構成を選んでも必要になり、後戻りがない。
2. **統合の単位は「区分が同じで、参照が濃い組」**: `genai-lab-ts` と `from-genai` は参照が最も濃く(23 回)、版・クールダウン・ツールの固定も同じ。方針を変えずに統合できる最小の組。`secure-dev-roadmap` は中身がロードマップ文書とハンズオンで学習の性格が強く、hub との文書参照は 2 件だけのため、学習区分へ移して `security/` に入れる(2026-12-13 決定)。
3. **検証 2 リポジトリは独立のまま**: canary の失敗(例: 12-06 の `next-agentic-stack` #100、`verify-node27` の赤)が hub の `gate` を止めないこと自体が、この区分の目的。hub 側の入口(atlas)から辿れれば十分。
4. **submodule は採らない**: 統合する中身(コード依存)が無く、secret-scan・Dependabot・clone・横断 PR のすべてで負担が増える。もし「1 回の clone で全部見たい」だけが目的なら、atlas + `mise run up` が同じ目的をより安く満たす。

## 7. 前提と未確認

- 工数は ±30%。履歴を保持して取り込む(`git subtree` / `git filter-repo` + merge commit。squash は gitleaks 指紋を壊すため不可)前提。
- Dependabot `gitsubmodule` が cooldown に対応するか、および `gitleaks git` が submodule を読まないことは、公式資料で未確認(後者は AGENTS.md の記述と `git` モードの仕様からの推定)。案 A を選ぶ場合は実装前に検証する。
- branch protection と必須チェックの名前変更は GitHub の設定で、Kaz の手作業になる。
- 各 spec の「完了」状態は見ていない。移行中に走っている spec があるなら、先に区切りを付ける必要がある。

## 8. 判断してほしい点

1. 案 C の C0 に着手してよいか(推奨、約 2 人日)。
2. 上記の決定(ベース = `from-genai`、`secure-dev-roadmap` は学習区分へ)を ADR-0014 として起票してよいか。
3. 案 B(全面)・案 A(submodule)を、それでも採る場合の理由があれば教えてほしい。

## 9. 承認後の次の一手

hub に `docs/adr/0014-repository-structure.md`(Proposed)と `specs/017-repository-structure/`(requirements・traceability)を起票する。ADR-0003 の再評価条件(Turborepo・ルート uv workspace)も参照する。PR は英語、チャットは日本語。
