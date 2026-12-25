---
type: Reference
title: 時刻による交通量と大型車の比率（道路交通センサスの時間帯係数で、交通 AI の台数と車種を変える）
description: 交通 AI の台数は画質の上限（10/22/34 台）まで昼も夜も湧き、車種も定数だった。国交省の道路交通センサス（令和3年度・東京都）から 23 区の一般道で 24 時間観測した 76 区間の平日の時間帯係数（17時台 = 1、深夜 0.26〜0.33）と大型車比率（10〜36 %）を集計し、目標台数を round(上限 × 係数)、幅 9 m 以上の道路の大型車の確率をその時刻の比率にした（bus は 6 % のまま・0〜5 時台は 0、残りをトラック）。集計の手順と数値、12 時間観測を混ぜない理由、幹線に偏った 76 区間を全道路に当てる仮定、交通量と密度の仮定、休日が未対応なこと、バスの運行時間の根拠、目標を超えたときの減らし方、操縦役つきの車（adopt）を数えず消さないこと、性能計測は ?traffic=full で満車のまま測ること、再現の手順とヘッドレスでの確かめ。
tags: [roads, opendata, licensing, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-04T00:01:00Z }
verified:
  - {
      by: "process:drive-tests checkStreetDemand・ctest volume-rules（Mac 版の表と式）",
      at: 2026-12-25T08:34:00Z,
    }
  - { by: process:vitest, at: 2026-12-04T00:01:00Z }
  - { by: process:vitest, at: 2026-12-02T23:45:00Z }
  - { by: process:headless-chrome, at: 2026-12-02T23:42:00Z }
  - { by: process:make-traffic-volume, at: 2026-12-02T23:41:00Z }
  - { by: process:count-bus-hours, at: 2026-12-02T23:41:00Z }
sources:
  - id: census
    resource: https://www.mlit.go.jp/road/census/r3/index.html の data/csv/kasyo13.csv（箇所別基本表、SHA-256 37c41661cf92ee0f9964138694f43c5764f237dc061262f6457bbb6dd3e30c85）と data/csv/zkntrf13.csv（時間帯別交通量表、SHA-256 e3ea70d997c307a190ee790ca7b5f2b52346c7917c40e3a3a5b663cfad5db5e3）。Shift_JIS、last-modified 2024-09-12。2026-12-03 に取り直して SHA-256 が手元の写しと一致
    title: 令和3年度 全国道路・街路交通情勢調査（道路交通センサス）一般交通量調査 東京都
    author: 国土交通省
    last_modified: 2024-09-12T10:37:12Z
  - id: census-report
    resource: 同ページの kasyorep.pdf（調査の方法、車種区分）と zkntrfFormat.xlsx（列の定義、車種区分 1 小型車・2 大型車）
    title: 箇所別基本表の説明と時間帯別交通量表の様式
    author: 国土交通省
  - id: mlit-terms
    resource: https://www.mlit.go.jp/link.html（国土交通省ウェブサイトの利用規約。公共データ利用規約 1.0、出典の記載例は URL を含み、加工したときは「を加工して作成」。レビュー担当が 2026-12-03 に確認、別紙の例外一覧は未読。実装の担当は接続を切られて読めていない）
    title: 国土交通省ウェブサイトの利用規約
  - id: script
    resource: scripts/traffic-volume.ts（just make-traffic-volume）と生成物 src/world/trafficVolumeTable.ts。2026-12-03 に CENSUS_DIR=.qa/realism-data/census で実行し、traffic_volume_written（sections 76、sections12h 327、peakHour 17、minVolume 0.26、minVolumeMixed12h 0.07）。表は試作 .qa/realism-scripts/census_profile.py の「一般道すべて n=76」の出力と全 48 値が一致し、試作は 76 区間の内訳を 一般国道 61・主要地方道 15 と出した。CENSUS_DIR なしでも .cache/census-r3 への取得・SHA-256 の照合を通って同じ表が出た
    title: 集計スクリプトと出力
    author: claude-opus-5-5
  - id: gtfs
    resource: scripts/bus-hours.ts（just count-bus-hours）の bus_hours_counted。都営バス GTFS（ODPT の公開 API の ToeiBus-GTFS.zip）の feed_version 20261202_030911（SHA-256 c6885c87…、GTFS_ZIP=.qa/realism-data/gtfs/bus.zip）と 20261203_030901（同日に取得、SHA-256 094f11ed…）で、どちらも平日サービス 20 個・便 15,046 本・始発 05:02・終着 23:39、時台ごとの数も同じ（2026-12-03）
    title: 都営バスの平日の運行時間
    author: claude-opus-5-5
  - id: tests
    resource: tests/trafficVolume.test.ts（19 件：表の範囲、分の補間と日付またぎ、ms からの JST の時、深夜の目標が上限の 2〜3.5 割、時計なしで旧来と同じ車種、6:00 からの bus 6 %・残りを 4:4、10・12・17 時の bus が同じ 6 %、0〜5 時台の bus 0、spawn の乱数での大型の割合が表から 0.5 ポイント以内、9 m 未満の大型 0、TrafficAI の減らし方 6 件（200 m 以内の見えない車を消さない・placeCar の車を消さないを含む。TRIM_MIN_M を 150 にする・placed の除外を外すと、それぞれのテストが落ちることを確かめた））、tests/log.test.ts の 4 イベントの見本
    title: 振る舞いのテスト
    author: claude-opus-5-5
  - id: pilot-tests
    resource: tests/trafficPilot.test.ts（操縦役のフック。スタブの操縦役で、決めた経路・乱数を引かない・haltAhead と赤で止まる・巡航・数えない・消さない・退場と折り返しをしない・release（操縦役の呼び出しの中からも）・寄せたまま setGraph・noGenericBus）
    title: 操縦役のフックのテスト
    author: claude-opus-5-5
  - id: headless
    resource: scripts/qa/traffic-hour.ts（just measure-traffic-hour）を worktree の開発サーバーで。`?seed=1&time=day|night&weather=clear` で 3 秒おきに `__game.traffic.count()`・`targetCount()`・車種を読み、`--jump 3` で `env.startNextDay(3)`、続けて `startNextDay(17)`。画質の上限 34 台、自車は止まったまま、M2 Max・負荷平均 3〜4（2026-12-03T08:06〜08:43 JST、最初の 2 回は同じ手順の scratchpad 版）
    title: ヘッドレスでの台数の確かめ
    author: claude-opus-5-5
  - id: audit
    resource: 依頼元のリアリティ監査（2026-12-02〜03、.qa/realism-*。1 本目は交通、2 本目は歩行者）
    title: 交通と歩行者の監査
---

# 変える前

- 交通 AI（src/world/traffic-ai.ts）は `MAX_CARS = QUALITY.maxAiCars`（画質の「少ない・普通・多い」で 10 / 22 / 34 台）まで常に湧いていた。時刻・曜日・天気は見ていない。監査のヘッドレスの計測で、昼も夜も 33〜34 台に張り付いていた。[^audit]
- 車種は定数。幅 9 m 以上の道路で bus 6 %・truck10t 4 %・truck8t 4 %（大型 14 %）、motorbike 8 %。9 m 未満は大型 0 %・motorbike 22 %。残りの普通車の 40 % がタクシー。

# 集計の手順

`just make-traffic-volume`（scripts/traffic-volume.ts）が CSV 2 本を `.cache/census-r3` に取得して SHA-256 を照合し（`CENSUS_DIR=<dir>` で手元の写し）、`src/world/trafficVolumeTable.ts` を書いて oxfmt で整える。[^script]

1. 箇所別基本表 kasyo13.csv の 市区町村コード 13101〜13123（23 区）の行から、区間のキー（交通量／都道府県指定市コード、交通量／調査単位区間番号）と 道路種別・自動車専用道路の別 を取る。1 区間が複数行のときは 23 区の最初の行。列は名前の完全一致で引く（「平成２７年度／交通量／…」「旅行速度／…」の似た列がある）。
2. 時間帯別交通量表 zkntrf13.csv の先頭 2 列で結合し、「１２・２４時間観測の別」が 2（24 時間観測）の行だけを使う。
3. 自動車専用道路（道路種別 1・2、または自動車専用道路の別 = 1）を除く。
4. 時台の列（7時台 … 23時台、翌 0時台 … 6時台）を時刻に直し、上り・下りと小型・大型を区間ごとに足す。全時台 0 の区間は捨てる。
5. 全区間を足し合わせ（区間ごとの形の平均ではない）、時刻ごとの合計をピークで割る。大型車比率は時刻ごとの大型 ÷ 合計。

# 結果（23 区の一般道、24 時間観測 76 区間、平日。ピーク = 17時台）

| 時     | 0    | 1    | 2    | 3    | 4    | 5    | 6    | 7    | 8    | 9    | 10   | 11   | 12   | 13   | 14   | 15   | 16   | 17   | 18   | 19   | 20   | 21   | 22   | 23   |
| ------ | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- | ---- |
| 係数   | 0.33 | 0.31 | 0.27 | 0.26 | 0.32 | 0.54 | 0.85 | 0.96 | 0.96 | 0.96 | 0.96 | 0.94 | 0.91 | 0.92 | 0.95 | 0.96 | 0.97 | 1.00 | 0.96 | 0.81 | 0.65 | 0.55 | 0.45 | 0.37 |
| 大型 % | 17   | 19   | 24   | 31   | 36   | 32   | 24   | 20   | 19   | 23   | 24   | 23   | 21   | 20   | 19   | 17   | 15   | 11   | 10   | 10   | 11   | 12   | 13   | 15   |

係数は小数 2 桁、大型 % は整数に丸めて表に入れた。[^census] [^script]

# 24 時間観測の区間だけを使う理由

12 時間観測の区間（23 区の一般道で 327 区間）は 7〜19 時しか数えておらず、夜の列は 0 になる。混ぜると昼の合計だけが増えて、夜の係数が落ちる。[^script]

| 集計の範囲                                 | 最小（3時台） | 19時台 |
| ------------------------------------------ | ------------- | ------ |
| 24 時間観測 76 区間（採用）                | 0.26          | 0.81   |
| 12 時間観測 327 区間も混ぜる               | 0.07          | 0.23   |
| さらに観測しなかった（推定の）区間も混ぜる | 0.05          | 0.15   |

依頼文の「夜が 0.05 まで落ちる」は 3 行目にあたる。スクリプトのログ `minVolumeMixed12h` は 2 行目（0.07）を出す。

# 時刻から台数と車種へ（src/world/trafficVolume.ts）

- 時刻はゲーム時計（main.ts で `traffic.clock = () => env.nowMs()`）を JST の時（分まで）にして読む。各時の値を h:00 に置いて分単位で線形補間し（2:30 は 2時台と 3時台の中間）、23:30 は翌 0時台との中間。表を読み直すのは分が変わったときだけ（毎フレームは ms の数を 1 つ読むだけで Date を作らない）。
- 目標台数 = `round(上限 × 係数)`。上限そのものは上げない。上限 34 で深夜 9〜11 台、22 で 6〜7 台、10 で 3 台。
- 幅 9 m 以上の道路で、bus + truck10t + truck8t の合計確率 = その時刻の大型車比率。bus は従来の 6 %（大型の比率を超えない）、残りを 10t と 8t に半分ずつ（4 : 4）。motorbike は 8 % のまま。9 m 未満は大型 0 %・motorbike 22 % のまま（センサスの対象は幹線で、細街路は範囲外）。
- 0:00〜5:59 は bus を 0 にし、その分もトラックに回す（大型の合計は表のまま）。
- 乱数は spawn() の serial（32 bit の LCG、`nextSpawnSerial`）のまま。`kindRoll` は整数部が従来の `(serial >>> 4) % 100`、小数部に上位のビットから 0.01 刻みを足す。従来の整数の閾値では小数部が結果を変えないので、時計の無い TrafficAI（テスト・道具・`?traffic=full`）は前と同じ serial で同じ車種を引く（50,000 serial で一致をテスト）。[^tests]
- 時計が無いとき（`clock = null`）は上限と従来の配分のまま。

## bus を大型の一定の割合にしなかった理由（レビューで直した）

最初の実装は bus = 大型 × 6/14（内訳 6 : 4 : 4 を保つ）だった。大型の比率の曲線はトラックの形（4時台 36 %、17〜20時台 10〜11 %）なので、bus がそれに連動して 10 時に 10.3 %（従来の 6 % を超える）、12 時に 8.2 %、17 時に 4.7 % になった。都営バスの走っている便は 12時台 1,316 本 < 17時台 1,623 本で、向きが逆だった。[^gtfs] 7〜18時台の便数は 1,316〜2,134 本でおおむね平らなので、bus は従来の 6 % に固定し、大型の比率の変化はトラックが受け持つ形に変えた。

## 前提と仮定

- **区間の偏り**: 76 区間の内訳は 一般国道（道路種別 3）61、主要地方道（4）15、一般都道（6）0、市区道 0 で、幹線に偏っている。[^script] この幹線の時間帯の形を、ゲームの全道路の台数（細街路を含む）にそのまま当てている。細街路の夜の減り方が幹線と同じかは分からない。
- **交通量と密度**: センサスは交通量（1 時間に地点を通る台数）、湧かせているのは道路上の台数（密度）。密度 = 交通量 ÷ 速度で、夜は速度が上がるので、実際の夜の密度は係数よりさらに低いはず。今回は係数をそのまま密度の比に使う。
- **大型車の分母**: センサスの「自動車類」は小型車（乗用車・小型貨物車）と大型車（バス・普通貨物車・特種車）で、二輪車を数えない。[^census-report] 厳密には大型の比率は四輪の中での比率だが、ゲームでは motorbike（8 %）も含めた全体の確率にそのまま当てた。差は最大で 36 % × 0.08 ≒ 2.9 ポイント（4時台）。
- 大型車にはダンプなどの特種車も入るが、ゲームの大型は路線バスと 10t・8t のトラックだけなので、特種車の分もトラックが受け持つ。

## バスの運行時間の根拠

`just count-bus-hours`（scripts/bus-hours.ts）で、都営バスの平日（calendar.txt の monday = 1 のサービス 20 個）の便 15,046 本について、stop_times.txt の最初と最後の時刻を数えた。[^gtfs]

- 始発は 05:02 が最も早い。0〜4時台に走っている便は 0 本、5時台は 22 本（8時台の 2,134 本の約 1 %）。
- 終着は 23:39 が最も遅い。23時台に走っている便は 26 本（同じく約 1 %）。
- 時台ごとの走っている便: 5 時 22、6 時 819、7 時 1,878、8 時 2,134、12 時 1,316、17 時 1,623、20 時 956、22 時 405、23 時 26。

5時台の 22 本は 0 とみなし、0〜5 時台を bus 0 にした。23時台は 6 % の bus を引く（実際の 1 % より多い。未対応）。

# 目標を超えたときの減らし方（traffic-ai.ts trimToTarget）

目標を超えている間、1 フレームに 1 台、カメラの視界の外で focus（自車・タクシー・歩く人）から 200 m より遠い車のうち最も遠いものを消す。`placeCar`（QA のフック）で置いた車と、まだ車線に置かれていない車は消さない。見えている車・200 m 以内の車は消さない（視界の判定はカメラの視錐台で、建物の陰は「見えている」側に数える）。位置は前のフレームに描いた位置（`object.position`）で見る（車線上の今の点 pose() を全車ぶん計算し直さない）。

自然に消えるのを待つ（視界の外で 450 m より遠く）方式にしなかった理由: 自車が止まっているか同じ区画を回っていると、車は数分 450 m の内に留まる。時計は 60 倍（GAME_TIME_SCALE）で 1 時間が実時間 1 分、17 時から 23 時の 1.00 → 0.37 は実時間 6 分で、待つ方式では追いつかない。すでに走っている車はその時刻でも走り続ける（深夜 0 時に出ていたバスは消えるまで走る）。時計が止めるのは新しく湧く分だけ。

## 操縦役つきの車は数えない（2026-12-04 追記）

`TrafficAI.adopt()` で載せた操縦役（`CarPilot`）つきの車（都営バスの時刻表のバス、PR E で配線）は、目標台数に数えず、`trimToTarget` でも消さない。数えるのは `genericCount()`（操縦役の無い車）で、`spawn()` の湧く条件・`trimToTarget` の超過の判定・`traffic_target_changed` の `cars` がこれを使う。`count()` は操縦役つきも含む全車のまま（`scripts/qa/traffic-hour.ts` の `cars` もそう。バスが出ると目標より多く見える）。2026-12-05（PR T1）: 目標と比べる数として `counts(): { all, generic, adopted }` を足した（`generic` が `genericCount()`）。車道の自転車も操縦役つきの車なので `adopted` に入る。traffic-hour.ts を `generic` に替えるのは PR B1。 → 2026-12-05（PR B1）: traffic-hour.ts の `cars` は `counts().generic` になり、`adopted`（都営バスと車道の自転車）を別に書く（`traffic_hour_sampled`）。

- 操縦役つきの車は持ち主が出し入れする（`release()`、または `setGraph` で道が見つからず `alive = false`）。`update()` の退場（600 m・450 m で見えない・行き止まり）も、行き止まりの 25 s 後の折り返しもしない。
- 湧かせ方の乱数（`nextSpawnSerial` の列と 1 回の試行で引く数）は変えない。`adopt()` は湧かせ方の乱数を進めず、操縦役つきの車は道を選ぶときに自分の乱数も引かない（`pilot.next()`）。`noGenericBus(seg)` が真の道路では、引いた bus を同じ乱数のまま普通の車（タクシーか乗用車、色も同じビット）にする（null で今のまま。PR G で main.ts が `transit.carriesRoute`（src/transit/routeCover.ts、都営の系統が載る街路）につないだ。[都営バス](transit-buses.md) の「PR G」）。
- `release()` を操縦役の呼び出しの中（`update()` の最中）から呼ぶと、その `update()` の終わりに外す（それまで `alive` は真）。すぐ外すと、走らせている途中の車に体を作り直して残し、他の車を外すと添字がずれるため。`next()` の null は覚えない（行き止まりの車は 1 フレームに 4 回ほど聞き直す）。重い操縦役は自分で覚える。
- **まだ**: 寄せ（`shiftAt`）は look の線（`lanePath`）に足さない。look が拾うのは車線から横 2.2 m 以内なので、2.2 m 以上寄せたバスは後ろの車に見えず、後ろの車は横を通り過ぎる（レビューでの計測: 寄せ 2.1 m では 2.50 m 空けて待ち、2.3 m・3 m では拾わない）。停留所の寄せと後ろの車の待ち方（第31条の2）を入れる PR F で直す。
- 確かめ: tests/trafficPilot.test.ts（操縦役はスタブ）。[^pilot-tests]9 本の道で、バスを 1 台載せても湧かせ方の乱数の最後の値と普通の車の台数が載せないときと同じ、目標 + 1 台になる。3:00 に目標を下げても、最も遠い見えない車であるバスは消えない。`noGenericBus` は 20 通りの乱数の始まりで、bus の位置だけが普通の車に替わり、他の車種と乱数の最後の値は同じ。設計は .qa/realism-design/toei-bus-gtfs.md §3.3。

# 性能・メモリの計測は満車のまま（?traffic=full）

`?traffic=full` を付けると、`traffic.clock` を null にして、どの時刻でも上限と従来の配分のまま走る（main.ts）。性能・メモリの計測スクリプトはこれを付ける: scripts/qa/perf.mjs・perf-road-streaming.mjs・perf-road-worker.mjs・perf-signal-network.mjs・perf-fixed-scene.mjs・perf-scene-matrices.mjs・perf-deck.ts・perf-buildings.ts・frame-attribution.ts・memory-plain.ts・memory-tiles.ts・memory-buildings.ts・shader-prebuild.ts・timeline-buildings.ts。

理由: 多くは `time=night` に固定されていて、夜は 21:30 に始まる。目標は上限の 0.50 で、60 倍の時計で 90 秒後には 0.37 まで下がる。性能の基準値（[性能の基準値](perf-baseline.md) や各性能 PR の判定線）は満車で測った値なので、付けないと軽く出て、他の変更の悪化を隠す。`time=day` も 11:44 ごろに始まって 0.91〜0.94 で、満車ではない（上限 34 で 31 台）。

ヘッドレスで `?traffic=full&time=night` は 21:44〜21:53 の間、目標・実数とも 34 台のままだった。[^headless]

自動運転の走行（drive-deck.ts・street-drive.ts・views.ts など）には付けていない。合否の判定はその時刻の台数で行われる。

2026-12-03 追記: `?traffic=full` では歩行者も旧来の式（常住の密度だけ、時刻と天気を見ない）のままで、目標が下がったときの減らし方（trimToCrowd）も止める（[時刻による歩行者の人数](crowd-by-hour.md)）。

# 再現の手順

- 表: `just make-traffic-volume`（`CENSUS_DIR=<dir>` で手元の CSV）。表が変われば `git diff src/world/trafficVolumeTable.ts` に出る。
- バスの運行時間: `just count-bus-hours`（`GTFS_ZIP=<zip>` で手元の feed）。1 行の `bus_hours_counted` に feed_version・SHA-256・時台ごとの始発便数（starts）と走っている便数（running）が出る。feed は時刻表の改正で変わるので固定していない。
- ヘッドレスでの台数: `just serve-dev` を起動し、`just measure-traffic-hour day 45 3`（時刻の preset・秒数・跳ぶ時刻）。`traffic_hour_sampled` を 3 秒ごとに出し、`.qa/traffic-hour/<time>[-jump<h>].json` に書く。`base` に `?traffic=full` を付けると満車のままかを確かめられる。

# 確かめたこと

- vitest: tests/trafficVolume.test.ts 19 件。[^tests]
  - TrafficAI で（上限 34、9 本の 720 m の道）: 時計なしで上限まで湧く。3:00 にすると目標 9、全部見えている間は 1 台も消えない。見えていなければ 150 m 以内の車を残したまま目標まで減る。見えない車が 200 m 以内だけ（遠い車は見えている）なら 1 台も消えない。placeCar の車だけが見えないなら、目標を超えたままでもそれを消さない。17:00 にすると上限まで戻る。
- ヘッドレス（上限 34、自車は止まったまま）[^headless]
  - `?time=day`（11:44〜12:26）: 目標・実数とも 31 台。
  - `?time=night`（21:44〜22:23）: 目標・実数とも 16 → 15 → 14 台。
  - day のあと 3:00 に跳ぶ: 目標 9 に対し、3 秒後に 30 → 11 台。1 回目（pose() で判定していた版）は 12 秒後に 10 台で、3:21 に目標が 10 に上がるまで 1 台の超過が続き、3:00 の時点で走っていたバス 1 台が残った。2 回目（object.position で判定する今の版）は 11 台のまま、3:27 に 10 台（目標 10）になった。残った車は 200 m 以内か視界の中。
  - 続けて 17:00 に跳ぶ: 3 秒後に 11 → 34 台。
  - ログ `traffic_target_changed` が目標の変わるたびに 1 行（夜の 40 秒で 4 行）。
- 時計の 60 倍への追従: 夕方から夜の目標の下がり方は実時間 1 分に 3〜5 台で、1 フレーム 1 台の減らし方で十分に追いつく。増える方も spawn() が 1 フレーム 4 回試すので 3 秒以内に埋まった。追いつかないのは、自車が止まっていて 200 m より遠い見えない車が尽きたときだけ（目標より 1〜数台多いまま、自然に消えるのを待つ）。

# Mac 版（native/）

2026-12-25、表と式だけを入れた（13-B1）。**街の車の数と車種はまだ変わらない**（Traffic は読んでいない。台数は 13-B2、車種は 13-B3）。

- 表は [VolumeRules.cmake](../native/VolumeRules.cmake) が構成時に `trafficVolumeTable.ts` と `trafficVolume.ts` から読み、`VolumeRules.hpp`（`tokyo::rules::volume`）に書く。24 個でない表、式で書かれた値（`4.5 * 2` など）は構成を止める（`ctest -R volume-rules`）。
- 式は [StreetDemand.hpp](../native/src/StreetDemand.hpp)（`tokyo::volume`）に Web と同じ名前で置いた: `volumeAtHour`・`heavyPctAt`・`targetCars`・`wideMixAt`・`kindRoll`・`pickKind`。ほかの規則の表は float だが、ここは double。人数と台数は `Math.round` と同じ丸めで整数にするので、float では境目（x.5）が別の側に落ちうる。
- **double だけでは Web と同じ整数にならない**（2026-12-25 訂正。最初は「double にしたので境目が Web と同じ側に落ちる」と書いていた）。食い違いの原因は 2 つあった。
  - clang の既定（`-ffp-contract=on`）は、1 つの式の中の「積 + 積」を FMA（丸めが 1 回）にまとめる。JavaScript は 2 回丸めるので `hourlyAt` の最後の 1 ビットがずれ、上限 10 台の 18:44 に Mac は 9 台、Web は 8 台になっていた。`hourlyAt`・`crowdBase`・`blendedBase` の中だけ `#pragma clang fp contract(off)` で止めた。同じ形の式を足すときはここにも要る。
  - `floor(x + 0.5)` は `Math.round` と同じではない。0.5 のすぐ下（0.49999999999999994）は足し算で 1.0 に丸まる。5:45 の歩道の自転車の上限（crowdScale 0.5）が Mac 1 台・Web 0 台になっていた。`wholeOf` は `floor` を先に取り、残りを 0.5 と比べる。
- `jstHourOfMs` は移していない。Mac の時刻は `Game::moment()`（[Mac 版のゲームの時計と日付](mac-game-clock.md)）が日本時間で返す。
- 遠くの車の光（[夜に遠くを流れる車の光](far-lights.md)）は同じ表を別に読んで float で補間していた。表も補間も `tokyo::volume` に一本化した。毎時ちょうどは同じ値、間の分は float の最後の桁（1e-7 ほど）だけ変わりうる。
- 台数の上限をどうするか（Mac の今の上限のままか、Web の `device.ts` TRAFFIC の台数か）は 13-B2 で決めて書く。
- 出典・ライセンスの画面に、国土交通省・東京都・警視庁と e-Stat の行を足した。文は ja.ts と credits.ts から読む（[VolumeCredits.cmake](../native/VolumeCredits.cmake)）。1 行に収まる所で区切り、幅は drive-tests が測る。`credits.census.use`・`credits.daytime.use` の「…を決めるのに使用」は、まだ使っていないので載せていない（最後の「数値はゲームが集計したもの…」だけ）。使い始める 13-B2 で全文にする。`credits.mpdVolume.use`（自転車の台数の表）も同じく最後の文だけで、使い始める 13-B4 で全文にする。

確かめたこと: drive-tests の checkStreetDemand が tests/trafficVolume.test.ts と同じ値（17:00 で上限、3:00 で 22 台中 6 台、4時台の大型 36 %、20 万回の抽選で表と 0.5 ポイント以内など）と、上の 2 つの食い違いが出た時刻の台数を見る（直す前のヘッダーで落ちることを確かめた）。加えて 2026-12-25 に、アプリと同じコンパイラとフラグで作った StreetDemand.hpp と、tsx で動かした Web の TS を 1,440 分すべてで比べた（使い捨てのスクリプト）。車と車道の自転車は上限 1〜120、歩道の自転車は crowdScale 0.5・1・1.4・95/44、人は同梱の `d`・`dd` の組 3,273 通り × 同じ 4 段階 × 晴雨。整数はすべて一致し、係数・割合・車種の比もビットまで一致した。確かめていないこと: Mac の街での台数・車種（まだ使っていない）。

# まだのこと

- **休日**: センサスの観測は平日で、休日の係数はこのデータから出せない。曜日による差はつけていない（土日も平日の形）。
- **交通量と密度**: 夜の密度は速度の分だけさらに低いはずだが、係数をそのまま使っている。旅行速度（箇所別基本表の混雑時・非混雑時）で割る補正はしていない。
- **細街路の形**: 幹線（一般国道・主要地方道）の形を全道路に当てている。一般都道・市区道の 24 時間観測は 23 区に無い。
- **高速道路の床版**: 床版は幅 9 m 以上なので一般道の表で大型を引く。自専道の形（センサスの 150 区間で深夜 0.21〜0.26、深夜の大型 37〜47 %）とは違う。
- **23時台のバス**: 実際の運行は 1 % 程度だが、6 % の bus を引いている。
- **天気**: 雨の日の交通量の変化は入れていない。
- **利用規約の別紙**: 国土交通省ウェブサイトの利用規約の別紙（例外の一覧）は読んでいない。[^mlit-terms]
- **関連の未達（2 本目の監査）**: 歩行者の人数は夜間人口（国勢調査の人口密度）で決まっていて、昼の人が多いはずの丸の内が最少になっている。今回は手を付けていない。[^audit]（2026-12-03 追記: [時刻による歩行者の人数](crowd-by-hour.md) で、昼は昼間人口・夜は夜間人口の密度と、この文書の時間帯係数から決めるようにした。）

[^census]: 令和3年度 全国道路・街路交通情勢調査（道路交通センサス）一般交通量調査 東京都

[^census-report]: 箇所別基本表の説明と時間帯別交通量表の様式

[^mlit-terms]: 国土交通省ウェブサイトの利用規約

[^script]: 集計スクリプトと出力

[^gtfs]: 都営バスの平日の運行時間

[^tests]: 振る舞いのテスト

[^pilot-tests]: 操縦役のフックのテスト

[^headless]: ヘッドレスでの台数の確かめ

[^audit]: 交通と歩行者の監査
