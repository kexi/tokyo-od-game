---
type: Reference
title: 夜に遠くを流れる車の光（幹線と都市高速、1 回の描画で GPU が流す）
description: 夜、高架や高台から見たとき、交通 AI の車（600 m まで）の先の幹線と都市高速に、前照灯（白）と尾灯（赤）の帯を 8 km まで流す。車は増やさず、車線を 24 m の枠に切った四角を 1 回で描き、どの車がどこにいて、どちらの端が見えるかを頂点シェーダーが 2 つの数（位相と周回）から出す。道路は public/data の routes と roadlanes をつないだ 48 KB（gzip）のファイルと、都市高速のチャンク。three が DynamicDrawUsage のバッファを毎フレーム送り直す落とし穴（+1.3〜6 ms）、交通量・速度・明るさの仮定、測った数、残る課題。
tags: [roads, rendering, opendata, testing]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T06:00:00+09:00 }
verified:
  - { by: process:vitest, at: 2026-12-13T07:12:00+09:00 }
  - { by: process:headless-chrome-cdp, at: 2026-12-13T07:05:00+09:00 }
  - {
      by: "process:drive-tests checkFarLights・checkFarStream（Mac 版の計画）",
      at: 2026-12-20T21:55:00+09:00,
    }
  - {
      by: "process:out/drive --script native/tests/farlights.jsonl + CheckFarLights.cmake",
      at: 2026-12-20T21:57:00+09:00,
    }
  - {
      by: "process:out/drive --script native/tests/farlights.jsonl --tiles .qa/mac/tiles（DEM あり）",
      at: 2026-12-20T22:25:00+09:00,
    }
  - {
      by: "process:cmake configure（FarLightRules.hpp の霞の 7 値）・vitest（farLights・atmosphere・environment ほか 17 ファイル）・tsc",
      at: 2026-12-21T17:55:00+09:00,
    }
  - {
      by: "process:ctest farlight-rules（値を式に書き換えると configure が止まる）・farlights-api（18:00 の晴れと雨）・drive-tests",
      at: 2026-12-21T18:42:00+09:00,
    }
sources:
  - id: code
    resource: "src/world/farLights.ts・farLightsPlan.ts・farLightsRoads.ts・farLightsData.ts・farLightsAssumptions.ts、scripts/far-roads.ts、tests/farLights.test.ts（2026-12-13）"
    title: 実装とテスト
    author: claude-opus-5-5
  - id: osm
    resource: "public/data/routes と public/data/roadlanes（OpenStreetMap の抽出、ODbL 1.0。各フォルダの LICENSE.txt）"
    title: 国道・都道の路線と、車線の数・一方通行
  - id: decks
    resource: "public/data/expressway（AGENTS.md「高速道路データ」）の 28 本の run"
    title: 都市高速のチャンク
  - id: census
    resource: "src/world/trafficVolumeTable.ts（令和3年度 道路交通センサス、knowledge/traffic-volume-by-hour.md）"
    title: 時刻ごとの交通量の形
  - id: three-attributes
    resource: "three 0.186.1 の src/renderers/common/Attributes.js の update()（バッファの version が進んだか、usage が DynamicDrawUsage なら updateAttribute）"
    title: 頂点バッファを送り直す条件
  - id: perf
    resource: "ヘッドレス Chrome（M2 Max、1920×1080、最高、--disable-frame-rate-limit）で、レインボーブリッジの上から北の同じ構図を 3 秒ずつ入・切の順を入れ替えて比べた（2026-12-13、コミットしていない計測スクリプト）"
    title: フレーム時間
    author: claude-opus-5-5
  - id: mac
    resource: "native/FarLightRules.cmake・native/src/FarLights.hpp・FarLights.cpp、Catalog::farPaths（City.cpp）、Scene::prepareLighting（Geometry.cpp）、Game::farLights と tick（Driving.cpp）、native/tests/Tests.cpp の checkFarLights・checkFarStream、native/tests/farlights.jsonl・CheckFarLightRules.cmake（2026-12-21）"
    title: Mac 版の計画（GPU なし）
    author: claude-opus-5-5
  - id: views
    resource: "just shoot-views farlights（scripts/qa/views/farlights.json）"
    title: 前後の画像
    author: claude-opus-5-5
---

# 何をしたか

夜の高架や高台から見ると、街の窓は地平まで灯るのに、道路は暗いままだった。交通 AI の車は多くて 34 台で、350 m 以内に湧き、450 m より先で見えなくなると消える。その先の幹線と都市高速に、こちらへ来る側は白、離れる側は赤の光を流す。[^code]

- 本物の車は増やさない。見た目だけの光で、交通・物理・違反判定・音のどれも知らない。
- 範囲は自車から 600 m（見えている AI の車が消える距離）で出始め、850 m で全部、8 km まで（簡易は 3.5 km）。霞は街と同じ減り方で、明るい光として 4 % は残る（[遠景](far-skyline.md) の `LIGHT_FLOOR` と同じ式）。
- 灯るのは夜と夕方。雨なら少し早い（街灯と同じ `darkness()`）。昼は描かない（雨の昼も。始まりの 0.13 は雨の +0.12 より上）。
- 画質の設定は「遠くの車の光（夜）」（遠い・近い・なし。低だけ近い）。`?farlights=off` で読み込みも描画もしない。

# 光を置く道路

| 道路     | 元                                                                    | 量                                     |
| -------- | --------------------------------------------------------------------- | -------------------------------------- |
| 幹線     | `public/data/farlights/roads.json`（`just make-far-roads`）[^osm]     | 915 本・1,761 km・のべ 4,109 車線 km   |
| 都市高速 | `public/data/expressway` のチャンク（`?expressway` の時だけ）[^decks] | 本線と、橋の下層の一般道。ランプは除く |

- 幹線は国道・主要地方道の全部と、片側 2 車線以上の一般都道府県道。`routes` は路線の格を、`roadlanes` は車線の数・向き・layer を持ち、どちらも OSM の way の点をそのまま持つので、座標の一致で同じ way を見つける（12,333 本が一致）。
- 端と端を同じ格・同じ向きでつなぎ（曲がり 50° まで）、点を 2.5 m の誤差で間引く。1 つの 48 KB（gzip）になる。Why not 実行時に 2 つのタイルを読む: 8 km の範囲で約 70 枚ずつ、約 3 MB をページの中で照合することになる。
- **車線の付いていない way は捨てる（645 km。うち国道 82・主要地方道 279・都道 292 km で、都道の分はタグがあっても 1 車線で除かれるものが多い）**。`roadlanes` はトンネルを黙って除くので、車線が無い way がトンネルなのか、タグが無いだけなのか見分けられない。残すと、国道357号の東京港の下のような所で海の上に光が走る。150 m 以下で、前後が車線つきの時だけつなぐ（9 km）。
- 高さは、描かれている地面そのもの（近くは地形のチャンク、外は遠い地面の三角形。`Terrain.shownGround`）。遠い地面は低い街並みのぶん 12 m 持ち上がる（`CARPET`）ので、光も同じ式で持ち上げる。都市高速はチャンクの高さ。床版の 6 割は地面から 12 m より低いので、持ち上がった地面が床版を越えるぶんだけ光も上げる（上げないと地面の下に入る。レビューで見つけた）。

# 流し方

車線を 24 m の枠に切り、四角を 1 枠に 1 つ置く。同じ種類の道路の車は同じ速さで走るので、動きは 2 つの数で表せる。

- 位相 φ（0〜1）と、過ぎた枠の数 w。枠 k にいる車は (k + φ + その車のずれ) × 24 m に居る。φ が 1 を越えると、その車は次の枠の車になる。
- 車の番号は k − w。走っている間ずっと変わらないので、「この時刻に道路にいるか」「明るさ・色味」「ずれ」を番号のハッシュで決めれば、枠が替わっても跳ばない。
- 密度が変わっても枠は動かさない。時刻の密度より小さいハッシュの車だけを出すので、夜が更けると 1 台ずつ減る。
- 向きは、車の進む向きと目への向きの内積で決める。正なら白、負なら赤、真横は光らない。左側通行は車線の置き方で決まる（一方通行は線の両側に並べ、対面は進行方向の左半分）。
- 道路の起点から数えるので、自車が動いて置き直しても同じ車が同じ所に居る。置き直しは 600 m 動いた時と、描かれている地面が変わって 1.5 秒落ち着いた時。

小さい光: 半径 1.3 px より小さくは描かず、広げたぶん暗くする。面積の比（2 乗）ではなく半径の比で、下限は 0.1。面積の比では 2 km 先で消える。

Why not:

- `Points`: WebGPU の点は大きさを指定しても 1 px。
- 交通 AI の車を増やす: 1 台ごとに周りを見て曲がり、物体を持つ。費用が台数に比例してページの側に掛かる。
- 左右の灯火を 2 つ描く: 500 m より先では 2 つの間が 2 px に満たない。
- 加算の材質に場面の霧を掛ける: 霧の色そのものを足してしまい、四角が霞の色で浮く。減る分だけを掛ける（`lightThrough`）。

# 時刻ごとの量

時刻の形は一般道のセンサスの表、台数と速さは仮定。[^census]

| 時刻  | ピーク比 | 一般道            | 都市高速          |
| ----- | -------- | ----------------- | ----------------- |
| 17:00 | 1.00     | 20 km/h・35 台/km | 36 km/h・42 台/km |
| 19:30 | 0.73     | 28 km/h・18 台/km | 48 km/h・23 台/km |
| 21:00 | 0.55     | 33 km/h・12 台/km | 54 km/h・15 台/km |
| 0:30  | 0.32     | 36 km/h・6 台/km  | 59 km/h・8 台/km  |

台数は 1 車線あたり。密度は交通量 ÷ 速さなので、混むと詰まって遅くなる。渋滞そのもの（場所ごとの混み方）のデータは使っていない。

# 測った数

- 枠の数: レインボーブリッジで 58,564、芝公園で 66,627。23 区を 1 km おきに置いて数えた最大は 68,688（上限 72,000）、簡易は 26,287（上限 30,000）。1 枠 52 バイト、約 3.5 MB。
- 描画呼び出しは 1 回。四角 1 枚は 2 三角形で、出さない車の四角は大きさ 0。
- 置き直しは合計 18〜23 ms を 1 フレーム約 2 ms に分ける（到着の画面の裏では一度に）。毎フレームの `update` は平均 0.01 ms。

フレームの間隔（切 → 入、更新の上限を外した平均の中央値。2 回走らせた）。[^perf]

| 描画方式 | 回  | 切       | 入       | 組ごとの差（入 − 切）  |
| -------- | --- | -------- | -------- | ---------------------- |
| WebGPU   | 1   | 12.66 ms | 12.75 ms | −0.54・+0.03・+0.09 ms |
| WebGPU   | 2   | 13.53 ms | 13.62 ms | +0.17・+0.10・−0.37 ms |
| WebGL 2  | 1   | 16.76 ms | 16.63 ms | −0.13・−0.57・+0.62 ms |
| WebGL 2  | 2   | 18.00 ms | 18.32 ms | +0.11・+0.63・−0.22 ms |

差は揺れの中で、読めるほどの増加は無い。各 3 組なので、0.5 ms より小さい増加は否定できない。スマホの実機では測っていない。

止まったカメラで 14 枚続けて撮ると、帯の明るさの合計のばらつき（標準偏差 ÷ 平均）は WebGPU 0.7 %、WebGL 2 3.8 %。明滅は見えない。

# 落とし穴

1. **`DynamicDrawUsage` の頂点バッファは、変えなくても毎フレーム GPU に送られる。** three の共通レンダラーは、バッファの版が進んだ時に加えて、usage が Dynamic なら無条件に送る。[^three-attributes] 3 MB を送り続け、WebGPU で +1.3 ms、WebGL 2 で +3〜6 ms だった。枠の数を 1/10 にしても減らなかったので、頂点の計算ではないと分かった。時々しか書かないバッファは既定の Static のまま `needsUpdate` を立てる。テストが usage と版を見張る。
2. 初めに疑った「両面で透明な材質を three が 2 回描く」は原因ではなかった（`forceSinglePass` にしても差は残った）。2 回描くのは本当なので、1 回にする設定は残した。
3. 光の四角は道路のすぐ上にあるので、そのまま描くと下半分が手前の路面に隠れる。目の方へ距離の 1.2 %（少なくとも 4 m）寄せて描く。

# 仮定

`src/world/farLightsAssumptions.ts` に理由つきで置いた。すべて未確認。

- 1 車線のピークの交通量と速さ（一般道 700 台/時・20〜38 km/h、都市高速 1,500 台/時・36〜62 km/h）と、速さの落ち方（交通量の比の 2 乗）。
- 都市高速の時刻の形は、一般道の表をそのまま当てた。
- 一般道の橋の高さは OSM の layer × 6 m。
- 灯火の大きさ（半径 1.1 m・0.8 m）と明るさ（9・4）、1.3 px と 0.1 の下限、道路から目の方へ寄せる量は、画面で見て選んだ。出始めの 600 m は AI の車の `FAR` から、850 m は仮定。

# Mac 版（計画まで）

Mac 版は枠の計画と流れの位相までを C++ に移した（描画は次の段）。値はすべて Web の TS から configure 時に読む（`native/FarLightRules.cmake` → `FarLightRules.hpp`）。[^mac]

| 項目     | Web                                                    | Mac                                                                               | 違う理由                                                                                                                                                                                                   |
| -------- | ------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 置き直し | 600 m 動くか地面が変わって 1.5 秒で、2 ms ずつ         | 街（`Scene`）を作るたびに 1 回、中心から 8,600 m（REACH_M.full + REBUILD_M）      | Mac は 238 m（デスクトップ）・300 m（API）で街と `Scene` を作り直すので、作り直しが間に合う限りプレイヤーは中心から 600 m の余白の内（遅れた時は下の箇条書き）。`Scene` はワーカーで作るので分割も要らない |
| 置く場所 | `FarLights` が持つ                                     | `Scene::prepareLighting`（`Scene::farLights`）                                    | API は先に Inspect の `Scene` を作り、撮る時に照明を足すことがある。どちらの道もここを 1 回通る。2 経路の比較と verify も `Scene` を直接作る                                                               |
| 都市高速 | `?expressway` の時だけ                                 | 常に読む（`data/expressway/meta.json` のタイル全部）                              | Mac は床版を常に描く                                                                                                                                                                                       |
| 高さ     | 描かれている地面（遠くは持ち上げた遠い地面）、楕円体高 | `City::ground`（読み込んだ DEM。外は端の値、オフラインは 0）、床版は station の z | Mac の高さは T.P. のまま。遠い地面はまだ無いので持ち上げ（`raise`・`kind` の端数）は 0                                                                                                                     |
| 位置     | `LocalFrame.toLocal`                                   | `project(lon, lat)`                                                               | 街と同じメートル。道のり・到達・左の向きは Web と同じ式（LAT_M と LON_M·cos）で数えるので、枠の番号は Web と一致する。東西の長さは Mac の方が 0.1 % 長い                                                   |
| 暗さ     | `darkness(nightFactor, isRaining)`                     | `Daylight::night` + 雨なら `RAIN_DARKNESS`                                        | 雨は `isRaining`（雨量の係数 0.15 超え、自動の灯火と同じ）。Mac の雨は量なので、ごく弱い観測値では空に任せる                                                                                               |
| 位相     | `FarLights` が毎フレーム足す                           | `Game::farGone`（double）を tick で足す                                           | 撮影 1 枚・2 経路の比較で同じ車にするため。float だと 4096 の手前で 1 ulp（2^-12 枠）が 1 tick の進み（21:15 の一般道で 0.0032 枠）の約 13 分の 1 になり、進みが丸まる                                     |

- 光っていない時（昼、雨の昼）は Web と同じく流れを止める。
- 描画の段で使う霞の値（`LIGHT_FLOOR`、Koschmieder の 3.912、視程 25 km・4 km、霞の高さ 1100・2500 m）も Web の `atmosphere.ts`・`environment.ts` から読んである。Mac の霧の係数は夜 0.00091/m で Web の約 6 倍あり、灯りに当てると 5 km 先の光が夜空に埋もれるため使わない。
- 値の読み取りは、オブジェクトの中身を 1 項目ずつ端まで読む（`far_fields`）。数だけの項目でなければ configure を止める。前は「数に見える所」を拾っていて、Web が `from: 6 * 100` と書くと黙って 6 を読んだ。`native/tests/CheckFarLightRules.cmake` が、値を式・名前・入れ子などに書き換えた 14 通りで止まることを検査する。
- `roads.json` か都市高速のタイルが読めない時は、Web と同じく床版も含めて何も光らせず、`far_lights_failed` を出す。
- **描画の段で守ること**: 街の作り直しが失敗すると、次の試みまで 30〜60 秒空き（`Platform.cpp` の `retry`）、その間 `Scene` は古い中心のまま残る。60 km/h で走ると中心から 900 m ほど離れ、置いた 8,600 m の端が進む側で 8 km より手前に来る。Web が `min(reach, laid.reach)` で抑えるのに当たる処理として、描く距離を `min(REACH_M, 8,600 m − 中心からの距離)` に抑える（計画の段では画面に出ないので、まだ入れていない）。
- 枠: 東京駅の街で 65,211（ログ `far_lights_laid`。オフラインの地面 0 で 1.4〜3.8 ms、保存済みの地図 `.qa/mac/tiles` の DEM で 10.8 ms。どちらも落とした枠・地面の無い枠は 0）。23 区を 0.04° おき（7 × 8 か所）に数えた最大は 66,967（上限 72,000）、簡易の到達で 25,798（上限 30,000）。`roads.json` は千葉市中央区を足して 971 本、都市高速のタイルは 11 枚。
- API の `state.farLights` は `lit`・`reachM`・`fill`（CPU の値）。

# 残る課題

- **都市高速は、ゲームにデータのある区間だけ**（1 号羽田線・都心環状線の南側・11 号台場線・橋の下層）。湾岸線、3〜7 号線、中央環状線は、道路そのものがこのリポジトリのデータに無い。OSM の抽出（`.cache/osm`）から中心線だけを同じ形のファイルに足せば光らせられるが、床版の無い所に光だけが浮くので、距離で分けるかを決める必要がある。
- `?expressway` の無い既定の起動では、都市高速の光は出ない（床版も無いため）。
- 車線のタグが無い 645 km の幹線・都道は暗い。トンネルの印を `roadlanes` に残せば、地上の分を戻せる。
- 4 km より先の幹線の光は、街並みの代わりに持ち上げた地面の上に乗る。本物なら建物に隠れる道も見える。
- 信号で止まる車の固まりは無い。同じ種類の道路は、どこでも同じ速さで流れる。
- 近景（34 台まで）と遠景の密度は合っていない。600〜850 m で強めて目立たなくしているだけで、見えない AI の車が消える 450 m から 600 m までは、光も車も少ない。
- シェーダーの式そのものはテストしていない。`farLightsPlan.ts` の写しを検査し、TSL と同じ式であることは目で突き合わせた。TSL だけを変えてもテストは落ちない。
- 車の位置は、夜になってからの経過（dt の積算）で決まる。視点表の画像は、同じ時刻でも周ごとに車の並びが少し違う。
- 描かれる地面の範囲が動いた直後の約 1.5 秒は、境目の光の高さが古い。

[^code]: 実装とテスト

[^osm]: 国道・都道の路線と、車線の数・一方通行

[^decks]: 都市高速のチャンク

[^census]: 時刻ごとの交通量の形

[^three-attributes]: 頂点バッファを送り直す条件

[^perf]: フレーム時間

[^mac]: Mac 版の計画（GPU なし）
