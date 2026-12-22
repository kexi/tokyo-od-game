---
type: Reference
title: Mac 版の地面の航空写真（規則・取得・合成・チャンクの状態、⑪ 11-A）
description: Web の src/world/terrain.ts loadImagery（地理院 全国最新写真・PLATEAU オルソ 2023 を z15 チャンクごとに 1 枚の絵にして地形に貼る）の GPU を使わない層を Mac に移した。値は native/GroundRules.cmake でビルド時に TS から読む（terrain.ts に名前を付けて出した IMAGERY_* と device.ts VIEW の maxImageryZoom、トースト）。5×5 の窓とリング別の zoom、シェーダー用の写像（project() は Mercator でないため 2 次式）、CoreGraphics での合成、線形光の mip、Layer の状態機械、Stream::photos（記録に無いタイルは無いだけで load() を落とさない、RAM だけに持つ）。Web と違う所（全滅したチャンクは灰色にせず 60 秒後に取り直す、窓は 5×5 ちょうど）。描画（11-B）と切替・出典（11-C）はまだ。
tags: [terrain, rendering, licensing, logging, testing]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-22T17:40:00Z }
verified:
  - { by: "process:drive-tests checkGround（native/tests/Ground.cpp）", at: 2026-12-22T17:30:03Z }
  - { by: "process:ctest 全 18 件（just test-mac）と just lint-schema", at: 2026-12-22T17:30:30Z }
  - {
      by: "process:check-mac-route .qa/mac/tiles（写真の入口を足しても記録の再生が落ちない）",
      at: 2026-12-22T17:30:56Z,
    }
  - {
      by: "process:record-mac-route を使い捨てのフォルダーに --live で録った（curl の handle を使い回して 152 件を取得、tile_skipped 0、経路の検査は合格）",
      at: 2026-12-22T16:48:21Z,
    }
  - {
      by: "process:vitest tests/terrainImagery.test.ts・tests/groundSource.test.ts と just check-types（terrain.ts の名前付け）",
      at: 2026-12-22T17:10:00Z,
    }
sources:
  - id: web
    resource: src/world/terrain.ts（imageryZoom・update の needsImagery・loadImagery）、src/config.ts（GSI.photo・PLATEAU_ORTHO・TERRAIN_ZOOM・GroundStyle）、src/device.ts（VIEW の maxImageryZoom）、src/i18n/ja.ts（toast.ground・toast.groundPhoto・toast.groundPlateau）を読んだ（2026-12-23）
    title: Web 版の地面の写真
  - id: code
    resource: native/GroundRules.cmake、native/src/Ground.hpp・Ground.cpp、native/src/Images.cpp の tileMosaic、native/src/Stream.cpp の Stream::photos、native/src/Fetch.cpp の threadHandle
    title: Mac 版の実装
    author: claude-opus-5-5
  - id: tests
    resource: native/tests/Ground.cpp の checkGround
    title: 振る舞いの検査
    author: claude-opus-5-5
---

# 何を移したか（11-A）

Web はチャンク（z15 タイル 1 枚、東京で約 990 m）ごとに、子タイルを灰色 #5d6b6e のキャンバスに並べて 1 枚の写真にし、地形に貼る。[^web] 11-A はそのうち GPU と Game に触れない部分だけを入れた。画面はまだ変わらない。[^code]

- **値は TS から読む**。`native/GroundRules.cmake` が `GroundRules.hpp`（`tokyo::rules::ground`）を作る。式の中にあった 3 / 2 / 1（リング別の zoom）、`zoom + 1`、`#5d6b6e`、8 は、terrain.ts に `IMAGERY_RING_ZOOM`・`IMAGERY_KEEP_SHARPER`・`IMAGERY_BACKING`・`IMAGERY_ANISOTROPY` として名前を付けて出した。値と振る舞いは変えていない。地理院写真の URL と `TERRAIN_ZOOM` は遠景の地面（FarLightRules.cmake）がすでに読んでいるので、そちらを参照する。オルソの URL は config.ts の `PLATEAU_ORTHO`、上限 zoom は device.ts `VIEW` の低・中・高の `maxImageryZoom`（17 / 18 / 18）から読む。トーストは ja.ts の `toast.ground` の `{name}` に 2 つの名前を入れて作る。
- **窓は 5×5**（`ground::span`）。目のいるチャンクを中心に、リング 0 / 1 / 2 で z18 / z17 / z16 にする（上限は描画距離の `maxImageryZoom`）。5 にした理由は次のとおり。Mac の地形は、北西の角が街の中心から 1540 m 以内にある 144 m のセルを描く（`far::NearGround`）。そのため x・z 方向には中心から 1584 m（`ground::groundHalf`）まで届く。中心は車から最大 238 m 離れ、作り直すときは 84 m 先に置かれる（`centreDrift` = 322 m）。合わせて軸方向に 1906 m で、窓が目のチャンクの外へ届く 2 チャンク（23 区の北端で約 1983 m）に収まる。最初の計画は、セルの角ではなく半径 1540 m で 1862 m と見積もっていた。窓は軸に沿った正方形なので、比べるのは軸方向の広がりになる（対角のセルの角は中心から 1734 m あるが、各軸では 1584 m を超えない）。検査では、23 区の四隅と中央で目をチャンクの角に置き、中心を 8 方向にずらしても、地形の正方形の縁がすべて窓に入ることを確かめている。
- **写像**。Mac の世界座標は `project()` の独自の投影で、Mercator ではない。そのためチャンクは世界座標でわずかに台形になり、頂点の UV では貼れない（地形の格子は z15 タイルに揃っていない）。シェーダーが位置から窓の中の座標を求められるよう、`ground::mapping` は次の係数を double で求める。x は経度 1 度あたりの m を z の 1 次式で近似して経度に戻す。y は窓の北端・中央・南端を通る Mercator のタイル行の 2 次式。`ground::locate` はシェーダーと同じ float の式で、5 か所（東京駅、練馬・江戸川・足立・大田の端）の各チャンクの格子点で、z18 の 1/4 画素（約 12 cm）未満に収まる。
- **合成**は `tileMosaic`（Images.cpp、CoreGraphics）。灰色で塗ってから、タイル i + j·n を i 列 j 行（北が上）に source-over で描く。Web の canvas と同じく、空のバイト列と復号できないタイルは灰色のまま残し、missing に数える。
- **mip** は `far::halved`（線形光で 2×2 平均）を 1×1 まで重ねる。Web は sRGB のテクスチャを GPU で mip にし、線形で平均される。それに合わせ、遠景の地面とも揃えた。GPU の generateMipmaps を使わない理由は、直接描画と Metal 4 の両方にエンコーダーが要り、両経路の画素比較（Benchmark.cpp）に差が出るため。
- **Layer**（チャンクの状態）は Web の `imageryZoom` / `imageryStyle` / `imageryLoading` にあたる。要求は近いリングから出す。z18 を持つチャンクはリング 1 でも保ち（1 段細かいまで許す）、リング 2 で z16 を取り直す。新しい写真が届くまで古い写真を出す。スタイルを切り替えた後に届いた旧スタイルの結果は捨て、そのチャンクを新しいスタイルで要求し直す。時刻は呼び手が渡す（60 秒の待ちを検査で再現するため）。
- **取得**は `Stream::photos`。写真専用の `Fetch` と並列 4 本を使い、地形・道路の取得とは別にする。記録（`--tiles`）に無いタイル・404・403・タイムアウト・HTTP エラーは、空として返すだけにする。調査の `missing` には触れないので、写真の無い古い記録も今までどおり読める。404・403 の空は覚えるが、タイムアウトとエラーは覚えない（次の要求で取り直す）。圧縮バイト列は RAM に 1024 件まで持ち、ディスクには置かない（Web は地理院タイルを同梱・再配布しないと書いている、credits.gsi）。cancel の後だけは例外を投げる。
- **ログ**は `imagery_loaded`（style・zoom・x・y・tiles・missing・bytes・durationUs）と `imagery_failed`（reason・style・zoom・x・y・durationUs）。

あわせて、`Fetch::get` の curl の handle をスレッドごとに 1 つにし、`curl_easy_reset` で使い回すようにした。前は要求ごとに作っていた。z18 のチャンク 1 つは 64 枚あり、1 枚ごとに TLS を張り直さないため。この変更はすべての取得に効く。そこで `--live` の記録を 1 回取って、失敗が無いことを確かめた。

# Web と違う所

- **全滅したチャンク**。Web はタイルが 1 枚も取れなくても灰色の写真を貼り、取り直さない。Mac は写真を載せず、今の見た目（それまでの写真、無ければ舗装）を残して、60 秒後（`Layer::retryAfter`）に取り直す（移植の決定、2026-12-19）。一時的に取れなかっただけのチャンクが、灰色のまま残らないようにするため。1 枚でも取れたチャンクは Web と同じく灰色の穴あきで載せる。
- **窓の外は捨てる**。Web は描画半径の 1 つ外のリングまでチャンクを残す。Mac のシェーダーは 25 枠しか引かないので、5×5 の外に出たチャンクの写真はすぐ捨てる。
- **None と Pattern**。Web のスタイルは photo / plateau だけ。Mac には自動化 API 用に none（写真なし。API セッションの既定にする予定、11-B）と pattern（通信なしの検査用の模様）を足した。

# まだ無いもの

描画（Surface の Terrain、Uniforms、25 枠の束ね、`configure ground` と `state.ground`）は 11-B、デスクトップの非同期取得・F2 / 2 の切替・トースト・出典は 11-C。近景の素材混合（[道路以外の地面の素材](ground-materials.md)）と遠景の地面への写真の差し替えは別の項目にした。

[^web]: Web 版の地面の写真

[^code]: Mac 版の実装
