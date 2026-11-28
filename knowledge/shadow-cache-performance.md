---
type: Reference
title: "影の材質を元の材質ごとに持ち、three の共有の上書きを毎描画切り替えない（性能 PR #5 の作り直し）"
description: "three は影を落とす物を全部 1 つの共有の上書きの材質で描き、切り抜き（alphaTest）と不透明の物が交互にその alphaTest や side を書き換えるので、上書きの version が描くたびに変わり、影の描画物ごとに getMaterialCacheKey を毎フレーム計算し直していた。StableShadowNode は、元の材質ごとに three の影の材質の写しを持つ（元の材質と一緒に捨てる）。main（cd52cbb）と枝（affc031）を交互に 4 往復した帰属で、1 回のワープの中の getMaterialCacheKey は新地域 804〜895 → 7〜15 ms、連続ワープ 41〜58 → 4〜16 ms（8 組とも同じ向き）。夜雨の通常プレイでは 1 フレーム 3.5〜3.9 → 0.0 ms。影の画素は 2 回目の走りで両 backend とも旧処理と一致（1 回目は WebGPU の 1 組だけ違い、繰り返さなかった）。東京駅 far のメモリは前後 2 本ずつ同じ（77 / 514 MB）。10 月の旧 PR #5 の数値は引き継がない。"
tags: [rendering, testing]
status: draft
stale_after: 2027-05-01T00:00:00Z
generated: { by: claude-opus-5-5/1m, at: 2026-11-28T17:50:00Z }
verified:
  - { by: process:vitest, at: 2026-11-28T17:50:00Z }
  - { by: process:headless-chrome, at: 2026-11-28T17:28:00Z }
sources:
  - id: warp
    resource: "scripts/qa/frame-attribution.ts（just measure-frame-attribution、#143 の版）を、main cd52cbb（作業木 perf-r2-main、clean）とこの枝 affc031（origin/main cd52cbb を merge した物）で、M B M B … と交互に 4 往復・8 本（p5-main-1〜4・p5-branch-1〜4、2026-11-28 17:11〜17:24Z、1 本ずつ鍵）。どの走りも作業木の外の with-server.sh v4 の確かめが通り（HEAD・配る物が clean・待ち受け・label・走りの間のセッションの build）、report の served も初めと終わりで同じ。夜雨の新地域ワープと連続ワープ。結果は作業木 perf-r2 の .qa/frame-attribution/p5-*/report.json"
    title: ワープの帰属（交互 4 往復）
    author: claude-opus-5-5/1m
  - id: live
    resource: "scripts/qa/shadow-parity.mjs の QA_LIVE=1（just measure-shadow-cache）を affc031 で 1 本（p5-live、17:09〜17:11Z）。夜雨の東京駅で 30 秒走った後、同じページで旧（StableShadowNode.materialFor が three の共有の上書きを返す＝この node が無いときの描き方）と新を 8 秒ずつ A B B A B A A B と切り替え、RenderObject.getMaterialCacheKey の時間と回数、フレームを数えた。結果は作業木の .qa/perf/2026-11-28T17-09-28-458Z-shadow-cache/report.json"
    title: 通常プレイの交互
    author: claude-opus-5-5/1m
  - id: parity
    resource: "scripts/qa/shadow-parity.mjs（固定の場面）を 2 本: p5-parity（affc031、17:09Z、WebGPU の 3 組目で不一致、そこで止まった）と、全部の組と旧どうしを記録するように直した p5-parity-2（134cb04、src は affc031 と同じ、17:28Z）。どちらも with-server.sh v4（EXPECT_SESSION=0）で、p5-parity-2 は report の served も 134cb04@0.1.0。結果は作業木の .qa/perf/shadow-parity/report.json（2 本目で上書き）と .qa/perf-r2/p5-parity.log（1 本目の不一致の値）"
    title: 画素の一致
    author: claude-opus-5-5/1m
  - id: memory
    resource: "scripts/qa/memory-tiles.ts（just measure-tile-memory、東京駅 far）を、走りの中でその木から束ねた QA の版（with-server.sh v4 の SERVE=preview）で、main・枝・main・枝の 4 本（p5-mem-*、17:24〜17:27Z）"
    title: メモリ
    author: claude-opus-5-5/1m
  - id: tests
    resource: tests/stableShadow.test.ts（元の材質ごとの上書きの version、元の材質の破棄で上書きも捨てること、コールバック、資源の破棄）
    title: 単体テスト
    author: claude-opus-5-5/1m
---

# 何を変えたか

three r186 の影のパスは、影を落とす物を、ライトごとに 1 つの上書きの材質（isShadowPassMaterial）で描く。描く前に、元の材質の alphaTest・side・positionNode などを上書きに写すので、切り抜きの物と不透明の物が交互に描かれると上書きの version が毎回変わり、影の描画物ごとに getMaterialCacheKey を計算し直していた。

`src/render/stableShadow.ts` の StableShadowNode は ShadowNode を継ぎ、影の描画の関数を包んで、元の材質ごとに three の影の材質の写し（isShadowPassMaterial を持つ）を渡す。写しは元の材質の dispose で一緒に捨てる（three が同じイベントで描画物を外すので、捨てるのは microtask に遅らせる）。`src/world/environment.ts` が太陽に付ける。[^tests]

# 計測

測った版はすべて、作業木の外の with-server.sh v4 で、望む commit・配る物が clean・待ち受けが自分の vite・label・走りの間のセッションの build を確かめた。

## ワープ（交互 4 往復）

|                                                                      | 1                           | 2                         | 3                           | 4                                |
| -------------------------------------------------------------------- | --------------------------- | ------------------------- | --------------------------- | -------------------------------- |
| 新地域: getMaterialCacheKey（50 ms 超のフレームの中の合計）main → 枝 | 889 → 14                    | 895 → 7                   | 804 → 15                    | 864 → 11 ms                      |
| 新地域: 影の描画（同）                                               | 3,264 → 1,298               | 3,248 → 1,308             | 2,977 → 1,227               | 3,128 → 1,305 ms                 |
| 新地域: 50 ms 超のフレームの数                                       | 126 → 46                    | 115 → 50                  | 114 → 44                    | 120 → 48                         |
| 連続ワープ: getMaterialCacheKey                                      | 52 → 6                      | 51 → 16                   | 58 → 4                      | 41 → 12 ms                       |
| 最長フレーム（新地域 / 連続ワープ）                                  | 466.6 / 500 → 466.7 / 533.3 | 466.7 / 500 → 450 / 533.3 | 449.9 / 500.1 → 466.6 / 500 | 450.1 / 516.6 → 466.6 / 516.6 ms |

[^warp]

- 狙った値（1 回のワープの中の getMaterialCacheKey）: 新地域 −98〜−99 %（−787〜−888 ms）、連続ワープ −60〜−93 %（−35〜−54 ms）。8 組とも同じ向き。計画のマージ前の条件（ワープ 1 回、20 % 以上、1 ms 以上、4 往復とも同じ向き）を満たす。
- 新地域では、影の描画全体も約 6 割減り、50 ms 超のフレームが 114〜126 → 44〜50 になった。
- 最長フレームは変わらない（450〜533 ms）。最長は外壁の影の組み立て（#9、#140）で、この変更の範囲ではない。

## 通常プレイ（夜雨、同じページで A B B A B A A B）

|                                   | A（旧）                      | B（新）                        |
| --------------------------------- | ---------------------------- | ------------------------------ |
| getMaterialCacheKey の 1 フレーム | 3.54〜3.85 ms（501〜543 回） | 0.000〜0.003 ms（0.1〜0.2 回） |
| 8 秒のフレームの数                | 306〜322                     | 374〜406                       |

[^live]

- 4 組とも B が少ない。上書きの写しは 220 個（元の材質の数）。

## 画素の一致（固定の場面）

[^parity]

- 2 本目（p5-parity-2）: WebGPU・WebGL2 とも、最初・動かした後・材質の差し替えの後の 3 組で差 0。差し替えの後の旧と新、旧どうしも差 0。影の有無で 1,860 値、動かして 10,680 値変わることも確かめた。
- **1 本目（p5-parity）の不一致**: WebGPU で、材質を差し替えた後の旧（最初から動かした場面）と新が 942 値違った（差の最大 172 = 影の有無の差の最大と同じ）。ページは最初の不一致で止まる作りで、WebGL2 と旧どうしは見ていなかった。同じ版（src は同じ）で全部を記録する形にした 2 本目では、どの組も差 0 で、繰り返さなかった。旧のコードの中でも、同じはずの 2 枚（描いてから動かした物と、最初から動かした物）が両 backend で 1,230 値違う（nativeRefreshDifference、2 本目）ので、影の更新が描き方の時間に依って揺れる、もとからの癖と読む（#140 の parity の WebGPU の差と同じ種類）。新だけの不具合とは見ないが、1 回だけ出た理由は確かめていない。

## メモリ（東京駅 far、QA の版、前・後・前・後）

| 走り   | GC 後のヒープ | 配列の実体 | 近景のタイル / 印 |
| ------ | ------------- | ---------- | ----------------- |
| main 1 | 77 MB         | 514 MB     | 415 / 3206285013  |
| 枝 1   | 77 MB         | 514 MB     | 415 / 3206285013  |
| main 2 | 77 MB         | 514 MB     | 415 / 3206285013  |
| 枝 2   | 77 MB         | 514 MB     | 415 / 3206285013  |

[^memory]

- 上書きの写しで、メモリは増えていない（1 MB の刻みで同じ）。perf-baseline.md の線（ヒープ 82 MB 以上・配列の実体 525 MB 以上で増えた）の下。

# 確かめていないこと

- 1 本目の parity の不一致が 1 回だけ出た理由。
- 影の質の主観の見え方（ゲームの街並み）。
- 長い走りでの写しの数の増え方（元の材質が増えるたびに 1 つ。捨てるのは元の材質の dispose に従う）。
