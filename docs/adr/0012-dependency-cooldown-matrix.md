# ADR-0012: 依存クールダウンを区分ごとにそろえる — 検証・学習・ハブは 24 時間、`secure-dev-roadmap` は 3 日

- **Status**: 承認済み(2026-12-10)
- **承認**: 2026-12-10、Fukuchan77 がプロジェクトスレッドで推奨案を選んだ。
- **Date**: 2026-12-10
- **仕様根拠**: [`specs/015-dependency-cooldown-policy/spec.md`](../../specs/015-dependency-cooldown-policy/spec.md) R1〜R6、[`dependency-policy.md`](../dependency-policy.md) §5、§9

散文は日本語、識別子・型・パス・コードは英語(`spec.json` `language: ja`)。

## Context

承認者が「昨今のセキュリティ事情から、クールダウンを 3 日程度に短縮してはどうか。24 時間は安全か要検討。`next-agentic-stack` と `pydantic-ai-sandbox` は 24 時間でもよいか」と提起した。現状を確認すると、`secure-dev-roadmap` だけが 7 日で、ハブ・`next-agentic-stack`・`from-genai-to-agentic-ai`・`genai-lab-ts` はすでに 24 時間だった。`pydantic-ai-sandbox` の Python 側にはクールダウンが無かった。

公開された事例では、悪性版の取り下げは数時間〜十数時間である(2026-12-10 時点の二次情報。件数は少ない)。

- chalk / debug(2025-09)は約 2.5 時間、Shai-Hulud 2.0(2025-11)は約 12 時間。
- axios は 2〜3 時間、arrayref は 86 分。
- 主要 10 件の分析では、8 件の露出が 1 週間未満。Unit 42 は 24〜72 時間の版のブロックを推奨する。
- Dependabot は 2026-07 から version updates に 3 日の既定を適用し、Renovate 42 の npm プリセットも 3 日である。

24 時間を超えた事例は今回の調査では見つからなかったが、件数が少なく、「安全」ではなく「許容できる」と読む。クールダウンはタイポスクワットや長期潜伏型の侵害には効かない。

## Decision

1. **`secure-dev-roadmap` を 7 日から 3 日にする。** pnpm `minimumReleaseAge: 4320`、uv `exclude-newer = "3 days"`、Dependabot `default-days: 3` を同時に動かす。教材なので、推奨値(3 日程度)と実際の設定を一致させる。
2. **`pydantic-ai-sandbox` に 24 時間を新規に導入する。** Dependabot の pip と github-actions に `default-days: 1`、ルートの `pyproject.toml` に `exclude-newer = "1 day"`。検証用レーンで、本番の秘密情報を持たない前提。
3. **ハブ・`next-agentic-stack`・`from-genai-to-agentic-ai`・`genai-lab-ts` は 24 時間のまま。** ハブを 3 日に延ばすと「短縮」の趣旨に反し、24 時間前提の spec・テストの更新も要る。ハブは `trustPolicy`、`allowBuilds`、audit、CI ゲートで補う。
4. **セキュリティ修正の例外を共通にする。** Dependabot の security updates は cooldown の対象外。pnpm と uv のネイティブ設定は修正版も止めるので、`minimumReleaseAgeExclude` / `exclude-newer-package` で対象パッケージだけを、期限と理由のコメントつきで例外にし、導入後に外す。

## Consequences

- 6 リポジトリの値が §9.5 の 1 つの表で見える。
- `secure-dev-roadmap` は `latest` との差が 7 日から 3 日に縮む(§9.4)。
- `pydantic-ai-sandbox` の `patterns/*` は、Dependabot の cooldown では覆われるが、手作業の `uv lock --upgrade` は覆われない。(2026-12-11 追記: `pydantic-ai-sandbox` の全 `patterns/*` レーンに `exclude-newer = "1 day"` を入れ、この点は解消した。)

## 再検討条件

- 24 時間を超えて残った悪性版が、使っているレジストリ(npm / PyPI)で公開されたとき(その区分を 3 日へ延ばす)。
- Dependabot または Renovate の既定のクールダウンが変わったとき。
- `pydantic-ai-sandbox` の `patterns/*` に手作業の更新が増えたとき(`exclude-newer` を各 lockfile に入れる。2026-12-11 に対応済みのため、この条件は満たされている)。
