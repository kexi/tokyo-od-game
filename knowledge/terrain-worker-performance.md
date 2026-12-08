---
type: Metric
title: "地形の標高・頂点・法線を Worker で準備する（性能 PR #17 の作り直し）"
description: "地形のチャンク（z15 タイル 1 枚・64×64 セル・4,225 頂点）の標高の双線形補間・ジオイド補正・ECEF の頂点・UV・三角形・法線・境界を、メインスレッドの terrain.ts buildChunk から Worker（terrain.worker.ts）へ移し、Worker が使えないときは同じ計算を 4 ms の予算でフレームに分ける。main 56e58ea6 の上で測り直し、92421063 に載せ直して一致を再確認した。東京駅・吾妻橋の実地形 50 チャンクで、Worker・分割版・ゲームが取り付けた物の 2,919,450 値が main の同期版と Object.is で一致（2 回）。200 依頼のメイン CPU 合計は 562.2 → 19.5 ms、1 依頼の最大は 4.0 → 0.2 ms（load 13.4 → 8.0。載せ直した後は 617.3 → 22.6 ms、load 6.8 → 50.8）。返答待ちは中央値 2.8 → 23.7 ms に増える。夜雨のワープの CPU プロファイルで地形の準備のスタックは 122・93 ms → 25・11 ms。新地域の 480〜630 ms の停止は main にもあり、フレームの改善率とはしない。"
tags: [terrain, rendering, testing, logging]
status: draft
stale_after: 2027-06-09T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-08T22:00:00Z }
verified:
  - {
      by: process:vitest-terrain-worker-drawn-height-ground-source-log-frame-attribution,
      at: 2026-12-08T21:26:15Z,
    }
  - { by: process:headless-chrome-terrain-worker-parity-50-chunks, at: 2026-12-08T21:31:05Z }
  - { by: process:headless-chrome-night-rain-streaming-port-and-main-alternating, at: 2026-12-08T21:39:30Z }
  - { by: process:check-ground-60-checks, at: 2026-12-08T21:48:45Z }
  - { by: process:headless-chrome-warp-cpu-profiles-port-and-main, at: 2026-12-08T21:52:25Z }
  - { by: process:just-check-all-4169-tests-and-vite-build, at: 2026-12-08T21:59:30Z }
  - { by: process:headless-chrome-terrain-worker-parity-on-92421063, at: 2026-12-08T22:06:01Z }
  - { by: process:just-check-all-4185-tests-and-vite-build-on-92421063, at: 2026-12-08T22:10:00Z }
sources:
  - id: code
    resource: ../src/world/terrainData.ts, ../src/world/terrainCompute.ts, ../src/world/terrain.worker.ts, ../src/world/terrain.ts, ../src/world/dem.ts（loadTerrainInput）, ../src/geo/geoid.ts（snapshot）
    title: 標高・ECEF・法線・境界の純粋な計算（Worker と分割版が同じ生成器を回す）、DEM のコピーの転送、依頼と失敗時の分割、取り付け
    author: claude-opus-5-5
  - id: reference
    resource: https://github.com/kexi/tokyo-od-game/blob/92421063f3d760963fcff2f30fe679fa41aa161d/src/world/terrain.ts
    title: 比較元に固定した main の同期の地形準備（移植の土台。buildChunk の const midLat から const material の手前まで。terrain.ts・dem.ts・geoid.ts は最初に測った 56e58ea6 と同じ）
  - id: three
    resource: ../node_modules/three/src/core/BufferGeometry.js（0.186.1 の computeVertexNormals・normalizeNormals・computeBoundingBox・computeBoundingSphere）
    title: indexed の法線の加算・正規化と境界の計算
  - id: tests
    resource: "tests/terrainWorker.test.ts（分割数 64・63・8 と負の座標・ジオイドの端と欠けで main の DemStore.sampleGlobal と three の computeVertexNormals の参照に値まで一致、4 枚の隣のタイルを読みジオイドを写す、DEM のコピーだけを転送して順不同の返答を対応付ける、Worker の作成・postMessage・実行時エラー・messageerror・返答のエラーと 30 秒のタイムアウトで同じ地形、破棄で待ちを reject し分割中のフォールバックが次のフレームを頼まない、待つ間の原点変更の後は最新の原点で置く、破棄の後に返答や DEM の読み込みからメッシュが足されない。計 17 件）、tests/log.test.ts（新しい 3 イベントのスキーマ）、tests/groundSource.test.ts（loadTerrainInput を DEM の読み手として数える柵）、tests/frameAttribution.test.ts（#17 の候補が terrainData.ts・terrainCompute.ts にも当たる）、tests/drawnHeight.test.ts（本物の buildChunk のチャンクを surfaceAt で読む）"
    title: 値の一致・転送・失敗・破棄・原点変更の回帰検査
    author: claude-opus-5-5
  - id: parity
    resource: "scripts/qa/perf-terrain-worker.mjs（just measure-terrain-worker）を、この作業木（56e58ea6 の上の未コミットの変更。配った木の build 56e58ea6+3112ea、始めと終わりで同じ）の開発サーバー（vite 6500、DevTools 6501）で。.qa/perf/2026-12-08T21-29-06-709Z-terrain-worker/report.json（セッション 49fc4d89、load 13.4 → 8.0）。92421063 に載せ直した木（build 92421063+d0c3ee、比較元 92421063）でもう 1 回: .qa/perf/2026-12-08T22-04-15-216Z-terrain-worker/report.json（セッション 703a6e76、load 6.8 → 50.8）"
    title: 実地形 50 チャンクの全値の一致と、同期版・Worker・分割版のメイン CPU の交互比較
    author: claude-opus-5-5
  - id: gameplay
    resource: "scripts/qa/perf-road-streaming.mjs（夜雨の 8 場面、Profiler なし）を、この作業木（6500、DevTools 6503）と main（56e58ea6 を git archive した写しの開発サーバー 6502。build nogit@0.1.0、その写しの同じスクリプト、DevTools 6504）で 移植 → main → 移植 → main の順に 1 本ずつ。移植: .qa/perf/2026-12-08T21-31-13-348Z-streaming・21-35-24-095Z-streaming、main: .qa/perf/main-56e58ea6/2026-12-08T21-33-16-125Z-streaming・21-37-27-652Z-streaming。続けて QA_PROFILE=1 QA_MODES=coldWarp,latestWarp を移植 → main で 1 本ずつ: .qa/perf/2026-12-08T21-49-42-583Z-streaming、.qa/perf/main-56e58ea6/2026-12-08T21-51-03-986Z-streaming。走りごとの load は .qa/perf/terrain-port-runs/streaming.log・streaming-profile.log。main の写しには .git が無く、その report の commit・status は git が上に辿ったこの作業木の物（配った木は build と URL のポートで分かる）"
    title: 夜雨の通常走行・道路更新・原点変更・新地域・連続ワープと、ワープの CPU プロファイル
    author: claude-opus-5-5
  - id: ground
    resource: "scripts/qa/ground-consistency.ts（just check-ground http://127.0.0.1:6500/tokyo-od-game/ 6505）、.qa/ground-consistency/result.json・.qa/perf/terrain-port-runs/check-ground.log（2026-12-08 21:39〜21:48Z、load 13.2 → 9.1）"
    title: 描画の地面（Worker が作った頂点）と groundY・柱・人・歩道・床版・水位の一致
    author: claude-opus-5-5
  - id: logs
    resource: "この作業木の .qa/logs/2026-12-09/（49fc4d89・703a6e76・791770ed・2132d894・6b3eb41e と check-ground の 13 セッション）と main の写しのログを写した .qa/perf/main-56e58ea6/logs/（d92b6bfd・84863124・b6c1b9de）。just show-errors <session>、just trace-span terrain-23 2132d894-fb96-4b0a-909f-508a3e868dd6"
    title: 端末に送ったログの warn・error と span
  - id: october
    resource: "PR #17（ブランチ perf/terrain-mesh-worker、06fc99e9・fc2f2059。base は #16 の perf/building-facade-worker）"
    title: 10 月の旧スタックの上の元の変更と記録（ここでは引き継がない）
  - id: related
    resource: terrain-and-geoid.md, perf-baseline.md, road-streaming-performance.md, water-mask-performance.md
    title: 描画の地面と高さを揃える条件、Phase 0 の帰属、同じ形の Worker 化（水域マスク・DEM）
---

# 何を変えたか

main の `Terrain.buildChunk` は DEM の 4 タイル（自分と東・南・南東。外周の頂点が隣の画素 0 を読む）を待った後、4,225 頂点ごとに `DemStore.sampleGlobal`（画素ごとの文字列キーと Map の照会）とジオイドの補間・`geodeticToEcef` を回し、`computeVertexNormals`・`computeBoundingSphere` までをメインスレッドの 1 つのタスクで作っていた。同時に作るのは最大 3 チャンクで、DEM が続けて届くと同じフレームの間に並ぶ。[^code] [^reference]

- `DemStore.loadTerrainInput`: 4 タイルの配列（ストアの元の物）と `Geoid.snapshot()`（格子の写し）を渡す。
- `terrainData.ts`: `terrainSteps` が標高・頂点・UV・三角形・法線・境界を、行ごと・512 三角形ごと・512 頂点ごとに `yield` する生成器。標高は `sampleGlobal` と同じ floor・負の座標の剰余・重み・演算の順で 4 枚から直接読む。法線は three 0.186 の `computeVertexNormals` と同じ Vector3 の読み書き・面の順・Float32 への書き戻し。三角形の分け方（b–c の対角線）は main のままで、`terrainSurface.ts` の `drawnHeightAt` と `DemStore.vertex` は描画の地面にそのまま一致する。[^code] [^three]
- `terrainCompute.ts`・`terrain.worker.ts`: 4 枚の DEM を `slice` で写して転送し、元の配列は運転中の高さの照会と失敗時の計算に残す。Worker は 4 つの配列（位置・UV・索引・法線）を転送して返す。依頼は id で対応付ける。
- `terrain.ts`: 返答の属性と境界を BufferGeometry に付け、**返答が届いた時の原点**で置く（頂点はチャンクの ECEF 中心からの差なので、待つ間の原点変更で作り直さない）。写真・水域の切り抜き・コライダーは同じ頂点と三角形を使う。`dispose` は Worker と待ちを終え、DEM の読み込み後・返答後・分割中のどこからもメッシュを足さない。失敗したチャンクは `terrain_build_failed` を warn し、次の `update` でもう一度頼まれる。

# フォールバックと記録

Worker の作成・`postMessage`・実行時エラー・`messageerror`・返答のエラー・30 秒のタイムアウトのどれでも、`terrain_worker_failed` を 1 回 warn し、待っていた依頼と以後の依頼を同じ `terrainSteps` で計算し直す。`SerialWork` で順に回し、`FrameWork` の 4 ms（読み込み画面の下は `FrameWork.coveredBudgetMs` の 32 ms）でフレームを返す。短いチャンクでも最後に 1 フレーム返し、いくつもの短い準備が 1 つの microtask の列に積まれないようにした。[^code] [^tests]

`terrain_chunk_prepared` にチャンクの key・backend・頂点数・計算・準備・送信・メインの ms・待ち・最大の slice・yield を残し、依頼から返答まで 1 つの span（`terrain-<n>`）で追える。`just measure-frame-attribution` の候補 #17 は、`buildChunk` に加えて `terrainData.ts`・`terrainCompute.ts` の関数にも当たるようにした（移した後の分割版がページで走っても 0 と読まないため。#8・#14 の作り直しと同じ）。[^tests]

# 実地形 50 チャンクとの一致と時間（main 56e58ea6 の同期版との比較）

M2 Max（12 コア）・ヘッドレス Chrome 158・WebGPU・夜雨・seed 20261006。東京駅とワープした吾妻橋で表示中の地形を 25 チャンクずつ、計 50 チャンク・211,250 頂点を取り、4 枚の DEM・ジオイド・座標と入力の SHA-256 を記録した。[^parity]

比較元は 56e58ea6 の `buildChunk` の準備の部分を切り出し、同じ版の `DemStore`・`Geoid` と同じページの three で回した物。**Worker・分割版・ゲームが取り付けた物の 2,919,450 値が Object.is で全部一致**した（位置・UV・索引・法線・ECEF 中心・box の最小最大・sphere の中心と半径）。時間を測った 12 回（3 経路 × 4 回、順を交互）の出力も全部照合した。[^parity] [^reference]

| 50 チャンク × 4 回（200 依頼、load 13.4 → 8.0） |     同期版（main） |                Worker |    分割フォールバック |
| ----------------------------------------------- | -----------------: | --------------------: | --------------------: |
| メイン CPU 合計                                 |           562.2 ms |               19.5 ms |              435.8 ms |
| 1 依頼のメイン CPU 中央値 / 最大                |       2.8 / 4.0 ms |          0.1 / 0.2 ms |          2.1 / 3.3 ms |
| 計算の合計                                      |           562.2 ms |              379.1 ms |              434.5 ms |
| 1 依頼の待ち 中央値 / p95 / 最大                | 2.8 / 3.5 / 4.0 ms | 23.7 / 29.0 / 31.7 ms | 24.6 / 30.3 / 32.2 ms |
| 最長フレーム / 50 ms 超（4 回とも）             |        33.4 ms / 0 |           33.5 ms / 0 |           33.4 ms / 0 |
| 描画へ返した回数                                |                  0 |            （Worker） |                   200 |

- Worker のメイン CPU 19.5 ms は、準備（Worker の用意）2.3 ms と DEM のコピー・送信 17.2 ms。DEM の読み込みとジオイドの写し、返答のログ・属性の取り付け・コライダー・描画は入らない。部品のメイン CPU であり、ゲーム全体の FPS の改善率ではない。
- Worker の計算（1 チャンク約 1.9 ms）は同期版（約 2.8 ms）より短い。画素ごとの文字列キーと Map の照会が無いため。ただし返答を待つ時間は同期版より長く、チャンクが画面に出るのは 1 チャンクあたり約 20 ms 遅れる。
- 分割版は 1 チャンクの最後に必ずフレームを返すので、200 依頼で 200 回描画へ返した。最大の slice は 3.3 ms。
- 比較の間の warn は意図したフォールバックの試験の `terrain_worker_failed` 1 件だけ、error は 0。[^logs]
- 92421063（#12 の経路探索・#15 の建物の材質の保持が入った main）に載せ直した後にもう 1 回測り、2,919,450 値が再び全部一致した。メイン CPU 合計は同期版 617.3 ms・Worker 22.6 ms・分割版 472.2 ms、1 依頼の最大 11.3・0.2・3.3 ms、待ちの中央値 3.0・26.0・28.0 ms（load 6.8 → 50.8 で、終わりに別の走りが重なった）。[^parity]

# 夜雨の実プレイ

Profiler なし。場面ごとの最長 rAF 間隔 / 50 ms 超の回数（ms / 回）。ホストの load average（1 分）は走りの始め → 終わり。ヘッドレス Chrome のフレームは 16.7 ms 刻みで来るので、33.4・50・66.7 ms は 2・3・4 フレーム分。[^gameplay]

| 場面            | 移植 1（6.7 → 14.0） | main 1（14.0 → 52.8） | 移植 2（52.8 → 18.5） | main 2（18.5 → 16.6） |
| --------------- | -------------------- | --------------------- | --------------------- | --------------------- |
| 通常走行 2 回   | 49.9・49.9 / 0・0    | 66.6・33.5 / 2・0     | 50.1・33.5 / 1・0     | 33.5・33.4 / 0・0     |
| 道路の更新 3 回 | 50.0・50.0・50.1 / 1 | 50.1・50.0・50.0 / 3  | 49.9・50.0・49.9 / 0  | 50.0・50.1・50.0 / 3  |
| 原点変更        | 66.7 / 4             | 66.6 / 1              | 50.1 / 1              | 50.1 / 9              |
| 新地域          | 533.4 / 26           | 633.3 / 41            | 483.3 / 19            | 583.3 / 30            |
| 連続ワープ      | 233.3 / 20           | 233.2 / 24            | 183.4 / 16            | 183.3 / 18            |

- triage の合格条件だった「通常走行・更新・原点変更で 50 ms 超 0 回」は、移植（0〜1・0〜1・1〜4 回）でも main（0〜2・0〜3・1〜9 回）でも満たさない。ヘッドレスの 3 フレーム分（50.0・50.1 ms）がどちらに入るかの揺れで、main と同じ程度。
- 移植の 2 回とも、新地域 37・連続ワープ 32 チャンクが全部 backend worker。メイン CPU の合計は新地域 5.3・4.8 ms、連続ワープ 2.8・2.1 ms、1 チャンクの最大 2.1・1.6 ms（新地域）・0.2 ms（連続ワープ）、返答待ちの最大 59〜248 ms。`terrain_worker_failed`・`terrain_build_failed`・`uncaught_error`・`log_schema_invalid` は 0。道路と駐車車両の資源の再利用、原点変更中の地理位置、連続ワープの最後の目的地、DEM の Worker の一致、セッションの検査も 4 本とも通った。
- 着地までの時間（`warp_landed.durationMs`）は新地域が移植 2.4・2.1 s、main 2.8・2.6 s、連続ワープが移植 2.0・1.7 s、main 2.1・1.9 s。返答待ちが増えた分で遅れてはいない。
- **新地域の 480〜630 ms の停止は main にもある**（Phase 0 の帰属では影のパスのノードの組み立てが大半。perf-baseline.md）。この 4 回では移植の方が短かったが、load が 7〜53 で揺れ、2 回ずつでは走りごとの差の方が大きいので、改善率は主張しない。[^related]
- CPU プロファイル（QA_PROFILE=1、新地域・連続ワープ、load 移植 6.7 → 7.5、main 7.5 → 7.7）で、スタックに `buildChunk` か `terrainData.ts`・`terrainCompute.ts` を含む標本の時間は **main 122.1・93.0 ms → 移植 25.1・11.1 ms**。main の上位は `sampleGlobal` 23.7・28.8 ms、法線の `fromBufferAttribute` 22.9・27.2 ms、`buildChunk` 自身 18.6・7.5 ms、境界の `setFromBufferAttribute` 12.9・6.0 ms。移植に残るのは端末へのログ（consoleSink）、`buildChunk` が始める DEM・写真の取得（`fetch`・`fetchPixels`・`loadImagery`）、DEM のコピーと送信（`terrainCompute.ts`）で、取得の分は main にもある。同じ走りの最長フレームは新地域 566.7 / 633.4 ms、連続ワープ 183.4 / 233.3 ms。
- 画面（部品計測の最後の night-rain.png、吾妻橋二丁目）: 濡れた路面と横断歩道・両側の建物・窓の雨滴・ナビ・ミニマップが出ている。目視で、画素の比較ではない。
- 端末のログ: 移植・main のどのセッションも warn は `guide_board_invalid` 2 件（main の写しにも同じ 2 件）だけで、error は 0。`just trace-span terrain-23` で 1 チャンクの span が 1 行（worker、計算 9.3 ms・メイン 0.4 ms・待ち 68.6 ms）で追えた。[^logs]

# 描画の地面との整合

`just check-ground`（移植の開発サーバー）は 60 合格・0 不合格（9 は対象なし）。道路の中心線の 22,878・37,477 点で groundY（`DemStore.vertex` の格子）と描画の地面の差は最大 0.0002・0.002 m で、Worker が作った頂点が main の「描画の地面に立つ」約束を保つ。柱・人・歩道・置いた車・床版の端と首都高の terrainAt（前の式と 0.00001 m 以内）・5 か所の水位・groundY の時間（旧の 0.97・0.98 倍）も合格。check-ground の 13 セッションの地形は全部 backend worker（各 49〜86 チャンク）で、`terrain_worker_failed`・`terrain_build_failed`・error は 0。warn は首都高の標識の `entrance_board_unplaced` 13・`sign_faces_unmounted` 4・`sign_face_layers_short` 1、`car_respawned` 3、潮位表の取得失敗 1。[^ground] [^logs]

# 10 月の旧 PR から変えたこと・引き継がないこと

- 旧 PR は #16（建物の外壁の Worker）の上にあったが、#17 が使う `FrameWork`・`SerialWork`・`log`/`warn`・`newSpan` は main にあり、#16 のコードは要らない。`perf-road-streaming.mjs` に足したのは地形の 6 ファイルのハッシュと `terrain_chunk_prepared`・失敗のイベントだけで、main に無い建物のファイルは入れていない。[^october]
- 比較元を 10 月の 05e60e86（main の履歴に無く、旧スタックのブランチを消すと消える）から移植の土台 56e58ea6 に替え、`QA_REFERENCE` で替えられるようにした。DevTools のポートは `QA_PORT`、配っている木の build ラベル（servedBuild.ts）と load average を始めと終わりに記録する。just のレシピは tsx で走らせる。
- 10 月の後に main に入った「地面は 1 つ」（terrain-and-geoid.md）に合わせた。柵の tests/groundSource.test.ts は DEM を読む呼び出しを許可リストと照らすので、メッシュの画素の読み手を terrain.ts の `this.dem.sampleGlobal(…)` から `this.dem.loadTerrainInput(x, y)` に替え、柵が `loadTerrainInput` も数えるようにした（生のタイルを別の所が読み始めれば落ちる）。`DemStore.vertex`・`terrainSurface.ts`・terrain-and-geoid.md が指していた buildChunk の `sampleGlobal` も `terrainData.ts` の `terrainSteps` に直した。
- 10 月の記録の訂正（連続ワープの道路 Worker の返答コールバック約 7.7 ms は RoadGraph の復元時間ではない）は、道路 Worker の話でこの PR の対象ではないので、ここには写さない。
- 10 月の記録（M2 Max・Chrome 154・旧スタックの上で 200 依頼のメイン CPU 488.5 → 19.4 ms、1 依頼の最大 10.5 → 1.4 ms、新地域 66.7 ms・連続ワープ 83.3 ms）は、コード（#16 込みのスタック）もホストも違うので比べない。

# 残ること

- 返答待ち（この負荷で 1 チャンク 20〜30 ms、実プレイで最大 248 ms）の間、そのチャンクは描かれず、遠景の地面（farGround）がその場所に出る。コライダーも返答の後なので、到着の判定（`hasColliderAt`）はその分だけ後になりうる。着地の時間はこの 4 回では延びていない。
- Worker が失敗した端末では、分割版が 1 チャンクに約 2〜3 ms を数フレームに分けて使い、200 依頼で約 440 ms のメイン CPU になる（main の同期版の 8 割）。
- 新地域・連続ワープの数百 ms の停止は、地形の準備を外した後も残る（影のノードの組み立て・シェーダー・道路の取り付けなど。perf-baseline.md）。

[^code]: 標高・頂点・法線・境界の切り出し、Worker と分割版、最新の原点での取り付け。

[^reference]: 比較元に固定した main の同期の準備。

[^three]: 法線の演算と Float32 への書き戻しの参照。

[^tests]: 値・転送・失敗・破棄・原点変更・柵・帰属の回帰検査。

[^parity]: 実地形 50 チャンクの全値の一致とメイン CPU。

[^gameplay]: 夜雨の 8 場面の rAF 間隔、ワープの CPU プロファイル。

[^ground]: 描画の地面と置いた物・床版・水位の一致。

[^logs]: 端末へ送った warn・error と span。

[^october]: 10 月の旧スタックの上の元の変更。

[^related]: 地面を 1 つにする条件と、新地域の停止の帰属。
