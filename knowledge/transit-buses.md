---
type: Reference
title: 都営バスを時刻表とリアルタイムで走らせる（バス時計・台帳・リアルタイムの結合）
description: 都営バスの PR B〜G をまとめる文書（A〜G の最終状態は末尾の節）。PR G（chore/transit-cleanup）は後片付け：都営の系統が載る街路に汎用の bus を湧かせない配線（src/transit/routeCover.ts、shape の辺を 50 m 格子に入れ街路の 1/4・1/2・3/4 点が 12 m 以内、Transit.carriesRoute を main.ts で TrafficAI.noGenericBus に、乱数の列は不変、銀座四丁目で街路 2,008 本中 322 本）、busstops.json と読み込みと出典の行（バス停情報）の削除、交通の車の方向指示器の発光を 0 に、左折の先 6〜20 m の標柱は試した直しで曲がった先の振れの中に止まったので戻して記録、始発の列と 90 s の見切りは直さない理由。PR B〜F は B（feat/transit-schedule）・E（feat/transit-buses）・F（feat/transit-bus-stops）の分。PR F は停留所での停車：左への寄せ（車道端から 0.35 m、0〜3 m、35〜12 m 手前で寄せ発進後 25 m で戻す、shiftAt）、寄せたバスを後続車が同じ線で待つ look() の直し（traffic-ai.ts laneSpot、寄せの大きさで分けない）、扉（停車 0.5 s 後から 1.5 s で開く）と合図（左は寄せる 3 s 前から・右は発進の 3 s 前から 1.5 Hz、第53条第1項・施行令第21条）、早いときの時間調整（最大 60 s）、始発で扉を開けて待つ・終点で 20 s 停車・終点の列（前のバスの後ろで止まったら 10 s でその場で停車）、第31条の2 の発進の保護（右後方 30 m・3 s 以内の自車を待つ）、transit_bus_stop を発車時に出し欄を足したこと、条文と e-Gov の取得日。PR B は src/transit/ の純関数として、暦（calendar.ts）、時刻表から決まる位置（schedule.ts）、バス時計（busClock.ts）、ODPT リアルタイムの結合（live.ts）、台帳（ledger.ts、tripIndex.ts）。実時刻では恒等で 60 倍では 1 倍で進み時の切り替わりで跳ぶバス時計、跳びの見つけ方、1 対 1 の付け替えと 300 m の出現抑止、分が変わる停留所を節にする補間、速すぎる 2 区間では基準位置を出さないこと、結合の 3 段と標柱の対、実データ 2 回での結合率（98.3 %・97.4 %）、出所の切り替えと 4 つのログ。PR E は近くの便を TrafficAI の車（bus.glb）として道路で走らせる配線。transit.ts の書き直し、操縦役 BusPilot（照合器で道を選ぶ鎖、同じ鍵への再訪を見失いとする、グラフの差し替えで trackM から付け直す、ゴムひも、前扉を標柱に合わせる haltAhead の式）、出現と退場（外れたバスも数える上限、300 m の先読み、置き直し、レビューで直した同じ便の出し入れの直し。外れた便を 60 s 出さない・出す半径 450 m と見えないバスの退場 500 m（一度 350 m にして正面から来るバスが見えなくなった誤りの訂正つき）・道が終わったバスは止まってから外す）、速すぎる区間では基準なしで走ること、出所の切り替えでの付け替え、traffic=full でも出すこと、8 つのログ、テスト、ヘッドレスの検査（just check-transit-buses）と銀座四丁目の負荷。照合器そのものは transit-route-match.md。2026-12-05 訂正、左折の後の振れ（pre_existing）は fix/traffic-turn-arcs で直した（曲がる弧、src/world/trafficTurn.ts、作り物の 14 m の角でバス 3.69 → 0 m、詳しくは turn-paths.md「交通の車（TrafficAI）の曲がり方」）。2026-12-05 追記（feat/traffic-heavy-routes）、狭い道の左折に残る悪化の根（汎用のバス・トラックが幅員 2.5・4.3 m の道を選べたこと）を直した。汎用の大型車は街路では幅員 9 m 以上の出口から選び（先の道が無い切れ端は除いてから）、悪化 23 件のうち 22 件は汎用交通からは届かない（到達の探索で確かめた）。残るのは BusPilot の実の路線・先へ続く 9 m 以上の出口が無い所・10t の車道 7.5 m どうし 1 件（詳しくは turn-paths.md「大型車の道の選び方」）。
tags: [roads, opendata, testing, logging, traffic-law]
status: draft
stale_after: 2027-02-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-04T20:50:00Z }
verified:
  - { by: process:check-transit-buses, at: 2026-12-05T09:04:00Z }
  - { by: process:check-transit-buses, at: 2026-12-05T06:01:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T23:07:00Z }
  - { by: process:vitest, at: 2026-12-04T23:20:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T20:53:00Z }
  - { by: claude-fable/review-transit-cleanup, at: 2026-12-04T20:40:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T20:15:00Z }
  - { by: process:vitest, at: 2026-12-04T20:10:00Z }
  - { by: process:tsc, at: 2026-12-04T20:10:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T19:20:00Z }
  - { by: claude-fable/review-transit-bus-stops, at: 2026-12-04T19:00:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:41:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:30:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:21:00Z }
  - { by: process:vitest, at: 2026-12-04T18:15:00Z }
  - { by: process:tsc, at: 2026-12-04T18:15:00Z }
  - { by: process:curl, at: 2026-12-04T17:50:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T17:35:00Z }
  - { by: claude-fable/review-transit-buses, at: 2026-12-04T17:00:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T16:10:00Z }
  - { by: process:measure-perf, at: 2026-12-04T15:58:00Z }
  - { by: process:vitest, at: 2026-12-04T16:30:00Z }
  - { by: process:tsc, at: 2026-12-04T16:30:00Z }
  - { by: process:vitest, at: 2026-12-04T01:35:00Z }
  - { by: claude-fable, at: 2026-12-04T01:20:00Z }
  - { by: process:vitest, at: 2026-12-04T00:50:00Z }
  - { by: process:tsc, at: 2026-12-04T00:45:00Z }
  - { by: process:curl, at: 2026-12-04T00:49:00Z }
sources:
  - id: turn-arcs
    resource: fix/traffic-turn-arcs の src/world/trafficTurn.ts・src/world/traffic-ai.ts（planTurn・turnFrame・ahead・pose・cornerSpeed）・tests/trafficTurnArc.test.ts（19 件。直す前の traffic-ai.ts で 13 件が落ちる）と、銀座四丁目の周り 3×3 z16 タイルの実のグラフで両方向通行どうしの 75〜135° の左折 52 か所を直す前後で走らせた使い捨てのテスト（2026-12-05、リポジトリに残していない）
    title: 曲がる弧の直し（turn-paths.md「交通の車（TrafficAI）の曲がり方」）
    author: claude-opus-5-5
  - id: heavy-routes
    resource: feat/traffic-heavy-routes の src/world/traffic-ai.ts（upcoming）・src/world/trafficVolume.ts（isHeavyKind）・tests/trafficRoute.test.ts と、銀座四丁目の実のグラフでの道選びの歩き（turn-paths.md「大型車の道の選び方」の計測）
    title: 大型車の道の選び方（turn-paths.md「大型車の道の選び方（根の直し）」）
    author: claude-opus-5-5
  - id: design-g
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.3（汎用 bus の区間除外）・§3.7・§5 と、末尾の「PR F のレビューからの申し送り」（再レビューの左折の先の標柱・90 s の見切り）
    title: 設計書（PR G）
    author: claude-fable
  - id: code-g
    resource: src/transit/routeCover.ts（新）、src/world/transit.ts（carriesRoute・coverFor・rebuildCover、コンストラクタ）、src/main.ts（noGenericBus の 1 行と busstops.json の読み込みの削除）、src/game/vehicleModels.ts（方向指示器）、src/logEvents.ts の transit_route_cover、scripts/fetch-data.ts・src/data/schema.ts・src/game/credits.ts・src/i18n・README の削除、scripts/qa/transit-buses.ts
    title: PR G のコード
    author: claude-opus-5-5
  - id: tests-g
    resource: tests/transitRouteCover.test.ts（7 件）、tests/transitBusStops.test.ts の「a stop just before a left turn」（2 件）、tests/log.test.ts の見本。左折の先の標柱の直しは同じ作り物の角で試し、直しとそのテストは戻した（結果は本文）
    title: PR G のテスト
    author: claude-opus-5-5
  - id: perf-g
    resource: 使い捨てのスクリプト（scratchpad、リポジトリに残していない）で routeCover を同梱の 686 shape と銀座四丁目を中心にした 1.5 km 四方の碁盤の街路に 30 回・200 回掛けた計時（Node 24、M2 Max、ロードアベレージ 3 前後）
    title: 覆いの計時（Node）
    author: claude-opus-5-5
  - id: review-g
    resource: Fable の PR G のレビュー（2026-12-05、調整役経由）。作り物の 90° の角（車道 7.5・14・20.5 m、1 台ずつ）と銀座の実のグラフで左折の後の振れを測った結果、原因の読み（traffic-ai.ts drive の目標点、5b4b75e）、頻度の見積もり、73507-1 の輪
    title: PR G のレビュー
    author: claude-fable
  - id: qa-g
    resource: scripts/qa/transit-buses.ts を 2026-12-05 05:10〜JST にこの作業木の開発サーバー（vite、port 5291）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR G のヘッドレス
    author: claude-opus-5-5
  - id: design-f
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.5 停留所での停車・§3.6・§4、末尾の「PR D のレビューからの申し送り」「PR E のレビューからの申し送り」と、自転車の設計書（.qa/realism-design/bicycles-strollers.md）の §3.3 PR T1
    title: 設計書（PR F）
    author: claude-fable
  - id: code-f
    resource: src/transit/busStop.ts・busBody.ts（新）、src/transit/pilot.ts（停留所の段）、src/world/traffic-ai.ts の look() と laneSpot、src/world/transit.ts（扉と合図・自車・busAhead）、src/main.ts の transit.update の 1 行、src/logEvents.ts の transit_bus_stop、scripts/qa/transit-buses.ts
    title: PR F のコード
    author: claude-opus-5-5
  - id: tests-f
    resource: tests/transitBusStops.test.ts（23 件）、tests/trafficRearGap.test.ts（寄せ 2.1・2.3・3 m の 3 件）、tests/gameClock.test.ts の WORLD_FILES、tests/log.test.ts の見本
    title: PR F のテスト
    author: claude-opus-5-5
  - id: qa-f
    resource: scripts/qa/transit-buses.ts を 2026-12-05 JST に開発サーバー（vite、この作業木）とヘッドレス Chrome（M2 Max、ほかの担当の計測と同じ機械）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR F のヘッドレス
    author: claude-opus-5-5
  - id: egov
    resource: e-Gov 法令 API（https://laws.e-gov.go.jp/api/1/articles;lawNum=昭和三十五年法律第百五号;article=…）で 2026-12-05 に第31条の2・第53条を読んだ。第44条・第47条・施行令第21条は設計書の引用（e-Gov、2026-12-03）
    title: 道路交通法の条文
    author: e-Gov 法令検索（デジタル庁）
  - id: design-e
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.2 近くのバスの動かし方・§3.4 描画と負荷・§3.5 停留所での停車・§3.6、末尾の「利用者の決定」「PR A で分かった設計との差」「PR D のレビューからの申し送り」「PR B のレビューからの申し送り」「PR C のレビューを受けた決定」「PR C の再レビューからの申し送り」
    title: 設計書（PR E）
    author: claude-fable
  - id: code-e
    resource: src/world/transit.ts（書き直し）、src/transit/pilot.ts・fleet.ts（新）、src/main.ts の 4 か所、src/logEvents.ts の transit_* 8 件、scripts/qa/perf.mjs の --start と transitShown
    title: PR E のコード
    author: claude-opus-5-5
  - id: tests-e
    resource: tests/transitPilot.test.ts（23 件）・transitChurn.test.ts（2 件）・transitAhead.test.ts（2 件）、tests/gameClock.test.ts（WALL_READS から transit.ts を外し、pilot.ts・fleet.ts を WORLD_FILES に）、tests/log.test.ts の 8 件の見本
    title: PR E のテスト
    author: claude-opus-5-5
  - id: qa-e
    resource: scripts/qa/transit-buses.ts を 2026-12-05 00:40〜JST に開発サーバー（vite、この作業木）とヘッドレス Chrome（M2 Max、ほかの担当の計測と同じ機械）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR E のヘッドレス
    author: claude-opus-5-5
  - id: perf-e
    resource: just measure-perf を銀座四丁目（--start 35.6717,139.7650、?traffic=full、昼晴れ・夜雨 各 20 s × 3 回、暖機 30 s）で、origin/main d880257 の src と PR E の src それぞれに走らせた .qa/perf/*-ginza-*/report.json（リポジトリの外）
    title: 銀座四丁目の負荷
    author: claude-opus-5-5
  - id: design
    resource: 設計書「都営バスを実物に近づける（GTFS + ODPT リアルタイム）」（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外、2026-12-03、設計担当 Fable）の §3.2 位置の決め方・§3.6 ログとテスト・§4 定数と、末尾の「利用者の決定」「PR A で分かった設計との差」「PR D のレビューからの申し送り」
    title: 設計書
    author: claude-fable
  - id: code
    resource: src/transit/calendar.ts・schedule.ts・busClock.ts・live.ts・ledger.ts・tripIndex.ts、src/transit/data.ts（TOO_FAST_KMH・isTooFast・SCHEDULED_MPS・haversineM・cumulativeM・tripId を scripts/toei-bus.ts から移した）、src/logEvents.ts の transit_* 4 件
    title: PR B のコード
    author: claude-opus-5-5
  - id: feed
    resource: https://api-public.odpt.org/api/v4/odpt:Bus?odpt:operator=odpt.Operator:Toei を 2026-12-04 09:29 JST（686 件、dc:date 09:28:31〜37）と 09:49 JST（652 件）に curl で取得し、使い捨てのスクリプト（scratchpad、リポジトリに残していない）で同梱の public/data/toei-bus（feed 20261204_030818）と joinLive で結合した
    title: ODPT リアルタイムの実データ 2 回
    author: 東京都交通局・公共交通オープンデータ協議会
  - id: bundled
    resource: 同梱の public/data/toei-bus（feed 20261204_030818、プロファイル 8,367・停留所間の区間 188,816）を buildTripIndex に通した集計（使い捨てのスクリプト）と tests/transitTimetable.test.ts の同梱データの 4 件
    title: 同梱データの集計
    author: claude-opus-5-5
  - id: tests
    resource: tests/transitTimetable.test.ts（23 件：暦 7、時刻表の位置 7、台帳の時刻表 5、同梱データ 4）、tests/transitClock.test.ts（14 件：バス時計 6（跳びの種類を含む）、付け替え 5（追っている便を出さないことを含む）、60 倍で 5 回の時の切り替わり 2、源の検査 1）、tests/transitLive.test.ts（16 件：ID 4、結合 8、出所 4）、tests/gameClock.test.ts の WORLD_FILES、tests/log.test.ts の 4 イベントの見本。TZ=UTC と TZ=America/Los_Angeles でも通した。同梱データの 4 件は作り直しで数が動くので、数ではなく形（ビルドと同じ区間に印が付く、長さのある区間は時間を取る、印の区間で基準位置が null、線の長さ）を見る
    title: テスト
    author: claude-opus-5-5
  - id: review
    resource: Fable のレビュー（2026-12-04、調整役経由）。マージ可・重要な指摘なしとしたうえでの修正依頼 7 件（isSpawnable が id を見ていない、付け替えの実測を書く、分秒の一周の跳びがログで区別できない、reason を enum に、haversine の重複、状態を持つ台帳の Why not、PR E への申し送り）と、同梱データの 60 倍での付け替えの実測（8 時 → 9 時に 818 台のうち保持 432・外れ 386・出現可 358、保持の誤差の中央 200〜280 m）
    title: レビュー
    author: claude-fable
  - id: hourturn
    resource: 同梱データ（feed 20261204_030818）で、2026-12-07（月）06〜21 時の各時の 10・30・50 分に基準位置のある便を全部出しているとし、1 時間 1 秒後の便へ reassign した結果（isSpawnable の id の直しの後、使い捨てのスクリプト）。バスの位置はその時刻の基準位置（追従は完全とした）
    title: 時の切り替わりでの付け替えの再現
    author: claude-opus-5-5
---

# 何をしたか

都営バスを GTFS の時刻表と ODPT のリアルタイムで走らせる一連の PR（設計書の B〜F）のうち、**PR B: 時刻と出所から「いま走っている便」と「各便の基準位置」を出す純関数**。[^design]

- 置き場所は `src/transit/`。どれも時計を読まない（`Date.now()`・`performance.now()`・引数なしの `new Date()` を使わない。時刻は引数で受け取る）。[^code]
- **配線はしていない。** main.ts・`src/world/transit.ts`・traffic-ai.ts は触っておらず、ゲームの動作は変わらない。読み込み・30 秒ごとの取得・近くのバスの操縦（`pilot.ts`）は PR E。
- この文書は PR B〜G をまとめる。経路の照合（PR C）は transit-route-match.md、TrafficAI での走らせ方は下の「PR E」、停留所での停車は「PR F」、後片付けは「PR G」の節。A〜G の最終状態は末尾の「都営バスの作業（PR A〜G）の最終状態」。

| ファイル            | 役目                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `calendar.ts`       | 運行日のサービス（calendar.txt + calendar_dates + 祝日 + 期限切れ）                                                                                                                                                                                                                                                                           |
| `schedule.ts`       | 便の各停留所の時刻と、時刻から決まる線上の位置。速すぎる区間の印                                                                                                                                                                                                                                                                              |
| `busClock.ts`       | バス時計（実時刻 / 60 倍）、日本時間の日付と時刻、跳びの判定                                                                                                                                                                                                                                                                                  |
| `live.ts`           | ODPT `odpt:Bus` の検査、ID の変換、3 段の結合、標柱の対、基準位置                                                                                                                                                                                                                                                                             |
| `tripIndex.ts`      | 同梱データを台帳向けに並べ直したもの（線の復号と距離、プロファイルの時刻、trip_id → 便、shape → パターン）                                                                                                                                                                                                                                    |
| `ledger.ts`         | 時刻表の便の一覧、出所の選択、付け替え、出現の可否、ログを書く `TransitLedger`                                                                                                                                                                                                                                                                |
| `data.ts`（移した） | `TOO_FAST_KMH`・`isTooFast`・`stretchKmh`・`SCHEDULED_MPS`・`cumulativeM`・`tripId`。ビルド（scripts/toei-bus.ts）と実行時で同じ定義を使う。`haversineM`・`EARTH_M` は `src/geo/ellipsoid.ts` の `haversineMeters`・`MEAN_EARTH_M`（同じ式・同じ半径 6,371,008.8 m）を名前を変えて出すだけにした（ゲームの他の距離・PR C の照合と同じ物差し） |

# 時計

設計書 §3.2 のとおり、時計は 3 つある。[^design]

| 時計             | 使う所                                         | 中身                                                                  |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| バス時計         | 便の位置（台帳）                               | 下の表                                                                |
| 世界の時計 `now` | 動きの積分（PR E の操縦は TrafficAI の `dt`）  | main.ts の `now`（フレームの dt の和、[ゲームの時計](game-clock.md)） |
| 壁時計 `wall`    | 通信の間引き（30 s のポーリング、台帳の 1 Hz） | main.ts の `wall`（PR E）                                             |

バス時計（`busClockMs`）:

| モード                    | バス時計                                                                     |
| ------------------------- | ---------------------------------------------------------------------------- |
| リアル時刻                | `env.nowMs()` そのもの（このモードでは壁時計）                               |
| 朝・昼・夕方・夜（60 倍） | 「時」は `env.nowMs()` の日本時間の時、「分秒」は世界の時計の 3,600 s の剰余 |

- 60 倍で時刻表を追うと 740 km/h になる。30 分ごとに取り直すと台数が増える。間隔だけの乱数湧きは別の置き方が要る。だから 60 倍では分秒を 1 倍で進める。[^design]
- 結果として 60 倍のバス時計は 2 通りに跳ぶ: **ゲームの時が変わるたび（実時間 1 分ごと）に +1 時間**、**世界の時計の分秒が一周するたび（実時間 1 時間ごと）に −1 時間**。後者は設計書に書かれていなかったが、剰余の定義から必ず起きる。
- 日本時間は UTC+9 固定（夏時間なし）なので、日付と時刻は UTC の計算だけで出す（`jstOf`）。端末のタイムゾーンに依らない（テストを TZ=UTC と America/Los_Angeles でも通した）。[^tests]

跳びの判定（`isClockJump`）:

- モードが変わった、または「バス時計の進み − 世界の時計の進み」の絶対値が `CLOCK_JUMP_MS`（30 s）を超えたら跳び。
- これで時の切り替わり・分秒の一周・時刻プリセットの変更・翌朝（`startNextDay`）・バックグラウンドに長く置いたタブを同じ規則で拾う。
- 重いページ（1 フレーム 300 ms）では、リアル時刻のバス時計（壁時計）が 1 s 進む間に世界は 0.17 s しか進まない。1 Hz の台帳では差が 1 s 未満なので跳びにならない。30 s はその余裕と、跳びの 1 時間との間を取った仮定。

# 時刻表の位置（schedule.ts）

GTFS の stop_times は分単位で arrival = departure、同じ分の停留所が続く（[都営バス GTFS](toei-bus-gtfs.md) 落とし穴 3）。[^design]

- **分が変わる停留所を節**にし、その分の 0 秒に置く。節の間の停留所は線に沿った距離で時刻を割り振る（節の間は一定の速さ）。
- **最後の節より後の停留所**（最後の分を共有する終点側）は、節から `SCHEDULED_MPS`（3.4 m/s、表定速度の中央）で着く。同梱データで最後の区間が 0 分のプロファイルは 8,367 のうち 5、最長 294 m。始発側の 0 分は 1,945 あるが、節の間なので補間で済む。[^bundled]
- 位置は隣り合う停留所の間で線形。時刻も距離も減らないので、基準位置は戻らない。
- 便が台帳にいるのは始発の `BEFORE_START_S`（120 s）前から終点の `AFTER_END_S`（20 s）後まで。始発前は始発の位置で `waiting`、終点後は `arrived`。

## 時刻表に対して速すぎる 2 区間 — 基準位置を出さない

PR A が残した 2 区間（`toei_bus_too_fast`）は、shape と時刻表が食い違っている。[^design]

| パターン        | 区間                               | 線に沿った長さ | 標柱の直線距離 | 分  |
| --------------- | ---------------------------------- | -------------- | -------------- | --- |
| 04001-3（井96） | 2364-01 → 0004-01（13 番目の区間） | 4,467 m        | 355 m          | 2   |
| 01201-2（井98） | 0218-01 → 0217-01（最初の区間）    | 2,380 m        | 402 m          | 1   |

決めたこと:

1. **その区間では台帳の基準位置 `m` を `null` にする。** 次の停留所に着いたら基準位置が戻る。地図用の `lat`/`lon` は、その区間だけ 2 本の標柱を結ぶ直線を時刻の割合で補間する。
2. **節の時間を割り振るとき、速すぎる区間は標柱の直線距離で数える**（`stopSeconds` の `straightM`）。

なぜ:

- PR C・E のバスは shape に沿って走り（経路の照合は shape に付ける）、基準位置も shape 上の距離 m。線に沿って線形補間すると、基準位置が 4.4 km を 2 分前後で進み（線に沿って節の時間を割り振ると 89〜143 km/h）、近くのバスは追いつけない。標柱の間の直線は shape の上にないので m で表せない。
- `null` なら、近くのバスは追うべき基準位置が無いだけになる。設計書の「時の切り替わりで付け替えられなかったバス（基準なしで走り、見えなくなったら退場）」と同じ扱いで済み、新しい状態が要らない。基準位置が戻ったとき大きく離れていれば、§3.2 の「|e| > 250 かつ見えていない」で置き直される。見えている間は瞬間移動しない。
- 2 は 1 の副作用を消すため。04001-3 では 12 番目の区間（187 m）と 13 番目の区間（4,467 m）が同じ 2 分の節に入る。線に沿った距離で割り振ると 4,467 m が 120 s のうち 115 s を取り、187 m の区間が 5 s（140 km/h）になった。この区間は分で見ると速すぎないので印が付かず、基準位置が実際に 140 km/h で走っていた。直線距離（355 m）で数えると 187 m に 41 s。[^bundled]

採らなかった案:

- 区間を線形補間したまま使う: 上のとおり 89〜143 km/h。節の時間を直線距離で割り振った後は、この区間に残る時間が減って 89〜205 km/h になる（基準位置を出さないので問題にならない）。
- パターンごと使わない: 04001-3 は 40 便、01201-2 は 15 便。食い違いは 1 区間だけなので、残りの区間まで捨てる理由がない。
- 区間の時間を延ばす（4,467 m を 3.4 m/s で 22 分）: 後ろの停留所が全部 20 分遅れ、リアルタイムとも合わない。

同梱データ（feed 20261204_030818）を使い捨てのスクリプトで数えた結果:[^bundled]

- 印が付くのはこの 2 区間だけ（04001-3 は 4 プロファイルすべて、01201-2 は 2 プロファイルすべて）。
- 他の区間では、基準位置が 100 km/h を超えて進むことはない（188,816 区間のうち 60 km/h 超 210、80 km/h 超 10）。最速は 波01（04601-2・04801-2）のトンネルの 2,867 m と手前の 265 m が同じ 2 分の節に入る所で 94 km/h。分の切り捨てで節の 2 分は実際より短いことがあるので、本当は 57 km/h 程度（PR A の「分 + 1」の計算）と見ている。近くのバスは遅れ（e > 40）として制限速度で追う。

# 暦（calendar.ts）

- calendar.txt の行は、曜日の bit（日曜 0）と開始日〜終了日で当たる。calendar_dates はその日だけサービスを外し・足す。
- **calendar_dates の無い祝日は日曜のサービス**（`japaneseHolidays`、`src/time/ruleTime.ts` の `gameClock` 経由）。都営バスは祝日を日曜・休日ダイヤで走り、feed の calendar_dates は数週間先まで（feed 20261204 は 2027-02-01 まで）しかないため。calendar_dates のある祝日はそちらに従う（2027-01-11 成人の日は feed に 17 件の入れ替えがある）。
- **calendar の最後の終了日を過ぎたら**、日付の範囲を見ずに曜日だけで続け、`expired` を立てる。台帳が `transit_calendar_expired` を 1 回出す。最初の開始日より前（端末の時計が戻っているなど）も曜日だけで続けるが、警告は出さない。
- 24 時を過ぎる便（startMin が 1440 超）は前日の運行日のサービス。台帳は「今日の運行日の s 秒」と「昨日の運行日の s + 86,400 秒」の両方を引く。

# リアルタイム（live.ts）

## ID の対応 — 実データで確かめた

2026-12-04 の 2 回の取得で、設計書 §1 の対応が正しいことを確かめた（PR A の時点では未確認だった）。[^feed]

| ODPT                                              | GTFS                          | 規則                                                                                           |
| ------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `odpt.BusTimetable:Toei.To07.60101-1-65-170-0912` | trip_id `60101-1-65-170-0912` | 最後の `.` の後ろ。系統の記号（`T01`・`To07`・`Shiro61`・`Ou40Kou`）は様々なので位置で切らない |
| `odpt.BusroutePattern:Toei.To07.60101.1`          | shape_id `60101-1`            | 最後の 2 つ。前を 5 桁にゼロ埋め                                                               |
| `odpt.BusstopPole:Toei.Sakaigawa.565.4`           | stop_id `0565-04`             | 最後の 2 つ。4 桁・2 桁にゼロ埋め                                                              |

- trip_id は `-` を含む shape と service から成るので、分解せず文字列のまま `${shape}-${service}-${HHMM}` の表（`tripIndex.trips`、全サービス約 6 万便）で引く。
- レコードの項目は 18 種で、2 回とも全件にそろっていた。ただし `odpt:busTimetable` が `null` のレコードが 1 件あった（スキーマは `nullish` で受ける）。
- 終点に着いたバスは `from` と `to` が同じ標柱になる（1 件）。

## 結合の 3 段

1. `busTimetable` → 便。その便のパターンに標柱の対 `from → to` があれば採る（id = trip_id）。
2. だめなら `busroutePattern` → shape → その shape のパターン（`~2` も含む）のうち対を持つもの。プロファイルはそのパターンで便の最も多いもの（id = `bus:<owl:sameAs>`）。
3. それもだめなら捨てる。

実データの結果（同梱 feed 20261204_030818）:[^feed]

| 取得      | 件数 | 便で結合      | パターンで結合 | 捨てた      | 古い |
| --------- | ---- | ------------- | -------------- | ----------- | ---- |
| 09:29 JST | 686  | 674（98.3 %） | 1              | 11（1.6 %） | 0    |
| 09:49 JST | 652  | 635（97.4 %） | 2              | 15（2.3 %） | 0    |

- 便が引けたレコードは、2 回とも全件でそのパターンに標柱の対があった。
- 捨てたものは便も shape も同梱に無いもので、見えた 5 件はすべて梅70・梅76丙（多摩の系統。PR A が 23 区に掛からない shape として落とした）。`transit_feed_mismatch` の閾値 20 % よりずっと低い。
- 同じ時刻の時刻表の便は 705 と 660。リアルタイムの便のうち時刻表の一覧にもあったのは 641 と 585（残りは終点 + 20 s を過ぎるほど遅れている）。同じ便どうしの基準位置の差（リアルタイム − 時刻表）は中央 −290 m、p10 −1.2 km（遅れの分だけ後ろ）。

## 標柱の対と基準位置

- 同じ標柱を 2 回通るパターンがあるので（同梱で 29 便）、`from` と `to` が隣り合う所を探す（`stopsBetween`）。候補が複数あれば、便の始発からの時刻が `fromBusstopPoleTime` に最も近い所。`from = to`（終点）や `to` が無いときは `from` の所すべてが候補。パターンだけの結合では、対で 1 つに決まらなければ最初の所、`from = to` なら最後の所（終点に着いたバス）を取る。
- 基準位置は `from` から `(今 − from 時刻) ÷ 区間の予定時間` だけ進め、**`to` を越えない**（次のレコードが来るまで `to` で待つ）。区間の予定時間は schedule.ts の停留所の時刻の差（同じ分の区間も距離で割り振った時間を持つ）。差が 0 のときだけ 3.4 m/s で数える。
- `from` 時刻が `STALE_RECORD_MS`（900 s）より古いレコードは使わない（実測の最大 601 s より上）。2 回の取得では 0 件。
- 同じ trip_id のレコードが 2 件あれば、後の方を捨てる（捨てた数に入る）。

## 出所の選び方

`chooseSource`:

| 条件                                                        | 出所         | reason          |
| ----------------------------------------------------------- | ------------ | --------------- |
| リアル時刻でない                                            | 時刻表       | `preset_clock`  |
| 取得に成功した feed が無い                                  | 時刻表       | `no_feed`       |
| feed の最新の `dc:date` が `FEED_FRESH_MS`（120 s）より古い | 時刻表       | `feed_stale`    |
| 結合できたレコードが 0                                      | 時刻表       | `feed_unjoined` |
| それ以外                                                    | リアルタイム | `feed_fresh`    |

- リアルタイムの間は **feed に無い時刻表の便を出さない**（台帳の一覧はリアルタイムの分だけ）。
- 便で結合したレコードの id は時刻表の同じ便と同じ trip_id なので、feed が切れて時刻表に戻っても同じ id が続く（「同じ鍵の時刻表の便へ引き継ぐ」）。パターンだけで結合したバスと、時刻表に無い（遅れすぎた）便のバスは、PR E が付け替え（下）で引き継ぐか、基準なしで走らせる。
- 鮮度の判定はバス時計（リアル時刻では壁時計）と `dc:date` の差。端末の時計が数分ずれていると古いと判定される（未確認、下の「確かめていないこと」）。

# 時の切り替わりと付け替え（ledger.ts）

- `reassign(shown, entries)`: 出ているバスを新しい便へ 1 対 1 で付け替える。まず自分の便がまだ走っていて `REASSIGN_M`（600 m）以内ならそのまま。残りは同じパターンで 600 m 以内の便のうち近いものから（同じ距離は id 順なので、入力の順に依らない）。付け替えられなかったバスは `detached`（基準なしで走り、見えなくなったら退場。PR E）。
- `shown[].m` は**バス自身の位置**（線に沿った距離）で、前の基準位置ではない。
- `isSpawnable(entry, shown)`: 基準位置があり、終点に着いておらず、**その便を追うバスがまだ無く**、同じパターンの出ているバス（付け替えられなかったものも含む）から `SPAWN_GAP_M`（300 m）以内でなければ出してよい。
  - 最初の版は id を見ていなかった。バスが自分の便から 300〜600 m 離れていると、その便自体が出現可になり、同じ便のバスが 2 台出た（レビューの指摘）。[^review]
- テスト（`tests/transitClock.test.ts`）: 12 分間隔の便を 60 倍で 5 回時の切り替わりをまたがせ、毎回全車が新しい便に付け替わり、台数が時刻表の便の数のまま変わらないこと。付け替えをしないと 5 回で 6 倍になること（テストが区別できることの確認）。[^tests]
  - 最初の版のテストは台数が 6 → 7 に増えて落ちた。60 倍では時が変わるたびにバス時計の分も 1 分進むので、始発 120 s 前の便が一覧に入る時刻をまたいでいた。付け替えの誤りではなく時刻表の台数の変化だったので、またがない時刻（09:04:30 から）に変え、「出ているバスの数 = 時刻表の便の数」を見るようにした。
  - **「5 回で台数が増えない」が成り立つのは、毎時同じ形をくり返すこの作り物（12 分間隔、60 分で一周）だけ。** 実データでは成り立たない（下）。

## 実データでの付け替え — 毎時半分ほどが外れる

同梱データを 60 倍で回すと、時の切り替わりごとに出ているバスの 45〜60 % 前後が付け替えられず外れ、ほぼ同じ数の便が出現可になる。[^review][^hourturn]

- レビューの実測: 8 時 → 9 時に 818 台のうち保持 432・外れ 386・出現可 358。保持したバスの誤差（バスの位置と新しい便の基準位置の差）の中央は 200〜280 m。[^review]
- 再現（2026-12-07 月、基準位置のある便を全部出しているとし、1 時間 1 秒後へ付け替え）:[^hourturn]

| 切り替わり    | 出ている | 保持 | 外れ（割合） | 出現可 | 保持の誤差の中央 |
| ------------- | -------- | ---- | ------------ | ------ | ---------------- |
| 07:30 → 08 時 | 710      | 394  | 316（45 %）  | 430    | 199 m            |
| 08:10 → 09 時 | 828      | 409  | 419（51 %）  | 353    | 194 m            |
| 08:30 → 09 時 | 832      | 398  | 434（52 %）  | 322    | 219 m            |
| 12:30 → 13 時 | 496      | 184  | 312（63 %）  | 323    | 220 m            |
| 17:30 → 18 時 | 627      | 281  | 346（55 %）  | 305    | 205 m            |
| 21:30 → 22 時 | 274      | 20   | 254（93 %）  | 87     | 215 m            |

- 日中（7〜18 時）は外れ 45〜65 %、保持の誤差の中央 144〜333 m。夜は便が減るので外れが 70〜98 % に増える。06 時台は次の時の便が多く、出現可が出ている数を上回る（61 台に 610）。
- なぜ: 便の間隔は系統ごとにまちまちで 60 分の約数とは限らず、1 時間後の同じパターンの便が 600 m 以内に無いことが多い。時刻表の台数自体も時ごとに変わる。

PR E への含意:

- **外れたバスも同時台数の上限に数える。** 外れたバスは見えなくなるまで走り続けるので、出現可の便を上限まで足すと、外れた分だけ上限を超える。
- 出現の判定（§3.4: 60 m 以上離れて見えていない、または 600 m 以上）は従来どおり。上限に空きができるのは外れたバスが見えなくなって退場してから。

# ログ（src/logEvents.ts）

`TransitLedger` が書く 4 件。どれも時計を読まず、時刻は引数。

| イベント                           | いつ                                                                                  | 主な欄                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transit_source_changed`（info）   | 出所が変わったとき（最初の update も）                                                | `source`・`reason`（`SourceReason` の 5 値の enum）・`buses`・`joined`・`byPattern`・`dropped`・`stale`・`feedAgeS`（feed が無ければ null）・`clockH` |
| `transit_feed_mismatch`（warn）    | 新しい feed で、古いものを除いて 20 % を超えて結合できなかったとき。セッションで 1 回 | `buses`・`joined`・`byPattern`・`dropped`・`stale`・`share`                                                                                           |
| `transit_calendar_expired`（warn） | 運行日が calendar の最後の終了日を過ぎたとき。1 回                                    | `ymd`・`calendarEnd`                                                                                                                                  |
| `transit_clock_jump`（info）       | 跳びの後に `TransitLedger.reassign` を呼んだとき                                      | `kind`（`mode_change`・`hour_turn`・`minute_wrap`・`other`）・`fromH`・`toH`・`leapS`（バス時計が世界の時計より余分に進んだ秒）・`kept`・`detached`   |

`kind` を足したのは、分秒の一周（−1 時間）が `fromH = toH` で記録され、ログでは跳んでいないように見えたため（レビューの指摘）。[^review]

設計書 §3.6 の他のイベントは PR E で足した（下の「PR E: ログ」）。

```sh
# just serve-dev のページの行（.qa/logs/）から
jq -c 'select(.event | startswith("transit_"))' .qa/logs/*.jsonl
# 停留所での前扉と標柱の差
jq -c 'select(.event == "transit_bus_stop") | {busId, stopId, doorOffM, errM}' .qa/logs/*.jsonl
```

# PR E に渡すもの

```ts
// src/transit/tripIndex.ts
buildTripIndex(network, timetable): TripIndex       // 読み込み後に 1 回（同梱データで約 30 ms）

// src/transit/ledger.ts
class TransitLedger {
  constructor(index: TripIndex);
  /** 壁時計で約 1 Hz。feed は最後に取得に成功したもの（parseFeed の結果）か null。 */
  update(clock: { gameMs; worldMs; isRealTime }, feed: LiveFeed | null): LedgerFrame;
  /** frame.jump が null でないとき（と出所が変わったとき）に、出ているバスで呼ぶ。 */
  reassign(shown: ShownBus[], frame: LedgerFrame): { kept: { busId; entryId }[]; detached: string[] };
}
type LedgerFrame = { busMs; source: "timetable" | "live"; entries: LedgerEntry[];
                     jump: { kind: "mode_change" | "hour_turn" | "minute_wrap" | "other"; fromH; toH; leapS } | null;
                     counts: JoinCounts | null };
type LedgerEntry = { id; source; pattern; profile; m: number | null; stop; phase: "waiting" | "running" | "arrived";
                     lat; lon; note };
type ShownBus = { id; pattern; m: number | null /* バス自身の位置 */ };
isSpawnable(entry, shown): boolean;
pointAlong(index.patterns[i], m): [lat, lon];       // 線上の点（照合・描画用）

// src/transit/live.ts
parseFeed(json): LiveFeed                            // fetch の結果をそのまま
```

- `clock` は main.ts の `{ gameMs: env.nowMs(), worldMs: now, isRealTime: env.timeMode === "real" }`。
- `m === null` の便は追わない（速すぎる区間）。`isSpawnable` も偽を返す。**PR E で決めること**: 近くのバスがその区間に入ったら「基準なし」で走らせるか（この文書の案）、別の扱いにするか。台帳はこのままにした（レビューで PR E へ回すと決まった）。[^review]
- **`LedgerFrame` に出所が変わった印は無い。** 出所の切り替え（live ↔ timetable）でも付け替えを呼ぶなら、PR E が前の `frame.source` と比べる。印を足すかは PR E で決める（レビューで PR E へ回すと決まった）。[^review]
- 外れたバス（`detached`）も同時台数の上限に数える（上の「実データでの付け替え」）。
- `positionsNear`・`nearest().bus.note` は台帳の `lat`/`lon`/`note` から作れる。
- PR D の申し送り（`next()` の null は操縦役が覚える、`release()` を操縦役のコールバック内で呼ばない）は PR E 側の話で、台帳には関わらない。

性能: 時刻表の一覧は 1 回 2〜5 ms（同梱データ、平日 09 時台の 660〜705 便、Node）。[^feed]

# PR E: 近くのバスを道路で走らせる（feat/transit-buses）

台帳の便のうちプレイヤーの近くのものを、TrafficAI の車（bus.glb）として道路グラフの上で走らせる。[^design-e][^code-e]

| ファイル                           | 役目                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/world/transit.ts`（書き直し） | `Transit`。データの読み込み、30 秒の取得（リアル時刻だけ）、1 秒ごとの台帳、跳び・出所の切り替えでの付け替え、出現・退場・置き直し、HUD・ミニマップ・投稿の値。公開面（`status`・`setFrame`・`count`・`positionsNear`・`nearest().bus.note`・`isBusCollider`）は保った |
| `src/transit/pilot.ts`（新）       | `BusPilot`（CarPilot）。照合器で道を選び、基準位置へのゴムひもで巡航を決め、停留所で前扉を標柱に合わせて止まる                                                                                                                                                         |
| `src/transit/fleet.ts`（新）       | 純関数: 上限、退場の理由、置き直しの条件、満員のときに退く車、付け替えに出さないバス                                                                                                                                                                                   |
| `src/main.ts`（4 か所）            | (1) `transit.snap` を消す (2) TrafficAI の直後に `transit.attach({ traffic, clock, isRealTime, graph, isSeen })` (3) `transit.update` を `setClock` の後・`traffic.update` の直前へ (4) 事故相手の判定で `isBusCollider` を `fromTraffic?.source` より先に             |
| `scripts/qa/transit-buses.ts`      | ヘッドレスの検査（`just check-transit-buses`）                                                                                                                                                                                                                         |

- `Transit` のコンストラクタの引数（scene・world・stops）は使わなくなったが、main.ts の呼び出しを変えないために残した（`_scene` など）。busstops.json とその読み込みは PR G で消す。→ PR G で引数を外し（`new Transit(dem, frame)`）、busstops.json と読み込みを消した。
- 遠くのバスは描かない（旧来の 2,500 m の箱はやめた）。ミニマップ・HUD・投稿は台帳の位置（出ているバスは車の位置）から。
- 時計は読まない（`Date.now()` の 2 か所を消し、tests/gameClock.test.ts の `WALL_READS` の許可を外した。`pilot.ts`・`fleet.ts` を `WORLD_FILES` に足した）。停車の時間は TrafficAI の `dt` で数える。

## 操縦役（pilot.ts）

照合器（`attach`・`chooseExit`・`trackM`・`RouteMemo`）そのものと合格線の計測は [都営バスの shape を街路網に照合する](transit-route-match.md)。

`CarPilot.next(graph, last, endNode, options)` は来た道（`last`）しかもらえず、しかも車の前方を先回りして聞かれる。そこで操縦役は、**自分が TrafficAI に渡した道の鎖**（今の道と、その後に返した道。各道の終わりの shape 上の距離 `endM` つき）を持つ。

- `next` は鎖の中から `last` を探し、その `endM` を交差点の `atM` として `chooseExit` を呼ぶ（`RouteMemo` に覚える）。鎖に無い `last` には null。`last` が鎖の途中なら TrafficAI の経路が切られたので、その先を捨てる。
- 橋渡し（`RouteLeg.steps` が複数）は 1 本ずつ返す。`RouteMemo.sync()` が true を返したら、まだ渡していない残りを捨てる（`dropBridge`）。TrafficAI の `c.route` に入った分はそのまま走り、そこから聞き直される。
- **同じ鍵（来た道・向き・atM）からもう一度鎖を伸ばそうとしたら見失いとする**（`transit_route_lost` の `loop: true`）。照合器には番人が無い（PR C の申し送り）。行き止まりで TrafficAI が 1 フレームに何度も同じ `last` を聞くのは鎖を伸ばさないので数えない。経路が切られて捨てた道の鍵は消す。
- 進まない答え（橋渡しでないのに `endM < atM − 1`）も見失いとする。
- **`next()` の null は操縦役が覚える**: 見失い・終点・グラフ端は `RouteMemo` に入り（終わりも覚える）、`lost`・`ended` に立つ。持ち主（Transit）が見えないうちに退場させる。
- 自分の shape 上の距離 `selfM` は、今の道の上で `s` から線形に補間する（道の始まりは前の道の `endM`、最初の道は取り付けた点）。shape 全体への最近点は使わない（04001-3 は同じ道を戻るので、別の通過を拾う）。同じグラフの上では戻らない。
- **新しいグラフ**（setGraph は全部の道を作り直す）は `graph` の同一性で見つけ、車が立っている道から `trackM` で鎖を付け直す。`haltAhead`・`next` のどちらで気付いても同じ。
- **`release()` は操縦役のコールバックの中では呼ばない**。退場・置き直しはすべて `Transit.update`（`traffic.update` の外）で行う。
- TrafficAI の乱数は引かない（テストで確かめた）。停車するか・停車時間は便の id と停留所の番号のハッシュ（FNV-1a）で決める。

ゴムひも（`cruiseFor`、設計書 §3.2）: 誤差 e = 基準位置 − selfM。e > 40 m で制限速度、e < −60 m で巡航の 0.75 倍、それ以外と基準なしは min(制限速度, 50 km/h) × 0.85。

## 出現と退場（transit.ts・fleet.ts）

- 上限 `max(3, round(maxAiCars × 0.3))`（3 / 7 / 10）。**外れたバス（detached）も数える**。60 倍では時の切り替わりごとに 45〜65 % が外れるので、数えないと毎分上限を超える。満員のときは、候補が「見えていない最も遠いバス」より 100 m 以上近ければそのバスを退かせる（`cap`）。
- 候補: `isSpawnable`（基準あり・終点前・同じ便のバスが無い・同じパターンの 300 m 以内に無い）で、基準位置がフォーカスから 450 m 以内（`SPAWN_MAX_M`。設計書の 600 m ではない。下の「同じ便の出し入れ」と「出す半径を 350 m にした誤り」）。近い順に 1 秒に 3 件まで置き場所を探し、置けなかった便は 5 s 試さない（最初の版は近い 3 件だけを毎秒試し、それが見える所・近すぎる所・先で見失う所だと、遠い便が永久に試されなかった。レビューの指摘）。満員のときは置き場所が見つかってから退かせる。
- 置く所: 基準位置、または 40・80 m 手前（始発で待つ便は 25・50・80 m 手前。基準位置そのものだと標柱を通り過ぎた所に置かれ、始発に止まらない）を `attach` し、フォーカスから 60〜450 m で見えていない所。
- **先読み**: 置く前に、その点から 300 m 先まで照合器で道を選んでおく（答えは `RouteMemo` に残り、操縦役がそのまま使う）。途中で見失う、または読み込んだ道の端（edge）で終わるなら置かない。見失いは決まった場所で起きる（PR C の申し送り）ので、見える所で立ち往生させない。終点（terminus）は最後の停留所なので通す。
- 退場（`leaveReason`、見えている間は `graph` と `far` だけ）: TrafficAI が新しいグラフで落とした（`graph`）、600 m 超（`far`）、500 m 超で見えていない（`out_of_sight`、`LEAVE_UNSEEN_M`）、終点に止まっている（`terminus`）、行く先で見失った（`route_lost`）、グラフ端・終点の手前で道が終わり**そこで止まった**（`route_end`）、便が無い（`detached`）。`terminus`・`route_lost`・`route_end`・`detached` は 60 m 以上離れているときだけ（後ろを見るキーがあるので、見えていなくても 15 m 先で消えると見える）。
- 置き直し: |e| > 250 m で、バスも基準位置も見えていず、基準位置が 450 m 以内のとき、退場させて基準位置に出し直す（`replaced`）。停車中は置き直さない。

### 同じ便の出し入れ（レビューの指摘で直した）

最初の版は、同じ便のバスを 1〜5 秒ごとに出しては外していた（Fable のレビュー）。

- 実測: preset で 20 回の出現が 10 便、live で 21 回が 9 便、最も多い便は 11 回。447 m で出て 453 m で `out_of_sight`。作り物の網（tests/transitChurn.test.ts の元になったレビューの実験）では、見えていないバスが終点の手前で `route_end` 23 回、グラフ端で 46 回（ほぼ毎秒）。
- 原因は 3 つ。(1) 出現は基準位置が 450 m 以内、退場はバスが 450 m 超で見えていないとき、で同じ線だった。(2) `ended` は先読みが最後の道に入った時点で立つので、まだ走っているバスが見えないうちに外され、次の秒に同じ便がまた出た。(3) 外れた便をもう一度出すのを止めるものが無かった。
- 直し:
  - ~~出す半径を 350 m（`SPAWN_MAX_M`）にした。~~ **この直しは誤りだった（下の「出す半径を 350 m にした誤り」、2026-12-05 追記）。** 当時の記述: 出す半径を 350 m（`SPAWN_MAX_M`）にした。ゲームの見える判定（main.ts の `isSeen`）は 400 m までなので、400〜450 m で視錐台の中に出ることがなくなり、退場の 450 m との間に 100 m の幅（ヒステリシス）ができる。置く点そのものも 350 m 以内。
  - 外れた便は 60 s（`REAPPEAR_HOLD_MS`、壁時計）出さない。`route_end`・`route_lost` で外れた便は同じグラフの間ずっと出さない（照合の答えは同じグラフでは同じなので、新しいバスも同じ所で終わる）。→ 再レビューの後、同じグラフでは 180 s（`REAPPEAR_ROUTE_HOLD_MS`）に改めた（下）。`replaced`・`cap` は止めない。60 s の理由: 出し入れは 1〜5 s ごとだった。60 s で基準位置は表定速度の中央 3.4 m/s で約 200 m 動き、外れた所から離れる。60 倍では 60 s ごとに時が変わって便が付け替わる。距離だけで決めないのは、始発で待つ便の基準位置が動かないため。
  - `route_end` は、道の終わりで止まってから（0.2 m/s 未満）外す。
  - 先読みで道の端（edge）に当たる所には置かない。
- テスト: tests/transitChurn.test.ts（Transit を丸ごと、fetch をスタブにした小さな網で 110 s）。終点の手前・グラフ端のどちらでも出現 1 回。直しを外すと 24 回・47 回で落ちることを確かめた。fleet.ts の 60 m・バーの規則・半径の関係は tests/transitPilot.test.ts。
- ヘッドレスに「1 つの便の出現が 3 回以下」（最初・置き直し・60 s 後）を足した（下の結果）。

### 出す半径を 350 m にした誤り（再レビューで直した、2026-12-05）

> **訂正**: 上の直しのうち「出す半径を 350 m にした」は誤りだった。この節は「ヒステリシスで出し入れを止める」という、もっともらしい直しがどう外れたかの記録として残す。

- 起きたこと: ゲームの見える判定（main.ts の `isSeen`）は 400 m まで見る。カメラの正面から近づいてくる便は 400 m より内側ではどこでも見えているので、置ける所が無い。Fable の作り物の試験（40 km/h の真っ直ぐなバス通り、対向・追従・立ち止まって通りを見る の 3 通り）では、バスが視界に入ったのは **16,200 フレーム中 0**。450 m に戻すと 35〜61 %、どの便も 1 回だけ出た。ヘッドレスは系統が交差する所で止まって見るので気付けず、live の画面上のバスは 9 台から 4 台に減っていた。
- 何を見誤ったか: 「400〜450 m で視錐台の中に出る」を不具合と見たが、そこは見える判定の外（400 m 超は見えない扱い）で、正面から来る便が置ける唯一の帯だった。出し入れを止めているのは出す半径ではなく、外れた便を出さない時間の方だった。
- 直し:
  - `SPAWN_MAX_M` = 450 m に戻した（400 m の外に 50 m の帯を残す）。
  - 見えていないバスの退場 `LEAVE_UNSEEN_M` を 500 m にした。帯の端に置いたバスが、置く点と基準位置の数 m の差やカメラの向きで次の秒に外れないため。外れた便は 60 s 出さないので、出し入れはそれで止まる。600 m にしないのは、450 m より先のバスはくっきり見えず、上限の枠は近い便に回したいため。
  - `route_end`・`route_lost` の便を同じグラフで止める時間を「グラフの間ずっと」から 180 s にした。プレイヤーが立ち止まっているとグラフは変わらず、基準位置が見失いの所を過ぎても便が二度と出なかった（再レビューの nit）。180 s で基準位置は 3.4 m/s で約 600 m 動き、450 m 以内のどこから見ても 300 m の先読みの外へ出る。まだ手前なら先読みが置かない。
- テスト: tests/transitAhead.test.ts（再レビューの作り物の試験を単体テストにしたもの）。正面から 40 km/h で近づく・立ち止まって通りを見る の 2 通りで、バスが見えるフレームが 49 %・68 %、どの便も 1 回だけ出る。`SPAWN_MAX_M` を 350 にすると 0 %・0 % で落ちることを確かめた。tests/transitChurn.test.ts（出現 1 回）とヘッドレスの「1 便 3 回以下」もそのまま通る。
- 付け替え: `frame.jump` があるとき、または出所が前回と変わったとき（`LedgerFrame` に印が無いので前回の出所を持つ）に `TransitLedger.reassign`。**自分の便がまだあって基準位置が null（速すぎる区間）のバスは付け替えに出さない**（`splitForReassign`）。reassign は基準位置どうしでしか組まないので、出すと便は変わっていないのに外れてしまう。
- 便が台帳から消えた（終点 + 20 s を過ぎた、リアルタイムの feed から消えた）バスは外れたバスになり、見えなくなったら退場。

### `entry.m` が null（速すぎる 2 区間）の扱い

近くのバスは**基準なしで走り続ける**（巡航は基準なしの値、置き直しもしない）。便は持ったまま。次の停留所に着いて基準位置が戻ったとき、|e| > 250 m かつ見えていなければ置き直される。

- なぜ: 台帳の扱い（区間の基準位置を出さない）とそろい、新しい状態が要らない。バスは shape に沿って 4.4 km（04001-3）・2.4 km（01201-2）を巡航で走るので、区間が終わると基準位置から数 km 遅れるが、見えている間は瞬間移動しないという約束を守れる。
- 採らなかった案: 区間に入ったら退場させる（見えている間に消せない。結局見えなくなるまで走らせることになる）、標柱の直線で補間した位置を追う（shape の上に無いので m で表せない）。

## 停留所で止まる（停車だけ）

- 止まる停留所: 次の停留所の標柱を、鎖の道（今の道と先 4 本）のうち shape 上の範囲にその停留所の距離を含む道（±30 m）へ射影し、25 m 以内なら止まる。射影できなければ通過（線から 50 m 以上離れた標柱 29 本の多くはここで通過する）。60 m 手前で止まるかを決める: 始発・終点は必ず、他は 0.85 の確率（ハッシュ）、かつ 2.5 m/s² で止まれること。
- **止まる位置**: TrafficAI の `follow` は停止線を `haltAhead + STOP_LINE_GAP`（4.5 m）として読み、`standstill`（4.75 m + 半長）より近くで速度 0 にする。だから車体中心は `haltAhead = 0.25 + 半長` で止まる。標柱が中心から d m 先なら `haltAhead = d − 4.425 + 0.25 + 半長` で、止まったとき前扉の中心（bus.glb の扉の開口 z 4.90〜3.95 の中央 4.425 m）が標柱に来る。10.5 m のバスでは `d + 1.075`。設計書 §3.5 の `d + 0.85` は同じ式で前扉が標柱の 0.2 m 手前に止まる値。部品から書いたのは、車体の長さが変わっても合ったままにするため。
- 止まった（0.2 m/s 未満かつ残り 1.5 m 未満）ら `transit_bus_stop` を出し、停車時間を数える: 8〜20 s（ハッシュ）、遅れている（e > 40 m）ときは 6 s。数え終わったら次の停留所へ。
- 始発: 便が `waiting` の間は始発の標柱で止まったまま（停車時間を数え終えても出ない）。`running` になってから出る。**shape が始発の標柱から始まるパターンが多い**（691 のうち 529 が `stopM[0]` < 5 m）ので、25・50・80 m 手前は 0 m に詰まり、バスは標柱の上か先に置かれる。前扉を標柱に合わせられないときは、置かれた所で止まって待つ（最初の版はその停留所を通り過ぎたとみなして待たずに出ていた。単体テストは標柱を 40 m 先に置いていたので見逃した。レビューの指摘で同梱データを数えて分かった）。
- 終点: 止まったら `finished` を立てて止まり続け、見えなくなったら退場（`terminus`）。設計書の「20 s 停車」は数えていない（→ PR F で 20 s を数えるようにした）。
- `doorOffM` は止まった瞬間の車の位置と向きから、標柱が前扉より何 m 先か（+ は扉が手前）。（PR F から: 止まって 3 s 後に測り直した値。）

この PR に無いもの（PR F）: 左への寄せ（`shiftAt` は 0）、扉の開閉、合図、途中の停留所での時間調整（早いときの待ち）、発進の保護（第31条の2）。`transit_bus_stop` の `holdS` は常に 0。→ すべて下の「PR F」の節で入れた。

## HUD と LED

- bus.glb の LED の `Dest` は架空の表示のまま（利用者の決定）。系統と行先は HUD に出す: `nearest().bus.note` を `都０１（Ｔ０１）→渋谷駅前` の形にした。main.ts の HUD は `note.split(" ")[0]` を表示するので、空白で区切らない（main.ts を 4 か所から増やさないため）。投稿の `busLine` も同じ文字列になる。
- `status` の台数は台帳の便の数（走っている便すべて）。データが読めなければ「取得失敗」。ODPT が取れなくても時刻表で走るので「取得失敗」にはしない。

## `?traffic=full` でも都営バスを出す

性能・メモリの計測は `?traffic=full`（満車）で走る。都営バスはそこでも出す。

- なぜ: 計測は「最も重い状態で悪化が無いか」を見るためのもの。バスは汎用の車の上限とは別に足される（TrafficAI の目標台数に数えない）ので、出さないと増えた分の負荷を測らないことになる。旧来の `Transit` も `traffic=full` で動いていた。
- `traffic=full` のプリセットは 60 倍なので、バスはその時の時刻表で出る。perf.mjs は計測の文脈に `transitShown`（出ていたバスの数）を書くようにした。

## PR E: ログ

| イベント                        | いつ                                        | 主な欄                                                                                                              |
| ------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `transit_data_loaded`（info）   | 同梱データを読んだ                          | `feedVersion`・`patterns`・`profiles`・`services`                                                                   |
| `transit_data_failed`（warn）   | 読めなかった                                | `error`                                                                                                             |
| `transit_bus_appeared`（info）  | バスを道路に置いた                          | `busId`・`tripId`・`patternId`・`source`・`phase`・`m`・`backM`・`distM`                                            |
| `transit_bus_left`（info）      | 道路から外した                              | `busId`・`tripId`・`reason`（上の 9 値）・`distM`・`stops`                                                          |
| `transit_bus_stop`（info）      | 停留所に止まった（PR F から: 発車したとき） | `busId`・`stopId`・`stopIndex`・`dwellS`・`holdS`（0）・`errM`・`doorOffM`。PR F で欄を足した（下の「PR F: ログ」） |
| `transit_route_lost`（warn）    | 照合器が見失った、または同じ鍵に戻った      | `busId`・`patternId`・`atM`・`segId`・`loop`。バスごとに 1 回                                                       |
| `transit_route_bridged`（info） | 橋渡しを使った                              | `busId`・`patternId`・`atM`・`landM`・`pathM`・`steps`。パターンごとに 1 回                                         |
| `transit_buses_checked`（info） | ヘッドレスの検査の結果                      | `phases`・`checks`・`failed`・`out`・`seconds`                                                                      |

`transit_bus_stop` は設計書 §5 では PR F だが、ヘッドレスの合格線（|doorOffM| ≤ 1.0 の停車）に要るのでここで足した。PR F は `holdS` を埋める。

## PR E: テスト

tests/transitPilot.test.ts（23 件。TrafficAI に BusPilot を載せた走行と、fleet.ts の純関数）と tests/transitChurn.test.ts（2 件、上の「同じ便の出し入れ」）・tests/transitAhead.test.ts（2 件、上の「出す半径を 350 m にした誤り」）:[^tests-e]

- 交差点で shape の曲がる道を選び、交通の乱数（湧かせ方・車自身）を引かない。
- 同じ交差点に同じ shape 距離で戻ったら見失いとする（記憶に悪い答えを入れた作り物の輪）。
- 終点で前扉が標柱 ±0.6 m に止まり、止まったまま `finished`。途中の停留所で 8〜20 s 止まり（前扉 ±0.6 m）、また走る。
- 始発で便が `waiting` の間は止まったまま、`running` で出る（標柱が先にある場合と、shape が標柱から始まりバスがその上に置かれた場合）。早いと遅く走る（0.75 倍）。巡航の式。
- 橋渡しの道を 1 本ずつ渡し、パターンの橋渡しを 1 回だけ記録する。`dropBridge` の後は残りを渡さず聞き直す（記憶に答えを入れた作り物）。
- 遅れていても赤信号では止まる。交通に消されない（見えず 700 m 離れても）。
- 新しいグラフ（同じ道を作り直したもの）に付け直しても、標柱に前扉を合わせて止まる。止まると決めた停留所の標柱が新しいグラフで鎖の道から外れたら、その停留所をやめて次で止まる（最初の版は決めたまま残り、二度と止まらなかった。レビューの指摘。直しを外すと落ちることを確かめた）。
- 上限 3 / 7 / 10、外れたバスも上限に数える、時の切り替わり 5 回で上限を超えない、退場の理由、置き直しの条件、速すぎる区間のバスを付け替えに出さない。
- `noGenericBus` の区間に汎用の bus が湧かないことは PR G の配線（PR D のテストはスタブの操縦役で確かめ済み）。→ PR G の tests/transitRouteCover.test.ts で Transit を丸ごと配線して確かめた。
- 源の検査: tests/gameClock.test.ts（`src/world/transit.ts`・`src/transit/pilot.ts`・`fleet.ts` が時計を読まない）。tests/log.test.ts に 8 イベントの見本。

## PR E: ヘッドレスと負荷

`just check-transit-buses`（scripts/qa/transit-buses.ts、開発サーバーが要る）。銀座四丁目（35.6717,139.7650）から。[^qa-e]

1. preset（`?time=day`、60 倍）: 出現 ≥ 1、|doorOffM| ≤ 1.0 の停車 ≥ 1、`uncaught_error` 0、見えている間に 1 フレームで「速さ × フレーム時間」を 3 m 超えて動かない（毎フレームのページ内の見張り。原点の付け直しの前後は比べない）。途中で道路グラフを作り直し（`debug.roads.rebuild()`、新しいグラフ）、各バスが自分の shape から 25 m 以内で向きが合う（cos ≥ 0.7）ことを見る。PR D の推測「広げた許容でバスが別の道に付く」の確かめ。
2. clock: 時刻プリセットを夕方・夜に変え、`transit_clock_jump` が出て、出ているバスが毎フレーム上限以下。
3. live: ページの時計を次の平日 08:30 JST にずらし（`Date` を差し替える preload）、ODPT の取得には同梱の時刻表から作った feed を返す（夜中は実の feed が空で、ずらした時計とも合わないため）。台帳がリアルタイムに乗ったら api-public.odpt.org を塞ぎ（`Network.setBlockedURLs`）、`feed_stale` で時刻表に戻ってバスが出続けるかを見る。

## PR E の結果

ヘッドレス（再レビューで出す半径を 450 m に戻した後、origin/main a654645 の上、2026-12-05 JST、`just check-transit-buses`、3 段で壁時計 412 s、14 の検査すべて合格）。出現は**便の数**で数える（最初の「出現 19」は同じ便の出し入れを数えた水増しで、レビューの再計測では 20 回が 10 便だった。350 m にしていた間の 1 回は preset 4 回・4 便、live 9 回・8 便で、live の画面上のバスは 4 台だった）:[^qa-e]

| 段     | 結果                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| preset | 出現 9 回・9 便（1 便あたり最多 1 回）、退場は out_of_sight 5・replaced 2（置き直しは置ける所が無く出し直さなかった）。停車 3（doorOffM −0.20・+0.38・−0.24 m、全部 ±1.0 以内）、`uncaught_error` 0・`log_schema_invalid` 0、見えているバスのフレーム 5,604 で速さを超えた動き最大 0.0002 m、時の切り替わり 2 回（kept 2・4、detached 0）、見失い 0・橋渡し 0。5 秒ごとの数は出ているバス 2〜4・上限 10・置けるはずの便 3 |
| 〃     | グラフの作り直しの後のバス 5 台は自分の shape から 0.2〜3.8 m、向きの cos 0.99〜1.00。別の道に付いたバスは無かった（PR D の推測は今回の場所では起きなかった）                                                                                                                                                                                                                                                             |
| clock  | 上限 10（ヘッドレスの画質は交通 many）。プリセットの跳び 2 回 + 時の切り替わり 2 回（夕方へ kept 4・detached 1、夜へ kept 4・detached 2、21→22 時 kept 2・detached 4）。出ているバスは最大 8、上限を超えたフレーム 0。退場は out_of_sight 3・detached 3・replaced 1                                                                                                                                                       |
| live   | ページの時計 2026-12-07（月）08:30 JST。作った feed 798 件が全部便で結合し live に乗り、出ていたバス 9。塞いでから 90 s で `feed_stale` で時刻表に戻り、その後もバス 8。出現 11 回・9 便（最多 2 回: 置き直し）、退場は out_of_sight 1・replaced 2                                                                                                                                                                        |

負荷（`just measure-perf ginza 35.6717,139.7650`、`?traffic=full`、昼晴れ・夜雨 各 20 s × 3 回）:[^perf-e]

| 木                  | 昼 最長          | 夜雨 最長        | 出ていた都営バス |
| ------------------- | ---------------- | ---------------- | ---------------- |
| origin/main d880257 | 50.0・50.1・50.0 | 33.5・50.0・49.9 | （旧来の箱）     |
| PR E（直しの前）    | 33.5・33.5・50.0 | 33.5・33.5・33.5 | 昼 2・夜 4       |
| PR E（直しの後）    | 50.0・33.5・50.1 | 33.4・33.5・33.5 | 昼 2・夜 5       |

- 線は perf-baseline.md の定義（基準の最大 + 25 ms）で 75.1 ms。PR E の最長 50.1 ms は線より下で、基準と同じ段。悪化なし。
- 負荷は出す半径 450 m で測った（今の値と同じ）。その後の直し（外れた便を出さない時間、退場 500 m、止まってから外す）は出し入れを減らす向きで、測り直してはいない。
- 基準は 1 本だけ（2 本目は計測中に開発サーバーが再起動して捨てた）。ほかの担当の計測と同じ機械で、走らせる前のロードアベレージは 6〜11。

## 設計から変えた所

- `Transit.attach` の `clock` は `env.now()`（Date）ではなく `env.nowMs()`（`ClockReading.gameMs` が ms のため）。`update` は `{ wall, now, lat, lon, focus }` だけ受け取る（設計書の `player`・`playerForward`・`playerSpeed` は使い道が無かった）。
- 止まる位置の式（上の「止まる位置」）。
- 出現の候補を 600 m ではなく 450 m 以内にし、見えていないバスの退場を 450 m ではなく 500 m にした（上の「出す半径を 350 m にした誤り」）。
- 始発で待つ便を 25・50・80 m 手前に置く。
- `transit_bus_stop` を PR F ではなくこの PR で足した（`holdS` は 0）。
- 終点では 20 s ではなく、見えなくなるまで止まる。
- `network.json`・`timetable.json` は実行時に zod を通さない（meta.json だけ通す）。スキーマは Node で約 50 ms、索引の約 35 ms に足すと、走り出してから読み終えるページでは 1 フレームに乗るため。中身はビルドの出力で tests/toeiBusData.test.ts が検査する。

## PR F に渡すもの

（PR F で全部扱った。どう扱ったかは下の「PR F: 停留所での停車」。）

- `BusPilot.shiftAt` は 0 を返す。左への寄せはここに書く（`ahead` m 先の寄せ）。寄せ 2.2 m 以上で look() の横幅から外れる問題（PR D の申し送り）は PR F で look() の中を直す。
- **始発の扉の手がかりが無い**: shape が始発の標柱から始まるパターン（691 のうち 529）では、待っている間 `stopHalt` が置かれた所で止める（`return rest`）だけで、`call` を作らないので `isCalling` も `noteCall` も働かない。扉を開けるならここに手がかりを足す。
- 時間調整: `BusPilot.hold` の `isDone`（停車時間を数え終えた）に「早い（e < −60）なら最大 60 s 待つ」を足し、`transit_bus_stop` の `holdS` を埋める。今は始発の `waiting` だけが止め続ける。
- 扉と合図: 止まった瞬間は `noteCall`（`calls` に積む）、停車中は `isCalling`。bus.glb の `DoorFrontA/B`（extras.openAngle）・`DoorMiddle`（openOffset）・`IndicatorL/R`。前扉の位置は `FRONT_DOOR_Z`。
- 発進の保護（第31条の2）、終点の 20 s。
- 停車中のバスの列で Y の渋滞（main.ts の `standing >= 6`）が誤って出ないかは目で見ていない。

# PR F: 停留所での停車（feat/transit-bus-stops）

設計書 §3.5 の停車を入れた。寄せ・扉・合図・時間調整・始発と終点・発進の保護と、寄せたバスを後続車が拾わなかった look() の直し。[^design-f][^code-f]

| ファイル                       | 役目                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/transit/busStop.ts`（新） | 純関数と定数: 寄せの量 `kerbShift`、寄せと戻しの形、扉の開き、合図の点滅、発進の保護 `mustYield`、前にバスがいるか `isAheadOnLine`、条文  |
| `src/transit/busBody.ts`（新） | 扉と方向指示器を bus.glb の部品に当てる `BusBody`                                                                                         |
| `src/transit/pilot.ts`         | 停留所の段（接近 → 停車 → 扉を閉める → 右合図 → 発進）、`shiftAt`、`look`（扉と合図）、`transit_bus_stop` を発車時に                      |
| `src/world/traffic-ai.ts`      | look() の他車の輪と `laneSpot` だけ（下）                                                                                                 |
| `src/world/transit.ts`         | 毎フレーム `BusBody.apply`、自車の位置を操縦役へ（`player`）、他の都営バスが前にいるか（`busAhead`）、終点で停車中は `route_end` にしない |
| `src/main.ts`                  | `transit.update` に `player`（自車の位置・向き・速さ）を渡す 1 行だけ（`updateStreetLife` には触れていない）                              |

## 条文（e-Gov）

設計書の引用（e-Gov、2026-12-03）のまま使い、第31条の2 と第53条第1項は 2026-12-05 に e-Gov 法令 API で読み直した（文言は設計書の要約と食い違わなかった）。[^egov]

- 第31条の2: 「停留所において乗客の乗降のため停車していた乗合自動車が発進するため進路を変更しようとして手又は方向指示器により合図をした場合においては、その後方にある車両は、その速度又は方向を急に変更しなければならないこととなる場合を除き、当該合図をした乗合自動車の進路の変更を妨げてはならない。」（罰則 第120条第1項第2号）
- 第53条第1項: 進路を変えるときは合図をし、「かつ、これらの行為が終わるまで当該合図を継続しなければならない。」合図の時期は施行令第21条で進路変更の 3 秒前（設計書の引用）。
- 第47条第1項: 乗降のため停車するときはできる限り道路の左側端に沿う（設計書の引用）。
- 第44条第1項第5号・第2項第1号: 停留所の標示柱から 10 m 以内は駐停車禁止、自系統の停留所で乗降・時間調整の乗合自動車は除く（設計書の引用）。判定（プレイヤーの違反）は作っていない（設計書で任意、利用者は未決定）。

## 左への寄せ（`shiftAt`）

- 量: `carriagewayWidth(seg) / 2 − 0.35 − 半幅（1.245）− laneCentreOffset(seg, 0, 1)` を 0〜3 m（`kerbShift`、標柱の載る道で）。左側面が車道端から 0.35 m。
  - 片側 1 車線の街路（車道 7.5 m）では 0.53 m しか寄らない。TrafficAI の線が車線の中央（中心線から 1.63 m）にあるため。片側 2 車線（車道 14 m）で 2.16 m、片側 3 車線で 3 m に頭打ち。
- 形: 停止点（車体の中心が止まる所）の 35 m 手前から 12 m 手前で寄せきる（smoothstep）。止まると車体の前後（±5.25 m）が全部寄せきった所に入る。
- **合図との兼ね合い**: 左合図の 3 s 前（施行令第21条）を守るため、寄せは左合図が 3 s 点いてから始める。止まる停留所を決める距離は設計書の 60 m（PR E の `APPROACH_M`）では足りない: 40 km/h の巡航 9.4 m/s では 3 s で 28 m 進み、寄せが 28 m 手前から 5 m 手前に詰まって、3 m 寄せたバスが 4.3° 斜めに止まった（テストで見つけた）。そこで決める距離を `max(60, 前扉 4.4 + 35 + 3 s × 速さ + 5)` m にした（9.4 m/s で 72 m、11.8 m/s で 80 m、`approachOf`）。それでも 3 s の間に 35 m より近くなったとき（遅れて置かれたバスなど）は、今いる所から 23 m の長さを保って寄せる（`pullInRamp`）。止まれるかの判断（2.5 m/s²）は今までどおり。
- **交差点をまたがない**: 寄せは標柱の載る道の始まりより前では始めない（`roadRoom`）。曲がってすぐの停留所で、曲がりながら縁石側へ切り込まないため。戻しも 25 m かその道の残りの短い方（8 m 以上）。
- 戻し: 発進した所から 25 m で 0 へ（`pullOutShare`）。テストで 25 m 進んだ所の車線からのずれが 0.3 m 未満。
- やめた停留所（新しいグラフで標柱が鎖から外れた、通り過ぎた）は、そのときの寄せから同じ 25 m で戻す。0 へ一度に戻すと目標の点が跳ぶ。
- 止まった所で寄せは固まる（`call.shift` をその時の量に）。速さ 0 では横へ動けないので、寄せきる前に止まったバスがそこから寄せ足そうとしないため。
- 始発で標柱の上か先に置かれたバス（691 パターン中 529）は最初のフレームから寄せきった量を返す。TrafficAI は新しい車を「寄せを足した車線の点」へ置くので、見えない所で縁石側に現れる（`prime`、shiftAt が haltAhead より先に聞かれるため）。

## 継ぎ目のすぐ先の標柱（PR E からの不具合、レビューで見つけて直した）

- 起きていたこと: `poleAhead` は鎖の道を手前から順に見て、標柱から 25 m 以内の最初の道に射影していた。標柱が道の継ぎ目の約 24 m 先までにあると、手前の道の**終わりの点**が「最近点」になり、そこに射影された。バスは継ぎ目に止まり（作り物の 2 本の道で標柱の 4.7〜19.7 m 手前）、本当の標柱は通り過ぎた。PR F では寄せの量と `roadRoom` も手前の道から決まるので、交差点の口で寄せて扉を開けた。PR E からあったが、PR F で目に見えるようになった。
- 直し: 射影の足が道の終わりに丸められ、かつ停留所の shape 上の距離がその道の `endM` より先なら、次の道を見る。次の道がまだ鎖に無ければ、その道がまっすぐ続くとして距離を出す（次の道が分かれば毎フレーム直す）。道の終わりが経路の終わり（`ended`、終点が最後の道の先）なら今までどおり終わりに止まる。
- 寄せの形は毎フレーム `roadRoom` から作り直す（標柱の道が鎖に入るのが後になることがあるため）。始まる位置は左合図が 3 s 点いた時の距離で固定。
- テスト: 標柱が継ぎ目の 10・15・22 m 先。直しの前は 3 つとも落ちる。
- （PR G で直しを試して戻した。原因・測った値・直し方は「PR G」の「左折の先 6〜20 m の標柱」。90 s の見切りの後も PR G で直さないと決めた。）
- 直したのは直進と右折の先の標柱だけ（レビューの probe で確認）。**左折の先 6〜20 m の標柱は、射影の足が手前の道の内側に落ちて、曲がる前で停車する**（pre_existing、まだ）。`measure()`（src/transit/pilot.ts）は進行方向の差だけを見るので、この場合も doorOffM は 0.03〜0.28 m と出て、締めたヘッドレスの検査でも見えない。継ぎ目の先 20 m 未満では 5〜9.4° 斜めに止まる（テストの 3° は長い寄せだけを見る）。
- 止まった自車を 90 s で見切った後、バスは普通の速さで出る（ゆっくり出る処理は無い）。バスの look は中心より後ろに並ぶ車を拾わないので、寄せ 2.2 m では横の車と 0.01 m まで近づき擦りうる。接触したときの違反の帰属は確かめていない（レビューの読み、まだ）。

## look() の幅の直し（traffic-ai.ts、PR D の申し送り）

PR D の実測どおり、寄せ 2.2 m 以上のバスは後続車の look の横 2.2 m から外れ、後続車が通り抜けていた（テストを先に書いて 2.3 m・3 m で落ちることを確かめた。2.1 m は通る）。

- 直し: 他車の輪で、操縦役のある車は**寄せを右へ戻した位置（自分の車線の上）**で `consider` に渡す（`laneSpot`、`o.pilot.shiftAt(o, 0)`）。後続車は寄せの大きさに関係なく同じ線で待つ（§3.5「後ろの TrafficAI 車は同じ線で待つ」）。
- Why not 幅を広げる: どの幅も「寄せの大きさのしきい値」になる。T1 の設計（自転車の設計書 §3.3）は「抜けるかは旗（`kerbRider`）と間隔で決め、寄せの大きさでは決めない」で、F はそれと揃える。
- Why not 間が空いていれば抜かせる: TrafficAI は 1 本の線を走り、よけない。「空いているか」も寄せの大きさのしきい値になる。
- CarPilot の型は変えていない。`shiftAt` は他車の look からも毎フレーム呼ばれるので、操縦役は haltAhead が残した値を読むだけにした。
- 結果: 寄せ 2.1・2.3・3 m のどれでもセダンはバスの後端から 1 m 以上後ろで止まる（tests/trafficRearGap.test.ts）。BusPilot の実際の停車でも同じ: 一方通行の片側 1・2・3 車線（寄せ 0.53・2.16・3 m）で、後ろから付いてきたセダンが停車・扉を閉める・右合図・戻しの間ずっと後端から 1 m 以上後ろにいて追い越さない（tests/transitBusStops.test.ts）。最初の版のこのテストは対面の道でセダンを置き、`placeCar` が対面では向きを通し番号の偶奇で選ぶため、セダンが南へ走ってバスから 88 m 離れて止まり、何も確かめていなかった（レビューの指摘、レビューの一方通行の試しでは停車から戻しまで後端から 2.42〜2.50 m）。直しを外すと 3 m の場合が落ちることを確かめた。
- 代わりに払うもの: 停車中ずっと後続車が待つ。始発で 120 s 扉を開けて待つバスの後ろも待つ。始発の多くはターミナル（グラフでは通りの端）だが、通りの途中の始発では 2 分の列ができる（下の「確かめていないこと」）。

**T1 への申し送り**: 輪は `for (const o of this.cars) { if (o === c) continue; …; consider(this.laneSpot(o), …) }` の形にしてあり、`consider` の直前に「`o.kerbRider` で自分がそうでないなら kerbPass で判断し、free・pass なら `continue`」を足せる。そこでは本当の位置 `o.object.position`（寄せたまま）を使う。follow のときは `laneSpot(o)` のまま `consider` に渡せば「後ろで待つ」になる（自転車の操縦役も `shiftAt` で左端を走るなら、`laneSpot` はその寄せを戻した所＝車線の上）。`kerbRider` の無い操縦役つきの車（バス）はこの PR の振る舞いのまま。

## 扉と合図

- 段: 接近（左合図）→ 停車（0.2 m/s 未満かつ残り 1.5 m 未満。0.5 s 後から 1.5 s で扉が開く）→ 停車時間（下）→ 扉を閉める（1.5 s）→ 右合図を 3 s → 発進の保護（下）→ 発進。右合図は戻しが終わる（25 m）まで続く（第53条第1項の「行為が終わるまで」）。左合図は止まったら消す。
- 前扉 `DoorFrontA/B` は extras.openAngle（±1.4 rad）を Y 軸回り、中扉 `DoorMiddle` は extras.openOffset（z −1.12 m）だけ動かす。glb を読んで、ノード名・extras・扉の初期回転 0 を確かめた。
- 方向指示器 `IndicatorL/R` は createVehicle が 1 台ごとに複製した材質。点いているとき emissiveIntensity 2.5（自車と同じ）、消えているとき 0。bus.glb は方向指示器に強さ 1 の発光を持たせているので、汎用の bus は今も常に橙に光っている（触っていない）。都営バスだけ消して点滅が見えるようにした。→ PR G で createVehicle が全部の型の方向指示器を 0 にした。
- 点滅は 1.5 Hz（周期の前半だけ点く）。時計は操縦役が TrafficAI の dt で数える（`performance.now()` を読む carModel の点滅は写さなかった。tests/gameClock.test.ts）。
- 状態は BusPilot に（`look`）、模型に当てるのは Transit が毎フレーム（`BusBody.apply`、update の 1 秒の間引きより前）。テストの代わりの模型には扉の部品が無いので `BusBody.bind` は null を返す。

## 停車時間・時間調整・始発と終点

- 停車時間は 8〜20 s（便と停留所のハッシュ、遅れているとき 6 s）、止まる確率 0.85（始発・終点は必ず）。どちらも設計書の仮定のまま。停車時間は「止まってから扉を閉め始めるまで」で、**扉が開くまでの 2 s（0.5 s 待って 1.5 s）はその中に入る**。閉める 1.5 s と右合図 3 s はその外に足される。扉が開ききる（2 s）前には閉め始めない。
- 時間調整: 停車時間を数え終えた時点で早い（e < −60 m）なら、基準位置が追いつく（e ≥ 0）まで最大 60 s 待つ（`holdS`）。待つかは 1 回だけ決める。−60 m で抜けると数秒で終わるので、時刻表の時刻まで待つことにした。
- 始発: 便が `waiting` の間は扉を開けて止まったまま（`kind: "first"`）。標柱の手前に置かれたバスは標柱まで寄せて止まる。標柱の上か先に置かれたバス（PR E の申し送り、529 パターン）は**その場の停車**（`here`）を作り、扉・合図・発進の保護を同じ段で通す。`running` になると扉を閉め、右合図 3 s で出る。
- 終点: 止まってから 20 s 扉を開けて止まり、扉を閉めて `finished`。その後は見えなくなるまで止まる（PR E のまま）。20 s の間は `ended` があっても `route_end` で外さない（transit.ts、tests/transitChurn.test.ts が終点の前で外されたことで気付いた）。
- **列（終点と混む停留所）**: 停止点の 25 m 以内で止まったまま、前（3.5 m 以内の線上）に他の都営バスがいて 10 s たったら、その場で停車する（`queued`）。終点で前のバスが見えなくなるまで止まっていると、後ろのバスは標柱に届かず、`finished` にもならなかった。他の何か（路上駐車、信号待ちの列）で止まっているときは 90 s で同じにする（`STUCK_S`）。信号待ちで扉を開けないために前のバスで分けた。90 s はゲームの信号で最も長い赤（歩行者の全方向の現示がある 78 s の周期で車が待つ 60 s、src/signals/plan.ts）より長い（最初の版は 60 s で、その赤の始まりから待つと扉が開いた。レビューの指摘）。前のバスは同じ向き（向きの差 60° 以内）のものだけ数える（幅 6.8 m 未満の対面の道では対向車線の線が 3.5 m 以内に入り、すれ違う都営バスで `queued` になっていた。レビューの指摘）。縁石側の路上駐車に寄せが当たると、バスの look の帯（駐車車は横 0.9 m）が拾って止まるので、そのままでは行き詰まる。

## 発進の保護（第31条の2）

- 後ろの TrafficAI の車は look() の直し（上）で同じ線で待つので、バスの進路変更を妨げない。
- プレイヤーの車は違反にしない（設計書の決定）。代わりにバスが待つ（`mustYield`）: 右合図を 3 s 出した後、自車が右側（バスの車線の中心の半車線手前から 3.5 m 先まで）にいて同じ向き（進行方向の内積 0.5 超）で、並んでいるか、後端から 30 m 以内の後ろにいて 3 s 以内に並ぶなら待つ（`yieldS`）。
  - 寄せの小さいバス（片側 1 車線で 0.53 m）は真後ろの車の線へ出るので、真後ろの自車も数える。2 m 寄せたバスの真後ろは数えない。
  - 並んで止まっている自車は最大 90 s（`YIELD_STANDING_S`）待つ。動いている自車は来る限り待つ。なぜ上限を付けたか: 自車を降りた・止めたままにすると、バスとその後ろに同じ線で並んだ交通が永久に止まった（レビューの指摘）。なぜ「止まっている車は待たない」にしなかったか: 赤信号でバスの横の車線に止まっている車は、まさにバスが出ていく所にいて、出れば第31条の2 が避けたい接触になる。90 s は `STUCK_S` と同じで、どの赤より長いから、それでも止まっている車は信号待ちではないとみなす。上限の後はバスはゆっくり出て、横の車との関係は TrafficAI の look と質量の衝突に任せる（横に並んだ車は look の前方に入らないので、接触はありうる。未確認）。テストで、自車が去ると出ること、止まったままなら 89〜92 s で出ることを確かめた。
- 自動運転（AutoDriver）は変えていない。自動運転の自車がバスの横を抜けるか・待つかは未対応。
- 自車の位置は main.ts の `transit.update` に 1 行で足した（設計書 §3.4 にあった `player` の欄。PR E は使い道が無く外していた）。

## PR F: ログ

`transit_bus_stop` を**発車したとき**（終点は 20 s を終えて扉を閉めたとき）に出すようにした。止まった瞬間には時間調整と発進の保護の秒が分からないため。止まった瞬間の値（`doorOffM`・`kerbGapM`・`errM`）は `calls` に積んでおき、発車時に埋める。停車中に退場したバス（見えない所の `cap`・`replaced` 等）は書かれない。

| 欄                 | 中身                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`             | `first`・`stop`・`terminus`                                                                                                                         |
| `dwellS`           | 停車時間（扉と合図の秒は外）                                                                                                                        |
| `holdS`            | 時間調整の秒（最大 60）                                                                                                                             |
| `yieldS`           | 自車を待った秒（第31条の2）                                                                                                                         |
| `shiftM`           | 寄せた量（m、0〜3）                                                                                                                                 |
| `kerbGapM`         | 止まった時の左側面と車道端の間（m、中心の位置で）                                                                                                   |
| `queued`           | 前のバスや何かの後ろでその場で停車した                                                                                                              |
| `errM`・`doorOffM` | errM は止まった時、doorOffM と kerbGapM は止まって 3 s 後の値（止まった瞬間はまだ数 cm 進む: レビューの試しで 0.25〜0.31 m が 3 s 後 0.03〜0.08 m） |

```sh
jq -c 'select(.event == "transit_bus_stop") | {busId, kind, dwellS, holdS, yieldS, shiftM, kerbGapM, doorOffM, queued}' .qa/logs/*.jsonl
```

## PR F: テスト

tests/transitBusStops.test.ts（23 件）と tests/trafficRearGap.test.ts（3 件）。[^tests-f]

- 前扉が標柱 ±0.6 m、左側面が車道端から 0.2〜0.8 m（片側 2 車線、寄せ 2.16 m）。片側 3 車線（3 m で頭打ち）でも前扉 ±0.6 m、道に対して 3° 以内でまっすぐ、発進後 25 m で車線から 0.3 m 未満（決める距離を延ばす前は 4.3° で落ちた）。
- 左合図から寄せ始めまで 3 s 以上、止まってから扉が動き出すまで 0.5 s 以上・開ききるまで 2 s、閉め始めてから 1.5 s で右合図、右合図から 3 s 以上で発進、発進後 25 m で車線から 0.3 m 未満、点滅 1.5 Hz、右合図の間に左は点かない。
- 早いと待つ（基準位置が 200 m 後ろのまま: 60 s で打ち切り）、時刻どおりなら待たない、基準位置が追いつくと 60 s より前にやめる。
- 寄せて止まっている間に setGraph しても生き残り、縁石からの間と前扉が保たれ、発進して終点にも止まる。
- 停車中のバスの後ろのセダンが後端から 1 m 以上空けて止まり、戻しまで追い越さない（BusPilot、一方通行で寄せ 0.53・2.16・3 m。スタブの 2.1・2.3・3 m）。2.3・3 m は直しの前に落ちることを確かめた。
- 継ぎ目のすぐ先の停留所（標柱が継ぎ目の 10・15・22 m 先）: 前扉が標柱 ±0.6 m で、標柱の道に止まり、継ぎ目より手前では寄せない。直しの前は継ぎ目で止まって落ちることを確かめた。短い寄せ（寄せの終わりが止まる点、`to` 0）では車体が寄せに遅れ、左側面は車道端から 1.05・0.89・0.71 m（寄せ 2.15 m のうち 1.1〜1.4 m しか寄らない）。縁石は越えない。
- 発進の保護: 止まった自車には 90 s で見切る。前のバスは同じ向きだけ（`isAheadOnLine`）。記録の `doorOffM` が止まって 3 s 後の値。
- 発進の保護の純関数（右後方で 3 s 以内・4 s・止まっている・30 m 超・真後ろ（寄せ 2 m と 0.5 m）・横に並ぶ・対向・片側 1 車線の対向車線で止まっている自車（待たない）と同じ所で同じ向き（待つ））と、TrafficAI の上で「近づく自車が通り過ぎるまで待つ」「横に止まっている自車がいる間は待つ」。
- 始発: 最初のフレームから縁石側、待つ間ずっと扉が開いている、`running` で 1.5 s 後に右合図・その 3 s 後に発進、ログの `kind` が `first`。
- 終点: 止まってから 20〜22 s で `finished`。後ろのバスは前のバスの後ろで 15 s 以内に `queued` で停車して `finished`（`busAhead` が無いと 60 s 待つので 90 s で落ちる）。
- 純関数: 寄せが車道端から 0.35 m（片側 1・2 車線）、片側 1 車線で 0.53 m、片側 3 車線で 3 m に頭打ち、寄せの形の始まり、`BusBody` が扉の部品と方向指示器に当たる。

## PR F: ヘッドレスと負荷

`just check-transit-buses` に足した検査（preset の段）: 扉が開いたバスが 1 台以上、左右の合図が見えた、寄せ（すべての停車で寄せていて左側面が車道端から 0.2 m 以上内側、3 m で頭打ちでない停車は 0.8 m 以下）、すべての時間調整が 60 s 以内。Y の渋滞（main.ts の `standing >= 6` と同じ数え方）を、自車の位置と、停留所にいる各都営バスの 80 m 以内（プレイヤーがそこにいたら）で数え、バスの後ろ 40 m に同じ線で止まっている車の数も数える（合否にはしない）。時間調整は 120 s では起きないことがあるので、起きたことは合否にせず、テストで確かめた。[^qa-f]

（結果は下の「PR F の結果」。）

## PR F の結果

**レビューの直しの後（今のコードと検査、`just check-transit-buses`、2026-12-05 JST、壁時計 416 s）: 3 段を 1 回通して 18 の検査すべて合格。** doorOffM の検査は「止まった全部（`queued` を除く）が 1.0 m 以内」に締めた。停車 3（doorOffM −0.13・+0.75・+0.04 m、止まって 3 s 後の値。+0.75 は実データの標柱の射影で、テストの ±0.6 m の線より外）、shiftM 3・3・3、kerbGapM 0.50・2.44・1.14 m、扉が開いたバス 3 台、左合図 818・右合図 1,616 フレーム、時間調整 1 回（errM −360 m、60 s で打ち切り）。Y の渋滞は、停留所にいたフレーム 2,482 のうちバスの 80 m 以内で `standing >= 6` が 634 フレーム（26 %、最大 7 台）で、前の回（4〜6 %、最大 6 台）より多い。バスの後ろの列は今回も最大 1 台なので、増えたのは周りの信号待ちと考えているが、確かめていない。

その前に 3 回走らせた（レビューの直しの前）。そのうち、決める距離を延ばした後の版で 3 段を 1 回通して 18 の検査すべて合格（03:34〜03:41、壁時計 413 s）: 出現 9 回・9 便、停車 3（doorOffM −0.29・+0.59・+0.26 m、shiftM 3・3・3、kerbGapM 0.50・2.40・1.15 m）、扉が開いたバス 3 台、左合図 705・右合図 1,265 フレーム、時間調整 1 回（b1、errM −355 m、holdS 60 = 打ち切り）、clock・live は下と同じ。preset の停車は 3 回とも `kind: "stop"`。**始発・終点・`yieldS > 0` は 1 回も起きていない**（テストでだけ確かめた）。~~`queued` も起きていない~~ **訂正**: `queued` は 03:37 の回（clock か live の段、結果の stops は preset だけを載せるので見落とした）とレビューの回に 1 件ずつあった。どちらも時間調整で待つバス（holdS 36 s など）の 13 m 後ろで、前の都営バスによる正しい `queued`（doorOffM 13.5 m は標柱の手前で止まったため）。[^qa-f]

その前の 2 回（決める距離を延ばす前のコード。1 回目は寄せの検査の最初の版で 18 のうち 17 合格、2 回目は検査を直して preset を 180 s、11 すべて合格）:

| 段                          | 結果                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| preset（120 s）             | 出現 8 回・8 便、停車 3（doorOffM +0.05・+0.75・+0.28 m）、扉が開いたバス 3 台、左合図 692 フレーム・右合図 1,419 フレーム、見えているバスの速さを超えた動き 0.0004 m、グラフの作り直しの後のバス 5 台が shape の上。**時間調整 1 回**（b1、errM −354 m、holdS 60 = 打ち切り）                                                                                                                                                                                    |
| 〃                          | 寄せ: 停車 3 回とも shiftM 3 m（頭打ち）で kerbGapM 0.89・2.44・1.33 m。銀座の通りは片側 2〜3 車線以上で、TrafficAI の線（車線群の中央）から 3 m 寄せても車道端に届かない。最初の検査「0.2〜0.8 m の停車が 1 回以上」はこれで落ちた。頭打ちの停車は 0.8 m を超えて当然なので、検査を「全停車で 0.2 m 以上（縁石を越えない）・頭打ちでない停車は 0.8 m 以下」に直した。**頭打ちでない停車（0.2〜0.8 m の本来の検査）は銀座四丁目では起きず、テストでだけ確かめた** |
| clock                       | 跳び 4 回、出ているバスは最大 8・上限 10 を超えたフレーム 0、`uncaught_error` 0                                                                                                                                                                                                                                                                                                                                                                                   |
| live                        | 作った feed で live に乗り出ているバス 9、塞いで 90 s で時刻表に戻りバス 8、1 便の出現は最多 2 回（置き直し）                                                                                                                                                                                                                                                                                                                                                     |
| preset（180 s、直した検査） | 出現 11 回・11 便、停車 3（kerbGapM 0.92・2.46・1.32、どれも頭打ち）、扉が開いたバス 4 台、時間調整 1 回（60 s）、ほかも合格                                                                                                                                                                                                                                                                                                                                      |

**Y の渋滞（main.ts の `standing >= 6`）**: 180 s の preset で、都営バスが停留所にいたフレーム 2,981 のうち、そのバスの 80 m 以内で `standing >= 6`（プレイヤーがそこにいたら Y の渋滞になる）は 120 フレーム（4 %）、最大 6 台。最終の版（120 s）でも 2,288 のうち 133（6 %）、最大 6 台。バスの後ろ 40 m 以内に同じ線で止まっていた車はどちらも最大 1 台。自車の位置（停留所から 80 m より遠い）でも 50 / 5,873・35 / 3,855 フレームで最大 6 台で、信号待ちの列と同じ程度。停車中のバスの列が Y の渋滞を押し上げているとは言えないが、バス 1 台とその後ろの 1 台が数に入るので、信号待ちの 4〜5 台と重なると 6 に届く。直していない（main.ts の数え方を変えるかは PR G か利用者の判断）。

負荷（`node scripts/qa/perf.mjs --label prf-ginza --start 35.6717,139.7650`、`just measure-perf` と同じ。この作業木の開発サーバー、`?traffic=full`、昼晴れ・夜雨 各 20 s × 3 回、2026-12-05 03:24 JST、走らせる前のロードアベレージ 4.4）: 最長は昼 33.5・33.5・33.4 ms、夜雨 33.5・33.5・33.5 ms、50 ms 超のフレーム 0、出ていた都営バス 2 台。perf-baseline.md の線（PR E が測った基準の最大 + 25 ms = 75.1 ms）より下で、PR E の結果（50.1 ms まで）と同じ段。悪化なし。基準は PR E の 1 本をそのまま使い、この PR では main を測り直していない。負荷は決める距離を延ばす前のコードで測った（延ばした後は測り直していない。変わるのは停留所を決める距離だけ）。

## PR F: 設計から変えた所

- 止まる停留所を決める距離: 60 m ではなく `max(60, 4.4 + 35 + 3 s × 速さ + 5)` m（左合図の 3 s と 35 m からの寄せを両立させるため。上の「合図との兼ね合い」）。それでも近いときは 35 m より近くから寄せる。標柱の道より前では寄せ始めない。
- 「止まる位置」の停止点は車体の中心が止まる所として 35〜12 m を測った（前扉を標柱に合わせる式は PR E のまま）。
- 時間調整は e < −60 m で始め、基準位置が追いつく（e ≥ 0）まで（設計書は「最大 60 s」だけ）。
- `transit_bus_stop` を止まった時ではなく発車した時に出し、`kind`・`yieldS`・`shiftM`・`kerbGapM`・`queued` を足した。
- 終点の列と路上駐車の行き詰まりに「その場で停車」（`queued`、同じ向きの前の都営バスで 10 s・ほかは 90 s）を足した。設計書には無い。
- 都営バスの方向指示器は消えているとき発光 0（bus.glb の既定は 1）。
- `poleAhead` の継ぎ目の不具合を直した（PR E から。上の「継ぎ目のすぐ先の標柱」）。
- 止まった自車には 90 s で見切る（設計書は「待つ」だけ）。前のバスは同じ向きだけ数える。
- 記録の `doorOffM`・`kerbGapM` は止まって 3 s 後の値。
- 発進の保護の「右後方」を、バスの車線の中心から半車線手前まで（寄せの小さいバスでは真後ろも）、同じ向きの車だけとした（片側 1 車線では対向車線の中心がその帯に入るため）。

## PR G・T1 に渡すもの

- （以下 3 項は PR G で扱った。扱い方は「PR G」の節。）
- PR G（`chore/transit-cleanup`）: 汎用 bus の区間除外（`noGenericBus`）の配線、busstops.json と読み込みと出典行の削除は手つかず。`Transit` のコンストラクタの `_stops` も G で外せる。LED の行先は架空のまま（利用者の決定）。
- PR G に回すもの: 汎用の bus（交通の乱数で出るもの）の方向指示器は bus.glb の発光で常に光っている（都営バスだけ消した）。始発で 120 s 扉を開けて待つバスの後ろに列ができる（寄せても後続車は待つため。退行ではない）。
- PR G（か利用者）に判断してほしいこと: 寄せたバスの後ろの車は寄せの大きさに関係なく待つので、通りの途中の始発で 120 s 待つバスの後ろと、終点で `finished` になって見えている間止まり続けるバスの後ろに列が続く（終点の方は PR E でも車線の上で塞いでいたので退行ではない）。ほかに見てほしいこと: 片側 1 車線の道（寄せ 0.53 m）でのバスと路上駐車、`queued` の 90 s が信号待ちで出ていないか（`jq 'select(.event=="transit_bus_stop" and .queued)'`）。
- T1（`feat/traffic-kerb-pass`）: 上の「T1 への申し送り」。look() の輪の `consider` の直前が kerbPass の判断を足す場所。`laneSpot` は操縦役の `shiftAt(o, 0)` を右へ戻すので、自転車の操縦役が `shiftAt` で左端を走ると、follow の自転車も車線の上で拾われる（後ろで待つ）。抜く（free・pass）ときは `consider` を呼ばない。
- T1 で気を付けること: 対面の道では `placeCar` の向きを選べない（通し番号の偶奇で決まる、traffic-ai.ts の spawn）。後ろの車を確かめるテストは一方通行で置くか、置いた車の `dir` を先に確かめる（PR F の最初のテストはこれで何も確かめていなかった）。`laneSpot` は共有の一時ベクトル（`tmpSpot`）を返すので、`consider` の中ですぐ使い、持ち越さない（2 台分を同時に持つなら写す）。

# PR G: 後片付け（chore/transit-cleanup）

設計書 §3.3 の汎用 bus の区間除外の配線、busstops.json の削除、PR F からの残り。[^design-g][^code-g]

| ファイル                          | 変えたこと                                                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/transit/routeCover.ts`（新） | 純関数 `routeCover`: グラフの街路のうち都営の系統が載るもの。`coverShape`（shape の箱を読み込み時に 1 回）                                                                                        |
| `src/world/transit.ts`            | `carriesRoute(seg)`、グラフが変わった最初の `update` で作り直す覆い（`coverFor`）、QA 用の `rebuildCover()`。コンストラクタから使っていない `scene`・`world`・`stops` を外した                    |
| `src/main.ts`                     | `transit.attach` の直後に `traffic.noGenericBus = (seg) => transit.carriesRoute(seg)` の 1 行。busstops.json の読み込み・`data_loaded.busStops`・`new Transit(dem, frame)`                        |
| `src/game/vehicleModels.ts`       | `createVehicle` で方向指示器（`Indicator*`）の発光を 0 にした（警光灯と同じ）                                                                                                                     |
| `src/logEvents.ts`                | `transit_route_cover` を足し、`busstops_written` と `data_loaded.busStops` を消した                                                                                                               |
| 削除                              | `public/data/busstops.json`、`scripts/fetch-data.ts` の `buildBusStops`、`src/data/schema.ts` の `BusStopFileSchema`、出典の「東京都交通局 バス停情報」（credits.ts・i18n 3 言語・README 3 言語） |
| `scripts/qa/transit-buses.ts`     | preset の段に汎用 bus の検査 3 つと覆いの計時                                                                                                                                                     |

traffic-ai.ts は触っていない（`noGenericBus` の欄と spawn での判定は PR D で入っていた）。

## 汎用 bus を都営の系統が載る道に湧かせない（`noGenericBus` の配線）

- 判定（設計書 §3.3 のまま）: グラフが変わるたびに、近くの shape の辺を 50 m の格子（`COVER_CELL_M`）へ入れ、街路の 1/4・1/2・3/4 の点がすべて shape から 12 m（`COVER_NEAR_M`）以内なら「載っている」。高速道路（`isExpressway`）は数えない（都市高速の床版の真下に系統があっても、床版の上の汎用 bus は消さない）。
- 「近くの shape」: shape ごとの緯度経度の箱を読み込み時に作り、グラフの箱（街路の点の範囲 + 12 m を緯度経度にし、さらに 50 m 足す）と重なる shape の、箱が重なる辺だけを局所座標にする。同梱の 686 本・約 34,000 点を全部変換しないため。shape の点の間は最大 1,974 m あるので、辺は 50 m 以下に刻んで格子に入れる（端の点だけで入れると、長い辺の途中の道を落とす）。同じ shape の 2 つのパターン（`~2`）は 1 本として数える。
- 作るのは `Transit.update` の中（main.ts でグラフの差し替えの後、`traffic.update` の直前に呼ばれる）。新しいグラフで最初の汎用 bus が湧く前に間に合う。データの読み込み前は覆いが無く `carriesRoute` は偽（汎用 bus はどこでも湧く）。読み込み前に作った空の覆いを残さないよう、読み込み後の最初の `update` で作る。
- 覆いの座標は Transit の今の `frame` で作る（`routeOf` と同じ前提: グラフと frame は main.ts の recenter で一緒に替わる）。RoadGraph は frame を持たない。
- TrafficAI の乱数は変わらない: 湧かせない所で引いた bus は、同じ引きのまま普通の車になる（PR D の spawn）。
- `transit_route_cover { streets, onRoute, shapes, edges }` をグラフごとに 1 回出す。

なぜ照合器（routeMatch.ts）の答えを使わないか: 照合器は道路に出ているバスのパターンだけを、交差点ごとに照合する。汎用 bus はグラフのどこにでも湧く。

なぜ 3 点か: 系統の道と交差点で接するだけの横の道は片方の端だけが近く、系統の道から分かれていく道は真ん中が離れる。3 点とも近い道だけが系統の走る道。12 m は shape と地理院の中心線の距離の p95 10.8 m（[都営バス GTFS](toei-bus-gtfs.md)）より上で、1 本隣の並行の道（30 m 以上）より下。

分かっている取りこぼし: 系統の道を横切る 16 m 未満の短い道（3 点が 12 m 以内に収まる）も「載っている」になる。汎用 bus が湧かなくなるだけで、害は小さいと見て残した。

### テスト

tests/transitRouteCover.test.ts（7 件）:[^tests-g]

- 純関数: 系統の道と 8 m ずれた道は載る、30 m 離れた並行の道は載らない、交差点で接する横の道・横切る道は載らない、両端がグラフの外にある 1,600 m の辺の下の道は載る、高速道路は shape の真上でも載らない、途中から離れていく道は載らない。
- Transit を丸ごと（fetch をスタブにした小さな網、main.ts と同じ 1 行で配線、都営バスの便が無い 03 時）: 9 本の広い道のうち系統が載る 1 本には 20 通りの湧き方のどれでも汎用 bus が湧かず、他の 8 本には湧く。配線しなければ系統の道にも湧く（テストが区別できることの確認）。乱数の列（最後の通し番号）と、湧いた車の順と種類は同じで、系統の道で引いた bus だけが普通の車になる。

### 負荷

- Node（M2 Max、ロードアベレージ 3 前後、使い捨てのスクリプト）: 同梱の 686 shape と、銀座四丁目を中心にした 1.5 km 四方の碁盤の街路（40 m 間隔 2,888 本・25 m 間隔 7,320 本）で、温まった後の中央 0.54 ms（2,888 本）・0.98 ms（7,320 本）、最初の 30 回の中央 1.0〜1.6 ms・最大 4〜7 ms。近くの shape は 64 本・辺約 700。[^perf-g]
- ブラウザ（ヘッドレスの preset、実の銀座四丁目のグラフ）: 下の「PR G の結果」。

## busstops.json を消した

- 使われ方を全部見た: busstops.json は main.ts で読み、`Transit` のコンストラクタ（PR E から使っていない引数）と `data_loaded` の数に渡すだけだった。ミニマップ・HUD・Y の投稿・目的地の検索・ナビは読んでいない（ミニマップと HUD は PR E から台帳の位置、標柱は `public/data/toei-bus` の network.json）。移すものは無かった。
- 消したもの: ファイル、`scripts/fetch-data.ts` の `buildBusStops` と `busstops` の分岐（ODPT の `odpt:BusstopPole` の取得）、`BusStopFileSchema`、ログの `busstops_written` と `data_loaded.busStops`、出典の「東京都交通局 バス停情報」のリンク（credits.ts と i18n 3 言語の `{stops}`、README 3 言語）。
- 出典に残るのは ODPT の「バスロケーション情報」（リアルタイムの取得）・「バス関連情報」（GTFS、`public/data/toei-bus`）・「駅情報」（pois.json）。[データ・ソフトウェアの利用条件](licensing-decisions.md) の ODPT の行を直した。
- アセット台帳: `public/data` は台帳の外なので行は無い（`just check-assets` は変わらず合格）。

## PR F から回ってきたもの

| 項目                                             | 決めたこと                     |
| ------------------------------------------------ | ------------------------------ |
| 汎用の bus の方向指示器が常に光る                | 直した（下）                   |
| 始発で 120 s 待つバスの後ろの列                  | 直さない（下）                 |
| 左折の先 6〜20 m の標柱で曲がる前に止まる        | 直さない。原因と測った値を記録 |
| 自車を 90 s で見切った後のバスが横の車を擦りうる | 直さない（下）                 |

### 方向指示器（直した）

- `createVehicle` が警光灯と同じく `Indicator*` の材質の発光を 0 にする。bus.glb・トラック・バイク・警察車両の glb は方向指示器に強さ 1 の発光を持たせていて、交通の車がみな橙に光っていた。点けるのは都営バスの `BusBody` だけ（2.5 / 0、PR F のまま）。自車は carModel.ts で別。
- 都営バスに限らず全部の型にした。なぜ: 交通の車は合図を出さないので、点いたままの方向指示器はどの型でも誤り。bus だけにすると同じ不具合をトラックに残す。
- T1（feat/traffic-kerb-pass）も vehicleModels.ts を触る。変えたのは `createVehicle` の警光灯の行の直後の 4 行だけ。
- ヘッドレスで、汎用 bus の方向指示器が点いたフレームを数えた（下の結果）。

### 始発で 120 s 待つバスの後ろの列（直さない）

- 寄せたバスの後ろの車は寄せの大きさに関係なく同じ線で待つ（PR F の look() の直し、§3.5「同じ線で待つ」）。始発の 120 s 前から扉を開けて待つバスの後ろにも列ができる。
- 直さない理由: (1) 直すには、寄せて止まっているバスの横を後続車に抜かせることになる。それは T1 が作っている look() の kerbPass（旗と間隔で抜くかを決める）と同じ仕組みで、T1 の後にバスにも旗を立てるのが筋。G で look() を触ると T1 と重なる。(2) 退行ではない（PR E では車線の上で止まって塞いでいた）。(3) 始発の多くはターミナルでグラフでは通りの端だが、通りの途中の始発がどれだけあるかは数えていない。
- 代わりに考えたが採らなかった案: 始発で待つバスを出発の直前まで出さない。始発に止まっているバスが見えなくなり、時刻表どおりに出ていく姿が無くなる。

### 左折の先 6〜20 m の標柱（直さない）

- 原因（PR F の再レビューの読みのとおり）: 左折の先の標柱は角の内側、手前の道の終わりの横にある。`poleAhead` は鎖の道を手前から見て 25 m 以内の最初の道に射影するので、射影の足が手前の道の内側に落ち、曲がる前に止まる。`measure()` は進行方向の差だけなので doorOffM には出ない。
- 試した直し: 停留所の shape 上の距離がその道の `endM` より先で、標柱が次の道の方に近ければ次の道を採る（`poleAhead` の中だけ）。作り物の角（北へ 200 m → 西へ 200 m、車道 14 m）で、バスは確かに曲がった先の道に止まった。
- それでも採らなかった理由: 曲がった先で止まると、バスが車線に戻りきっていない。同じ作り物の角（2 本の道が折れ点で接するだけで、信号・交差点の形・曲がる経路を持たない。TrafficControl も null）で、停留所の無い所でも 10.5 m のバスは左折の後に中心線を越えて対向側へ最大 3.7 m 振れ、自分の車線に戻るのは曲がってから約 35〜40 m 先だった（標柱を 100 m 先に置いた回の、曲がった先の道の上での横の位置）。標柱 10・15・20 m 先で止めると、前扉と標柱の距離（地面の上）が 10.7・12.4・11.2 m、縁石からの間（kerbGapM）が 5.0・8.6・9.3 m で、中心線をまたいで斜めに止まった。直す前（曲がる前に止まる）は、同じ作り物で標柱 10・15・20 m 先のどれでも手前の道に、向きの差 1° で縁石から 0.32 m（寄せ 2.16 m）に止まり、前扉は標柱の足（角の手前、標柱から角を挟んで 10〜20 m）に来た（doorOffM 0.33〜0.52 m、直しを戻した後に測った）。悪い方を選ばないため、直しを戻した。
- 25 m より先の標柱は直す前から曲がった先の道に付くので、25・30 m でも同じ振れの中で止まる（同じ作り物で kerbGapM 5.5〜8 m）。左折の後の振れはこの PR の外（TrafficAI の大型車の曲がり方。下の「左折の後の振れ（pre_existing）」）。
- 直すなら: (1) 先に左折の後の大型車の振れを直すか（T1 の後の別の PR で直す予定、下）、(2) 標柱を次の道に付けたうえで、止まる点を「車体が曲がりきって車線に戻る所」（作り物では 40 m 先）より先へ延ばす（前扉は標柱を過ぎる）。
- テストに残したもの: 左折の手前 10・20 m の標柱は手前の道に止まり、前扉が標柱から地面の上で 4 m 以内（tests/transitBusStops.test.ts「a stop just before a left turn」）。次に直す人が、手前の標柱まで次の道へ渡さないための見張り。

### 左折の後の振れ（pre_existing、レビューの調べ、2026-12-05）

PR G のレビュー（Fable）が、上の 3.7 m の振れを車種と道幅を変えて調べた。[^review-g]

作り物の 90° の角（車道 14 m、1 台ずつ）で、中心線を越えた量:

| 車                                   | 中心線を越えた量                                    |
| ------------------------------------ | --------------------------------------------------- |
| BusPilot のバス                      | 3.69 m（車体の角 6.96 m、車線に戻るのは約 41 m 先） |
| 汎用の bus                           | 3.71 m                                              |
| 10t トラック                         | 4.20 m                                              |
| 汎用の乗用車                         | 1.02 m                                              |
| ホイールベースだけ 2.67 m にしたバス | 1.11 m                                              |

- ホイールベースで決まる。寄せ・BusPilot・速さには依らない。
- 車道 7.5 m で 2.65 m、20.5 m で 0.75 m。60° 以下の曲がりでは中心線を越えない。
- 実のグラフ（銀座）: 左折の交差点 2 か所でバスが 5.9 m（車体が対向側の縁石に届く）と 2.5 m 越えた。

原因:

- traffic-ai.ts の `drive`: pure pursuit の目標点が、手前の車線に沿ってノードまで進み、そこから次の車線の始まりへ跳ぶ。曲がる弧が無い。
- バスは次の車線の約 2 m 手前で初めて左へ切り始め、最小回転半径約 9 m で外へ膨らむ。
- コードは 5b4b75e（2026-10-05）から。
- 頻度の見積もり（推測）: shape に沿って 75° 以上の左折は約 4.4 km に 1 回。
- 第34条（左折はできる限り道路の左側端に沿って）に反する。
- ~~**T1 の後の別の PR で直す**: `aheadPose` に曲がる弧を入れる。~~ → 直した（下の訂正）。

#### 訂正: 曲がる弧で直した（fix/traffic-turn-arcs、2026-12-05）

[^turn-arcs]

- 上の原因の読みは正しかった。ただし直す場所は `aheadPose` ではなかった。`aheadPose` は cornerSpeed・bendSpeed が車線そのものの向きを読むのに使うので、そのままにした。
- 直したのは pure pursuit の目標点（`ahead`）と、車の居場所の基準（`pose`）。どちらも、曲がる道の上では src/world/trafficTurn.ts の弧の上の点を使う。
- 弧の作り方・速さ・確かめ方は [交差点の曲がり方](turn-paths.md) の「交通の車（TrafficAI）の曲がり方」に書いた。

作り物の角（1 台ずつ、信号なし）で中心線を越えた量（右折は交差点の外で数える）:

| 場所                  | 車     | 直す前  | 直した後 |
| --------------------- | ------ | ------- | -------- |
| 左折 90°・車道 14 m   | バス   | 3.69 m  | 0        |
| 左折 90°・車道 14 m   | 10t    | 4.22 m  | 0        |
| 左折 90°・車道 14 m   | 乗用車 | 1.02 m  | 0        |
| 左折 90°・車道 7.5 m  | バス   | 2.64 m  | 0        |
| 左折 90°・車道 7.5 m  | 10t    | 3.08 m  | 0        |
| 左折 90°・車道 20.5 m | バス   | 0.72 m  | 0        |
| 左折 90°・車道 20.5 m | 10t    | 1.37 m  | 0        |
| 左折 119°・車道 14 m  | バス   | 13.21 m | 0        |
| 左折 119°・車道 14 m  | 10t    | 14.18 m | 0        |

- 車道 7.5 m では、バスと 10t の車体が鋭い縁石の角を 0.79・1.27 m 削る（直す前は 2.13・2.91 m）。中心線を守る方を先にした。
- 交差点に入る速さ（中心が節点に最も近づいた時）: バス 4.86 → 4.17 m/s（15 km/h）。
- 実のグラフ（銀座四丁目の周りの 52 か所）の数は turn-paths.md にある。
  - 両方の道が 14 m 以上の 6 か所: バスは最大 2.48 → 0.04 m（初めの版は 0.18 m。レビュー後の直しの値）。
  - 7.5 m 以下の道が絡む所: まだ越える（下の「残っていること」）。
    - 2026-12-05 追記: 汎用の大型車は、幅員 2.5・4.3 m の道へは、先へ続く幅員 9 m 以上の出口が他に無いときしか入らなくなった（feat/traffic-heavy-routes）。BusPilot の都営バスは路線どおりに走るので、路線が狭い道を通る所では残る。[^heavy-routes]
- レビューの 5.9 m・2.5 m の 2 か所は、場所が記録に無いので特定できていない。52 か所の中に入っているかは分からない。
- 左折の先 6〜20 m の標柱（上）は、まだ見直していない。

### 自車を 90 s で見切った後（直さない）

- 止まった自車を 90 s 待った後、バスは普通の速さで出る。バスの look は中心より後ろに並ぶ車を拾わないので、寄せ 2.2 m では横の車と 0.01 m まで近づく（PR F のレビューの読み）。
- 直さない理由: ゆっくり出しても横へ出る道筋は変わらず、擦るかどうかは変わらない。直すなら「横に重なる車がいる間は出ない」だが、それは 90 s の上限（置いたままの自車でバスと後ろの列が永久に止まる、PR F のレビューの指摘）を取り消すことになる。横の車を拾う look の幅は T1 が触る所。接触したときの違反の帰属は確かめていない。

## PR G の結果

ヘッドレス（`just check-transit-buses http://localhost:5291/tokyo-od-game/`、この作業木の開発サーバー、2026-12-05 05:08〜05:15 JST、壁時計 412 s、ロードアベレージ 3 前後）: 3 段を 1 回通して **21 の検査すべて合格**（PR F の 18 に PR G の 3 を足した）。[^qa-g]

| 項目                             | 結果                                                                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 覆い（銀座四丁目の実のグラフ）   | 街路 2,008 本のうち都営の系統が載る 322 本（16 %）。近くの shape 67 本・辺 709。プレイ中に出会ったグラフ 2 つ（作り直しの前後）とも同じ数                                                                                                         |
| 覆いを作る時間（ページで 20 回） | 中央 0.7 ms、20 回の最初と最大 2.8 ms（覆いができた後の作り直し。下の訂正）                                                                                                                                                                       |
| 汎用 bus                         | 湧いた所で見た汎用 bus 4 台、そのうち都営の道に湧いたもの 0。方向指示器が点いたフレーム 0                                                                                                                                                         |
| PR E・F の検査                   | 出現 8 回・8 便、停車 3（doorOffM ±1.0 以内、shiftM 3・3・3、kerbGapM 0.50・2.44・1.14 m）、時間調整 1 回（60 s 打ち切り）、clock の上限超え 0、live で 9 台 → ODPT を塞いで 85 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0 |
| Y の渋滞（参考）                 | 停留所にいたフレーム 2,581 のうちバスの 80 m 以内で `standing >= 6` が 144（6 %、最大 6 台）。バスの後ろの列は最大 1 台                                                                                                                           |

- **最終のコード（レビューの nit を直した後）でもう一度**（2026-12-05 05:46〜05:53 JST、壁時計 411 s）: 3 段を通して 21 の検査すべて合格。出現 9 回、停車 3、汎用 bus 4 台（都営の道 0・方向指示器が点いたフレーム 0）、覆いの作り直しは中央 0.7 ms・最初と最大 2.7 ms、都営バスの走った 1,765 m のうち覆いの上 100 %、live で 9 台 → ODPT を塞いで 90 s で時刻表に戻り 8 台。
- 覆いが実の都営の道を覆えているか（汎用 bus の検査とは別の数え方）: preset だけをもう 1 回走らせ（05:19〜05:25 JST、14 の検査すべて合格、覆いの時間は中央 0.7 ms・最初 2.6 ms）、都営バスが走った距離のうち覆いが「載っている」とした街路の上だった割合を数えた。1,700 m のうち 100 %（`toeiOnRouteShare` 1.00、合否にはしていない）。銀座四丁目の 120 s・8 便の分だけで、上下分離の大通りや shape が 12 m を超えて外れる所（品川埠頭など）では見ていない。
- 4 台は少ない。銀座四丁目の周りの広い道（汎用 bus が湧く幅 9 m 以上）はほとんどが都営の道で、汎用 bus は横の道にしか湧かない。「都営の道に湧かない」が 4 台で合格したことは、配線が効いていることの弱い証拠にとどまる。湧かないことの強い証拠は単体テスト（配線しなければ同じ乱数で都営の道に湧く）。
- 覆いの時間は、設計書の見積もり（1 ms 未満）に中央では収まり、20 回の最初は 2.8 ms だった。作るのはグラフが替わるとき（約 300 m ごと）の 1 回だけで、そのフレームは道路網の差し替えで元々重いので、それでよいと判断した。
- **訂正（レビューの指摘、2026-12-05）**: 当初「最初の 1 回が 2.8 ms（2 回目の走らせ方で 2.6 ms）」を冷えた状態の値のように書いたが、ページで計ったのはプレイ中に覆いが 2 回作られた後の作り直しで、冷えた最初の 1 回ではない。冷えた最初の 1 回は測っておらず、Node の最初の 30 回の最大 4〜7 ms に近いと見るのが妥当。グラフごとに 1 回なので扱いは変えない。
- 負荷（`just measure-perf`）は測り直していない。足したのはグラフごとに 1 回の覆いと、湧く bus 1 台ごとの Set の引き 1 回だけ。

## PR G: 設計から変えた所

- `noGenericBus` の配線は設計書どおり main.ts の 1 行。覆いは Transit が持つ（設計書は置き場所を決めていない）。
- 高速道路の区間は覆いに入れない（設計書に無い）。
- 方向指示器は bus だけでなく createVehicle の全部の型で消した。
- 左折の先の標柱は直さず記録した（上）。

# 都営バスの作業（PR A〜G）の最終状態（2026-12-05）

設計書 §5 の 7 本はすべて入った（G はこの作業木、未コミット）。

| PR  | 中身                                                                             | 文書                                               |
| --- | -------------------------------------------------------------------------------- | -------------------------------------------------- |
| A   | GTFS から `public/data/toei-bus` を焼くビルド、スキーマ、出典                    | [都営バス GTFS](toei-bus-gtfs.md)                  |
| B   | 暦・時刻表の位置・バス時計・リアルタイムの結合・台帳（src/transit/ の純関数）    | この文書の前半                                     |
| C   | shape を街路網に照合する照合器と合格線（橋渡し込み 96.0 %）                      | [経路の照合](transit-route-match.md)               |
| D   | TrafficAI の操縦役フック（CarPilot・adopt・release・`noGenericBus`）と後部の間隔 | [時刻による交通量](traffic-volume-by-hour.md) ほか |
| E   | 近くの便を TrafficAI の車として走らせる配線、出現と退場、停留所で止まる          | 「PR E」の節                                       |
| F   | 停留所での停車（寄せ・扉・合図・時間調整・始発と終点・第31条の2）                | 「PR F」の節                                       |
| G   | 汎用 bus の区間除外の配線、busstops.json の削除、方向指示器                      | 「PR G」の節                                       |

いまの振る舞い:

- 時刻表（同梱 feed 20261204_030818）とリアル時刻での ODPT のリアルタイムで、約 800 便の位置を 1 秒ごとに出す。プレイヤーの近く（450 m 以内、画質で 3 / 7 / 10 台）の便だけが道路を走る。遠くの便はミニマップと HUD にだけ出る。
- 都営の系統が載る街路には汎用の bus が湧かない。都営の網の無い所（世田谷・目黒・大田の大部分）では汎用の bus がこれまでどおり湧く。

残っていること（どれも未対応として記録済み）:

- ~~左折の後の大型車の振れ（中心線を越えて 2.5〜5.9 m、第34条に反する、pre_existing）。T1 の後の別の PR で `aheadPose` に曲がる弧を入れて直す。~~
  - 2026-12-05 訂正: fix/traffic-turn-arcs で曲がる弧を入れた（上の「訂正: 曲がる弧で直した」）。
  - 残るのは 7.5 m 以下の道が絡む左折。実のグラフでバスの中央値 2.48 → 0.59 m、最大 12.16 → 10.46 m（頭打ちの無い数え方、2026-12-05 訂正）。大型車の右折は、14 m 未満の道では弧を作らず今までどおり。
  - 2026-12-05 追記（feat/traffic-heavy-routes）: その根（汎用の大型車が幅員 2.5・4.3 m の道を選べたこと）を直した。弧の後の 0.3 m を超える悪化のうち大型車の 23 件中 22 件（2.5 m が絡む 14・4.3 m が絡む 8）は、汎用交通の道選びからは届かない。[^heavy-routes]
    - 残るもの: BusPilot の実の路線（操縦役が道を選ぶ）、先へ続く幅員 9 m 以上の出口が無い所で大型車が 9 m 未満へ入る分（銀座の歩きで本の 6.7 %。9 m 以上の出口が先の道の無い切れ端だけの所を含む）、10t の車道 7.5 m どうしの左折 1 件（0 → 0.63 m）、乗用車の 7 件（右折で越えた量 最大 2.92 m、弧を止めると車道から出た量が戻る交換なので直さない）、場所の分からないレビューの 5.9 m・2.5 m の 2 か所。
  - 左折の先 6〜20 m の標柱で曲がる前に止まる件（上の「左折の先 6〜20 m の標柱」）は、これから見直す。
- 始発で 120 s 待つバス・終点で止まり続けるバスの後ろの列（T1 の kerbPass の後にバスへ旗を立てるのが筋）。
- 自車を 90 s で見切った後の横の車との接触（look の幅は T1 の範囲）。
- LED の行先は架空のまま（利用者の決定）。停留所の標識柱のモデル、プレイヤーの発進妨害・第44条の駐停車の判定は任意で未着手。
- 実の ODPT feed での走り、銀座四丁目以外の場所、上限まで出た状態の負荷は見ていない（下の「確かめていないこと」）。

# 確かめていないこと

- ブラウザでの台帳の負荷（Node で 1 回 2〜5 ms を測っただけ）。
- 端末の時計がずれているときの鮮度の判定（リアル時刻のバス時計は端末の時計、`dc:date` は ODPT の時計）。数分ずれると `feed_stale` で時刻表に落ちる。PR E のヘッドレスはページの時計をずらし、feed もその時計で作ったので、ずれの影響は見ていない。
- `CLOCK_JUMP_MS` 30 s、`REASSIGN_M` 600 m、`SPAWN_GAP_M` 300 m は設計書の仮定のまま（30 s はこの PR の仮定）。
- 祝日の規則が当たらない日（calendar_dates があるが一部の系統だけを変える祝日）の扱い。今の feed では祝日の calendar_dates は全面の入れ替えだけ。
- 波01 のトンネルで基準位置が 94 km/h になる所を、PR E の操縦がどう追うか。 PR E では見ていない（銀座四丁目に波01 は通らない）。遅れとして制限速度で追うはず。
- calendar_dates が切れた後（feed 20261204 では 2027-02-01 より後）の年末年始。今の feed では 12/29〜1/3 に 16〜17 件の入れ替えがあり、calendar_dates が無くなると元日（祝日なので日曜）以外の 12/29〜1/3 は平日・土曜のダイヤになる。feed を作り直せば calendar_dates が先へ延びる。
- ~~`src/world/transit.ts` は `Date.now()` を 2 か所読む~~（PR E で消し、`WALL_READS` の許可を外した）。
- PR E: 実の ODPT feed でバスを走らせたこと（夜中に作業したので、実の feed は空。ヘッドレスは時刻表から作った feed）。
- PR E: 見失い・橋渡しを道路の上で通ったこと（銀座四丁目の 120 s では 0 回）。出現の 300 m の先読みで候補がどれだけ落ちるかも数えていない。
- PR E: 銀座四丁目以外（渋谷・王子など台数の多い所、shape の外れの多い品川埠頭）での走り。setGraph の広げた許容で別の道に付くかは、グラフを 1 回作り直した 1 か所でしか見ていない。
- ~~PR E: 停車中のバスの後ろに並んだ車で Y の渋滞（main.ts の `standing >= 6`）が誤って出ないか（目で見ていない）。~~ PR F のヘッドレスで数えた（「PR F の結果」: 停車中のバスの 80 m 以内で 4 % のフレーム、最大 6 台）。目では見ていない。
- PR F: 頭打ちでない寄せ（片側 1〜2 車線の道）を道路の上で見ていない。銀座四丁目の停車は 3 回とも 3 m で頭打ちだった。左側面 0.2〜0.8 m はテスト（作り物の道）だけ。
- PR F: 発進の保護を、実際に自車を走らせて見ていない（テストの自車は作り物の点）。自動運転の自車は変えていない。
- PR F: 通りの途中の始発で 120 s 扉を開けて待つバスの後ろにできる列。ターミナル以外の始発がどれだけあるかは数えていない。
- PR F: `queued` の 90 s（前に都営バスがいないとき）が信号待ちで出ないか（ゲームの信号の最長の赤 60 s より長くしたが、道路の上では見ていない）。片側 1 車線の道でバスの look の帯が縁石側の路上駐車を拾って止まる件も、道路の上では見ていない。
- PR F: 停車中に退場したバス（見えない所の `cap`・`replaced`・`out_of_sight`）は `transit_bus_stop` を書かない。何件あるかは数えていない。
- ~~PR F: 汎用の bus（交通の乱数で出るもの）の方向指示器は今も常に光っている。~~（PR G で直した。ヘッドレスで汎用 bus 4 台の点いたフレーム 0）
- PR G: 汎用 bus が都営の道に湧かないことを道路の上で見たのは銀座四丁目の preset の 120 s だけ（汎用 bus 4 台）。都営の網の無い所（世田谷など）で汎用 bus が今までどおり湧くことはテストの作り物の網でだけ確かめた。
- PR G のレビュー: 73507-1 が銀座で幅 2.5〜4.3 m・長さ 5〜15 m の区間で折り返し、道から約 20 m 外れた輪を描いた（未確認、原因は調べていない）。
- pre_existing: リプレイでは都営バスの合図と扉を再生しない。
- PR E: 負荷の基準が 1 本だけ。出ていた都営バスは 2〜5 台で、上限（交通 many で 10）まで出た状態の負荷は測っていない。

[^design]: 設計書

[^code]: PR B のコード

[^feed]: ODPT リアルタイムの実データ 2 回

[^bundled]: 同梱データの集計

[^tests]: テスト

[^design-e]: 設計書（PR E）

[^code-e]: PR E のコード

[^tests-e]: PR E のテスト

[^qa-e]: PR E のヘッドレス

[^perf-e]: 銀座四丁目の負荷

[^design-f]: 設計書（PR F）

[^code-f]: PR F のコード

[^tests-f]: PR F のテスト

[^qa-f]: PR F のヘッドレス

[^egov]: 道路交通法の条文

[^design-g]: 設計書（PR G）

[^code-g]: PR G のコード

[^tests-g]: PR G のテスト

[^perf-g]: 覆いの計時（Node）

[^qa-g]: PR G のヘッドレス

[^review-g]: PR G のレビュー

[^heavy-routes]: 大型車の道の選び方（turn-paths.md「大型車の道の選び方（根の直し）」）
