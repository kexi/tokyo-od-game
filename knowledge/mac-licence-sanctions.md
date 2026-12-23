---
type: Reference
title: Mac 版の行政処分と 1 日の終わり（停止日数・前歴・講習）
description: Web 版の行政処分（src/game/sanctions.ts）と 1 日の終わり（main.ts endDay・#day-end・#day-next）を Mac 版に移した記録（② 02-2）。表は sanctions.ts の名前付きの表を SanctionRules.cmake で、文言は ja.ts を WordingRules.cmake で読む。HUD と走行記録の 6・15 の直書きを表に置き換えた。NextDay を 2 段にしたこと、前歴と停止日数の保存、免許センターの出頭が無いためその場で執行すること、停止中は走行中の法令の検査を止めること（main.ts isDriving）、1 日の終わりを開いた直後のクリックを受け付けないこと、Web と違う所とその理由。
tags: [traffic-law, testing, logging]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests-02-2", at: 2026-12-23T00:00:00Z }
  - { by: "process:api-sanction-script-02-2", at: 2026-12-23T00:00:00Z }
  - { by: "process:day-end-captures-02-2", at: 2026-12-23T00:00:00Z }
  - { by: "process:review-fix-repro-02-2", at: 2026-12-23T00:00:00Z }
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
  - { resource: native/src/Driving.cpp }
  - { resource: native/tests/Signals.cpp }
  - { resource: native/src/Automation.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/sanction.jsonl }
---

# Mac 版の行政処分と 1 日の終わり（停止日数・前歴・講習）

項目 ② の 2 つ目のバッチ（02-2）。[判子](mac-stamp.md)（02-1）の次。運転のアドバイスと「違反の記録を見る」は 02-3 で足す。

## 値と文言の出どころ

- sanctions.ts の式の中にあった数を、値を変えずに名前付きにした: `SUSPENSION`・`SHORTENED` を export し、欠格年数の `1 + Math.min(prior, 2)` は ③ B1 が先に `REVOCATION_YEARS = [1, 2, 3]` と名前を付けていたので、main を取り込んだ時にそれに合わせた（PursuitRules.cmake と同じ行を読む）、前歴の段の `Math.min(prior, 3)` を `SUSPENSION.length - 1` にした。tests/traffic.test.ts に欠格年数と前歴 3 超の検査を足した。
- native/SanctionRules.cmake が `SUSPENSION` を段ごとに読み（`steps: [...]` と `revoke: N` の数が合わなければ FATAL_ERROR、段の数がそろわなければ FATAL_ERROR）、`SHORTENED`・`REVOCATION_YEARS` と traffic.ts の `SUSPENSION_POINTS`（6）・`REVOCATION_POINTS`（15）を読む。後の 2 つは 1 段目の最初の点数と取消の点数に static_assert で照合する。
- 乗車の「2 回聞く」の 5 秒は main.ts の式の中にあったので `SUSPENDED_ASK_MS` に括り出し、同じ cmake で読む。取消の `365 * years` の 365 も sanctions.ts の `DAYS_PER_YEAR` にして main.ts と cmake が読む。
- cmake は形の違う項目を黙って落とさない: 段ごとに「読めた `[a, b]` の数 = 内側の `[` の数」、`SHORTENED` は「読めた `a: b` の数 = `:` の数」を照合し、違えば FATAL_ERROR。数は文字で数える（CMake のリストは `[` の内側の `;` で切らないので、`[` を MATCHALL したリストの長さは 1 になる）。
- 文言は native/WordingRules.cmake が AtlasRules.cmake の `atlas_text` で 1 キーずつ読む（折り返した値も読め、先頭の絵文字「📮」は落ちる）。`{name}` の差し替えは Licence.cpp の `fill()`（i18n.t と同じく全部の出現を替える）。前からあった Overlay.cpp の `filled` と AtlasGame.cpp の `replaced` は `fill()` にまとめた。

## 流れ

1. 「今日の運転を終える」（Action::NextDay、API の `newDay`）→ `Game::endDay()`: `decideSanction(points, prior)` を保留し、`day_end` を出して `Screen::DayEnd` を開く。
2. 1 日の終わり（Web の #day-end）: ポスト・今日の記録・行政処分・講習のボタン（停止のときだけ。押すと日数から短縮分を引き、ボタンは押せなくなる）・翌日へ。Esc と一時停止では閉じない（Web は modal）。
3. もう一度 NextDay（翌日へ）→ `Game::nextDay()`: 保留の処分を執行（停止は日数、取消は 365 × 年数を `suspendedDays` に、前歴 +1、累積点数 0、`sanction` を出す）→ 停止日数を 1 減らす → 日付を進めてタイトルへ。
4. 停止中は発進（タイトルから）で toast.suspendedToday を出し、降りた後の乗車は 1 回目に toast.suspendedWarn（キーは `keyCap(Action::Door)`）を出して乗せず、5 秒以内の 2 回目で乗せる。
5. 停止中は `Game::checkRules()` が走行中の法令の検査（速度・逆走・通行止め・左側通行・徐行・信号・一時停止・進路変更・転回・追越し・車両横断禁止・警笛・ベルト・無灯火）をせず、徒歩・タクシーの時と同じく状態を捨てる。携帯電話・事故・放置駐車はこの外にあり、停止中も計上する。

累積点数は処分の執行でだけ 0 になり、反則金などは累計のまま（オーナーの決定、Web と同じ）。

## 停止中の違反（計画の openQuestions 9 番目への答え）

Web の main.ts は `const isDriving = isInCar && !frozen && !law.state.suspended;`（5411 行付近）で、200 ms ごとの法令の検査の塊（5415〜5668 行付近）を停止中は丸ごと飛ばす。無免許運転（5485 行付近、`law.state.suspended && speed > 5`）もこの塊の中なので、**Web では無免許運転が一度も計上されない**。Web 側の取りこぼしとみられるが、法令ポートの範囲なのでここでは直さず申し送る。塊の外の携帯電話（5721 行付近）・事故（8303 行付近）・放置駐車は停止中も届く。

Mac は Web に合わせて、停止中は `checkRules()` を止めた（Driving.cpp）。前のコミットでは止めておらず、停止中にベルト 1 点 + 携帯電話 3 点を重ねると 1 日の終わりで新しい停止が決まり、`executeSanction` が `suspendedDays` を代入で上書きして、残り 89 日が 29 日に縮んだ（レビューの再現）。

残ること（オーナーの判断待ち）: 携帯電話・事故・放置駐車は停止中も点数が付くので、前歴が多いと停止中の 1 日で新しい処分が決まり、残りの日数を上書きする（長くも短くもなる）。例: 前歴 1・12 点の取消 2 年（729 日）の後は前歴 2 で、停止中に携帯電話を 1 回（3 点）使うと `decideSanction(3, 2)` は停止 120 日、講習で 60 日になり、翌日へで残りが 59 日に縮む。上書きの式は Web の `executeSanction` と同じだが、Web は未検挙の違反が点数に入らない（検挙で数える）ので、Mac の即時加点では ③ B2 までずっと起きやすい。Web と同じ式なので、Mac だけ `std::max` で守ることはしなかった。直すなら Web と Mac を一緒に直す。

もう 1 つ: Web は `!isDriving` で `currentLimit` を null にし、停止中・徒歩中は速度計の制限の表示が消える。Mac の HUD の制限（`Game::limit`）は `environmentUpdate()` が法令の検査とは別に道から決めるので、停止中も（前から徒歩中も）出たまま。表示だけの違いで、ここでは変えていない。

## 計画（item-02.json）と違った所

- Screen::DayEnd は Replay の後ろではなく列挙の末尾（Graphics の後ろ）。計画の後に StartMap・WideMap・Notes・Graphics が足されていた。Action::Course も末尾。
- `Record.day` は足さなかった。F-clock で `Game::days`（この回で終えた日数、保存しない）が入っていたので、API の `licence.day` はそれを出す。
- NextDay を 2 段にしたので、1 回で翌日になる前提の既存の検査をすべて 2 回にした: Collisions.cpp（点数は 0 に戻らず持ち越すことを確かめる形に変えた）、Signals.cpp の 3 か所、Tests.cpp の checkGameClock と checkClockApi、clock.jsonl、expressway-warp.jsonl。
- 計画の API シナリオの「16 秒おきの携帯電話」は、法令ポートの後の冷却 30 秒（`PHONE_COOLDOWN_MS`）と速度 5 km/h 超、ベルト無しで始まることに合わせ、ベルトを締め、31 秒止まってから再び走って 2 回目を押す形にした。
- endDay で車を止める処理は入れなかった。道路の画面以外では世界が進まない（Game::update）ので、Web の `vehicle.setFrozen(true)` と同じになる。

## Web と違う所と理由

| 所                                      | Web                                                                                            | Mac                                                                                                                                      | 理由                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 処分の執行                              | ポストの翌日に免許センターへ出頭（17:00 期限）。センターが見つからなければ翌日へでその場で執行 | いつも翌日へでその場で執行                                                                                                               | Mac に進む時計・出頭のミッション・police.json の読み込みが無い。Web 自身の「センターが無い」経路を移した                                                                                                                                                                                                                                                             |
| `sanction` ログの `course`              | その場の執行は `executeSanction(…, false)` なので、講習を受けても false                        | 講習を受けたら true                                                                                                                      | 講習で短くなった日数を執行するのに course false と書くのは Web の取りこぼしとみなした。`suspendedDays` は同じ                                                                                                                                                                                                                                                        |
| 前歴と停止日数                          | メモリだけ（再読み込みで 0）                                                                   | 累積点数と一緒に drive.json に保存（version 1 のまま、無ければ 0）                                                                       | Mac は累積点数を前から保存している。点数だけ残して前歴を忘れると、別の段で判定してしまう                                                                                                                                                                                                                                                                             |
| 未検挙・通知                            | 未検挙は点数に入らず、`caught`・`notices` は別に数える                                         | 警察が無効なら全件が検挙。有効なら（③ B4 から）未検挙は点数に入らず、後日通知は 1 日の終わりの郵便で検挙し、`caught`・`notices` を数える | 検挙の台帳は ③ B2 が持ち、現認と郵便は ③ B4 が入れた（[警察](mac-police.md)。オーナーの決定）                                                                                                                                                                                                                                                                        |
| HUD の札                                | 「違反点数 N / 6」だけ                                                                         | 「免許停止の対象」「免許取消の対象」、停止中は「免許停止中　あと N 日」                                                                  | Mac に前からある札を表に置き換えた。Web の 6 の直書きは移さない                                                                                                                                                                                                                                                                                                      |
| 停止中の発進の注意                      | 翌日へを押した時                                                                               | タイトルからの発進の時                                                                                                                   | Mac の翌日はタイトルに戻るので、翌日へで出すと運転を始める前に消える                                                                                                                                                                                                                                                                                                 |
| 乗車の警告の表示時間                    | toast の既定                                                                                   | 2 回目を受け付ける 5 秒のあいだ出す                                                                                                      | 警告の文が長く、2 回目が効く間だけ読めればよい                                                                                                                                                                                                                                                                                                                       |
| 開いた直後のクリック                    | 「今日の運転を終える」と「翌日へ」は重ならない                                                 | 1 日の終わりを開いてから 0.5 秒（`Game::dayEndSettleS`）はクリックを受け付けない（Overlay::activate）                                    | Mac の「翌日へ」は処分のある時だけ走行記録の「今日の運転を終える」とほぼ同じ所に来る。ダブルクリックで処分が読む前に執行され、講習の機会ごと保存された。描き直し前の古いボタンに当たっても NextDay なので、ボタンを動かすだけでは防げない。キーで走行記録から翌日へ進む経路は無く、API の `newDay` は台本の意図なので、守るのはクリック（API の `click` を含む）だけ |
| アドバイス・違反の記録を見る・AI 指導員 | あり                                                                                           | AI 指導員だけ無し（アドバイスと記録は 02-3 で足した: [違反の記録](mac-violation-records.md)）                                            | AI 指導員は Mac にオンデバイス LLM が無い                                                                                                                                                                                                                                                                                                                            |

## 確かめたこと

- drive-tests の checkSanctions: decideSanction の表（(5,0) なし〜(3,7) は前歴 3 と同じ）、6 点で 1 日の終わり → 翌日へで `suspendedDays` 29・前歴 1・点数 0、講習ありで 0、5 点は持ち越し、15 点で 364 日、停止日数は 1 日ずつ減り 0 で止まる、保存と古い保存、`fill()` と読み込んだ文言に `{` が残らないこと、1 日の終わりのボタン（翌日へ・停止だけ講習・講習の後は押せない・戻る無し）、発進と乗車の警告。
- api-sanction（sanction.jsonl）: 携帯電話 2 回で 6 点 → `dayEnd` が 30 日・短縮 29 → Esc で閉じない → 講習で 1 日 → 翌日へでタイトル・前歴 1・停止 0・点数 0。応答とログをスキーマで検査し、`day_end`（points 6・sanction suspension）と `sanction`（suspendedDays 1・course true・prior 1）を確かめた。
- レビューの後: drive-tests の checkSanctions に、走行記録のボタンを 2 回クリックしても（古いボタンでも新しい「翌日へ」でも）執行されず、0.5 秒後は講習 → 翌日へが押せること、講習ありの `sanction` が course true・suspendedDays 1 であること、5 秒を過ぎた乗車でまた警告が出ること、HUD の札と走行記録の一行（`licenceLine`）の出し分け、今日の反則金が今日の分だけであることを足した。Signals.cpp の checkSeatBelt に、停止中はベルト無しでも計上されず、携帯電話は計上され、3 点では新しい処分が無く、残りは 1 日だけ減ることを足した。台本でも、同じ座標の `click` 2 回で 1 日の終わりのまま前歴 0、`step` 0.6 秒の後の `click` で執行されること、12 点 → 停止 90 日 → 翌日 89 日で、ベルトを外して走っても違反 0 のまま翌日 88 日になることを確かめた。
- 1 日の終わりの描画は初めて描いた時に 1 回だけ `day_end_drawn`（`sanction`・`durationUs`）を出す。台本の 1 回目は 11.8 ms（文字の組みを含む）。表示中は世界が止まっているので走行中のフレームには効かない。走行中の HUD の追加は札の `licenceLine` 1 回だけ。
- 撮影（1920 × 1080）: 6 点の 1 日の終わり、講習の後（ボタンが淡くなる）、前歴 1 の 12 点で取消 2 年、取消の後の HUD（「免許停止中　あと 729 日」と発進の注意）。
