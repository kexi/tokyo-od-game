---
type: Reference
title: 道路以外の地面の素材（航空写真を近くでは素材に置き換える）
description: 車道・歩道の外の地面は、地形のメッシュに航空写真を貼っただけで、低い視点では屋根・影・車が地面ににじんで見えた。カメラの近く（80 m まで素材だけ、520 m で写真だけ）は 4 m の繰り返しテクスチャ（コンクリート・芝生・校庭のダスト・砂利・アスファルト）を描き、遠くは写真のまま。素材は OSM の土地利用（公園・芝生・運動場・駐車場・墓地・鉄道用地、z14 タイル、チャンクごとの RGBA の被覆率のマスク）と写真の緑（緑と赤の差）で選ぶ。区画の中では緑を芝生、残りをその分類の素材に、区画の外では厳しく読んだ緑だけを芝生、残りをコンクリートにする。`?ground=photo` で前の形。
tags: [terrain, rendering, assets]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T02:15:00Z }
verified:
  - { by: process:vitest, at: "2026-12-13T02:15:00Z" }
sources:
  - id: look
    resource: "kexi.github.io/tokyo-od-game（main 69d7bbc）を Claude デスクトップの内蔵ブラウザーで、スタート地点「東京タワー」・昼・晴れ・視点「俯瞰」「ボンネット」で撮影（2026-12-13 02:03Z）。地理院の写真は白っぽく青みのあるにじみ、PLATEAU のオルソ（キー 2）は鮮明だが東京タワーの影・木の樹冠・道路の標示がそのまま地面に出る"
    title: 今の地面の見え方
    author: claude-opus-5-5
  - id: code
    resource: "src/world/groundMaterials.ts（素材の重みと色）、src/world/terrainMaterial.ts（全チャンクで 1 つの colorNode と土地利用のマスクの参照）、src/world/landuseClasses.ts（OSM のタグ → 分類）、src/world/landuseData.ts（タイルとマスク）、scripts/landuse.ts（just make-landuse）、scripts/textures/ground_textures.py（テクスチャ）、tests/terrainMaterial.test.ts（program の鍵がチャンクの間で同じ）、tests/landuse.test.ts（分類とマスク）"
    title: 実装とテスト
    author: claude-opus-5-5
  - id: rounds
    resource: "Mac（MacBook Pro、Chrome headless、開発サーバー 5341 番、worktree .qa/wt-ground）で、東京タワー・日比谷公園・高円寺の駅前と住宅街をボンネット・俯瞰・上空・地上から、昼・晴れで撮り、分岐元 69d7bbc9 と並べた。.qa/ground/round-01〜04・compare-*（README・コンソールの全行つき）。.qa は git の外"
    title: 撮影での確かめ（4 回）
    author: claude-opus-5-5
  - id: luse
    resource: "https://www.geospatial.jp/ckan/dataset/plateau-tokyo23ku （PLATEAU 東京都23区。土地利用・公園 luse は CityGML とファイルジオデータベースだけで、MVT・3D Tiles は無い。2020 年度版）"
    title: PLATEAU の土地利用の配信形式
  - id: tochi
    resource: "https://www.toshiseibi.metro.tokyo.lg.jp/about/chousa/tochi_c/tochi_5/list （東京の土地利用 平成28年東京都区部。オープンデータは集計の CSV だけで、区画の形は無い）"
    title: 東京都の土地利用現況調査の公開形式
---

# 道路以外の地面の素材

## 前の形

地形のチャンク（z15 のタイル 1 枚）は、`Terrain.loadImagery` が z16〜z18 の航空写真を 1 枚の canvas に並べて `map` に入れ、
`MeshStandardNodeMaterial` がそれをそのまま色にしていた。真上から撮った写真なので、建物の屋根（高い建物ほど倒れ込んで隣の
敷地に掛かる）・影・車・道路の標示まで地面の模様になる。車の高さから見ると、建物の間や公園が白いにじみに見えた（`look`）。

## いまの形

- 近く（カメラから 80 m まで）は素材だけ、520 m で写真だけ、その間は `smoothstep` で混ぜる（`GROUND_NEAR_M`・`GROUND_FAR_M`）。
  遠くで写真を残すのは、素材の色はどれも灰色に寄り、公園・川沿いの緑や街の色の違いが写真の方がよく出るため。
  `?ground=photo` は `groundDetail` を 0 にして前の形（比べる用）。
- 素材は 4 m で 1 タイル、ワールド座標の XZ で敷く（車道のアスファルトと同じ）。駐車場は車道の `asphalt_albedo.jpg` を使い回す。
  繰り返しが格子に見えないよう、40 m と 250 m の value noise で明るさを ±9 % 揺らし、芝生とコンクリートはもう 1 回 0.23 倍
  （17 m）で引いて混ぜる。
- ひび・油・湿り・苔は、街の位置で重ねる（2026-12-22、`groundWear.ts`、[舗装のテクスチャ](road-textures.md)）。ひびと油はコンクリートとアスファルトだけ。芝・土・砂利は明るさのむらだけで、最も暗い所（アスファルトで補修した穴）は使わない。
- 色は全チャンクで 1 つの `colorNode`（`terrainColour`）。写真は材質の `map` を three の `materialColor`（color × map）で読み、
  土地利用のマスクは `materialReference("terrainGroundMap")` で読むので、チャンクごとに値だけが替わり program の鍵は替わらない
  （水域マスクと同じ理由、terrain-mask-performance.md）。

## 素材の選び方

| マスク（OSM の分類、landuseClasses.ts）                                       | 写真が緑           | 写真が緑でない |
| ----------------------------------------------------------------------------- | ------------------ | -------------- |
| 区画なし                                                                      | 芝生（厳しく読む） | コンクリート   |
| earth（公園・庭園・遊び場・土や表面の書かれていない運動場・農地・工事中・林） | 芝生               | 土             |
| gravel（墓地・鉄道用地）                                                      | 芝生               | 砂利           |
| lawn（芝地・ゴルフ場・芝の運動場）                                            | 芝生               | 芝生           |
| paved（地上の駐車場・アスファルトやアクリルの運動場）                         | アスファルト       | アスファルト   |

- 写真の緑は sRGB に近い値（線形の √）で、緑と赤の差 (G−R)/(G+R) と、青より緑が低すぎないこと (G−B)/(G+B) で読む。
  最初の版の過剰緑 (2G−R−B)/(R+G+B) は、地理院の写真の樹冠（青みのある暗い緑）を閾値の下に置き、日比谷公園の大半が
  コンクリートになった（1 回目）。区画の外は閾値を上げ、青側も締める（家の青い影を芝生と読んだ、2 回目）。
- 緑の縁は 1 m の value noise で崩してから急な段にする（写真の 0.6〜2.4 m の画素がぼやけて苔のしみに見えた）。
- マスクは z15 のチャンクに 256²（約 3.9 m の画素）、各分類の被覆率（4×4 の標本）を自分のチャンネルに塗り、大きい区画から
  順に上へ重ねる（中の運動場・駐車場が勝つ）。シェーダーは線形補間した値を 0.3〜0.7 で段にするので、斜めの縁は画素の中で
  なめらかに通る（中心だけで塗った版は数 m ごとに波打った、3 回目）。

## データ

- PLATEAU の土地利用（luse）は 23 区では CityGML とファイルジオデータベースだけ（2020 年度版、`luse`）。東京都の土地利用現況
  調査のオープンデータは集計の CSV だけ（`tochi`）。そこで関東の OSM 抽出から閉じた way と multipolygon を抜く
  （`scripts/landuse.ts`、`just make-landuse`、抽出は `.cache/osm/kanto-latest.osm.pbf` か `OSM_FILE`。取得はしない）。
- 1.2 m で Douglas–Peucker、座標は 5 桁、60 m² 未満は捨てる。multipolygon の穴は自分を囲む外周にだけ付ける（偶奇で塗るため）。
- 抽出 2026-10-03T20:20:50Z で 359 タイル・82,842 区画（earth 37,074・paved 37,005・lawn 6,206・gravel 2,557）、15 MB
  （間引く前は 21 MB）。出典は ODbL（data/landuse/LICENSE.txt、ゲームの出典の「道路以外の地面」）。
- Overpass API は使わない（Mac の回線が 2026-12-12 に止められた）。

## 残る課題

- 素材の法線・粗さは無い（地面の粗さは 0.97 のまま）。
- 区画の外の緑は写真次第：木の帯が欠けたり、小さな角ばった芝生の破片が残る。区画の中の芝生と土の境は写真の樹冠の形なので、
  迷彩柄ぎみに見える。園路は線ではなく土のまだら。
- 地理院の写真の継ぎ目（撮影日の違い）で、緑の判定がまっすぐ切れる所がある（日比谷公園の俯瞰）。
- 遠くの写真の屋根のにじみは残る。
- 区画の中の木の下は芝生になる（校庭の脇の木とその影）。
- マスクはメインスレッドで、チャンクを作るときに 1 回、3 ms ずつ区切って作る。各区画は自分の箱の画素だけを塗る（Node で 400 区画・40 点ずつ＋チャンク全体の 1 区画が約 17 ms。区切る前のチャンク全体を区画ごとに塗る版は約 250 ms）。ゲームの中のフレームへの影響は測っていない。
