---
type: Reference
title: 街路の交通ルールのエンジン（src/rules）
description: 自車の街路の違反判定（速度・右側通行・一方通行・通行禁止・徐行・転回禁止・指定方向外進行禁止・指定通行区分・通行帯・進路変更禁止・信号と一時停止）を main.ts の直書きから src/rules のルールエンジンへ移した記録。文脈（RuleContext）の中身、ルールの約束、main.ts に残した判定とその理由、移しても変わらないこと・変わった順番。
tags: [traffic-law]
status: stable
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-09T16:30:00Z }
verified:
  - { by: process:vitest, at: 2026-12-09T16:25:00Z }
sources:
  - id: tests
    resource: tests/streetRules.test.ts（ルールごとの正例・負例とエンジンの約束）、tests/laneChangeBan.test.ts（進路変更禁止・通行帯の定義を経路の車線計画と共有していること）
    title: ルールのテスト
    author: claude-opus-5-5
---

# 形

- main.ts は運転中 200 ms ごとに、車の下の道路（`RoadGraph.locate` / `nearest`、幅 + 1.5 m の内）・向きの内積・規制速度・ゲーム内時刻・前の位置・飛び（30 m 以上の移動）・曲がりの最中かを `RuleContext`（`src/rules/types.ts`）に 1 回まとめ、`RuleEngine.step` に渡す。返ってきた `RuleEvent`（違反と冷却、または一時停止の称賛）を `book` / `praise` に渡すだけで、ルールは自分で記録・通知・ログの違反を出さない（`lane_turn_disallowed` と信号の `signal_crossing_*` のログだけはルールの中）。
- ルールは `src/rules/street/*.ts` に 1 つずつ。各ルールは自分の記憶（条件が続いた時刻、来た道など）を持つ。`jump()` は飛んだ時に呼ばれ、`stop()` は運転が止まった時（降車・停止・免停）に呼ばれる。
- 区間規制のコードは `src/rules/sections.ts` の `JARTIC`。`seg.rules`（regulations.ts が区間に投票で付けたもの）を `ruleInForce(ctx, code)` で読む。

# main.ts に残したもの

道路と標識から決まらない判定は main.ts に残した: 首都高の第4章の2（`expresswayWatch.ts`、既にモジュール）、無免許、合図（第53条、ウインカーの記憶と曲がりの監視 `turnAt` が他の UI と共有）、オービス、無灯火・座席ベルト・警音器、側方通過（毎フレーム、`sidePassing.ts`）、放置駐車。

# 移しても変わらないこと・変わったこと

- 閾値・冷却・時間（3 s・2 s・1.5 s・20 s）、判定の条件、記録の文言は移す前と同じ。
- 順番だけ変わった。前は「速度 → 右側通行 → 一方通行 → 首都高 → 無免許 → 通行禁止 → …」と混ざっていたが、今は首都高・無免許・合図を先に判定し、街路のルールをまとめて判定してからオービス・灯火・ベルト・警音器を判定する。冷却は違反の種類ごとなので記録の数は変わらない。速度とオービスの順（速度の記録が先にあればオービスの写真はそれに付く）は保つため、オービスはエンジンの後に置いた。
- ゲーム内（ヘッドレス）では確かめていない。クラウドのコンテナから地理院のベクトルタイルに届かず道路が出ないため。単体テストと全テストで確かめた。
