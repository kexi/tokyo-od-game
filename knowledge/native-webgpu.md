---
type: Reference
title: ネイティブ WebGPU の描画と実機検証
description: three.js を外したレンダラーの境界、描画パスの共有、移行中の誤り、Chrome での回帰検査と東京駅の計測条件。
tags: [rendering, testing]
status: draft
stale_after: 2027-06-13T00:00:00Z
generated: { by: codex/gpt-6, at: 2026-12-13T05:23:00Z }
verified:
  - { by: process:vitest, at: 2026-12-13T05:27:39Z }
  - { by: process:vite-preview, at: 2026-12-13T05:28:42Z }
  - { by: process:chrome-webgpu, at: 2026-12-13T05:21:00Z }
  - { by: process:headless-chrome, at: 2026-12-13T05:23:52Z }
sources:
  - id: gpu
    resource: scripts/qa/webgpu.mjs
    title: Chrome の WebGPU で画素とシェーダー、モデル表示を検査
  - id: tests
    resource: tests/webgpu.test.ts
    title: WGSL の型、描画パスの共有パラメーター、写真の行と起動エラー
  - id: perf
    resource: scripts/qa/perf.mjs
    title: 実時間のフレーム間隔を測る QA スクリプト
  - id: bench
    resource: scripts/qa/perf-renderer.mjs（just measure-web-renderer、QA_BASELINE に変更前の開発サーバー）と tests/gpuRenderer.test.ts
    title: 作り物の場面での描画のCPU時間・呼び出しの数・画素の一致と、まとめ描きの単体テスト
  - id: before
    resource: git:d72cd3f7705e6dceb7069c6bb476c42a3173809b
    title: 比較元の WebGPU 版
---

# ネイティブ WebGPU の描画と実機検証

ゲーム本体、通行人の写真とアイコン、アセット画面は WebGPU 専用。HTTPS または `localhost` で、WebGPU を使えるブラウザと GPU が必要。保存済みの旧描画方式は読み飛ばす。ブラウザでアダプターやデバイスを確保できないときは開始画面に対応環境を案内する。

## 描画の境界

- `src/gpu/device.ts` がデバイス、描画パス、可視判定と描画順を管理する。`src/gpu/pipelines.ts` で WGSL、頂点入力、面の向き、合成、サンプル数などに応じてパイプラインを再利用する。遠景の地面の上方向はタイルごとに違うので、定数としてシェーダーに埋め込むと走行中にパイプラインが増え続ける。値は uniform に渡す。
- `src/gpu/shader.ts` が街・空・水面などの式から WGSL を組み立て、`src/gpu/program.ts` で照明や霧を合成する。街灯 48 個分の位置と色、窓、霧の値は描画パスごとに共有する。物体ごとの変換や材質の値はストレージバッファに詰め、動的オフセットで選ぶ。
- `src/render/frame.ts` では街からガラス、車内までを半精度 HDR で重ね、逆転深度の `depth32float` で手前を優先する。出力時にトーンマップ（`render/toneMap.ts` の選択: AgX・ACES・Neutral。WGSL は `src/gpu/program.ts`）と sRGB 変換を 1 回だけ適用し、続けて色調の 3D LUT（`render/grade.ts`、`.cube` を自前で読んで半精度の 3D テクスチャにする）を 1 回引く。空の反射には正距円筒図法の HDR 画像を再利用し、材質の粗さでミップレベルを選ぶ。旧 PMREM とは反射のぼけ方が異なる。アセット画面の環境光は上下の色から計算する。
- `3d-tiles-renderer/core` はタイルの選択と配信を担当する。パッケージの任意 peer にある three はインストール対象に含めない。座標変換、GLB、Draco 展開の検証は [PLATEAU 建物](plateau-buildings.md) を参照。
- `src/tiles/` はライブラリの three 層（0.5.3 の `TilesRenderer`、`TileBoundingVolume`・`OBB`・`EllipsoidRegion`、`LoadRegionPlugin`・`SphereRegion`、`UnloadTilesPlugin`）を src/gpu の上へ移したもの。計算はライブラリのまま写したので、範囲・県境の門・近くの読み込み待ち（`nearbyLoad.ts`）・ファサードのプラグイン・GPU 解放は main の three 版と同じ判定で動く。three 層の import（`3d-tiles-renderer`、`/plugins`、`/three`）は three 本体を読むので使わない。

## main への取り込み（2026-12-13）

PR #254 を main（841 コミット先）へ載せたときの判断。

- three の内部を回避していた部分は不要になったので外した: 影の安定化（`render/stableShadow.ts`）、three の NodeMaterial が出力を 0 で切るのを避ける確認（`tests/signedRadiance.test.ts`）、ファサードの影パスの近道とその確認（`tests/facadeShadow.test.ts`。src/gpu の影パスはアルファテストもマスクも無い材質で色の式を組まない）。
- three 互換を src/gpu に足した: インスタンス行列を `positionNode` の前に掛ける、`castShadowPositionNode`、アルファで抜く影、ヘッドランプを拡散だけにする印（標識の面）、葉の鏡面なし、半精度・インターリーブ頂点、配列テクスチャの層ごとの更新、`materialReference`。
- ソフトウェア WebGPU（lavapipe）のヘッドレス Chrome で `check-webgpu` が合格し、昼晴れ・夜雨でゲーム開始後の GPU 検証エラー 0 を確かめた。コンテナからは GSI・PLATEAU に届かず、道路・建物の見た目は Mac の実機で確かめる。
- Mac の実機（東京駅・昼）では PR 版だけに 27 件のエラーが出て、原因は 2 つだった。街路樹の glb の 2 つ目の UV（`TEXCOORD_1`）を `uv1` と呼ばず「Missing vertex attribute uv1」（23 件）。路面アスファルトの色が `vec4(materialColor, 1)` で、src/gpu の `materialColor` は vec4 なので WGSL が拒否（4 件）。前者は `tests/gpuModels.test.ts` が glTF の UV 名を、後者は `check-webgpu` が路面の材質（`ROAD_MATERIALS`）を 3 つの濡れ設定でコンパイルして確かめる。
- 同じ Mac の見比べで、さらに 3 点を直した。(1) 空からの環境光は空の画像の最後の mip（1 × 1）に `.32` を掛けていて、日陰が main の 0.4〜0.6 倍だった。`.32` を外すだけでは日陰の壁が 1.28 倍、向きを残す mip を 1 点読むだけでは上向きの面が正距円筒の極を読んで方位で 0.60〜1.16 倍に揺れた。そこで 16 × 8 の mip を法線と、そこから 45°（コサインの山の平均の角度）の 6 点で読み、コサインで重み付けして平均する（`irradiance`）。(2) 頂点色を使い、ノードからも `attribute("color")` を読む材質（首都高入口のゲート）で `color` を 2 回束ね、WGSL が「redefinition of 'color'」で拒否した。束ね済みの属性は飛ばす。(3) `normalViewGeometry`・`normalWorldGeometry` が両面材質の裏で反転し、街路樹の板が黒くなっていた。three と同じく反転しない。`check-webgpu` はゲートと同じ形の材質もコンパイルする。
- glb の建物タイル（3D Tiles 1.1、台東区など）の属性表（EXT_structural_metadata・EXT_mesh_features）は、移植の初版（#262）で読まれず、用途・階数・無壁舎がすべて「属性なし」になった（浅草で属性つきの glb タイルが 427 → 0）。b3dm（高円寺など）のバッチテーブルは影響なし。ライブラリの属性表の読み取り（PropertyTableAccessor など）は three を import するため `src/tiles/metadata.ts` に移植し、`GLTFExtensionsPlugin` が glTF ローダーの拡張の口（`GLTFLoader.register`、three の `afterRoot` 相当）に登録する。プロパティテクスチャ・プロパティ属性は読まず、VEC・MAT の値は数の配列にする。`tests/glbTileMetadata.test.ts` が確かめる。
- 開発サーバで src を書き換えたあとに `check-webgpu` を回すと、モジュールが `?t=` 付きで二重に読まれ、共有の uniform が倍になって「Too many shared WebGPU parameters」で落ちることがある。サーバを立ち上げ直してから測る。

## 1 フレームの仕事を減らす（2026-12-22）

描画のパスの順番と画は変えずに、メインスレッドの仕事と GPU のメモリ転送を減らした。

- **材質の値を 1 回だけ書く。** 前は描く物ごとに材質の全部の値を書いていた。いまは同じ材質の続きで 1 ブロックを共有し、物ごとの行列だけを別のストレージバッファ（`models`、`instance_index` で引く）に置く。フラグメントが `model` を読む材質・インスタンスの属性がある物・四角形 1 枚の描画・物ごとの値を持つ材質（`onObjectUpdate`。人の姿勢、`src/world/body.ts`）は、行列もブロックに入れる（`blockPerMesh`、`src/gpu/program.ts`）。
- **同じ形の続きを 1 回で描く。** 不透明の物は、パイプラインと材質が同じ組の中で同じジオメトリを並べ、`firstInstance` つきの 1 回の描画にまとめる。影は、不透明の物なら材質が違ってもまとまる。組の中は近い順を保つ。透明の物の順番は変えない。
- **状態の鍵を数にした。** 描く物ごとに長い文字列を組んで引いていたのを、1 つの整数にした（`Pipelines.state`）。同じパイプライン・バッファ・束ねはもう一度呼ばない。
- **要らない中身を読み書きしない。** `Keep` は、パスの後で誰が何を読むかを言う（`KEEP_ALL`・`KEEP_SAMPLES`・`KEEP_PICTURE`）。後で読まない MSAA と深度は捨てる。Apple の GPU やスマホは、これをタイルのメモリから出し入れせずに済む。画面いっぱいの四角形は前の画を読まない。
- **シェーダーをフレームの外で作る。** `compileAsync` が `createRenderPipelineAsync` を待つ。前は名前だけで、その場で同期に作っていた。
- **行列の更新を止めた場面を尊重する。** `scene.matrixWorldAutoUpdate = false` を移植の初版（#262）が見ておらず、車内の 4 パスが毎回、街全体の行列を計算し直していた（[車内の行列更新](scene-matrix-performance.md) の対策が効いていなかった）。

`just measure-web-renderer` が、この部分だけを測る。街のデータの要らない作り物の場面（箱 1,300 個・車 26 台）を、ゲームの車内視点と同じパスで描く。コンテナ（ソフトウェア GPU、160 × 100、60 フレーム、変更前 9501f48 と A B B A）の値。[^bench]

| 1 フレームあたり               | 変更前 | 変更後 |
| ------------------------------ | -----: | -----: |
| メインスレッドの CPU 中央値 ms |  14.65 |   6.95 |
| 同 p95 ms                      |   21.3 |   13.5 |
| drawIndexed                    |  2,543 |    493 |
| setVertexBuffer                |  6,792 |  1,343 |
| setBindGroup                   |  2,852 |    139 |
| createBindGroup                |     15 |      7 |
| 色と深度の読み込み + 書き戻し  | 6 + 21 | 4 + 13 |

3 フレーム × 64,000 値の画素は変更前と完全に一致した。

作り物の場面は同じ形の箱が多く、まとめ描きに有利。実際の街の値ではない。

同じベンチを Mac（M2 Max、ヘッドレスの Chrome for Testing 149、1280 × 800、A B B A）でも回した。CPU の中央値は 7.05〜7.8 → 3.2〜3.95 ms、送信から GPU の完了までは 3.6〜3.95 → 2.45〜3.0 ms、画素は完全に一致。

ゲーム中の速さは同じ Mac で `just measure-perf` を交互に 8 回（各 15 秒、東京駅）。ほかの作業で負荷が 19〜81 と動いていたので、上がり幅は参考値。夜雨は変更後の 4 回すべてが変更前の 4 回より上だった。昼晴れは変更前の 1 回が変更後の 3 回より速く、はっきりとは言えない。静かな Mac での測り直しは残っている。

| 条件   | 変更前の fps（4 回）   | 変更後の fps（4 回）   |
| ------ | ---------------------- | ---------------------- |
| 昼晴れ | 52.1・23.8・37.8・35.5 | 45.1・47.3・46.4・55.6 |
| 夜雨   | 35.4・23.2・35.7・31.8 | 44.4・51.4・42.2・49.4 |

東京駅の昼晴れ・夜雨と銀座の昼を車内・車外で見比べ、影・街路樹・交通・ミラー・雨のガラス・標識・水面に崩れは無く、`gpu_error`・`gpu_device_lost`・`uncaught_error` は両方とも 0 件だった。

## 動作確認

開発サーバーを `just serve-dev` で起動し、別端末で `just check-webgpu` を実行する。ポートが異なる場合は `QA_URL` に末尾のスラッシュまで含むゲーム URL を渡す。Chrome の実デバイスで次を検査した。[^gpu] [^tests]

- 空、水面、外壁、濡れた路面の組み合わせを含む 18 オブジェクトを 1 サンプルと 4 サンプルでコンパイル。車のプレビューとワイヤーフレームも確認した。
- 37 × 19 の写真で上が赤、下が緑、読み戻しが 2,812 バイト。先に描いた赤が手前に残ること、256 バイト境界の余白を落として下の行から RGBA を渡すことを確かめた。
- 移行途中、街灯の整数カウンターを浮動小数点のゼロと比較して GPU が WGSL を拒否した。フレーム時刻は進んでいたため、その回の測定は破棄した。比較相手には `0i` を出す。再発時は `.qa/logs/` で `gpu_error`、`gpu_device_lost`、`uncaught_error` を調べる。

本番ビルドをローカルでプレビューし、Chrome で 2 通りの起動を検査した。WebGPU を無効化すると読み込み画面に対応環境を表示し、スタートボタンは無効のままだった。旧 WebGL 指定と低画質を保存した状態では、低画質を維持してゲームを開始し、GLB 25 件の取得と描画を確認した。GPU 検証エラーは 0 件。別ディレクトリでロックファイルから依存を復元し、three 本体と型パッケージが含まれないことも確認した。

## 東京駅での参考値

2026-12-13、Apple M2 Max、Headless Chrome 158、Metal 3、1280 × 800、DPR 1。比較元は `d72cd3f7` の three.js 経由の WebGPU。両版とも最高画質、4× MSAA、影 4096、車内視点で、東京駅（35.681236, 139.767125）、seed 20261006 を指定した。開始 20 秒後から 10 秒間のフレーム間隔を測り、ゲームが実際にフレームを表示していることも検査した。[^before] [^perf]

| 条件   | 実装               |  fps | 中央値 ms | p95 ms | 可視メッシュ数 |
| ------ | ------------------ | ---: | --------: | -----: | -------------: |
| 昼晴れ | 旧版               | 20.4 |      50.0 |   83.3 |          1,659 |
| 昼晴れ | 移行後・パス共有前 | 38.7 |      33.3 |   33.4 |          1,621 |
| 昼晴れ | 移行後・パス共有後 | 44.5 |      16.7 |   33.4 |          1,647 |
| 夜雨   | 旧版               | 27.4 |      33.4 |   50.0 |          1,734 |
| 夜雨   | 移行後・パス共有前 | 35.1 |      33.3 |   33.5 |          1,665 |
| 夜雨   | 移行後・パス共有後 | 29.9 |      33.3 |   50.0 |          1,695 |

最終計測で上記 3 種類のエラーは両条件とも 0 件。夜雨では旧版と最終計測の p95 が同じで、共有化だけの効果をこの比較から切り分けることはできない。

1 条件あたり各回 10 秒の観測。配信された建物、交通、バックグラウンド負荷に差がある。端末全体の性能やほかのブラウザでの改善率を示すものではない。

[^gpu]: [実 GPU で検査する手順](../scripts/qa/webgpu.mjs)

[^tests]: [WebGPU の単体テスト](../tests/webgpu.test.ts)

[^bench]: [描画だけのベンチ](../scripts/qa/perf-renderer.mjs) と [単体テスト](../tests/gpuRenderer.test.ts)

[^before]: [比較元のコミット](https://github.com/kexi/tokyo-od-game/commit/d72cd3f7705e6dceb7069c6bb476c42a3173809b)

[^perf]: [同じ地点の再計測](../scripts/qa/perf.mjs) は `node scripts/qa/perf.mjs --label native --seconds 10 --runs 1 --warmup 20`。フレーム間隔の定義は [frameStats](../src/game/perf.ts) を参照。
