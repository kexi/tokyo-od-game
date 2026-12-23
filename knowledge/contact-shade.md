---
type: Reference
title: 隙間の陰（車の下・壁ぎわの環境遮蔽）
description: 近くの物どうしが遮り合う空の光を、街の全画面パス（contactShade.ts）で引く設計。深度だけから GTAO で求める理由、日なたの分を残す式と 4.9 倍の合わせ方、画面の縁の扱い、画質の段、まだ測っていないこと。
tags: [rendering, testing]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-6, at: 2026-12-23T10:30:00Z }
verified:
  - { by: "process:vitest", at: 2026-12-23T10:30:00Z }
  - { by: "process:check-webgpu", at: 2026-12-23T10:30:00Z }
sources:
  - id: unit
    resource: tests/contactShade.test.ts（日なたの分を残す式、冬の昼の比、動く条件）
    title: 純粋関数のテスト
    author: claude-opus-5-6
  - id: gpu
    resource: scripts/qa/webgpu.mjs の checkContactShade（`just check-webgpu`）。クラウドのコンテナの Chrome（SwiftShader の WebGPU）で、壁ぎわの床に届く空の光の割合を 1 サンプルと 4 サンプルで読んだ
    title: GPU の数値
    author: claude-opus-5-6
  - id: gtao
    resource: "Jiménez et al. 2016, Practical Realtime Strategies for Accurate Indirect Occlusion"
    title: GTAO の式
    author: Jiménez et al.
---

# 隙間の陰

街の素材は、どこにあっても空の光を全部受ける。そのため車の下や壁の足元が明るく、物が浮いて見えた。[日なたと影の釣り合い](chiba-lookdev.md)でも「ゲームの環境光は遮蔽を持たない」と書いていた所で、AGENTS.md の「画質の目標」の AO に当たる。

## 仕組み

街のパスの先頭（空気・ブルームより前）で、深度だけから求める。

1. 画面の半分の大きさで、画素ごとに場所と面の向きを深度から読む。
2. 半径 1.6 m（`RADIUS`）の内にある物の高さを数方向に探し、残った空の割合を面の向きで重み付けして積分する（GTAO）。[^gtao]
3. 方向を 4 × 4 画素の模様でずらし、同じ面の画素だけで平均する。深度の道具は [街の空気](street-air.md) と共通（`viewDepth.ts`）。
4. 街の色に掛ける。

- **なぜ素材の中で掛けないか**: 街を描き終わるまで深度が無い。先に深度だけ描くと、街を 2 回描くことになる。
- **日なたを暗くしない**: 描き終わった色には太陽と空の光が混ざっている。影の表・面の向き・2 つの光の強さから太陽の分を計算し、その分には掛けない。残る光 = 1 − 0.85 × (1 − 空の割合) ÷ (1 + 太陽 ÷ 空)。
- **太陽 ÷ 空**: 半球光は空の光の一部なので、光の強さの比に `SUN_OVER_SKY`（0.82）を掛ける。冬の昼の路面で日なたが影の約 4.9 倍になる値（[日なたと影の釣り合い](chiba-lookdev.md)）。[^unit]
- **自分で光る物**: 灯り・信号のように露出後 1.5〜4 を超える画素には掛けない。
- **画面の縁**: 隣の画素が画面の外だと自分自身を読み、面の向きが決まらない。内側の隣を使う。初めはこれが無く、画面の縁に黒い枠が出た。

## 確かめた値

空の割合。壁の足元 5 cm で 0.66〜0.69、50 cm で 0.89〜0.90、2.5 m で 0.98、画面の隅の床で 0.99。GPU のエラー 0。[^gpu]

## 画質

項目「隙間の陰（車の下・壁ぎわ）」（`contactShade`）。最高・高 = 高（3 方向 × 両側 4 点）、中 = 低（2 方向 × 両側 3 点）、低 = なし。Mac 版には無い。

## まだのこと

- 実際の街での見え方と、1 フレームの時間を Mac の実機で測っていない。
- 半径 1.6 m なので、ビルの谷間のような大きな暗がりは出ない。それは間接光の仕事。
- 夜の街灯は素材の中で足されていて分けられないので、街灯の直接光にも陰が掛かる。

[^unit]: 上の sources の unit

[^gpu]: 上の sources の gpu

[^gtao]: 上の sources の gtao
