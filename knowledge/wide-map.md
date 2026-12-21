---
type: Reference
title: 広域地図（走行中に 23 区の地図を広く見る）
description: 走行中に Shift+O かツールバーの「広域地図」で開く dialog#wide-map（src/game/wideMap.ts）。スタート画面と同じ地理院タイルの標準地図（src/game/tileMap.ts を共有）に、自車の位置と向き・カーナビの経路・目的地・自宅・駅・ランドマーク・都市高速の入口・拡大時のスポットを描く。開いている間はゲームを止める。タップか検索で選んだ場所を目的地にするか、そこへ移動する。
tags: [opendata, licensing, mobile, testing, input]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-14T18:00:00+09:00 }
verified:
  - { by: process:drive-tests, at: 2026-12-20T16:30:00+09:00 }
  - { by: process:mac-api-capture, at: 2026-12-20T16:30:00+09:00 }
  - { by: process:ctest-expressway-warp, at: 2026-12-20T21:00:00+09:00 }
  - { by: process:vitest, at: 2026-12-20T15:00:00+09:00 }
sources:
  - id: tests
    resource: tests/wideMap.test.ts（ズームごとの点の表示・タップの吸着・Shift+O）、tests/startMap.test.ts（共有した地図の計算）
    title: 純粋なロジックのテスト
    author: claude-opus-5-5
  - id: mac-tests
    resource: native/tests/Atlas.cpp（checkWideMap。ズームごとの点・タップの吸着・Shift+O・開き方とズームの記憶・目的地・ここへ移動・検索の対象）
    title: Mac 版の広域地図の単体テスト
    author: claude-opus-5-5
  - id: mac-wide-map
    resource: native/tests/wide-map.jsonl（ctest map-wide、オフライン）と native/tests/maps.jsonl の wide-map 5 枚（just record-mac-maps / check-mac-maps）
    title: Mac 版の広域地図の API シナリオと撮影
    author: claude-opus-5-5
  - id: start-map
    resource: knowledge/start-map.md
    title: スタート地点を地図で選ぶ（地図の作り・出典の書き方）
---

# 何をするか

利用者の依頼（2026-12-14）: 「広域でマップ見られる機能追加」。右上の小さな地図（minimap.ts）は半径 600 m しか見えないので、23 区全体を見渡せる地図を足した。

- 開き方: Shift+O（小さな地図の O にシフト、両方の配列）、ツールバーの「広域地図」（スマホでも出る最初の組）、パッドは割り当てなし（設定で割り当てられる）。プレイ中だけ開く。
- 開いている間は 設定 と同じくゲームを止め（`paused`）、閉じると元に戻す。マウスルックも外す。
- 開くと自車を真ん中に北が上。ズームは前に閉じたときのまま（最初は z13）。右上の ＋ － ◎（現在地へ戻る）。
- 描く物（下から）: カーナビの経路（白の縁取りの青い線）、点、自宅 🏠、目的地 🏁、選んだ場所のピン、自車（赤い矢印、進む向き）。
  - 点の色と出るズーム: ランドマーク（橙、z10〜）、駅（青、z12〜）、都市高速の入口（緑、z12〜、入口の一覧を読み込んでから）、pois.json の駅以外のスポット（カテゴリの色、z15〜）。出ていない点はタップでも選ばない（`spotAt`）。
- タップ: 18 px 以内の点、なければその場所（区と町丁の名前、町丁の外なら「そこへは行けません」）。検索は 移動 と同じ場所の一覧（`warpPlaces`: ランドマーク・区・警察署・運転免許試験場・スポット・目的地・都市高速）を `searchPlaces` で探す。
- 選んだ場所に「🏁 ここを目的地にする」（目的地 の `chooseDestination` と同じ）と「ここへ移動」（移動 の `warpTo`、都市高速の場所は床版へ）。どちらも地図を閉じてから行う。

# 作り

- 地図の部分（タイル・遊べる範囲の外周と暗さ・ドラッグ・ピンチ・ホイール・矢印キー）は startMap.ts から tileMap.ts の `TileMapView` に出し、スタート画面の地図と共有した。それぞれは上に描く物（`overlay`）とタップ（`onTap`）だけを持つ。CSS も `.map-dialog` などの共通のクラスにした。
- 自車の位置と向きは HUD が最後に描いた値（main.ts `hudHere`）。地図を開いている間はゲームが止まっているので動かない。
- タイルの画像は `fetchpriority="high"`。既定のままだと、プレイ中はゲームの道路・建物の読み込みの後ろで待たされ、15 枚そろうまで 5〜25 秒（1 分たっても 1 枚の回もあった）。high で 2〜8 秒（Mac のヘッドレス Chrome、2026-12-14）。スタート画面の地図にも効く。
- P で止めていたときに目的地を決めても止まったまま。移動 は warpTo が止めを解く。
- 地図を開いている間もゲーム内の時計は進む（設定・P と同じ。閉じた直後にアイドリング・ストップの通知が出ることがある）。

# 出典の表示

地図の右下に「地理院タイル（標準地図）に 23 区の範囲・経路・駅などを追記」。スタート画面と同じく Q1-12（リアルタイムの読み込みは出典の明示だけ）と Q1-15（加工の記載）。出典画面の地理院の行も「スタート画面と広域地図の標準地図」にした。地面には今も標準地図を使わない（Q2-4、[データ・ソフトウェアの利用条件](licensing-decisions.md)）。

# 確かめていないこと

- 都市高速の入口の点は、その一覧を読み込んだ後に開いたときから出る（開いている間には足さない）。
- 地図を開いたまま車を動かすことはない（止めているため）。走りながら見たいときは小さな地図。
- カーナビの経路は読み込んだ道路網の中だけなので、遠い目的地では途中（「目的地方面（地図の外）」）までしか青い線が出ない（navStraight.ts、この地図の前からの動き）。

# Mac 版（06-3、2026-12-20）

`Screen::WideMap`。出発地の地図（[start-map](start-map.md) の「Mac 版の画面」）と同じタイル・暗幕・外周・入力・検索欄を使い、足したのは印・検索の対象・2 つのボタンと開き方。コードは native/src/AtlasGame.cpp（`openWideMap`・`wideTap`・`warpTo`）、AtlasPaint.cpp（`paintWide`）、Overlay.cpp（`atlasScreen` を出発地の地図と共有）。

- **開き方**: Shift+O（`keyAction(31, ccd, shift)`、両方の配列。O だけは従来どおりミニマップ）、一時停止の「広域地図」（タイトルへ戻るの左に並べた）、API の `action` `wideMap`。開けるのは走行中と一時停止からだけで、タイトルからは開かない（Web は playing のときだけ）。閉じると開いた画面（走行・一時停止）に戻る。
- **開いた時**: 中心は自車（徒歩なら歩く人）、北が上、ズームは前に閉じた時のまま（最初は `OPEN_ZOOM`）。ズームは `Game::wideZoom` に、出発地の地図とは別に、画面を離れる時に覚える（検索で 15 へ寄せた後も含む）。保存はしない（Web もメモリ内）。
- **印**（wideMap.ts drawMarks の順）: 経路（Overlay のミニマップと同じ「guide.along より先」）の白 8 px に青 5 px、そのズームで出る点、自宅、目的地、選んだ場所のピン、自車。点の順も Web と同じく「駅以外のスポット → 駅 → 入口 → ランドマーク」（後のものが上に描かれ、同じ距離のタップでも勝つ）。
- **検索の対象**: Web の `warpPlaces` と同じ順（ランドマーク → 区 → 運転免許試験場 → 警察署 → スポット → 目的地）を `Catalog::warpPlaces` に起動時に組む。緯度経度はデータの値のまま（Point の float から戻すと cm ずれる）。区の点はその区のスポットの平均で、区は最初のスポットの順。目的地の別名は和名・英名・注記をつなぐ（main.ts destinationPlace）。police.json は実名を持つので、名前は `Catalog::display` を通す（AGENTS.md）。ランドマークは landmarks.json の `warpAt`（レインボーブリッジ）を使い、`excludeFromWarp` を除く。
- **結果と選んだ文**: 行は「種類・区・自車からの距離」、選んだ文は `wideMap.chosen`（「{場所}（ここから {距離}）」）。距離は Web と同じ球の大円距離（`haversineMeters`、半径は ellipsoid.ts の `MEAN_EARTH_M` を cmake で読む）と `distanceText`。
- **ここを目的地にする**: 開いた画面へ戻してから時間制限なしの `guideTo`（Web の chooseDestination）。一時停止から開いていれば一時停止のまま。
- **ここへ移動**: 走行へ戻してから `Game::warpTo`。自動運転・徒歩を解き、車を止めて `relocation` に置き、読み込みは既存の経路（Platform の Journey、API の sync）が行う。自宅・出発地（`startPoint`）・案内中の目的地は変えない（出発地の変更 `departFrom` との違い。目的地は再配置の後に `resetOnRoad` が引き直す）。タクシー乗車中は `toast.warpInTaxi` の文を出して何もしない。ログは `warp_requested {name, lat, lon, source: "wideMap"}`。
- **遊べる範囲の外**: 地図のタップは範囲の外を拒む（`wideTap`、Web の wideMap.ts `tap` の `canGo` と同じ文 `wideMap.outside`）。検索の結果は範囲を見ないので、範囲の外の場所（川口・朝霞・草加・市川の各署、府中運転免許試験場）も選べ、目的地にも移動先にもなる。Web も同じで、`canGo` を見るのは `tap` の「点に当たらなかったとき」だけ、`choose`（検索の結果・点）と `onWarp` → main.ts `warpTo` は範囲を見ない（どちらもコードを読んで確かめた）。Mac で川口警察署へ移動すると、オフライン・同梱データ（ctest `map-wide`）では成功し、車は署から約 35 m の道路（35.8175, 139.7096）に置かれ、町名は「東京都周辺」、案内中の目的地は残る。オンラインで地理院の実データを読んだときの着地は確かめていない（レビューの `--live` は全タイルが Timeout だった）。前の版は「道路が見つからない通知になる」と書いていたが、動かさずに書いた誤りで、2026-12-20 のレビューの実行で訂正した。
- **API とログ**: `state.map.kind` が `wide`。`map_opened`・`map_picked`（kind wide）・`map_painted` は出発地の地図と同じ形。action に `wideMap`・`mapHere`（◎、ズームは変えない）・`setDestination`・`warpHere`。

## Web と違う点（理由）

- **🏠 と 🏁 は図形**（白丸に家形、黄丸に旗形。色と丸の大きさ・縁は wideMap.ts の `HOME_BADGE`・`TARGET_BADGE`・`BADGE` を読む）。HUD のヒラギノは絵文字を描かず、AtlasRules.cmake は絵文字の残った文でビルドを止めるため。家と旗の形（座標）と自車の矢印の 4 隅（drawCar の path）は、paintPin と同じく形そのものなので C++ にある。Web の形を変えたら AtlasPaint.cpp も直す。
- **描画の値に名前を付けた**（Web 側、値は同じ）: `HOME_BADGE`・`BADGE`・`SPOT_RING`（点の白い縁 1.5 px）・`CAR_MARK`（自車の白丸 r15・不透明度 0.9・赤）。自車の白丸は `rgba(255,255,255,0.9)` を `globalAlpha` と白に分けた（合成結果は同じ）。Mac はこれを cmake で読む。
- **都市高速の入口の点と、入口・床版への移動は 07-2a で入った**（2026-12-20）。前の版は「Mac には無い、`Catalog::entrances` は空、検索にも入れていない」と書いていたが、07-2a で `Catalog::entrances` を都市高速の地点の入口で埋め（City.cpp）、Web と同じく z12 から緑（`WIDE_ENTRANCE`）で描く。検索（`warpPlaces`）の末尾に 7 地点を足し、地点を選んで「ここへ移動」すると spot を持った Place で移動し、入口ならランプ、出口・路線なら床版に着く（Web の `onWarp` → main.ts `warpTo` と同じ。着地の詳細は [mac-expressway.md](mac-expressway.md)）。出発地の地図の暫定 2 点（`START_ENTRANCES`）は Web の出し方と食い違うので使っていない。
- **取締り中の移動拒否（main.ts の `enforcing()`）は無い**。Mac にまだ取締りの状態が無い。違反の移植で取締りを入れる時に `Game::warpTo` へ条件を足す。
- **道路の無い所へ移動した時、出発地を戻さない**。出発地の地図で選んだ地点に道路が無かった時の `dropStart` は、失敗した再配置が自宅の地点だったときだけ働くようにした（`dropStart(Point failed)`）。前は再配置が失敗するとどれでも出発地を一覧の 0 番へ戻していたので、広域地図の「ここへ移動」の失敗で出発地まで消えるところだった。
- **選んだ文・案内文はツールバーの下の行に全幅で書く**（出発地の地図が intro を書く行。出発地の地図は従来どおりツールバーの中）。広域地図はツールバーの中ほどを「ここへ移動」に使うので、ボタンの横に置くと 16:10 の全画面（1512×982）で案内文の約 6 割、4:3（1440×1080）で 4 割弱の幅しか無く、横に強く詰まって読めなかった（2026-12-20 のレビュー）。検索の結果はこの行の上に開くので、結果が出ている間は文を描かない（一覧の後ろから文の端だけが覗くため）。
- **Enter は検索中だけ**（先頭の結果を選ぶ）。出発地の地図の Enter は「ここからスタート」だが、広域地図には既定の操作が無い（Web も検索欄の Enter だけ）。
- **一時停止のボタンは「タイトルへ戻る」の左に半分の幅で置いた**（Web はツールバーの項目）。パネルの高さを変えないため。操作方法は 1 列 12 行にして「SHIFT + O」の行を足した（箱は 1 行ぶん高くなった）。`help.wideMap` の文は列の幅より長く、少し横に詰めて描く。

## 確かめた範囲（2026-12-20）

- 単体テスト（native/tests/Atlas.cpp `checkWideMap`）: Web の tests/wideMap.test.ts と同じ 3 件（z10 はランドマークだけ・z13 は駅も・z15 は全部、描いていない点はタップで拾わず隣の描いた点を拾う、何も無い所は無し）、Shift+O、タイトルから開かない・走行と一時停止から開いて戻る、開くと自車が中心、ズームの記憶と出発地の地図からの独立、目的地（制限時間 0、一時停止に戻る）、ここへ移動（自宅・案内を残し徒歩と自動運転を解く、タクシー中は何もしない、失敗しても出発地を戻さない）、検索の対象（police.json の全件、23 区、事業者の実名が残らない、warpAt）。デスクトップのキーの通し方（`keyPassed`: 一時停止では Shift+O を通し、地図の上では他の画面のキーを飲み込み「戻る」は通す）と、選んだ文の行が 1920×1080・1512×982・1440×1080・1100×860 のどれでも案内文を全角の幅のまま収め、ツールバーと地図に重ならないこと（`checkWideScreen`）。
- API シナリオ（native/tests/wide-map.jsonl、ctest `map-wide`、オフライン）: 東京タワーを目的地にし、海を拒否し、銀座四丁目へ移動しても目的地が残り、丸の内警察署が見つかり、◎で自車へ戻る。最後に川口（範囲の外）を確かめる: 署でない点のタップは `wideMap.outside` で拒まれ、検索で選んだ川口警察署へは移動でき、町名が「東京都周辺」で目的地が残る。z10 のタップは 18 px が約 2 km になり隣の点に吸着するので、タップの前に高いズームで `centre` する。
- 撮影（`just check-mac-maps` の wide-map・wide-map-wards・wide-map-spots・wide-map-search・wide-map-outside）を見て、自車の矢印・経路の青線・旗・家、23 区と千葉市中央区の外周、z15 の分類色の点、距離つきの結果、拒否の文を確かめた。選んだ文の行を移した後に撮り直し、1512×982 と 1440×1080（東京タワーを選んだ状態）も API の `capture` の width/height で撮って、文が詰まらずに読めること、検索の一覧の後ろに文が覗かないことを見た。記録（`nix develop -c just record-mac-maps`）では、z13 の同じ 12 枚が毎回 3 s の接続待ちで切れ（`map_tile_skipped` の Timeout was reached）、4 回とも通らなかった。同じ時に nix の外から `out/drive --live --tiles` で同じ地点を開くと 28 枚が 2.5 s でそろったので、その 12 枚を保存先へ足し、保存済みだけで `just check-mac-maps` を撮り直した（欠け 0）。nix の環境のどこで接続が止まるのかは確かめていない。
