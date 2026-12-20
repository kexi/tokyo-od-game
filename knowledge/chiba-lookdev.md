---
type: Reference
title: 千葉市中央区を写真に寄せる（参照写真と見比べる視点表のループ）
description: 千葉の視点表 scripts/qa/views/chiba.json に参照写真（Wikimedia Commons、見比べ専用）と同じ位置の視点を置き、3 周撮って直した記録。駅ビルが板になって浮く（モノレールの高架 2813、角を通るだけの建物）、千葉港の建物が浮く（DEM5A の無い所を DEM5B で埋める）、撮影の影の範囲、晴れの雲、屋根の明るさ、ポートタワーとモノレールの追加。残りは太陽と天空光の釣り合い（決めごとの変更）、夜の足元、駅前広場の段差、歩道と中央分離帯。
tags: [rendering, terrain, plateau, testing]
status: draft
stale_after: 2027-06-19T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T13:00:00+09:00 }
verified:
  - { by: process:headless-chrome, at: 2026-12-19T12:50:00+09:00 }
  - { by: process:vitest, at: 2026-12-19T12:55:00+09:00 }
sources:
  - id: refs
    resource: Wikimedia Commons の写真 12 枚（.qa/chiba/refs/SOURCES.md に File ページ・ライセンス・作者。配布しない）
    title: 参照写真
  - id: rounds
    resource: .qa/views/chiba/round-01〜03（各 26 コマ）と .qa/reviews/chiba/round-01〜03.jsonl、just check-convergence chiba
    title: 視点表の撮影とレビュー
    author: claude-opus-5-5
  - id: render-review
    resource: 描画の見立て（Fable のサブエージェント、round-01 のコマと写真の明るさ・色の比を測った。読み取りだけ）
    title: 描画基盤の見立て
    author: claude-fable
  - id: dem
    resource: 地理院 dem5a_png・dem5b_png（z15）と dem_png（z14）を 千葉港 35.6043,140.1005 などで読んだ値（2026-12-19）
    title: 千葉港の標高
---

# 何をしたか

けいさん「plz 千葉もフォトりある」（2026-12-19）。[遊べる範囲](play-area.md)に足した千葉市中央区を、参照写真と見比べながら直した。

- 視点表 `scripts/qa/views/chiba.json`（`just shoot-views chiba`）。昼と夜。参照写真を撮った位置・向きで撮る `ref-*`（千葉駅東口・千葉駅前大通り・富士見本通り・千葉城の上・ポートパーク）を足した。[^refs]
- 3 周撮り、各周のレビューを `.qa/reviews/chiba/round-NN.jsonl` に書いた。3 周目の後の判定は continue（静穏 1 周、open の Warning 5）。[^rounds]

# 直したもの

| 見つけたこと                                          | 原因                                                                                                             | 直し                                                                                                                                                        |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 千葉駅のビルが消え、板が宙に浮く                      | 無壁舎を板にする規則が、千葉都市モノレールの高架（地理院 ftCode 2813、特殊鉄道の橋・高架）を高架と見ていなかった | 2813 を別に読む（`Ways.monorails`）。描いたモノレールが沿う駅の屋根は板、ほかは箱のまま（下）                                                               |
| 千葉港で建物が 3〜10 m 浮く                           | 港に DEM5A が無く、地面が DEM10B（0.4 m）や岸から運んだ高さ。DEM5B は 3.79 m[^dem]                               | DEM5A の 2 つの版が空の所を DEM5B で埋める（`demData.ts fillBlanks` の photo、ゲームと `scripts/demTiles.ts` の両方）。DEM5B は水を空けるので、値があれば陸 |
| 視点表のコマに地面の影が無い                          | 太陽の影は車の周り ±140 m の箱だけ。カメラが 300 m 離れると影が 0[^render-review]                                | カメラを置いている間は箱をカメラに合わせる（main.ts）                                                                                                       |
| 晴れの空に大きなぼけた雲                              | cloudCoverage 0.35                                                                                               | 0.15                                                                                                                                                        |
| 陸屋根が白壁並みに明るい                              | 線形 0.46〜0.58                                                                                                  | 0.24〜0.40（`facade.ts ROOF_DARK・ROOF_LIGHT`）                                                                                                             |
| ポートタワーが無い                                    | —                                                                                                                | [千葉ポートタワー](chiba-port-tower-blender.md)                                                                                                             |
| モノレールが無い                                      | —                                                                                                                | [鉄道の高架](rail-viaducts.md) の懸垂式の様式                                                                                                               |
| モノレールを描いた後、JR の駅ビルがまた板になって浮く | モノレールが建物の角を通るだけでも板にしていた                                                                   | 線が無壁舎の径の半分以上沿う時だけ駅の屋根とする（`MONORAIL_ROOF_SHARE` 0.5、仮定）                                                                         |

東京にも効くもの: 雲が減る、屋根が暗くなる、DEM5A の空白の陸に DEM5B（23 区の陸は DEM5A が覆うので、変わる所は見つけていない）。

# 残っているもの（open）

- **太陽と天空光の釣り合い**（Warning）: 日なたと影の比が 1.5〜1.65（写真は 2〜5）、路面が暗く青い。半球光と空の環境光の二重計上の疑い（`program.ts`、`skyLight.ts` の太陽 2.85・hemi 1.5・envIntensity 0.42）。案は太陽 ×1.6〜1.8・天空 ×0.5。`tests/skyLight.test.ts` と [空の光とブルーム](sky-light-and-bloom.md) の決めごとを変えるので、けいさんの判断を待つ。[^render-review]
- **夜の足元**（Warning）: 灯の無い壁と道路以外の地面が真っ黒で、窓だけ浮く。[街灯と濡れた路面](street-lighting-and-wet-roads.md) の残課題と同じ。 **2026-12-19 追記**: 壁の足元（高さで減る、店で多い）と地形の舗装に街灯の平均の光を足した（[街灯と濡れた路面](street-lighting-and-wet-roads.md)「壁の足元と道路以外の地面」）。店の前の歩道と駅の入口の灯は残る。 **2026-12-20 追記**: 駅前広場の地面・壁・1 階の灯りを広場の照度まで持ち上げた（[街灯と濡れた路面](street-lighting-and-wet-roads.md)「駅前広場の光」）。駅ビルのカーテンウォールは暗いまま。
- **駅前広場の段差**（Warning）: DEM5A は駅一帯 10.5 m・東の広場 5.5 m。北西の自転車駐車場の OSM の標高が 10.2 m（地理院の基盤地図）なので台地の縁かもしれず、データの誤りと決められない。地面の上書き（groundOverrides.ts）は決定の表なので、けいさんの判断を待つ。
- **歩道と中央分離帯**（Warning）: PLATEAU 千葉市の道路は LOD1 だけで歩道部が無い。千葉駅前大通りが建物から建物までのアスファルトに見える。
- **夜の店の明かり・看板**（Warning）、駅ビルの外観、モノレールの寸法（写真からの仮定）、ポートパークの地面の色（Info）。 **2026-12-20 追記**: 駅ビルの外観は [駅ビルの外壁](station-facade.md) の規則で、JR 千葉駅（業務施設）、モノレール千葉駅（運輸倉庫施設、名前なし）、その南西の板にならない 100 × 123 m の無壁舎をガラスの帯・看板帯・コンコースの様式にした。形（LOD1 の箱）と東口の庇・デッキは残る。

[^refs]: 参照写真

[^rounds]: 視点表の撮影とレビュー

[^render-review]: 描画基盤の見立て

[^dem]: 千葉港の標高
