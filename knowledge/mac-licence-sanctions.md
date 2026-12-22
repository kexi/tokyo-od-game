---
type: Reference
title: Mac 版の行政処分と 1 日の終わり（停止日数・前歴・講習）
description: Web 版の行政処分（src/game/sanctions.ts）と 1 日の終わり（main.ts endDay・#day-end・#day-next）を Mac 版に移した記録（② 02-2）。表は sanctions.ts の名前付きの表を SanctionRules.cmake で、文言は ja.ts を WordingRules.cmake で読む。HUD と走行記録の 6・15 の直書きを表に置き換えた。NextDay を 2 段にしたこと、前歴と停止日数の保存、免許センターの出頭が無いためその場で執行すること、Web と違う所とその理由。
tags: [traffic-law, testing, logging]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests-02-2", at: 2026-12-23T00:00:00Z }
  - { by: "process:api-sanction-script-02-2", at: 2026-12-23T00:00:00Z }
  - { by: "process:day-end-captures-02-2", at: 2026-12-23T00:00:00Z }
sources:
  - { resource: src/game/sanctions.ts }
  - { resource: src/game/traffic.ts }
  - { resource: src/main.ts }
  - { resource: src/i18n/ja.ts }
  - { resource: index.html }
  - { resource: native/SanctionRules.cmake }
  - { resource: native/WordingRules.cmake }
  - { resource: native/src/Licence.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/src/Overlay.cpp }
  - { resource: native/src/Automation.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/sanction.jsonl }
---

# Mac 版の行政処分と 1 日の終わり（停止日数・前歴・講習）

項目 ② の 2 つ目のバッチ（02-2）。[判子](mac-stamp.md)（02-1）の次。運転のアドバイスと「違反の記録を見る」は 02-3 で足す。

## 値と文言の出どころ

- sanctions.ts の式の中にあった数を、値を変えずに名前付きにした: `SUSPENSION`・`SHORTENED` を export し、欠格年数の `1 + Math.min(prior, 2)` を `DISQUALIFICATION = { baseYears: 1, priorCap: 2 }`、前歴の段の `Math.min(prior, 3)` を `SUSPENSION.length - 1` にした。tests/traffic.test.ts に欠格年数と前歴 3 超の検査を足した。
- native/SanctionRules.cmake が `SUSPENSION` を段ごとに読み（`steps: [...]` と `revoke: N` の数が合わなければ FATAL_ERROR、段の数がそろわなければ FATAL_ERROR）、`SHORTENED`・`DISQUALIFICATION` と traffic.ts の `SUSPENSION_POINTS`（6）・`REVOCATION_POINTS`（15）を読む。後の 2 つは 1 段目の最初の点数と取消の点数に static_assert で照合する。
- 乗車の「2 回聞く」の 5 秒は main.ts の式の中にあったので `SUSPENDED_ASK_MS` に括り出し、同じ cmake で読む。
- 文言は native/WordingRules.cmake が AtlasRules.cmake の `atlas_text` で 1 キーずつ読む（折り返した値も読め、先頭の絵文字「📮」は落ちる）。`{name}` の差し替えは Licence.cpp の `fill()`（i18n.t と同じく全部の出現を替える）。前からあった Overlay.cpp の `filled` と AtlasGame.cpp の `replaced` は `fill()` にまとめた。

## 流れ

1. 「今日の運転を終える」（Action::NextDay、API の `newDay`）→ `Game::endDay()`: `decideSanction(points, prior)` を保留し、`day_end` を出して `Screen::DayEnd` を開く。
2. 1 日の終わり（Web の #day-end）: ポスト・今日の記録・行政処分・講習のボタン（停止のときだけ。押すと日数から短縮分を引き、ボタンは押せなくなる）・翌日へ。Esc と一時停止では閉じない（Web は modal）。
3. もう一度 NextDay（翌日へ）→ `Game::nextDay()`: 保留の処分を執行（停止は日数、取消は 365 × 年数を `suspendedDays` に、前歴 +1、累積点数 0、`sanction` を出す）→ 停止日数を 1 減らす → 日付を進めてタイトルへ。
4. 停止中は発進（タイトルから）で toast.suspendedToday を出し、降りた後の乗車は 1 回目に toast.suspendedWarn（キーは `keyCap(Action::Door)`）を出して乗せず、5 秒以内の 2 回目で乗せる。無免許運転の計上は法令ポートの範囲。

累積点数は処分の執行でだけ 0 になり、反則金などは累計のまま（オーナーの決定、Web と同じ）。

## 計画（item-02.json）と違った所

- Screen::DayEnd は Replay の後ろではなく列挙の末尾（Graphics の後ろ）。計画の後に StartMap・WideMap・Notes・Graphics が足されていた。Action::Course も末尾。
- `Record.day` は足さなかった。F-clock で `Game::days`（この回で終えた日数、保存しない）が入っていたので、API の `licence.day` はそれを出す。
- NextDay を 2 段にしたので、1 回で翌日になる前提の既存の検査をすべて 2 回にした: Collisions.cpp（点数は 0 に戻らず持ち越すことを確かめる形に変えた）、Signals.cpp の 3 か所、Tests.cpp の checkGameClock と checkClockApi、clock.jsonl、expressway-warp.jsonl。
- 計画の API シナリオの「16 秒おきの携帯電話」は、法令ポートの後の冷却 30 秒（`PHONE_COOLDOWN_MS`）と速度 5 km/h 超、ベルト無しで始まることに合わせ、ベルトを締め、31 秒止まってから再び走って 2 回目を押す形にした。
- endDay で車を止める処理は入れなかった。道路の画面以外では世界が進まない（Game::update）ので、Web の `vehicle.setFrozen(true)` と同じになる。

## Web と違う所と理由

| 所                                      | Web                                                                                            | Mac                                                                     | 理由                                                                                                          |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 処分の執行                              | ポストの翌日に免許センターへ出頭（17:00 期限）。センターが見つからなければ翌日へでその場で執行 | いつも翌日へでその場で執行                                              | Mac に進む時計・出頭のミッション・police.json の読み込みが無い。Web 自身の「センターが無い」経路を移した      |
| `sanction` ログの `course`              | その場の執行は `executeSanction(…, false)` なので、講習を受けても false                        | 講習を受けたら true                                                     | 講習で短くなった日数を執行するのに course false と書くのは Web の取りこぼしとみなした。`suspendedDays` は同じ |
| 前歴と停止日数                          | メモリだけ（再読み込みで 0）                                                                   | 累積点数と一緒に drive.json に保存（version 1 のまま、無ければ 0）      | Mac は累積点数を前から保存している。点数だけ残して前歴を忘れると、別の段で判定してしまう                      |
| 未検挙・通知                            | 未検挙は点数に入らず、`caught`・`notices` は別に数える                                         | 全件を検挙として数え、`caught` は今日の件数、`notices` は 0             | Mac は違反を即時に計上する。検挙の台帳は ③ B2 が持つ（オーナーの決定）                                        |
| HUD の札                                | 「違反点数 N / 6」だけ                                                                         | 「免許停止の対象」「免許取消の対象」、停止中は「免許停止中　あと N 日」 | Mac に前からある札を表に置き換えた。Web の 6 の直書きは移さない                                               |
| 停止中の発進の注意                      | 翌日へを押した時                                                                               | タイトルからの発進の時                                                  | Mac の翌日はタイトルに戻るので、翌日へで出すと運転を始める前に消える                                          |
| 乗車の警告の表示時間                    | toast の既定                                                                                   | 2 回目を受け付ける 5 秒のあいだ出す                                     | 警告の文が長く、2 回目が効く間だけ読めればよい                                                                |
| アドバイス・違反の記録を見る・AI 指導員 | あり                                                                                           | 無し（アドバイスと記録は 02-3）                                         | AI 指導員は Mac にオンデバイス LLM が無い                                                                     |

## 確かめたこと

- drive-tests の checkSanctions: decideSanction の表（(5,0) なし〜(3,7) は前歴 3 と同じ）、6 点で 1 日の終わり → 翌日へで `suspendedDays` 29・前歴 1・点数 0、講習ありで 0、5 点は持ち越し、15 点で 364 日、停止日数は 1 日ずつ減り 0 で止まる、保存と古い保存、`fill()` と読み込んだ文言に `{` が残らないこと、1 日の終わりのボタン（翌日へ・停止だけ講習・講習の後は押せない・戻る無し）、発進と乗車の警告。
- api-sanction（sanction.jsonl）: 携帯電話 2 回で 6 点 → `dayEnd` が 30 日・短縮 29 → Esc で閉じない → 講習で 1 日 → 翌日へでタイトル・前歴 1・停止 0・点数 0。応答とログをスキーマで検査し、`day_end`（points 6・sanction suspension）と `sanction`（suspendedDays 1・course true・prior 1）を確かめた。
- 撮影（1920 × 1080）: 6 点の 1 日の終わり、講習の後（ボタンが淡くなる）、前歴 1 の 12 点で取消 2 年、取消の後の HUD（「免許停止中　あと 729 日」と発進の注意）。
