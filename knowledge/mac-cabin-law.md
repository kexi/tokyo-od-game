---
type: Reference
title: Mac 版の運転席の規則（座席ベルト・無灯火・警音器・携帯電話）
description: 運転席での操作を見る 4 つの規則を Web の閾値と冷却で Mac 版に移した記録（b3）。main.ts の式に直に書かれていた値を src/game/cabinLaw.ts に名前を付けて出し、LawRules.cmake が読む。座席ベルトは外れた状態で始まり、手動では B で締め、自動運転は毎回の更新で締める。Web と違う所（夜の境の時刻、携帯電話は開いた時だけ、自動運転中の携帯電話は記録しない、簡単操作が無い）と確かめた結果。
tags: [traffic-law, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-21T00:00:00Z }
verified:
  - { by: "process:vitest-rules-traffic-b3", at: 2026-12-21T07:30:00Z }
  - { by: "process:night-boundary-script-b3", at: 2026-12-21T07:30:00Z }
  - { by: "process:cabin-rule-mutation-b3", at: 2026-12-21T07:33:00Z }
  - { by: "process:drive-tests-merged-b3", at: 2026-12-21T08:28:00Z }
  - { by: "process:city-routes-replay-merged-b3", at: 2026-12-21T08:29:00Z }
sources:
  - { resource: src/game/cabinLaw.ts }
  - { resource: src/main.ts }
  - { resource: src/game/carControls.ts }
  - { resource: src/game/phone.ts }
  - { resource: src/world/skyLight.ts }
  - { resource: src/geo/sun.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/src/Clock.cpp }
  - { resource: native/tests/Signals.cpp }
  - { resource: native/tests/drive.jsonl }
---

# Mac 版の運転席の規則（座席ベルト・無灯火・警音器・携帯電話）

違反判定の移植の b3。運転者が席でする操作を見る 4 つの規則を、Web 版の値で Mac 版に揃えた。

## 値の出どころ

値は main.ts の式の中に直に書かれていたので、`src/game/cabinLaw.ts` に名前を付けて export し（値と振る舞いは変えていない）、`native/LawRules.cmake` がビルド時に `law::` へ読む。記録の説明文（`violationDetail.*`）も src/i18n/ja.ts から読む。C++ に値は写していない。

| 規則                       | 条件                                                                         | 冷却  | 前の Mac 版                                |
| -------------------------- | ---------------------------------------------------------------------------- | ----- | ------------------------------------------ |
| 座席ベルト（第71条の3）    | 10 km/h 超でベルトなし                                                       | 10 分 | 7 km/h 超・60 秒、車道の上だけ             |
| 無灯火（第52条）           | 夜の度合い 0.5 超、5 km/h 超、前照灯が消えている、自動運転でない             | 5 分  | 値は同じ                                   |
| 警音器（第54条第2項）      | 0.4 秒を超えて鳴らし、前方 20 m 以内に歩行者がなく、周り 12 m 以内に車がない | 30 秒 | 値は同じ                                   |
| 携帯電話（第71条第5号の5） | 5 km/h 超（後退も含む）で使う。事故の通報の間は除く                          | 30 秒 | 3.6 km/h 超・15 秒、通報の間も記録していた |

座席ベルトと無灯火の速さは前向きの速さ（後退は負）で、Web の `vehicle.speedKmh()` と同じく後退では記録しない。4 つとも道の上かどうかを見ない（駐車場でも記録する。Web と同じ）。

警音器の計時は、規則を見ない間（規則オフ・徒歩・タクシー）に捨てる。残すと、その間に押していた時間を足して、短い一鳴らしが違反になる。

## 座席ベルトの初期状態

ベルトは外れた状態で始まる（Web の `controls.belt = false` と同じ。law-decisions の 12）。

- 手動では運転者が B で締める。発進の案内に「B でシートベルト」を足し、締めるまで「ベルト未着用」を黄色で出す。
- 自動運転は毎回の更新で締める。途中で外しても次の更新で締まるので、違反にならない（Web の簡単操作 `autoOperate` と同じ形）。
- 道に置き直しても、締めた・外したを保つ（Web の `controls` は置き直しで変わらない）。タクシーから戻る時は自分の車の状態に従う。
- シナリオとテストの手動の走りは、走り出す前に `{"op":"action","name":"belt"}` か `Action::Belt` で締める。締め忘れると 10 km/h を超えた所で 1 件記録される。

## Web と違う所

- **夜の境の時刻**。Web は太陽の高さから、native は時刻だけの式（6 時に昇り 18 時に沈む。[ゲームの時計](mac-game-clock.md)）から夜の度合いを出す。どちらも 0.5 を超えるのは太陽が地平線の 3° 下に沈んだ所だが、時刻は季節でずれる。

  | 日付       | 夜が終わる（朝） | 夜が始まる（夕） |
  | ---------- | ---------------- | ---------------- |
  | native     | 5:48             | 18:12            |
  | 2026-03-20 | 5:34             | 18:02            |
  | 2026-06-21 | 4:12             | 19:12            |
  | 2026-09-23 | 5:18             | 17:47            |
  | 2026-12-21 | 6:34             | 16:43            |

  夕の差は、夏至で native が 1 時間早く、冬至で 1 時間 29 分遅い。朝の差は、夏至で native が 1 時間 36 分遅くまで夜、冬至で 46 分早く明ける。4 つのプリセット（7・13・17.45・21.25 時）のうち無灯火の対象は 21.25 だけ。

- **携帯電話は開いた時だけ使用とみなす**。Web は最後に触ってから 2 秒を「使用中」とする（phone.ts `isInUse`）。native のスマホの画面は世界を止めるので、開いたまま走る場面が無い。
- **自動運転中の携帯電話は記録しない**。Web は自動運転中でも記録する。native ではこの画面が行き先・ミッション・タクシーの入り口を兼ねるので、自動運転を任せたまま開くと違反になってしまう。
- **簡単操作が無い**。Web は既定（簡単操作）でベルトが自動で締まる。native の手動は Web の「リアル」に当たり、運転者が締める。
- **自動運転は必ずベルトを締める**。Web でベルトを締めるのは簡単操作（`autoOperate`）だけで、「リアル」のまま自動運転に任せ、ベルトを外していると記録する。native には簡単操作が無いので、自動運転が締める（決定 12）。
- **警笛鳴らせの区間の免除はまだ無い**。Web は `HornRule.isRequired` で除く。b7（区間の規制）で足す。
- **毎フレーム判定する**。

## 確かめたこと

- 夜の境は、`sunPosition`（src/geo/sun.ts）を東京駅（35.68075, 139.76345）で 1 秒刻みに読み、高度が −3° を切る時刻を出した。native は `daylightAt` の高度の式を同じ刻みで解いた。native の境は `checkNoLights` が 18:09 に 0 件・18:15 に 1 件で守る。
- `native/tests/Signals.cpp` に足した単体テスト: `checkSeatBelt`（9 km/h と後退 11 km/h は 0 件、11 km/h で 1 件、10 分以内に 2 件目は出ず、過ぎると出る、車道の外でも記録する）、`checkBeltKept`（置き直しで保つ、自動運転が締め直す）、`checkNoLights`（夜に消して 6 km/h で 1 件、4 km/h・自動の灯火・昼・自動運転は 0 件）、`checkHornMisuse`（0.5 秒で 1 件、0.3 秒・前方 18 m の歩行者・後ろ 10 m の車は 0 件、前方 22 m と後ろの歩行者・14 m の車は危険に数えない、30 秒の冷却、計時を捨てる）、`checkPhoneUse`（6 km/h と後退 6 km/h で 1 件、4 km/h・自動運転・通報の間は 0 件、30 秒の冷却）。
- 変異 10 種（ベルトの判定を外す・7 km/h・速さの絶対値・冷却 60 秒、無灯火の自動運転の条件、歩行者の前方の条件、警音器の計時を捨てる処理、携帯電話の自動運転の条件・冷却、自動運転が締める処理）でそれぞれ検査が落ちた。最後の 1 つは `checkBeltKept` より前に走る b1 の徐行の検査で落ちた（自動運転が座席ベルトを記録する）。
- main を取り込んだ後: `just check-mac-routes .qa/mac/tiles` は到着 8 件・違反 0 件。`check-mac-route`・`check-mac-departures`・`check-mac-expressway`・`check-mac-weather`（小雨・雨）の記録にも違反は 0 件。同じ日の api と走行のログを調べ、座席ベルトの記録は `drive.jsonl` が狙って出す 1 件だけだった。
- `just check-mac-trips` は b3 では走らせていない。
