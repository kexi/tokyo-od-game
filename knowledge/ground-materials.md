---
type: Reference
title: 道路以外の地面の素材（航空写真を近くでは素材に置き換える）
description: 車道・歩道の外の地面は、地形のメッシュに航空写真（地理院のシームレス写真、または PLATEAU のオルソ）を貼っただけで、低い視点では屋根・影・車が地面ににじんで見えた。カメラの近く（80 m まで素材だけ、520 m で写真だけ）は 4 m の繰り返しテクスチャ（コンクリート・芝生・校庭のダスト・砂利・アスファルト）を描き、遠くは写真のまま。どの素材かは今は写真の緑（正規化した過剰緑 (2G−R−B)/(R+G+B)）だけで決め、緑でない所はコンクリート。次の段で OSM の土地利用をチャンクごとのマスクにして重みを渡す。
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
    resource: "src/world/groundMaterials.ts（素材の重みと色）、src/world/terrainMaterial.ts（全チャンクで 1 つの colorNode）、scripts/textures/ground_textures.py（テクスチャ）、tests/terrainMaterial.test.ts（program の鍵がチャンクの間で同じ）"
    title: 実装とテスト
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
- 素材は 4 m で 1 タイル、ワールド座標の XZ で敷く（車道のアスファルトと同じ）。駐車場のアスファルトは車道の
  `asphalt_albedo.jpg` を使い回す。4 m の繰り返しが格子に見えないよう、40 m と 250 m の value noise で明るさを ±9 % 揺らし、
  芝生はもう 1 回 0.23 倍の大きさで引いて 4 割混ぜる。
- 重み（`GroundWeights`：asphalt → gravel → soil → grass の順に上へ重ねる、残りはコンクリート）は、今は写真の緑だけ
  （`photoWeights`）。過剰緑を明るさで割り（影の芝も日なたの芝と同じに数える）、sRGB に近い値（線形の色の √）で 0.05〜0.14 を
  0→1 にする。灰色の屋根・舗装は 0 付近、地理院の写真の青みは負、芝生・樹冠は 0.1 以上。木の下は地面として芝生になる。
- 色は全チャンクで 1 つの `colorNode`（`terrainColour`）。写真は材質の `map` を three の `materialColor`（color × map）で読むので、
  チャンクの写真が替わっても値だけが替わり、program の鍵は替わらない（水域マスクと同じ理由、terrain-mask-performance.md）。
  写真が届く前の灰色の地面（color 0x8a8f86 × 白の 1 画素）も、近くは素材で描く。

## 次の段（データで塗り分け）

けいさんの選択（2026-12-13）：土地利用のデータで塗り分ける。

- PLATEAU の土地利用（luse）は 23 区では CityGML とファイルジオデータベースだけ（2020 年度版、`luse`）。東京都の土地利用現況
  調査のオープンデータは集計の CSV だけ（`tochi`）。どちらもすぐには使えないので、関東の OSM 抽出（`.cache/osm/kanto-*.osm.pbf`、
  高速道路のデータと同じ、`scripts/osm-pbf.ts`）から leisure / landuse / amenity の多角形を抜く。
- 分け方の案：芝生（leisure=park・garden・pitch の芝、landuse=grass・recreation_ground）、土（leisure=pitch・track の
  surface=dirt・sand、校庭）、砂利（landuse=cemetery・railway、surface=gravel）、アスファルト（amenity=parking）。
- チャンクごとに水域マスクと同じ形の RGBA のマスク（256²）を作り、`GroundWeights` に渡す。マスクの無い所・どの分類にも入らない
  所は今の写真の緑に任せる。
- Overpass API は使わない（Mac の回線が 2026-12-12 に止められた）。

## 残る課題

- 素材の法線・粗さは無い（地面の粗さは 0.97 のまま）。
- 写真の緑で決めるので、緑の屋根・人工芝は芝生になり、冬枯れの芝はコンクリートになる。データの段で減る。
- 遠くの写真の屋根のにじみは残る。
