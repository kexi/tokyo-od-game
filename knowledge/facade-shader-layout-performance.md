---
type: Metric
title: "近景の外壁シェーダーを頂点構成ごとの代役で持ち続ける（性能 PR #24 の作り直し）"
description: "three は、同じキーを使う最後の render object が消えると外壁のノードの組み立て（nodeBuilderState）を捨てる。main 665dad58 では、隠れたタイルも材質を持ち（#15）、タイルは見せる前に compileAsync で準備される（#19）。そのため、フレームの中で外壁を組み立てることはもう無い（実ゲームの全場面で 0 回）。残っていたのは、ある構成のタイルがまだ無いとき（読み込み）と、すべて CPU のキャッシュから消えた後。そのときは、次のタイルの準備が外壁を非同期に組み立て直していた。実タイルの 3 構成について、描かない 3 頂点の代役を tileset が着いた時点で組み立て、材質を持ち続ける。代役の組み立てはタイルの準備と同じ列（shaderWork）に並べる。main と交互に 3 往復した夜雨の実ゲームで、タイルの準備の中の外壁の組み立ては、読み込みが 3 → 0 回（64〜70 ms）、近景の全タイルを捨てて読み直す場面が 3 → 0 回（63〜82 ms）だった。8 ms 以上かかった読み込みのタイルの準備は 3 → 0〜1 件。代役の組み立ては読み込みごとに 3 回（60〜73 ms）。15 場面すべてで、タイルの鍵を代役が持ち、three のキャッシュにも残っていた。部品の場面では、両 backend・昼夜・全窓設定・設定の変更の 16 条件で 13,107,200 の画素値が一致した。破棄の後に読み直したタイルの準備は、中央値 44.3 → 0.8 ms。フレーム時間は、665dad58 の perf-road-streaming で coldWarp の最長が 5 組とも枝で長かった（中央値 633 → 733 ms）が、レビューが 5730c20a で main・枝・枝・main の順に 6 組取り直すと main 中央値 533 ms・枝 567 ms で、差は main どうしの幅 133 ms の内側だった。良くなったとも悪くなったとも言えない。10 月の PR の 2 構成と数値は引き継がない。"
tags: [rendering, plateau, testing, logging]
status: draft
stale_after: 2027-06-09T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-09T00:45:00Z }
verified:
  - { by: process:measure-facade-layouts-parity-16-conditions-on-665dad58, at: 2026-12-09T00:07:55Z }
  - { by: process:measure-facade-layouts-3-alternating-rounds-on-665dad58, at: 2026-12-09T00:27:40Z }
  - {
      by: process:perf-road-streaming-2-rounds-warps-3-rounds-and-profile-alternating-on-665dad58,
      at: 2026-12-09T00:41:46Z,
    }
  - { by: process:vitest-facade-layouts-wiring-and-qa-analysis-on-665dad58, at: 2026-12-09T00:05:00Z }
  - { by: process:just-check-all-and-vite-build-on-5730c20a-rebased-not-remeasured, at: 2026-12-09T00:58:16Z }
  - {
      by: process:review-remeasure-on-5730c20a-facade-layouts-webgl2-and-perf-road-streaming-6-pairs,
      at: 2026-12-09T02:00:00Z,
    }
sources:
  - id: code
    resource: ../src/world/facadeShaderLayouts.ts（FacadeShaderLayouts・SURVEYED_LAYOUTS・STAND_IN_NAME）, ../src/world/buildings.ts（createTiles の load-tileset、prepareTile、precompile・prepareFacades）, ../src/main.ts（precompile）, ../src/logEvents.ts（facade_layouts_failed）
    title: 代役メッシュ、組み立てる時点と列、失敗のログ
    author: claude-opus-5-5
  - id: installed
    resource: ../node_modules/three/src/renderers/common/RenderObject.js（getGeometryCacheKey・getCacheKey・getDynamicCacheKey）, ../node_modules/three/src/renderers/common/nodes/NodeManager.js（getForRender・delete）, ../node_modules/three/src/renderers/common/Renderer.js（compileAsync・needsFrameBufferTarget）, ../node_modules/three/src/renderers/common/RenderContexts.js（get）
    title: three 0.186.1 のキーの作り方と、最後の render object とともに組み立てを捨てる処理
  - id: tests
    resource: tests/facadeShaderLayouts.test.ts（3 構成の three の geometry キー、頂点の解放と材質の保持、材質の version と again での組み立て直し、組み立て中の共有と破棄、失敗の再試行）、tests/buildingsFacadeLayouts.test.ts（本物の Buildings で、生成時は組み立てず load-tileset で 1 回、タイルの準備の前は夜の窓の変更の後だけ組み立て直し、precompile で再び。代役とタイルの組み立てが重ならない。失敗はログに書いて reject せず、タイルの準備は続く）、tests/deckCutWiring.test.ts（タイルの組み立ての途中で床版が来ても切る。代役の組み立てが先に来るので、止める組み立てをタイルの物に絞った）、facadeLayoutsQa のテスト（git:9501f48、2026-12-22 に削除）（QA の集計と代役のメッシュ名が src と同じこと）、tests/log.test.ts（facade_layouts_failed の見本）
    title: 代役と配線と QA の集計のテスト
    author: claude-opus-5-5
  - id: survey
    resource: scripts/qa/facade-layouts.ts の layouts（タイルの外壁の組み立ての geometry キーの数え上げ）。前の担当が 2026-12-08 に 56e58ea6 で、この作り直しが 92421063・7c8acaa8・4d6aa55e・665dad58 で、東京駅・吾妻橋・東京駅へ戻る場面を数えた。結果はローカル保存（作業木の .qa/facade-layouts/）
    title: 実タイルの頂点構成
    author: claude-opus-5-5
  - id: parity
    resource: scripts/qa/facade-layouts-parity.html と scripts/qa/perf-facade-layouts.mjs（just measure-facade-layouts-parity）。665dad58 + この変更（未コミット）の開発サーバー（vite 6561、DevTools 6562、served 665dad58+ebf553@0.1.0 が始めと終わりで同じ）、2026-12-09T00:07:55Z、ロード 20.1 → 20.1。結果は作業木の .qa/perf/2026-12-09T00-07-55-415Z-facade-layouts/report.json（ローカル保存）
    title: 部品の場面の画素・組み立て・準備の時間・鍵（16 条件）
    author: claude-opus-5-5
  - id: ingame
    resource: scripts/qa/facade-layouts.ts（just measure-facade-layouts、--modes coldWarp,latestWarp,purge）。1 台の開発サーバー（vite 6561）で、buildings.ts・main.ts・logEvents.ts を main 665dad58 と枝の物に入れ替えて交互に 3 往復した（走りの途中では入れ替えない。served は main 665dad58+1634e6、枝 665dad58+ebf553 で、どの走りも始めと終わりで同じ）。2026-12-09 00:08〜00:27Z、ロード（1 分）14.5〜25.1。結果は作業木の .qa/facade-layouts/ab-main-1〜3.json・ab-branch-1〜3.json（ローカル保存）。入れ替えの手順は一回きりのスクリプトで、リポジトリには入れていない
    title: 実ゲームの夜雨の読み込み・ワープ・全タイルの読み直し（交互 3 往復）
    author: claude-opus-5-5
  - id: streaming
    resource: scripts/qa/perf-road-streaming.mjs（プロファイラなし）を同じ入れ替えで交互に。既定の 8 場面を 2 往復（00:10〜00:24Z）、QA_PROFILE=1 QA_MODES=coldWarp,latestWarp を 1 本ずつ（00:27〜00:30Z）、QA_MODES=recenter,coldWarp,latestWarp を 3 往復（00:31〜00:41Z）。DevTools 6563、ロード 14.3〜31.1。結果は作業木の .qa/perf/2026-12-09T00-10-25-677Z〜00-40-21-735Z-streaming（ローカル保存）
    title: ゲーム全体のフレーム時間と CPU プロファイル
    author: claude-opus-5-5
  - id: earlier
    resource: 同じ facade-layouts.ts を 4d6aa55e（#19 の前）で同じ交互 3 往復（2026-12-08 23:28〜23:47Z、ロード 9.4〜40.1。作業木の .qa/facade-layouts/4d6aa55e/）、92421063 の main を 1 本（同じフォルダの main-92421063-1.json）、部品の場面の #19 の前の版を 4d6aa55e と 7c8acaa8 で各 1 本（.qa/perf/2026-12-08T23-51-19-317Z・23-23-56-624Z-facade-layouts）。前の担当の 56e58ea6 の main の 1 本（2026-12-08、その担当の作業木の .qa/facade-layouts/before-1.json）。どれもローカル保存
    title: 載せ替えの途中の計測
    author: claude-opus-5-5
  - id: retained
    resource: building-gpu-cache-performance.md
    title: "#15: 隠れた近景のタイルの材質を CPU の破棄まで持つ（ワープの外壁の組み立てが 1 → 0 回になった）"
  - id: prepared
    resource: building-shader-performance.md
    title: "#19: 近景のタイルを見せる前に compileAsync で準備する（フレームの中の組み立てを無くした）"
  - id: october
    resource: https://github.com/kexi/tokyo-od-game/blob/a0f4fb0f/knowledge/facade-shader-layout-performance.md
    title: 10 月の PR #24 の記録（積み重ねた PR の上の 2 構成と、その時の計測）
---

# 何を変えたか

2026-12-22 の時点では履歴: この節より下の数字は three.js 時代の描画のもの。計測に使った `just measure-facade-layouts`（facade-layouts.ts）と `just measure-facade-layouts-parity`（perf-facade-layouts.mjs と facade-layouts-parity.html） は、three.js を読むので今の版では動かず、[ネイティブ WebGPU](native-webgpu.md) の作業で削除した（最後の版は git の 9501f48）。今のレンダラーはパイプラインをシェーダーの文と固定の状態で持ち、タイルが消えても捨てない。代役は、最初のタイルが来る前と夜の窓を変えた直後に外壁のパイプラインを先に作る役だけが残っている。

three 0.186 の WebGPU の描画（WebGL2 の代わりも同じ仕組み）は、render object のキーごとに外壁のノードの組み立て（`nodeBuilderState`）を `nodeBuilderCache` に持つ。同じキーの render object がすべて消えると、その組み立ても捨てる（`NodeManager.delete`）。キーに入るのは次のもの。[^installed]

- 材質の値
- geometry の全属性の名前・stride・offset・itemSize・normalized と、索引の有無（`getGeometryCacheKey`）
- 描く先の render context と `receiveShadow`
- 場面の照明・霧・環境（`getDynamicCacheKey`）

近景のタイルの外壁の材質は 1 メッシュに 1 つ（`facadeMaterial`）で、材質を dispose するとその render object も消える。

`src/world/facadeShaderLayouts.ts` の `FacadeShaderLayouts` は、実タイルの頂点構成ごとに 3 頂点の代役メッシュを 1 つずつ作る（`SURVEYED_LAYOUTS`、3 構成）。[^code]

- 代役は自分の外壁の材質を持ち、場面には足さない。これを `compileAsync` で組み立てる。
- 組み立てが済んだら頂点バッファを捨て、材質は持ち続ける。代役の render object が組み立てを握るので、その構成のタイルが 1 枚も残っていなくても、次のタイルは同じキーで引ける。
- メッシュの名前は `STAND_IN_NAME`。QA はそれで代役とタイルを見分ける。

組み立てる時点（`Buildings`）。どれも、タイルの準備（#19 の `prepareTile`）と同じ列 `shaderWork` に並べる。[^code] [^prepared]

- **近景の tileset が着いたとき**（`load-tileset`）。この後でタイルのモデルのダウンロード・解析・外壁属性の Worker（#16）を待つので、最初のタイルの準備はもう組み立てを待たない。
  - 生成時に組み立てない理由: 場面の環境（`scene.environment`、キーの一部）は最初のフレームで置かれる。生成時に組み立てると、どのタイルも使わないキーになる。
- **タイルの準備ごと、タイルの compileAsync の前**（`prepareTile` の初め）。材質の version が前の組み立てのときと同じなら何もしない。夜の窓の変更（`setWindows` で version が上がる）や、失敗の後だけ組み立て直す。
- **読み込み画面の precompile**（main.ts）。`again` で組み立て直し、読み込み画面はそれを待つ。照明・霧・環境が遊び始めの形になっているのはここだけだから。キーが変わっていなければ何も組み立てない（実ゲームでも、代役の組み立ては 1 回の読み込みで 3 回だけだった）。
- 失敗は `facade_layouts_failed`（warn）に書き、読み込み画面にもタイルの準備にも投げない。タイルは自分の準備で外壁を組み立て、次のタイルの準備でやり直す。[^tests]

**同じ列に並べる理由**: 代役の組み立ての途中にタイルを compileAsync すると、タイルも同じキーを自分で組み立てる。2 つの組み立てが順にキャッシュに入り、`NodeManager.delete` は消える render object が使っていた組み立ての数でキーを消す。そのタイルが消えるとキャッシュからキーが消え、代役の組み立ては誰にも渡らなくなる。最初の版は tileset の着いた時点で列の外で組み立てていて、この競り合いを測る印（下の「はぐれた鍵」）を QA に足した。#19 が main に入った後は同じ列に置けた。[^installed]

`Buildings` には dispose が無い（ページの間ずっと生きる）ので、`FacadeShaderLayouts.dispose` を呼ぶ所はない。テストと部品の場面だけが使う。

# 10 月の PR とトリアージから変えたところ

- **#15 と #19 で前提が変わった。** 10 月の PR は、隠れたタイルの材質も `UnloadTilesPlugin` が dispose していた頃のものだった。その頃はワープのたびに外壁を組み立て直していた（前の担当の 56e58ea6 の計測で、新地域・連続ワープとも 1 回ずつ 20〜22 ms）。[^retained] [^prepared] [^earlier]
  - #15（`BuildingGpuUnloadPlugin`）が入った 4d6aa55e では、ワープの組み立ては 0 回だった。読み込みと全タイルの読み直しでは、フレームの中の組み立てが 3 回ずつ残っていた。
  - #19 が入った 665dad58 では、その 3 回はタイルの準備（非同期）に移り、フレームの中の組み立ては 0 回になった。
  - この変更が減らすのは、その準備の中の組み立て。フレームの止まりではない。
- **2 構成から 3 構成にした。** 10 月の PR の構成は、非 interleaved の Float32 の `_batchid` と、interleaved の `_feature_id_0`（Uint16・stride 2）の 2 つだった。いまの実タイルの外壁を組み立てた geometry のキーは次の 3 つで、前者はどれとも一致しなかった。[^survey]
  - `_batchid,4,1,facade,2,normal,3,position,3,index,`（Uint8 の stride 4）
  - `_batchid,2,1,…`（Uint16 の stride 2）
  - `_feature_id_0,2,1,…`
- **土台にしていた PR #23 の物は持ってこなかった。** #23 は閉じたまま（マージされていない）。この変更が使うのは、main に入った #19 の `prepareBuildingShaders`・`prepareTile`・`shaderWork` だけ。
  - 代役の `castShadow` も付けない。キーに入らず、`compileAsync` は影のパスを組み立てない。
  - 10 月の PR は #19 の部品の場面（`building-shader-parity.html`・`perf-building-shaders.mjs`）に代役の条件を足していた。ここでは代役だけの部品の場面（`scripts/qa/facade-layouts-parity.html`・`perf-facade-layouts.mjs`・`just measure-facade-layouts-parity`）を別に置いた。#19 の場面は main のまま変えていない。
  - `perf-road-streaming.mjs` の buildAsync の包みも持ってこなかった。足したのは、報告に残すソースの一覧への 1 行だけ。
- **QA の見分け方を直した。** 前の担当の `scripts/qa/facade-layouts.ts` は、近景のタイルの group の下にあるかでタイルと代役を分けていた。#15 の後は、隠れたタイルはどこにもぶら下がらない。そのため main で、隠れたタイルの外壁を代役と数えていた（代役の無い main で「タイルの鍵を代役が覆う」と出た）。[^code]
  - いまは代役をメッシュの名前で見分け、ほかの外壁はすべてタイルの物と数える。
  - 代役の組み立てが three のキャッシュに残っているか（はぐれた鍵）も、各場面の終わりに見る。
  - 8 ms 以上かかったタイルの準備（`building_shader_prepared`）の件数と時間も、場面ごとに足す。

# 部品の場面（just measure-facade-layouts-parity）

8 棟（3 構成を順に、UV なし、ID は interleaved）を 1 枚のタイルとして描く。続けてタイルを捨て（geometry と材質を dispose、dispose-model と同じ）、同じ 8 棟の新しいタイルを描く。

- 各タイルは、見せる前に `prepareTile` と同じく準備する: 代役を求め（代役ありのとき）、続けてタイルを `prepareBuildingShaders` し、その時間を測る。
- 代役なし（main と同じ）と、代役あり（最初のタイルの前に組み立てる）を、条件ごとに順番を入れ替えて描いた。
- 条件は 16: WebGPU・強制 WebGL2 × 昼・夜雨 × 窓 flat・lit・rooms・途中の設定変更（flat で描き、捨てた後に rooms へ変える）。PCF の太陽の影（`useStableShadows`）、320×320・RGBA・AA なし。

665dad58 で、16 条件ともすべての検査を通った（ロード 20.1）。[^parity]

- 初めのタイルと読み直したタイルの画像は、代役の有無で一致した。合計 **13,107,200 の 8 bit の値の差が 0**。
- タイルの準備の中の外壁の組み立ては、代役なしで初め 3 回・読み直し 3 回（16 条件で 96 回、837.0 ms）。代役ありでは **0 回**。フレームの中の組み立ては両方とも 0 回。
- タイルの準備の時間（初めと読み直しの 32 回）:
  - 代役なし: 23.5〜70.1 ms、中央値 44.3 ms。ほかに 1,061.8 ms・1,273.4 ms の 2 回がある。どちらも、その条件で先に走った代役なしの側の初めの準備で、ブラウザがまだその窓の変種を作っていなかった。
  - 代役あり: 0.4〜1.6 ms、中央値 0.8 ms。
- 代役の組み立ては非同期で 3 回（設定変更の条件は 6 回）、16 条件で合計 507.4 ms。
- 代役ありでは、タイルが描いた外壁の main パスの鍵を代役がすべて持ち、代役の組み立ては three のキャッシュにある物と同じだった。全部を dispose した後のノードの組み立ての数は、代役の有無で同じ（1、床の分）。
- 10 月の記録には、UV ありの箱と UV なしの代役で比べたため、画像は一致しても別のキーを組み立てていた失敗がある。それで、この場面では鍵の一致を有効の条件に入れた。[^october]
- 同じ場面の #19 の前の版（タイルを準備せずに描く）を 4d6aa55e と 7c8acaa8 で 1 本ずつ走らせた。どちらも 16 条件が有効で、フレームの中の組み立ては初め・読み直しとも各 3 → 0 回だった。[^earlier]

# 実ゲームの前後（main 665dad58 と交互に 3 往復）

夜雨・seed 20261006・traffic=full・WebGPU（HeadlessChrome 158）・M2 Max。場面は次の 5 つ。

- load: 読み込み画面が閉じるまで
- drive: 東京駅から 30 秒と道路の準備
- coldWarp: 未読込の吾妻橋へ
- latestWarp: 新宿へのワープを東京駅で置き換える
- purge: 近景の全タイルを CPU のキャッシュから一度に捨て、読み直して 10 秒

purge は LRU の上限を 0 にして `unloadUnusedContent` を 1 回呼ぶ。毎回 636〜657 件が全部消え、212 枚を 5.6〜6.9 秒で読み直した。LRU が最後のタイルを捨てるときを、全構成まとめて起こしたもの。各セルは 3 往復の値。[^ingame]

| 場面                        | タイルの準備の中の外壁の組み立て: main | 枝        | 枝の代役の組み立て                    |
| --------------------------- | -------------------------------------- | --------- | ------------------------------------- |
| load                        | 3 / 3 / 3 回（70.1 / 64.1 / 66.3 ms）  | 0 / 0 / 0 | 3 / 3 / 3 回（72.8 / 60.0 / 61.0 ms） |
| drive・coldWarp・latestWarp | 0                                      | 0         | 0                                     |
| purge                       | 3 / 3 / 3 回（82.0 / 62.8 / 72.8 ms）  | 0 / 0 / 0 | 0                                     |

- フレームの中の外壁の組み立ては、両側の 30 場面すべてで 0 回（#19）。
- 8 ms 以上かかったタイルの準備（`building_shader_prepared`）:
  - load: main 3 / 3 / 3 件（165.0 / 143.5 / 203.1 ms、最長 80.7 / 68.8 / 132.9 ms）→ 枝 1 / 0 / 0 件（11.0 ms）。
  - purge: main 3 / 3 / 4 件（514.9 / 283.4 / 414.5 ms）、枝 3 / 3 / 3 件（349.0 / 384.2 / 339.8 ms）。読み直しの初めの数枚は、外壁を組み立てなくても 100 ms 以上待つ（影の写しなどほかの組み立てと、負荷の下の GPU の待ち）。差は読めない。
- 枝の 15 場面すべてで、タイルの外壁の main パスの鍵 3 つを代役が持ち（覆わない鍵 0）、代役の組み立ては three のキャッシュにある物だった（はぐれた鍵 0）。代役の組み立ては読み込みごとに 3 回だけなので、precompile の組み立て直しはキーを変えなかった。
- 影のパスの組み立て（材質ごとの影の写し、#147）は変わらない。load は main 107〜158 回、枝 117〜129 回。
- 実タイルで組み立てた全体の量は読み込みでは同じ（タイルの 64〜70 ms が代役の 60〜73 ms に替わる）。減るのは、全構成のタイルが消えた後の読み直しの 63〜82 ms と、読み込みの最初のタイルの準備の待ち。

## 載せ替えの途中（4d6aa55e、#19 の前）

同じ交互 3 往復を 4d6aa55e でも取った。この時はタイルの準備が無く、外壁はフレームの中で組み立てていた。[^earlier]

- load: main 3 / 3 / 3 回（52.7 / 52.2 / 83.8 ms、1 回の最大 18.2〜29.4 ms）→ 枝 0 回。
- purge: main 3 / 3 / 3 回（67.7 / 58.0 / 75.9 ms）→ 枝 0 回。
- ワープは両側 0 回。
- 92421063 の main の 1 本も、load 3 回（48.9 ms）・ワープ 0 回だった。

## フレーム時間（どちらとも言わない）

ほかの担当の計測と同じ機械で、ロードアベレージ（1 分）は 14.3〜31.1。[^streaming]

- facade-layouts の場面の最長フレーム（main → 枝）:
  - load: 333 / 517 / 500 → 533 / 317 / 333 ms
  - coldWarp: 717 / 667 / 700 → 633 / 600 / 567 ms
  - purge: 117 / 83 / 117 → 100 / 133 / 850 ms（枝の 850 ms は 1 本だけ）
- perf-road-streaming（プロファイラなし）。errors はどの走りも 0。
  - 既定の 8 場面を 2 往復。通常・道路更新・原点変更の最長は main 50.0〜66.7 ms、枝 50.0〜83.3 ms。coldWarp は main 599.9 / 616.6 ms・枝 733.4 / 733.3 ms、latestWarp は main 183.4 / 183.3 ms・枝 233.3 / 200.0 ms。
  - ワープだけ 3 往復。coldWarp は main 650.0 / 683.3 / 633.3 ms・枝 666.7 / 716.6 / 733.4 ms、latestWarp は main 150.0 / 216.6 / 200.0 ms・枝 183.4 / 199.9 / 216.7 ms。
- プロファイラありの 1 本ずつ: coldWarp main 750.0 ms・枝 666.7 ms、latestWarp main 200.0 ms・枝 200.1 ms。
- **coldWarp の最長は、perf-road-streaming では 5 組とも枝が長い**（main 599.9〜683.3 ms・中央値 633.3、枝 666.7〜733.4 ms・中央値 733.3）。facade-layouts の 3 組とプロファイルの 1 組では、逆に枝が短い。perf-road-streaming の報告で見たこと:
  - 最長のフレームは、両側とも `tick`（main.ts）1 回の 595〜744 ms。
  - その場面の同期の組み立ては main 218〜241 回（451〜597 ms）、枝 216〜240 回（536〜610 ms）。外壁は両側とも 0 回で、ほかの材質（影・水の壁・車・信号など）の物。
  - `buildings.update` の CPU は平均 main 1.74〜2.24 ms・枝 1.88〜2.22 ms で変わらない。
  - 枝がワープで足すのは、タイルごとに代役の版を比べる処理だけ（組み立ては 0 回）。
  - 原因は特定していない。
- **5730c20a での取り直し（レビュー）では再現しなかった。** 既定の 8 場面を main・枝・枝・main の順に 6 組 12 本（ロード 5.8〜18.3、errors 0）。coldWarp の最長は main 633・517・533・533・500・600 ms（中央値 533）、枝 600・567・533・517・567・583 ms（中央値 567）で、差 33 ms は main どうしの幅 133 ms の内側。latestWarp は両側とも中央値 150 ms。通常・道路更新・原点変更の最長は main 33〜83 ms、枝 33〜67 ms。coldWarp の最長は外壁以外の同期の組み立て（main 95 回 368 ms、枝 95 回 449 ms）による物で、この変更の前からある。
- 同じ取り直しで、facade-layouts の 5 場面は load が main 3 回（51.7 ms）→ 枝 0 回（代役 3 回 61.0 ms）、purge が main 3 回（49.1 ms）→ 枝 0 回。8 ms 以上の読み込みのタイルの準備は main 8 本とも 3 件（21〜83 ms）、枝は 16 本中 15 本で 0 件。

# 確かめていないこと・残ること

- 調べた 3 構成以外の頂点構成は、前と同じくタイルの準備で組み立てる。
- 代役は、タイルの準備と同じ列で組み立てるので、競り合いは起きない作り。この機械の 15 場面では、はぐれた鍵は 0 だった。遅い端末・スマホでは見ていない。
- 遊んでいる途中で照明・霧・環境のキーが変わると、代役は古いキーを持ったままになる。たとえば 画質 › 空の映り込み の切り替えで、環境が studio と空の映り込みの間で替わる。組み立て直すのは、材質の version が変わったときと precompile だけ。見えているタイルはどのみち組み立て直す。代役の分は次の読み込み画面まで効かない。
- 代役の render context はタイルの物と同じと読んでいる。代役もタイルの準備も描く先を指定せずに組み立て、three はフレームバッファの代わりの target を使う。その attachment（半精度の RGBA・同じ MSAA・深度あり・ステンシルなし）は、場面を描く `sceneTarget` と同じ。実ゲームの WebGPU で鍵が一致したことは確かめた。レビューが 5730c20a で WebGL2 の実ゲーム 2 本と事前作成オフ 1 本でも、覆わない鍵 0・はぐれた鍵 0 を確かめた。スマホの設定は見ていない。
- 持ち続ける物は、外壁の材質 3 つと、その render object・ノードの組み立て・パイプライン。GPU のバイトは測っていない。頂点バッファは組み立ての後に捨てる。
- 影のパスの組み立て（1 回の読み込みで 107〜158 回）は材質ごとなので、代役では減らない。
- 読み込み画面の precompile は、列に並んだタイルの準備の後に代役を組み立て直す。precompile 全体の時間（`pipelines_compiled`）は main 908 / 813 / 1,592 ms、枝 940 / 1,129 / 893 ms で、延びたとは読めない。読み込み画面が閉じるまでは main 21.0 / 21.1 / 11.4 s、枝 12.4 / 16.2 / 13.9 s（近くのタイルの読み込みで大きく揺れる）。[^ingame]

[^code]: 代役メッシュと、組み立てる時点・列・失敗の扱い。

[^installed]: lockfile で固定した three 0.186.1 のキーの作り方とキャッシュの寿命。

[^tests]: 代役・配線・QA の集計のテスト。

[^survey]: 実タイルの外壁の組み立ての geometry キー。

[^parity]: 部品の場面の 16 条件。

[^ingame]: 実ゲームの交互 3 往復。

[^streaming]: perf-road-streaming の交互の走りとプロファイル。

[^earlier]: 載せ替えの途中の計測。

[^retained]: #15 の記録。

[^prepared]: #19 の記録。

[^october]: 10 月の PR の記録。
