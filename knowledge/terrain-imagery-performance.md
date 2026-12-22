---
type: Metric
title: "地形の写真が届いてもシェーダーを作り直さない（性能 PR #20 の作り直し）"
description: "地形のチャンクは map も maskNode も無い灰色の材質で始まり、写真が届くと map・水域マスクを付けて needsUpdate を立てていた。写真の到着と、灰色のチャンクが全部写真に替わった後の新しい灰色のチャンクで、three がシェーダーを同期で作り直していた。初めから白い 1 画素の map（全チャンクで共有）と乾いた水域マスクを持たせ、写真・解像度・スタイル・水域は値だけ替える。水域を灰色に切り抜かない条件は imageryZoom > 0 にした。main 7c8acaa8（#17 の地形 Worker の後）と、載せ直した 4d6aa55e（#16 の後）・665dad58（#19 の後）の上で、8 チャンク・9 状態の固定の場面の WebGPU・WebGL2 の昼夜 14,745,600 値が旧処理と一致し、地形のシェーダーの作成は 3 → 1 回、写真の到着以後は 2 → 0 回。同じ開発サーバーで main と交互に 3 組走らせた夜雨の吾妻橋へのワープでは、main の運転中のフレームに載る灰色の作り直し（9.2〜9.3 ms、3 走りのうち 2 走り）が枝で 0 回になった。665dad58 の上で main と交互に 10 組走らせた同じワープ（レビューの取り直し）でも、地形の同期の作成は main 10 本中 9 本で 1〜2 回、枝は 10 本とも 0 回。perf-road-streaming の夜雨 8 場面では main の coldWarp が走りごとに 0〜1 回揺れ、枝は 0 回。最長のフレームと 50 ms 超の回数は main 自身の幅の内側で、フレームの改善とは言えない（load 6〜29）。写真を止めた実ゲームで、写真の前は main と同じく水域を切り抜かず、写真の後は今の水域で切り抜き、材質の version は上がらない。10 月の旧 PR #20 の数値は引き継がない。"
tags: [terrain, rendering, water, testing]
status: draft
stale_after: 2027-06-09T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-08T23:58:02Z }
verified:
  - { by: process:headless-chrome-terrain-imagery-parity-on-92421063, at: 2026-12-08T23:07:55Z }
  - { by: process:headless-chrome-terrain-imagery-parity-on-7c8acaa8, at: 2026-12-08T23:12:44Z }
  - { by: process:headless-chrome-night-rain-warps-main-and-port-alternating, at: 2026-12-08T23:20:30Z }
  - { by: process:headless-chrome-held-photos-main-and-port, at: 2026-12-08T23:22:20Z }
  - { by: process:headless-chrome-road-streaming-8-scenes-port, at: 2026-12-08T23:24:45Z }
  - { by: process:headless-chrome-terrain-imagery-parity-on-4d6aa55e, at: 2026-12-08T23:28:37Z }
  - { by: process:headless-chrome-night-rain-warps-main-and-port-on-4d6aa55e, at: 2026-12-08T23:33:54Z }
  - { by: process:just-check-all-4204-tests-on-4d6aa55e, at: 2026-12-08T23:38:58Z }
  - { by: process:vite-build-on-4d6aa55e, at: 2026-12-08T23:39:40Z }
  - {
      by: process:headless-chrome-road-streaming-8-scenes-main-and-port-on-665dad58,
      at: 2026-12-08T23:46:38Z,
    }
  - { by: process:headless-chrome-terrain-imagery-parity-on-665dad58, at: 2026-12-08T23:47:10Z }
  - { by: process:just-check-all-on-665dad58-11-timed-out-files-passed-alone, at: 2026-12-08T23:53:43Z }
  - { by: process:vite-build-on-665dad58, at: 2026-12-08T23:54:13Z }
  - { by: process:review-night-rain-warps-10-pairs-on-665dad58, at: 2026-12-09T00:40:00Z }
  - { by: process:review-road-streaming-8-scenes-main-and-port-on-665dad58, at: 2026-12-09T00:30:00Z }
sources:
  - id: code
    resource: ../src/world/terrainMaterial.ts（WHITE_MAP・createTerrainMaterial・setTerrainImagery・disposeTerrainImagery）、../src/world/terrain.ts（buildChunk の材質・applyWater の hasImagery・loadImagery・disposeChunk）
    title: 初めから写真と同じ構成の材質と、値だけの写真・マスクの差し替え
    author: claude-opus-5-5
  - id: native
    resource: ../node_modules/three/src/renderers/common/RenderObject.js（0.186.1 の getMaterialCacheKey）、../node_modules/three/src/nodes/accessors/TextureNode.js（colorSpaceToWorking）
    title: 材質のキーはテクスチャのどれかではなく有無・mapping と、WebGPU ではサンプラーの filter・wrap を入れる
  - id: tests
    resource: "tests/terrainMaterial.test.ts（共有の白い map が、読み込み中の別のチャンクの破棄や写真の到着で捨てられないこと。写真の大きさ・水域マスクを替えても customProgramCacheKey と version が変わらないこと）、tests/terrainWorker.test.ts（Worker で準備したチャンクで、写真の前の水域は灰色に切り抜かず、写真の後は今のマスクに付いていく）、tests/terrainImagery.test.ts（本物の loadImagery で写真を載せ、写真の前は灰色・白い map・乾いたマスクのまま、後は写真・白・今のマスクで、材質の version が上がらない）"
    title: 共有の白い map の持ち主・プログラムのキー・水域の切り抜きの時期の検査
    author: claude-opus-5-5
  - id: parity
    resource: "scripts/qa/perf-terrain-imagery.mjs と terrain-imagery-parity.html（just measure-terrain-imagery）を、この作業木の開発サーバー（vite 6540、DevTools 6541）で 1 本ずつ。7c8acaa8 の上: .qa/perf/2026-12-08T23-12-40-941Z-p20r2-fixture-7c8a/report.json（served 7c8acaa8+6a11f8、load 23.2）。92421063 の上: .qa/perf/2026-12-08T23-07-50-025Z-p20r2-fixture-1/report.json（served 92421063+705dd4、load 6.7）。4d6aa55e の上: .qa/perf/2026-12-08T23-28-34-678Z-p20r2-fixture-4d6a/report.json（served 4d6aa55e+35062f、load 40.1）。665dad58 の上: .qa/perf/2026-12-08T23-47-07-675Z-p20r2-fixture-665d/report.json（served 665dad58+06f706、load 20.8）。作業木のローカル（git 管理外）"
    title: 8 チャンク・9 状態・両 backend・昼夜の全画素と地形のシェーダーの作成
    author: claude-opus-5-5
  - id: live
    resource: "QA_LIVE=1 の perf-terrain-imagery.mjs を、同じ開発サーバー（vite 6540、DevTools 6542）で terrain.ts・terrainMaterial.ts だけを origin/main の物とこの変更に差し替えて交互に 6 本（2026-12-08 23:13〜23:20Z）。main: .qa/perf/2026-12-08T23-13-06-589Z-p20r2-live-main-1、23-16-53-790Z-p20r2-live-main-3、23-18-07-144Z-p20r2-live-main-3。枝: 23-14-26-409Z-p20r2-live-branch-1、23-15-41-271Z-p20r2-live-branch-2、23-19-19-403Z-p20r2-live-branch-3。差し替えの手順 .qa/p20-r2/ab.sh とログ ab-7c8a.log。4d6aa55e の上: main 2026-12-08T23-28-49-266Z-p20r2-live-main-4、枝 23-30-06-687Z-p20r2-live-branch-4・23-32-40-405Z-p20r2-live-branch-5（ログ ab-4d6a.log・ab-4d6a-b5.log）。92421063 の上の main 1 本 2026-12-08T23-08-32-411Z-p20r2-live-main-1。作業木のローカル（git 管理外）"
    title: 夜雨のワープ 2 場面の地形のシェーダーの作成・パイプライン・フレーム
    author: claude-opus-5-5
  - id: held
    resource: "一度きりの確かめ .qa/p20-r2/stall-check.mjs と stall-ab.sh（リポジトリに入れていない）。結果は .qa/p20-r2/stall-main/・stall-branch/ の report.json と grey.png・photo.png、ログ stall-ab.log。作業木のローカル（git 管理外）"
    title: 写真を止めた実ゲームの各チャンクの材質の状態
    author: claude-opus-5-5
  - id: streaming
    resource: "scripts/qa/perf-road-streaming.mjs（just measure-road-streaming、QA_CDP_PORT=6544）。665dad58 の上: main .qa/perf/2026-12-08T23-41-33-934Z-streaming/report.json・枝 .qa/perf/2026-12-08T23-44-06-889Z-streaming/report.json（terrainMaterial.ts の SHA-256 main 8e01cf6d…・枝 3e413f9f…、差し替えの手順 .qa/p20-r2/streaming-ab.sh）。7c8acaa8 の上の枝 1 本 .qa/perf/2026-12-08T23-22-47-484Z-streaming/report.json。端末のログ .qa/logs/2026-12-09/*.jsonl。作業木のローカル（git 管理外）"
    title: 夜雨の 8 場面の地形のシェーダーの作成と失敗の数
    author: claude-opus-5-5
  - id: october
    resource: https://github.com/kexi/tokyo-od-game/pull/20
    title: 10 月の旧 PR #20（#19 の外壁シェーダーまでのスタックの上、Chrome 154 での計測）
  - id: mask
    resource: terrain-mask-performance.md
    title: 水域マスクの式のチャンク間での共有（PR #11 の作り直し）
  - id: worker
    resource: terrain-worker-performance.md
    title: 地形の標高・頂点・法線の Worker での準備（PR #17 の作り直し）
---

# 何を変えたか

2026-12-22 の時点では履歴: この節より下の数字は three.js 時代の描画のもの。計測に使った `just measure-terrain-imagery`（perf-terrain-imagery.mjs と terrain-imagery-parity.html） は、three.js を読むので今の版では動かず、[ネイティブ WebGPU](native-webgpu.md) の作業で削除した（最後の版は git の 9501f48）。

`src/world/terrain.ts` の地形チャンクは、最初は map も maskNode も無い灰色（0x8a8f86）の材質で描き、写真が届くと `loadImagery` が map・白の色・共有の水域マスク（`bindTerrainMask`）を付けて `needsUpdate` を立てていた。three の材質のキーは map の有無で変わるので、写真が届いたチャンクを最初に描くフレームで、写真用のプログラムを同期で作っていた。灰色のチャンクが全部写真に替わると灰色のプログラムを使う物が無くなり、ワープの先で新しい灰色のチャンクを描くときにまた作る。[^code] [^native]

`src/world/terrainMaterial.ts` に次を足した。[^code]

- `createTerrainMaterial(dry)`: 新しいチャンクの材質。初めから白い 1 画素の sRGB の map（`WHITE_MAP`、全チャンクで共有）と乾いた 1 画素の水域マスク（terrain.ts の `NO_WATER`）を持つ。色は 0x8a8f86 のままで、白との掛け算で前と同じ灰色を描く。白の filter・mipmap・flipY・colorSpace は `loadImagery` の CanvasTexture と同じにした。three 0.186.1 の `RenderObject.getMaterialCacheKey` はテクスチャのどれかではなく、有無と mapping、WebGPU ではサンプラーの filter・wrap をキーに入れる。色空間はこのキーに入らずにサンプリングのコード（`TextureNode` の `colorSpaceToWorking`）へ焼き込まれるので、白も写真と同じ sRGB にした（違えば写真が白の色空間のまま読まれる）。[^native]
- `setTerrainImagery(material, photo, mask)`: 写真（最初・解像度の上げ下げ・スタイルの変更）とその時の水域マスクを値だけ替える。材質の version は上げない。
- `disposeTerrainImagery(material)`: チャンクが持つ写真だけを捨てる。白い 1 画素は読み込み中の全チャンクの物なので捨てない。

`terrain.ts` は材質を `createTerrainMaterial(NO_WATER)` で作り、`loadImagery` は `setTerrainImagery` の 1 行、`disposeChunk` は `disposeTerrainImagery` にした。`applyWater` が水域マスクを材質に結び直す条件を `maskNode !== null`（terrain-mask-performance.md の `hasMaskShader`）から `chunk.imageryZoom > 0` に替えた。初めから全チャンクに maskNode があるので、前の条件のままだと写真の前に灰色の地面から川を切り抜いてしまう。[^code] [^tests] [^mask]

頂点・法線・高さ・コライダーと、#17 の Worker での準備は触っていない。最初の灰色でも写真用の構成を使うので、最初の 1 回の作成そのものを非同期にした変更ではない。[^worker]

# 固定の場面（8 チャンク・9 状態・両 backend・昼夜）

`just measure-terrain-imagery`。8 枚の地形・太陽・影（main の `useStableShadows`）を 320×320・antialias なしで描き、旧処理（main と同じ: 写真まで map なし、写真で map・マスク・needsUpdate）と新しい関数を交互の順で比べる。9 状態は 灰色・写真の前の水域待ち・最初の写真・解像度の上げ・スタイルの変更・水域の交換・原点相当の移動・タイルの交換・交換したタイルの写真。写真と水域の変更で画が実際に変わること（100 画素超）も検査し、何も描かない実装が比較をすり抜けないようにした。「写真の前の水域待ち」は両方とも乾いたまま描く状態で、写真の前に水域を切り抜かないことはこの場面ではなく単体テストと写真を止めた実ゲームで確かめた。[^parity] [^tests] [^held]

main 7c8acaa8 の上（M2 Max・Chrome 158.0.8127.108、load 23.2）で、36 画像の **14,745,600 値が旧処理と完全に一致**。写真と水域による変化は 73,292〜73,358 画素・22,728〜22,761 画素。[^parity]

| 描画方式 | 時刻 | 地形のシェーダーの作成 旧 → 新 | 写真の到着以後の作成 旧 → 新 | 同期の組み立て CPU 旧 → 新 |
| -------- | ---- | ------------------------------ | ---------------------------- | -------------------------- |
| WebGPU   | 昼   | 3 → 1                          | 2 → 0                        | 24.0 → 5.1 ms              |
| WebGPU   | 夜   | 3 → 1                          | 2 → 0                        | 10.7 → 3.9 ms              |
| WebGL2   | 昼   | 3 → 1                          | 2 → 0                        | 15.9 → 4.5 ms              |
| WebGL2   | 夜   | 3 → 1                          | 2 → 0                        | 12.1 → 5.7 ms              |

旧の 3 回は 最初の灰色・最初の写真・灰色のタイルの交換。新は最初の 1 回だけ。92421063（#17 の前）の上の 1 本（load 6.7）も、載せ直した 4d6aa55e（#16 の後）の上の 1 本（load 40.1）も、同じく全値一致・3 → 1・2 → 0 だった。CPU は 92421063 で 25.0・10.4・15.5・17.7 → 5.6・4.3・4.0・6.9 ms、4d6aa55e で 21.9・10.3・15.3・11.2 → 4.7・3.7・4.2・5.4 ms（表と同じ並び）。#19 の後の 665dad58 の上の 1 本（load 20.8）も全値一致・3 → 1・2 → 0 で、CPU は 29.6・11.7・19.7・13.3 → 5.9・5.4・5.3・6.5 ms。CPU は同期の NodeBuilder.build だけで、GPU の時間でも、初回の JIT の揺れを除いた値でもない。ゲーム全体の改善率にはしない。[^parity]

# 実ゲームの夜雨のワープ（同じ開発サーバーで main と枝を交互に 3 組）

`QA_LIVE=1 just measure-terrain-imagery`。夜雨・seed 20261006・traffic=full・東京駅から始めて 30 s 運転した後、未読込の吾妻橋へのワープ（coldWarp）と、新宿の次に東京駅へのワープ（latestWarp）。どちらもワープから新しい道路が入って 10 s、さらに新しいチャンクに全部写真が載るまでを数える。同じ開発サーバーで terrain.ts・terrainMaterial.ts だけを origin/main の物とこの変更に差し替え、main → 枝 → 枝 → main → main → 枝 の順に走らせた（2026-12-08 23:13〜23:20Z、M2 Max・Chrome 158、load 6.1〜18.3）。served は main 7c8acaa8+d53482・枝 7c8acaa8+6a11f8 で、どの走りも始めと終わりで同じ。例外・Worker・道路・地形・ログスキーマの失敗は全走り 0 件。[^live]

| 場面       | 地形の同期の作成（3 走り） main → 枝   | 最長のフレーム間隔 main / 枝                 | 50 ms 超 main / 枝         |
| ---------- | -------------------------------------- | -------------------------------------------- | -------------------------- |
| coldWarp   | 1・1・0 回（9.3・9.2 ms） → 0・0・0 回 | 516.6・466.6・550.0 / 533.2・483.2・466.7 ms | 17・21・14 / 22・20・19 回 |
| latestWarp | 0・0・0 → 0・0・0 回                   | 116.7・133.4・150.0 / 133.4・133.3・133.3 ms | 14・12・17 / 15・15・16 回 |

main の coldWarp の 9.3・9.2 ms は、新しい灰色のチャンクを描くための灰色のプログラムの作り直し（パイプラインも 1 本）で、2 回とも読み込み画面が上がった後（0.9 s・2.0 s 後）の運転中のフレームに載っていた。3 走り目に無かったのは、読み込み画面の下で世界を描かないうちに写真が先に届き、灰色を一度も描かなかったためと見られる（届く順による。確かめてはいない）。枝は 3 走りとも 0 回。[^live]

**フレームの改善とは言えない。** 最長のフレーム（460〜550 ms）・50 ms 超の回数は main と枝で変わらず、地形の作成以外（新地域の街・道路・コライダー等）が占める。この変更で消えるのは、運転中のフレームに 1 回載ることのある 9 ms 前後の同期の作成だけ。[^live]

#16 が main に入った後の 4d6aa55e（地形のファイルは 7c8acaa8 と同じ）へ載せ直した後、同じ場面を main 1 本・枝 2 本だけ取り直した（2026-12-08 23:28〜23:34Z、load 16.6〜25.1）。main の coldWarp は 1 回（14.8 ms、読み込み画面が上がった 2.1 s 後）、枝は 2 本とも coldWarp・latestWarp で 0 回。最長のフレームは coldWarp main 666.6 / 枝 600.0・566.6 ms、latestWarp main 166.7 / 枝 200.0・183.3 ms で、これも差とは言えない。この間に開発サーバーが一度止まり同じポートで立ち直ったため（原因は確かめていない）、main の 1 本は終わりの served が、枝の 1 本目は始めの served が空になった（ページは止まらず、例外・失敗 0 件）。枝の 2 本目は始めと終わりとも 4d6aa55e+35062f。[^live]

レビューで #19 の後の 665dad58 の上でも取り直した（2026-12-09 00:05〜00:39Z、load 15〜29）。枝はこの作業木の開発サーバー、main は origin/main の複製を別のサーバーで配り、main と枝を交互に 10 組。coldWarp の地形の同期の作成は main 10 本中 9 本で 1〜2 回（1 本あたり合計 10.4〜36.1 ms、12 回のうち 11 回は読み込み画面が上がった後）、枝は 10 本とも 0 回。latestWarp（3 組）は両方 0 回、写真付きチャンクの作成と失敗は両方 0。coldWarp の最長のフレームの中央値は main 659 ms（550〜850）・枝 700 ms（533〜817）、50 ms 超の中央値は main 50 回（27〜77）・枝 44 回（18〜84）で、差は main 自身の幅の内側。別のサーバーから配ったので、フレームには木の違い以外の差も混ざりうる。報告は .qa/perf/_p20review-live-_（作業木のローカル、git 管理外）。[^live]

ウォームアップ（最初の 30 s）の作成は比べられなかった。記録器は `window.__game` ができてから入るので、最初の作成（読み込み画面の事前作成 compileAsync か最初の描画）が記録の前に済むことがある。main は 3 走りのうち 1 走りで 2 回（灰色 13.4 ms・写真 11.8 ms）、枝は 1 走りで 1 回（白い map の灰色 13.4 ms）を記録し、残りは 0 回だった。92421063（#17 の前）の上でも main を 1 本走らせ、coldWarp で 1 回（11.9 ms）だった（その時の枝の走りは #17 が main に入ったので途中で止めた）。[^live]

# 夜雨の 8 場面（perf-road-streaming、#19 の後の 665dad58）

#19 が main に入ってから、`just measure-road-streaming` は場面ごとにノードの組み立てを数える。載せ直した 665dad58 の上で、同じ開発サーバーで terrain.ts・terrainMaterial.ts だけを差し替え、main → 枝 を 1 本ずつ走らせた（2026-12-08 23:41〜23:46Z、DevTools 6544、load 12.1 → 27.0、26.3 → 24.7）。served は main 665dad58+7197bd・枝 665dad58+06f706 で、始めと終わりで同じ。[^streaming]

| 場面                           | 地形の同期の作成 main → 枝 | 最長のフレーム間隔 main / 枝 |
| ------------------------------ | -------------------------- | ---------------------------- |
| 通常・更新 5 場面・原点変更    | 0 → 0 回                   | 50.1〜66.8 / 50.1〜83.4 ms   |
| coldWarp（未読込の吾妻橋）     | 1 回（14.3 ms） → 0 回     | 749.9 / 850.0 ms             |
| latestWarp（新宿の次に東京駅） | 0 → 0 回                   | 200.0 / 149.9 ms             |

レビューの取り直し（main・枝 1 本ずつ、2026-12-09、load 15〜19）では、8 場面とも地形の同期の作成は main・枝 0 回だった。main の coldWarp は走りごとに 0〜1 回揺れるので、この 8 場面の数え方は main と枝の差の根拠にはせず、根拠は上の交互 10 組に置く。地形の非同期の作成は両方 0 回。例外・道路・Worker・地形・建物・ログスキーマの失敗は両方 0 件。端末のログは main が info 502・warn 3（guide_board_invalid 2・tide_table_failed 1）、枝が info 509・warn 2（guide_board_invalid 2）で、どれも地形と無関係（案内標識の検査、潮位表の外部 fetch）。フレームは 1 本ずつで負荷も高く、前後の比較には使わない。その前の 7c8acaa8 の上の枝 1 本（この数え方の前、load 3.7 → 19.8）も失敗 0 件だった。[^streaming]

# 写真が届く前の灰色と水域（実ゲーム、写真を止めて）

一度きりの確かめ（スクリプトと結果はリポジトリに入れていない）。吾妻橋の西（35.71065, 139.79900）・昼・晴れで始め、ページの fetch を包んで地理院の写真タイル（seamlessphoto）の返事を止めたまま、読み込み画面が上がり全チャンクの水域が入るまで待って材質の状態を読み、写真を通して全部載った後にもう一度読んだ。同じ開発サーバーで main と枝を 1 本ずつ（2026-12-08 23:21〜23:22Z、load 4.2〜4.4）。止めた写真の依頼は両方とも 354 件。[^held]

| 状態         | main（7c8acaa8+d53482）                                                        | 枝（7c8acaa8+6a11f8）                                                                               |
| ------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| 写真を止めた | 49 チャンク、水域のある 9 チャンクで切り抜き 0、map なし、色 8a8f86、version 0 | 49 チャンク、水域の 9 チャンクで切り抜き 0（乾いたマスク）、map は白い 1 画素、色 8a8f86、version 0 |
| 写真が載った | 9 チャンクとも今の水域で切り抜き、写真・色 ffffff、version 1                   | 9 チャンクとも今の水域で切り抜き、写真・色 ffffff、**version 0**                                    |

運転席からの画面は両方とも同じ灰色の地面だった。ただしこの視点からは川が見えず、切り抜きの有無は画面ではなく材質の状態で確かめた。[^held]

# 10 月の旧 PR #20 から変えたこと・持ってこなかったこと

- コードの本体（terrainMaterial.ts の `WHITE_MAP` と 3 関数、terrain.ts の 4 か所）は旧 PR のまま。`disposeTerrainImagery` の non-null assertion だけ、別名の条件で型を絞る形にした（動きは同じ）。[^october]
- tests/terrainWorker.test.ts の旧 PR のテストは、#17 が main に入ったので変えずに載った（何を確かめるかのコメントだけ足した）。tests/terrainMaterial.test.ts の 2 本も旧 PR のまま。tests/terrainImagery.test.ts を足し、本物の `loadImagery` を通す（旧 PR のテストは `setTerrainImagery` を直接呼ぶ）。[^tests]
- scripts/qa/perf-terrain-imagery.mjs は旧 PR の固定比較に、DevTools の番号（QA_PORT）、配った木の build label（servedBuild.ts）、QA_LIVE=1 の実ゲームの計測を足した。terrain-imagery-parity.html は旧 PR のまま（`useStableShadows` は main にある）。justfile の measure-terrain-imagery は .ts を import するので `pnpm exec tsx` にした。perf-road-streaming.mjs の報告に残すソースの一覧に terrainMaterial.ts を足した（旧 PR と同じ 1 行。#17 で terrain.ts が一覧に入ったので当たる）。
- 10 月の数値（Chrome 154、前段の #19 までのスタックの上）は引き継がない。前段の #19（building-shader-performance.md）は、この記録の計測の途中で main に入った（665dad58）。固定の場面と夜雨の 8 場面はその上でも取り直したが、交互 3 組のワープは #19 の前の 7c8acaa8 の値。[^october]

# 再現

開発サーバーを立て、`just measure-terrain-imagery`（固定の場面）、`QA_LIVE=1 just measure-terrain-imagery` を main とこの変更で交互に（QA_URL で配る木、QA_PORT で DevTools の番号を替える）。計測中は編集・ビルド・テストを同時に走らせない。

[^code]: 初めから写真と同じ構成の地形の材質と、値だけの差し替え。

[^native]: インストール済みの three 0.186.1 の材質のキーの一次実装。

[^tests]: 共有の白い map の解放・プログラムのキー・水域を切り抜く時期の単体テスト。

[^parity]: 固定の場面の全画素と地形のシェーダーの作成。

[^live]: 同じ開発サーバーで main と交互に走らせた夜雨のワープ。

[^held]: 写真を止めた実ゲームの材質の状態（一度きり）。

[^streaming]: 665dad58 の上の main と枝の夜雨 8 場面（場面ごとの地形のシェーダーの作成と失敗の数）。

[^october]: 10 月の旧 PR #20。

[^mask]: 水域マスクの式の共有。

[^worker]: 地形の Worker での準備。
