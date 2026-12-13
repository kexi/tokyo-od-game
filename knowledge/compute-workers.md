---
type: Reference
title: 計算 Worker の共通部分（起動・返信の型・失敗時の切り替え・転送、#190）
description: 地形（#17）・水域マスク（#8）・建物の外壁属性（#16）・DEM の 4 つの計算 Worker（のちに舗装も）で別々に書いていた、ページ側の起動・id ごとの仕事・30 s の時間切れ・最初の失敗で Worker を手放して残りの仕事を分割の代わりへ回すこと（WorkerJobs、src/workers/workerJobs.ts）と、Worker 側の返信の形（id と結果、転送するバッファ、または error の文字列）（serveJobs、src/workers/serveJobs.ts）を 1 か所にまとめた。各計算の持ち主は、仕事の中身・写すか転送するか・代わりの走らせ方・終わった時のログだけを持つ。動きは変えていない。
tags: [rendering, testing]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T04:30:00Z }
verified:
  - { by: process:vitest, at: 2026-12-13T04:25:00Z }
sources:
  - { resource: tests/workerJobs.test.ts }
  - { resource: tests/terrainWorker.test.ts }
  - { resource: tests/waterCompute.test.ts }
  - { resource: tests/demCompute.test.ts }
  - { resource: tests/buildingFacadeWorker.test.ts }
---

# 計算 Worker の共通部分

性能 PR スタック（#131）で個別に増えた Worker（水域マスク #8・地形 #17・建物の外壁属性 #16、それより前からの DEM）は、ページ側も Worker 側も同じ形をそれぞれ書いていた。#190 でそれを 1 か所にまとめた。

## ページ側（WorkerJobs）

`src/workers/workerJobs.ts`。持ち主（`DemCompute`・`WaterCompute`・`TerrainCompute`・`BuildingFacadeCompute`）は 1 つずつ持つ。

- **起動**: 最初の `ready()` で Worker を作り、message・error・messageerror を受ける。失敗した後・閉じた後は null を返し、持ち主は代わり（ページで 4 ms ずつの分割、FrameWork + SerialWork）で走らせる。Worker の生成が投げた時は持ち主の try で受けて `fail()`。
- **仕事**: id は `nextId()`、手持ちは `jobs`（id → 仕事）。返信は id で仕事に渡す（`onDone`）。手持ちに無い id の返信、手放した Worker の遅れた返信、閉じた後の返信は捨てる。
- **失敗**: error を持つ返信、error イベント（message が無ければ「<名前> worker failed to load」。404・CSP で読み込めないスクリプト）、復元できない返信（messageerror）、送り（postMessage）が投げた時、30 s の時間切れ（`WORKER_JOB_TIMEOUT_MS`）。最初の 1 回だけ、手持ちの最初の仕事の span で `*_worker_failed` を書き、Worker を止め、手持ちの仕事を全部 `onFallback` へ渡す。以後はずっと代わりで走る。
- **閉じる**: `close()`（持ち主の dispose）。ログも代わりへの受け渡しも無い。仕事を断るのは持ち主。

## Worker 側（serveJobs）

`src/workers/serveJobs.ts`。各 `*.worker.ts` は、依頼から結果のフィールドと転送するバッファを返す関数を 1 つ渡すだけ。返信は `{ id, ...結果 }`（バッファは転送）、投げたら `{ id, error: String(error) }`。型は `WorkerReply<結果>`（`{ id } & 結果` か `{ id; error }`）。ページの物（log・three）は Worker に入れない。

## 持ち主に残したもの

- 依頼の中身と、写すか転送するか: 地形は DEM のタイルを写して転送、建物は頂点の配列を写して転送（元は描画・物理・代わりの計算が持つ）、水域と DEM は写すだけ（代わりの計算で元が要る）。
- 代わりの走らせ方: 水域は 1 つの FrameWork を使い回す（タイルごとの予算は小さな返信を 1 つの長いマイクロタスクの鎖にする）、地形は仕事の後に 1 回 yield、DEM は仕事を先に手持ちから外す。
- 終わった時のログ: 地形 `terrain_chunk_prepared`、水域 `water_masks_prepared`、建物は `onPrepared` で 1 回の読み込みにまとめる、DEM は無し。
- 舗装（src/world/pavingCompute.ts、`paving.worker.ts`、2026-12）: 1 回の敷き直しで作る歩道（作り置きを使えないもの、床版の無い所）をまとめて 1 つの仕事にし、その下の DEM のタイル（z15、周り 1 枚まで）を写して転送する。Worker は `pavingJob.ts` の `buildPaving` で、ページと同じ `pieceSteps` を `tileDem.ts` の `TileDem`（DemStore と同じ頂点の読み方）の地面で走らせ、結果の配列を転送で返す。代わりの走らせ方は呼び手（pavements.ts）が持つ: 返事が null（Worker が無い・失敗）ならページで分割して作る。ログは `pavements_built` の `workerPolygons`。16 枚未満はページで作る（`WORKER_LEAST`）。返事を待つ間、敷き直しの手順は返事の Promise を yield し、FrameWork.run はフレームを譲ってその Promise が済むまで手順を進めない。最初は yield を繰り返して返事を見ていたが、読み込み画面の下（`coveredBudgetMs` 32 ms）では 1 フレームの間ずっと回り、銀座で 1.5 s に約 316 万回、フレームが 50–67 ms になった（Mac の計測）。

## 変えたこと（動き）

- error イベントに message が無い時の文言（「… failed to load」）を、水域・建物だけでなく地形・DEM にも付けた。前は空文字列をログに書いていた。
- 手放した Worker の遅れた返信を捨てる確かめ（`worker === this.worker`）を、水域だけでなく 4 つ全部に掛けた。前の 3 つは、手放した時に手持ちから仕事を外していたので、同じ結果だった。

## 入れなかったもの

道路網の Worker（`roadNetworkBuilder.ts`）と経路の Worker（`drivingRoutePlanner.ts`）は、依頼の待ち行列・原点の世代・入れ替えの扱いが違う（最新の依頼だけを数える、失敗で同期に戻す時の状態が違う）ので、この PR では触っていない。音声合成（`tts.worker.ts`）と暗室（`darkroom.worker.ts`）も別の形。
