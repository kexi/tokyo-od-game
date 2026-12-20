---
type: Reference
title: 千葉城（千葉市立郷土博物館）を作る（Blender CLI、亥鼻公園の丘の上の城郭建築）
description: scripts/blender/chiba_castle.py で亥鼻公園の郷土博物館（1967 年の鉄骨鉄筋コンクリート造・城郭建築 4 層 5 階、史実の天守の復元ではない）を手続き生成し、landmarks.json・遠景 LOD・夜の照り返しでゲームに出した記録。寸法ごとの出典（千葉市立郷土博物館の施設概要・千葉市のゆかりのページ・PLATEAU LOD1・OSM・Commons の写真）、依頼時の前提の訂正（4 階建てではなく 4 層 5 階、RC ではなく SRC）、PLATEAU の箱を隠す輪の落とし穴（輪が 6 cm 足りず壁が屋根を突き抜けた）、多視点の視点の置き直し、残る違い。
tags: [rendering, plateau, assets, licensing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T14:20:00Z }
verified:
  - { by: claude-opus-5-5, at: 2026-12-19T14:20:00Z }
sources:
  - id: gaiyo
    resource: https://www.city.chiba.jp/kyodo/about/gaiyo.html （2026-12-19 に読んだ）
    title: 千葉市立郷土博物館「施設概要」（本館 鉄骨鉄筋コンクリート造（城郭建築4層5階）、1967-04-09 開館（千葉市郷土館）、着工 1966-03-24・竣工 1967-03-31、建築面積 756.13 m²、延床 2,416.29 m²、1F 516.99・2F 468.56・3F 299.34・4F 353.28・5F 128.34 m²（5F は展望室）、収蔵棟 地上1階地下2階塔屋）
    author: team:千葉市
  - id: yukari
    resource: https://www.city.chiba.jp/sogoseisaku/sogoseisaku/identitysuishin/chiba_shi_yukari.html （2026-12-19 に読んだ）
    title: 千葉市のゆかりのページ（「4層5階の天守閣の姿」「昭和42年に完成し、昭和58年に郷土博物館に模様替え」「亥鼻地区にこのような城の姿が存在した事実はなく、千葉城は『小田原城』と『会津若松城』を模して建てられた」）
    author: team:千葉市
  - id: wiki-museum
    resource: https://ja.wikipedia.org/wiki/千葉市立郷土博物館
    title: Wikipedia「千葉市立郷土博物館」（模擬天守、亥鼻城とは関係がない、本館 5 階の 5 階が展望室）
  - id: wiki-park
    resource: https://ja.wikipedia.org/wiki/亥鼻公園
    title: Wikipedia「亥鼻公園」（面積 10,293 m²、ソメイヨシノ約 100 本、天守は丘の中腹）
  - id: plateau
    resource: PLATEAU 千葉市 2024 bldg LOD1 3D Tiles（12100_chiba-shi_city_2024_citygml_1_op_bldg_3dtiles_12101_chuo-ku_lod1、data/data81.b3dm）を DracoPy で復号し、_BATCHID ごとに ECEF → 緯度経度・楕円体高にした（作業スクリプトは scratchpad、リポジトリには入れていない）
    title: PLATEAU LOD1 の実測（bldg_6e6b8b68-673c-4174-832f-44b55d1b8763、gml:name 千葉市立郷土博物館、measuredHeight 30.6 m、箱 楕円体高 53.82〜71.92 m、平面 29.1 x 24.1 m の矩形 + 西の 10.7 x 8.8 m の張り出し）
    author: claude-opus-5-5
  - id: osm
    resource: kanto-latest.osm.pbf（replication 2026-12-18T21:21:19Z）を scripts/osm-pbf.ts で読んだ。node 1420728788（千葉市立郷土博物館（千葉城）、tourism=museum）・way 222163179（building=yes、height 30.6、ele 19.3）・way 197015193（亥鼻公園、leisure=park）
    title: OpenStreetMap（ODbL 1.0）
  - id: commons
    resource: https://commons.wikimedia.org/wiki/Category:Chiba_City_Folk_Museum （Chiba_City_Folk_Museum_01.jpg・Chiba_City_Folk_Museum_20111210.jpg・ChibaCastle.jpg・View_of_the_Chiba_City_Folk_Museum_from_Chiba_Prefectural_Government_Office_Main_Building.jpg、見比べと高さの比だけ）
    title: Wikimedia Commons の写真
  - id: views
    resource: scripts/qa/views.ts chiba --only inohana.day--chiba-castle,inohana.day--chiba-castle-east,inohana.day--castle-top,reference.day--ref-castle-view（開発サーバー 127.0.0.1:5295、Chrome for Testing）と Blender EEVEE のプレビュー（裏面を落とす）
    title: ゲームとプレビューでの撮影
    author: claude-opus-5-5
  - id: test
    resource: tests/chibaCastle.test.ts
    title: 高さ・隠す輪・隣の建物・夜のテスト
---

# 何を作ったか

亥鼻公園（千葉市中央区亥鼻1丁目）の丘の上の千葉市立郷土博物館。ゲームでは PLATEAU LOD1 の高さ 18.1 m の箱が丘の上に立っていた。[ランドマークの手順](landmarks-blender.md)「ランドマークを足す手順」の契約で `scripts/blender/chiba_castle.py` を `LANDMARK_MODULES` に足した。

- 近景 `public/models/chiba_castle.glb`（約 1,270 三角形、100 KB）: 石垣の台（29.1 x 24.1 m、法 0.4 m）、白壁と連子窓の 4 層、灰色の瓦屋根 4 重（隅の反り 0.85 m、軒裏は白く壁へ 1 m 上がる）、隅棟、千鳥破風（1 重目の長辺に大、2 重目に小 2 つ）、最上階の入母屋の屋根と鯱、廻縁と赤い高欄・金網の枠、西の玄関棟と切妻の屋根。
- 遠景 `public/models/chiba_castle_far.glb`（100 三角形、5 KB）: 台・4 層の箱と屋根・入母屋・玄関棟。
- テクスチャ `assets/landmarks/textures/cc_*`（`scripts/textures/chiba_castle_textures.py`、`just make-textures`）: 白壁と連子窓（4 m に 1 つ）、本瓦葺の列、石垣。
- 作り直し: `blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- public/models/chiba_castle.glb`。

# 寸法と出典

| 項目       | 実物（出典）                                                                                                                                                        | 模型                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 構造       | 鉄骨鉄筋コンクリート造（城郭建築4層5階）[^gaiyo]。「4層5階の天守閣の姿」[^yukari]                                                                                   | 屋根 4 重、窓の段 4。内部の 5 階は描いていない                                                                |
| 来歴       | 1966-03-24 着工・1967-03-31 竣工、1967-04-09 千葉市郷土館として開館、1983 年に郷土博物館[^gaiyo]。亥鼻に天守が在った事実はなく小田原城・会津若松城を模した[^yukari] | 復元ではないことは台帳（assets/manifest.yml）とこの文書に書いた                                               |
| 高さ       | PLATEAU measuredHeight 30.6 m（OSM way 222163179 の height も 30.6）[^plateau] [^osm]。市の Q&A の「約 30 m」は検索の要約で見ただけで、PDF は 404 で読めなかった    | 鯱の先 30.6 m、棟 28.9 m                                                                                      |
| 平面       | PLATEAU の外形: 29.1 x 24.1 m の矩形（長辺の方位 104.4°/284.4°）と西の 10.7 x 8.8 m の張り出し、計 808 m²。施設概要の建築面積 756.13 m²[^plateau] [^gaiyo]          | 石垣の台を矩形、張り出しを玄関棟。heading 284.3°（+Z = 西）                                                   |
| 各層       | 1F 517・2F 469・3F 299・4F 353・5F 128 m²[^gaiyo]                                                                                                                   | 22.6 x 22.8・19.8 x 20.0・15.6 x 16.0・11.0 x 11.6 m。台の東の 6 m は収蔵棟の平らな屋根（収蔵棟の位置は仮定） |
| 各層の高さ | 一次資料なし。Commons の Chiba_City_Folk_Museum_20111210.jpg（東の駐車場から）で石垣 4.6・1 層 5.1・屋根 2.4・2 層 3.0 … m の比を測り、30.6 m に合わせた[^commons]  | 石垣 4.0、軒 8.6 / 14.4 / 19.6 / 24.6 m、廻縁の床 21.2 m                                                      |
| 地盤       | PLATEAU の箱の底 楕円体高 53.82 m − ジオイド 34.69 m（geoid.json）= T.P. 19.1 m。OSM の ele 19.3[^plateau]                                                          | baseHeight 19.1、石垣は −3 m から                                                                             |
| 意匠       | 白壁・連子窓・灰色の本瓦・切妻の玄関棟（反りのある破風と懸魚）・千鳥破風・最上階の廻縁と赤い高欄・金網・鯱[^commons]                                                | 同じ要素を簡略に。家紋・幟・文字は描かない                                                                    |

# 依頼時の前提を訂正したもの

1. **「4 階建て」ではなく 4 層 5 階**（外から見える屋根が 4 重、内部が 5 階）。[^gaiyo] [^yukari]
2. **「コンクリート造」は鉄骨鉄筋コンクリート造（SRC）**。[^gaiyo]
3. **高さは PLATEAU の measuredHeight 30.6 m**（依頼では不明）。PLATEAU の LOD1 の箱自体は 18.1 m しかない。[^plateau]

# PLATEAU を隠す

- `plateau` に bldg_6e6b8b68… を `hide: true` で載せ、隠す輪は PLATEAU の矩形の 4 隅を 0.6 m 外へ広げたもの（`footprint`）と、張り出しを 0.5 m 広げたもの（`extraFootprints`）。`solid: true`。
- **落とし穴**: 初めは模型の矩形（±14.55 m の対称）を 0.5 m 広げた輪で隠した。PLATEAU の矩形は 0.6 m ほど歪んでいて（北西の角が z 15.17 m、南西が 14.35 m）、張り出しの西の壁も 24.0 m まであり、輪から 6 cm 外に出た壁の三角形が切られず、高さ 18 m の灰色の壁が模型の屋根を突き抜けて立った（西南西からの撮影で見つけた）。輪は模型からでなく PLATEAU の外形から作るようにし、テストは外形の 1 m おきの点がどれかの輪に入ることを見る。[^views] [^test]
- 隣の PLATEAU の建物（bldg_61087e6c 3.9 m の L 字の平屋・bldg_4af30360 5 m・bldg_2d7bc1d1 7.9 m、どれも文教厚生施設）は残す。2d7bc1d1 の南の壁は天守の北の壁と 3 cm で接していて、0.6 m の輪の内に入って消える（天守の壁の陰で見えない）。

# 視点

- `inohana` の視点に `chiba-castle`（天守の西南西 50 m の広場から）・`chiba-castle-east`（東の駐車場から。Commons の 20111210 の写真と同じ方向）・`castle-top`（廻縁から中心市街、`ref-castle-view` と同じ目）を足した。初めの `chiba-castle`（南 70 m の芝生）は林の木で天守が全部隠れたので、西南西の広場に置き直した。
- `ref-castle-view` の目は天守の真ん中・地面から 25 m にあり、模型ができると天守の中になる。廻縁の北の縁の 0.3 m 外（T.P. 41.8 m）に置き直した。参照写真は廻縁の金網越しで、金網の柱が目の前に来ないように外に出した（縁の角に置いた版では高欄の柱と金網の柱が画面を縦に横切った）。
- `reference` の始点は天守から 1.3 km 離れていて、道路網と近くの建物はそちらで読まれる。同じ目を `inohana` の始点から撮る `castle-top` も置いた。

# 夜

- 定時のライトアップの一次情報が見つからないので、増上寺と同じく `nightGlow`（公園の外灯の照り返しの弱い発光）だけ。千葉城さくら祭りの夜のライトアップなど季節の催しは描いていない。

# 残る違い

- 屋根の反りと軒の厚み、破風の懸魚・鬼瓦は簡略。屋根は平らな面で、写真の曲面（照り起り）はない。
- 玄関棟: PLATEAU の張り出し（10.7 x 8.8 m、約 93 m²）は石垣の台にし、その上の棟は幅 7.6 m（`WING_HALF`、県庁からの写真で天守の面の約 3 分の 1）にした。施設概要の玄関棟は 1 階 52 m²。幅は写真からの仮定。初めは屋根を釣鐘形の唐破風にしたが、県庁からの写真を拡大すると反りのある切妻の破風だった（直した）。
- 収蔵棟（地上 1 階・地下 2 階・塔屋）の位置と形は確かめていない。台の東の 6 m を平らな屋根にした。
- 石垣の高さは東面の写真の比から。丘の西側は地面が高く、石垣は地面に埋まる。
- 天守の周りの林は [林の木](wood-trees.md) が植える。参照写真の手前の家並みと林の見え方は、廻縁からの視点で見比べる。

[^gaiyo]: 千葉市立郷土博物館「施設概要」

[^yukari]: 千葉市 ゆかりのページ

[^plateau]: PLATEAU LOD1 の実測

[^osm]: OpenStreetMap

[^commons]: Wikimedia Commons の写真

[^views]: ゲームとプレビューでの撮影

[^test]: tests/chibaCastle.test.ts
