---
type: Metric
title: "ランドマークから離れた建物の三角形走査を省く（性能 PR #27 の作り直し）"
description: "ランドマークの切り抜き（Buildings.cutFootprints）は、どのタイルでも全頂点をローカル座標へ変換し、全三角形について全輪郭（main では 13 個・529 点）の箱と多角形を調べ、三角形ごとに一時配列を作っていた。BuildingFootprints が輪郭ごとの箱を輪郭が変わる時（hideFootprints・addHiddenRings・原点変更）にだけ作り、メッシュの Float32 の範囲と重なる輪郭だけを調べ、重ならなければ三角形を読まずに戻る。main 4d6aa55e の上で、実建物 64 メッシュの 478,354,764 値（輪郭に掛かる 18 メッシュを含む）が main の旧処理と一致した（4 回の計測のすべて）。4 回ずつの CPU は、固定の 48 メッシュで 768.0 → 180.4・800.2 → 162.3 ms、輪郭に掛かる 16 を足した 64 メッシュで 816.9 → 188.1・951.3 → 198.3 ms（約 77〜80 % 減）。東京駅 far の全タイルの切り抜きの合計は main 628.1・511.8 ms → 147.8・189.2 ms、新地域ワープの CPU プロファイルで 50 ms 超のフレームの中の切り抜きは 42.5・101.3 → 12.1・14.4 ms。最長フレーム（516〜833 ms）は前後とも影とシェーダーの組み立てで、改善とは言わない。負荷は load 9〜35。計測は main 4d6aa55e の上で取り、その後 main 665dad58（#19、切り抜きの処理は同一）へ載せ直して全検査を取り直した。"
tags: [plateau, rendering, testing]
status: draft
stale_after: 2027-06-09T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-09T00:10:00Z }
verified:
  - { by: process:measure-building-footprints-4-runs-on-4d6aa55e, at: 2026-12-09T00:08:05Z }
  - { by: process:measure-tile-memory-time-parse-abba-on-4d6aa55e, at: 2026-12-08T23:48:59Z }
  - { by: process:measure-road-streaming-abba-on-4d6aa55e, at: 2026-12-08T23:46:12Z }
  - { by: process:measure-frame-attribution-abba-on-4d6aa55e, at: 2026-12-08T23:55:03Z }
  - { by: process:vitest-mutations-buildingFootprints-wiring-and-qa-browser, at: 2026-12-09T00:16:00Z }
  - { by: process:cpuprofile-cut-always-under-cutFootprints, at: 2026-12-09T00:17:00Z }
sources:
  - id: code
    resource: ../src/world/buildingFootprints.ts, ../src/world/buildings.ts（hideFootprints・cutFootprints・addHiddenRings）
    title: 輪郭の箱の作り置き、メッシュの Float32 の範囲での絞り込み、作業配列の使い回し、輪郭が変わる 3 か所での作り直し
    author: claude-opus-5-5
  - id: october
    resource: https://github.com/kexi/tokyo-od-game/pull/27（24f44379・b0106a2b。base は perf/ground-height-queries、土台に未マージの #26 の 88e0281c）
    title: 10 月の PR。BuildingFootprints と単体テストはそのまま持ち込み、buildings.ts と計測の道具は main に合わせて書き直した
  - id: reference
    resource: https://github.com/kexi/tokyo-od-game/blob/4d6aa55e52cd84d22a546b2b6e87d1cc6b2a69ef/src/world/buildings.ts
    title: 比較の基準に固定した main の旧 cutFootprints と collapseInside
  - id: tests
    resource: tests/buildingFootprints.test.ts（indexed と非 indexed、凹の輪郭、Float32 の境界、入力の ECEF と位置を変えないこと、GPU の version、離れたメッシュで index を読まないこと、輪郭の入れ替えと小さい次のメッシュ、NaN の頂点）、tests/buildingFootprintWiring.test.ts（addHiddenRings の後に読んだタイル、原点変更の後の近景・遠景）、tests/qaBrowserLaunch.test.ts（DevTools の接続が切れた時）
    title: 単体テスト・Buildings の配線テスト・QA の道具のテスト
    author: claude-opus-5-5
  - id: component
    resource: "scripts/qa/perf-building-footprints.mjs（just measure-building-footprints）を、この枝の開発サーバー（vite 6581、DevTools 6590）で 4 回。.qa/perf/2026-12-08T23-34-20-694Z-building-footprints、2026-12-08T23-55-26-845Z-building-footprints、2026-12-08T23-57-39-815Z-building-footprints（輪郭に掛かるメッシュを足した版）、2026-12-09T00-06-30-174Z-building-footprints（最終のソース。4 ファイルの SHA-256 が最終版と一致）。作業木のローカルで git 管理外"
    title: 実メッシュの全値照合と、旧・新を交互に 4 回ずつの CPU
    author: claude-opus-5-5
  - id: tiles
    resource: "scripts/qa/memory-tiles.ts --time-parse（just measure-tile-memory）。前は main 4d6aa55e の作業木（vite 6580）、後はこの枝（6581）を A・B・B・A の順に。.qa/memory-tiles/fp-main-1.json・fp-branch-1.json・fp-branch-2.json・fp-main-2.json"
    title: 東京駅 far の全タイルの切り抜き 1 回ずつの時間
    author: claude-opus-5-5
  - id: gameplay
    resource: "scripts/qa/perf-road-streaming.mjs（この枝の版、buildingCutFootprints の包みを足した）を QA_URL で両方のサーバーへ A・B・B・A。.qa/perf/2026-12-08T23-36-40-261Z-streaming（main）、23-38-52-188Z（枝）、23-41-09-598Z（枝）、23-43-49-489Z（main）。scripts/qa/frame-attribution.ts（just measure-frame-attribution）も A・B・B・A で .qa/frame-attribution/fp-main-1・fp-branch-1・fp-branch-2・fp-main-2"
    title: ゲーム全体の 8 場面、切り抜きの呼び出しの時間、50 ms 超のフレームの中の切り抜き
    author: claude-opus-5-5
  - id: baseline
    resource: perf-baseline.md
    title: Phase 0 の帰属（cutFootprints は新地域で 125 / 12.4 / 2、東京駅 far の 496 回で合計 539 ms）
  - id: facade
    resource: building-facade-worker-performance.md
    title: "#16 の作り直しで、近景の load-model に残った約 125 ms が切り抜きだと分かった記録"
---

# 何を変えたか

ランドマーク（と首都高の切り通し・トンネル口）の足元の輪郭の中に重心がある PLATEAU の三角形を潰す処理（`Buildings.cutFootprints`）は、近景のタイルの `load-model` と遠景のタイルの準備（`prepareFarTiles`）の 2 か所から、メッシュごとに呼ばれる。#16 の作り直しの後、新地域の近景の load-model に残った約 125 ms はほぼこの処理だった。[^facade] main では、どのメッシュでも次のことをしていた。[^reference]

- 全頂点の ECEF をローカルの x・z へ変換し、毎回 `Float32Array` を 2 本作る。
- `collapseInside` の中で、輪郭ごとの箱を毎回 `map` と `Math.min(...)` で作り直す。
- 全三角形について `[a, b, c]` の配列を作り、全輪郭の箱を順に調べる。main の輪郭は東京駅・吾妻橋とも 13 個（529 点）で、10 月の PR の時（2 個）より多い。

`BuildingFootprints`（新しいファイル）は次のようにする。[^code]

- 輪郭ごとの箱は `setRings` で 1 回だけ作る。`Buildings` は `hidden` を作り直す 3 か所（`hideFootprints`、`addHiddenRings`、原点変更の `setFrame` が呼ぶ `hideFootprints`）で呼ぶ。
- 頂点を変換するループで、メッシュの範囲も求める。範囲は重心の判定と同じ Float32 に丸めた値で取る（丸める前の値で取ると、輪郭の辺へ丸められた頂点のメッシュを飛ばしてしまう）。
- 範囲と重なる輪郭だけを候補にし、候補が無ければ index を読まずに 0 を返す。
- 変換の作業配列は 1 組を持ち、最大のメッシュまで伸ばして使い回す（切り抜きは同期で、どのタイルもこの配列を持たない）。
- 重心の式・演算の順・index の縮退・非 indexed の位置の縮退・GPU の更新の印は main と同じ。

# 10 月の PR とトリアージから変えたところ

- **`BuildingFootprints` と単体テスト 6 件はそのまま持ち込んだ。** 変えたのは、ローカル変数の `isFinite`（大域の関数と同じ名前）を `isFiniteVertex` にしたことと、コメントだけ。[^october] [^tests]
- **buildings.ts は main に合わせて書き直した。** 10 月の PR の差分は main に当たらない。main は `hideFootprints(cut, walls)` の 2 引数で、#16 の作り直しで ECEF は Worker から来る（`preparation.attach`）。`collapseInside` は `addHiddenRings`（首都高の切り通し・トンネル口。読み込み済みのモデルを `matrixWorld` から切る）と共有している。
- **`addHiddenRings` でも `setRings` を呼ぶ（main だけの落とし穴）。** 呼ばないと、後から来た切り通し・トンネル口が、それ以後に読むタイルに効かない。`tests/buildingFootprintWiring.test.ts` の 1 件目は、この行を消すと落ちる。原点変更の後に古い箱が残ると、新しい座標の頂点がどの箱にも入らずタイルが飛ばされる。2 件目は `hideFootprints` の `setRings` を消すと落ちる（近景と遠景の両方を見る）。[^tests]
- **`addHiddenRings` の読み込み済みのモデルの切り抜き（`collapseInside`）は変えていない。** 新しい輪郭が来た時に 1 回だけ走る処理で、頂点は ECEF の写しではなく位置と `matrixWorld` から取るため。
- **`cutFootprints` の名前は残した。** `frame-attribution.ts` の候補 landmarkCut、`memory-tiles.ts --time-parse`、`perf-road-streaming.mjs` が、この名前で包んだり数えたりする。中身は `footprints.cut(...)` の 1 行。
- **計測の道具（`perf-building-footprints.mjs`）は main の `perf-building-worker.mjs` の作りに合わせて書き直した。** 基準は 10 月の 88e0281c（未マージの #26）ではなく main 4d6aa55e。main の旧 `cutFootprints` は `this.collapseInside` を呼ぶので、仮の `this` にそれを渡す。`QA_URL`・`QA_PORT`、`?traffic=full`、配っている木の印（`servedBuild`）を記録する。10 月の版が保存していた全値のバイナリ（1 回 約 280 MB）はやめて、出力の SHA-256 を残す。輪郭に掛かる近景のメッシュ（大きい順に各地域 8 件）も足した（10 月の 48 メッシュは大半が輪郭から離れていて、走査の道を測れていなかった）。[^component]
- **`scripts/qa/browser.mjs`**: DevTools の接続が切れたら待っている呼び出しを全部 reject し、閉じた接続への `send` はすぐ reject する。`close()` は起動時から見ていた exit を待つ（終わった Chrome には新しい exit が来ず、`close()` が止まってプロファイルが残っていた）。10 月の PR の意図をそのまま、main の形（呼び出しのタイムアウト、reaper）に当て直した。テストは、ソケットを落として終わる偽の Chrome で、待っている呼び出しが 5 s 以内に落ちること・次の呼び出しが落ちること・`close()` が返ってプロファイルが消えることを見る（main の browser.mjs では 20 s で時間切れになる）。[^tests]
- 10 月の PR に含まれていた #26（歩道の高さ補正の分割、CLOSED）の差分と、`knowledge/pavement-height-slice-performance.md` の訂正は持ち込んでいない（main にその文書が無い）。
- `perf-baseline.md`（Phase 0 の基準の写真）は書き換えていない。

# 実建物との一致と部品の CPU（main 4d6aa55e の上で）

条件: M2 Max、ヘッドレス Chrome 158.0.8127.108、1280×800、夜雨・seed 20261006・traffic=full、東京駅と、ワープした吾妻橋。地域ごとに近景の大きい 16・遠景の大きい 8 メッシュ（3・4 回目は輪郭に掛かる近景 8 を足す）を選び、実の輪郭で旧・新を比べ、さらに各メッシュの残っている三角形の 1 つを囲む 4 m の輪郭でも比べる（全メッシュで実際に潰れることを確かめる）。全属性・index・GPU の version・元のメッシュと ECEF の不変・計測中の出力を `Object.is` で比べた。[^component] [^reference]

**4 回とも全値が一致した（440,337,120・440,337,120・478,354,764・478,354,764 値）。** 3・4 回目の 64 メッシュのうち実の輪郭に掛かるのは 18 で、その 18 は実際に三角形が潰れた。ただし道具の `taken` は地域ごとに作り直すため、吾妻橋側の 32 メッシュの多くは東京駅側と同じタイルになる。64 メッシュは重複を含み、別々のメッシュは約 36、輪郭に掛かる 18 は 9 種類を 2 つの原点で測ったもの（原点が違えば Float32 の値も違うので、一致の検証としては有効）。4 回目は最終のソースで走らせた（buildings.ts・buildingFootprints.ts・道具・browser.mjs の SHA-256 が最終版と一致）。

| 4 回ずつの CPU 合計（旧 → 新） | 1 回目（load 21→22） | 2 回目（load 34→24） | 3 回目（load 18→17） | 4 回目（load 20→20） |
| ------------------------------ | -------------------- | -------------------- | -------------------- | -------------------- |
| 東京駅・近景 16                | 358.4 → 92.1 ms      | 377.2 → 80.5 ms      | 365.4 → 72.2 ms      | 414.0 → 81.4 ms      |
| 東京駅・遠景 8                 | 12.4 → 3.1 ms        | 13.0 → 2.6 ms        | 11.7 → 3.0 ms        | 11.8 → 3.0 ms        |
| 吾妻橋・近景 16                | 386.4 → 82.1 ms      | 396.1 → 76.0 ms      | 365.5 → 82.4 ms      | 432.9 → 83.9 ms      |
| 吾妻橋・遠景 8                 | 10.8 → 3.1 ms        | 13.9 → 3.2 ms        | 12.2 → 2.2 ms        | 14.6 → 2.7 ms        |
| 輪郭に掛かる近景 8 × 2 地域    | —                    | —                    | 62.1 → 28.3 ms       | 78.0 → 27.3 ms       |
| 全体                           | 768.0 → 180.4 ms     | 800.2 → 162.3 ms     | 816.9 → 188.1 ms     | 951.3 → 198.3 ms     |
| 1 メッシュの最大               | 8.7 → 17.4 ms        | 8.6 → 3.2 ms         | 17.0 → 3.2 ms        | 12.5 → 4.5 ms        |

- 減ったのは約 77〜80 %（76.5・79.7・77.0・79.2 %）。10 月の PR の約 26 % より大きいのは、旧処理の三角形ごとの費用が輪郭の数（2 → 13）に比例して増えていたためと見る（推定。輪郭の数だけを変えた計測はしていない）。
- 輪郭に掛かるメッシュ（3・4 回目の 18 件）も 64.0 → 29.5・80.2 → 28.2 ms に減った。候補の輪郭が少数に絞られ、三角形ごとの配列も作らないためと見る（推定。メッシュごとの候補の数は記録していない）。
- 残る費用は全頂点の変換（48 メッシュ・3,533,256 頂点で 1 巡 約 40 ms）。
- 1 メッシュの最大の 17.4 ms（1 回目の新）と 17.0 ms（3 回目の旧）は、どちらもその回の 1 件だけで、他の回は新 2〜4.5 ms・旧 8〜12.5 ms。GC か負荷による中断と見るが、確かめていない。

# ゲームの中の前後

前は main 4d6aa55e の作業木（vite 6580）、後はこの枝（vite 6581）で、どちらも A・B・B・A の順に走らせた。各回の負荷（load）は 9〜35 で揺れている。[^tiles] [^gameplay]

**東京駅 far の全タイル（`just measure-tile-memory --time-parse`、昼晴れ・seed 20261115）**:

| 切り抜き 1 回ずつ          | main 1 回目         | 枝 1 回目           | 枝 2 回目           | main 2 回目         |
| -------------------------- | ------------------- | ------------------- | ------------------- | ------------------- |
| load                       | 25.7→22.7           | 20.0→20.3           | 20.3→19.5           | 19.5→18.2           |
| 回数                       | 485                 | 496                 | 485                 | 485                 |
| 中央値 / 9 割 / 最大       | 0.3 / 3.3 / 22.1 ms | 0.1 / 0.6 / 15.5 ms | 0.1 / 0.7 / 11.5 ms | 0.3 / 2.7 / 14.0 ms |
| 合計                       | 628.1 ms            | 147.8 ms            | 189.2 ms            | 511.8 ms            |
| 近景の load-model の合計   | 644.4 ms            | 170.3 ms            | 210.2 ms            | 525.4 ms            |
| GC 後のヒープ / 配列の実体 | 96 / 579 MB         | 98 / 580 MB         | 98 / 580 MB         | 98 / 579 MB         |

- 1 回ずつの最大（枝で 11.5・15.5 ms）は残る。大きい順の 5 件は起動から 5〜10 s（読み込み画面の間の集中）にあり、最初の数回（JIT の前）ではない。部品の計測では輪郭に掛かる最大のメッシュでも 1.6 ms なので、走査そのものではなく GC か中断と見るが、確かめていない。
- メモリは前後で変わらない（作業配列は最大のメッシュの 2 本分だけ）。

**新地域ワープ（`perf-road-streaming.mjs` の coldWarp、吾妻橋へ）の切り抜きの呼び出し**:

| coldWarp                | main 1 回目    | 枝 1 回目     | 枝 2 回目      | main 2 回目    |
| ----------------------- | -------------- | ------------- | -------------- | -------------- |
| load                    | 34.5→23.6      | 22.1→9.8      | 9.0→24.7       | 25.8→27.8      |
| 回数 / 合計             | 150 / 167.1 ms | 150 / 26.0 ms | 134 / 116.3 ms | 150 / 215.9 ms |
| p95 / 最大              | 4.6 / 6.8 ms   | 0.7 / 2.3 ms  | 2.0 / 51.3 ms  | 5.7 / 19.2 ms  |
| 最長フレーム / 50 ms 超 | 616.5 ms / 32  | 516.6 ms / 9  | 733.4 ms / 74  | 833.3 ms / 47  |

- 枝の 2 回目の 51.3 ms は 1 件だけ（残りの 133 件で 65 ms）。負荷が 9 → 25 に上がった回で、原因は確かめていない。
- 通常・道路更新・原点変更・連続ワープは前後とも同じ水準で（通常・道路更新の最長は前後とも 33.4〜66.8 ms、枝の 2 回目だけ道路更新 99.9・原点変更 133.3 ms、main の 2 回目の原点変更 83.4 ms）、負荷の揺れより大きい差は無い。`errors` は 4 回とも 0。
- この包み（`buildingCutFootprints`）は遠景の分が `buildings` の update の中にも入るので、`buildings` に足さない。

**50 ms 超のフレームの中の切り抜き（`just measure-frame-attribution`、候補 landmarkCut。合計 / 1 フレームの最大 / 8 ms 以上だったフレームの数）**:

| 新地域（coldWarp） | main 1 回目    | 枝 1 回目      | 枝 2 回目      | main 2 回目      |
| ------------------ | -------------- | -------------- | -------------- | ---------------- |
| load               | 18.8→31.4      | 35.2→25.5      | 25.5→17.0      | 17.0→25.8        |
| landmarkCut        | 42.5 / 6.3 / 0 | 12.1 / 2.3 / 0 | 14.4 / 4.3 / 0 | 101.3 / 10.8 / 1 |
| 50 ms 超 / 最長    | 30 / 633.3 ms  | 46 / 683.3 ms  | 42 / 716.7 ms  | 54 / 749.9 ms    |

- Phase 0 の main（48dc699）の値は 125 / 12.4 / 2 だった。[^baseline]
- 連続ワープ（latestWarp）では前後とも 0〜1.5 ms。
- **最長フレームは前後とも 600〜750 ms 残る**（影のパスとシェーダーの組み立て、perf-baseline.md の帰属のとおり）。この変更のフレームへの効果は、50 ms 超のフレームの中の切り抜きが減ったことまでで、最長フレームや 50 ms 超の数の改善とは言わない。
- 時計の確かめ（`__qaMarker`）は 8 シーンとも窓の中（27.3〜30.7 ms、外 0）。
- `cutFootprints` は 1 行の包みになったが、枝の 3 つのプロファイルで `cut`（buildingFootprints.ts）が出る標本 36 個はすべて `cutFootprints` の下にあった（包みが落ちて数え漏れることはない）。

# main 665dad58 への載せ直し

計測の後に #19（近景の建物のシェーダーを表示前に準備する）が main に入った（665dad58）。#19 は buildings.ts の `load-model` から影と材質を `prepareTile` へ移したが、`cutFootprints`・`collapseInside`・`hideFootprints`・`addHiddenRings` は変えていない（4d6aa55e と 665dad58 で `cutFootprints` から `setFrame` の前までが同じ内容）。差分は import の行だけ衝突し、両方を残した。665dad58 の上で取り直したのは、全検査（負荷 15〜20 で時間切れになった 10 ファイルは単独で再実行して通過）・ビルド・配線テストの行を消す確かめ・プロファイルの包みの確かめで、上の数値は 4d6aa55e の上のもの。計測の道具の基準（4d6aa55e の旧 `cutFootprints`）はそのままにした。

# 端末のログ

この枝のセッション 8 つ（部品 4・道路の流し込み 2・帰属 2。作業木の .qa/logs）で、`uncaught_error`・`log_schema_invalid`・建物・道路・水の失敗は 0。警告は `guide_board_invalid`（吾妻橋の案内標識 108-A の腕が 6 本を超える。main のセッション b65c2715 にも同じ行がある。main の開発サーバーのログは .qa/logs-main-4d6aa55e に写した）と `amedas_fetch_failed`（外部の取得）だけ。[^component] [^gameplay]

# 確かめていないこと・残ること

- 空いた機械では測っていない（load 9〜35）。部品の計測は同じページの中で旧・新を交互に測るので負荷の影響を受けにくいが、ゲームの中の数値は 2 回ずつで揺れが大きい。
- 1 回ずつの最大（10〜50 ms の単発）の原因。
- 全頂点の変換は残る（1 メッシュ最大 3 ms 前後）。タイルの境界の箱で変換の前に見切る案は、Float32 の丸めの余裕の取り方を決める必要があり、入れていない。
- main からの既存の問題（この変更の前から）: `addHiddenRings` は読み込み済みの近景のモデルだけを切り、準備済みの遠景のタイル（`farScenes`）は切り直さない。
- 部品の計測の 1〜3 回目の後に、道具の整形と集計の関数の位置を直した（輪郭に掛かるメッシュの選びは 3 回目から）。最終のソースでの値は 4 回目。ゲームの中の計測（道路の流し込み・帰属・タイル）は、本番のソース（buildings.ts・buildingFootprints.ts）が最終版と同じ時に取った。
- 再現: `just serve-dev` のあと `QA_URL=<開発サーバー> QA_PORT=<空きポート> just measure-building-footprints`。ゲームの中は `just measure-tile-memory <label> <base> --time-parse`、`QA_URL=<base> QA_CDP_PORT=<ポート> just measure-road-streaming`、`just measure-frame-attribution <label> <base>`。

[^code]: 輪郭の箱の作り置き、絞り込み、作業配列、作り直しの 3 か所。

[^october]: 10 月の PR とそこから変えたところ。

[^reference]: 固定した main の旧処理。

[^tests]: 単体・配線・QA の道具のテストと、行を消すと落ちること。

[^component]: 実メッシュの全値の一致と交互の CPU。

[^tiles]: 東京駅 far の切り抜き 1 回ずつ。

[^gameplay]: 道路の流し込みの 8 場面と、50 ms 超のフレームの帰属。

[^baseline]: Phase 0 の基準。

[^facade]: #16 の作り直しで見えた、残りの切り抜き。
