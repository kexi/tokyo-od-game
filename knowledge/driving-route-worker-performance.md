---
type: Reference
title: "自動運転の経路選択を Worker へ移す（性能 PR #14 の作り直し）"
description: "AutoDriver の開始道路の選択（locate と最大 6 候補、aimInReach の 2 段）と経路探索を、車の状態・物理・描画から切り出して Worker で計算する（drivingRoute.ts・drivingRoutePlanner.ts）。巡回・追跡・自車の自動運転（A キー）は planAsync で頼み、返答までブレーキを保つ。main（0ae2f3e9。移植の土台の bfedf8c0 と src/game・src/world/roads.ts は同じ）の上で測り直した。実 Worker の運転計画 352 件を含む 1,120 件で、出力の 2,238,322 値が main の同期版と全部一致した（東京駅・吾妻橋・高架ありの芝公園。高架の上からの 64 件と、届かない 55 件を含む）。運転計画のメイン CPU 最大は東京駅 129.5 → 9.1 ms、吾妻橋 266.3 → 19.0 ms、芝公園 103.2 → 10.0 ms。1 件の中央値は依頼の postMessage（4〜9 ms）のため東京駅・芝公園では同期版と同じか少し大きい。追跡の最後の 15 m は main と同じく毎フレーム同期で選ぶ（Worker を待つと 15 m 手前で止まり続けた）。返答待ちを含む最大は 284〜1,822 ms に増える。ホストの load average は 32〜204 で、どの値もその下の物。10 月の旧 PR #14 の数値は引き継がない。"
tags: [roads, rendering, testing, logging]
status: draft
stale_after: 2027-06-07T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-07T15:00:00Z }
verified:
  - { by: process:headless-chrome-route-worker-parity, at: 2026-12-07T14:40:36Z }
  - { by: process:headless-chrome-night-rain-five-scenes-terminal-logs, at: 2026-12-07T14:51:02Z }
  - { by: process:headless-chrome-patrol-pursuit-autopilot-recenter-warp, at: 2026-12-07T15:11:12Z }
  - { by: process:headless-chrome-close-in-pursuit, at: 2026-12-07T15:36:29Z }
sources:
  - id: code
    resource: ../src/game/drivingRoute.ts, ../src/game/drivingRouteData.ts, ../src/game/drivingRoutePlanner.ts, ../src/game/drivingRoute.worker.ts
    title: 純粋な経路選択（main の bestStart・startTowards・routeFrom を移した物）、全経路の転送、車両ごとの依頼、Worker
    author: claude-opus-5-5
  - id: callers
    resource: ../src/game/autoDriver.ts, ../src/game/policePatrol.ts, ../src/game/robotaxi.ts, ../src/main.ts
    title: planAsync・待機・取消・原点変更・巡回と追跡・自車の自動運転
    author: claude-opus-5-5
  - id: tests
    resource: "tests/drivingRouteData.test.ts（全経路の復元、指定した道路からの開始、閉鎖、範囲外の区間、生成した高架 24 件の復元が同期の選択と同じ＝高架の上の locate・aimInReach・車線の接続、規制の状態）、tests/drivingRouteWorker.test.ts（車両ごとの最新の依頼、失敗 5 種の同期フォールバック、取消と破棄、待機中のブレーキと span の対応、配置・原点変更・同期計画・取消の後の返答を捨てる、道路グラフと規制の変更での再依頼、小数の時刻では捨てない、連続 2 回の原点変更、時間規制の終わり、到達不能、道路から 20 m の開始で再依頼を繰り返さない、道路に乗った後に押し出されたら再依頼、追跡の残り 15 m では Worker を待たずに選んで近づく）"
    title: 転送・状態遷移・失敗・公平性の回帰検査
    author: claude-opus-5-5
  - id: parity
    resource: "scripts/qa/perf-driver-worker.mjs（just measure-driver-worker）を、この作業木（origin/main 0ae2f3e9 の上の未コミットの変更）の開発サーバー（vite 6440、DevTools 6450）で。比較元は 0ae2f3e9 の src/game/autoDriver.ts・navigation.ts を写して同じページに読み込んだ物。Headless Chrome・WebGPU・夜雨・seed 20261006。東京駅→吾妻橋: .qa/perf/2026-12-07T14-33-41-603Z-driver-worker/report.json（load 204 → 190）。芝公園（QA_REGIONS=Shiba QA_PARAMS=expressway=1）: .qa/perf/2026-12-07T14-38-20-092Z-driver-worker/report.json（load 186 → 79）。依頼に道路のセルを入れていた時の走り: 14-22-09-326Z（東京駅・吾妻橋、load 120 → 177）・14-26-28-024Z（芝公園、load 151 → 172）。作業木のローカル、git 管理外"
    title: 実 Worker と同期版の全出力の比較とメイン CPU
    author: claude-opus-5-5
  - id: gameplay
    resource: "scripts/qa/perf-road-streaming.mjs（QA_MODES=baseline,update,recenter,coldWarp,latestWarp、QA_PROFILE なし、traffic=full、DevTools 6451）を、main（0ae2f3e9 を git archive した写しの開発サーバー 6441）とこの作業木（6440）で、main → 移植 → main → 移植 の順に。main: .qa/perf/2026-12-07T14-40-46-693Z-streaming・14-45-55-029Z-streaming、移植: 14-43-13-326Z-streaming・14-48-35-875Z-streaming（どれもこの作業木の .qa/perf）。端末のログは各木の .qa/logs/2026-12-07"
    title: 夜雨の 5 場面（通常・道路更新・原点変更・新地域・連続ワープ）
    author: claude-opus-5-5
  - id: behaviour
    resource: "作業木の外の確認スクリプト（巡回車の出現、先頭の巡回車の join による追跡、自動運転のキー、debug.roads.recenter、吾妻橋へのワープとその後の自動運転）を、同じ 2 つの開発サーバーで移植 → main の順に 3 組（2026-12-07 14:56〜15:11Z、DevTools 6452）。追跡の残り 15 m の修正の後、止まっている自車の 40 m 後ろに巡回車を置いて join させ、0.25 秒ごとに 12 秒見た確認を移植 → main で 1 回ずつ（15:34〜15:36Z、DevTools 6453、load 11〜55）"
    title: 巡回車・追跡・自動運転・原点変更・ワープの挙動
    author: claude-opus-5-5
  - id: signals
    resource: signal-network-performance.md
    title: 信号照合の改善（PR #13 の作り直し。旧スタックでこの PR の前段、main に入っている）
---

# 何を変えたか

巡回車の出現、追跡の再計画、自車の自動運転の開始で、`AutoDriver.plan` は開始道路を選び（`graph.locate`、だめなら 25・60・120 m の候補から最大 6 本）、候補ごとに `planRoute` を回す。main ではこれが目的地の道路へ向けて 1 回、届かなければ `aimInReach` でもう 1 回の 2 段で、届かない目的地ほど重い。全部が描画と同じフレームで走っていた。[^code]

- `drivingRoute.ts`: main の `routeFrom`・`bestStart`・`startTowards`（`locate`・`aimInReach`・`TURN_ROUND_COST`・`isUturnBanned`）を、車の状態を読まない関数として移した。`AutoDriver.plan` と、障害物の前で引き返す道の計算はこれを呼ぶ。中身は main のまま（10 月の PR の写しは `nearest` と 1 段の旧い物で、浜崎橋のような高架の重なりで別の経路になる）。`isUturnBanned` は autoDriver.ts から再 export する。
- `drivingRouteData.ts`・`drivingRoute.worker.ts`: Worker は道路グラフの snapshot（区間・節点・高速の車線の接続 `laneLinks`。32 m のセルは除く）、規制、時計、位置、向き、目的地を受け、経路の全点・累積距離・車線・角・案内・分合流・`route_lane_blocked` の診断を返す。ページは Vector3 と現在の Segment への共有参照を復元する。
- `drivingRoutePlanner.ts`: 計算は 1 件ずつ、待ち行列は車両ごとに最新の依頼だけ。取り消した依頼の返答は適用しない。Worker の起動・送信・実行・decode の失敗と 15 秒の timeout は同期計算へフォールバックし、`route_worker_failed` を warn で残す。[^tests]
- `AutoDriver.planAsync`: 返答まで `update()` はブレーキを保つ。停止・配置・破棄・原点変更・新しい計画で取り消す。原点変更の後は動かした位置から頼み直す。返答までに道路グラフか規制（一方通行・通行止め・車線・進路変更禁止・転回禁止・右左折と車線の規制）が変わったら捨てて頼み直す。小数のゲーム時刻が進むだけでは捨てない。
- 呼び出し側: 巡回と追跡（policePatrol.ts）、新しい道路グラフ・道路から 14 m 外れた時の `update()` の再計画、自車の自動運転の A キーと巡航の次の目的地（main.ts）。到達不能な巡回車は撤去する。タクシーの配車・乗車、`retry()`、障害物の前の引き返しは同期のまま。[^callers]
- ログ: `route_plan_prepared`（backend・計算・準備・送信・復元・待ちの ms）、`route_plan_applied`（メインの ms）、`route_plan_discarded`、`route_worker_failed`。依頼から適用まで 1 つの span で追える。

## 10 月の PR から変えたこと

- 道路から 14 m より外で始まる経路（広場や歩道から 25〜120 m 内の道路を選んだ時）で、`update()` が毎回 Worker へ頼み直し、返答を待つ間ブレーキを保つため、車が永久に動かなかった。同期版はその同じフレームで `offLane` の切り返しへ進む。経路を受け取った後、車が一度 14 m 内に入るまでは頼み直さず `offLane` へ進むようにした（`joining`）。その間は、main の毎フレームの再計画（`plan` が試行回数と引き返しを 0 に戻す）と同じく `attempts`・`rerouted` を戻す。Worker の無い時（`planner` なし）の分岐は main のまま。[^tests]
- 追跡で道路の残りが 15 m を切ったら、その場で同期の `plan()` で選ぶ（main と同じく毎フレーム）。2 秒ごとの再計画と最初の経路は Worker のまま。10 月の PR は残り 15 m でも Worker に頼み、返答のたびに残りが 15 m 未満の新しい経路が来て次のフレームでまた頼むので、巡回車は止まっている自車の 15 m 手前でブレーキを踏み続け、数フレームごとに依頼を送っていた（tests/drivingRouteWorker.test.ts で、直す前は 2 フレーム目に待ち中になって落ちた）。直した後、止まっている自車の 40 m 後ろに置いた巡回車は 12 秒で 9.6 m まで近づいた（main 10.8 m、依頼 5 件、待ち中は最初の 1 回だけ）。[^tests] [^behaviour]
- 2026-12-23 に、残り 15 m での同期の再計画を毎フレームから「目標が前の計画の行き先から 2 m（`CLOSING_MOVED_M`）動いた時」に減らした。銀座の雨の夜の走行で、この再計画がページの時間の 18 % を占めていた（Mac の実機、8 秒の記録 1 本。後で調べ直すと、この 18 % は追跡でなく巡回の分だった。次の項目）。止まった車には同じ答えしか返らず、時速 50 km の車を追う時も毎秒 60 回が 7 回になる。経路が車から 25 m（`CLOSING_SHORT_M`）より手前で終わる時（車が道路の外に立つ）は、2 秒ごとの再計画だけにする。どちらも Mac 版（`Police::chaseGoalStillM`・`chaseShort`）と同じ考えで、値は Web のもの。[^tests]
- 2026-12-24 に、巡回の次の行き先を探す間隔を 2 秒（`CRUISE_RETRY_MS`）空けるようにした。行き先に着いたパトカーは、次の道への経路が見つからないと、返答が来るたびにすぐ別の道を頼んでいた（銀座の雨の夜、Mac の実機、3 分で 919 回頼み 912 回は経路なし、多い時は毎秒 25 回）。計算は Worker でも、依頼のたびに規制の状態と道路網の送り出しがページで掛かる。間隔を空けた後の Mac での値はまだ無い。[^tests]
- 開発用の入口 `debug.expressway.route`・`__game.startAutopilot` は最初の経路を同期で選ぶ（`planNow`）。drive-deck・street-drive・bicycles は「始まった＝経路がある」と読み、始めた直後に経路を写すため。途中の再計画は Worker を通る。A キーは Worker で選ぶ。[^callers]
- 依頼の snapshot から 32 m のセル（`pieces`）を外した。Worker は同じ区間から最初の `nearest` で作り直す。吾妻橋（2,373 区間・2,138 セル）の同じページで 15 回ずつ送った中央値は、セルあり 9.4 ms・なし 5.8 ms（load 193 の 1 回だけの測定）。比較の走りの送信の中央値は、外す前 5.0・10.1・8.0 ms（東京駅・吾妻橋・芝公園、load 120〜177）、外した後 4.2・9.2・5.2 ms（load 186〜204）で、負荷が違うので減り方は言い切れない。道路 Worker はネットワークごとに 1 回送るので、そちらは変えない。外した後も全出力の一致は変わらない。Worker がセルを作り直す時間が返答待ち（ブレーキの時間）をどれだけ延ばすかは測っていない。[^parity]
- 比較のスクリプトは #12 の perf-route-search.mjs の写しではなく、別のファイル（scripts/qa/perf-driver-worker.mjs）にした。#12 は planRoute を merge base と比べ、こちらは Worker を同期版と比べる。2 つの PR は別々に main へ入る。比較元の既定は bfedf8c0（移植の土台の main。測った時の 0ae2f3e9 と src/game は同じ）。`QA_REGIONS`・`QA_PARAMS` で高架ありの芝公園を足し、高架の高さに置いた車（向き 2 通り）と、道路地図の外の目的地（`aimInReach` が効く）を比較に入れた。ページ側の比較用グラフにはゲームの地形（`ground`）を付け、Worker の地形なしのグラフと比べる。開始の 30 秒の後、最初の道路グラフが来るまで最大 180 秒待つ（load 170 で 30 秒では来なかった）。perf-road-streaming.mjs も同じく待つ。

# Worker の地形なしの道路グラフで答えが変わらない理由

snapshot に関数は入らないので、Worker の `RoadGraph.ground` は `() => null` のまま。`locate` は地上でない道路（高架・地下）だけを `nearestOnSurface` に掛け、その高さは区間の `elev` から読む。地上でない `RoadLine` を作るのは expresswayRoads.ts の `lineOf` だけで、必ず `heights` を持つ（接続の線は地上）。だから Worker で地形を読む道は無く、`unknownGroundHits` も数えられない。tests/drivingRouteData.test.ts の生成した高架 24 件と、ブラウザの芝公園 64 件（全部 `locate` が高架を答えた）で確かめた。[^tests] [^parity]

# 実道路と実 Worker の比較（main 0ae2f3e9 の上）

M2 Max・Headless Chrome・WebGPU・1280×800・夜雨・seed 20261006。凍結した道路と規制で、比較元（0ae2f3e9 の同期版 AutoDriver・planRoute）と現行版（Worker）に同じ入力を渡す。車・徒歩・2 方向・2 時刻の直接の経路 256 件と、車線上・逆向き・道路外 20 m の運転計画 96 件（芝公園はさらに高架の上 64 件）。Worker の運転計画を 3 件温め、旧新の順を交互にして、組ごとにフレームを挟む。[^parity]

全経路と運転状態の出力が一致した。Object.is で比べた値は東京駅 895,040・吾妻橋 342,789・芝公園 1,000,493（計 2,238,322）。未到達・計画失敗（吾妻橋 51 件、芝公園 4 件）も含める。Worker の 352 件は backend が worker で、Planner の owner と span で対応付けた prepared / applied が 1 組ずつある（無ければ測定が止まる）。比較中の `route_worker_failed`・`uncaught_error`・`log_schema_invalid` は 0。芝公園の高架の上 64 件は全部 `locate` が高架を答え、60 件に経路、29 件に分合流（`links`）がある。[^parity]

ホストは他の QA の走りで load average 186〜204（走りの始め）。同期版の値は 10 月の PR の値の 1.5〜5 倍で、負荷の下の物として読む。

| 地域・運転計画     | 同期版メイン CPU 合計 | Worker 版メイン CPU 合計 | 中央値 同期→Worker | p95 同期→Worker | 最大 同期→Worker |
| ------------------ | --------------------: | -----------------------: | -----------------: | --------------: | ---------------: |
| 東京駅 96 件       |             1039.5 ms |                 549.3 ms |         5.1→5.3 ms |     40.5→8.6 ms |     129.5→9.1 ms |
| 吾妻橋 96 件       |             6755.0 ms |                1125.8 ms |       42.1→11.4 ms |   237.6→16.4 ms |    266.3→19.0 ms |
| 芝公園 160 件      |             1618.1 ms |                1043.9 ms |         5.0→6.3 ms |     24.7→8.5 ms |    103.2→10.0 ms |
| うち高架の上 64 件 |              864.7 ms |                 415.3 ms |         5.8→6.3 ms |    100.0→8.2 ms |     103.2→9.5 ms |

同期版は `plan` の呼び出しを囲む。Worker 版は `planAsync` の await の前後のメインの処理（snapshot・postMessage・規制の状態の比較 2 回・経路の受け取り）と復元を足す。Worker での計算・待ちは入れない。経路選択のメイン CPU であり、ゲーム全体の FPS ではない。比較用の Planner は 1 台ずつ頼むので、snapshot と postMessage が必ず planAsync の中に入る。[^parity]

- Worker 版のメイン CPU の大半は依頼の postMessage（道路 snapshot の構造化複製）で、中央値は東京駅 4.2・芝公園 5.2・吾妻橋 9.2 ms。だから軽い計画（東京駅・芝公園の中央値）は同期版と同じか少し重く、重い計画（届かない目的地の 2 段の探索、吾妻橋）の最大が消える。セルを入れていた前の走り（load 120〜177）では送信の中央値が 5.0・8.0・10.1 ms だった。
- 返答待ちを含む 1 件の時間は、最大が東京駅 129.5 → 726.2 ms、吾妻橋 266.3 → 1,821.8 ms、芝公園 103.2 → 284.3 ms、中央値は 90.2・209.4・42.9 ms。Worker での計算の合計（東京駅 7,382・吾妻橋 26,267 ms）は同期版の合計の 4〜7 倍で、ページのメインスレッドより Worker の方が負荷の影響を強く受けている。画面を止める 1 回を小さくする代わりに、計画が届くまでの待ちは長い。負荷の無い端末では待ちは短いはずだが、この測定では確かめていない。
- 10 月の PR の値（東京駅 418.9 → 368.8 ms、最大 35.1 → 4.6 ms、吾妻橋 1,136.9 → 554.5 ms、最大 39.5 → 7.1 ms、返答待ちを含む最大 49.6・78.7 ms）とは、コード（main の 2 段の開始道路・`locate`・セル付きの snapshot）もホストの負荷も違うので比べない。

# 夜雨の実プレイ

Profiler なし。場面ごとの最長 rAF 間隔 / 50 ms 超の回数（ms / 回）。ホストの load average（1 分）は走りの始め → 終わり。main は 0ae2f3e9 を git archive した写しの開発サーバー（6441）、移植はこの作業木（6440）。どちらもこの作業木の perf-road-streaming.mjs で、main → 移植 → main → 移植 の順に 1 つずつ走らせた（report の commit・currentSources はこの作業木の物で、配った木は URL のポートで分かる）。[^gameplay]

| 場面                     | main 1（70→34） | 移植 1（33→61） | main 2（58→47） | 移植 2（48→80） |
| ------------------------ | --------------: | --------------: | --------------: | --------------: |
| 通常プレイ               |      133.3 / 30 |       83.4 / 14 |      200.1 / 16 |        66.7 / 1 |
| 同じ道路の更新           |       83.4 / 21 |       66.7 / 13 |       66.7 / 12 |        50.1 / 9 |
| 原点変更                 |        83.3 / 9 |      150.0 / 22 |      116.7 / 19 |       66.7 / 23 |
| 新地域（吾妻橋）         |      700.0 / 76 |    1633.3 / 146 |     199.9 / 162 |     316.7 / 126 |
| 古い依頼を挟む連続ワープ |      150.0 / 28 |      150.0 / 25 |      133.4 / 34 |      200.0 / 50 |

- 移植の場面ごとの運転計画は 1 組目 0・3・4・2・2 件、2 組目 1・3・4・2・2 件で、全部 backend が worker。1 件のメインの時間（`route_plan_applied.mainMs`）は最大 10.6 ms、返答待ちの最大は 1 組目 28〜439 ms、2 組目 31〜144 ms。`route_worker_failed`・`uncaught_error` は 0。道路と駐車車両の資源の再利用、原点変更中の地理位置（車の緯度経度は動かない）、連続ワープの最後の目的地、DEM の Worker の一致、セッションの検査は 4 本とも通った。
- 1 組目の新地域では、出たばかりの巡回車 2 台の計画が 2 件とも経路なし（吾妻橋の比較でも 96 件中 51 件が経路なし）で、その 2 台は撤去された。2 組目は 2 件とも経路あり。
- 新地域の 200〜1,633 ms の停止は main にもあり、運転計画（メインで最大 10.6 ms）はどの場面でも最大を決めていない。load が 33〜80 で走りごとに揺れ、同じ木の 2 本の間でも最大が 2〜8 倍違う。ゲーム全体のフレームが良くなったとも悪くなったとも言えない。10 月の PR の夜雨の値（33.4 / 50.1 / 49.9 / 66.7 / 66.7 ms）とも比べない。
- 端末のログ（.qa/logs）の warn / error は、移植で guide_board_invalid（main の写しのログにも 2 件ずつ）、芝公園の高架ありの比較で entrance_board_unplaced 2・sign_faces_unmounted 1、気象の取得失敗 amedas_fetch_failed 1。経路の Worker のものは無い。

# 挙動

作業木の外の確認スクリプトで、巡回車の出現、先頭の巡回車を自車へ join させた追跡（0.5 秒ごとに 30 回）、自動運転のキー（WASD 配置の J、A キーと同じ `startAutopilot()`）、`debug.roads.recenter`、吾妻橋へのワープとその後の自動運転を見た。移植 → main を 3 組、1 つずつ（load 32〜142）。巡回車は乱数で出るので、台数と種類は起動ごとに違う。[^behaviour]

- 巡回車: 移植の 6 台は全部 Worker の経路を持って巡回していた（待ち中ではない）。
- 追跡: 3 組とも移植・main の両方で `gaveUp` は 30 回とも null（stuck 0）。移植の依頼は 9・12・10 件で全部経路あり、返答待ちの中央値 41〜100 ms・最大 46〜205 ms、メインの時間の最大 6.6〜7.9 ms。巡回車は自車から 347〜471 m（main 357〜391 m）で、残り 15 m には入っていない。その場合は別に、自車の 40 m 後ろに置いて確かめた（上の「10 月の PR から変えたこと」）。
- 自動運転のキー: 移植は経路まで 50 ms 未満・483 ms・1,027 ms（3 本目は load 138 で、DevTools の 1 回の往復に 1 秒かかった）、main は 90〜191 ms（同期。往復の時間）。8 秒後の速さは移植 6・19・29 km/h、main 20・7・40 km/h で、交差点や信号での減速と区別していない。
- 原点変更: 3 組とも frame_recentered 1 回。移植の依頼は 5・5・8 件で全部経路あり、返答待ちの最大 242〜775 ms。0.5 秒ごとに見て、待ち中（ブレーキ）の姿は 1 回も無かった。8 秒後の速さは移植 19・27・13 km/h、main 23・17・35 km/h。前回の作業で 1 回だけ見えた「原点変更の 8 秒後に 6 km/h」は、この 6 本では出なかった。
- ワープ: 自動運転はワープで解除された（main も同じ）。その後のキーで、移植は 152〜767 ms 後に経路、6 秒後 22〜26 km/h。main は 1 本目で経路なし（noRoute の通知で止まった）、2・3 本目は経路あり 17・22 km/h。
- 確認中の `uncaught_error`・`route_worker_failed`・`log_schema_invalid` は 0、コンソールのエラーも 0。warn は guide_board_invalid（両方）と、main の 1 本の autopilot_lost_lane だけ。

# 残ること

- 返答を待つ間はブレーキを保つので、原点変更・道路網の入れ替え・自動運転の開始のたびに、自動運転・巡回車・タクシーは返答待ち（この負荷で数十〜数百 ms）だけ止まる。
- 一方通行などで経路の無い巡回車は、main では出す時に 4 か所まで試して出さないが、移植では一度出てから返答を待って撤去し、次は 12 秒後に出る。経路の無い所の多い地域（吾妻橋）では巡回車が main より少なくなりうる。
- update() の再計画（新しい道路網・14 m の逸脱・原点変更の後）で経路が無いと、main は前の経路のまま走るが、移植は `gaveUp: "blocked"` で手放す（10 月の PR のまま）。
- A キーを押してから返答までに原点変更が入ると、経路は頼み直して走り出すが、開始の通知と `autopilot_on` は出ない。

[^code]: 経路選択の切り出しと Worker・転送・待ち行列。

[^callers]: 実ゲームに繋いだ入口と同期のまま残した入口。

[^tests]: 転送・状態遷移・失敗・公平性・高架の回帰検査。

[^parity]: 実 Worker と比較元の全出力の一致とメイン CPU。

[^gameplay]: 夜雨の 5 場面の rAF 間隔と端末のログ。

[^behaviour]: 巡回・追跡・自動運転・原点変更・ワープを実際に動かした結果。
