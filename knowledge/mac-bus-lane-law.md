---
type: Reference
title: Mac 版のバスの通行帯（専用通行帯・優先通行帯）
description: 路線バス等専用通行帯（符号 1112）と優先通行帯（符号 24）の判定を Web の busLane.ts・busPriority.ts の形と閾値で移した記録（b10）。native の自動運転は規制が有効な時間に左端の車線を避けて車線 1 を走る（Web に無い動き）。その区間は通行帯違反の右の車線に数えない（native だけ）。優先通行帯でバスが来てから出る形を採らなかった理由（合図 3 秒と半車線の移動が 5 秒に収まらない）、Web と違う所、確かめた結果。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T16:30:00Z }
verified:
  - { by: "process:test-mac-b10", at: 2026-12-23T15:29:00Z }
  - { by: "process:lint-mac-b10", at: 2026-12-23T15:38:00Z }
  - { by: "process:measure-offline-routes-b10", at: 2026-12-23T15:53:00Z }
  - { by: "process:check-mac-routes-b10", at: 2026-12-23T16:00:00Z }
  - { by: "process:check-mac-trips-b10", at: 2026-12-23T16:13:00Z }
  - { by: "process:check-mac-weather-b10", at: 2026-12-23T16:24:00Z }
sources:
  - { resource: src/rules/street/busLane.ts }
  - { resource: src/rules/street/busPriority.ts }
  - { resource: src/rules/street/laneUse.ts }
  - { resource: src/game/drivePath.ts }
  - { resource: src/game/autoDriver.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/LanePlan.hpp }
  - { resource: native/src/LanePlan.cpp }
  - { resource: native/src/LaneClearance.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/City.hpp }
  - { resource: native/tests/Signals.cpp }
  - { resource: native/tests/city-routes.jsonl }
  - { resource: native/tests/CheckRoute.cmake }
  - { resource: native/tests/CheckWeather.cmake }
---

# Mac 版のバスの通行帯（専用通行帯・優先通行帯）

## 何を移したか

- **判定（Web と同じ形）**: `BusLaneLaw`（native/src/LanePlan.cpp）。
  - 通行帯の中にいるか（busLane.ts `inBusLane`）: 道に沿って（向き 0.8 超）、その向きが 2 車線以上、その向きを覆う符号が今の時刻に有効で、左端の車線（車線 0）にいる。車線の数え方は b0 の `countedLane`、側は b7 の `Road::inForce(符号, 時刻, 向き)`。
  - 左折の準備（`isTurningLeftSoon`）: 先の道の端まで 30 m 未満、または経路の次の曲がりが 50 m 以内で左（斜め左を含む。`/left/i` を cmake が読んで曲がりの分類ごとの真偽にする）。
  - 専用通行帯（`busLane`）: 10 km/h 超で通行帯の中、左折の準備でない状態が 3 秒を超えたら記録、冷却 60 秒。
  - 優先通行帯（`busPriority`）: 5 km/h 超で通行帯の中、左折の準備でなく、同じ向き（内積 0.7 以上）のバスが後ろ 30 m 以内・横 1.5 m 以内にいる状態が 5 秒を超えたら記録、冷却 60 秒。バスは交通の車の `model == "bus"`（Web も交通のバスを全部 路線バス等 とみなす）。
- **閾値**: 名前の無かった数を TS で名前を付けて export した（値と振る舞いは変えていない）。`BUS_LANE_ALIGN`・`BUS_LANE_MIN_KMH`・`BUS_LANE_HELD_MS`・`BUS_LANE_COOLDOWN_MS`・`BUS_PRIORITY_MIN_KMH`・`BUS_PRIORITY_COOLDOWN_MS`・`BUS_SAME_WAY`。前からあった `LEFT_TURN_PREP_M`・`JUNCTION_M`・`BUS_BEHIND_M`・`IN_LINE_M`・`MOVE_OUT_MS` は export を足しただけ。LawRules.cmake が `law::bus…` として読む。記録の文（violationDetail）も ja.ts から読む。

## 自動運転（Web に無い動き）

決め事（law-decisions.md の 1）: native の自動運転は規制が有効な時間に隣の車線を走って避ける。Web の autoDriver・drivePath には避ける処理が無く、既定の車線は左端（drivePath.ts の laneFor）なので、Web の自動運転は記録され得る。Web 側は直さない。

- **車線の計画**: `planLanes` に時刻（`busLanesAt`）を渡すと、その時刻に 1112 か 24 が有効な 2 車線以上の道で車線 1 を取る（`want` を 1 にする）。ただし経路の次の曲がりが 50 m 以内で左なら左端（左折の準備）。直進で交差点を抜ける時は車線 1 のまま。曲がった直後から車線 1 を取る所は、曲線が車線 1 に着く（`Graph::trace` が曲がりの後の計画の車線へ曲線を引く）。直進の継ぎ目から有効な道に入る所は、車線 1 つ分を移る長さ（幅 / LANE_SLOPE）だけ手前から車線 1 を取り、入った時に左端に数えられないようにする。
- **時刻**: `RouteLanes::busLanesAt` は自動運転の計画だけが持つ（`Game::replan` が `guide.rulesAt = ruleClock()` を入れ、`Guidance::planDrive` が各試行に渡す）。手での経路・交通の車・警察の経路は Web と同じく渡さない。native の時計は configure hour などで分が変わる時に街を作り直すので、計画はその時刻の規制で作られる。
- **壁の戻し（`RouteLanes::leftmostTo`）**: 計画の車線が壁に当たる時の左端の経路も、専用通行帯の上だけは車線 1 を取る（右折の前の右端・黄色の線の保持は描かず、左端から出て専用通行帯の所だけ移る）。最初の版は戻しの経路を左端のままにしていて、measure-offline-routes の東京タワー発 2-1・2-3・2-6 が六本木二丁目の専用通行帯を 58 km/h で左端のまま走り、`busLane` が 3 件記録された（13:00、`laneFallback` の経路）。
- **通行帯違反との兼ね合い（native だけ）**: 対面の片側 2 車線の道では車線 1 が右の車線なので、laneUse.ts のままだと 20 秒で通行帯違反になる（専用通行帯なら左端で 3 秒、右で 20 秒、どちらでも記録される）。計画が避けた区間を `Route::busHeld` に持たせ、`LaneUseLaw` はその中の右の車線を数えない。第20条の2 が一般の車を専用通行帯から外すので、そこでの車線 1 は通れる中で左端という読み。手で走る時は Web と同じく数える（`busHeld` は自動運転の計画だけが作る）。b9 の `rightHeld` と別にしたのは、check-mac-trips が `rightHeld` の長さに上限を掛けているため（b9 の 12 回目のレビュー）。
- **優先通行帯でバスが来てから出る形を採らなかった理由**: 第20条の2第2項は「後方から接近してきたら速やかに出る」だが、合図 3 秒（SIGNAL_LEAD）の後に半車線（3.25 m の車線で 1.625 m）を LANE_SLOPE（1 m 進んで 0.1 m 横）で移ると、29 km/h 未満では MOVE_OUT_MS（5 秒）に収まらない（`checkBusPriorityMoveOut`）。赤信号の後ろにバスが付いて発進する場面で記録される。設計（law-design.json の spec 5）の代わりの案どおり、優先通行帯も有効な間は初めから車線 1 を取る。

## Web と違う所

| 所                 | Web                              | native                                                                  | 理由                                                                                 |
| ------------------ | -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 自動運転の車線     | 左端のまま（記録され得る）       | 有効な時間は車線 1（左折の 50 m 手前から左端）                          | 決め事 1。自動運転の走行は違反 0 を保つ                                              |
| 通行帯違反         | 専用通行帯の横の右の車線も数える | 自動運転の計画が避けた区間（`busHeld`）は数えない                       | 上の兼ね合い。手で走る時は Web と同じ                                                |
| 優先通行帯の避け方 | （自動運転は避けない）           | 初めから車線 1                                                          | 5 秒に収まらない                                                                     |
| 先の道の端         | Segment の端まで                 | b2 の列（`Graph::chainOf`）の端まで。列の無い道（作った道）はその道の端 | native は交差点と曲がりで道を数 m の片に切るので、片の端では 30 m がほとんど届かない |

## 残る課題

- 行き先の無い自動運転（`Graph::follow`）は車線を計画しないので、専用通行帯でも左端を走る（Web と同じ動きで、記録され得る）。
- 黄色の線の区間が車線を決める所（`holds`）は、専用通行帯でも左端を取り得る。走行の確認では出ていない。
- 経路を引いた後に時刻で規制が始まる場合（実時刻のモードで 7:00 をまたぐ等）は、次の計画まで前の時刻の車線のまま。
- 直進の継ぎ目で車線が 1 から 2 に増えて、増えた所から専用通行帯が始まる所は、手前で車線 1 を取れない。

## 確かめた結果

- **単体テスト（native/tests/Signals.cpp）**: `drive-tests --check-signals`（足したオプション。Signals.cpp の検査だけを回す）で全部通る。
  - `checkBusLane`: 7:00〜9:30 の区間の左端を 7:46 に 20 km/h で 4 秒で 1 件。2.8 秒、隣の車線、10:00、9.5 km/h、先の道の端まで 30 m 以内、左折まで 50 m 以内の経路、逆向きを覆う片側の行、片側 1 車線の道は 0 件。同じ所で経路が無い・右折の経路は 1 件。
  - `checkBusPriority`: 左端で後ろ 20 m の同じ線にバスが 6 秒で 1 件。4.5 秒、バスなし、バスが隣の車線（3.5 m 横）、35 m 後ろ、自車が隣の車線、トラックは 0 件。
  - `checkBusPriorityMoveOut`: 20 km/h と 6 km/h では合図と半車線の移動が 5 秒を超え、30 km/h では収まる。
  - `checkBusLanePlan`: 時刻を渡した計画は専用通行帯の道を交差点まで車線 1、`busHeld` に 300 m 超の片がある。時刻なし・10:00 は左端。左折の前は 50 m 手前まで車線 1、交差点の 30 m 手前では左端に数えられる。優先通行帯も車線 1。 壁の戻しの経路も専用通行帯の上は車線 1（時刻なしなら左端のまま）。
  - `checkPilotBusLane`: 自動運転で左端から出発して 400 m の専用通行帯を車線 1 で走り（右の車線 30 秒超）記録 0、左端に数えられる前に右の合図が SIGNAL_LEAD 出ている。左折する経路、左折で専用通行帯の道に入る経路（曲線が車線 1 に着く）、優先通行帯でバスを左端の線の 20 m 後ろに付け続けた経路も記録 0 で着く。
- **走行（check-mac-routes）**: 台本の時刻（13:00）の 8 経路は有効な専用通行帯を通らなかった（`route_planned` の `busHeldM` が全部 0）。日本橋浜町の 7:00〜9:30 の区間（regs 14553-6451）を 7:46（月曜）に通る経路を 1 本足し（地図はこのワークツリーの .qa/mac/tiles に `--live` で 60 枚録った）、到着 9・違反 0・接触 0。`CheckRoute.cmake` の `BUS_HELD` で、自動運転の経路のどれかが `busHeldM > 0` であることも確かめる（この走行では 518 m）。
- **最後の木で（1b562cf7 に origin/main を取り込んだ後。測った時刻は UTC）**: build-mac・test-mac（ctest 29 件）・lint-mac（clang-tidy、警告 0）・lint-schema が通る。check-mac-routes は到着 9・違反 0・`busHeldM > 0` の自動運転の経路 2 本。check-mac-route・check-mac-departures・check-mac-expressway も通る。check-mac-weather は小雨・雨の両方で city-routes の到着 9（同じ `BUS_HELD`）。measure-offline-routes は到着 19・違反 0（b9 の記録は 18）。東京タワー発 2-1・2-3・2-6 の壁の戻しの経路は `busHeldM` 444 m・285 m で、六本木二丁目の `busLane` 3 件は消えた。check-mac-trips（1〜80 番、800 行程）は晴れ・雨とも到着 616、街路の記録・合図なし・進路変更禁止・その他の記録が全部 0。
