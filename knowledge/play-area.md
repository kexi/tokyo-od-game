---
type: Reference
title: 遊べる範囲（23 区と千葉市中央区）と、地域ごとのデータの作り方
description: 遊べる範囲は src/geo/playArea.ts の PLAY_REGIONS（tokyo23・chiba-chuo）の 1 か所で決める。スタート・移動の可否は areas.json の町丁（e-Stat）で、箱は各パイプラインの抽出範囲と地図のパン範囲。データのスクリプトは --region <id> でその地域だけを作り、ほかの地域のタイルをバイト一致のまま残す（scripts/regionData.ts、meta.json の regions.<id>）。千葉県警の JARTIC は一方通行の座標の向きが警視庁と逆で、自動車道の規制速度に名前が付かない。
tags: [opendata, roads, traffic-law, licensing, testing]
status: draft
stale_after: 2027-06-19T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T10:40:00+09:00 }
verified:
  - { by: process:vitest, at: 2026-12-19T10:40:00+09:00 }
  - { by: process:tsc, at: 2026-12-19T10:40:00+09:00 }
  - { by: process:headless-chrome, at: 2026-12-19T10:30:00+09:00 }
sources:
  - id: estat12
    resource: https://www.e-stat.go.jp/gis/statmap-search/data?dlserveyId=A002005212020&code=12&coordSys=1&format=shape&downloadType=5&datum=2011
    title: e-Stat 国勢調査 令和2年 小地域境界 千葉県（CITY 101 = 千葉市中央区、陸の町丁 138）
  - id: jartic-chiba
    resource: https://www.jartic.or.jp/d/opendata/202612010000/typeD_chiba.zip（typeD 2026年10月、2026-12-01 公開）
    title: JARTIC 交通規制情報 千葉県（R12）
  - id: oneway-check
    resource: 使い捨ての照合スクリプト（千葉市中央区の箱の 一方通行 764 件を、OSM の oneway=yes / -1 の道の区間と 12 m 以内・平行（cos > 0.87）で突き合わせた）
    title: 千葉県警の一方通行の座標の向き
    author: claude-opus-5-5
  - id: qa
    resource: scripts/qa/views/chiba.json（just shoot-views chiba）と scripts/qa/drive.mjs --start 35.61047,140.1199
    title: ゲーム内の確かめ
    author: claude-opus-5-5
---

# 何をしたか

けいさんの依頼（2026-12-19）「千葉駅や千葉市中央区を実装」。23 区と同じように、千葉市中央区からスタートして走れるようにした。

- 範囲の定義は `src/geo/playArea.ts` の `PLAY_REGIONS` だけに書く。前は 23 区の箱（35.48–35.84, 139.55–139.93）が startPoint.ts・tileMap.ts・データのスクリプト 8 本に写されていた。
  - tokyo23: 23 区の箱（前と同じ値）。
  - chiba-chuo: 千葉市中央区の町丁の外接（35.5425–35.6290, 140.0816–140.1752）に約 1 km 足した 35.53–35.64, 140.07–140.19。[^estat12]
  - 両方を 1 つの箱で囲まない理由: 139.55〜140.19 の箱は浦安・市川・船橋・習志野を含み、どのパイプラインも 3 倍の範囲を読むことになる。
- スタート・移動ができるかは、今までどおり areas.json の町丁（`AreaIndex.lookup`）で決める。箱は areas.json が無いときの代わりと、パイプラインの抽出範囲、地図のパン範囲（`boxAround(0.03, 0.05)`：23 区だけの時の余白と同じ）。
- 区の名前は「千葉市中央区」。東京の「中央区」と名前で衝突させない（pavements.ts・wards.ts・ナビの表示が区名で引くため）。areas.json では 24 番目の区（index 23）。
- 千葉駅をスタートの駅に足した（`START_STATIONS`、OSM の JR 千葉駅のノード 35.613734, 140.112533）。駅の一覧の元の pois.json は都営交通の駅だけなので、ほかの地域の駅はここに書く。

# 23 区のデータを変えずに足す（--region）

データの層は取り込んだ時期がばらばら（信号・土地利用は 2026-10-03 の OSM 抽出、roadlanes は 11-10、規制は JARTIC 2026年08月）。新しい抽出で全部を作り直すと、千葉を足すだけの PR で 23 区の全タイルが動く。

そこで、データのスクリプトに `--region <id>` を足した（`scripts/regionData.ts`）。

- まとめて掛けるレシピ: `just make-region-data chiba-chuo`（regulations → landuse → chain-spots → destinations → station-plazas → level-crossings → guide-signs → far-roads）。字や車線の版が増えたら `just make-guide-fonts` と `just rebuild-sign-assets`。
- `--region` 無し: 全地域を作り、前と同じようにフォルダーを書き直す。JARTIC は地域ごとの県のファイル（tokyo23 は R13、chiba-chuo は R12）を、その地域の箱の中だけ読む。regs/meta.json の `regions` にほかの地域の版も書く（出典の千葉県分の行はこれを読む）。
- `--region chiba-chuo`: その地域だけを作る。`--region` の後に地域が無いと止まる（全地域の作り直しにならないように）。
  - タイルがどの地域のものかは、タイルの中心にいちばん近い箱で決める（`tileRegion`。境は東経 140.0° あたり）。記録で決めないので、`--region` 無しで作り直したフォルダーにも後から足せる。
  - フォルダーのその地域のタイルを消して新しいタイルを書き、`tiles` は「ほかの地域のタイル（順番そのまま）＋その地域のタイル」にする。新しいタイルのうちほかの地域の箱に近いもの（23 区の方へ延びる長い規制の線・公園）は書かない（`leftOut`）。抽出の時刻・JARTIC の月は `regions.<id>` に残す。ゲームは `tiles` だけを読む（src/world/regulations.ts）。
  - 1 ファイルの一覧（police.json・places.json・destinations.json・chainspots.json・guide-places.json・station-plazas.json）は、その地域の箱の中の行を入れ替え、ほかの行の中身は残す。新しい行も箱の中のものだけを足す（police.json の 府中・江東・鮫洲の試験場は箱の外なので、千葉の回で二重にならない）。並びを保つ一覧（destinations.json・chainspots.json）は全体を並べ直すので、千葉の行が間に入り 23 区の行の番号はずれる（番号はどこにも保存されていない）。guide-places.json では千葉の箱の中にある「千葉」の行が末尾へ移る。
  - `tests/regionData.test.ts`: 2 回掛けても同じ、作り直したフォルダーへの追加、箱に近い方への割り振り、引数。
- 対応したスクリプト: regulations.ts（regs・signals・junctions・footbridges・turnlanes・roadlanes・police.json・places.json）、landuse.ts、chain-spots.ts、destinations.ts、station-plazas.ts（station-plazas.json、2026-12-20 に足した）、guide-signs.ts（routes・guide-places.json・字形の charset.txt は前の文字に足す）。far-roads.ts は routes・roadlanes の全タイルから作るので、そのまま掛け直した（前の 915 本は全部そのまま、56 本が増えた）。
- 確かめ: `git status public/data` で 23 区のタイルの変更が 0（変わったのは meta.json と LICENSE.txt の文言だけ）。police.json・places.json・farlights/roads.json は前の行が先頭からそのまま並ぶ（police.json の stations 60 → 63 など）。areas.json は東京都の町丁 3,149 件がバイト一致、geoid.json は東京の格子点の値が一致（格子を東へ 140.25° まで延長、15 → 21 列）。

## 23 区だけで決めるもの

- 都市高速の範囲（scripts/expressway.ts・expresswayDistrictSizes.ts、src/expressway/scope.ts の「23 区の上」）は `tokyo23Only(areas.json)` で 23 区の町丁だけを見る。千葉の町丁を入れると、次の作り直しで京葉道路が範囲に入る。
- POI（東京都オープンデータ・都営交通の駅）、都道の街路樹、料金所、昼間人口は 23 区だけ。昼間人口の表は東京都のものなので、千葉の町丁は常住人口の密度を昼にも使う（`addDaytimeDensity` がほかの地域の区（`isOtherRegionWard`）を飛ばす）。
- 案内標識の 23 区の表示地名（MLIT の一覧）・区役所は 23 区の町丁で探す（千葉の「栄町」などを拾わない）。JR の駅（一般地）は全地域の町丁で探す。

# 千葉県警の JARTIC は警視庁と書き方が違う

千葉県のファイルは R12（typeD 2026年10月、2026-12-01 公開）。[^jartic-chiba]

## 一方通行の座標は「進行してよい向き」に並んでいる

警視庁の一方通行（11）は座標が禁止方向に並ぶ（98 %、[交通規制](traffic-regulations.md)）。千葉県警は逆だった。千葉市中央区の箱の 764 件のうち、12 m 以内に平行な OSM の一方通行がある 523 件で、座標をそのまま進行方向と見ると 466 件（89 %）が OSM と同じ向き、57 件が逆。240 件は近くに OSM の一方通行が無く、1 件は 1 点だけで比べられない。[^oneway-check]

向きは列 `指定・禁止方向の別コード` が 1 件ずつ言っている（1 = 座標が禁止方向、2 = 指定方向）。typeD 2026年10月で、警視庁の 23 区の箱の 16,199 件は全部 1、千葉県警の千葉市中央区の箱の 764 件は全部 2 だった（レビューで指摘され、両方の CSV で数え直した）。`scripts/regulations.ts` はこの列で反転を決め、列が空のときだけ `JARTIC_TARGETS` の県ごとの `onewayOrder`（警視庁 `against`、千葉県警 `along`）を使う。89 % は警視庁の 98 % より低い。逆の 57 件が千葉の規制の誤りか、並走する一方通行（京葉道路の側道など）への照合違いか、OSM の誤りかは見ていない（逆向きの道では誤った逆走の違反・自動運転の誤進入になりうる）。

## 自動車道の最高速度に「自動車道」と付かない

警視庁は首都高の規制速度を「最高速度（自動車道）」と名付けるので、名前で外していた（高架の中心線の真下の一般道に移らないため）。千葉県警の名前は全部「最高速度(区間)」で、京葉道路の 80 km/h も同じ名前。そこで千葉県警のファイルだけ、60 km/h を超える規制も自動車道と見て外す（`JARTIC_TARGETS.expresswayAbove`、警視庁は null で名前だけ）。千葉の箱で外れたのは 80 km/h の 5 件。ファイルの `道路種別コード`・`路線名` は両県とも空で、ほかに手がかりは無い。なお警視庁のファイルの 23 区の箱でも 60 km/h 超の 17 件は全部「自動車道」の名前付き。60 km/h 以下の自動車道の規制（ランプなど）は千葉では外せていない（警視庁には名前付きで 302 件ある）。OSM の motorway に沿う速度の規制を外す規則が候補。

## 千葉の箱で使った規制の数

一方通行 764、最高速度（区間）493・（区域）18、一時停止 3,250、駐車禁止 1,680、指定方向外進行禁止 272、車両通行帯 992、進行方向別通行区分 948 など。タイルは 106 枚（線が 23 区の方へ延びて東経 140.0° より西に掛かった 10 枚は書かない）で、千葉の箱の外の周りの列も含む。

# ゲーム内の確かめ

- 千葉駅から始めると、HUD が「千葉市中央区 弁天一丁目」、建物（PLATEAU LOD1 千葉県）、道路、交通が出る。新しいエラー 0（`just show-errors`、アメダスの取得失敗だけ）。[^qa]
- 千葉駅前大通り（35.61047, 140.1199）: 規制速度 40 km/h（標識）、信号 2 基、指定方向外進行禁止・一方通行・駐車禁止の標識、自動運転が走る。
- スタート画面の地図に千葉市中央区の外周が出て、「千葉駅」で検索できる。駅の一覧に「千葉市中央区」の組。
- 視点表 `scripts/qa/views/chiba.json`（`just shoot-views chiba`）: 千葉駅東口、千葉駅前大通り、妙見通り、亥鼻、千葉港、京成千葉線の踏切（開いた時と遮断中）を昼と夜で。踏切の視点は前は目が 70 m 離れた建物の陰だったので、2026-12-20 に道路の上 28 m 手前へ移した（[踏切](level-crossings.md)）。

# 足りないもの（この時点）

- 千葉港（中央港）で、PLATEAU の無壁舎が板になって宙に浮く（下を地理院の街路が通るため。open-structures.md の南千住と同じ形）。
- 千葉ポートタワーは描いていない。千葉都市モノレールは懸垂式のスタイルで描くようにした（2026-12-19、[鉄道の高架](rail-viaducts.md)「千葉都市モノレール（懸垂式）」）。踏切は 2026-12-20 に両地域の規則として足した（[踏切](level-crossings.md)、千葉市中央区の箱 49 か所・京成千葉線を含む）。
- 都市高速（京葉道路・東関東道）の床版は 23 区だけ。地理院の高速道路の中心線はほかの 23 区外の高速と同じ扱い（src/world/roadClass.ts）で、千葉での見え方は確かめていない。
- 東京の範囲だけのデータ: 都営バス、都道の街路樹、東京都オープンデータのスポット、昼間人口、水位、PLATEAU 道路モデル（12101 千葉市の tran は未確認で pavements.ts に足していない）。
- 法令の名前（東京都道路交通規則・東京都環境確保条例）、タクシー運賃（特別区・武三地区）、案内標識の「都道」の言い方、千葉県の表示地名（MLIT の一覧の千葉県分）は東京のまま。
- 行先の矢印が横断歩道の上に描かれる所がある（妙見通り）。23 区でも起きるかは見ていない。
- 東京のままの表示: SNS の投稿（social.ts の区の一覧に千葉市中央区が無く、英語・中国語でも区名が日本語のまま、「都内」の投稿も出る）、反則切符の「東京都内一般道路」「東京都」・警視庁の名義（ticketForm.ts）、天気（東京のアメダス）、ナビの TV の天気「いまの23区」（地図は 23 区だけを描く）、HUD の「都営バス n 台 運行中」。
- おまかせの目的地は東京都オープンデータのスポットから選ぶので、千葉では出ない（ナビの目的地の一覧 destinations.json には千葉の駅・名所 71 件がある）。

[^estat12]: e-Stat 千葉県

[^jartic-chiba]: JARTIC 千葉県

[^oneway-check]: 千葉県警の一方通行の座標の向き

[^qa]: ゲーム内の確かめ
