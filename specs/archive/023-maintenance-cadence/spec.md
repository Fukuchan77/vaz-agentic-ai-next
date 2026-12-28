# 023-maintenance-cadence

## Project Description

例外の期限がばらばらで、定期の保守がなかった。設計判断は [ADR-0015](../../../docs/adr/0015-maintenance-cadence.md)。

## Requirements

- **R1 (定例日)**: 第1・第3水曜日(JST)に、期限の確認、脆弱性スキャン、最新化を行う。
- **R2 (期限)**: `pip-audit` の除外には期限があり、期限は定例日。

## Out of Scope

- 定例を起動する仕組み(リポジトリの外の定期タスク)。
- 他のリポジトリの検査テスト。
