---
type: Metric
title: "建物のGPU解放で外壁のシェーダーを捨てない（性能 PR #15 の作り直し）"
description: "近景の建物タイルが視野から外れると、UnloadTilesPlugin は外壁の材質まで dispose していた。そのため CPU のキャッシュに残る建物が見え直すたびに、外壁の色のシェーダーと太陽の影の写し（stableShadow.ts）を組み立て直し、隠れた後の外壁は夜の窓の切り替えも受け取らなくなっていた。BuildingGpuUnloadPlugin は頂点バッファだけを解放し、外壁の材質は CPU のタイルの破棄（dispose-model）まで持つ。main bfedf8c0 の上で（枝はその後 56e58ea6 へ載せ替え、そこで部品・近景の組み立て・繰り返しの訪問・フレーム時間を取り直して同じ向き）、8 棟を 3 回再表示する部品の計測は組み立て 27 → 0 回（12 条件の合計 324 → 0 回、401.9 → 0 ms）、WebGPU と WebGL2 の 36,044,800 画素値が旧処理と一致。実ゲームの夜雨ワープを main と交互に 3 往復: 外壁の色のパスの組み立ては 1 ワープ 1 回（20〜39 ms を 1 フレームの中で）→ 0 回、影の組み立ては新地域 233〜235 → 142〜161 回、東京駅へ戻る連続ワープ 199 → 6〜30 回。持つ分だけ nodeBuilderCache は約 350 → 700〜790、影の写しは約 250〜400 → 610〜730 に増える。上限は近景の LRU にあるモデルの数で作りの上は決まるが、ゲームでは LRU からの追い出しまで見ていない（吾妻橋⇄東京駅 3 往復で、読み込み済みの近景が 722 メッシュで止まると写しも 728〜729 で止まった）。強制 GC 後のヒープは main と同じ。プロファイラなしの最長フレームは、連続ワープで 5 往復とも枝が main 以下だったが、原点変更・新地域は向きがそろわず、負荷（ロードアベレージ 8〜66）のため改善とは言えない（56e58ea6 で取り直した交互 7 往復も同じ）。10 月の旧 PR #15 の数値は引き継がない。"
tags: [rendering, plateau, testing]
status: draft
stale_after: 2027-06-08T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-07T17:40:00Z }
verified:
  - { by: process:vitest, at: 2026-12-07T16:23:00Z }
  - { by: process:headless-chrome, at: 2026-12-07T17:27:03Z }
sources:
  - id: code
    resource: src/world/buildingGpuUnload.ts（BuildingGpuUnloadPlugin）、src/world/buildings.ts（createTiles の登録と dispose-model の材質の破棄）、src/world/facade.ts（facadeMaterial の dispose で夜の窓の通知から外れる）、src/render/stableShadow.ts（元の材質の dispose で影の写しを捨てる）、scripts/qa/perf-road-streaming.mjs（報告に残すソースの SHA-256 の一覧に buildings.ts・facade.ts・buildingGpuUnload.ts を足した。旧 PR #15 の同じ 3 行で、#14 が main に入って当てられるようになった）
    title: 頂点バッファの解放と外壁の材質の寿命
    author: claude-opus-5-5
  - id: dependencies
    resource: node_modules/3d-tiles-renderer 0.5.3 の src/three/plugins/UnloadTilesPlugin.js（unloadTileFromGPU が材質・その texture・geometry を dispose。invokeOnePlugin は最初に真を返したプラグインで止まる）、node_modules/three 0.186.1 の src/renderers/common/RenderObject.js（onMaterialDispose は render object を捨て、onGeometryDispose は属性だけを外す。影の render object は元の材質の dispose も聞く）と src/renderers/common/nodes/NodeManager.js（delete で usedTimes が 0 になった nodeBuilderState を nodeBuilderCache から消す）。2026-12-07 に読んだ
    title: 材質と geometry の dispose で three が捨てる物
    author: claude-opus-5-5
  - id: tests
    resource: tests/buildingGpuUnload.test.ts（頂点・索引の全値が変わらず geometry だけが dispose されること。本物の Buildings の load-model・実プラグインの表示イベントと GPU の LRU で隠したとき外壁が dispose されず、隠れている間の夜の窓の切り替えが届き、dispose-model で初めて dispose されて通知から外れること）。buildings.ts だけを origin/main bfedf8c0 の物に戻すと 2 件目が「dispose が 1 回呼ばれた」で落ちることを確かめた。同じ場面を main の buildings.ts で一回きり走らせ（テストには入れていない）、隠したとき外壁の dispose が 1 回呼ばれ、隠れている間に夜の窓を rooms へ変えても外壁は flat のままであることも確かめた。56e58ea6 の main の buildings.ts でも、隠す → 見せ直す → 夜の窓を rooms に変える、を一回きり走らせ、customProgramCacheKey が変わらない（隠した時点で外壁の dispose が 1 回）こと、この変更では変わることを確かめた（同じワークフローのレビュー）
    title: 外壁の材質を隠しても捨てないことのテスト
    author: claude-opus-5-5
  - id: parity
    resource: scripts/qa/perf-building-gpu.mjs と scripts/qa/building-gpu-parity.html（just measure-building-gpu）を、bfedf8c0 + この変更（未コミット）の開発サーバー（vite 6460、served bfedf8c0+2b2a99@0.1.0 が始めと終わりで同じ）で 1 本、2026-12-07T16:23:50Z、ロード 7.5 → 8.9。結果は作業木の .qa/perf/2026-12-07T16-23-50-560Z-building-gpu/report.json（ローカル保存）
    title: 8 棟の再表示の組み立て回数・CPU・画素・GPU 資源の数
    author: claude-opus-5-5
  - id: nearbuilds
    resource: 一回きりの計測（スクリプト near-builds.mjs と結果はリポジトリに入れていない。作業木の .qa/p15-r2/ にローカル保存）。perf-road-streaming.mjs と同じ場面（夜雨・seed 20261006・traffic=full・東京駅から開始して 30 秒、新地域 吾妻橋へのワープと、新宿の次に東京駅へのワープ、それぞれ着地 + 10 秒）で、`__game.renderer.debug.onNodeBuilderCreated` から NodeBuilder.build を時間付きで数え、object が `__game.buildings.tiles.group` の下にあれば近景、builder の材質が isShadowPassMaterial なら影と分けた。各場面の終わりに強制 GC 2 回の後のヒープ（`performance.memory.usedJSHeapSize`。memory-buildings.ts などが使う `Runtime.getHeapUsage` の usedSize とは別の量で、同じ場面で 680〜890 MB 対 95〜140 MB。比べるのは同じ量の main と枝だけ）、nodeBuilderCache の数、影の写しの数（copyCount）、近景のメッシュの数。同じ開発サーバーで buildings.ts だけを origin/main の物とこの変更に差し替え、main → 枝 を交互に 3 往復（2026-12-07 16:25〜16:46Z、served は main bfedf8c0+01e957・枝 bfedf8c0+2b2a99 で各本の始めと終わりで同じ）
    title: 実ゲームの近景のノードの組み立てと保持の数（交互 3 往復）
    author: claude-opus-5-5
  - id: streaming
    resource: scripts/qa/perf-road-streaming.mjs（プロファイラなし）を、DevTools の番号と出力先だけ替えた写し（bfedf8c0 の版は番号が 9359 に固定で、ほかの担当とぶつかるため。aedf3ed9 では #14 の QA_CDP_PORT で替えられる）で、同じ差し替えの main と枝を交互に 7 往復・14 本（1〜5 往復目は QA_MODES=recenter,coldWarp,latestWarp、6・7 往復目は baseline,update,baseline,update,recenter、2026-12-07 16:26〜17:06Z、served は main bfedf8c0+01e957・枝 bfedf8c0+2b2a99、どの走りも session が最後まで同じ）。写し（perf-road-streaming-port.mjs）と交互に走らせた ab-driver*.sh、結果の report.json は作業木の .qa/p15-r2/ にローカル保存（リポジトリには入れていない）
    title: プロファイラなしのフレーム時間
    author: claude-opus-5-5
  - id: retention
    resource: 一回きりの計測（スクリプト retention.mjs・retention-driver.sh と結果は作業木の .qa/p15-r2/ にローカル保存、リポジトリには入れていない）。aedf3ed9 + この変更の開発サーバー（vite 6460）で buildings.ts だけを差し替え、枝 → main を 1 本ずつ（2026-12-07 17:21〜17:27Z、served は枝 aedf3ed9+619d47・main aedf3ed9+cf6566 で各本の始めと終わりで同じ）。夜雨・seed 20261006・traffic=full の東京駅で 30 秒の後、吾妻橋 ⇄ 東京駅 を 3 往復。各ワープの後に強制 GC 2 回、Runtime.getHeapUsage、nodeBuilderCache、copyCount、近景の読み込み済みメッシュ、近景の LRU の件数とバイト
    title: 繰り返しの訪問での保持の数
    author: claude-opus-5-5
  - id: rebase
    resource: 一回きりの計測（同じワークフローのレビュー、2026-12-08、スクリプトと結果はリポジトリに入れていない）。56e58ea6（#182 の後）+ この変更の木で、buildings.ts だけを origin/main の物と差し替えた。just check-all（260 ファイル、4154 passed・4 skipped）、just measure-building-gpu 相当 1 本（ロード 19 → 18）、近景の組み立て main・枝 各 2 本（ロード 18〜123）、吾妻橋 ⇄ 東京駅 3 往復 枝・main 各 1 本（ロード 10〜29）、プロファイラなしの perf-road-streaming を交互 7 往復と通常走行だけ 4 往復（ロード 7〜123）。vite 6460、DevTools 6461・6462・6464
    title: 56e58ea6 の上での取り直し
    author: claude-opus-5-5
---

# 何を変えたか

2026-12-22 の時点では履歴: この節より下の数字は three.js 時代の描画のもの。計測に使った `just measure-building-gpu`（perf-building-gpu.mjs と building-gpu-parity.html） は、three.js を読むので今の版では動かず、[ネイティブ WebGPU](native-webgpu.md) の作業で削除した（最後の版は git の 9501f48）。隠れたタイルの材質を残す理由は、今は夜の窓の通知から外さないこと。

近景の建物（`Buildings.createTiles`）は `UnloadTilesPlugin` を付けていた。タイルが視野から外れると、ライブラリの `unloadTileFromGPU` が材質・その texture・geometry を dispose する。CPU の頂点データと Mesh は LRU に残り、再表示で頂点を上げ直せる。しかし three r186 は材質の dispose で、その材質の render object を捨てる（`RenderObject.onMaterialDispose`）。最後の render object が消えると、共有のシェーダーの状態（`nodeBuilderCache` の `nodeBuilderState`）も消える。太陽の影の写し（`StableShadowNode`、#147）も元の材質の dispose で捨てられる。そのため、キャッシュに残る建物が見え直すたびに、外壁の色のシェーダーと影の写しのシェーダーを組み立て直していた。geometry の dispose は頂点バッファを外し、render object の属性を外すだけ。[^dependencies] [^code]

`src/world/buildingGpuUnload.ts` の `BuildingGpuUnloadPlugin` は `UnloadTilesPlugin` を継承し、`unloadTileFromGPU` で geometry だけを dispose する。表示イベント・遅延・GPU の LRU は親のまま。外壁の材質は、すでにある dispose-model の処理（CPU のタイルの破棄）で dispose する。元の glTF の材質は外壁に替えたとき（`adaptMaterial`）に捨てる。遠景（`createFarTiles`）は前から `UnloadTilesPlugin` を使わず、変えていない。[^code]

**main の不具合も 1 つ直る**: 外壁の材質は dispose されると夜の窓の通知（`facadeMaterial` の `materials`）から外れ、three は dispose 済みの材質でもそのまま描き直す。main では、一度隠れた外壁は、CPU から破棄されるまで夜の窓の設定の切り替えを受け取らなかった（隠れている間も、見せ直した後も、元の設定のままなのを確かめた）。枝では隠れている間も通知に残り、再表示で今の設定で描く。[^code] [^tests]

採らなかった方法:

- 遠景にも同じプラグインを付ける: 遠景はもとから LRU だけで GPU から外す（far-skyline.md）。この変更の範囲外。
- texture も捨てる（ライブラリと同じ）: 近景の外壁の texture はモジュール全体で共有（facade.ts）で、タイルの物ではない。

**GPU の資源をすべて空けるものではない**。大きい頂点バッファは前と同じに外し、外壁の材質と render object、シェーダーの状態、影の写しは CPU のタイルが残る間持つ。持つ数は近景の LRU にあるモデルの数で決まる（下の「保持の数」）。GPU のバイト数と長い走りは測っていない。

# 計測

すべて M2 Max（12 コア）、HeadlessChrome、実 WebGPU（部品は WebGL2 も）、main bfedf8c0 の上（「繰り返しの訪問」だけ aedf3ed9、最後の節は 56e58ea6）。**ほかの担当の計測と同じ機械で、ロードアベレージ（1 分）は 7.5〜66**。回数・画素・資源の数は負荷に依らないが、ms は負荷で動く。

## 8 棟の再表示（just measure-building-gpu）

8 棟それぞれ別の外壁の材質、PCF の太陽の影（ゲームと同じ `useStableShadows`）と影を受ける地面、320×320・RGBA・AA なし、固定の姿勢と時計。WebGPU / 強制 WebGL2 × 昼 / 夜雨 × 窓 flat / lit / rooms の 12 条件。ライブラリの `UnloadTilesPlugin`（origin/main が登録している物）と `BuildingGpuUnloadPlugin` で、初めの描画と、隠す → GPU から外す → 見せるを 3 回。旧 → 新、新 → 旧を交互にし、各描画の前に rAF を待つ。ロード 7.5〜8.9。[^parity]

- 組み立て: 各条件 **27 → 0 回**（1 回の再表示で外壁の色 1 回 + 影の写し 8 回）。12 条件の合計 324 → 0 回、CPU 401.9 → 0 ms。16 行とも valid。CPU は NodeBuilder.build を囲んだ値で、GPU の時間ではない。
- 一致: 初めの画像の旧 / 新、各再表示の旧 / 新、新の初め / 各再表示がすべて一致。隠れている間に flat → rooms へ変えた新の画像と、初めから rooms で描いた画像も 4 条件（両描画方式 × 昼夜）で一致し、設定が実際に表示を変えたこと（11,447〜16,532 値が変わる）も確かめた。合計 **36,044,800 画素値の差が 0**。
- 資源の数: 全 12 条件で、GPU の geometry は初め 9（地面 1 + 建物 8）→ 隠すと 1 → 見せると 9 を 3 回繰り返した。新のシェーダーの状態は表示 / 非表示とも 10 のまま（旧は隠すと 1）、影の写しは 8 のまま。材質と geometry を CPU で破棄した後は新旧ともシェーダーの状態 1（地面）・影の写し 0 に戻った。部品の場面の個数で、バイト数ではない。
- 条件ごとの 3 回の再表示の組み立て CPU（旧 → 新、ms。うち外壁の色は 19.9〜35.9 ms、影の写し 24 回は 5.0〜6.6 ms）:

| 描画方式 | 窓    | 昼       | 夜雨     |
| -------- | ----- | -------- | -------- |
| WebGPU   | flat  | 25.8 → 0 | 27.0 → 0 |
| WebGPU   | lit   | 35.3 → 0 | 34.7 → 0 |
| WebGPU   | rooms | 41.6 → 0 | 40.2 → 0 |
| WebGL2   | flat  | 26.5 → 0 | 27.2 → 0 |
| WebGL2   | lit   | 34.2 → 0 | 30.8 → 0 |
| WebGL2   | rooms | 41.6 → 0 | 37.0 → 0 |

## 実ゲームの近景の組み立て（交互 3 往復）

perf-road-streaming.mjs と同じ夜雨の場面。buildings.ts だけを origin/main の物と差し替えて、main → 枝 を交互に 3 往復。値は場面の間に組み立てた近景の建物のシェーダーの数（括弧は CPU の合計）。ロードは main 7.9〜30.8、枝 8.2〜26.2。[^nearbuilds]

| 場面                         | main（1 / 2 / 3）                        | 枝（1 / 2 / 3）                          |
| ---------------------------- | ---------------------------------------- | ---------------------------------------- |
| 開始から 30 秒（影）         | 195 / 200 / 205                          | 156 / 157 / 140                          |
| 新地域 吾妻橋（影）          | 233 / 235 / 234（66.4 / 69.0 / 81.3 ms） | 142 / 143 / 161（38.1 / 44.2 / 63.6 ms） |
| 新地域（外壁の色のパス）     | 1 / 1 / 1（30.2 / 30.3 / 39.1 ms）       | 0 / 0 / 0                                |
| 連続ワープ 東京駅へ（影）    | 199 / 199 / 199（53.5 / 58.2 / 54.2 ms） | 20 / 6 / 30（5.8 / 4.0 / 13.9 ms）       |
| 連続ワープ（外壁の色のパス） | 1 / 1 / 1（20.4 / 21.8 / 21.8 ms）       | 0 / 0 / 0                                |

- 外壁の色のパスは、どちらのワープでも main が 1 回（1 回で 20〜39 ms を 1 フレームの中で）、枝は 0 回。ワープで近景の外壁が全部隠れ、最後の render object と共有の状態が消えて、次に見えた外壁が組み立て直したと読む（three の処理からの推定で、消えた瞬間は見ていない）。
- 影のパスの組み立ては 1 回 0.2〜0.5 ms と小さいが数が多い。開始から持っていた東京駅のタイルへ戻る連続ワープで 199 → 6〜30 回（3 往復とも main は 199）。新地域でも 233〜235 → 142〜161 回で、残りは初めて見えるタイルの分と読む。
- 近景以外の組み立て（other）は main と枝で同じ程度（開始から 30 秒で main 148〜150 回、枝 148〜150 回）。
- ページ内のログ照会で uncaught_error・log_schema_invalid は 6 本とも 0。

## 保持の数

同じ 6 本の、各場面の終わり（強制 GC 2 回の後）。[^nearbuilds]

| 時点             | nodeBuilderCache（main → 枝） | 影の写し（main → 枝） | performance.memory の MB（main → 枝） | 近景のメッシュ |
| ---------------- | ----------------------------- | --------------------- | ------------------------------------- | -------------- |
| 開始から 30 秒   | 363〜365 → 515〜559           | 217〜222 → 369〜415   | 681〜692 → 679〜681                   | 488〜501       |
| 新地域の後       | 436〜438 → 699〜724           | 299〜314 → 566〜599   | 869〜882 → 871〜875                   | 622〜635       |
| 東京駅へ戻った後 | 348〜350 → 700〜708           | 245〜252 → 605〜619   | 883〜894 → 886〜887                   | 624〜637       |

- 枝は隠れた近景のタイルの外壁と影の写しを持つので、nodeBuilderCache は 1.5〜2 倍、影の写しは 1.7〜2.5 倍になる（開始 30 秒の後 → 東京駅へ戻った後）。
- 強制 GC 後のヒープ（performance.memory）は main と同じ（差は ±13 MB 以内で、向きもそろわない）。
- 東京駅へ戻ったときも影の写しは 566〜599 → 605〜619 と増えた（近景のメッシュは 2 増えただけ）。1 回の再訪では上限が見えないので、次の繰り返しの訪問を足した。

### 繰り返しの訪問（aedf3ed9 の上、枝 → main を 1 本ずつ）

同じ夜雨の場面で、開始 30 秒の後に 吾妻橋 ⇄ 東京駅 を 3 往復（6 ワープ、各着地 + 10 秒）。各ワープの後に強制 GC 2 回、ヒープは memory-buildings.ts と同じ `Runtime.getHeapUsage` の usedSize。ロード 9.7〜14.0。[^retention]

| 時点       | 影の写し（main → 枝） | nodeBuilderCache（main → 枝） | ヒープ MB（main → 枝） | 近景のメッシュ（main / 枝） | 近景の LRU        |
| ---------- | --------------------- | ----------------------------- | ---------------------- | --------------------------- | ----------------- |
| 開始 30 秒 | 222 → 406             | 365 → 547                     | 94 → 95                | 472 / 484                   | 239〜246 / 608 MB |
| 1 吾妻橋   | 315 → 588             | 436 → 705                     | 112 → 115              | 606 / 618                   | 310〜318 MB       |
| 2 東京駅   | 252 → 614             | 352 → 702                     | 112 → 114              | 624 / 624                   | 323 MB            |
| 3 吾妻橋   | 368 → 692             | 459 → 778                     | 127 → 129              | 722 / 722                   | 365 MB            |
| 4 東京駅   | 292 → 702             | 349 → 754                     | 126 → 129              | 722 / 722                   | 365 MB            |
| 5 吾妻橋   | 397 → 729             | 460 → 789                     | 137 → 140              | 722 / 722                   | 365 MB            |
| 6 東京駅   | 317 → 728             | 352 → 760                     | 137 → 140              | 722 / 722                   | 365 MB            |

- 読み込み済みの近景が 722 メッシュで止まった後、枝の影の写しは 692 → 702 → 729 → 728、nodeBuilderCache は 754〜789 で止まった。同じ場所の再訪で増え続けることは無かった。
- 近景の LRU は 365 / 608 MB で、この走りでは LRU からの追い出しは起きていない。**追い出しで写しが減るのは部品の場面とテストでだけ確かめた**（CPU で破棄すると写し 0、外壁の dispose-model で通知から外れる）。ゲームの中で上限に張り付く様子は見ていない。
- 影の写しには交通の車などの物も入る（main でも東京駅に戻るたびに 252 → 292 → 317 と増える。shadow-cache-performance.md に、main の写しが頭打ちしない記録がある）。枝で増えた分（約 +400）は近景の外壁の写しと読む。
- ヒープは 3 往復の終わりで main 137 MB、枝 140 MB。

## プロファイラなしのフレーム時間（perf-road-streaming.mjs）

同じ差し替えで、プロファイラなし（判定に使う線）。1〜5 往復目は原点変更・新地域・連続ワープ（1〜3 は main → 枝、4・5 は 枝 → main）、6・7 往復目は負荷が下がった時に通常走行・同じ道路の更新・原点変更を 枝 → main、main → 枝 の順で。値は最長フレーム ms（括弧は 50 ms 超の数）。[^streaming]

| 場面                | main（1 / 2 / 3 / 4 / 5）                                     | 枝（1 / 2 / 3 / 4 / 5）                                     |
| ------------------- | ------------------------------------------------------------- | ----------------------------------------------------------- |
| 原点変更            | 50.1 (2) / 50.1 (1) / 100 (4) / 83.3 (40) / 66.6 (1)          | 66.7 (8) / 66.6 (6) / 83.4 (11) / 100 (6) / 100 (18)        |
| 新地域 吾妻橋       | 366.6 (35) / 166.8 (24) / 150.1 (98) / 283.3 (269) / 200 (47) | 366.7 (152) / 150 (55) / 250 (186) / 516.6 (55) / 200 (196) |
| 連続ワープ 東京駅へ | 116.6 (6) / 116.8 (7) / 133.4 (27) / 133.4 (34) / 133.3 (14)  | 83.3 (12) / 116.8 (34) / 100 (23) / 100.1 (20) / 116.6 (36) |

| 場面（6・7 往復目）    | main（6 / 7）                | 枝（6 / 7）                  |
| ---------------------- | ---------------------------- | ---------------------------- |
| 通常走行（2 回）       | 50 / 33.4、33.5 / 33.4（0）  | 50 / 33.4、33.4 / 33.5（0）  |
| 同じ道路の更新（2 回） | 49.9 / 50.1、50 / 50（0〜1） | 50.1 / 50、50 / 33.4（0〜1） |
| 原点変更               | 66.8 (12) / 99.9 (13)        | 66.6 (1) / 50 (0)            |

- 走りごとのロード（始め → 終わり）: main 10.7→8.6、20.3→10.3、24.4→24.1、33.7→34.2、27.3→35.3、8.0→29.1、27.6→14.5。枝 12.4→33.1、12.2→19.2、26.2→58.5、47.4→36.0、32.1→28.7、9.5→7.8、14.0→11.3。
- 連続ワープの最長フレームは 5 往復とも枝が main 以下（0〜33 ms 短い）。上の組み立ての表の、東京駅へ戻るときの外壁の色 1 回（20〜22 ms）と影 約 190 回が無くなった分と向きは合うが、差は 1〜2 フレーム間隔（16.7 ms）で、負荷の揺れより大きいとは言えない。
- 原点変更と新地域は向きがそろわない。1〜5 往復目の原点変更で枝の 50 ms 超が多かった 4 往復は、この変更に関係しない物理の 1 ステップの平均も枝の走りが重く（0.51〜0.68 ms 対 0.44〜0.54 ms。5 往復とも、50 ms 超の多い側と物理の重い側が一致）。負荷が下がった 6・7 往復目では逆に main が多かった（12・13 対 1・0）が、このときの物理の平均は main の方が軽く（0.46・0.44 対 0.49・0.54 ms）、負荷だけでは説明できない。どちら向きの差かは決められない。
- 通常走行と更新の描画 CPU の平均（renderer.render）は 6・7 往復目で枝 0.78〜0.90 ms、main 0.97〜1.13 ms。隠れたタイルの外壁を持つことで毎フレームの描画が重くなった様子は無い。
- **最長フレームの改善とは言わない**。この機械では負荷（ロード 8〜66）の揺れがフレームの差より大きい。
- 端末のログ（近景の組み立て 6 本とこの節の 14 本、計 20 本のセッション）は error 0。warn は guide_board_invalid（案内標識 108-A・108の2-A、新地域の後、main と枝の両方）、tide_table_failed・amedas_fetch_failed（外部の取得の失敗）だけで、この変更とは関係ない。ページ内の uncaught_error・log_schema_invalid と、各場面の runtime の失敗の配列も全部 0。

## 56e58ea6 の上での取り直し（#182 の後）

枝を 56e58ea6 へ載せ替えた後、同じ木の buildings.ts だけを main 版と差し替えて取り直した。[^rebase]

- 部品（just measure-building-gpu 相当）: 16 行とも valid。各条件 27 → 0 回、12 条件で 324 → 0 回・340 → 0 ms。36,044,800 画素値の差 0。隠れている間の窓の変更は 11,447〜16,532 値を変えた。geometry 9 → 1 → 9、シェーダーの状態は 10 のまま、CPU 破棄後 1・影の写し 0。
- 実ゲームの近景の組み立て（各 2 本）: 外壁の色は新地域 1 回（34〜40 ms）→ 0 回、連続ワープ 1 回（28〜35 ms）→ 0 回。影は新地域 171〜173 → 129 回、連続ワープ 99 → 0 回。nodeBuilderCache 345〜435 → 638〜672、影の写し 249〜321 → 558〜579。performance.memory は 881〜882 対 883〜884 MB。
- 繰り返しの訪問: 近景が 724〜727 メッシュで止まった後、枝の影の写しは 635 → 642 → 667 → 664、nodeBuilderCache は 696〜726 で止まった。強制 GC 後のヒープは枝 137 MB、main 135 MB。LRU は 365 / 608 MB で追い出しは起きていない。
- プロファイラなしの最長フレーム（交互 7 往復、ms）。新地域は #182 の後の main では両側とも 517〜750 ms で、上の bfedf8c0 の表（150〜517 ms）とは比べられない:

| 場面                | 枝（1〜7）                               | main（1〜7）                            |
| ------------------- | ---------------------------------------- | --------------------------------------- |
| 連続ワープ 東京駅へ | 233 / 233 / 150 / 150 / 150 / 183 / 150  | 183 / 217 / 200 / 200 / 183 / 200 / 200 |
| 新地域 吾妻橋       | 600 / 1717 / 600 / 550 / 517 / 700 / 550 | 750 / 667 / 700 / 550 / 533 / 550 / 567 |
| 原点変更            | 67 / 100 / 50 / 50 / 50 / 83 / 50        | 50 / 50 / 83 / 50 / 50 / 50 / 67        |

- 枝に不利な回もある（通常走行の 50 ms 超が枝 17・7・2・4・2・1・2 対 main 1・3・2・0・0・0・0、新地域 1717 ms はロード 75〜85）。その多くはこの変更が触れない物理の平均も同じ向きに重く（0.66 対 0.48 ms など）、ロードが最も低い 2 往復（7〜14）は通常走行が両側 33.4 ms・50 ms 超 0 で同じ。通常走行だけを 4 往復足すと 1 回は逆に main が悪く、main 側にも 1333 ms の外れ値が出た。向きは負荷に付いて動くので、差があるともないとも言えない。隠れたタイルの render object を毎フレーム走査する処理は three 0.186 にも src にも無い。
- 停止の内訳を CPU サンプルで見るには `QA_PROFILE=1 QA_MODES=recenter,coldWarp,latestWarp just measure-road-streaming`。
- 全セッションで error 0、各場面の runtime の失敗の配列も 0。

# 確かめていないこと

- GPU のバイト数と長い走り（memory-growth.md の道具）のヒープ。保持の数と、この長さの走りのヒープは上で測った。
- ゲームの中で近景の LRU が上限に達し、追い出しで外壁と影の写しが減ること（上の「繰り返しの訪問」は LRU 365 / 608 MB までで、追い出しは起きていない）。
- 負荷の低い機械での最長フレーム。
- 近景の組み立ての交互 3 往復は bfedf8c0 の上だけ。56e58ea6 では main・枝 2 本ずつ（最後の節）。
- 本物のスマホ（建物の影が無いので、影のパスの分は効かない）。スマホで外壁を持つ分のメモリ（LRU は小さい）も測っていない。
- 10 月の旧 PR #15 の実ゲームの数値（新地域 66.7 ms など）は旧い積み重ねの上の物で、今の perf-road-streaming.mjs とは条件（traffic=full など）も違うので比べていない。

[^code]: 頂点バッファの解放と外壁の材質の寿命。

[^dependencies]: 依存の dispose の処理。

[^tests]: 外壁の材質を隠しても捨てないことのテスト。

[^parity]: 部品の場面の組み立て・画素・資源の数。

[^nearbuilds]: 実ゲームの近景のノードの組み立てと保持の数。

[^streaming]: プロファイラなしのフレーム時間。

[^retention]: 繰り返しの訪問での保持の数とヒープ。

[^rebase]: 56e58ea6 の上での取り直し。
