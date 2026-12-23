---
type: Metric
title: Web 版の道路計算を Mac の JavaScriptCore で動かした比較
description: computeRoadNetwork と planMarkings を 1 ファイルにまとめ、Mac 版の City と同じ保存タイルで 5 か所を比べた。中心線のずれは中央値 0.05〜0.17 m。JIT の権限（allow-jit）が無いと 1 回 5〜8 秒、有ると 0.5〜1.1 秒、C++ の道路の段は 0.06〜0.19 秒。アプリには入れていない。
tags: [roads, plateau, testing]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude, at: 2026-12-23T10:40:00Z }
verified:
  - { by: "process:shared-roads-five-places-jit-10-warm-runs", at: 2026-12-23T10:13:00Z }
  - { by: "process:shared-roads-five-places-no-jit-same-result", at: 2026-12-23T10:18:00Z }
  - { by: "process:native-line-rule-against-scene-mesh-within-1-percent", at: 2026-12-23T10:20:00Z }
  - { by: "process:just-test-mac-27-of-27", at: 2026-12-23T10:33:00Z }
sources:
  - id: tool
    resource: ../native/tools/SharedRoads.cpp, ../scripts/sharedRoads/entry.ts, ../scripts/sharedRoads/build.ts, ../scripts/sharedRoads/compare.py
    title: 開発用ツール（just compare-shared-roads）
  - id: results
    resource: ../.qa/shared-roads/results.md, ../.qa/shared-roads/compare.json
    title: 全部の表・図・残す必要があるものの一覧（ローカル保存・git 管理外）
---

# わかったこと

- **動く。** Web 版の計算は `import.meta` を定数に置き換え、`performance.now` を渡すだけで、素の JSContext で動く（まとめたファイル 0.81 MB）。JIT の有無で結果は 5 か所とも同じ。
- **JIT は権限で決まる。** `com.apple.security.cs.allow-jit` を付けて署名しないと、hardened runtime でなくてもインタプリタだけになり、約 10 倍遅い。今のアプリの署名には無い。
- **位置はほぼ同じ、曲がりと白線が違う。** 交差点以外の 10〜60° の折れは、Web 版 0〜8 か所に対し Mac 版 51〜320 か所。外側線の有無は、道の長さの 9 %（高円寺）〜51 %（昭和通り）で違う。
- **Web 版の結果に無いもの**: アンダーパスの高さ、GSI の階層 1 以上の橋、地図タイルの無い所の道、9 枚の外側の道、道の高さ。

| 場所     | ずれの中央値 / 90% | 幅の差 0.5 m 超 | JIT あり 初回 / 以降 | JIT なし 以降 | C++（同じ 9 枚） |
| -------- | ------------------ | --------------- | -------------------- | ------------- | ---------------- |
| 丸の内   | 0.17 / 0.98 m      | 25.8 %          | 536 / 453 ms         | 4,847 ms      | 186 ms           |
| 銀座     | 0.12 / 0.76 m      | 15.6 %          | 913 / 797 ms         | 7,717 ms      | 183 ms           |
| 高円寺   | 0.08 / 0.49 m      | 1.0 %           | 998 / 822 ms         | 8,144 ms      | 103 ms           |
| 千葉駅   | 0.13 / 0.75 m      | 0.3 %           | 791 / 700 ms         | 7,037 ms      | 59 ms            |
| 昭和通り | 0.09 / 0.59 m      | 12.0 %          | 1,052 / 934 ms       | 8,393 ms      | 175 ms           |

# Web 版の側で見つかった誤り

- 地理院の線がタイルの縁で二重になる（既知、[道路モデル](road-model.md)）。5 か所の 700 m 以内で 1.2〜3.3 km、道の約 6 %。
- 行幸通りの上下の車道（OSM では 4 車線の一方通行 2 本）が、それぞれ対面 1 + 1 になる。向きに JARTIC の一方通行しか使わないため。

# 限界

- 差し替えた状態では走らせていない。停止線・横断歩道・矢印は比べていない。
- 誤りの判定は GSI・OSM・JARTIC のデータとの比較で、写真とは照らしていない。
