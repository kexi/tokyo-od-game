---
type: Reference
title: 無壁舎をデッキ・駅の上屋として描く
description: PLATEAU LOD1 の無壁舎を道路や高架の位置に応じて開ける。歩道の長い上屋は柱を補い、車道上では通過できる高さを確保する。
tags: [plateau, roads, rendering]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T09:00:00Z }
verified:
  - { by: process:headless-chrome-cdp, at: 2026-12-26T03:48:40Z }
sources:
  - id: marunouchi
    resource: .qa/views/tokyo-west/round-03/s11--p026.jpg、s01--p255.jpg、s11--p264.jpg
    title: 丸の内の駅舎から広場側の上屋を確認した記録
  - id: akiba-tile
    resource: 千代田区 LOD1 の葉タイル 13101_chiyoda-ku_pref_2025_citygml_1_op_bldg_3dtiles_13101_chiyoda-ku_lod1/data/data0.b3dm の batch table（bldg:class・bldg:usage・bldg:measuredHeight・_xmin〜_zmax）と、地理院ベクトルタイル experimental_bvmap 16/58212/25802 の road・building を、公開版を開いたブラウザで読んだ（2026-12-13）
    title: 秋葉原駅前の建物と道路
    author: claude-opus-5-5
  - id: tests
    resource: tests/openStructures.test.ts、tests/canopyRelief.test.ts
    title: テスト
    author: claude-opus-5-5
---

# 何が起きていたか

`?start=35.69954,139.77263`（秋葉原駅の電気街口の北）で、車が道の無い灰色の面の上に出て、道がふさがっていた。

- 地理院の道路は、秋葉原ダイビル（南）と UDX（北）の間を幅 25 m（Width 25、道路縁は南 −7 m〜北 13 m）で東西に通っている。[^akiba-tile]
- PLATEAU にはその上に `普通無壁舎`・用途 不明・計測高さ 8.7 m の建物（東西 21 m × 南北 93 m、ダイビルから UDX へ渡るデッキ）があり、LOD1 は地面から 8.7 m の箱として道路をまたいで立っていた。
- 同じタイルの無壁舎は 1,846 棟のうち 22 棟。総武線のホームの上屋（運輸倉庫施設、232 × 26 m・高さ 20 m）も地面からの長い壁になっていた。

# 初回の対応

`src/world/openStructures.ts`。近景のタイルを読み込んだとき（`BuildingFacadePlugin.processTileModel`、外壁の計算より前）に、`bldg:class` に「無壁舎」を含み、下を街路が通る（次の節）建物の頂点のうち、屋根の高さ − `OPEN_SLAB`（1 m、仮定）より下のものをその高さまで楕円体の上向きに持ち上げる。

- LOD1 の壁は地面から屋根までの 1 枚の四角なので、持ち上げても壁・屋根・底の閉じた箱のまま、薄くなるだけ。外壁の計算・ランドマークの切り抜きが読む ECEF の写し・三角形から作るコライダーは、どれも持ち上げた後の形を見る（車は下をくぐれる）。
- 板の下が 4.5 m（`CLEARANCE_HEIGHT`、構造令 第12条の建築限界）に満たない低い無壁舎（カーポート、ガソリンスタンドの上屋の一部）は変えない。下を車が通らず、膝の高さの板は当たるだけのため。
- 列は `readBuildingRecords`（`buildingRecords.ts`）が用途・階数と同じ表（b3dm の batch table か 3D Tiles 1.1 の property table）から読み、`open` として返す。batch table に触ってよいのはこの関数と `dropLoadRecords` だけ（`tests/loadRecords.test.ts`）。

# 下に街路があるものだけ（2026-12-13 の訂正）

最初の版（PR #270）は無壁舎を全部板にした。すると下に街路の無いもの、たとえば汐留・浜崎橋のランプの料金所の屋根（壁の無い 1 階建て）が、柱も高架も無い宙に浮いた板になった。LOD1 には柱が無いので、下を通る物が無い所では板は浮いて見えるだけになる。

当時は `openOverStreets` で、無壁舎の頂点の凸包（上から見た外形）を地理院の z16 タイルの街路の中心線（`roadLinesOfTile` の地上の線。都市高速とトンネルは除く）と比べ、中心線の点が凸包の中にあるか、辺と交わるものだけを持ち上げる。タイルは道路の層と同じキャッシュ（`gsiVectorTile`）から読む。読めないタイルの所は板にしない（前の形のまま）。

# 高架の上の駅の上屋はそのまま（2026-12-13 の 2 回目の訂正）

#277 の後、南千住駅（`?start=35.73163,139.79834`）で駅の上屋が宙に浮いた。PLATEAU の `普通無壁舎`・運輸倉庫施設（「南千住駅」、高さ 13 m、141 × 285 m の範囲。隣にも 15.3 m・4 階の無壁舎）で、下を街路が通るので板になっていた。実物は高架の上のホームの屋根だが、ゲームは鉄道の高架を描かないので、板だけが 12〜15 m の宙に浮く。

この時点では地理院の同じタイルの鉄道中心線のうち `ftCode` 2803（railState 橋・高架、1/2,500）が凸包を通る無壁舎は持ち上げない（LOD1 のまま、高架の代わりに地面から立つ箱）。秋葉原のデッキは高架の線が通らないので板のまま。総武線のホームの上屋（秋葉原）は箱に戻る（#270 の前と同じ）。高架の下を通る街路をふさぐ所が残るのは、高架を描くまでの課題。

# 高架と歩行者用の上屋を分ける（2026-12-26）

鉄道の高架を描くようになったので、街路または鉄道高架の上の屋根を開ける。モノレールの描画範囲外や線路が角をかすめるだけの建物は元の形を保つ。車道を含む凸包では、屋根に 1 m の厚みを持たせられなければ 0.38 m で試す。いずれも下に 4.5 m 取れない場合は変更しない。丸の内南側では約 5.2 m の屋根にこれを適用し、以前は地上階を隠していた壁が消えた。[^marunouchi]

歩行者用の候補は高精細の近景で支柱を描ける場合に限る。外形の頂点間の最大距離が 7 m 以上、高さが 2.8〜22 m の無壁舎を厚さ 0.38 m にする。`canopyRelief.ts` が元の高さを使って支柱と梁を補う。これらの寸法や支柱の位置は表現上の仮定で、遠景には適用しない。

[^marunouchi]: [東京駅周辺の検証](tokyo-camera-and-snow.md) の撮影記録。
