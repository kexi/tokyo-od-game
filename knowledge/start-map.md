---
type: Reference
title: スタート地点を地図で選ぶ
description: タイトル画面の「🗺 地図で選ぶ」で開く dialog#start-map（src/game/startMap.ts）。地理院タイルの標準地図の上に遊べる範囲（東京 23 区と千葉市中央区、areas.json の町丁の外周）を明るく残して外を暗くし、橙の線で囲む。スタート地点の候補（既定・タワー・都市高速の入口・駅）を点で描き、タップ・クリックで場所を選ぶ。駅・町丁・スポットの検索はゲームのデータの中だけで行う。選んだ場所は ?start= で読み込み直し、名前は区と町丁（「港区芝公園四丁目 付近」）。
tags: [opendata, licensing, mobile, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T14:10:00+09:00 }
verified:
  - { by: process:vitest, at: 2026-12-13T14:00:00+09:00 }
  - { by: process:tsc, at: 2026-12-13T14:00:00+09:00 }
  - { by: process:headless-chrome, at: 2026-12-13T14:00:00+09:00 }
  - { by: process:drive-tests, at: 2026-12-19T12:36:00+09:00 }
  - { by: process:tsx-web-compare, at: 2026-12-19T12:36:00+09:00 }
  - { by: process:drive-tests, at: 2026-12-19T13:20:00+09:00 }
  - { by: process:tsx-web-compare, at: 2026-12-19T13:15:00+09:00 }
sources:
  - id: tests
    resource: tests/startMap.test.ts（Web メルカトル・タイルの範囲・ズームの中心・点への吸着・遊べる範囲の外周・検索・readStart の名前）
    title: 純粋なロジックのテスト
    author: claude-opus-5-5
  - id: qa
    resource: scripts/qa/start-map.mjs（パソコン 1280×800 と横向きのスマホ 915×412 のタッチ、16 項目）
    title: ヘッドレス Chrome での操作の確認
    author: claude-opus-5-5
  - id: mac-tests
    resource: native/tests/Atlas.cpp（Mac 版の地図の計算・遊べる範囲の外周・町丁の代表点・遊べる範囲の箱・検索・距離の書式・生成した規則の関係）
    title: Mac 版の地図の土台のテスト
    author: claude-opus-5-5
  - id: gsi-qa
    resource: https://www.gsi.go.jp/LAW/2930-qa.html
    title: 測量成果の承認申請 Q&A（Q1-12・Q1-15）
---

# 何をするか

利用者の依頼（2026-12-13）: 「スタート画面のスタート地点を検索できるようにして」「地図から選べるのがいいな」「サポートしている地図の範囲も見えるといいな」。

- タイトル画面のスタート地点の選択の横に「🗺 地図で選ぶ」。データ（pois.json・areas.json）が入ると押せる（main.ts）。
- 地図は地理院タイルの標準地図（`GSI.std`、z10〜18、手作りの Web メルカトル）。ドラッグ・ピンチ・ホイール・＋－・矢印キーで動かす。
- 遊べる範囲: areas.json の町丁（e-Stat）の輪を全部集め、2 つの町が共有する辺を落として外周だけにする（`areaOutline`、約 20 万点 → 約 1 万点）。外を暗くし（偶奇規則）、外周を橙の線で描く。島（埋立地）もそのまま入る。
- 遊べる範囲は 2026-12-19 から東京 23 区と千葉市中央区（[遊べる範囲](play-area.md)）。外周は町丁から作るので、千葉市中央区の外周も同じ処理で出る。パンの範囲は playArea.ts の `boxAround(0.03, 0.05)`（両地域の箱を囲む箱と余白）。
- 点: 既定の東京駅 丸の内・東京タワー・スカイツリー（橙）、都市高速の入口（緑、都市高速を描くときだけ）、駅（青。pois.json の都営交通の駅と、startPoint.ts の `START_STATIONS` の千葉駅）。値はスタート地点の選択の値と同じなので、点から始めると駅の名前になる。
- タップ・クリック: 18 px 以内に点があればその点、なければその場所（小数 5 桁）。町丁の内でなければ「ここからは始められません」（川・海・遊べる範囲の外）。8 px 以上動いたらドラッグ、2 本指はピンチでタップにしない。
- 検索: 候補の点・pois.json の駅以外のスポット（避難所なども）・町丁（区名と組み合わせて「港区 芝公園」）を warp.ts の searchPlaces で探す。選ぶと地図がそこへ動き（z15 以上）、ピンが立つ。外部のジオコーダは使わない（送るのは地理院へのタイルの要求だけ）。
- 「ここからスタート」で startPoint.ts の startAt（選択と同じ ?start= の読み込み直し）。駅でも点でもない場所は readStart が areas.json で区と町丁を引き、「港区芝公園四丁目 付近」と名乗る。選択の欄も「指定地点（港区芝公園四丁目）」（町丁が分からなければ従来どおり緯度経度）。

地図の部分（タイル・範囲・操作）は 2026-12-14 に tileMap.ts の `TileMapView` へ出し、[広域地図](wide-map.md) と共有している。

# Mac 版の土台（native/src/Atlas）

Mac 版にこの地図と[広域地図](wide-map.md)を移す最初の段（画面はまだ無い）。名前が Map・MiniMap・AreaMap（駅前案内図）と重ならないよう Atlas と呼ぶ。

- 値と文言は Web の TS から読む（native/AtlasRules.cmake → AtlasRules.hpp）。C++ に数値・色・文を書かない。そのために TS 側の直書きを名前つき定数にした（値は同じ）: tileMap.ts の `TAP_MAX_MS`・ホイールの 3 つ・`KEY_PAN_PX`・`BACKGROUND`・`PARENT_LEVELS`・`OUTSIDE_SHADE`・`OUTLINE_WIDTH`・`OUTLINE_COLOR`・`PIN_COLOR`・`SEARCH_LIMIT`・`FOUND_ZOOM`、startMap.ts の `START_ZOOM`、wideMap.ts の `WIDE_SPOT_STYLE`（main.ts の点の表をここへ移した）・`ROUTE_CASING`・`ROUTE_LINE`・`TARGET_BADGE`、warp.ts の `NOT_PREFIX`。検索件数と検索後のズームは 2 つの地図が共有するので tileMap.ts に置いた。
- 文言は ja.ts の `startMap.*`・`wideMap.*`・`warp.kind.*`・`start.default` / `start.picked` / `start.pickedNear`・`toolbar.wideMap`・`help.wideMap` と、main.ts の `DEST_KIND_KEY` が指す `destKind.*`。`{operator}` は `guide.operator`（都市高速）に、タワーの名前は `start.tower*` に、cmake の時点で置き換える。
- **Web と違う点**: 「🗺 地図で選ぶ」「🏁 ここを目的地にする」の先頭の絵文字は落とす（4 バイトの文字で始まり空白が続くときだけ。「東京駅 丸の内」は残る）。Mac の HUD は絵文字を使わず、家形・旗形は図形で描く方針（native/src に絵文字は無い）。それ以外の形で絵文字が残ったら（空白なし・文中・文末、絵文字の異体字セレクタ U+FE0F）、AtlasRules.cmake がビルドを止める。判定は「4 バイトの文字か U+FE0F があるか」なので、➡ のような BMP の記号は止めない（ヒラギノが持つ記号も多いため）。HUD で実際に描けるかは 06-2 で画面を見て確かめる。
- **表の読み取りは黙って行を落とさない**: AtlasRules.cmake は表（`START_LANDMARKS`・`START_ENTRANCES`・`START_STATIONS`・`PLAY_REGIONS`・`DEST_KIND_KEY`・`MARKER_STYLE`・`WIDE_SPOT_STYLE`）の行を 1 行の決まった形で読み、読んだ行を取り除いた残りが「カンマと空白」だけでなければビルドを止める。行の折り返し・負の数・数字や大文字を含むキー・一部だけの一致（`ferryTerminal` を `erminal` と読む）・コメントを、どれも止まる側に倒すため。`MARKER_STYLE` と `WIDE_SPOT_STYLE` は種類の数が Mac の描く数と違っても止める。ja.ts の文は閉じ引用符の直後にカンマを要求する（`"a" + "b"` を `a` と読まない）。キーはグループの全キーを拾い、C++ の名前にできないキーで止める。
- **遊べる範囲の箱は playArea.ts から読む**（2026-12-19、main の千葉市中央区を取り込んだとき）: 前は tileMap.ts の `PAN_BOX` と startPoint.ts の `BOUNDS` を数の直書きとして読んでいたが、main で `PAN_BOX = boxAround(0.03, 0.05)` になり `BOUNDS` が消えたので、取り込むと cmake が止まった（設計どおりの停止）。今は次のように読む。
  - `PLAY_REGIONS` の各行を読み、行の `box: 名前` から `export const 名前: Box = {…};` を引く。地域の名前を cmake に書かないので、3 つ目の地域が増えても読めるか止まるかのどちらかになる。
  - `PAN_BOX` は `boxAround(緯度の余白, 経度の余白)` の 2 つの数だけを読む。引数が式や名前なら止まる。
  - 箱そのものは Atlas.hpp の constexpr `boxAround` が作る。cmake の math には小数が無いため。Web と同じ順（各辺の最小・最大を取ってから余白を足す）にした。C++ の `PAN_BOX` の 4 値と、Web の `panBy({zoom: 10}, ±1e6, ∓1e6)` が留まる緯度経度をビットで比べ、一致を確かめた（35.449999999999996・35.870000000000005・139.5・140.24000000000001）。140.19 + 0.05 は 140.24 ちょうどにならないので、テストは値を書かず `PAN_BOX.maxLon` と比べる。
  - `BOUNDS`（`inBounds`）は `inPlayRegions`（playArea.ts の `inBox` と同じく端を含む）に置き換えた。県や区の一覧（`prefecture`・`wards`）はこの段では読まない。
  - `START_STATIONS`（千葉駅）もこの段で読む。区は playArea.ts の定数 `CHIBA_CHUO_WARD` で書かれているので、cmake がその定数の文字列を引く（引けなければ止まる）。**06-2・06-3 の計画は「駅 = pois.json の station」のままなので、出発地の地図・広域地図の駅の点、検索、readStart の駅名には `START_STATIONS` を足すこと**（main.ts と同じ）。
- 外周（`atlas::Outline`）は角を 32 bit の番号にし、辺は 2 つの番号を 64 bit に詰めて数える（生の角 2 つは 64 bit に入らない）。輪のつなぎ方は Web の Map の順（辺の初出順、"x,y" の文字列で小さい角が先）をそのまま再現し、Catalog::wardOutline() が初回だけ計算する。
- 検索（`atlas::Finder`）は名前を一度だけ畳む（CFStringNormalize の NFKC → もう一度 NFC → CFStringLowercase → JS の \s を除く）。全角空白でも語を分け、点数は「前方一致でなければ +NOT_PREFIX」+ 畳んだ名前の UTF-16 の長さ、std::stable_sort で同点は元の順。
- **CFStringNormalize の NFKC だけでは JS の `normalize("NFKC")` と一致しない**: 半角の濁点・半濁点（U+FF9E / U+FF9F）を結合文字（U+3099 / U+309A）に直したあと、前の仮名と合成しない（`ｶﾞ` → カ + U+3099。JS は `ガ`）。そのため半角カタカナに濁点の付いた語（`ｶﾞｰﾃﾞﾝ`・`ﾋﾞﾙ` など）で、Web で見つかる場所が Mac では 0 件だった（2026-12-19 のレビューで発見。濁音・半濁音のカタカナを含む名前は実データに 332 件）。NFKC の後に NFC を掛けて合成する（NFKC は「互換分解 → 正準合成」なので、分解したものを合成し直せば同じになる）。native/tests/Atlas.cpp に半角濁点の例を置いた。
- 町丁の代表点は areas.json の `b`（bbox）の中心を Math.round で丸め、町丁の外なら外輪の頂点の平均（areas.ts townPoints と同じ）。テストは 2 段で置く。
  - 合成の町丁: 長方形（中心そのもの、.5 の切り上げ）、L 字（中心が切り欠きの中 → 外輪の平均）、穴あき（中心が穴の中 → 外輪だけの平均。外輪に辺の途中の頂点を足し、全輪の平均と別の値にした）、`insideRings` の内・外・穴の中。
  - 実データ: どの代表点も自分の bbox の中、「代表点が bbox の中心」と「中心が自分の町丁の中」が全町丁で一致すること、中心から外れる町丁が 0 件より多く 1 割未満。町丁の中かどうかは `Catalog::town`（投影した float の輪で判定する別の実装）で見る。`insideRings` で見ると、壊れた `insideRings` 自身が判定に使われて見逃すため。合成の例を抜いて実データ側だけにしても、下の差し替えの 3 つは落ちる。
- **式ごとの移植で値が C++ にある箇所**（名前つき定数にして cmake で読む対象にしていない）: `distanceText` の 10 m 刻み・1000 m で km に切り替え・100 m 刻み（km の小数 1 桁）と単位の「 m」「 km」（placePicker.ts の式）、`pointValue` の小数 5 桁（startMap.ts の `toFixed(5)`）、areas.json の整数の単位 `Q = 1e5`（areas.ts の `Q`。City.cpp の 1e-5 と同じ）。調整する規則ではなく式とデータの書式そのもので、TS で定数に分けると式が読みにくくなるだけなので、式ごと移した。Web の式を変えたら Atlas.cpp も直す。

## 確かめたこと（2026-12-19）

この節の最初の 3 項目は、千葉市中央区を取り込む前のデータ（23 区の 3,149 町丁）での結果。取り込んだ後の結果は最後の項目。

- Web の関数を実データ（areas.json・pois.json・destinations.json）で走らせた結果と、Mac 版の結果を一度だけ書き出して突き合わせた: 23 区の外周 40 輪は輪の順・始点・角の並びまで一致、町丁 3,149 の代表点はビット単位で一致。比べた書き出しはコミットしていない（native/tests/Atlas.cpp には関係と小さな例だけを置く）。
- **訂正**: 最初の突き合わせでは「検索 12 語（「駅」「港区 公園」「ｔｏｋｙｏ」「新宿　駅」「ｽｶｲ」など）の並びも一致」として検索は Web と一致と書いたが、12 語に半角の濁点を含む語が無く、上の NFKC の違いを見逃していた。レビューが同じ形の比較（pois・destinations・町丁・landmarks の 9,585 件、74 語）で `ｹﾞｰﾄﾌﾞﾘｯｼﾞ`・`ｶﾞｰﾃﾞﾝ`・`ﾋﾞﾙ` などが Mac で 0 件になることを見つけた。
- NFC を足した後に、tsx で Web の関数を走らせて書き出し直し、Mac の Atlas.cpp と比べた（2026-12-19）: 畳んだ名前 9,585 件（区・種類・別名・UTF-16 の長さも）がすべて一致、検索 74 語（`ガ`・`ｶﾞ`・`が`・`゛`・全角英字・合字・トルコ語の İ・サロゲートペアなどを含む）と半角濁点の 7 語（`ｹﾞｰﾄﾌﾞﾘｯｼﾞ`・`ｼﾝﾎﾞﾙﾌﾟﾛﾑﾅｰﾄﾞ`・`ｶﾞｰﾃﾞﾝ` など）の上位の並びがすべて一致。外周 40 輪・町丁の代表点 3,149・`distanceText` 81,094 個も一致、地図の 3,004 視点のタイル一覧も一致（座標の差は 2e-13 度以下）。
- M2 Max での所要時間（3 回）: Catalog の構築 44〜60 ms（全部込み）、外周の初回計算 24〜38 ms、検索の準備 9,528 件で 14〜22 ms、1 回の検索 0.2 ms。
- **main の千葉市中央区を取り込んだ後（areas.json は 24 区・3,287 町丁）**: tsx で Web の関数を走らせて書き出し直し、Mac の Atlas.cpp と比べた。
  - ビット単位で一致: 外周 41 輪・9,289 角（輪の順・始点・角の並びまで）、町丁の代表点 3,287。
  - 文字列が一致: 畳んだ名前 9,794 件、検索 74 語の上位の並び、`distanceText` 81,094 個。
  - 視点: 3,007 視点（経度の範囲を千葉市中央区の東の 140.24° まで広げ、パンの箱の角も足した）のタイル一覧は一致。ズーム・パンの後の座標の差は 2e-13 度以下。
  - 中心が自分の町丁の外で、外輪の平均に切り替わる町丁は 84 件（2.6 %）。切り替わった点が自分の町丁の中にあるのはそのうち 54 件で、残りは町丁の外に出る（Web も同じ）。
- テストが壊れた実装を捕まえるかを、差し替えで確かめた。native/src/Atlas.cpp のスクラッチの写しを 1 か所ずつ変え、ビルド済みのテストと libdrive.a にリンクして `checkAtlas` を走らせた。次の 17 個がどれも落ちる。
  - 代表点: 平均の分岐が {0, 0} を返す、`insideRings` が常に true、常に false、緯度と経度の入れ替え。
  - パン・ズーム: 下限側の留めを外す（緯度・経度それぞれ）、`zoomAround` の後の `clampView` を外す。
  - タイル: 段の選び方を floor にする、`parentPart` を常に 1 段上にする。
  - 外周: 偶数でなく「ちょうど 2 回」で共有とみなす。
  - 検索: 空白で分けるのを ASCII の空白だけにする、長さを UTF-8 のバイト数で数える。
  - 距離: 単位を変える。
  - Atlas.hpp: `boxAround` が最初の地域しか見ない（static_assert でビルドが止まる）、`inPlayRegions` が最初の地域しか見ない、`inBox` が端を含まない、2 つの余白を逆の軸に使う。
- まだ: 画面・タイルの取得・入力は次の段（06-2 以降）。`pointValue` は printf の %.5f で、toFixed と違うのは 2 進で丁度半分になる値（35.015625 など）だけ。

# 出典の表示

地図の右下に「地理院タイル（標準地図）に遊べる範囲と駅などを追記」（2026-12-19 の千葉市中央区の追加までは「23 区の範囲と駅などを追記」）（地理院タイル一覧へのリンク）。リアルタイムの読み込みは Q1-12 で出典の明示だけでよく、重ねたものは Q1-15 の「加工の記載」として書く。出典画面の地理院の行にも「スタート画面の標準地図」を足した。地面に標準地図を使わない理由（Q2-4）は [データ・ソフトウェアの利用条件](licensing-decisions.md)。

# 確かめていないこと

- クラウドのコンテナからは地理院に届かないため、実際のタイルの上での見た目（外周の線とタイルの合い）は画面で見ていない。タイルの番号は標準の XYZ の式（東京駅が z14 の 14552/6451）で、テストで確かめた。
- Safari・Firefox・実機のスマホ。
- 都市高速や PLATEAU の範囲は描いていない（PLATEAU は 23 区全域、都市高速は出荷範囲が浜松町・汐留・レインボーの一部だけで、入口の点で示す）。
