---
type: Metric
title: "建物の座標変換と外壁属性をWorkerで準備する（性能 PR #16 の作り直し）"
description: "近景の建物タイルの load-model は、メインスレッドで全頂点を ECEF へ変換し、外壁属性（style/tint と建物ごとの高さ）を計算していた。この計算を processTileModel（タイルのロード完了の前に待たれるフック）で Worker に任せる。属性の取り付けは load-model のまま（LRU が数えるバイトを main と同じにするため）。準備のログは 1 メッシュ 1 行をやめ、近景の読み込みごとに 1 行の合計にした（1 行ずつだとページのログの環 2,000 行から session_start が押し出され、just measure-arrival が 4 か所目で止まった）。main 56e58ea6 の上で、実建物 32 メッシュ（3,432,648 頂点）の Worker 版・分割版の各 17,163,240 値と本番の 6,865,296 値が旧同期版と一致した。128 依頼の入力準備・送信のメイン CPU は 1,360.7 → 34.3 ms。新地域ワープの近景 load-model の CPU（プロファイル）は 374.9 → 129.6 ms（＋準備の呼び出し 8.8 ms）。移動の画面（#182）は 6 組・30 回で、運転できるまでの中央値 6.14 → 5.51 s。56e58ea6 では街が揃う時刻の中央値が 3.48 → 4.14 s（浅草 3.48 → 6.06 s）に延びたが、main 92421063 の上で交互 6 組を取り直すと 4.31 → 4.48 s（浅草 5.39 → 5.34 s）で再現しなかった。街が揃う時刻の差は読めない。運転できるまでは 92421063 で移動の中央値 5.78 → 5.30 s・スタート 6.38 → 5.19 s・最大 14.62 → 13.02 s で、悪化していない。負荷は load 7〜75。"
tags: [rendering, plateau, testing, logging]
status: draft
stale_after: 2027-06-09T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-08T21:40:00Z }
verified:
  - { by: process:measure-building-worker-on-56e58ea6, at: 2026-12-08T20:50:04Z }
  - { by: process:measure-arrival-6-alternating-pairs-on-56e58ea6, at: 2026-12-08T21:10:34Z }
  - { by: process:measure-road-streaming-and-profile-alternating-on-56e58ea6, at: 2026-12-08T21:25:16Z }
  - { by: process:check-arrival-on-56e58ea6, at: 2026-12-08T21:28:00Z }
  - { by: process:measure-facade-shadows-both-trees-on-56e58ea6, at: 2026-12-08T21:26:30Z }
  - { by: process:near-facade-probe-both-trees-on-56e58ea6, at: 2026-12-08T21:29:00Z }
  - { by: process:vite-build-on-56e58ea6, at: 2026-12-08T21:31:00Z }
  - { by: process:building-gpu-probe-check-arrival-on-d8c87b7d, at: 2026-12-08T21:43:00Z }
  - { by: process:just-check-all-on-92421063, at: 2026-12-08T21:58:38Z }
  - {
      by: process:review-measure-arrival-6-abba-pairs-and-road-streaming-3x-on-92421063,
      at: 2026-12-08T22:50:00Z,
    }
sources:
  - id: code
    resource: ../src/world/facadeData.ts, ../src/world/buildingFacadeData.ts, ../src/world/buildingFacadeCompute.ts, ../src/world/buildingFacade.worker.ts, ../src/world/buildingFacadePlugin.ts, ../src/world/buildings.ts（createTiles・update）
    title: 純粋な座標・属性計算、転送コピー、分割フォールバック、ロード完了前の準備、load-model での取り付け、読み込みごとの 1 行
    author: claude-opus-5-5
  - id: original
    resource: https://github.com/kexi/tokyo-od-game/blob/56e58ea611635a44579ecf2ebb5befa8b727126f/src/world/facade.ts
    title: 比較の基準に固定した旧外壁属性の実装（計測の基準にした main。blob 6fdd1dc8 で、前回の作り直しが基準にした cfc845e4、載せ直した先の d8c87b7d と同じ内容）
  - id: parser
    resource: ../node_modules/3d-tiles-renderer/src/three/renderer/tiles/TilesRenderer.js（parseTile）, ../node_modules/3d-tiles-renderer/src/core/renderer/tiles/TilesRendererBase.js（getBytesUsed・setMemoryUsage・load-model・load-error の catch）, ../node_modules/3d-tiles-renderer/src/core/renderer/utilities/LRUCache.js（0.5.3）
    title: processTileModel の待ち、バイトを数える時点、load-model のリスナーの例外が load-error になること
  - id: tests
    resource: tests/buildingFacadeWorker.test.ts（転送コピー、応答の対応、interleaved・normalized・float16 の getter、起動・postMessage・error・messageerror・処理エラーの失敗、タイムアウト、破棄、processTileModel の後は属性が無く load-model で付くこと、40 メッシュで 1 行・流れ続けると 10 s ごとに 1 行）、tests/deckCutWiring.test.ts・tests/buildingGpuUnload.test.ts（準備を待ってから load-model を出す）、tests/log.test.ts
    title: 属性読み出し、転送、失敗・タイムアウト・破棄、取り付けの時点、ログの行数の回帰テスト
    author: claude-opus-5-5
  - id: components
    resource: "scripts/qa/perf-building-worker.mjs（just measure-building-worker）を、この枝の開発サーバー（vite 6480、DevTools 6490）で走らせた。Headless Chrome・WebGPU・夜雨・seed 20261006。最終のソース: .qa/perf/2026-12-08T20-48-08-853Z-building-worker（load 10.2→13.6）。ログを変える前のソース: 2026-12-08T20-22-03-478Z-building-worker（load 18.7→55.6）。どちらも作業木のローカルで、git 管理外"
    title: 東京駅・吾妻橋の実属性で旧同期・実 Worker・分割版を交互に比べ、全値を照合
    author: claude-opus-5-5
  - id: arrival
    resource: "scripts/qa/measure-arrival.mjs（just measure-arrival）。前は origin/main 56e58ea6 の別の作業木（vite 6481）、後はこの枝（6480）。セッションのログは前 .qa/logs-main-56e58ea6、後 .qa/logs（1 メッシュ 1 行で止まった最初の 4 回の結果は .qa/arrival/r0-perMeshLogs）。昼・晴れ、5 か所の移動とスタート 1 回を 1 組とし、前後を交互に 6 組。Chrome のディスクキャッシュは共有して温めた。結果は .qa/arrival/before-1〜6.json・after-1〜6.json、まとめは before6.json・after6.json・compare6.json、負荷は runs.log。check-arrival は .qa/arrival/check-after.json"
    title: 移動・スタートの読み込み画面から運転できるまで（#182 の道具）
    author: claude-opus-5-5
  - id: gameplay
    resource: "scripts/qa/perf-road-streaming.mjs（just measure-road-streaming）を各作業木の版で、前後を交互に走らせた。前 .qa/perf/main-56e58ea6/2026-12-08T21-18-20-097Z-streaming（main の作業木から写した）、後 .qa/perf/2026-12-08T21-20-32-247Z-streaming。QA_PROFILE=1 QA_MODES=coldWarp,latestWarp は後 .qa/perf/2026-12-08T21-22-32-631Z-streaming、前 .qa/perf/main-56e58ea6/2026-12-08T21-23-54-265Z-streaming"
    title: ゲーム全体の通常・道路更新・原点変更・新地域・連続ワープと CPU プロファイル
    author: claude-opus-5-5
  - id: probe
    resource: "作業木の .cache（git 管理外）に置いた一回限りの調べ（.cache/probe-near-facades.mjs）。スタートと吾妻橋への移動の後に、近景のタイル・メッシュ・属性付きメッシュ・失敗タイル・LRU のバイトを数えた。.qa/probe/before-day-1.json・after-day-1.json・after-night-1.json（画面つき）"
    title: 近景の全メッシュに属性が付いたことと LRU の数え上げ
    author: claude-opus-5-5
  - id: shadow
    resource: "scripts/qa/facade-shadow-parity.mjs（just measure-facade-shadows）。この枝 .qa/perf/2026-12-08T21-25-55-562Z-facade-shadow、main .qa/perf/main-56e58ea6/2026-12-08T21-26-24-428Z-facade-shadow"
    title: facade.ts を分けた後も外壁の材質が両 backend・昼夜・全窓設定で描けること
    author: claude-opus-5-5
  - id: budget
    resource: plateau-buildings.md
    title: 近景の LRU を分け、視界ごとのバイトの上限を決めた記録
  - id: arrivaldoc
    resource: warp-arrival.md
    title: 移動・スタートの読み込み画面（解除の条件、近くのタイルを先に読む、仕上げの間はタイルを 1 枚ずつ解析する）
  - id: shadowdoc
    resource: opaque-facade-shadow-performance.md
    title: WebGPU で建物を動かした後の影の差（もとからの癖）
---

# 何を変えたか

近景のタイルの `load-model` は、全頂点を `matrixWorld` で ECEF へ変換し、`addFacadeAttribute` で建物 ID ごとの高さ・外壁スタイル・明るさを計算していた。リスナーは同期で呼ばれるので、新しい地域ではタイルごとにメインスレッドで数 ms〜20 ms（大きいメッシュ）かかっていた。[^code] [^components]

- スタイルの表・ハッシュ・属性の計算を、レンダラーを含まない `facadeData.ts` へ移した。中身は `facadeAttributeSteps` で、4,096 頂点ごと・256 スタイルごとに yield するジェネレーター。`addFacadeAttribute` はそれを最後まで回す同期の薄い包みとして残した。遠景（`prepareFarTile`）はこれまでどおり、フレームの予算の中でこれを同期に呼ぶ。
- 座標変換は `buildingFacadeData.ts` で行う。元の処理と同じ順で Three の `BufferAttribute`・`InterleavedBufferAttribute`・`Float16BufferAttribute` の getter、`Vector3.applyMatrix4`、`Float32Array.set` を使うので、丸めも同じになる。
- `BuildingFacadePlugin.processTileModel` は、3d-tiles-renderer がタイルのロード完了と `load-model` の前に待つフック。ここで、メッシュの ECEF 行列（まだ group に付いていない）と、位置・ID の配列を `BuildingFacadeCompute` に渡して Worker で計算する。返った ECEF と属性は WeakMap に置く。
- `load-model` では `attach(mesh)` が外壁属性を付け、ECEF を 1 回だけ渡す。landmark の切り抜き（`cutFootprints`）はその ECEF を使う。床版の切り下げ（`cutMesh`）はこれまでどおり `matrixWorld` を使う。準備の無いメッシュで `load-model` が来たら例外にする（近景のメッシュは全部このフックを通るため）。[^code] [^parser]

# 10 月の PR とトリアージから変えたところ

- **ログを読み込みごとに 1 行にした（この作り直しで変えた）。** 10 月の PR と前回の作り直し（r2）は、メッシュごとに `building_facade_prepared` を 1 行書いていた。近景のタイルは全部 1 メッシュで（スタート 488・吾妻橋の後 622、[^probe]）、昼の移動では 1 か所 300〜350 メッシュになる。スタートと 4 か所の移動で、この行は 1,604〜1,755 行だった。セッションの全行は 2,141〜2,293 行で、main のスタートと 5 か所の 583〜618 行の約 3.5 倍になる。ページのログの環（2,000 行）から `session_start` が押し出され、`just measure-arrival` は 4 回とも 4 か所目（渋谷）で "session changed" で止まった。同じ環は `uncaught_error` の直前の行と span の文脈にも使われる。今は `BuildingFacadeCompute.onPrepared` が 1 件ごとの費用を渡し、プラグインが合計する。近景の読み込みが idle になった時（`Buildings.update` の `nearLoad.progress === 1`）か、読み込みが続いても 10 s ごとに 1 行書く（`reason` が `idle` か `streaming`）。変えた後のセッションは 612〜621 行（この行は 8〜10 行）で、6 回とも 5 か所を通った。r2 の「8 場面の走りで session_start を失わなかった」は夜雨の 2 回の移動だけの話で、昼の 5 か所では当たらない。[^arrival] [^tests]
- **属性の取り付けを load-model に残した（r2 から）。** 10 月の PR は processTileModel で付けていた。レンダラーはその 2 つの間でタイルのバイトを LRU に数える。main の近景の上限は属性を数えない状態で決めたもの。[^budget] 付けてから数えさせた版は、main 2399c012 の上の最初の作り直しで LRU の数え上げが約 27 % 増え、新地域の後に未使用のタイルが min まで捨てられた。この 27 % は 56e58ea6 では測り直していない。今の版の数え上げは、昼夜とも main と同じ値だった（スタート後 252.02 MiB、吾妻橋の後 323.24 MiB。前後とも同じ）。[^probe] [^parser]
- 近景に `load-model` を直接出すテストは、準備を待ってから出す形に直した。`tests/deckCutWiring.test.ts` と、#15 が足した `tests/buildingGpuUnload.test.ts` の 2 つ。[^tests]
- `scripts/qa/perf-road-streaming.mjs` には次の 3 つを足した。準備の行の収集、`building_worker_failed` を失敗として検出すること、ソースのハッシュの一覧への新しい 5 ファイル（`buildings.ts`・`facade.ts`・`buildingGpuUnload.ts` は #15 で入っている）。
- `perf-building-worker.mjs` の比較の基準は、main に無い 7fe758a0 から、計測の基準にした main（56e58ea6）の `facade.ts` に替えた（blob 6fdd1dc8 で、r2 が使った cfc845e4、載せ直した先の d8c87b7d と同じ）。1 件ごとの費用は、ログではなく `onPrepared` から受け取る。DevTools のポートは `QA_PORT` で変えられる。
- `load-model` の `scene.updateMatrixWorld(true)` は残した。main の床版の切り下げが `matrixWorld` を読むため。
- 計測の後に #15（建物の GPU 解放で材質を保持する）が main に入った（d8c87b7d）。この枝はその上へ載せ直し、さらに #12（経路探索。建物には触れない）の 92421063 へ載せ直した。92421063 の上で取り直したのは全検査だけ。プラグインの順は GLTF → 外壁の準備 → `BuildingGpuUnloadPlugin`（10 月の PR と同じ）。d8c87b7d へ載せ直した後に取り直したのは次のものだけで、上下の表の数値は 56e58ea6 の上のもの: 全検査、#15 の `just measure-building-gpu`、近景の数え合わせ、`just check-arrival`。`measure-building-gpu` では、GPU 解放と再表示の 36,044,800 画素値が旧処理と一致し、再表示の組み立ては 27 → 0 回だった（.qa/perf/2026-12-08T21-40-34-314Z-building-gpu）。数え合わせはスタート 488・移動後 622 の全メッシュに属性が付き、LRU は 252.02 / 323.24 MiB で載せ直す前と同じだった。`check-arrival` は 22 項目とも通った。

# 転送と失敗の扱い

位置と ID の生の配列を `slice` で写し、写しだけを transfer する（interleaved で同じ配列なら 1 つだけ）。元の配列は、描画・物理・切り抜きと、失敗時のやり直しのために残す。Worker は ECEF と属性の Float32Array を transfer で返す。

次のどれかが起きたら Worker を止める: 起動の失敗、`postMessage` の失敗、`error`、`messageerror`、処理エラー、30 秒のタイムアウト。止めた後は、残した入力から同じ計算を `SerialWork` と `FrameWork` で分けてやり直し、以後の依頼も分割版へ回す。1 区切りは遊んでいる間は 4 ms。移動の画面が覆っている間は `FrameWork.coveredBudgetMs`（32 ms）になる（#182 が足した、ページ全体で 1 つの設定）。読み込みに失敗した Worker の `error` は message が空なので、その場合は既定の理由を記録する。`dispose` は待っている依頼を reject し、yield 中の分割版も次の区切りで止める。失敗は `building_worker_failed` に 1 行ずつ書く。[^code] [^tests]

# 実建物との一致と部品計測（main 56e58ea6 の上で）

東京駅と吾妻橋で頂点数の多い順に 16 メッシュずつ、計 32 メッシュ・3,432,648 頂点を使った（全部 Float32 の位置で、非 interleaved、ID は `_batchid`）。旧同期版は 56e58ea6 の `facade.ts` を読み込み、元の `Vector3` と getter の変換で値を渡す。

**Worker 版と分割版は、それぞれ 17,163,240 値が `Object.is` で一致した。本番で付いた外壁の 6,865,296 値も旧同期版と一致した。** 4 巡・128 依頼の全出力をもう一度照合した。ログを変える前のソースでの 1 回目（load 18.7→55.6）も全値が一致し、メイン CPU は旧同期 1,515.3 ms・Worker 33.4 ms だった。[^components] [^original]

| 32 メッシュ × 4 巡（128 依頼、load 10.2→13.6） |         旧同期 |         Worker |                                      分割版 |
| ---------------------------------------------- | -------------: | -------------: | ------------------------------------------: |
| 計測した範囲のメイン CPU 合計                  |     1,360.7 ms |        34.3 ms |            2,178.9 ms（複数フレームに分散） |
| 1 依頼のメイン CPU の最大                      |        21.4 ms |         0.5 ms |                             27.2 ms（合計） |
| 計算の CPU 合計                                |     1,360.7 ms |     2,558.0 ms |                                  2,178.3 ms |
| 返答までの最大 / p95                           | 21.4 / 14.6 ms | 83.0 / 65.2 ms |                            258.7 / 191.2 ms |
| 分割の 1 区切り（依頼ごとの最大）              |              — |              — | 中央値 4.1・p95 4.5・最大 4.9 ms、yield 475 |
| 計測中の 50 ms 超のフレーム                    |              9 |              6 |                                          10 |

- Worker 版のメイン CPU は、入力の準備（1.0 ms）と写し・`postMessage`（33.3 ms）だけ。返答の取り付け・切り抜き・コライダー・描画は含まない。
- **Worker は計算を速くしていない。** 計算の CPU は旧同期の約 1.9 倍で、返答までの時間も増えた。
- 警告は、分割版を試すために起動を失敗させた 1 件だけ。`uncaught_error`・`log_schema_invalid` は 0 件。

# 移動・スタートの読み込み画面との関係（#182）

#182 の画面は、近くの街（300 m 内のタイル）が揃うまで覆う。processTileModel を待つ間はタイルが読み込み中のままなので、Worker の待ちは街の条件に直に足される。仕上げから解除の 3 s 後までは、解析が 1 枚ずつになる（`Buildings.paceUntil`）。その間も 1 枚ごとに Worker の往復を待つ。[^arrivaldoc]

前後を交互に 6 組走らせた（移動 30 回・スタート 6 回ずつ、load 11→75）。[^arrival]

| 6 組                                     | main 56e58ea6            | この枝                              |
| ---------------------------------------- | ------------------------ | ----------------------------------- |
| 移動から運転できるまで 中央値 / 最大     | 6.14 / 13.57 s           | 5.51 / 20.61 s                      |
| スタートから運転できるまで 中央値 / 最大 | 5.69 / 14.39 s           | 5.98 / 8.54 s                       |
| 街が最初に揃う 中央値 / 最大             | 3.48 / 17.72 s           | 4.14 / 19.09 s                      |
| 解除の理由                               | ready 26・town_timeout 4 | ready 24・town_timeout 5・timeout 1 |
| 解除後 2 s の最長フレーム 中央値 / 最大  | 67 / 150 ms              | 67 / 2,000 ms                       |
| エラー                                   | 0                        | 0                                   |

- 場所ごとの「街が最初に揃う」の中央値は、新宿 1.55 → 1.73 s、浅草 3.48 → 6.06 s、池袋 17.4 → 15.0 s（前後とも大半が 12 s の打ち切り）、渋谷 5.15 → 3.10 s、東京駅（戻り）2.07 → 2.46 s。浅草は 6 回中 5 回が main の中央値より遅く、渋谷は逆に速い。
- 浅草の各回で、移動から次の移動までに書かれた準備の行を見た。待ちの合計 ÷ 解析の枠 5 を、街の条件が延びる量の上限とした。300 m より外のタイルも数えるので、実際より大きく出る。上限は回によって約 0.9〜2 s だった。待ちと遅さは揃わない。
  - 待ちが多かった回（after-1・2・6、最初の約 10 s で 7.5〜9.8 s）は、街が揃うのが速かった（3.9〜5.1 s）。運転できるまでは 5.0〜7.0 s で、main のふつうの回の 5.8〜6.6 s と同程度。
  - 遅かったのは after-3・after-5・after-4。after-3 は 12 s で打ち切られたのに、待ちは最初の 10 s の 199 メッシュで 601 ms しかない（次の行を足しても上限 約 0.9 s）。after-5 は道路と着地の条件が欠けた回。after-4（9.7 s）は、最初の行が前の移動にまたがるので分けられない。
- 最大の 20.61 s と 2,000 ms のフレームは after-5 の浅草で、load 48→75 の回だった。理由は `timeout` で、欠けていたのは landed・roadsIdle・onStreet（道路と着地）。街は 6.9 s で揃っていた。同じ回の新宿の 12.6 s も、街は 2.3 s で揃っている。
- `just check-arrival` はこの枝で 22 項目とも通った。

## main 92421063 の上での取り直し（レビュー）

#15・#12 が入った 92421063 の上で、main とこの枝を ABBA の順で 6 組走らせた（移動 30 回・スタート 6 回ずつ、load 9〜30）。この枝の 6 セッションは全部 Worker で動いた（inline 0、`building_worker_failed`・`uncaught_error`・スキーマ違反 0）。1 セッションのログは 590〜618 行で、2,000 行の環に収まる。

| 6 組（92421063）                     | main 92421063            | この枝                   |
| ------------------------------------ | ------------------------ | ------------------------ |
| 移動から運転できるまで 中央値 / 最大 | 5.78 / 14.62 s           | 5.30 / 13.02 s           |
| スタートから運転できるまで 中央値    | 6.38 s                   | 5.19 s                   |
| 街が最初に揃う 中央値                | 4.31 s                   | 4.48 s                   |
| 解除の理由                           | ready 26・town_timeout 4 | ready 25・town_timeout 5 |
| 解除後 2 s の最長フレーム 中央値     | 67 ms                    | 50 ms                    |

- 浅草の「街が最初に揃う」の中央値は 5.39 → 5.34 s で、56e58ea6 で見えた延び（3.48 → 6.06 s）は再現しなかった。town_timeout は前後とも全部池袋。
- 同じ場所・同じ組の 36 対のうち、運転できるまでがこの枝の方が速かったのは 26 対。
- `just measure-building-worker`（load 24→14）: 全値の一致は同じ。128 依頼のメイン CPU は旧同期 1,047.0 ms、Worker 27.7 ms、分割版 1,613.1 ms、1 依頼の最大は 17.4 / 0.6 / 22.3 ms。
- `just measure-road-streaming` を交互に 3 回ずつ（load 10〜54）: 新地域ワープの最長フレームは main 550 / 650 / 667 ms、この枝 733 / 516 / 800 ms。連続ワープは main 133 / 183 / 133 ms、この枝 200 / 183 / 233 ms。最長フレームは前後とも render が 441〜508 ms を占め、差は読めない。

# 実ゲームの前後

条件は夜雨・seed 20261006・traffic=full・東京駅から。前は main 56e58ea6 の作業木、後はこの枝で、交互に 1 回ずつ走らせた。表の列は、新地域ワープ（吾妻橋）と連続ワープ（新宿 → 東京駅）の着地（`warp_landed.durationMs`）・最長のフレーム間隔・50 ms 超のフレーム数。[^gameplay]

| 走り                 | load（始め→終わり） | 新地域 着地 / 最長 / 50ms超 | 連続ワープ 着地 / 最長 / 50ms超 |
| -------------------- | ------------------- | --------------------------- | ------------------------------- |
| main                 | 7→25                | 2.97 s / 683 ms / 38        | 2.19 s / 233 ms / 24            |
| この枝               | 25→12               | 2.58 s / 583 ms / 23        | 1.90 s / 183 ms / 18            |
| Profiler あり この枝 | 12→9                | 2.69 s / 617 ms / 23        | 1.89 s / 200 ms / 17            |
| Profiler あり main   | 9→8                 | 2.70 s / 567 ms / 24        | 1.87 s / 200 ms / 17            |

- 通常・道路更新・原点変更の場面は、前後とも最長 50.1 ms 以下だった（50 ms 超のフレームは main で道路更新 1・原点変更 3、この枝で 0）。
- 新地域の準備は 136〜140 メッシュで、全部 Worker だった。メイン CPU の合計は 6.6〜8.7 ms、計算の合計は 264〜331 ms、待ちの合計は 3.5〜3.8 s（p95 75〜76 ms）。
- CPU プロファイル（1 ms 間隔、メインスレッド、新地域）で見た近景の load-model のリスナー: main は 374.9 ms で、内訳は `addFacadeAttribute` 128.8 ms（遠景の約 1 ms を含む）・`cutFootprints` 126.1 ms で、残りの約 120 ms のほとんどがリスナー内の ECEF 変換だった。この枝は 129.6 ms で、ほぼ全部が `cutFootprints`（122.5 ms）。リスナーの残りは 7 ms。代わりに `processTileModel` から入る準備（入力の写し・送信）に 8.8 ms かかる。
- **最長のフレームは前後とも 500〜700 ms 残る。** 1 回ずつで、負荷も揺れているので、前後の差は読めない。
- 全部の走りで、`uncaught_error`・`building_worker_failed`・道路と水の Worker の失敗・スキーマ違反は 0 件だった。

# 描画と近景の数え合わせ

- `just measure-facade-shadows`: この枝で、両 backend・昼夜・3 つの窓設定の 12 条件・24 組、計 9,830,400 値の差が 0 だった。WebGPU で建物を動かした後の差（この枝 4,995 値・最大 101、main 2,349 値・最大 101）は、走りごとに数が揺れる、もとからの癖。[^shadow] [^shadowdoc]
- 昼（前後）と夜（この枝）で、スタートと吾妻橋への移動の後に近景を数えた。タイルはどれも 1 メッシュで、スタート 488・移動後 622 の全メッシュに属性が付いた。失敗したタイル・コンソールの「Failed to load tile」・`building_worker_failed` はどれも 0。夜の画面では窓が点いている。load-model のリスナーで投げた例外は `uncaught_error` に出ない（レンダラーの catch で `load-error` になる）。そのため、この数え合わせで全メッシュが準備を通ったことを確かめた。[^probe] [^parser]
- `vite build` で、Worker は別のチャンク（`buildingFacade.worker-*.js`、98.65 kB）に出る。

# 確かめていないこと・残ること

- **街の条件の待ち。** 上の浅草の見積もりは上限で、近くのタイルだけの待ちは測っていない（processTileModel を包んで `nearbyMarks.distanceOf` で分ければ測れる）。空いた機械では測っていない。
- **仕上げの間の 1 枚ずつの解析**（#182）で、1 枚ごとに Worker の往復が挟まる分の遅れも、個別には測っていない。解除後 2 s のフレームの中央値は前後とも 67 ms だった。
- landmark の切り抜き（`cutFootprints`）は、新地域で約 120〜130 ms がメインスレッドに残る。
- 移動の画面の 6 組・ゲーム全体・部品の計測は、56e58ea6 と 92421063 の上で取った。地形の Worker（#17）が入った後の main では取り直していない。
- perf-road-streaming の `buildingPreparation` は場面の開始時刻で切るが、準備のログは「idle か 10 s ごとに 1 行」の合計なので、行が場面をまたぐ（新地域ワープが streaming 78 + idle 56 メッシュに割れた回がある）。場面ごとの準備量としては読めない。
- 「属性を processTileModel の中で付けると LRU のバイトが約 27 % 増える」は 56e58ea6 では測り直していない。
- 再現: `just serve-dev` のあと `QA_URL=<開発サーバー> QA_PORT=<空きポート> just measure-building-worker`。ゲーム全体は `just measure-road-streaming`（Profiler ありは `QA_PROFILE=1 QA_MODES=coldWarp,latestWarp`）。移動の画面は `just measure-arrival` と `compare-arrival`、`just check-arrival`。計測中は編集・ビルド・テストをしない。

[^code]: Worker・分割版、取り付けの時点、読み込みごとのログ。

[^original]: 固定した旧外壁の実装。

[^parser]: 準備・バイトの数え上げ・load-model の順と、リスナーの例外の行き先。

[^tests]: 転送・失敗・破棄・取り付けの時点・ログの行数の回帰テスト。

[^components]: 実属性と本番の属性の全値の一致と、各依頼の時間。

[^arrival]: 移動・スタートの読み込み画面の前後と、ログの環の溢れ。

[^gameplay]: main とこの枝の全モードの計測とプロファイル。

[^probe]: 近景の全メッシュの属性と LRU の数え上げ。

[^shadow]: 外壁の材質の描画。

[^budget]: 近景の LRU の上限を決めた記録。

[^arrivaldoc]: 移動・スタートの読み込み画面の仕組み。

[^shadowdoc]: WebGPU の影の更新の癖。
