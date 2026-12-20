---
type: Reference
title: 千葉ポートタワーを実寸で作る（Blender CLI、千葉市中央区の最初のランドマーク）
description: scripts/blender/port_tower.py で千葉ポートタワーと足元の三角形の台座を手続き生成し、landmarks.json・遠景 LOD・Light_<mode>_<part> でゲームに出した記録。寸法ごとの出典（運営の案内資料・Wikipedia・千葉市の記者発表・PLATEAU LOD1・OSM・地理院の DEM5B とシームレス空中写真・Commons の写真）、依頼時の前提の訂正（正方形を回した平面ではなく 60°/120° の菱形、ガラスは約 12,000 枚ではなく 5,571 枚）、PLATEAU の塔の箱と台座の小屋を隠したこと、ガラスの材質の調整、参照写真との見比べ、残る違い。
tags: [rendering, plateau, assets, licensing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T12:30:00Z }
verified:
  - { by: claude-opus-5-5, at: 2026-12-19T12:30:00Z }
sources:
  - id: guide
    resource: https://www.chiba-porttower.com/document/guidetour2017abr.pdf （pdftotext で読んだ）
    title: 「ようこそ千葉ポートタワーへ（抜粋）」タワーのデータ（塔体高 125.20 m・最高 137.25 m（避雷針）・4 階 113 m・3 階 109 m・2 階 105 m・一辺 15.12 m の菱形・熱線反射ガラス（ハーフミラー）5,571 枚 幅 1,375 x 高 875 mm）
    author: team:千葉ポートタワー
  - id: wiki
    resource: https://ja.wikipedia.org/wiki/千葉ポートタワー （版 111082715）
    title: Wikipedia「千葉ポートタワー」（高さ 125.15 m・最高 137.25 m・菱形 一辺 15.12 m・ハーフミラー 5,571 枚・1986-06-15 開業・クリスマスツリーのイルミネーション）
  - id: city-2026
    resource: https://www.city.chiba.jp/sogoseisaku/shichokoshitsu/hisho/hodo/documents/20260416-3-1.pdf （pdftotext で読んだ）
    title: 千葉市 記者発表 2026-04-16「千葉ポートタワーは4月25日にグランドオープンします」（開館時間 夏期 9:00〜21:00、冬季 平日 9:00〜19:00・土日祝 9:00〜20:00）
    author: team:千葉市
  - id: plateau
    resource: PLATEAU 千葉市 2024 bldg LOD1 3D Tiles（12100_chiba-shi_city_2024_citygml_1_op_bldg_3dtiles_12101_chuo-ku_lod1、data105.b3dm ほか中央区の 254 タイル）を DracoPy で復号し、_BATCHID ごとに ECEF → 緯度経度・楕円体高にした（作業スクリプトは scratchpad、リポジトリには入れていない）
    title: PLATEAU LOD1 の実測（塔 bldg_16d00a9e-65c2-41e7-8427-55f1947abf2c、台座の小屋 5 棟）
    author: claude-opus-5-5
  - id: osm
    resource: kanto-latest.osm.pbf（replication 2026-12-18T21:21:19Z）を scripts/osm-pbf.ts で読んだ。way 604291866（千葉ポートタワー、man_made=tower）・way 23991447（台座、building=yes）
    title: OpenStreetMap（ODbL 1.0）
  - id: gsi
    resource: 地理院タイル dem5b_png（z15）・seamlessphoto（z18）
    title: 国土地理院 数値標高モデル（5m メッシュ）とシームレス空中写真（台座の高さと形）
    author: team:国土地理院
  - id: commons
    resource: https://commons.wikimedia.org/wiki/Category:Chiba_Port_Tower （Chiba_Port_Tower_2024.jpg・Chiba_Port_Tower_20111028b.jpg・Chiba_Port_Tower_20111028c.jpg、見比べと帯の数え上げだけ）
    title: Wikimedia Commons の写真
  - id: views
    resource: scripts/qa/views.ts chiba --only port.day--ref-port-tower,port.night--ref-port-tower,port.day--port-overhead（開発サーバー 127.0.0.1:5297、Chrome for Testing）と、同じ道具の一時の視点表（参照写真の方向に 330 m・北の駐車場・展望階の高さ）
    title: ゲームでの撮影
    author: claude-opus-5-5
  - id: views2
    resource: scripts/qa/views.ts chiba --only port.day--ref-port-tower-full,port.day--port-tower-ne,port.day--ref-port-tower,port.day--port-overhead（開発サーバー 127.0.0.1:5295）と、ref-port-tower-full の塔の左右の面の 40 x 200 px の平均色（ImageMagick）、参照写真の同じ所
    title: 2 回目の見比べ（2026-12-19）
    author: claude-opus-5-5
  - id: test
    resource: tests/chibaPortTower.test.ts
    title: 位置・隠す輪・点灯予定のテスト
---

# 何を作ったか

千葉市中央区を遊べる範囲に足した後の最初のランドマーク。東京のランドマークと同じ契約（[ランドマークのモデリングとライトアップ](landmarks-blender.md)「ランドマークを足す手順」）で、`scripts/blender/port_tower.py` を `LANDMARK_MODULES` に足した。

- 近景 `public/models/chiba_port_tower.glb`（1,534 三角形、118 KB）: ハーフミラーの塔身、透明な展望フロア、角の方立、笠木、屋上の手すり・機械・マスト・避雷針、航空障害灯 5 灯、三角形の台座（北面の壁と 1 階のガラス、デッキ、芝の斜面、白い手すり、デッキの小屋 5 棟）。
- 遠景 `public/models/chiba_port_tower_far.glb`（56 三角形、6 KB）: 塔身 3 段・避雷針・障害灯・台座の塊。
- テクスチャ `assets/landmarks/textures/pt_*`（`scripts/textures/port_tower_textures.py`、`just make-textures`）。
- 作り直し: `blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- public/models/chiba_port_tower.glb`（`just make-all-landmark-models` は全ランドマークを作り直すので、1 棟だけならこの形で）。

# 寸法と出典

| 項目             | 実物（出典）                                                                                                                                                                                                                                                           | 模型                                                                                                        |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 高さ             | 125.15 m[^wiki]。運営の資料は塔体高 125.20 m[^guide]                                                                                                                                                                                                                   | 125.15 m                                                                                                    |
| 最高             | 137.25 m（避雷針）[^guide] [^wiki]                                                                                                                                                                                                                                     | 避雷針の先 137.25 m、マスト 132.5 m                                                                         |
| 平面             | 一辺 15.12 m の菱形[^guide]                                                                                                                                                                                                                                            | 一辺 15.12 m、60° / 120°（対角線 26.19 m / 15.12 m）                                                        |
| 菱形の角度・向き | PLATEAU LOD1 の塔の輪は 60.1° / 120.4°、一辺 14.8〜15.3 m、長い対角線の方位 50.1°[^plateau]。OSM way 604291866 は一辺 16.0〜16.4 m、62° / 118°、49.8°[^osm]                                                                                                            | heading 50.1°（+Z が長い対角線）。模型の 4 隅は PLATEAU の 4 隅から 0.35 m 以内（ビルドの `corner_check`）  |
| 中心             | PLATEAU の輪の重心 140.0978539, 35.6004131（OSM の重心と約 1 m）[^plateau]                                                                                                                                                                                             | 同じ                                                                                                        |
| 外装             | 熱線反射ガラス（ハーフミラー）5,571 枚、幅 1,375 x 高 875 mm[^guide]                                                                                                                                                                                                   | 一面 11 枚（15.125 m）× 0.875 m の格子をテクスチャで                                                        |
| 横の帯           | Commons の Chiba_Port_Tower_2024.jpg の縦の輝度の自己相関で、板の段の周期 約 10 px・濃い線の周期 40.7 px（4 段ごと = 3.5 m）。横は一面 11 列（列の周期 14.3 px、面の幅 約 155 px）。屋上の笠木から展望フロアの上端まで約 2 帯、展望フロアは約 3 帯（120 px）[^commons] | 3.5 m ごと。線は展望フロアの下端にそろえた                                                                  |
| 展望フロア       | 2 階 105 m・3 階 109 m・4 階 113 m（4 m おき）[^guide]。写真では 3 層とも鏡のガラスと同じ 3.5 m の格子に乗る[^commons]                                                                                                                                                 | 透明ガラスの帯 107.65〜118.15 m（3 帯、上に鏡のガラス 2 帯 = 7 m）。資料の 4 m おきとは合わず、写真に従った |
| 地盤             | DEM5B は台座の周りの道路で T.P. 3.3〜3.6 m、台座の上で 8.1〜8.6 m（DEM5A は港に無い）[^gsi]。PLATEAU の塔の箱の底は楕円体高 38.93 m = T.P. 4.17 m（geoid.json で 34.76 m）                                                                                             | 原点 T.P. 3.8 m、壁は −1 m から                                                                             |
| 台座             | OSM way 23991447（芝の斜面の裾まで、約 4,350 m²）[^osm]。空中写真で北の辺は壁、南西・南東は芝の斜面、デッキの縁に白い手すり、デッキの模様（県の形）と小屋 5 棟[^gsi]                                                                                                   | デッキ T.P. 8.7 m、北面の壁、斜面、手すり。デッキの模様は描いていない                                       |
| デッキの小屋     | PLATEAU LOD1 の 5 棟（約 2.2 x 4.4 m、底 T.P. 7.6〜8.4 m、頂 11.8 m）[^plateau]                                                                                                                                                                                        | 同じ位置に白い箱、頂 T.P. 11.8 m                                                                            |

# 依頼時の前提を訂正したもの

1. **平面は「正方形を回した形」ではなく 60° / 120° の菱形**。PLATEAU の輪で 60.1° / 120.4°、OSM で 62° / 118°。参照写真（南東の公園から）は短い対角線の方向から見ていて、2 面が鈍角の角で合う。[^plateau] [^osm]
2. **ガラスは約 12,000 枚ではなく 5,571 枚**（運営の資料と Wikipedia が一致）。1,375 x 875 mm なら一面 11 枚でちょうど 15.12 m、展望フロアを除いた面積とも合う。[^guide] [^wiki]
3. **高さ 125.15 m は Wikipedia の値**で、運営の資料は 125.20 m。模型は 125.15 m にした。[^wiki] [^guide]
4. **展望フロアの高さ（105 / 109 / 113 m）は写真の格子と合わない**。写真では 3 層が 3.5 m おきで、屋上から 7〜17.5 m 下。資料の値が 4 m おきの丸めか別の基準かは確かめていない。模型は写真に従い 107.65〜118.15 m。[^guide] [^commons]
5. **地盤 T.P. 3.8 m は台座の周りの値**。塔の足元の三角形は高さ約 5 m の台座（デッキ T.P. 8.1〜8.6 m）で、DEM5B はその上も読んでいる。[^gsi]

# PLATEAU を隠す

- PLATEAU 千葉市 2024 LOD1 の塔は `bldg_16d00a9e-65c2-41e7-8427-55f1947abf2c`（用途 業務施設、measuredHeight 27.3 m だが箱は楕円体高 38.93〜51.33 m の 12.4 m、平面は塔の菱形）。`plateau` に `hide: true` で載せ、隠す輪 `footprint` は模型の菱形を 0.5 m 外へ広げたもの（PLATEAU の輪から 1 m 以内、`tests/chibaPortTower.test.ts`）。[^plateau] [^test]
- デッキの上の 5 棟（bldg_cbfddad3・e4c9f70d・8d4d85c2・17f1a20b・3118a798）は底がデッキの高さに浮いた箱なので、台座の OSM の輪を `extraFootprints` にして一緒に隠し、模型が同じ位置に描く。`solid: true` で塔と台座の両方に衝突壁が立つ。
- 塔の周り 95 m の PLATEAU の建物を数え、台座の輪に重心が入るのはこの 6 棟だけだった（北の 2 棟・南のレストランは外）。[^plateau]
- 同じ中央区のタイルに 124.3 m の建物（bldg_ecdb8fe8…、文教厚生施設）があるが、140.111° の別の建物で塔ではない。高さで探すと取り違える。

# 材質と見比べ

- ハーフミラーは金属度の高い材質にし、ベースカラー（テクスチャ）を空の映り込みの色味とした。金属度・粗さの map（`pt_glass_mr.png`）で枠を鈍く、板ごとに粗さを少し変えた。ゲームは空の環境マップを映すので、金属の面は空の明るさを超えない（白飛びしない）。
- 1 周目は板ごとの色の揺れ（±3.5%）が近くで市松模様に見え、帯の線が遠くで消えた。揺れを ±1.8% に、帯の線を 0.32 m に太くし、色を濃い青（112, 150, 192）にして参照写真の青に寄せた。遠景の色（`PT_FarGlass` 0x7096C0）も同じ色味にし、2.2 km 北東の高さ 80 m から遠景が霞の中に立つのを見た。
- 展望フロアは全周ガラスなので、写真では奥の空が透けて明るい灰青に見える。濃すぎると黒い帯、明るすぎると鏡と区別がつかない。中間（74, 92, 112）にした。
- 参照写真（Chiba_Port_Tower_20111028c.jpg）と同じ方向で比べ、細さ（幅と高さの比）、展望フロアの位置（上から 7〜17.5 m）、その上の鏡 2 帯、帯の間隔、2 面が鈍角で合う見え方が合った。[^views] [^commons]

# 2 回目の見比べ（2026-12-19、「四角いオフィスビルに見える」という指摘）

レビューで、遠景の写真の塔が菱形にも展望塔にも見えず、四角いオフィスビルに見えると指摘された。参照写真（Chiba_Port_Tower_20111028c.jpg）を塔の上だけ拡大して見比べた。[^views2]

1. **展望フロアの明暗が逆だった**。写真では中の部屋が暗く、各階の床の縁が明るい灰色の線で、ところどころの板に向こう側の空や中の白い物が見える。模型は床の縁を暗く、部屋を中間の青灰色にしていて、展望フロアが暗い 3 本の帯（オフィスの階）に見えた。`pt_obs.jpg` を写真の明暗にした（部屋 (44, 52, 62)、床の縁 (170, 176, 182) 0.35 m、空の見える板 35 %、中の白い物 30 %）。遠景の `PT_FarObs` は暗いまま。
2. **屋上の笠木を明るくした**。写真では屋上の縁が空に対して明るい線に見える。暗い枠の材質から明るい金属（`PT_Coping` 0xC4C8CC）に分けた。角の方立は暗いまま。
3. **2 面の明るさの差は材質では寄らなかった**。ハーフミラーは金属ではないので、金属度を下げれば日の当たる面が明るくなり、2 面の差が出ると考えた。公園からの視点（短い対角線の方、南の面と東南東の面）で左右の面の平均の明るさの比を測ると、金属度 0.85 で 1.46、0.55 で 1.34、0.4 で 1.29 と、むしろ差が縮んだ（拡散が両方の面に同じように足される）。写真は 2.2。差は面ごとに映る空の違いで決まるので、金属度は 0.85 のまま戻した。写真の撮影時刻は分からず、午後の西日なら東南東の面は日陰になる。
4. 視点表に `ref-port-tower-full`（参照写真の位置から塔の全体）と `port-tower-ne`（長い対角線の延長、北東 350 m。60° の鋭い角が手前に来て 2 面がどちらも細い）を足した。北東からは左の面が明るく右が暗く、角が立って見える。

残り: 写真の屋上はアンテナ・皿形のアンテナ・マストの灯具が多く見えるが、形と数の一次情報が無く足していない。

# 夜

- `observation`（展望フロアの明かり・1 階の入口・航空障害灯）と `lightsOut`（障害灯のみ）。開館中だけ `observation`: 日没〜20:00、平日は 19:00 から `lightsOut`（千葉市の記者発表の冬季の時刻）。夏期の 21:00 と祝日は、予定表の書式に日付つきの時間帯が無く区別していない。[^city-2026]
- 1987 年から 11 月下旬に壁面をクリスマスツリーに見立てるイルミネーションがあるが、形・色・期間の一次情報が無いので描いていない。[^wiki]
- 航空障害灯の数と位置（屋上の 4 隅とマストの頂）は仮定。

# 落とし穴

1. **多視点レビューの夜のコマは `moment` の 19:30 ではなくゲームの時計（time=night のプリセット 21:30 から進んだ 21:39 頃）で点灯の予定を引く**。`views.ts` の `camera.moment` は空・太陽だけを固定し、ランドマークの点灯は `gameClockNow()` を使う（main.ts、environment.ts `computePresetHour`）。21:39 は閉館後なので夜のコマは障害灯だけになる。展望フロアの明かりは、landmarks.json の `off` を一時的に 23:59 にして同じ道具で撮り（発光の強さ 1.6 は白く飛んだので 0.9 に下げた）、元に戻した。点灯の切り替えは `tests/chibaPortTower.test.ts`。
2. **台座の斜面は裾（OSM の輪）とデッキの縁（空中写真）の頂点数が違う**ので弧長で縫った。東の凹みは裾がデッキの縁から 1.3〜1.9 m しか離れず、ほぼ垂直の斜面になる。縫い目の向きが揃わない三角形があるので芝は両面にした。
3. ビルドに `--all` を使うと全ランドマークの glb が書き直される。1 棟だけならその id の出力パスを渡す。

# 残る違い

- 参照写真は片面が明るく片面が暗い（日の向き）。ゲームの正午の光では 2 面の明るさの差が小さい。
- デッキの模様（県の形）と北面の入口・ひさしの細部、屋上の機械の形は簡略。
- 1 階の低層部（建築面積 1,680.456 m² のうち塔以外）の外形は確かめていない。北面の壁を OSM の北の辺に置いた。

[^guide]: 千葉ポートタワーの案内資料

[^wiki]: Wikipedia「千葉ポートタワー」

[^city-2026]: 千葉市 記者発表 2026-04-16

[^plateau]: PLATEAU LOD1 の実測

[^osm]: OpenStreetMap

[^gsi]: 国土地理院 DEM5B・シームレス空中写真

[^commons]: Wikimedia Commons の写真

[^views]: ゲームでの撮影

[^test]: tests/chibaPortTower.test.ts

[^views2]: 2 回目の見比べ（2026-12-19）
