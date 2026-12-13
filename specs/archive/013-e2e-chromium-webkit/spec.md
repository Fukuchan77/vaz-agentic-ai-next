# 013-e2e-chromium-webkit

## Project Description

Playwright E2E のブラウザを Chromium(Chrome 系)と WebKit(Safari 系)の 2 系に絞り、Firefox を外す。

背景: クラウドのサンドボックスでは Firefox が起動せず(spec 011 の「環境要因」)、pre-push フックの E2E が毎回失敗し、push のたびに承認者 `Fukuchan77` の承認でフックを迂回していた。また Playwright 1.65 では Firefox が axe を使う E2E で "Page crashed" になり、姉妹リポ `from-genai-to-agentic-ai` の Playwright の版上げが止まっていた。Firefox をマトリクスから外すことで、この 2 つを同時に解消する。

## Requirements

- **R1 (ブラウザ)**: `playwright.config.ts` の projects は `chromium`(Desktop Chrome)と `webkit`(Desktop Safari)のみとする。
- **R2 (ローカル)**: pre-push フックは `mise run test:e2e` で全 project を走らせるため、設定の変更だけで 2 系になる。フックのコメントも 2 系に合わせる。
- **R3 (CI)**: `tests.yml` の `e2e` ジョブは chromium と webkit をインストールし、両 project を実行する(従来は chromium のみ)。anti-false-green(X-3)は 2 project 合算のまま維持する。
- **R4 (退行ガード)**: `tests/repo/ci-workflows.spec.ts` が、設定の project 名が `chromium` / `webkit` のみであること、CI が両方を実行し Firefox を含まないことを固定する。
- **R5 (文書)**: README の E2E 記述と本 spec を更新する。過去の spec(005・011 など)の Firefox の記述は履歴として変えない。

## Non-Functional Requirements

- **NFR-1**: 全 `uses:` は SHA 固定、`permissions:` は `contents: read` のまま(X-1)。
- **NFR-2**: アプリのコードは変更しない(`ChatComposer.tsx` の IME コメントはブラウザ一般の事実の記述なので残す)。

## Verification

- `tests/repo/ci-workflows.spec.ts` の新しい 2 テスト(Red → Green)。
- WebKit の実行は CI の `e2e` ジョブで初めて確認する。クラウドのサンドボックスでは Playwright の CDN がプロキシで遮断され、WebKit をダウンロードできなかった(`playwright install webkit` が失敗)。このため、サンドボックスからの pre-push では webkit の E2E もローカルで完走できない。
- Out of Scope / Future Work: サンドボックスで WebKit を使えるようにする経路(ブラウザの事前配置など)。`from-genai-to-agentic-ai` の Playwright / axe の据え置き解除は別 PR で扱う。
