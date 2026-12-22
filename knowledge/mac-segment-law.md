---
type: Reference
title: Mac 版の同じ道の上で比べる規則（進路変更禁止・転回禁止）
description: 同じ道の上の 2 回の判定を比べる 2 つの規則（src/rules/street の laneChange・uturn）を Web の形と閾値で Mac 版に移した記録（b2）。Web の Segment（交差点から交差点までの道）に当たる「列」を Graph に持たせ、出入り 2 本の節点でつながる辺に同じ番号と向きを付けた。進路変更禁止は合図の車線数えから分けて専用の記憶を持ち、転回禁止は舵角と回った角度から「同じ列の上で向きが 20 秒以内に反転」に替えた。合図の車線数えの「同じ道」も列で比べる。閾値は TS で名前を付けて export し LawRules.cmake が読む。Web と違う所と確かめた結果。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-21T00:00:00Z }
updated: { by: claude-opus-5-5, at: 2026-12-22T23:05:00Z }
verified:
  - { by: "process:vitest-street-rules-b2", at: 2026-12-20T23:27:00Z }
  - { by: "process:drive-tests-b2", at: 2026-12-20T23:33:00Z }
  - { by: "process:segment-rule-mutation-b2", at: 2026-12-20T23:34:00Z }
  - { by: "process:city-routes-replay-b2", at: 2026-12-20T23:36:00Z }
  - { by: "process:pilot-trips-b2", at: 2026-12-20T23:50:00Z }
  - { by: "process:segment-memory-mutation-b2", at: 2026-12-21T00:40:00Z }
  - { by: "process:pilot-trips-merged-b2", at: 2026-12-21T00:30:00Z }
  - { by: "process:departures-merged-b2", at: 2026-12-21T00:20:00Z }
sources:
  - { resource: src/rules/street/laneChange.ts }
  - { resource: src/rules/street/uturn.ts }
  - { resource: src/world/laneChange.ts }
  - { resource: src/world/laneLinks.ts }
  - { resource: src/game/signalOmission.ts }
  - { resource: src/rules/engine.ts }
  - { resource: src/world/roads.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/City.hpp }
  - { resource: native/src/Navigation.cpp }
  - { resource: native/src/StreetChains.cpp }
  - { resource: native/src/SignalLaw.hpp }
  - { resource: native/src/SignalLaw.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/tests/Signals.cpp }
---

# Mac 版の同じ道の上で比べる規則（進路変更禁止・転回禁止）

違反判定の移植の b2。前の判定と今の判定が「同じ道の上」かを比べる 2 つの規則を、Web 版の形と値で Mac 版に揃えた。

## 値の出どころ

閾値は TS の側で名前を付けて export し（値と振る舞いは変えていない）、`native/LawRules.cmake` の `law_number` がビルド時に `law::` へ読む。C++ に値は写していない。

| 規則                          | TS の名前                                                                 | 値                                                        |
| ----------------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------- |
| 進路変更禁止（laneChange.ts） | `LANE_CHANGE_MIN_KMH` / `LANE_CHANGE_ALIGN` / `LANE_CHANGE_COOLDOWN_MS`   | 5 km/h 超、向き 0.8 超、曲がり中でない、冷却 15 s         |
| 転回禁止（uturn.ts）          | `UTURN_ALIGN` / `UTURN_MIN_KMH` / `UTURN_WITHIN_MS` / `UTURN_COOLDOWN_MS` | 向き 0.7 超、4 km/h 超、前の向きから 20 s 以内、冷却 20 s |

禁止区間は `isLaneChangeBanned`（src/world/laneChange.ts）と同じく「黄色の車線境界線（`road.noChange`）かつその向きが 2 車線以上」。

## 列（Web の Segment に当たる単位）

Web の Segment は、道路の線（RoadLine）1 本を、ほかの線と共有する途中の頂点で切った 1 片（src/world/roads.ts `splitAtJunctions`）で、1 片に車線の数（`lanes`）が 1 つある。native の道路網は測量の線を交差点と 20 m 以下で切った短い辺（`Road`）でできていて、Segment より細かい。b2 で `Graph::chainLinks` を足し、`Graph::build` の最後（坂の足の付け替えと `joinUnderpasses` の後）で、出入り 2 本の節点でつながる辺に同じ番号と「列の向きに沿う（+1）か逆か（−1）」を付ける。数え方は歩道・電柱が使う `chains()`（StreetChains.cpp）を、全部の辺・全部つなぐ条件で呼ぶ。`chains()` は 0.5 m 以下の列を落とすので、残った辺にはそれぞれ自分の番号を付ける。

- 番号は測量ごとに付け直すので、列の番号を持つ記憶（下の 2 つ）は `Game::changeCity` で捨てる。置き直し・次の日（`forgetSignals`）、徒歩に降りた時、規則を切った・タクシーの間（`checkRules` の始めで戻る所）も捨てる。
- 列は位相だけで決め、車線の数や幅が変わる所でも切らない。車線を比べる所（進路変更禁止・合図の車線数え）は、前の辺と今の辺の車線の並びが同じ（数・幅・位置の差が 5 cm 未満、b0 の `alike`）ときだけ同じ道とみなし、変わる所では数え直す（Web は線ごとに車線の数を持つので、車線が変わる所は Segment の境になる）。

## 進路変更禁止

前は合図の車線数え（15 km/h 超・向き 0.85 超）が車線の変化を見つけた時に、その辺が黄色なら記録していた。b2 で `SegmentLaw` に専用の記憶（辺と進む向き・数える側・車線）を持たせ、laneChange.ts と同じ順に判定する。

- 禁止区間でない・5 km/h 以下・向き 0.8 以下・曲がり中のどれかなら記憶を捨てる。曲がり中は合図の判定の `isInTurn`（`SignalLaw::turning`、合図の判定の後に読む。main.ts が `turnAt` を更新した後に読むのと同じ）。
- 同じ列を同じ向きに、車線から車線へ（縁の外・中央線の向こうからではなく）変わったら記録する。
- 飛んだ時（`LAW_JUMP_M`）も記憶を捨てる（laneChange.ts の `jump`）。
- 自動運転の線またぎも記録する。6ff3d39d の暫定（数えるだけ）は、b9 で経路が車線を計画するようにして戻した（[車線の計画と通行帯違反](mac-lane-plan.md)）。例外は 1 つ（native だけ、b9 の 6 回目のレビューの後）: 経路の車線が届かない曲がり・継ぎ目に回り道が無く、経路がそのまま線をまたぐ所（`Route::laneBlocked`）では、その曲線の中（曲がった先の step の始まりの前後 `bendTrimM`）の自動運転の線またぎを数えるだけにする（`Game::laneChangesWaived`、ログ `lane_change_waived`）。Web はこの形でも記録する。

## 転回禁止

前は転回禁止の辺の上で舵角 0.36 超の間に回った角度を足し、2.7 rad で記録していた。b2 で uturn.ts の形に替えた。

- 記憶は（列、列に対する向き、時刻）。別の列の道の上に入ったら捨てる（道の外では残す。uturn.ts と同じ順）。
- 向き 0.7 超・4 km/h 超のときだけ読み、同じ列の上で向きが反転し、前の読みから 20 s 以内で、今の辺が転回禁止なら記録する。速さは前向きの速さ（後退は負）なので、切り返しの後退は読まない。
- 向きは**辺そのものの向き**に対して測る（Web の `align` は Segment の向きに対する）。`locate` が返す辺の向き（`m.step.sign`）は両方向の道で車の向きに合う側を選ぶので、それに対して測ると転回しても正のままになる。

> 訂正（2026-12-21、b6）: 転回禁止の道（`road.noUturn`）は、同じ線に別の規制が重なる所で抜けていた。直すと東京駅の周りで 22.4 km から 38.5 km に増えた。理由と数は [Mac 版の放置駐車](mac-parking-law.md) にある。

## 合図の車線数えの「同じ道」

b0 の合図の車線数えは「同じ辺、または次の辺で車線の並びが同じ」を同じ道としていた。b2 で `sameSegment` に替え、「同じ列を同じ向きに、車線の並びが同じ」で比べる。Web と同じ単位にするためで、2 回の判定が隣り合う辺に落ちることを前提にしない。実際の走りでは毎フレーム（5〜14 cm）見て、経路の先読み（`previewSignals`）も辺か車線が変わる所は 5 cm ごとに見直すので、隣り合わない辺に落ちる場面は今の作りでは見つけていない（b0 も「次の辺で車線の並びが同じ」までは同じ道としていた。設計の spec 2 の「辺の境をまたぐ進路変更を数え落とす」は b0 で大半が済んでいた）。

## Web と違う所

- **毎フレーム判定する**。Web は 200 ms ごと。
- **転回禁止の時間帯・曜日**: b6 までは街を読み込んだ時刻で決まっていた。b7 から判定のたびにゲームの時刻で答える（`Road::inForce`、[区間の規制の時刻と側](mac-section-law.md)）。経路探索の転回の除外は City を作った時刻で読む。
- **列は Web の Segment より長いことがある**。Web は道路の線の端どうしがつながる所でも Segment が分かれるが、native の辺は元の線を持たないので、出入り 2 本の節点では線が変わってもつなぐ。車線の比較は車線の並びで切るので進路変更禁止には効きにくいが、転回禁止は「同じ列」を Web より長く見る（線の境をまたいですぐ転回すると、Web は記録せず native は記録する）。
- **自動運転の進路変更禁止は記録しない**（上記、b9 まで）。
- 転回禁止の自動運転の回避は新しく足していない。経路は同じ辺への折り返しと、転回禁止の道での逆向き（向き −0.78 未満）を選ばない（Navigation.cpp `plan`）。

## 確かめたこと

- `native/tests/Signals.cpp` に足した単体テスト: 列（出入り 2 本の節点でつながる辺は同じ番号・同じ向き、三叉路で切れる、全部の辺に番号）、進路変更禁止（黄色の区間を 20 km/h で隣へ 1 件、4 km/h・白の線・縁の外から・曲がりの途中は 0 件、同じ動きを交差点の 40 m 先でしたら 1 件、辺の境をまたいでも 1 件）、転回禁止（禁止の道で向きを変えて 5 km/h で戻ると 1 件、禁止でない道は 0 件、ブロックを回って同じ道を逆向きに戻ると 0 件）、自動運転（黄色の道を走って記録 0・見逃し 0）。
- 変異で落ちることを確かめた: 転回禁止の道の条件を外す → 禁止でない道のテストが落ちる。曲がり中の条件を外す → 曲がりの途中のテストが落ちる。速さの下限を 0 にする → 4 km/h のテストが落ちる。同じ列の比較を外す → 辺の境のテスト（b0 の `checkPieceJoint`）が落ちる。ブロックを回るテストは別の列で読み直すので、記憶を捨てる処理を外しても通る。それを守るために `checkSegmentMemory` で `SegmentLaw::step` を直に 3 回呼ぶ検査（北向き → 別の列の上を 0 km/h → 南向きで記録しない、20 s の窓、飛んだら車線を比べない）を足し、捨てる処理を外す・前の車線の範囲の条件を外す・飛んだ時の処理を外す、の 3 つの変異でそれぞれ落ちることを確かめた。
- `just check-mac-routes .qa/mac/tiles`: 到着 8 件、違反 0 件。
- `just check-mac-trips .qa/mac/tiles`（9 地点 × 40 行程、晴れと雨）: 360 行程・到着 292（晴れ・雨とも）、転回禁止 0・進路変更禁止 0・合図不履行 0・街路の 5 規則 0。自動運転の進路変更禁止の見逃し（`laneChangeWaived`）は晴れ 8・雨 8。残る記録は信号（晴れ 4・雨 5）と一時停止（3・3）で、b1 の晴れの基準（信号 4・一時停止 3）と同じ。見逃しの数の b1 との比較はこの走りでは取っていない（b9 で 0 にする対象）。
- main（千葉駅の出発地を含む）を取り込んだ後: `just check-mac-trips .qa/mac/tiles`（千葉駅を足した 10 地点 × 40 行程。千葉駅の地図は `just record-mac-chiba .qa/mac/tiles` でこのワークツリーの保存に録った）で 400 行程・到着 318（晴れ・雨とも）、転回禁止 0・進路変更禁止 0・合図不履行 0・街路の 5 規則 0、見逃しは晴れ 8・雨 8。残る記録は信号 5・一時停止 4（晴れ）、信号 6・一時停止 4（雨）。前の 9 地点に限ると一時停止が 3 → 4（出発地 1 の銀座四丁目で 1 件増えた）。b2 の 2 規則でない停止線の記録で、取り込んだ main の変更か b2 かは切り分けていない（b4 で扱う停止線の規則）。`just check-mac-departures .qa/mac/tiles` は違反 0 件で通る。
- 上の基準値は街路の切り方で変わる。ランプの足を街路につないだ 07-2b からは行程の抽選が変わり、同じ 400 行程でも到着 316・合図不履行 1（晴れ・雨とも）で、この検査は落ちる。元からある自動運転の合図漏れが表に出たもので、07-2b の前のビルドでも同じ行程で同じ違反が出る（再現する走行は [Mac 版の都市高速](mac-expressway.md) の「残り」）。進路変更禁止・転回禁止・街路の 5 規則は 0 のまま。見逃しも 8・8 のまま（2026-12-21）。
