---
type: Reference
title: 無壁舎（デッキ・駅の上屋）を宙に浮いた板として描く
description: PLATEAU LOD1 は全部の建物を地面から計測高さまで押し出すので、bldg:class が 普通無壁舎・堅ろう無壁舎（壁の無い屋根：ペデストリアンデッキ、駅の上屋、上屋根）が道路をまたぐ所で壁になり、道をふさいでいた（秋葉原駅前のダイビル〜UDX のデッキ）。無壁舎のうち地理院の街路が下を通るものだけ、屋根から 1 m を残して下を開ける。下に 4.5 m（構造令 第12条）空かない低いもの、下に街路の無いもの（料金所の屋根など）はそのまま。
tags: [plateau, roads, rendering]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T09:00:00Z }
sources:
  - id: akiba-tile
    resource: 千代田区 LOD1 の葉タイル 13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod1/data/data0.b3dm の batch table（bldg:class・bldg:usage・bldg:measuredHeight・_xmin〜_zmax）と、地理院ベクトルタイル experimental_bvmap 16/58212/25802 の road・building を、公開版を開いたブラウザで読んだ（2026-12-13）
    title: 秋葉原駅前の建物と道路
    author: claude-opus-5-5
  - id: tests
    resource: tests/openStructures.test.ts（無壁舎の見分け、デッキを板にする・建物と低い無壁舎は変えない、feature id の無いメッシュ、街路が下を通るものだけ選ぶこと、bldg:class を readBuildingRecords で読むこと）
    title: テスト
    author: claude-opus-5-5
---

# 何が起きていたか

`?start=35.69954,139.77263`（秋葉原駅の電気街口の北）で、車が道の無い灰色の面の上に出て、道がふさがっていた。

- 地理院の道路は、秋葉原ダイビル（南）と UDX（北）の間を幅 25 m（Width 25、道路縁は南 −7 m〜北 13 m）で東西に通っている。[^akiba-tile]
- PLATEAU にはその上に `普通無壁舎`・用途 不明・計測高さ 8.7 m の建物（東西 21 m × 南北 93 m、ダイビルから UDX へ渡るデッキ）があり、LOD1 は地面から 8.7 m の箱として道路をまたいで立っていた。
- 同じタイルの無壁舎は 1,846 棟のうち 22 棟。総武線のホームの上屋（運輸倉庫施設、232 × 26 m・高さ 20 m）も地面からの長い壁になっていた。

# 直し

`src/world/openStructures.ts`。近景のタイルを読み込んだとき（`BuildingFacadePlugin.processTileModel`、外壁の計算より前）に、`bldg:class` に「無壁舎」を含み、下を街路が通る（次の節）建物の頂点のうち、屋根の高さ − `OPEN_SLAB`（1 m、仮定）より下のものをその高さまで楕円体の上向きに持ち上げる。

- LOD1 の壁は地面から屋根までの 1 枚の四角なので、持ち上げても壁・屋根・底の閉じた箱のまま、薄くなるだけ。外壁の計算・ランドマークの切り抜きが読む ECEF の写し・三角形から作るコライダーは、どれも持ち上げた後の形を見る（車は下をくぐれる）。
- 板の下が 4.5 m（`CLEARANCE_HEIGHT`、構造令 第12条の建築限界）に満たない低い無壁舎（カーポート、ガソリンスタンドの上屋の一部）は変えない。下を車が通らず、膝の高さの板は当たるだけのため。
- 列は `readBuildingRecords`（`buildingRecords.ts`）が用途・階数と同じ表（b3dm の batch table か 3D Tiles 1.1 の property table）から読み、`open` として返す。batch table に触ってよいのはこの関数と `dropLoadRecords` だけ（`tests/loadRecords.test.ts`）。

# 下に街路があるものだけ（2026-12-13 の訂正）

最初の版（PR #270）は無壁舎を全部板にした。すると下に街路の無いもの、たとえば汐留・浜崎橋のランプの料金所の屋根（壁の無い 1 階建て）が、柱も高架も無い宙に浮いた板になった。LOD1 には柱が無いので、下を通る物が無い所では板は浮いて見えるだけになる。

今は `openOverStreets` で、無壁舎の頂点の凸包（上から見た外形）を地理院の z16 タイルの街路の中心線（`roadLinesOfTile` の地上の線。都市高速とトンネルは除く）と比べ、中心線の点が凸包の中にあるか、辺と交わるものだけを持ち上げる。タイルは道路の層と同じキャッシュ（`gsiVectorTile`）から読む。読めないタイルの所は板にしない（前の形のまま）。

# 残り・確かめていないこと

- 柱は描かない（LOD1 に無い）。駅の上屋は高架の上にあるが、高架そのものは建物として無いので、上屋の板だけが宙に浮いて見える。
- 遠景（`createFarTiles`）は変えていない。粗い階層は区ごとの大きい建物だけで、無壁舎はほぼ入らない。
- 画面での確認は、マージして公開版に出てから（クラウドのコンテナからは PLATEAU・地理院に届かない）。
