# 020-job-progress-and-approval-ui

## Project Description

ジョブは `running` のまま更新されず、接続前や切断中の進捗は画面に出ず、承認画面はどのページにも組み込まれていなかった。画面からジョブを投入する手段もなかった。この 4 点を直す。

## Requirements

- **R1 (状態)**: `job.status` は実行中 `running`、承認待ち `suspended`、完了 `completed`、再試行を使い切った失敗 `failed` になる。`completed` と `failed` は上書きしない。
- **R2 (失敗の通知)**: 再試行を使い切ったら、`stepId` のない `error` イベントを 1 件出し、進捗の配信を終える。
- **R3 (履歴)**: `GET /api/jobs/:id/stream` は、保存済みのイベントを古い順に送ってから、ライブの配信を続ける。重複は除く。
- **R4 (再接続)**: 終了イベントの前に接続が切れたら、画面は自動で再接続する。
- **R5 (参照 API)**: `GET /api/jobs` は呼び出し元のジョブ(最大 50 件)、`GET /api/jobs/:id` は状態と承認待ちのステップを返す。
- **R6 (画面)**: `/jobs` でジョブを投入して一覧でき、`/jobs/:id` で状態と進捗を見て、承認待ちのステップを承認・拒否できる。
- **R7 (匿名モード)**: `AUTH_REQUIRED=false` では、セッションがなくても、所有者のないジョブに限り参照と承認ができる。

## Design

- 状態は worker が書く。`suspended` は承認待ちの登録より前に書き、登録と承認待ちの間に `await` を挟まない。
- `failed` は Inngest の `onFailure` で書く。試行ごとの失敗では書かない。
- Inngest は関数本体を再実行するので、`step.run` の外で出すイベントは保存が重複する。読み出し側と画面が同じキー(`jobEventKey`)で除く。
- 配信は Redis を購読してから DB を読む。間に出たイベントはどちらかに必ずある。
- 承認待ちは `job_step` の `pending` から判定し、画面側では推測しない。
- R7 は [ADR-0013](../../../docs/adr/0013-api-access-guard.md) の追記。`NODE_ENV=production` は `AUTH_REQUIRED=false` を引き続き拒否する。

## Out of Scope

- 承認者と投入者の分離、承認後の送信失敗の再送、予算超過で止まったジョブの再開。
- 一覧へのジョブの目的の表示(列の追加が要る)。
- 承認が要る specialist の追加。現状の承認表はすべて `false` で、実際の実行では承認待ちは発生しない。
