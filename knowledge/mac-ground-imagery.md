---
type: Reference
title: Mac 版の地面の航空写真（規則・取得・合成・チャンクの状態・描画と自動化 API・デスクトップの切替と出典、⑪ 11-A〜11-C）
description: Web の src/world/terrain.ts loadImagery（地理院 全国最新写真・PLATEAU オルソ 2023 を z15 チャンクごとに 1 枚の絵にして地形に貼る）の GPU を使わない層を Mac に移した。値は native/GroundRules.cmake でビルド時に TS から読む（terrain.ts に名前を付けて出した IMAGERY_* と device.ts VIEW の maxImageryZoom、トースト）。5×5 の窓とリング別の zoom、シェーダー用の写像（project() は Mercator でないため 2 次式）、CoreGraphics での合成、線形光の mip、Layer の状態機械、Stream::photos（記録に無いタイルは無いだけで load() を落とさない、RAM だけに持つ）。Web と違う所（全滅したチャンクは灰色にせず 60 秒後に取り直す、窓は 5×5 ちょうど）。11-B で地形の上面を Surface の Terrain にし、Uniforms に窓の写像を足し（272 バイト、CullView 304）、25 枠のテクスチャを直接描画と Metal 4 の両方で動的に引いて描く。API の configure ground と state.ground、撮影前に同期で確定する settleGround、--check の向きの検査、check-renderers の模様 3 ケース、record/check-mac-ground。11-C でデスクトップの裏の取得（Loader、作業スレッド 1 本、目のチャンクに近い順）、2 / F2 の写真の切替とトースト（標高表示は 6 / F6・API の elevation へ移した）、ツールバーの「地面」、操作一覧・出典画面・走行 HUD の出典（index.html #attribution を cmake で読む）。
tags: [terrain, rendering, licensing, logging, testing, input]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-22T19:17:00Z }
verified:
  - {
      by: "process:デスクトップ版を HOME を差し替えて 70 秒起動し、ground_streamed（chunks 25・tiles 256・missing 0）が出ること、--offline の 25 秒では imagery_* も ground_streamed も出ないことを確かめた",
      at: 2026-12-22T21:57:00Z,
    }
  - {
      by: "process:just test-mac（drive-tests checkGround の checkFeed・checkCredits を足した後。Feed・Loader・Overlay の 8 か所を 1 つずつ消す変異でどれも落ちることも確かめた）",
      at: 2026-12-22T21:45:00Z,
    }
  - {
      by: "process:just test-mac（drive-tests checkGround の checkLoader・checkGroundSwitch、checkToolbar、ctest ground-api の action ground / elevation）",
      at: 2026-12-22T20:20:00Z,
    }
  - {
      by: "process:API の撮影（.qa/mac/tiles の東京駅前、1920 × 1080 と 1100 × 860 の走行 HUD、ツールバー OFF の下部ボタン、操作一覧、出典）を目で見た",
      at: 2026-12-22T20:28:00Z,
    }
  - {
      by: "process:デスクトップ版を HOME を差し替えて 75 秒起動し、imagery_loaded が z18 × 1・z17 × 8・z16 × 16 で欠け 0 と確かめた（キーの 2 は送れなかった）",
      at: 2026-12-22T20:33:00Z,
    }
  - {
      by: "process:デスクトップ版を --offline で 25 秒起動し、imagery_* が出ないことを確かめた",
      at: 2026-12-22T21:05:00Z,
    }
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
  - id: desktop
    resource: native/src/Ground.cpp の Loader・Feed、native/src/Platform.cpp の Journey::updateGround、native/src/Game.cpp の Action::Ground・Elevation、native/src/Keys.hpp、native/src/Toolbar.cpp、native/src/Overlay.cpp の help・sources、native/GroundRules.cmake の orthoName・service・hudCredit、src/main.ts の input.on("ground")、index.html の #attribution
    title: デスクトップの切替と出典（11-C）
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
- **ログ**は `imagery_loaded`（style・zoom・x・y・tiles・missing・bytes・durationUs）と `imagery_failed`（reason・style・zoom・x・y・durationUs）。Loader の `imagery_failed`（例外）の durationUs は、列から取り出してからの時間（以前は 0 の固定）。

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

# デスクトップの切替と出典（11-C）

- **裏の取得（`ground::Loader`）**。要求の列と作業スレッド 1 本。作業スレッドは `ground::load`（中で 4 並列）からテクスチャ（`Renderer::prepareGround`）までを行い、結果を mutex つきの受け取り列に積む。Layer に触れるのは主スレッドだけ。取得とアップロードは `std::function` で渡すので、検査では偽物に差し替える。作業スレッドを 1 本にしたのは、z18 のチャンク 1 つがすでに 64 枚を 4 並列で取るから（地形・道路の 5 並列に上乗せする分を増やさない）。API の `settleGround` を使わないのは、フレームがチャンクの取得を数秒待つため。[^desktop]
- **順番**。列から取るのは、窓の中心のチャンクに最も近い（Chebyshev）要求。Layer は 1 回の要求を近い順に返すが、車が進んで中心が変わると、前に積んだ外側の要求より新しい中心の要求を先にしたいので、取り出すときに並べる。
- **手放す要求**。Layer が返した要求は loading になり、`accept` か `release` で戻らないと二度と要求されない。そこで、通信 OFF の間は `Layer::update` に `ask = false` を渡して何も要求させず（窓は動かし、様式は受け取る。以前は毎フレーム 25 件を作ってすぐ `release` していた）、列に残った要求のうち様式が変わったもの・窓を出たもの・通信 OFF になったものは `Loader::drop` で取り出して `release`、取得かテクスチャ作りが例外を投げたら失敗（タイル 0）として返し、60 秒待ちにする。テクスチャを作ったら levels は捨てる（z18 で約 22 MB を二重に持たない）。そのため `Result::failed()` を「ハンドルも levels も無い」で判定するように変えた。
- **ground::Feed と Journey::updateGround**。毎フレーム（`loads` のフレーム）カメラの目で、受け取り列を Layer に渡し、窓を動かし、要らなくなった要求を手放し、要求を積み、スナップショットの `revision` が変わったときだけ `setGround` を呼ぶ。この並びは `ground::Feed::advance`（Ground.cpp）にあり、`Journey::updateGround` は時計と `game.streaming()` を渡して呼び、`groundPhoto` を立てるだけにした。Journey に書かないのは、並びを 1 つ消しても（submit、drop の後の release、通信 OFF の扱い、setGround）どの検査も落ちなかったから。Feed なら偽の取得で 1 フレームずつ回して確かめられる。読み込みのひと続き（Loader が空から要求を積んでから再び空になるまで）が終わると `ground_streamed`（style・chunks・tiles・missing・asked・uploadUs・durationUs）を 1 行出すので、デスクトップのログでも写真を描いたことが分かる。`Journey::update` に入れないのは、街の読み込み中（約 238 m ごと）に早く return するから。Region と `game.refresh` からは独立させた。写真は Region より長生きで、様式の切替で交通まで作り直さないため。メンバーは stream の後に置く。~Journey はまず `Loader::stop` で列を捨て、次に stream を cancel するので、取得中の要求はすぐ終わり、join は短い。stop を先にするのは、cancel で投げた例外を失敗と読んで、終了のたびに積んであったチャンクの数だけ `imagery_failed` を出さないため。取得中と、届いて主スレッドがまだ受け取っていない結果は `busy()` に数える（窓が後ろにあっても最後のチャンクまで描く）。60 秒の待ちは数えない。
- **切替**。`Action::Ground` は Web の `input.on("ground")` と同じく、photo なら plateau、それ以外なら photo にして、`rules::ground` のトーストを出す。通信 OFF でも切り替わり、トーストも出る（読み込み済みの写真は残る）。保存しない（terrain.ts も保存しない）ので、デスクトップは起動のたびに photo から始まる。API の `state.ground` の数は、直前の撮影の様式が今の様式と同じときだけ出す（`action ground` やツールバーの「地面」で切り替えた直後は 0）。
- **標高表示を 6 / F6 へ**。Mac 独自の標高表示（住所の下の「標高 N m」）は 2 / F2 にあった。Web の 2 / F2 は地面の写真なので（オーナー決定）、`Action::Elevation`（キー 6・F6、API の `elevation`）へ移した。6 と F6 は Mac のキー表で空いていた。ツールバーの ground は Web と同じ「地面」になり、点灯は無くなった（[Mac 版の描画](metal-desktop.md)）。
- **出典**。出典画面の地理院の行は、遠景の地面のときから「全国最新写真（シームレス）」を含んでいる。PLATEAU の行に「PLATEAU オルソ画像 2023（PLATEAU 配信サービス（試験運用）から取得）」を足した。名前は ja.ts の `toast.groundPlateau` と `credits.link.plateauService` を GroundRules.cmake で読む。行は長くなり、地理院の行と同じく横に縮めて 1 行に収まる。走行 HUD の下端中央には「地理院タイル ｜© OpenStreetMap contributors」を出す。文言は index.html の `#attribution` から「出典・ライセンス」のボタンの前までを cmake で読み、タグとコメントを取り除いたもの。出すのは街のデータ（地理院のベクトルタイル）か写真を描いている間で、幅はミニマップと速度計の間に収める。HUD を隠すキー（`）は Mac 独自の撮影用のキーなので、隠した絵には出典を出さない（視点表の HUD なしの撮影を変えないため。Web には HUD を隠すキーが無い）。HUD つきの API の撮影は、`--tiles` で街を読むとすべてこの 1 行が増える。

確かめたこと（11-C）: drive-tests の `checkLoader` で次を確かめた。中心に近い要求が先に取られること。新しい様式が届くまで古い写真を描くこと。切り替えた後に届いた旧様式の結果は描かず、列の旧様式は手放すこと。例外は失敗として返ること。25 件を積んで破棄しても積んだ分を取り切らずに止まること（他のビルドと並ぶので上限は緩くした。手元では 1〜2 件、500 ms 未満）。`checkGroundSwitch` で次を確かめた。photo → plateau → photo とトーストが ja.ts どおりになること。通信 OFF でも切り替わること。保存と読み込みの後は photo に戻ること。Elevation と Ground が互いに触れないこと。キー 2・F2・6・F6 の割り当て。ctest の `ground-api` では `action ground` を 2 回と `elevation` の通知を見た。API の撮影では、HUD の出典がミニマップ・速度計・下部のボタン（ツールバー OFF）に重ならないこと（1920 × 1080 と 1100 × 860）、操作一覧の「8 2 6」の行と出典画面の PLATEAU の行が枠に収まることを目で見た。デスクトップ版は HOME を差し替えて起動し、起動直後のタイトル画面の目の周りで `imagery_loaded` が z18 の中心 1 枚から z17 の 8 枚、z16 の 16 枚の順に出て、欠けが 0 であることを見た（1 枚 37〜358 ms）。`--offline`（通信 OFF と同じく `game.streaming()` が false）で 25 秒起動すると、`imagery_*` は 1 行も出なかった。キーの 2 を送る手段（アクセシビリティの許可）が無かったので、デスクトップで切り替えて古い写真から置き換わる様子と、走行中に設定で通信を OFF にした後の様子は見ていない。そのログは SIGTERM で止めたので `session_end` が無く、`--check-schema log` はそれ以外の 100 行を通した。

確かめたこと（11-C のレビュー後）: drive-tests の `checkFeed` で `ground::Feed` を偽の取得（Gate）で 1 フレームずつ回し、次を確かめた。通信 ON で 25 チャンクが 1 回ずつ取られてレンダラに渡り、変化が無ければ渡し直さず、`ground_streamed` が 1 行（asked 25、uploadUs はアップロード 1 ms × 25 以上）出ること。通信 OFF の間は取得が 1 回も呼ばれず（様式を替えても）、ON に戻すと 25 件が要求されること。列に積んだまま通信 OFF にすると取得中の 1 件しか取られず、ON に戻すと残りが要求し直されること。列に積んだまま様式を替えると旧様式は取得中の 1 件だけで、新様式が 25 件取られ、さらに替えると届くまで全チャンクが古い写真のまま（数えない）で、届いたら全部差し替わること。窓が 7 km 動くと、出たチャンクは取得中の 1 件しか取られないこと。`checkLoader` 側では、受け取り待ちの結果だけでも `busy()` が true のこと、`stop()` の後に投げた例外は `imagery_failed` にならず、そうでない例外は所要時間つきで出ること。`checkCredits` で、出典画面の行がオルソ画像と配信サービスの名前を含むこと、走行 HUD を画素で比べ、写真があるときだけ下端中央（ミニマップと速度計の間）に出典が載り、他の画素は変わらないことを確かめた。消すと落ちるかも確かめた（変異）: Feed の submit・drop の後の release・通信 OFF の扱い・setGround の呼び出し、Loader の `busy()` の受け取り待ち・stop 後の記録の抑止、Overlay の `sources()` の呼び出しと写真の条件を 1 つずつ消すと、どれも drive-tests が落ちた。デスクトップ版を HOME を差し替えて 70 秒起動すると、`imagery_loaded` が z18 × 1・z17 × 8・z16 × 16 の後に `ground_streamed`（asked 25・chunks 25・tiles 256・missing 0、約 1.63 s、uploadUs 10612）が 1 行出た。`--offline` で 25 秒起動すると `imagery_*` も `ground_streamed` も出なかった。どちらも SIGTERM で止めたので `session_end` が無く、`--check-schema log` はその 1 件だけで落ちた（キーの 2 を送れないので、切替と正常終了はまだ目で見ていない）。

# Web と違う所・未決（11-C）

- **60 秒の取り直しの時計**。API は 60 秒の待ちをゲームの時計で数える（撮影と `--replay` を取得の早さに依らせないため）が、デスクトップの `Journey::updateGround` は起動時の `groundEpoch` からの実時間（壁時計）を Layer に渡す。他の取得（街のタイルなど）の取り直しが実時間で数えるのと揃えるためで、一時停止中やタイトル画面でも 60 秒経てば取り直す。ゲームの時計にしないのは、一時停止中はゲームの時計が進まず、その間に通信が戻っても取り直さないから（コードの Why は Platform.cpp の `groundEpoch` のコメント）。
- **走行以外の画面の出典**。Mac の出典の行（地理院タイル ｜© OpenStreetMap contributors）は走行 HUD（`Screen::Road` で HUD が ON）の一部として描くので、一時停止・操作方法・設定・出典・スマホなどの画面では、後ろに写真つきの街が見えていても出ない。Web は `#attribution` が `#hud` の子で、`#hud` はリプレイ中（`.replaying`）しか隠れないので、それらの画面の下でも残る（リプレイで出ないのは同じ）。計画の範囲（走行 HUD）どおりにここで止めた（出典の画面には同じ出典が全文で並ぶ）。11-C のレビューで見つかった差で、まだ直していない。合わせるなら Overlay の `page()` で、街が後ろに見える画面でも `sources()` を呼ぶ。
- **PLATEAU の配信範囲の外**。オルソの配信範囲の外（例: 千葉駅）で plateau にすると、1 枚も取れない 25 チャンクが 60 秒ごとに取り直され、`imagery_failed`（warn、reason no_tiles）が毎分 25 行出る。404 は Stream::photos に空のまま残るので通信は増えない。60 秒の取り直しはオーナー決定どおりで、2 回目以降を info に下げるにはログの形（`imagery_failed` は warn 固定）を変える必要があるので、ここでは直していない。

# まだ無いもの

近景の素材混合（[道路以外の地面の素材](ground-materials.md)）と遠景の地面への写真の差し替えは別の項目にした。

[^web]: Web 版の地面の写真

[^code]: Mac 版の実装

[^desktop]: デスクトップの切替と出典（11-C）
