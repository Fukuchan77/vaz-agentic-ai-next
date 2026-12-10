# ADR-0013: `/api/chat` と `/api/jobs` はセッション必須・レート制限・入力上限で守る

- **Status**: 承認済み(2026-12-10)
- **承認**: 2026-12-10、Fukuchan77 がプロジェクトスレッドで HIGH から LOW までの全件修正を選んだ。
- **Date**: 2026-12-10
- **仕様根拠**: [`specs/016-security-review-remediation/spec.md`](../../specs/016-security-review-remediation/spec.md) R1〜R5、[`.sdd/reviews/security-review-20261210.md`](../../.sdd/reviews/security-review-20261210.md)

散文は日本語、識別子・型・パス・コードは英語(`spec.json` `language: ja`)。

## Context

レビューで、匿名の `POST /api/jobs`(1 リクエストで最大 20 回の LLM 呼び出し)と `POST /api/chat` が、認証もレート制限もなく provider キーの課金を消費できると判定された(HIGH)。route のコメントは「IdP のテナントがまだ無いので匿名」と述べていた。さらに Auth.js の `handlers` がマウントされておらず、誰もサインインできない。

## Decision

1. **セッションを既定で必須にする。** `AUTH_REQUIRED` は既定 `true`。`false` を明示したときだけ匿名を許す。ローカル開発と E2E(IdP がない)は `false` にする。env でオフにできるのは、認証そのものの有無であって、allow-list(`ADMIN_EMAILS`、`RECIPIENT_ALLOWLIST`)ではない。allow-list を env にしない原則は変えない。
2. **匿名を許す設定でも、レート制限と入力上限は外せない。** どちらも env で無効化できない(上限値の調整だけできる)。
3. **レート制限は Redis の固定窓カウンタ。** キーは `user:<id>` と `ip:<addr>` の 2 本で、両方を通す。Redis に届かないときはプロセス内カウンタに退避する。失敗時に開放(無制限)にはしない。複数インスタンスでは退避中の上限がインスタンス数倍になるが、無制限よりよい。
4. **IP は `TRUSTED_PROXY_HOPS`(既定 1)で決める。** `x-forwarded-for` の右から数えた位置を使い、クライアントが先頭に足した偽の値は無視する。ヘッダがなければ `unknown` で 1 つのバケットにまとめる(厳しい側に倒す)。
5. **入力上限は定数で持つ。** `@vaz/schemas` の定数にし、変更は reviewed な commit にする(`MAX_PLAN_STEPS` と同じ扱い)。
6. **Auth.js の `handlers` をマウントする。** 配線だけで、テナントがないため往復は検証できない。

## Consequences

- 既定の構成では、サインインしないとチャットできない。IdP を設定していない開発者は `AUTH_REQUIRED=false` を `.env.local` に書く。
- レート制限の窓と上限(`RATE_LIMIT_*`)は運用で調整できる。
- Redis 障害時にも制限は効くが、インスタンスごとになる。

## 再検討条件

- 利用者ごとの課金上限が要るとき(固定窓ではなく、トークン単位の予算を DB に持つ)。
- 複数インスタンスで Redis 障害が頻発するとき(退避の方針を失敗時拒否に変える)。
- IdP のテナントが用意できたとき(R5 のサインイン往復を E2E で検証する)。
