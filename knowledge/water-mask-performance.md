---
type: Reference
title: "水域マスクの計算を Worker へ移し、故障時はフレームに分ける（性能 PR #8 の作り直し）"
description: "水域のタイルを読むたびに、水域判定の raster と地形の切り抜きの cut（rasterize・coverage・dilate）を描画のスレッドで同期に計算していた。main 4ad9eb7e で測ると、連続ワープの最長フレーム（149.9・166.6 ms）の中に 54.3・46.7 ms あった。専用の Worker（water.worker.ts）で計算して 2 つの Uint8Array を Transferable で返し、Worker が使えない・壊れたときは同じ演算を FrameWork でフレームに分ける（予算は全タイルで共有）。この変更の後は、2 回の帰属でページの水域マスクが全フレームで 0 ms、ゲームの 75 枚は全部 Worker で計算した。実水域 25 タイル・2 解像度の全 16,384,000 値が、旧処理・Worker・フォールバックで一致。最長フレームの改善率は主張しない（同じ機械でロードアベレージ 9〜108、走りの間の揺れが大きい）。10 月の旧 PR #8 の数値は引き継がない。"
tags: [water, terrain, rendering, testing, logging]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-06T20:18:00Z }
verified:
  - { by: process:vitest, at: 2026-12-06T20:18:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T19:26:00Z }
sources:
  - id: code
    resource: src/world/waterCompute.ts（依頼・id での照合・故障時のフォールバック・破棄）、src/world/water.worker.ts、src/world/waterMasks.ts（Worker とフォールバックが同じ順に回す生成器と、同期の rasterize・coverage・dilate）、src/world/water.ts（取得の後とマスクの後に読込範囲を照合し、破棄の後は公開しない）
    title: 実装
    author: claude-opus-5-5
  - id: tests
    resource: tests/waterCompute.test.ts（同時の依頼を id で照合し入力を壊さないこと、Worker の作成・実行時エラー・messageerror・postMessage・返信のエラー・30 秒のタイムアウトの 6 通りの故障でも同期の rasterize・coverage・dilate とバイトまで同じマスクになり描画へ返すこと（同じ生成器の包みとの比べ。旧処理そのものとの一致は tests/water.test.ts の既知の値と、ブラウザの全バイトの比べで見る）、破棄で待ちを reject し遅れた返信を無視すること、小さいタイル 30 枚でも共有の予算で描画へ返すこと、故障後のフォールバックが破棄の次のフレームで止まること）、tests/waterStreaming.test.ts（移動・破棄の後に届いたマスクを公開しないこと）、tests/water.test.ts（rasterize・coverage・dilate の既知の値）、tests/log.test.ts（water_worker_failed・water_masks_prepared のスキーマ）、tests/frameAttribution.test.ts（帰属の候補が移した後の関数名とファイルにも当たること）
    title: 単体テスト
    author: claude-opus-5-5
  - id: parity
    resource: scripts/qa/perf-water-masks.mjs（just measure-water-masks）を、この変更の作業木（main 4ad9eb7e + この変更、未コミット、配った木の label 4ad9eb7e+493b0c）の開発サーバー（vite、ポート 6400）で 1 本（2026-12-06 19:03Z、セッション b20e3394）。吾妻橋付近で始めて 30 秒走った後、ゲームが読んだ 25 タイル（水域あり 21）を 256・512 の両方で、旧処理（main 4ad9eb7e の waterGeometry.ts を Git から取り出してページで実行）・本物の Worker・フォールバックで計算し、全バイトを旧処理と比べた。結果は作業木の .qa/perf/2026-12-06T19-03-20-124Z-water/report.json
    title: 実水域の一致と単体の停止
    author: claude-opus-5-5
  - id: attribution
    resource: just measure-frame-attribution を main 4ad9eb7e（label 4ad9eb7e、p8-before-1・p8-before-2）とこの変更（label 4ad9eb7e+493b0c、p8-after-1・p8-after-2）で交互に 2 本ずつ（2026-12-06 18:54〜19:20Z、前・後・前・後）。同じ作業木・同じポート 6400 で、切り替えるたびに開発サーバーを立て直した。50 ms 超のフレームの値は道具の report、全フレームの水域マスクは保存したプロファイルを同じ attribute（閾値 0）で数え直した。結果は作業木の .qa/frame-attribution/p8-*/
    title: 長いフレームの帰属（前後 2 本ずつ）
    author: claude-opus-5-5
  - id: streaming
    resource: just measure-road-streaming（QA_URL で自分の開発サーバー）を main 4ad9eb7e で 2 本（18:56Z・19:12Z）、この変更で 3 本（19:07Z・19:20Z・19:23Z）。結果は作業木の .qa/perf/2026-12-06T18-56-31-806Z-streaming・19-12-51-767Z・19-07-05-363Z・19-20-38-641Z・19-23-47-368Z（各 report.json）
    title: 道路の流し込み（夜雨・東京駅）
    author: claude-opus-5-5
  - id: baseline
    resource: knowledge/perf-baseline.md（Phase 0、#134）。水域マスクは新地域 52 ms・連続ワープ 29 ms（50 ms 超のフレームの中）で、判定の線（新地域 558.3・連続ワープ 641.6・原点変更 108.4・通常 75.1・道路更新 91.6 ms）もここ
    title: 基準と判定の線
    author: claude-opus-5-5
---

# 何を変えたか

`WaterLayer.fetchTile` は、地理院のベクトルタイルから水域のポリゴンを作った後、水域判定の `raster`（`rasterize`）と地形の切り抜きの `cut`（`dilate(coverage(…))`）を描画のスレッドで同期に計算していた。どちらもグローバルなタイル座標とポリゴンだけで決まり、原点・水位・橋・物理には依らない。[^code]

この変更では `WaterCompute` が専用の Worker（`water.worker.ts`）に依頼し、2 つの `Uint8Array` を Transferable で受け取る。Worker が読み込むのは配列の演算（`waterMasks.ts`）だけで、三角形の生成・物理・材質は読まない。水位・岸の高さ・橋・物理ワールドの計算は今までの場所のまま。[^code]

- **同じ演算**: `waterMasks.ts` の生成器（`rasterizeSteps`・`coverageSteps`・`dilateSteps`）を、Worker は止めずに回し、フォールバックは 1 行ごとに予算を見て回す。同期の `rasterize` などはその生成器を最後まで回す薄い包みで、`waterGeometry.ts` から今までの名前で再輸出する。
- **故障**: Worker の作成・`postMessage`・返信のエラー・`messageerror`・実行時エラー・30 秒のタイムアウトのどれでも、`water_worker_failed` を 1 回だけ warn し、入力を持っていた依頼を `FrameWork` でフレームに分けて計算し直す。以後の依頼もフォールバックで計算する。[^tests]
- **予算は全タイルで共有**: フォールバックの `FrameWork` は 1 つで、前のタイルで使った分を次のタイルに持ち越す。採らなかった方法: タイルごとに新しい `FrameWork`。4 ms 未満のタイルは一度も描画へ返さず、小さいタイルの返信が 1 本のマイクロタスクの鎖になって続く（10 月の旧 PR で見つかった誤り。テストで守る）。[^tests]
- **古いタイル・破棄**: ネットワークの取得の後と、マスクが届いた後に、タイルが読込範囲（中心から OUTER + 1）にあるかを見る。ワープで外れたタイルと、`WaterLayer.dispose` の後に届いたマスクは公開しない。破棄は Worker を止め、待っている依頼を reject する（その reject は `water_tile_failed` にしない）。[^tests]
- **ログ**: タイルごとに `water_masks_prepared`（backend・x・y・size・computeMs・durationMs・bytes）。`computeMs` は Worker なら Worker の中の計算、フォールバックなら FrameWork の CPU。`durationMs` は依頼から公開までで、Worker の中の待ちも入る。

帰属の道具（`scripts/qa/frame-attribution.ts`）の候補 waterMasks は、`waterGeometry.ts` の `rasterize|coverage|dilate` だけに当たっていた。移した後のフォールバック（`waterMasks.ts` の `…Steps`）にも当たるように広げた。広げないと、フォールバックがページで動いても 0 と出る。Worker の中の時間はページのプロファイルにそもそも入らない。[^tests]

# 実水域の一致と単体の停止（1 本）

ヘッドレス Chrome 158、M2 Max、WebGPU、1280×800、夜雨、seed 20261006、吾妻橋付近で始めて 30 秒。ゲームが読んだ 25 タイル（水域あり 21）を 256・512 の両方で、50 依頼。ロードアベレージは走る前 18.2、後 33.5。[^parity]

| 方法                     | 完了まで | 計算の CPU         | 最長フレーム | 50 ms 超 | 旧処理との一致   |
| ------------------------ | -------: | ------------------ | -----------: | -------: | ---------------- |
| 旧同期処理（main）       |  77.5 ms | 77.5 ms（ページ）  |     200.0 ms |   7 / 27 | 全 16,384,000 値 |
| 本物の Worker            | 310.9 ms | 115.7 ms（Worker） |      66.7 ms |   6 / 33 | 全 16,384,000 値 |
| 共有予算のフォールバック |   1.23 s | 90.5 ms（ページ）  |      66.8 ms |  16 / 47 | 全 16,384,000 値 |

- 読み: この負荷では、ゲームのフレーム自体が中央値 50 ms（20 fps）で、66.7 ms はその揺れの 1 段上。旧同期処理だけが 200 ms のフレームを作った。
- **Worker は計算の CPU も完了も速くしない**。CPU をページから外し、入力と描画が計算を待たないようにする変更。完了は旧処理より遅い（25 タイルが 1 本の Worker に並ぶ）。フォールバックの CPU には行ごとの予算の確認が入る。
- Worker の有無（`compute.worker`）とログの backend を道具が確かめ、知らないうちにフォールバックした試行を Worker の値にしない。この走りの warn は、意図したフォールバックの試験の `water_worker_failed` 1 件だけ。

# 長いフレームの帰属（main とこの変更、交互に 2 本ずつ）

夜雨の東京駅から 30 秒走った後の新地域（吾妻橋へのワープ）と連続ワープ（新宿へのワープを東京駅へのワープで置き換える）。CPU プロファイラ 1 ms 間隔、時計の目印（30 ms）は 4 本 8 シーンとも窓の中が 26.1〜30.8 ms、外は 0〜2.2 ms（道具の線: 中 8 割以上・外 2 割以下）。[^attribution]

| 走り（ロードアベレージ） | 新地域: 最長 / 50 ms 超 | 水域マスク（50 ms 超の中・全フレーム） | 連続ワープ: 最長 / 50 ms 超 | 水域マスク（50 ms 超の中・全フレーム） |
| ------------------------ | ----------------------- | -------------------------------------- | --------------------------- | -------------------------------------- |
| main 1（31.9 → 22.0）    | 316.7 / 189             | 10.8 ms・45.1 ms（7 フレーム）         | 149.9 / 25                  | 54.3 ms・54.3 ms（最長のフレームの中） |
| main 2（9.0 → 44.7）     | 299.9 / 266             | 39.7 ms・60.5 ms（3 フレーム）         | 166.6 / 53                  | 46.7 ms・46.7 ms（最長のフレームの中） |
| 変更 1（45.6 → 43.2）    | 183.3 / 351             | 0・0                                   | 150.1 / 46                  | 0・0                                   |
| 変更 2（28.5 → 21.8）    | 150.1 / 147             | 0・0                                   | 116.7 / 25                  | 0・0                                   |

- main では、連続ワープの最長のフレームの中に、2 本とも水域マスクが 46.7〜54.3 ms あった（1 フレームに 25 タイル分がまとまる）。
- この変更では、ページの水域マスクは 2 本とも全フレームで 0。同じセッションのログで、ゲームが計算した 75 枚（最初の 25・新地域 25・連続ワープ 25）は全部 backend worker、Worker の中の計算は 1 枚最大 23.6・19.4 ms、`water_worker_failed`・`water_tile_failed`・`uncaught_error`・`log_schema_invalid` は 0。
- 最長フレームと 50 ms 超の数は、ロードアベレージで大きく動く（main 2 本で新地域の 50 ms 超が 189 と 266）ので、前後の差は改善率として読まない。根拠は、水域マスクがページのフレームから消えたこと・Worker が使われたこと・全バイトの一致に置く。

# 道路の流し込み（just measure-road-streaming、main 2 本・変更 3 本）

各シナリオの最長フレーム（ms）。線は perf-baseline.md の「判定の定義」。[^streaming] [^baseline]

| シナリオ         | main 1（17.2）   | main 2（55.6 → 108.3） | 変更 1（38.9）   | 変更 2（26.0）    | 変更 3（24.4）   | 線    |
| ---------------- | ---------------- | ---------------------- | ---------------- | ----------------- | ---------------- | ----- |
| 通常（2 回）     | 66.6・50.1       | 50.1・50.0             | 83.4・66.7       | 50.0・50.1        | 66.7・66.7       | 75.1  |
| 道路更新（3 回） | 50.1・66.7・50.1 | 50.1・50.1・50.0       | 83.3・66.7・66.7 | 50.1・783.4・50.1 | 66.8・83.3・66.8 | 91.6  |
| 原点変更         | 66.6             | 66.7                   | 116.6            | 83.3              | 83.4             | 108.4 |
| 新地域           | 150.0            | 333.4                  | 233.4            | 216.6             | 266.7            | 558.3 |
| 連続ワープ       | 200.0            | 166.7                  | 116.6            | 133.3             | 133.4            | 641.6 |

- 新地域・連続ワープでは各 25 タイルを Worker が計算し（`water` に 25 件、全部 worker）、ランタイムの失敗は 5 本とも 0。
- 線を超えたのは、変更 1 の通常（83.4）と原点変更（116.6）、変更 2 の道路更新の 1 回（783.4）。**この 3 つのシナリオでは水域マスクの計算が 1 枚も無い**（`water` 0 件。マスクは水域のタイルを新しく読むときだけ計算する）。783.4 ms のフレームは long animation frame の `tick` の 789 ms で、包んだ段（描画の最大 25.7 ms・物理 2.9 ms ほか）では説明できない。変更 1 は走る前のロードアベレージ 38.9 で、通常のシナリオも main 1 より長い。取り直しの 3 本目（変更 3）は全シナリオで線の内。負荷による揺れと読み、この変更の悪化とはしない（同じ負荷の下での確かめはしていない）。
- 連続ワープの最長は 3 本とも main の 2 本より短いが、上と同じ理由で改善とは主張しない。

# 持ち込まなかった物

- 10 月の旧 PR の数値（最長 116.7 ms など）と、その計測に使った `scripts/qa/profile-frame-stalls.mjs`、`perf-road-streaming.mjs` の CDP の時計の対応・`framePeaks` の追加。main には同じことをする `just measure-frame-attribution`（時計の目印と旧 PR の候補つき）があり、`perf-road-streaming.mjs` は基準として変えない方針（frame-attribution.ts の冒頭）。`perf-road-streaming.mjs` には、シーンの間の `water_masks_prepared` と、失敗に数えるイベント（`water_worker_failed`・`water_tile_failed`）だけを足した。
- 旧処理の参照は、旧 PR の親（7b3a61f）ではなく main 4ad9eb7e の `waterGeometry.ts`。7b3a61f は main の履歴に無い。

# 確かめていないこと

- 全部の計測が、ほかの担当の計測・生成と同じ機械で、ロードアベレージ 9〜108（12 コア）の下。perf-baseline.md の線は 7〜13 の下で決めた値。
- 道路更新の 783.4 ms は、変更の道路更新 9 回のうち 1 回（main は 6 回のうち 0 回）。水域マスクの無いシナリオで、3 本目では出なかったが、同じ負荷で走らせ直して出ないことは確かめていない。
- 流し込みの前後は道具が少し違う: main の走りは main の perf-road-streaming.mjs、変更の走りはシーンの終わりにログの照会を 2 つ足した版（シーンの計測窓の外で、フレームの値には入らない見込み）。
- フォールバックはゲームの実プレイでは動かしていない（単体の比較と単体テストだけ）。実プレイの 375 枚（帰属 2・流し込み 3 のセッション × 75 枚）は全部 Worker だった。
- 本番ビルド（`import.meta.env.DEV` が偽）の Worker の読み込み。`just build-app` で Worker のチャンクが出ることと、DEV のままの QA バンドル（vite preview）で 25 枚とも Worker・失敗 0 だったこと（レビューで確認、label 4ad9eb7e+b776b8）だけを見た。
- スマホ（RASTER 256）の実機。256 の一致は単体の比較で見た。

[^code]: 実装。

[^tests]: 単体テスト。

[^parity]: 実水域の一致と単体の停止。

[^attribution]: 長いフレームの帰属、前後 2 本ずつ。

[^streaming]: 道路の流し込み、main 2 本・変更 3 本。

[^baseline]: 基準と判定の線。
