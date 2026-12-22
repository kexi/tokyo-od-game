---
type: Reference
title: Mac 版の車線の計画と通行帯違反
description: Web の drivePath.ts の車線の計画（右折の前に右端の車線へ移る・進路変更禁止の区間では車線を変えない）と laneUse.ts の通行帯違反を Mac 版に移した記録（b9）。経路に曲がりの列を持たせ、Graph::plan の経路だけ計画した車線の中心を走らせる。閾値は TS から cmake で読む。Web と違う所（レーン案内・高速の分岐・一車線の道の寄せが無い、follow の経路は計画しない、出発の車線の扱い、継ぎ目で狭まる道の車線、継ぎ目のずれの傾き、曲がって直ぐ戻る交差点の合図）と、6ff3d39d（自動運転の進路変更禁止を数えるだけ）を戻したこと、確かめた結果と残る課題。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-22T05:10:00Z }
updated: { by: claude-opus-5-5, at: 2026-12-22T05:10:00Z }
verified:
  - { by: "process:drive-tests-b9", at: 2026-12-22T04:30:00Z }
  - { by: "process:check-mac-pilot-trips-b9", at: 2026-12-22T04:58:00Z }
  - { by: "process:check-mac-route-b9", at: 2026-12-22T04:24:00Z }
  - { by: "process:check-mac-departures-b9", at: 2026-12-22T04:26:00Z }
sources:
  - { resource: src/game/drivePath.ts }
  - { resource: src/rules/street/laneUse.ts }
  - { resource: src/game/navigation.ts }
  - { resource: src/game/autoDriver.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/LanePlan.hpp }
  - { resource: native/src/LanePlan.cpp }
  - { resource: native/src/Navigation.cpp }
  - { resource: native/src/SignalLaw.cpp }
  - { resource: native/src/LaneClearance.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/tests/Signals.cpp }
  - { resource: native/tests/PilotTrips.cpp }
---

# Mac 版の車線の計画と通行帯違反

## 何を移したか

- 経路の曲がりの列: `Route::turns`（`RouteTurn`）。`routeTurns`（SignalLaw.cpp）が、経路の通る交差点（3 本以上の道の節点）ごとに、入ってくる道の向きと、節点から TURN_JUDGED_M（25 m）離れた所の経路の向きを比べて分類する（b0 の合図の先読みと同じ判定。`addJunctions` もこれを使う）。経路が 25 m 先まで届かずに終わる交差点は、節点の前後の道の向きで分類する（`judged` が偽）。`Guidance::install` が最後に入れた経路に付け直す。
- 車線の計画: `LanePlan`（LanePlan.hpp・.cpp）。drivePath.ts の `laneFor` と `planLanes` の形のまま。
  - 既定は左端の車線（第20条第1項）。次の曲がりが右か転回（`isRightward`: right・slightRight・uturn）で LANE_PREPARE（120 m）以内、その向きが 2 車線以上なら右端（第34条第2項）。高速の床版（`Road::deck`）の上と、高速へ出入りする曲がりは計画しない（drivePath.ts の `!next.xw`）。
  - 車線は LANE_SLOPE（10 m で 1 m）でならす。前へ（計画が変わる所から。曲がりの曲線は曲がった先の計画の車線へ入る）、次に後ろへ（曲がりの手前ではその車線に入っている）。
  - 進路変更禁止の区間（`noChange` かつ 2 車線以上）は一つの車線で通す。区間に入る前に移る場合は BAN_LEAD（10 m）手前で終える。区間の後に TURN_ROOM（20 m）を除いて移る余地があれば着いた車線のまま、無ければ区間の前に移る、どちらも無ければ次の曲がりまで着いた車線のまま、という Web の場合分けをそのまま移した。区間の中では塗った線の内側（laneBand の 0.5 m）に収める。
  - `Graph::plan` は、まず左端の車線で経路を描き（今までと同じ）、その曲がりで計画を立て、どこかで左端以外を走るなら計画の車線で描き直す。`Graph::trace` の各道の横の位置は、計画の車線（小数のときは隣の車線との間）の中心になる。車線を移る所は計画の節ごとに経路の点を置く。
- 寄せ（`LaneClearance` の `constrained`）は、左端の車線ではなく経路が今いる車線の中心から測る。
- 合図は b0 の先読みのまま。経路が車線の線をまたぐ所を同じ判定で見つけ、30 m か 3 秒手前から出す。
- 通行帯違反（第20条第1項）: `LaneUseLaw`。laneUse.ts の形のまま。向きが 2 車線以上の対面の道で、10 km/h 超・向き 0.8 超のとき、右端の車線にいて、右折の準備でなく、進路変更禁止の区間でもない状態が 20 秒を超えたら記録、冷却 60 秒。右折の準備は、案内中の経路（`guide.route`、手動の案内でも）の次の曲がり（直進以外）が RIGHT_TURN_PREP_M（150 m）以内で、laneUse.ts の `/right|uturn/i` に当たる分類（right・slightRight・uturn）のとき。経路が無ければ準備とみなさない（Web と同じ）。`Game::checkLaneUse` が追越しの判定の後に呼び、道は `Game::lawRoad`。
- 数値は TS から読む。laneUse.ts の名前の無い 4 つ（10 km/h・0.8・20000・60000）は、値を変えずに `LANE_USE_MIN_KMH`・`LANE_USE_ALIGN`・`LANE_USE_HELD_MS`・`LANE_USE_COOLDOWN_MS` として export した。`RIGHT_TURN_PREP_M`・drivePath.ts の `LANE_PREPARE`・`LANE_SLOPE`・`BAN_LEAD`・`TURN_ROOM` は既にあった名前を読む。`isRightward` と laneUse.ts の正規表現も cmake が読み、分類ごとの真偽にする。

## 6ff3d39d を戻した

- 自動運転の進路変更禁止を数えるだけにしていた暫定（`Game::laneChangesWaived`）を外し、手動と同じく記録する。`check-mac-trips` の出力から `laneChangeWaived` も消えた（記録された件数は `laneChange`）。
- 外す前の同じ 800 行程（`check-mac-trips` の既定、晴れと雨）では 17 件を数えていた。計画を入れた後に残った 6 件は次の 3 つで、それぞれ下の「Web と違う所」の直しで 0 件になった。
  - 一方通行の 5 車線の道（黄色の線）から右折してすぐ行程が終わる所（岩本町）: 経路が交差点から 25 m 先まで届かず、曲がりの列に載らなかった。節点の前後の道の向きで分類するようにした。
  - 黄色の線の 5 車線の道が、中の車線の延長に 1 車線の路地として続く所: 左端の車線のまま継ぎ目で 2 車線分ずれていた。
  - 日比谷の一方通行の左端の車線が、幅 38 m の大通りの左端の車線へ 8.8 m ずれて続く所: 10 m ほどの 45° の切り返しになり、車が大通りに 44° 斜めのまま、隣の通行止めの道（黄色の線）の上を、その道に沿う向きで横切った。

## Web と違う所

- レーン案内（進行方向別通行区分の車線ごとの行き先、`LaneHint`）と、高速の分岐・合流の車線（XW_PREPARE・XW_MERGE_KEEP）は移していない。native にそのデータが無いため。
- 一車線の道の寄せ（30 m 手前から中央線へ CENTRE_HUG まで、一方通行は右端・左端へ寄る `edgeHug`）は移していない。今回の範囲（2 車線以上の右折の準備）の外。
- `Graph::follow` の経路（交通の車、目的地の無い自動運転）は計画しない。曲がる先が無く、準備する曲がりが無いため。
- Web は経路が届かない車線の曲がりを `blocked` として返し、経路を引き直す。native は引き直さない。行き詰まる区間では着いた車線を保つので、線はまたがないが、曲がる向きと違う車線のまま曲がることがある。
- 出発の車線: Web は車のいる車線（整数）から始める。native は車線の中心から幅の 2 割以内ならその車線、それより外れていれば（車線を移る途中で測量が替わった時など）いる所から始める（`laneSettledShare`）。中心のわずかなずれで経路を描き直さないため。
- 継ぎ目で狭まる道（native だけ）: 進路変更禁止の区間の終わりで、着いた車線が次の道の車線の上に続かない（次の道が狭い）ときは、次の道で計画した車線が始まる位置の車線を、区間の終わりに要る車線とする。区間の後で移る余地があっても使わない。
- 継ぎ目のずれ（native だけ）: 直進に近い継ぎ目（22° 未満）で前後の道の車線の位置がずれる所は、平均の傾きが横 0.35（20°）を超えないように曲線を伸ばす（`jogSlope`、最大 16 m）。Web は位置の変化をすべて LANE_SLOPE でならすが、8.8 m なら 88 m になり、前後の交差点の曲がりとぶつかるため、この build の経路の限界として別に置いた。
- 曲がって直ぐ戻る交差点の合図（native だけ）: 節点で 50° 以上曲がるのに、25 m 先の経路の向きでは直進と読める交差点（銀座四丁目: 127° 右折して 23 m 先で 111° 左折）では、節点の側の合図を 30 m 手前から節点まで出す（次の曲がりの合図より先）。前は先読みが直進と読み、車は最初の曲がりの途中で 95.7° 右と判定されて「右折の合図なし」を記録していた。autoDriver.ts の `laneSignal` が各曲がりを節点の分類で 30 m 手前から合図するのに合わせた。
- 車線を移る長さ: 設計の「20 m ほどで車線 2 へ」ではなく LANE_SLOPE のとおり（3.5 m の車線 2 本で 70 m）。単体テストもこの長さで確かめる。
- 曲がりの分類: 車線の計画と通行帯違反の右折の準備は、b0 の判定（25 m 先の向き）を使う。Web の `route.maneuvers` は節点の前後の道の接線で分類する。25 m 先が届かない時だけ節点の分類を使う。

## テスト

`native/tests/Signals.cpp`:

- `checkLanePlan`: 片側 3 車線の道で 300 m 先（中心線で）に右折がある経路は、LANE_PREPARE 手前まで左端、そこから LANE_SLOPE で移り、曲がる前は右端。片側 1 車線では移らない。右折の 80 m 手前から交差点まで黄色の線がある時は、BAN_LEAD 手前までに右端へ移り、区間の中では動かない。
- `checkLaneUse`: 片側 2 車線の対面の道の右端を 15 km/h で 21.5 秒走ると 1 件。左端は 0 件。経路の右折まで 150 m 以内なら 0 件。進路変更禁止の区間は 0 件。
- `checkPilotLanePlan`: 片側 3 車線の道から右折する自動運転（黄色の線あり・なし）が何も記録されず（合図・進路変更禁止・通行帯違反・右側通行）、右の車線へ移る線の 30 m 手前から右の合図が出ている。
- 既存の手動の車線変更のテスト（`laneChangePath`・`checkPieceJoint`）は、右端の車線を 20 秒より短く走るように経路を縮めた（通行帯違反を正しく記録するようになったため）。`checkLaneChangeBan` の自動運転の場合は「数えるだけ」から「記録する」に替えた。

## 確かめた結果（2026-12-22）

- `drive-tests`（ctest の全 17 件）が通る。
- `check-mac-trips`（800 行程、晴れと雨）: 合図不履行・進路変更禁止・その他の記録・街路の規則・接触がどれも 0。到着 615（外す前の同じ行程は 618）。通行帯違反の条件が続いた最長は 8.0 秒（20 秒の 3/4 未満）。
- `check-mac-route`・`check-mac-departures` が通る。
- `pilot-partial`（ctest）の東京駅 → 西新宿（地図なし、交通あり）は、手放すのが 821 秒から 1,558 秒に延びた（計画で右折の車線へ移ると、前に詰まっていた左の車線の列に並ばなくなった）。手放す形（解けない列で止まって手放す）は同じなので、台本の上限を 850 秒待ってから 900 秒に延ばした。

## 残る課題

- `check-mac-routes` の秋葉原 → 東京駅が、交通の行き詰まりで着かない（900 秒で手放す）。計画を外す（左端のまま）と 683 秒で着く。経路は同じで、着く時刻が 2.6 秒ずれただけで次の輪ができる: 一車線の道から右折を待つ自動運転の車が、右折の曲線を待つ位置（節点の 8 m 手前）で後ろ端を手前の交差点に残す → その交差点を横切る車が自動運転の車の後ろ端に止まる → 対向の車がその車の横切りを待ち、自動運転の右折の曲線の上で止まる → 自動運転はその車を待つ。車線の計画の誤りではなく、交差点の中で止まらない判断（第50条）が交通の車にも自動運転にも無いことによる。
