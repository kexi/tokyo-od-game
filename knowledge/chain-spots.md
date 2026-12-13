---
type: Reference
title: コンビニ・コインパーキング・ガソリンスタンド（実在の場所に架空のチェーン）
description: OSM の関東抽出から 23 区内の大手コンビニ 3 社・タイムズの駐車場・ガソリンスタンドの位置を取り出し、ゲームでは架空のチェーン 8 つ（帯の色の組み合わせだけ似せた）として置いた方法。名前で振り分ける規則、同じ店の重なりの除き方、店の帯と窓を道路側の壁に掛ける・柱の看板・給油所の屋根と給油機の置き方、夜の光、当たり、出典、確かめ方と残る課題。
tags: [opendata, licensing, rendering, assets, roads]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T08:40:00Z }
verified:
  - { by: process:vitest, at: 2026-12-13T08:30:00Z }
sources:
  - id: osm
    resource: https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf（`.cache/osm` の取得分。データの時点は public/data/chainspots.json の generatedAt）
    title: OpenStreetMap 関東の抽出（ODbL 1.0、© OpenStreetMap contributors）
  - id: code
    resource: "scripts/chain-spots.ts・chainSpotArt.ts・textures/chain_spot_textures.py、src/world/chainSpotsData.ts・chainSpotsPlan.ts・chainSpots.ts、tests/chainSpots.test.ts"
    title: 実装とテスト
    author: claude-opus-5-5
---

# 何をしたか

実在の大手チェーンの店の場所に、ゲームの架空のチェーンの店先を置いた。[^code]

| 種類             | OSM の条件                                                                                | 架空のチェーン（id・名前・似せた色）                                                                                                                                                                  |
| ---------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| コンビニ         | `shop=convenience` で brand・name・operator にファミリーマート・ローソン・セブン-イレブン | `conv_green` まちかどマート（白地に緑と青の帯）・`conv_blue` あおぞらストア（青地に白）・`conv_stripe` ひだまりマート（白地に橙・緑・赤の帯）                                                         |
| コインパーキング | `amenity=parking` で タイムズ・Times・パーク24（`access=private`・地下・屋上を除く）      | `park_yellow` パークポケット（黄地に黒）                                                                                                                                                              |
| ガソリンスタンド | `amenity=fuel` 全部                                                                       | `fuel_red` ヒノデ石油（ENEOS と、ENEOS になったエッソ・モービル・ゼネラル）・`fuel_blue` ソラ石油（出光・apollostation・シェル）・`fuel_navy` ミナト石油（コスモ）・`fuel_plain` みどり石油（その他） |

- **実在の名前・ロゴは描かない**（AGENTS.md）。実在のチェーンからは帯の色の組み合わせだけを借りた。ユーザーの決定（2026-12-13、「架空の名前＋似た色の帯」）。
- 実在の名前を書くのは振り分けの規則（`scripts/chain-spots.ts` の `chainOf`）とテストの照合の一覧だけ。`public/data/chainspots.json` とゲームは架空の id だけを持つ。
- 架空の名前が実在のチェーン名（`tests/fixtures/signboards/real-chains.json` と、コンビニ・駐車場・石油の大手の名前）を含まないこと、[袖看板](signboards.md)の店名と重ならないことを `tests/chainSpots.test.ts` が確かめる。個人の店との一致は確かめていない。
- 看板の価格・料金も架空。

# データ（`just make-chain-spots`）

`scripts/chain-spots.ts` が `just fetch-regs` のキャッシュ（`.cache/osm/kanto-latest.osm.pbf`）を読み、`public/data/chainspots.json` と `chainspots.LICENSE.txt`（ODbL の表示）を書く。[^osm]

```json
{ "source": "…", "generatedAt": "<PBF の複製時刻>", "items": [[chain, lat, lon, outline|null], …] }
```

- 23 区の判定は `public/data/areas.json`（e-Stat の町丁境界）。目的地の一覧と同じ。
- 同じチェーンの物が 40 m 以内なら 1 軒（店の node と建物、駐車場の点と輪郭）。コンビニは node の位置（OSM で店の入口近くに置かれる）を採り、建物の輪郭は捨てる（店先は壁から探す）。駐車場とスタンドは輪郭を残す。
- 輪郭は点からの東・北の 10 cm 単位の整数。Douglas–Peucker 0.5 m で減らし、最大 32 角。20 m² 未満と 6,000 m² を超える物（街区の敷地ごと描かれたもの）は輪郭なし。
- 1 件 1 行で書く（作り直したときの差分が読める）。

# 置き方（`chainSpotsPlan.ts`、純関数）

道路網の入った後、カメラから 220 m 以内の場所を 1 フレーム 0.8 ms まで判定する（建物の当たりがある範囲）。最寄りの地上の道（地理院の幅員）から見る。

| 種類     | 置く物                                                                                                                                                                                                             | 置けないとき                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| コンビニ | 点の正面の道路側の壁に、地上 2.75 m から高さ 0.85 m・出幅 0.32 m の帯と、その下に明るい店内の見えるガラス面。幅は 10・8・6.5・5 m のうち、両端でも同じ壁の面（±0.6 m）がある最も広いもの。壁が帯の上端まで届くこと | 壁が無い・低い・狭いときは道の縁の内側に柱の看板（高さ 5.5 m）。縁に建物が迫っていれば置かない |
| 駐車場   | 輪郭の道路に最も近い所から 0.7 m 内側に、黄色い柱の看板（3.4 m、「P」と「空」）と精算機                                                                                                                            | 輪郭が無ければ道の縁の内側                                                                     |
| スタンド | 道に沿わせた屋根（下端 4.9 m、厚さ 1.1 m、輪郭の内側 1.5 m・最大 22 × 14 m・最小 8 × 6 m、道の縁から 2.5 m 奥）と柱 1〜4 本、給油の島と計量機 1〜2 組。屋根の先の道の縁に 7 m の価格の看板                         | 屋根の角が道の上か、PLATEAU の建物の下なら 0.7 倍で 1 回やり直し、だめなら看板だけ             |

- 柱・精算機・屋根の柱・島・計量機には当たり（`PROP_GROUPS` の箱）がある。ぶつかっても事故・物損の判定にはまだ数えない。
- 判定の結果は場所ごとに `built`（front・pole・canopy）か `skip`（no-street・no-ground・far・no-room・covered）。建物の壁が後から来たら（`Buildings.onWalls`）、壁に掛かっていない場所を判定し直す。

# 描き方（`chainSpots.ts`）

- 判定した全部を 1 つの BufferGeometry にまとめた 1 メッシュ（描画呼び出し 1 回）。箱の面ごとに位置・法線・UV・色・夜の光を持つ。カメラが 60 m 動くか、何かが変わったら詰め直す。描く距離は 700 m（スマホ 350 m）。
- 図柄は 1 枚の 2048 × 2048（`assets/chainspots/textures/chainspots.png`、`just make-chain-spot-textures`）。1 チェーン 1 段で、帯・2 本目の帯・柱の面・その下の板と、無地の部品が使う白い角。
- 夜は面と屋根の下が、外壁と同じ夜の係数（`facadeUniforms.uNight`）で光る。24 時間営業なので時刻では消さない。光の強さは 1.1（白地の帯が自分の字を消さないよう、袖看板と同じく 1.5 より下）。
- `?chainspots=off` で読み込みも配置もしない。画質の設定はまだ無い。

# 出典

出典画面に「コンビニ・コインパーキング・ガソリンスタンドの位置」の節（OSM・Geofabrik・ODbL の LICENSE.txt、店名と図柄は架空で実在の企業と関係ないこと）を ja / en / zh で足した。

# 確かめ方

- `pnpm exec vitest run tests/chainSpots.test.ts`（振り分け・重なり・輪郭・名前の照合・図柄の一覧の一致・置き方・面の向き）。
- 街での見た目は Mac で撮る（クラウドのコンテナからは地理院・PLATEAU が読めない）。

# 残る課題

- 実在の個人の店の名前との一致は確かめていない。
- コンビニの店先は点の正面の壁 1 枚だけ。角の店の 2 面目、入口の位置、駐車場のあるロードサイド店の建物の形は見ていない。
- 駐車場の白線・車止め・止まっている車は描いていない。
- 柱や屋根の柱にぶつかっても物損に数えない。
- 画質の設定、遠景の代役、影の距離の切り替えは無い。

[^osm]: OpenStreetMap 関東の抽出（ODbL 1.0、© OpenStreetMap contributors）

[^code]: 実装とテスト
