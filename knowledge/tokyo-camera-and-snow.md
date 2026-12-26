---
type: Reference
title: 東京駅の 500 地点と積雪路の検証
description: 建物ごとの外装と実測形状、カメラの方位・仰角の誤差、上屋と店頭、積雪と路面の轍、反射と光の検証。
tags: [rendering, plateau, roads, assets, physics, testing]
status: draft
stale_after: 2027-06-26T00:00:00Z
generated: { by: codex, at: 2026-12-26T03:50:00Z }
verified:
  - { by: process:check-tokyo-review, at: 2026-12-26T04:14:30Z }
  - { by: process:verify-webgpu, at: 2026-12-26T04:16:51Z }
  - { by: process:headless-chrome-cdp, at: 2026-12-26T03:44:46Z }
  - { by: process:vitest, at: 2026-12-26T03:39:58Z }
sources:
  - id: geometry
    resource: scripts/fetchBuildingTiers.ts、scripts/buildBuildingTiers.ts、public/data/plateau/tiers.json、tests/buildingTiers.test.ts
    title: PLATEAU 千代田区・中央区 2025 年版の建物
  - id: cameras
    resource: scripts/qa/tokyoViews.ts、scripts/qa/tokyoSurvey.ts、.qa/tokyo500/sites.json、.qa/views/tokyo-*/、.qa/reviews/tokyo-*/
    title: ゲームの目標位置と撮影後のカメラ記録
  - id: coverage
    resource: scripts/qa/tokyoCoverage.ts、.qa/tokyo500/coverage.json、tests/tokyoSurvey.test.ts
    title: Street View のメタデータを使った集計
  - id: album
    resource: scripts/qa/tokyoAlbum.ts、scripts/qa/tokyoAlbum.html、.qa/tokyo500.html
    title: 同じ地点の初回と最新の撮影および外部リンク
  - id: snow
    resource: src/world/snowTracks.ts、src/world/snowSurface.ts、tests/snowTracks.test.ts、scripts/qa/views/winter.json、.qa/views/winter/
    title: 路面と走行履歴
  - id: mirrors
    resource: src/world/roadMirrors.ts、tests/roadMirrors.test.ts、.qa/views/tokyo-east/
    title: 交差点でのカーブミラーの描画
  - id: bounce
    resource: src/gpu/program.ts、src/world/streetLights.ts、src/world/skyLight.ts、scripts/qa/webgpu.mjs、tests/streetLightsStreaming.test.ts、tests/skyLight.test.ts
    title: 路面からの間接光と消灯の検証
---

## 建物とカメラを分けて測る

- `just make-tokyo-footprints` で駅周辺の PLATEAU の輪郭を読み、`just make-tokyo-views` で地理院の道路に 500 点を置く。半径 455 m、目の高さは地上 2.5 m、垂直画角 54°、1152 × 648。丸の内側 236、八重洲側 264。狙う棟は 221 棟で、同じ建物を複数の角度から見る。各地点が全周という意味ではない。全周の結果は [東京・千葉 49 地点の検証](webgpu-street-review.md) を参照。
- 同じゲーム内の `tokyo-west` と `tokyo-east` の各撮影を `just check-tokyo-cameras` で検証する。撮影後の位置、前方ベクトル、画角、対象、時刻、天気、読込完了と画像の有無を照合する。許容差は水平位置 8 cm、方位と仰角各 0.1°。カメラ位置は小数点以下 7 桁に丸められる。標高の実測精度や現地との一致は保証しない。
- 八重洲の p219 と p287 は手前の建物や庇を透かさず、`tokyo-oblique` の 4 カットで同一位置からの通りと別地点からの同一棟を補う。`just make-tokyo-album` は冬景を含め、ゲーム内の初回と最新の完了した画像を `.qa/tokyo500.html` に並べる。画像と記録はローカルに置く。

2026-12-26 の `just check-tokyo-review` で昼の 500 点 × 4 周、別角度の 4 点 × 2 周、冬の 16 点 × 4 周を検証した。冬の 4 周目は路面からの間接光を有効にした。ゲーム内の目標に対する最大誤差は方位 0.0671°、仰角 0.0515°、水平位置は記録精度で 0 m。各表で連続 2 周、新たな Critical・Warning はなく、未解決の同 2 区分も 0。軽微な指摘は合計 10 件。4 周目の p422 は地区切り替え直後に街路樹と植樹桝が写らず、同じ位置の再撮影では復帰した。原因は未確定。p374 の住宅風の窓や p295 の室外機の反復は実景との比較が必要。

## Street View の照会で分かる範囲

`just check-tokyo-coverage` は macOS Keychain の鍵で、屋外・半径 50 m の [メタデータ](https://developers.google.com/maps/documentation/streetview/metadata) を問い合わせる。2026-12-26 は 500 件すべてに該当し、ゲームの視点からの距離は中央値 3.14 m、90 パーセンタイル 6.18 m、最大 23.65 m。同じ高さで同じ壁面上の点を見ると仮定すると、必要な方向修正の絶対値の中央値は方位 2.62°、仰角 0.51°。方位 10° を超える点が 75、仰角 5° を超える点が 19 あった。

この値は撮影車の実際の光軸や、実写とゲーム画像の差を測ったものではない。照会結果は集計のみに使う。Google のパノラマ ID、座標、画像、API キーは成果物に含めない。[Street View の利用方針](https://developers.google.com/maps/documentation/streetview/policies) に従い、形状には PLATEAU、店名やガラスなどには独自の素材を使う。

アルバムの東京駅 500 地点には、押したときだけ [Google マップのパノラマ表示](https://developers.google.com/maps/documentation/urls/get-started#street-view-action) を別タブに開くボタンがある。選んだゲーム画像の実際の位置・方位・仰角を使う。画角は垂直 54° を幅と高さの比から水平角に換算する。Google 側では近いパノラマが選ばれるので、目の高さや撮影地点が異なり、同じ画角を渡しても同じ棟が中央に来るとは限らない。

## 外形と近景

`just fetch-building-tiers` と `just build-building-tiers` で公開された LOD1 と LOD2 を建物 ID で照合する。駅から 380 m 以内の対象を調べ、幅広い低層部と明瞭な段差がある 26 棟分、上層の 44,893 三角形を 808,074 バイトにした。配信タイルが別形状になった場合は元の形状を保つ。p008 は丸い低層部から上層が奥へ下がる。外装の仕上げと窓は ID・用途・面に応じた生成で、店舗名や個々の窓の意匠の実測はしていない。

- 丸の内 p026、p255、p264 は [上屋の扱い](open-structures.md) を変更し、壁が塞いでいた煉瓦と窓を確認した。
- 撮影時に遠くへ移動して 400 ms の更新を待たずに次のフレームを取ると、p274 などで窓枠や看板がまとめて消えた。32 m 超の瞬間移動で再配置し、直後の庇の座標やタイルの到着にも追従する。通常の走行の更新間隔は変えない。
- カーブミラーは 42 m 以内で正面が見える最大 2 面に、交差点から別方向へ描いた映像を反射方向で投影する。1 フレームに 1 面まで。第 2 周の p090 は白線、p153 は左右で異なる通り、p387 は菱形の標示、p494 は建物の角と路面の境界を確認した。遠景の鏡や背面は対象外。

## 雪道

`weather=snow` は降雪、`weather=snowpack` は雪が残る状態。`winter` の 16 画角で東京駅と千葉駅の交差点・路肩・運転席を検査する。交通を消した定点撮影と、実際に車を動かす試験は分ける。

車線と交差点の曲線から踏み固められた跡を置き、動く自車と周辺車両のタイヤから新しい轍を描く。96 m 四方、1 m あたり 8 画素。路面と高架の既存の跡を別の色チャンネルに分け、新しい跡は強さと高さを格納して上下の道路への写り込みを抑える。積雪中の摩擦低下、粒状感や溶けた溝の反射はシミュレーション上の近似。除雪作業や実測の積雪深は再現しない。

## 路面からの間接光

日中の雪は地面からの天空光・直射日光の反射を増やす。夜は近くの街灯の直下に水平な円盤を最大 8 枚置き、路面の照度と反射率から求めた放射輝度を受け手の向きと距離で重み付けする。壁や上屋には拡散成分だけを返す。反射率は乾いた舗装で 0.09、濡れた舗装で 0.045、轍を含む積雪路で 0.56 と仮定した。各円盤は路面の平均を使い、轍の細部や遮蔽物を挟んだ光路、多重反射は追跡しない。[霧による光の散乱](street-air.md) は別の描画処理。

`just verify-webgpu` の `checkGroundBounce` で壁を正面から測定した。1 倍・4 倍の両方で、線形色の中央画素は消灯時 (0.430, 0.450, 0.485)、暖色の円盤を置くと (0.587, 0.494, 0.494)。光源を壁の背面に置いた場合、受け手が円盤より下の場合、消灯した直後はいずれも初期値と一致した。
