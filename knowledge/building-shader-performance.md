---
type: Metric
title: "近景の建物のシェーダーを表示前に準備する（性能 PR #19 の作り直し）"
description: "近景の PLATEAU タイルの外壁のシェーダーを、タイルの読み込みが終わる前（BuildingFacadePlugin.processTileModel）に実タイル・実カメラ・実シーンの compileAsync で作る。部品の比較（M2 Max・Chrome 158、WebGPU/WebGL2 × 昼夜 × 窓 3 種と準備中の切り替え、ロード 11〜20）では 19,660,800 画素値が一致し、表示時の外壁の同期生成は 32 回・298.0 ms → 0 回、準備中に捨てたタイル 4 条件で頂点バッファ・シェーダーの状態が 0 に戻った。ただし main d8c87b7d（#15 の BuildingGpuUnloadPlugin と読み込み画面の事前作成が入った後）の実ゲームの夜雨では、外壁の同期生成は移植の前から全場面 0 回で（前 5 本・後 5 本、ロード 6〜27）、この変更で減る物は測れなかった。未読込の新地域へのワープの着地は、移植担当の 5 往復（毎回 main が先）では 4 回遅れたが、92421063 の上で main と移植を別々の開発サーバーから配り順を入れ替えた 10 往復では遅い側 6/10・平均 +74 ms・中央値 2,819 → 2,845 ms で向きがそろわず、今の負荷では測れない（着地より前に終わった準備の合計は 15〜69 ms で、直列の準備が足せる上限はこの程度）。連続ワープの着地・最長フレーム・50 ms 超の回数も前後で向きがそろわない。外壁の属性はローダーがバイトを数える前に外して load-model で戻し（LRU の数え方は main のまま）、切り抜きと桁下のカットは load-model に残し、一度も見えないまま 3 秒たったタイルは頂点を GPU から降ろす（降ろさないと芝公園の 60 秒で近景の頂点が 79.9 → 146.9 MB。降ろすまでの読み込み中は一時的に載り、近景の頂点の山は開始時 102.1 → 136.1 MB の 1 本ずつ）。準備のログは、最初の移植ではタイルごとに出して 1 起動のログが約 385 → 1,005 行に増えたので、8 ms 以上かかった（シェーダーを本当に作った）タイルだけに絞った。10 月の旧 PR #19 と、#15 より前の 56e58ea6 で取った数値は引き継がない。"
tags: [rendering, plateau, testing, logging]
status: draft
stale_after: 2027-06-08T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-08T22:20:00Z }
verified:
  - { by: process:vitest, at: 2026-12-08T22:21:36Z }
  - { by: process:headless-chrome, at: 2026-12-08T21:40:21Z }
  - { by: process:headless-chrome, at: 2026-12-08T22:14:28Z }
  - { by: claude-opus-5-5, at: 2026-12-09T00:00:00Z }
  - { by: process:headless-chrome, at: 2026-12-08T23:30:44Z }
sources:
  - id: code
    resource: ../src/world/buildingFacadePlugin.ts、../src/world/buildingShaders.ts、../src/world/buildings.ts（createTiles・prepareTile・load-model・releaseUnshown）
    title: 表示前の準備、外壁の属性の付け外し、中断したタイルの解放
    author: claude-opus-5-5
  - id: installed
    resource: "three 0.186.1 の src/renderers/common/Geometries.js（has は render object を受け取る。initGeometry の onDispose が、ジオメトリの今の属性に加えて render object の属性の一覧も解放する）。3d-tiles-renderer 0.5.3 の src/three/renderer/tiles/TilesRenderer.js（parseTile が processTileModel を待ってから材質・ジオメトリを一覧にし、engineData.metadata を入れる。calculateBytesUsed はタイルごとに 1 回 estimateBytesUsed）と src/core/renderer/tiles/TilesRendererBase.js（解析の後に getBytesUsed。LRU の追い出しは abort の後に全プラグインの disposeTile を呼ぶ。invokeOnePlugin は最初に真を返したプラグインで止まる）、src/three/plugins/UnloadTilesPlugin.js（一度見えたタイルだけを追う）"
    title: 実際に入っているコンパイル・解放・ロードの実装
  - id: tests
    resource: "../tests/buildingFacadePlugin.test.ts（準備中だけ外壁の属性があり、終わればバイトの見積もりが元のまま、attach が同じ属性と ECEF の頂点を返し、外壁の値が旧 load-model の計算と同じ、準備を待つ・破棄、捨てたタイルはコンパイルの後に解放、同じタイルの新しい依頼を古い依頼が消さない）、../tests/buildingShaders.test.ts（実オブジェクト・カリングの復元・窓の切り替えでのやり直し・失敗・コンパイラ無し）、../tests/deckCutWiring.test.ts（準備中に来た床版でも load-model で切る）、../tests/buildingUnshown.test.ts（見えないまま 3 秒たったタイルだけを近景の unload プラグインの unloadTileFromGPU で 1 回降ろし、頂点は解放して外壁の材質は残す。見えたタイル・捨てたタイルは降ろさない）、../tests/buildingGpuUnload.test.ts（#15 のテスト。材質の差し替えが準備に移ったので、load-model の前に processTileModel を通すように直した）、../tests/log.test.ts"
    title: 単体テスト
    author: claude-opus-5-5
  - id: component
    resource: "scripts/qa/perf-building-shaders.mjs（just measure-building-shaders）と scripts/qa/building-shader-parity.html を、作業木 wf_3fbad442-8f6-47（origin/main d8c87b7d の上の未コミットの変更）の開発サーバー 6520 で 1 本、DevTools 6530。Chrome 158.0.8127.108（ヘッドレス）、320×320、antialias なし、2026-12-08T21:40:21Z、ロード 12.6 → 11.3。結果は作業木の .qa/perf/2026-12-08T21-40-21-910Z-building-shaders/report.json（git 管理外）"
    title: 16 条件の画素比較と 4 つの中断条件
    author: claude-opus-5-5
  - id: game
    resource: "scripts/qa/perf-road-streaming.mjs（just measure-road-streaming。この変更でシェーダー生成の同期・非同期の記録と building_shader_prepared・building_shader_failed を足した）を、同じ開発サーバー 6520・DevTools 6531 で、src/world/buildings.ts と src/logEvents.ts だけを main（HEAD）の物とこの変更の物に差し替えて前・後を交互に 5 往復（2026-12-08 21:41〜22:03Z、差し替えは毎回 git diff --quiet と cmp で確かめた）。1・2 往復目は 8 場面、3〜5 往復目は QA_MODES=coldWarp,latestWarp。結果は作業木の .qa/perf/<時刻>-streaming/report.json（前: 21-41-44-152Z・21-47-40-841Z・21-55-08-489Z・21-57-55-251Z・22-00-34-254Z、後: 21-44-17-429Z・21-49-49-310Z・21-56-28-026Z・21-59-12-963Z・22-01-52-256Z）、端末のログは .qa/logs/2026-12-09/<session>.jsonl（git 管理外）"
    title: 夜雨の場面の前後（交互 5 往復）
    author: claude-opus-5-5
  - id: deck
    resource: "同じ道具を QA_MODES=baseline・QA_PARAMS=start=35.656,139.756&expressway=1 で前・後 1 本ずつ（2026-12-08T22:03〜22:05Z、ロード 6〜18。.qa/perf/2026-12-08T22-03-32-053Z-streaming・22-04-26-359Z-streaming、ログは session 61449416・48c7ce36）"
    title: 芝公園の桁下のカット
    author: claude-opus-5-5
  - id: residency
    resource: "一回きりの調べ台本（作業木の .qa/port19-r2/residency.mjs、結果は同じ所の residency-main.json・residency-port.json・residency-port-norelease.json、git 管理外。scripts/qa/browser.mjs で起動し、開始して 45・60・75 s に、近景の読み込み済みタイル・見えているタイル・`renderer._geometries.has({ geometry })` で GPU にあるジオメトリとその配列のバイトを数えた）を、開発サーバー 6520 で `start=35.656,139.756&expressway=1`・夜雨・seed 20261006 で、main・この変更・この変更から releaseUnshown の呼び出しだけを外した形の順に 1 回ずつ（2026-12-08 22:11〜22:16Z、ロード 10〜24、session 775440df・7d79b174・08e14fde）"
    title: 見えないタイルの GPU 常駐
    author: claude-opus-5-5
  - id: review
    resource: "レビューの再計測（92421063 の上。作業木を複製し、移植を開発サーバー 6520、buildings.ts と logEvents.ts だけ main に戻した版を 6521 で配り、DevTools 6530〜6532。新地域へのワープを順を入れ替えて 10 往復、部品の比較 1 本、開始時・ワープ時の近景の頂点の山を各 1 本。ロード 7〜39。証拠は再起動で消える scratchpad に置いたので、数値は本文に写した）"
    title: 順を入れ替えた前後の再計測
    author: claude-opus-5-5
  - id: gpucache
    resource: building-gpu-cache-performance.md
    title: 性能 PR #15 の作り直し（隠れたタイルの外壁の材質を持つ）
  - id: previous
    resource: https://github.com/kexi/tokyo-od-game/pull/19
    title: 10 月の旧 PR #19（Worker 版の外壁の準備 #16 の上に積んでいた）
---

# 結論

2026-12-22 の時点では履歴: この節より下の数字は three.js 時代の描画のもの。計測に使った `just measure-building-shaders`（perf-building-shaders.mjs と building-shader-parity.html） は、three.js を読むので今の版では動かず、[ネイティブ WebGPU](native-webgpu.md) の作業で削除した（最後の版は git の 9501f48）。

main d8c87b7d の上で作り直して測り（枝はその後 92421063 へ載せ替えた。間の #12 は経路探索だけで建物に触れないので測り直していない）、仕組みは部品の比較で確かめた（表示時の外壁の同期生成 32 回 → 0 回、画素は全部一致）。ただし実ゲームでは、移植の前から外壁の同期生成が 0 回だった。#15 の BuildingGpuUnloadPlugin が隠れたタイルの外壁の材質（とそのシェーダーの状態）を CPU のタイルの破棄まで持つので、新しく出るタイルは作られた物に当たる、と読んでいる。最初の外壁のシェーダーは、読み込み画面の事前作成（main.ts の precompile が、その時の場面を compileAsync する）で作られると main.ts から推した（ゲームで数えたのは場面の中の 0 回だけで、起動中の生成は数えていない）。#15 の記録でも、夜雨のワープでの外壁の色の組み立ては 1 ワープ 1 回 → 0 回になっている。[^gpucache] [^game]

この変更が効くのは、外壁のシェーダーを持つタイルが他に無い時だけ（部品の比較の条件。ゲームでは、事前作成を「作らない」にした人の起動直後、その回で初めての属性の並びのタイル、LRU が同じ形の外壁を全部追い出した後など。どれもゲームでは測っていない）。測れた代価は、読み込み中に見えないタイルの頂点が一時的に GPU に載ること（下の「何を変えたか」）。未読込の新地域へのワープの着地の遅れは、今の負荷では測れない（上限は着地前の準備の合計 15〜69 ms。下の「実ゲーム」）。

# 何を変えたか

main の近景のタイルは、load-model（ローダーがタイルを出せる状態にした直後に同期で呼ぶ）で頂点を ECEF に移し、外壁の属性を付け、ランドマークの切り抜きと桁下のカットをし、材質を外壁の材質に替えていた。外壁のシェーダーは、それを持つタイルが他に無ければ、そのタイルを初めて描くフレームの中で同期で作られた。[^code]

- `BuildingFacadePlugin.processTileModel`（ローダーの parseTile が、材質を一覧にし・バイトを数え・load-model を出す前に待つ）で、頂点の ECEF と外壁の属性を #16 の Worker（`BuildingFacadeCompute`。使えなければ 4 ms の分割）で作り、それをジオメトリに付けてから、`Buildings.prepareTile` で影の設定と外壁の材質を付け、`prepareBuildingShaders` で `renderer.compileAsync(タイル, 実カメラ, 実シーン)` を待つ。タイルの準備は `SerialWork` で 1 枚ずつ（同じパイプラインを後のタイルは作らずに済む）。[^code] [^installed]
- まだ浮動原点のグループの下に無い（ECEF のまま）ので、各メッシュの `frustumCulled` を一時的に false にし、成功・失敗のどちらでも元に戻す。待つ間に窓の設定が替わったら（`setWindows` が材質の version を上げる）コンパイルし直す。`compileAsync` が無い・失敗したら `building_shader_failed` を書き、初回の描画で作る元の道に任せる。成功は `building_shader_prepared`（`durationMs` は待ちと yield と GPU を含む経過時間、直列の順番待ちは含まない）。[^code] [^tests]
- 準備の途中でローダーがタイルを捨てたら（LRU の追い出しの `disposeTile`、`dispose`）、AbortController で追い、始まったコンパイルが終わってからジオメトリと材質を dispose する。ローダーは processTileModel の後でしか engineData を持たないので、捨てる道ではこの GPU の資源に届かない。[^installed] [^tests]

## 10 月の PR から変えたところ

- **#16 の Worker の上に載せ直した。** 旧 PR は Worker で外壁の属性を作る #16 の上に積んでいた。最初の移植（d8c87b7d・92421063 の上）は、#16 がまだ main に無かったので main の同期の計算を processTileModel で行う形にし、計測はすべてその形で取った。その後 #16（4d6aa55e）が先に入ったので、載せ替えで #16 の `BuildingFacadePlugin`（Worker の計算・`building_facade_prepared` のまとめ・`attach`）を残し、その後ろに準備（`prepareScene`）と中断の追跡・解放を足した。Worker の計算の待ちの間に捨てられたタイルは、準備を始めずに AbortError で終わる。外壁の値は #16 の検証（Worker と同期の全値の一致）に任せた。載せ替え後（4d6aa55e の上、ロード 20〜32）に部品の比較を 1 本取り直し、16 条件すべて valid（画素一致）、表示時の外壁の同期生成 32 回・310.5 ms → 0 回、中断 4 条件で頂点バッファと nodeBuilderCache が 0 に戻った。準備の経過時間は Worker の計算を含むようになり、WebGPU 69.9〜103.2 ms、WebGL2 100.1〜158.4 ms、WebGL2・夜・rooms 1,717.3 ms（.qa/perf/2026-12-08T23-30-44-795Z-building-shaders/report.json、git 管理外）。載せ替え後の実ゲームの計測は取っていない。[^previous]
- **外壁の属性はバイトを数える前に外す。** ローダーは processTileModel の直後にタイルのバイトを数える（タイルごとに 1 回）。近景の LRU の上限（plateau-buildings.md）は外壁の属性を数えない形で決めたので、付けたままだと 1 頂点 8 バイト多く数え、持てる街が小さくなる。コンパイルの間だけ付け、外し、load-model の `attach` で同じ属性を戻す。コンパイルで作った GPU のバッファはレンダラーが属性ごとに持ち続け、ジオメトリの dispose で、外していても render object の一覧から解放される。[^installed] [^tests]
- **切り抜きと桁下のカットは load-model に残す。** `cutAboveDecks`・`addHiddenRings` は `models`（load-model で入る）しか見ないので、準備で切ってコンパイルを待っている間に来た床版・輪は、そのタイルに当たらない。カットは頂点の値を動かすだけで、シェーダーの前提（属性の並び）は変えない。テストで、準備中に来た床版で load-model のタイルが切られることを確かめた。芝公園（`expressway=1`）の実ゲームでは、`buildings_cut_above_deck` は前が床版の到着で 8 棟・load-model で 2 棟、後が 9 棟・2 棟（床版のチャンクの着く順が違い、その時に読み込み済みのタイルが違う）。ランドマークの切り抜きは呼び出しを変えておらず、渡す ECEF の頂点が旧 load-model の計算と同じことを単体テストで確かめただけで、ゲームの中では数えていない（ログが無い）。[^tests] [^deck]
- `dropLoadRecords` も load-model のまま（`engineData.metadata` はローダーが processTileModel の後で入れる）。外壁の材質がローダーの一覧に入るようになったので、dispose-model の材質の dispose の後にローダーがもう一度 dispose する。2 回目は render object の listener が外れていて何もしない。[^installed]
- **見えないまま 3 秒たったタイルは頂点を GPU から降ろす（旧 PR に無い）。** コンパイルは読み込んだタイル全部の頂点を GPU に載せる。近景の unload プラグイン（#15 の BuildingGpuUnloadPlugin も、元の UnloadTilesPlugin と同じく）は一度見えて隠れたタイルしか追わないので、視界の外で読み込んだタイルが LRU から落ちるまで GPU に残った。main では、一度も描かれないタイルは GPU に載らない。芝公園（`expressway=1`）で開始して 45〜75 秒、見えている 109 枚に対して、GPU にある近景の頂点データは main が 109 枚・79.9 MB、releaseUnshown を外した形が 206 枚・146.9 MB（見えないまま載った 97 枚）、この変更が 109 枚・79.9 MB（落ち着いた後の値）。ただし降ろすまでの 3 秒は見えないタイルも載るので、読み込み中は一時的に増える。レビューの再計測（92421063 の上、各 1 本）では見えないまま載ったタイルが最大 100 枚（main は常に 0 枚）、近景の頂点データの山は開始時が移植 136.1 MB（見えている 108 枚）対 main 102.1 MB（同 100 枚）、ワープ時が 187.6 対 170.7 MB。山の時点で見えている枚数が違うので、増える向きは構造上確かだが大きさは確定していない。`Buildings.releaseUnshown` が、load-model から `UNSHOWN_GPU_MS`（3 s）見えないままのタイルに、その unload プラグインの `unloadTileFromGPU` を呼ぶ。#15 の後はこれが頂点だけを解放し外壁の材質を残すので、準備で作ったシェーダーの状態は残る。[^residency] [^tests]
- **#15 のテストを直した。** `tests/buildingGpuUnload.test.ts` は load-model を直接出して材質の差し替えを確かめていた。差し替えは準備に移り、load-model は準備を通らないタイルで止まる（`attach` が投げる）ので、load-model の前に processTileModel を通すようにした。同じように load-model を直接出すテストは、他の作り直しでも同じ直しが要る。[^tests]

# 部品の比較（画素と同期生成）

M2 Max、Chrome 158.0.8127.108、320×320、antialias なし、8 棟（`_batchid` 4 棟・`_feature_id_0` 4 棟、カリングの値を交互）・床・太陽・影。両方の走りとも、タイルを ECEF の遠い位置（y 軸を半径方向）に置いてプラグインに通し、`attach` で属性を戻してから原点へ移して描く。準備する走りだけがその間にコンパイルする。WebGPU/WebGL2 × 昼夜 × flat/lit/rooms/準備中の flat→rooms の 16 条件、前後の順は条件ごとに入れ替えた。ロードアベレージ 11〜20。[^component]

- 初回・継続・座標を動かした後の **19,660,800 画素値が全部一致**。ジオメトリ・材質の参照・座標・カリングの値は保たれ、両方の走りで、準備が終わった時点で外壁の属性はジオメトリから外れていた。
- 表示時の外壁の同期生成は、準備しない走りの **32 回・298.0 ms → 準備した走りで 0 回**（16 条件すべて）。初回の render の同期の時間は WebGPU 21.7〜53.0 → 5.7〜7.8 ms、WebGL2 62.9〜102.8 → 14.4〜16.2 ms。
- 準備の経過時間は、この 1 本では WebGPU 21.2〜62.8 ms、WebGL2 67.3〜84.0 ms で、**WebGL2・夜・rooms だけ 1,683.1 ms**（旧 PR の約 1.7 秒と同じ形）。レビューの 1 本（92421063 の上、ロード 12〜13）では WebGPU・昼・lit が 535.8 ms、WebGL2・昼・lit が 317.2 ms と負荷で数百 ms の外れが出た（他は WebGPU 20.8〜45.6 ms、WebGL2 50.5〜83.8 ms、WebGL2・夜・rooms 1,684 ms）。表示を待つ時間であって、フレームを止める時間ではない。
- 中断の 4 条件（両 backend × 昼夜、rooms）では、実際の非同期の生成（各 2 回）が始まった後にタイルを捨て、AbortError で終わり、頂点バッファの数と nodeBuilderCache が 0 に戻った。

# 実ゲーム（夜雨、前後を交互に 5 往復）

WebGPU・ultra・rooms・1280×800・DPR1・夜雨・seed 20261006・traffic=full、Profiler なし。前は src/world/buildings.ts と src/logEvents.ts を main の物に戻した同じ開発サーバー（道具は同じ物。交互の走らせ方は作業木の .qa/port19-r2/pair.sh、表の値は同じ所の summarize-streaming.mjs で report.json から読んだ）。ロードアベレージは走りの始めと終わりで 6〜27。[^game]

- **外壁の同期生成は、前 5 本・後 5 本の全場面で 0 回**（1・2 往復目は 8 場面、3〜5 往復目は新地域・連続ワープ）。後の外壁の非同期の生成も 0 回で、新地域の準備 134 枚は経過時間の中央値 0.5〜0.8 ms・最大 2.6〜3.2 ms（作られた物に当たった）。
- 新地域（未読込の吾妻橋へ）と連続ワープ（東京駅へ戻る）、各 5 本:

| 場面       | 着地（前）                        | 着地（後）                        | 最長（前）                        | 最長（後）                        | 50 ms 超（前→後）                       |
| ---------- | --------------------------------- | --------------------------------- | --------------------------------- | --------------------------------- | --------------------------------------- |
| 新地域     | 2,792・2,047・2,630・2,815・2,642 | 2,964・3,065・2,890・2,640・2,854 | 500.0・483.3・616.6・516.7・533.4 | 550.0・500.0・633.4・483.4・500.0 | 18・15・32・27・22 → 29・13・39・16・17 |
| 連続ワープ | 1,994・1,755・2,127・2,120・1,829 | 2,115・2,034・2,159・1,744・1,741 | 166.6・116.7・166.7・166.7・133.3 | 183.3・183.3・150.1・116.7・133.3 | 18・15・21・20・17 → 21・22・22・16・16 |

（着地は `warp_landed.durationMs`、最長は rAF の間隔、単位 ms、往復の順に並べた）

- 新地域の着地は、この 5 往復では 4 回遅れた（中央値 2,642 → 2,890 ms、往復ごとの差 +172・+1,018・+260・−175・+212 ms）。ただし pair.sh は毎回 main を先に走らせており、順番の影響を分けられない。レビューで 92421063 の上の main（開発サーバー 6521）と移植（6520）を順を入れ替えて 10 往復測り直すと、差（移植 − main）は −1,194・+831・−632・−329・+230・−185・+84・+193・+29・+1,717 ms で、遅い側 6/10・平均 +74 ms・中央値 2,819 → 2,845 ms。着地より前に終わった準備の合計は 15〜69 ms で、+1,717 ms の回は最初のタイルの準備がワープ開始から 1,422 ms 後（タイルの到着自体が遅かった）。**着地の遅れは今の負荷では測れず、上限は準備の合計 15〜69 ms**。[^review]準備が終わるまでタイルはローダーの `loadingTiles` に残り、着地はその近くの読み込みを待つので、遅れる向きの仕組みはある。連続ワープの着地（中央値 1,994 → 2,034 ms、差 +121・+279・+32・−376・−88）、最長フレーム、50 ms 超の回数は向きがそろわない。
- 最長フレームの中身は前後とも同じで、新地域では外壁以外の同期生成（信号・標識などの `MeshStandardMaterial` 24〜27 回と `SignFaceMaterial` 9 回、影の写し 180〜224 回、合わせて 384.6〜509.9 ms）。この変更はそこを扱わない（`compileAsync` は影のパスを作らない）。
- 1・2 往復目の他の 6 場面（通常・道路の更新・原点変更）も外壁の同期生成は 0 回。後 1 の 2 回目の道路の更新に 933.3 ms の間隔が 1 回あったが、その場面に準備も同期生成も無く、long task も記録されていない（ロード 22〜24 の中のページの止まり）。
- 端末のログに例外・`building_shader_failed`・`log_schema_invalid` は 0。warn は前にもある `guide_board_invalid`・`entrance_board_unplaced`・`amedas_fetch_failed` だけ。準備のログは、この計測の形（タイルごとに 1 行）では 8 場面の 1 起動で 624 行で、起動の全行が 383〜387 → 1,000〜1,006 行になった。ページの 2,000 行のログの輪（`__game.debug.logs`）から他の行が早く押し出される（#16 では、1 メッシュ 1 行で session_start が押し出され measure-arrival が止まった）ので、載せ替えで `SHADER_LOG_MIN_MS`（8 ms）以上かかったタイルだけに絞った。作られた物に当たったタイルは最大 3.2 ms だった。

# 限界

- 実ゲームで効いた場面を見つけていない。外壁のシェーダーを持つタイルが他に無い時（上の「結論」）だけ効くはずだが、ゲームで測ったのは部品の比較と同じ条件ではない。
- 準備が終わるまで、タイルはローダーの解析の枠を埋めたまま `loadingTiles` に残る。読み込み画面（arrival.ts）・ワープの着地はその分も待つ（順を入れ替えた 10 往復では測れない大きさ。上限は準備の合計 15〜69 ms）。到着後の 1 枚ずつの解析（paceUntil）の間は、1 枚の準備が次の解析を待たせる。
- WebGL2 の夜の rooms は、準備に約 1.7 秒かかる条件がある。
- 見えないまま 3 秒たったタイルの頂点を GPU から降ろすので、そのタイルを後で初めて描くときは main と同じく頂点を載せ直す（外壁の材質とシェーダーの状態は #15 の形で残る）。

# 測り直すには

開発サーバーを起動し、`just measure-building-shaders` と `just measure-road-streaming`（`QA_URL`・`QA_CDP_PORT`）を順に。GPU の計測中は編集・ビルド・テストを並べて走らせない。前の数字は同じ機械で main を測って並べる（buildings.ts と logEvents.ts を差し替える）。

[^code]: 準備、属性の付け外し、中断の解放の実装。

[^installed]: three 0.186.1 と 3d-tiles-renderer 0.5.3 の実ソース。

[^tests]: 単体テスト。

[^component]: 部品の 16 条件と中断 4 条件。

[^game]: 実ゲームの前後（交互 5 往復）。

[^deck]: 芝公園の桁下のカットの前後。

[^residency]: 見えないタイルの GPU 常駐。

[^review]: 順を入れ替えた前後の再計測。

[^gpucache]: #15 の作り直しの記録。

[^previous]: 10 月の旧 PR。数値は引き継がない。
