---
type: Reference
title: 千葉駅東口の駅前広場を街路の高さにそろえる（groundOverrides の行）
description: DEM5A が千葉駅東口のロータリーの西と北の縁と外房線の高架の下を 9〜10.8 m（デッキ・高架・駅の前面）に読み、広場に 4〜5 m の坂ができていた。参照写真では広場とバス乗り場は街路と同じ高さで平ら。groundOverrides.ts に広場を周りの街路の中央値 5.87 m にそろえる行を足した（けいさんの確認待ち）。建物の足の規則（building-feet.md）で、北の建物の壁が広場まで下り、下を道路が通るモノレールの駅は残る。
tags: [terrain, plateau]
status: draft
stale_after: 2027-06-19T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-20T05:00:00Z }
sources:
  - id: plaza
    resource: 千葉駅東口の描いた地面（DemStore の頂点を 0.0003° × 0.0004° の格子で読んだ表）と OSM（Overpass、way 187178216・204659198・1548525461・289213910・336139762・265042169 ほか、2026-12-19）、広場の東と南の縁の街路の上の画素の中央値、広場の道路に沿った描いた地面の勾配
    title: 千葉駅東口の地面と OSM
    author: claude-opus-5-5
  - id: survey
    resource: scripts/qa/building-feet.ts の .qa/building-feet/v2.json（千葉駅、行のある時）
    title: 千葉駅の件数
    author: claude-opus-5-5
  - id: shots
    resource: scripts/qa/views/building-feet.json の chiba-station・chiba-station-feet-off（.qa/views/building-feet の feet-before・feet-after・v2。写しは本体の .qa/chiba/feet-*.jpg）
    title: 前後の画面
    author: claude-opus-5-5
---

# 何が起きていたか

DEM5A（描いた地面）は JR 千葉駅・モノレールの千葉駅の下で 10.4〜10.8 m（台地の縁、西と北は本当に 10〜13 m の台地で、北東は総武本線の盛土）、東口のロータリーから東は 5.8〜6.0 m。その間、広場の西の縁（モノレールの駅の前）と北の縁（way 1548525461 の前）と外房線の高架の下が 9〜10.8 m に読まれ、ロータリーに幅 20〜40 m・4〜5 m の坂ができていた（前の画面 station-front-low）。参照写真では広場とバス乗り場は街路と同じ高さで平ら。[^plaza]

# 行（`src/world/groundOverrides.ts` chiba-station-east-plaza）

- 規則にしなかった理由（AGENTS.md は規則が先）: OSM にこの広場の面が無い（pedestrian の面 289213910 は地下街で layer −1、タクシー乗り場 336139762 は細い帯、place=square は北口）。駅前を周りの街路にそろえる規則は地域の全部の駅のまわりとビルドの DEM（`scripts/demTiles.ts`）を動かす。1 か所の根拠で全駅を動かさない。
- 輪: way 204659198（building=train_station・layer 3・名前なし。モノレールの千葉駅と見た）の中と北の建物（way 1548525461）の中を西と北の縁にし（5×5 中央値と 3×3 の平滑で段は縁の ±1 画素に留まり、建物の中に隠れる）、東は千葉駅前大通り、南はマインズ千葉と外房線の高架の下まで。
- 高さ: 広場の東と南の縁の街路の上の画素の中央値 5.87 m（ways 387956242・336139763・400100601・1239096557・143031569、5.82〜5.95 m）。
- 縁と道路: 西の縁は最初 140.11465 で、駅の東側を通る service（way 265042172）が縁の平滑に掛かり 6.6〜6.9 m、勾配 9.8 % のこぶになったので 140.11445〜140.11455 へ広げた。今は広場の道路（265042169・265042172・265042187・1239096558）の描いた地面の勾配は最大 0.3 %。輪の南西の外、高架の下を通る tertiary（way 336140689、35.6119, 140.1143）に 3.5 m のこぶ（勾配 29 %）があるが、輪の外で main からある（DEM5A が高架の交わりを地面に読んだもの）。直すなら別の行。
- 南西（外房線の高架の下）: 高架の床版は地表 + 8 m の規則で、下げた地面の上でも画面で垂れて見えない（plaza-viaduct-sw）。
- ビルドの DEM（`scripts/demTiles.ts` BuildDem）も同じ行を読むが、使うのは都市高速と道路の形の検査で、千葉駅のまわりに都市高速は無いので作り直すデータは無い。
- 決めた人: `coordinator session for けいさん, 2026-12-19 (plaza flat per reference photos)`。**けいさんの確認待ち。**

# 建物の足と合わせて

- 広場を下げただけ（`?feet=off`）だとモノレールの駅と北の建物が 3〜4 m 浮く（.qa/chiba/feet-override-only-*.jpg）。
- 北の建物（way 1548525461、35.6129, 140.1150、隙間 4.37 m、`FEET_HOLD` 4.5 m の 0.13 m 下。#361 を取り込んだ後は 4.02 m）は壁が広場まで下りる。
- モノレールの駅（35.6125, 140.1148、隙間 3.13 m）は、下を広場の道路の地理院の中心線が通るので、建物の足の街路の検査で残る（下に道路の開いた高架の駅として浮いたまま）。下ろすとロータリーの道路の上に壁が立つ。
- 千葉駅の半径 500 m の件数（行あり）: 1,392 棟のうち 264 棟を下ろし、隙間 0.18 / 0.43 / 4.37 m（p50 / p90 / 最大）、1 m 超 3・3 m 超 2、街路で残したもの 1（上のモノレールの駅）。#361 を取り込んだ後（merged.json）も 264 棟、最大 4.02 m、街路で残したもの 1。行の無い時は 264 棟、最大 1.10 m。[^survey]

# 画面[^shots]

- ref-station-east / station-front-low: 前は右（北）の建物へ向けて地面が 4 m ほど坂で上がっていた。後は広場が平らで、北の建物の壁が広場まで届く。station-front-low の右手前の坂は輪の北東の外（総武本線の操車場の盛土へ上がる所）で残る。
- plaza-viaduct-sw: 外房線の高架の下まで平ら、床版は水平。

# 残り

- けいさんの確認。
- 336140689 の高架の下のこぶ（輪の外）。

[^plaza]: 描いた地面の表と OSM（2026-12-19）。

[^survey]: scripts/qa/building-feet.ts の v2.json（2026-12-20）。

[^shots]: scripts/qa/views/building-feet.json の chiba-station の前後。
