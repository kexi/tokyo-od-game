---
type: Reference
title: Mac 版の地面の航空写真（規則・取得・合成・チャンクの状態・描画と自動化 API、⑪ 11-A・11-B）
description: Web の src/world/terrain.ts loadImagery（地理院 全国最新写真・PLATEAU オルソ 2023 を z15 チャンクごとに 1 枚の絵にして地形に貼る）の GPU を使わない層を Mac に移した。値は native/GroundRules.cmake でビルド時に TS から読む（terrain.ts に名前を付けて出した IMAGERY_* と device.ts VIEW の maxImageryZoom、トースト）。5×5 の窓とリング別の zoom、シェーダー用の写像（project() は Mercator でないため 2 次式）、CoreGraphics での合成、線形光の mip、Layer の状態機械、Stream::photos（記録に無いタイルは無いだけで load() を落とさない、RAM だけに持つ）。Web と違う所（全滅したチャンクは灰色にせず 60 秒後に取り直す、窓は 5×5 ちょうど）。11-B で地形の上面を Surface の Terrain にし、Uniforms に窓の写像を足し（272 バイト、CullView 304）、25 枠のテクスチャを直接描画と Metal 4 の両方で動的に引いて描く。API の configure ground と state.ground、撮影前に同期で確定する settleGround、--check の向きの検査、check-renderers の模様 3 ケース、record/check-mac-ground。切替・出典（11-C）はまだ。
tags: [terrain, rendering, licensing, logging, testing]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-22T19:17:00Z }
verified:
  - {
      by: "process:out/drive --check（ground_verified、Metal 4 と TOKYO_RENDERER=direct。映り込みの描き直しを外す変異で止まる）",
      at: 2026-12-22T19:09:00Z,
    }
  - {
      by: "process:just check-renderers（模様の ground・ground-swap・ground-cabin を含む 23 ケース、シェーダー検証つきでも一致）",
      at: 2026-12-22T19:10:00Z,
    }
  - {
      by: "process:just record-mac-ground を 3 回（PLATEAU の取得の一時的な失敗が 13 → 6 → 0 枚）、撮影 11 枚を目で見た",
      at: 2026-12-22T19:11:00Z,
    }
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
  - id: draw
    resource: native/src/Drive.metal（Terrain・groundCoord・GROUND_PHOTO）、native/src/Render.cpp（prepareGround・setGround・settleGround）、native/src/GpuDriven.cpp（CityTextures の 25 枠）、native/src/Automation.cpp（configure ground・state.ground・syncGround）、native/src/Main.cpp の verifyGround、native/src/Benchmark.cpp の ground ケース
    title: Mac 版の描画と自動化 API（11-B）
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

# 描画と自動化 API（11-B）

- **Terrain**。地形の上面（`terrain()` の格子と、切り抜きで作り直した三角形）だけを新しい Surface `Terrain` にした。歩道・擁壁の天端・歩道の裏の斜面（`backSlope`）・遠景の地面との段（`farRim`）は `Pavement` のまま。Web で写真が乗るのは地形のメッシュだけなので、それに合わせた。`farRim` は街の地面の外周（中心から約 1.5 km）に立つ縦の段で、地形の上面ではないので外した。頂点の uv・色・テクスチャは舗装と同じにし、シェーダーは冒頭で `Terrain` を `Pavement` と読み替える。そのため写真の無い枠は、舗装のノイズ・1.18 倍・天空遮蔽・車の影・濡れまで含めて今と同じ見た目になる。写真は舗装の処理の後に `mix(albedo, photo.rgb, photo.a)` で重ねる。
- **写像と 25 枠**。Uniforms に `groundU`・`groundV`・`groundMix` の 3 つを足した（224 → 272 バイト、`CullView` は 256 → 304）。以前は「`CullView` を 256 バイト間隔に保つ」ために広げなかった。304 は 16 の倍数で、Apple の GPU は constant の束ねにこれで足りる（Metal 4 は Apple GPU だけで動く）。シェーダー検証つきの `check-renderers` でも違反は出なかった。シェーダーは位置から `ground::locate` と同じ式で窓の座標を求め、窓の外か `groundMix.x` が 0 なら引かない。勾配は破棄の前に窓の座標から取り、`gradient2d` で渡す（チャンクの境目で mip の段が飛ばないように）。`array<texture2d<float>,25>` を、直接描画では `[[texture(5)]]` から 29 まで、Metal 4 では `CityTextures` の末尾に置き、添字で引く。計画では「実機では未確認、だめなら zoom ごとの texture2d_array に替える」としていたが、M2 Max の両方の経路で動き、シェーダー検証も通った。写真の無い枠は 1×1 の透明テクスチャ（Web の WHITE_MAP にあたる）。全パスに常に 25 枠を束ねるので、未束縛にはならない。画素形式は `RGBA8Unorm` にした。`_sRGB` にしないのは、シェーダーが albedo を自前で pow 2.2 するため。
- **寿命**。`Renderer::prepareGround` は levels から Shared の 2D テクスチャを作る（どのスレッドからでも呼べる）。`setGround` は 25 枠を差し替え、Metal 4 では各 slot に作り直しの印を付ける（`retarget`）。ハンドルの表と residency set は、その slot の次のフレームの前に書き直される。差し替えた古いテクスチャは、それを描いたフレームの `Slot::ground` が、そのフレームが終わる（`collect`）まで持つ。`check-renderers` の `ground-swap` は、処理中のフレームが残っている間に中心の枠を差し替えて確かめる。
- **API**。`configure` の `ground`（`none`・`photo`・`plateau`・`pattern`）と `state.ground`（`style`・`chunks`・`tiles`・`missing`）を足した。API セッションの既定は `none`（既存の記録と視点表の撮影を変えないため）。`capture` の直前（窓つきセッションでは描く前）に、撮影の視点の周りで `settleGround` が要求が無くなるまで同期に取る。非同期にしないのは、撮影と `--replay` を取得の早さに依らせないため。60 秒の待ちはゲームの時計で数える。ストリームの無いセッションでは `photo`・`plateau` を要求せず（失敗にもしない）、`pattern` だけが載る。レンダラーを作り直したとき（アンチエイリアスの切替）は、層ごと捨てて取り直す。
- **映り込みの描き直し**。写真を差し替えると、映り込みのキューブを次のフレームで描き直す（`setGround` が `probeHour` を戻す。夜の窓の `probeWindows` と同じ扱い）。止まったまま様式を切り替えたとき、キューブとミラーの地面が古い写真のまま残らないように。`out/drive --check` は、模様を載せた次のフレームの仕事（Metal 4 の実行数・直接描画の描画数）が増えることで確かめる。この描き直しを外す変異では 2 → 2 のままで止まる。
- **描く・数えるの分け方**。シェーダーに写真を描かせる印（`groundMix.x`）は、ハンドルが 1 つでもあれば立てる。古い様式の写真も、新しい様式が来るまで描くため（数で決めると、切り替えのたびに舗装へ戻ってしまう）。
- **数え方の変更（11-A の Layer）**。`Snapshot` の `chunks`・`tiles`・`missing` は、今の様式の写真を持つチャンクだけを数えるようにした。切り替えた後も新しい写真が来るまで古い様式の写真を描き続けるのは Web と同じ。ただ前の数え方だと、新しい様式の取得が全部失敗しても「25 チャンク・0 欠け」と読めてしまった。
- **画質との対応**。Mac にはまだ描画距離の行が無いので、遠景の地面・街並みと同じ 中（`ground::drawnView`）の `maxImageryZoom`（18）を使う。

確かめたこと（11-B）: `out/drive --check` の `ground_verified` は、真上 600 m から撮ったチャンクの東と西の赤が 215 と 144、南と北の緑が 218 と 163（Metal 4）。直接描画では 209 と 144、218 と 160。`check-renderers` は既存の 20 ケースと、模様の 3 ケース（150 m からの俯瞰、描画中の差し替え、運転席でミラーに映る地面）で両経路が一致する。最初に俯瞰を 900 m にしたときは一致しなかった。直接描画のチャンクの間引き（目の地上の位置と向きで判定する）が画面の端の下のチャンクを落とすためで、写真とは関係が無い。そこで高さを地平のケースと同じ 150 m にした。撮影（東京駅の俯瞰を none・photo・plateau・pattern、ボンネット、日比谷公園の俯瞰・ボンネット・夜と雨の運転席）では、次のことを目で見た。模様が地形の上面にだけ乗り、歩道・道路・建物・公園の芝のポリゴンには乗らない。日比谷の写真の堀と道路が 3D の道路と合っている。ミラーの地面が本画面と同じ模様になる。

# Web と違う所・未決（11-B）

- **低い視点のにじみ**。近景の素材混合（groundMaterials）を移していないので、低い視点では写真の車・影・屋根が地面に伸びて見える。日比谷のボンネットの撮影でも、地理院の道路の幅が実際より狭い所で、道の両脇に写真の路面がにじんで出る。Web の [道路以外の地面](ground-materials.md) の「前の形」と同じ見え方で、別の項目で直す。
- **PLATEAU のオルソの一時的な失敗**。`record-mac-ground` の初回で、PLATEAU の 256 枚のうち 13 枚が取れなかった（同じタイルを curl で取り直すと 200 が返った）。2 回目は 6 枚、3 回目は 0 枚。取れなかったタイルは記録されないので、流し直すたびに減る。タイムアウトかエラーかは、タイルごとのログが無いので分からない。地理院の写真では起きなかった。初回の記録が `missing lte 8` で止まったら、記録をもう一度流す。

# まだ無いもの

デスクトップの非同期取得・F2 / 2 の切替・トースト・出典は 11-C。近景の素材混合（[道路以外の地面の素材](ground-materials.md)）と遠景の地面への写真の差し替えは別の項目にした。

[^web]: Web 版の地面の写真

[^code]: Mac 版の実装
