---
type: Reference
title: 地形・ジオイド・浮動原点
description: 地理院 DEM と PLATEAU の高さを合わせる方法、ジオイドを EGM2008 に替えた理由、23 区の曲率に対する浮動原点、DEM5A の凸凹をメディアンで均した経緯。地面は 1 つ（2026-12-06、PR 1）：groundY が描かれた地形のメッシュと同じ三角形（drawnHeightAt）を読み、置いた物がアスファルトとそろう。歩道はメッシュの折れ目で切り（meshCreases.ts）、どの三角形もメッシュの平面に乗るので、コライダーと縁石の上端が groundY + 0.15、歩道の上の人が舗装の上面に立つ（p0 の 400 m で外れ 0）。歩道の作り直しの CPU は base と同じ程度。フレーム全体が 1.1 倍以内かはヘッドレスでは確かめられていない。歩道は同じ読み込みの橋の床版の後に作る（PavingOrder、2026-12-06）：歩道が道路網より先に待ち行列に着くと床版の上の歩道が川底の高さに残る前からの競り合いを直した（SPAWN の 677 点で 5 cm 超下が 344 → 7 点、作り直しと同じ）。PR 2（2026-12-06）：groundY を通らずに DEM を読んでいた所（橋の床版の端の土手 groundLocal、高速道路の床版の terrainAt、POI、都営バスの見える判定、debug の地面）を描かれた地面に移し、tests/groundSource.test.ts が src の DEM の読み手を許可リスト（メッシュを作る・水位・LocalFrame の原点・掘割の擁壁など 6 か所）に縛る。床版の端の段の最大 1.883 → 1.837 m（p0 の節点の 2 つの端で床版が地面の 1.8 m 下にあり、前から。節点の端を数えない最初の数え方では 0.732 → 0.422 m）、高速道路の terrainAt は前と 0.00002 m 以内、4 か所の水位は同じ。PR 3（2026-12-06、2026-12-07 に改めた）：DEM5A の PNG 版の空白を、テキスト版が陸と読む所はその値、水面と読む所（PNG 版から運んだ近傍より 0.5 m 以上低い）とテキスト版も空白の所は水際の 2 画素を外した奥から運んだ岸の高さ、届かなければテキスト版・DEM10B・0 で埋め（demData.ts fillBlanks、DemStore と BuildDem の 1 つの関数）、p1・p2 のこぶが消え（4.21 → 3.22 m、12.83 → 7.09 m）、岸が水面へ傾かない。床版の端は土手の頂から 0.1 m 以内に最初に入る所へ下ろし、節点を越えない（bankFrom）、開いた端の先を床版にしない（deckHit）。base と同じ道具で 7 ページとも床版の端の段・街路が床版に出入りする段の 0.3 m 超の数と最大が base 以下（両国の −1.069 m の段が消えた）、橋の端の歩道の 0.3 m 超の段が SPAWN 13・日本橋 810 → 0、街路の勾配 15 % 超が SPAWN 160 → 35 m、5 か所の水位は同じ。高速道路のデータを作り直した。最初の版（水の上に測量時の水面）の岸の傾きと、出入りの数え方の誤りを訂正した。
tags: [terrain, licensing, rendering, testing]
status: stable
stale_after: 2027-10-01T00:00:00Z
generated: { by: claude-opus-5-5/1m, at: 2026-10-05T04:55:00Z }
verified:
  - { by: process:headless-chrome, at: 2026-12-07T00:20:00Z }
  - { by: process:vitest, at: 2026-12-07T00:36:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T19:05:00Z }
  - { by: process:vitest, at: 2026-12-06T18:35:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T16:10:00Z }
  - { by: process:vitest, at: 2026-12-06T15:40:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T13:02:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T13:00:00Z }
  - { by: process:vitest, at: 2026-12-06T12:59:00Z }
  - { by: process:vitest, at: 2026-12-06T11:50:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T11:47:00Z }
  - { by: claude-opus-5-5/1m, at: 2026-12-06T11:40:00Z }
  - { by: process:vitest, at: 2026-12-06T11:38:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T11:12:00Z }
  - { by: process:vitest, at: 2026-12-06T09:45:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T09:36:00Z }
  - { by: claude-opus-5-5/1m, at: 2026-12-06T09:50:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T08:25:00Z }
  - { by: process:vitest, at: 2026-12-06T08:10:00Z }
  - { by: process:vitest, at: 2026-12-06T05:03:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T05:19:00Z }
  - { by: claude-opus-5-5/1m, at: 2026-12-06T04:10:00Z }
  - { by: process:headless-chrome, at: 2026-12-06T03:20:00Z }
  - { by: process:vitest, at: 2026-12-06T03:25:00Z }
  - { by: claude-opus-5-5/1m, at: 2026-10-04T11:00:00Z }
  - { by: process:vitest, at: 2026-10-04T11:00:00Z }
  - { by: process:vitest, at: 2026-10-04T04:30:00Z }
  - { by: claude-opus-5-5/1m, at: 2026-10-04T03:41:00Z }
sources:
  - id: dem-tiles
    resource: https://maps.gsi.go.jp/development/demtile.html
    title: 地理院 標高タイルの仕様（DEM5A/DEM10B PNG）
  - id: geoid-procedure
    resource: https://www.gsi.go.jp/buturisokuchi/grageo_geoidprocedure.html
    title: ジオイド・モデルの利用手続（測量法第29条・第30条）
  - id: proj-egm
    resource: https://raw.githubusercontent.com/OSGeo/PROJ-data/master/us_nga/us_nga_README.txt
    title: "PROJ-data us_nga（EGM2008 2.5′ grid, License: Public Domain）"
  - id: dem-roughness
    resource: 丸の内（スポーン地点）中心の 600m 四方を 4m 間隔で 150×150 点サンプルし、各点の高さから 44m 四方の平均を引いた偏差の分位点（ヘッドレス Chrome、z15 の dem5a_png）
    title: DEM の凸凹の計測
    author: claude-opus-5-5/1m
  - id: base-measure
    resource: ヘッドレス Chrome・丸の内・LOD1 表示タイルの 6m セルごとの最低頂点と地形高の差（1,711 セル）
    title: 建物底面と地形の高さ差の実測
  - id: floating-report
    resource: .qa/realism-design/floating-report.md と floating/（origin/main 76fa9eb、ヘッドレス Chrome、?start=<点>&time=day&weather=clear&seed=20261110&expressway、Terrain.surfaceAt と G.groundY の差、街路の中心線 2 m 刻み）。.qa は git の外
    title: 浮きの調査（floating-report）
    author: claude-opus-5-5/1m
  - id: ground-unify
    resource: .qa/realism-design/ground-unify.md（origin/main 0f78548 を読んだ設計。3 点の画素と格子点、ずれの内訳、PR 1〜4 の分け方と合格線）。.qa は git の外
    title: 地面を 1 つにする設計（ground-unify）
    author: claude-opus-5-5/1m
  - id: drawn-tests
    resource: tests/drawnHeight.test.ts（合成の DEM で、DemStore.vertex と buildChunk の画素、変更前の meshHeightAt の式とのビット一致、タイルの南東の角のマスで自分・東・南・南東のタイルを 1 枚ずつ欠かした 8 通りの null、本物の Terrain.buildChunk のチャンクを surfaceAt で読んだ高さとの差（傾いたジオイド）。原点 SPAWN、タイル 15/29105/12902 と 29108/12903 の 2 枚ずつ）、tests/meshCreases.test.ts（歩道を折れ目で切った三角形が地面 + 0.15 に 1 mm 以内・メッシュの三角形 1 枚の中・面積と穴・ひびが無い、Pavements.rebuild のコライダーと縁石）、tests/pavements.test.ts（liftedHeights が平面を読む回数）、tests/groundSource.test.ts（groundY の柵と引数の並び）。合成の DEM は tests/cityDem.ts
    title: drawnHeightAt と歩道を折れ目で切る単体テスト
    author: claude-opus-5-5/1m
  - id: ground-run
    resource: scripts/qa/ground-consistency.ts（just check-ground）を枝 fix/ground-drawn-height（origin/main b76e26c + 未コミットの PR 1 と歩道を折れ目で切る差分、レビュー 2 回目の指摘を直した後）の開発サーバー（127.0.0.1:5900）で 1 本、2026-12-06 08:19〜08:25Z、Chrome の DevTools は 5901。報告と同じ URL と構図。結果と撮影は .qa/realism-design/floating-after/（result.json、check-ground.log、p0-control-car・p0-control-pavement・p1-float-car・p1-float-pavement、p1 を横と上から撮った p1-float-pavement-side・-above、p1 のピンの周りの探り ab-fix-0724z/p1probe.json）。歩道を切った直後の 1 本（07:09〜07:15Z）は run-0709z-fix-cut/、歩道を切る前の版の 1 本（05:13〜05:19Z）は run-0513z-implementer/、それより前は run-0306z-implementer/・run-0431z-decompose/。p0 で街灯の読みを壊した変異の 1 本（失敗・終了コード 1）は mutations/
    title: 地面が 1 つかのヘッドレスの計測
    author: claude-opus-5-5/1m
  - id: review-1306z
    resource: PR 1 のレビュー（2026-12-06 03:40〜04:11Z、直す前の差分）の探りと結果の写し。.qa/realism-design/floating-after/review-1306z/（probe/p0.json・p1.json・p0-region.json・spawn-region.json が歩道の上の人と縁石の前後・開けた地面の判定の増減・コライダーとの差、probe4.json が床版の端の段、run1/ が check-ground の再実行、street-drive*/、探りのスクリプト probe*.mts、mutate.py）。元は消える scratchpad にあった
    title: PR 1 のレビューの計測
    author: claude-opus-5-5/1m
  - id: ab-run
    resource: 同じ開発サーバー（port 5900）で、PR 1 の頭（歩道を切る前）と、main.ts の groundY の地形の枝だけを dem.heightAt に戻した版（= base）を交互に走らせた記録。.qa/realism-design/floating-after/ab-head-base/（street-drive の control-narrow 各 3 回、30 秒のフレーム間隔を p0 と SPAWN で各 2 回、ab.log）と check-bicycles。DevTools は 5901〜5919
    title: 頭と base の交互の計測
  - id: review-r2
    resource: PR 1 のレビュー 2 回目（2026-12-06 15:30 JST 頃、歩道を切る前の差分）の探りと結果の写し。.qa/realism-design/floating-after/review-r2-1530/（ab/ が本物の base ビルドとの交互の格子・歩行者・CPU プロファイル、street-drive-head/base.jsonl、posts/・edge/・cnt/・who/、探りのスクリプト probes/）
    title: PR 1 のレビュー 2 回目の計測
    author: claude-opus-5-5/1m
  - id: sd-r3
    resource: street-drive（scripts/qa/street-drive.ts、全 18 か所、--riders on）を歩道を切った版の頭（127.0.0.1:5900）で 1 回、2026-12-06 08:28〜09:02Z。DevTools の port だけを 5903〜5909 にした scratchpad の写しから走らせた。.qa/realism-design/floating-after/street-drive-r3-head/（場所ごとの JSON、summary.json、street-drive.jsonl）。比べた相手はレビュー 2 回目の street-drive-head/base.jsonl
    title: 歩道を切った版の street-drive
    author: claude-opus-5-5/1m
  - id: bicycles-r3
    resource: check-bicycles（scripts/qa/bicycles.ts、既定の段）を歩道を切った版の頭（127.0.0.1:5900）で 1 回、2026-12-06 09:27〜09:36Z。DevTools の port だけを 5903〜5909 にした scratchpad の写しから走らせた。.qa/realism-design/floating-after/bicycles-head/（result.json、check-bicycles.log）
    title: 歩道を切った版の check-bicycles
    author: claude-opus-5-5/1m
  - id: ab-fix
    resource: 歩道を折れ目で切った版の頭（127.0.0.1:5900）と、同じ写しの main.ts と pavements.ts を origin/main に戻した base（127.0.0.1:5910）を交互に走らせた記録、2026-12-06 07:24〜08:18Z。.qa/realism-design/floating-after/ab-fix-0724z/（ab/ が p0 4 組・SPAWN 2 組の格子・歩行者 45 秒・CPU プロファイル 20 秒・groundY の時間・歩道の作り直し、rebuild/ が liftedHeights の省略の後の歩道の作り直し p0 3 組・SPAWN 1 組、vis/ が歩道を見せる・隠すのフレーム時間、deck/ が SPAWN の橋の床版の上の歩道と ScriptDuration の 3 組と作り直しの前後、metrics-p0/ が p0 の ScriptDuration の 2 組、p1probe.json、probes/ がスクリプト、README.md）。2026-12-06 09:02〜09:27Z の床版と ScriptDuration の計測も含む。DevTools は 5902〜5914
    title: 歩道を切った版の頭と base の交互の計測
    author: claude-opus-5-5/1m
  - id: deck-order
    resource: 歩道を同じ読み込みの床版の後に作る版の頭（127.0.0.1:5980）と、origin/main 055c8b9 の写しに歩道の作り直しの FrameWork の数の記録だけを足した base（127.0.0.1:5985）の計測、2026-12-06 10:46〜11:40Z。worktree wf_de472209-c1e-2 の .qa/deck-order/（runs/ が SPAWN の開始 頭 3・base 3、GSI のベクトルタイルを 30 秒止めて歩道を先にした開始 頭 3・base 1、新宿三丁目の開始 2、北東へ 400 m 動いた読み込み（そのまま 頭 2・base 1、動かした後の道路網の build を 60 秒止めた held2 頭 2・base 1、止め方が新しい読み込みに効かなかった forced-drive・held-drive 頭 1 回ずつ）、run-*.log、check-ground.log（11:41〜11:47Z）・check-all*.log・run-tests-w4.log、probes/ が deckorder.mts・driveload.mts・mutate.py・summarize.py・run-*.sh、base-tree/ が base の写し）。DevTools は 5981・5986。worktree が消えても残るよう、本体の .qa/realism-design/deck-order-wt/ に写してある。.qa は git の外
    title: 歩道と床版の順の計測
    author: claude-opus-5-5/1m
  - id: deck-order-nits
    resource: レビューの指摘を入れた後の頭（127.0.0.1:5980、DevTools 5981）の計測、2026-12-06 12:59〜13:02Z、負荷平均 7〜16。本体の .qa/realism-design/deck-order-nits/（runs/forced-head-1.json が SPAWN の開始、runs/cut-forced-head-1.json が掘割の横 35.6712,139.7715 の開始。どちらも GSI のベクトルタイルを 30 秒止めた。probes/deckorder.mts は deck-order の同名に pavements_failed を足した写し、check-all.log）。.qa は git の外
    title: 歩道と床版の順の、レビューの指摘の後の計測
    author: claude-opus-5-5/1m
  - id: dem-fill-count
    resource: 枝 fix/terrain-fill-dem-blanks の作業木の .qa/dem-fill/（count-blanks.ts・count-blanks.json が 2 地域の空白の内訳、experiment.ts・experiment.json が p1・p2 と画素の埋め方の比べ、experiment2.ts・experiment2.json が近傍を先にした順と床版の端の地面、borders.ts・borders.json がタイルの境、seam-probe.ts、fill-time.ts・fill-time.json。地理院のタイルは .cache/gsi-dem と .cache/gsi-vt）。本体の .qa/realism-design/dem-fill/ に写してある。.qa は git の外
    title: DEM の空白の内訳と埋め方の試し
    author: claude-opus-5-5
  - id: dem-fill-tests
    resource: tests/demFill.test.ts（fillBlanks の陸・水面・テキスト版も空白・水際の奥から運ぶ岸・陸か水かを水際から運んだ近傍で決める・届かない所・巡ごと・替えない画素・空白の無いタイル、DemStore を地理院の stub で、取れなかったテキスト版を覚えない・404 は覚える）、tests/demCompute.test.ts（fill の仕事の Worker と替わりの道、テキスト版を渡さない）、tests/deckLanding.test.ts（節点の手前から陸の橋の端、ゆるい上りの先の節点まで伸ばさない、節点で 2 つに分かれた橋、開いた端の先、継ぎ目の外側の楔）、tests/log.test.ts（dem_blanks_filled・dem_text_failed）
    title: DEM の空白の埋めと床版の端の単体テスト
    author: claude-opus-5-5
  - id: dem-fill-run
    resource: scripts/qa/ground-consistency.ts（just check-ground）を、前は origin/main df49ac2（scan・perf は src を替える前の作業木、127.0.0.1:5960。spots・decks・water は df49ac2 の写し、127.0.0.1:5962）で、後は枝の頭（127.0.0.1:5960）で、2026-12-06 13:55〜16:10Z。前は本体の .qa/realism-design/dem-fill-before/（before.json が 2 つを合わせた比べる相手）・dem-fill-before-sdw/、後は dem-fill-after/（素の実行、59 合格・失敗 0）・dem-fill-after-vs-before/（--before、失敗 2 は高速道路の terrainAt の前の実行との比べで、地面が替わったので作りどおり）。床版の端を下ろす前の 1 本は dem-fill-after-nolanding/。テキスト版を止めた探り（text-blocked.ts・.json）、床版の端と街路の探り（deck-end-probe.ts、crossing-probe.ts、crossings-probe.ts・crossings-*.json）は .qa/dem-fill/。.qa は git の外
    title: DEM の空白を埋めた版のヘッドレスの計測
    author: claude-opus-5-5
  - id: dem-fill-r1
    resource: 枝 fix/terrain-fill-dem-blanks の作業木の .qa/dem-fill2/（2026-12-06 16:50〜19:10Z）。埋め方の試し（variants.ts・variants-lib.ts・variants-final.log、mask.ts は z16 の waterarea を 128 で塗った水域、pixels.ts・verts.ts は点の周りの画素と頂点）、レビューの道具での岸（shore-reviewer.log）、タイルの境（borders.json・borders-land.ts）、高速道路の build の地面（xw-compare.ts・xw-sites.ts・xw-variants.ts）、check-ground の base（cg-base/）と頭（cg-head-a は近傍だけ、cg-head-b は water.ts を戻した近傍だけ、cg-head-c は水際の奥の岸、cg-head-d はテキスト版も空白の所も奥の岸、cg-head-e は BANK_TOL を足した今の形、cg-head-f は今の埋め方で water.ts を戻した形、cg-final-plain・cg-final-vs は高速道路を作り直した後）、橋の端の歩道（paving.mts・paving-*.json）、床版の出入りの探り（crossat.mts・pavgrid.mts）。本体の .qa/realism-design/dem-fill-r1/ に写してある。.qa は git の外
    title: レビュー 1 回目の後の埋め方の試しと計測
    author: claude-opus-5-5
  - id: dem-fill-review-r1
    resource: 本体の .qa/realism-design/dem-fill-review-r1/（PR 3 のレビュー 1 回目、2026-12-06。rv/shore.mts・variants.mts・paving.mts・xwprobe.mts と、base と最初の版の頭の探り・撮影）。.qa は git の外
    title: PR 3 のレビュー 1 回目の計測
    author: claude-opus-5-5
  - id: dem-fill-r2
    resource: 作業木 wf_c6830d84-024-1 の .qa/dem-fill-r2/（枝 fix/terrain-fill-dem-blanks、origin/main 2399c01 の上の差分、2026-12-07 07:20〜10:00 JST。その後 6394f56 へ載せ替え、単体テストと台帳の探りを掛け直した）。xw-before（レビュー 2 回目の頭のデータ）・xw-a・xw-c（採らなかった形の作り直し）と regen*.log、xw-pier-diff.mts（橋脚の足のほかに違う値が無いか）、piers.mts・piers-tide.mts（レビューの道具と、平均潮位で数える版）と piers*.log、foot-variants.mts（足の決め方の比べ）、pier-neighbours.mts・moved-wet.mts、pierprobe.mts と piers/fix-*.png・.json（127.0.0.1:5960、DevTools 5961）、台帳の探りの cases-*.json と feet・holes・lanes・ledger の .log。本体の .qa/realism-design/dem-fill-r2/ に写してある。.qa は git の外
    title: 橋脚の足を測量まで下ろした計測
    author: claude-opus-5-5
  - id: dem-fill-review-r2
    resource: 本体の .qa/realism-design/dem-fill-review-r2/（PR 3 のレビュー 2 回目、2026-12-07、作業木の df49ac20 の上の差分。piers.mts・pierprobe.mts と piers/・piers.log が水域の中の橋脚の底、shore2.mts と shore/ が岸の画素と古川の撮影、farprobe.mts と far/ が遠景、cg-*/ が check-ground、ca-*.log が check-all）。.qa は git の外
    title: PR 3 のレビュー 2 回目の計測
    author: claude-opus-5-5
  - id: paving-order-tests
    resource: tests/pavingOrder.test.ts（PavingOrder の順の 10 通り、本物の Pavements と SerialWork で歩道が先に着いた読み込みと据え付けの最中に次の読み込みが着いた読み込み、WaterLayer.deckPointSteps の数と原点の移動）と tests/expresswayBore.test.ts の CutRelay.willRelay
    title: 歩道と床版の順の単体テスト
    author: claude-opus-5-5/1m
    author: claude-opus-5-5/1m
  - id: one-function-run
    resource: scripts/qa/ground-consistency.ts（just check-ground）の decks・water の段を、枝 fix/ground-one-function の開発サーバー（127.0.0.1:5960、DevTools 5961）で、src を触る前（= origin/main 055c8b9）に 1 本（2026-12-06 10:40〜10:53Z）、PR 2 の後に全段を --before 付きで 1 本（10:57〜11:12Z）。前は .qa/realism-design/one-function-before/（result.json、decks2/ が PR 1 の測り方を足した decks の再実行、before.json がその 2 つを合わせた比べる相手）、後は .qa/realism-design/one-function-after/（result.json、shots/。decks-ends/ は床版の端そのものの地面からの差を足した decks の再実行（11:31〜11:33Z）、wip/ は変異の記録 mutations.jsonl と差分の控え）。.qa は git の外
    title: 地面を 1 つの関数から読む（PR 2）のヘッドレスの計測
    author: claude-opus-5-5/1m
  - id: one-function-tests
    resource: tests/groundSource.test.ts（src の dem.heightAt・dem.sampleGlobal の呼び出しが許可リストと 1 件ずつ一致、main.ts の縁石が kerbAt 1 か所）、tests/drawnHeight.test.ts（drawnEllipsoidalAt が drawnHeightAt + その点のジオイドで、前の meshOf(heightAt) と傾いたジオイドで 1 mm 以内）、tests/groundReaders.test.ts（POI が渡された地面の上に立ち、地面が読めてから位置を覚える。都営バスの見える判定の点が渡された地面の 1.5 m 上、読めない所は原点の高さの 1.5 m 上）。tests/groundSource.test.ts は main.ts が高速道路の床版に DEM を groundAt、drawnEllipsoidalAt を terrainAt の順で渡すことも見る。変異 11 通り（2 つの入れ替え、都営バス・POI が地面を無視、groundLocal と debug の地面を DEM に戻す、ジオイドを外す、縁石を 3 か所のどれかで別に足す・外す）がすべて落ちる
    title: PR 2 の単体テスト
    author: claude-opus-5-5/1m
  - id: one-function-review
    resource: PR 2 の Fable のレビュー（2026-12-06）が前後のビルドで測った値。.qa/realism-design/ground-pr2-deck-race-results.json の pr2 の review.nits。駒形の段は街路の中心線 0.25 m 刻み、端そのものの浮きは床版の端 − そこの描かれた地面。.qa は git の外
    title: PR 2 のレビューの計測
    author: claude-fable（レビュー役）
  - id: one-function-recount
    resource: 節点の端も数えるように直した scripts/qa/ground-consistency.ts の decks・water の段を、前（origin/main 183c07c の写し、127.0.0.1:5942）に 1 本（2026-12-06 12:53〜12:57Z）、後（PR 2 を 183c07c に載せ直した作業木、127.0.0.1:5941）に --before 付きで 1 本（12:57〜13:00Z）。前は .qa/realism-design/one-function-recount-before/、後は .qa/realism-design/one-function-recount-after/（result.json）。前の実行は、最初の数え方でも数えた 46 の端で 055c8b9 の実行（one-function-before/before.json）と段が同じ（差 0.0005 m 以下）。p0 の節点の 2 つの端の周りの groundY・メッシュ・床版は後のビルドで 3 m おきに読んだ（同じディレクトリの probe-node-ends.mts、結果は probe-node-ends.json）。.qa は git の外
    title: 節点の端も数える check-ground の前後の計測
    author: claude-opus-5-5
---

# 高さを合わせる

PLATEAU の 3D Tiles は WGS84 の楕円体高、地理院の DEM は標高（東京湾平均海面）。地面は DEM の標高に**ジオイド高 N**（東京で約 34〜40m）を足して置く。[^dem-tiles]

- DEM は z15 の DEM5A（PNG 版）を使い、空白の画素は、DEM5A のテキスト版が陸と読む所はその値、水面と読む所とテキスト版も空白の所は水際の奥から運んだ岸の高さ、届かなければテキスト版・z14 の DEM10B、最後に 0（海面）で埋める（2026-12-06 から、2026-12-07 に改めた。前は DEM10B・0。下の「DEM の空白を測量で埋める」）。
- PNG は `createImageBitmap(..., { colorSpaceConversion: "none", premultiplyAlpha: "none" })` で読む。色変換が入ると、詰め込まれた標高のビットが壊れる。
- 実測で、LOD1 の建物底面と地形の差は中央値 −0.29m、10〜90 パーセンタイルで −1.10〜−0.10m だった。浮いてはおらず、わずかに埋まる程度。[^base-measure]

# ジオイド: 国土地理院 → EGM2008

|              | 国土地理院 ジオイド高計算 API                   | EGM2008（PROJ-data）                         |
| ------------ | ----------------------------------------------- | -------------------------------------------- |
| 都庁の値     | 37.099m                                         | 36.927m                                      |
| 35.6N 139.8E | 36.129m                                         | 35.948m                                      |
| 配布         | 格子値を同梱すると測量法の承認が必要な可能性    | パブリックドメイン                           |
| 取得         | CORS は `vldb.gsi.go.jp` のみ。混雑時に空の応答 | COG を HTTP Range で必要範囲だけ（14×15 点） |

差は約 0.17〜0.18m で、ゲームでは見分けがつかない。国土地理院のページは「不特定多数の者がジオイド・モデルを入手できる状態に置く場合」は申請が必要としていたため、EGM2008 に替えた。[^geoid-procedure] [^proj-egm]

# 降りた車はキネマティックにする（2026-10-04 追記）

「車を降りたら自分の車がなくなった」という報告があった。降車中も車は動的剛体のままで、AI の車・都営バス・救急車（いずれもキネマティック剛体）に押されると吹き飛ばされる。地形の当たり判定はプレイヤーの周囲 3×3 チャンク（約 1km 四方）にしかないので、そこから外れると落下もする。降車中は車をキネマティックにして、乗車時に動的へ戻すようにした。100m 歩いて離れても車が元の位置に残ることを確認した。

# DEM5A の凸凹をメディアンで均す（2026-10-04 追記）

平らな丸の内の広場や歩道が、ゆるく波打って見えた。DEM5A の高さから 44m 四方の平均を引いた偏差は、中央の 80% が ±0.2m 以内だった。しかし 1% 点で −1.57m、99% 点で +1.24m あり、1〜1.5m の盛り上がりとくぼみが点在していた。[^dem-roughness] 建物を除いた航空レーザの地表点が建物際や高架下で少なくなり、その補間の跡と見ている（原因は確かめていない）。

タイルを読んだ直後に 5×5 のメディアン（z15 で約 20m）をかけ、3×3 の二項フィルタで段差を丸めた。偏差は 1% 点 −0.99m、99% 点 +0.90m、10〜90% 点は −0.12〜+0.17m になった。[^dem-roughness] メディアンにしたのは、ガウシアンでは盛り上がりが広がるだけで、堀の石垣や盛土の段差まで丸まるため。孤立した 1.5m の突起が消え、5m の段差が 1 画素以内に保たれることを単体テストで確かめている。

# 水の上の地形（2026-10-05 追記）

川・運河・海の範囲では地形を描かず、水の上の三角形を衝突判定から除き、橋の上の地面は床版にした（[川・運河・海の水面](rivers-and-water.md)）。地形に使う DEM5A の PNG 版（2026-03 更新）は水面を空白にしていて、前は DEM10B（岸の高さ）か 0 で埋まった。2026-12-06 からは、テキスト版（2025-03 更新）で陸を埋め、テキスト版が測量時の水面を持つ水の上には岸の高さを入れる（下の「DEM の空白を測量で埋める」）。

# 地平までの地面（2026-10-05 追記）

近くの z15 のチャンク（1〜3.5 km）の先に、地理院の dem_png とシームレス写真の z10（3×3）か z11（5×5）で、地平まで（≥ 31 km）の粗い地面を足した。頂点は近くのチャンクと同じく ECEF（タイル中心からの差）で、曲率はそのまま入る。チャンクの「全部できている正方形」をシェーダーで切り抜き、正方形の外のチャンクは描かない。海は T.P. −1.5 m。ランドマークの基部（T.P.）は DEM5A と 0.15 m 以内で合い、同じ標高の遠い地面の頂点と 5 cm 以内に置かれる。詳細は [遠景](far-skyline.md)。

# 浮動原点

23 区は端から端まで約 30km ある。1 枚の接平面に置くと、15km 先で 10m 以上沈む（テストで確認）。

- ローカル座標は x=東、y=上、−z=北。
- 車（または徒歩の自分）が原点から 1.5km 離れたら、その地点を新しい原点にする。
- そのとき、車・カメラ・歩行者・AI 車・事故現場を ECEF を経由する剛体変換で移す。地形と建物の衝突判定はその場で作り直す。1 フレームでも地面の判定が無いと車が落ちるため。
- 窓のシェーダーは模様の周期 288m（3.2m・3.6m・24m の公倍数）で原点のずれを吸収し、付け替えても模様がずれないようにしている。

# 地面は 1 つ（2026-12-06 追記）

## 何が起きていたか

ゲームに地面が 2 つあった。[^floating-report]

- **描かれた地形のメッシュ**: 自車の当たり判定（terrain.ts のトライメッシュ）、アスファルト（roadSurface.ts、メッシュ + 0.10 m）、高速道路の床版の地形、護岸。
- **DEM の双線形**（`DemStore.heightAt`）: main.ts の `groundY`。歩道・交通の車・歩行者・信号・標識・街灯など約 30 の利用先が注入で受ける。

メッシュの頂点はタイル 1 枚を 64 × 64 に切った格子（約 15.5 m）で、**4 画素おきの画素 1 つの値そのもの**（terrainData.ts の `terrainSteps` が、`DemStore.loadTerrainInput` の 4 タイルを `sampleGlobal` と同じ式・演算順で整数の画素で読む。Worker に移す前は terrain.ts buildChunk が `sampleGlobal` を直接読んでいた。terrain-worker-performance.md）。各マスは b–c の対角で 2 枚の三角形。DEM が 15.5 m の中で折れていると、双線形とメッシュは折れの大きさだけずれる。報告の 3 点で −1.557 m（p0、築地虎ノ門トンネルの取付部の本物の掘割）、−3.851 m（p1）、+4.405 m（p2。p1・p2 は皇居の濠の周りで、DEM5A の PNG 版の空白を DEM10B で埋めた値が周りより 7 m 高い）。|差| > 0.3 m の街路は SPAWN の地域で 883 m、p0 の地域で 2,301 m。[^ground-unify]

## 何を変えたか（PR 1、枝 fix/ground-drawn-height）

- `groundY` の地形の枝だけを、描かれた面を読む `drawnGroundY`（src/world/terrainSurface.ts）に替えた。橋の床版（`water.deckAt`）が先、`nearY` の高架・掘割の枝もそのまま。利用先のファイルは触らない。
- `drawnHeightAt(dem: GridDem, lat, lon)` は純関数で、メッシュと同じ三角形の高さ（T.P.）を返す。頂点は `DemStore.vertex(i, j)` で、タイル `⌊i/64⌋` の画素 `4·(i mod 64)` を 1 回のタイルの引きで読む。
- null の約束: **三角形の 3 頂点のどれかのタイルが無ければ null**（0 を混ぜない）。タイルの東端・南端の 1 マスは隣のタイルも要る。buildChunk（`DemStore.loadTerrainInput`）は東・南・南東を一緒に読み込むので、描かれているチャンクの中では null は増えない。
- `drawnGroundY` はジオイドを照会点で 1 回だけ足す（メッシュは頂点ごと。15.5 m の中のジオイドは線形とみなせ、差は 1 mm よりずっと小さい）。
- `meshHeightAt`（`sampleGlobal` の読み手から、water.ts の護岸と scripts/expresswayTerrainProbe.ts が呼ぶ）は `drawnHeightAt` の薄い包みにして、式を 1 つにした。値は前とビットまで同じ（テストで確認）。
- 柵: tests/groundSource.test.ts が、main.ts の `groundY` の本体が `drawnGroundY(dem, frame, x, z)` をこの引数の並びで呼び、`.heightAt(`・`.sampleGlobal(` を呼ばないことを見る。**`groundY` の本体だけ**で、main.ts のほかの所（`LocalFrame` の原点、debug の `groundEllipsoidal`）は PR 2 まで DEM を読む。src 全体の柵（許可リストつき）は設計どおり PR 2 で広げる。
- **歩道を折れ目で切る**（同じ枝の 2 つ目のコミット。設計では別の PR だったが、合格線 5 がこれ無しでは通らないので積んだ。下の「確かめたこと」）: `Pavements.rebuildSteps` が、輪を三角形に割った後、`pavingOnCreases`（src/world/meshCreases.ts、純関数）で切る。メッシュの折れ目は格子の線 i = 整数・j = 整数と対角 i + j = 整数（`gridI`・`gridJ`、terrainSurface.ts。`drawnHeightAt` と同じ式）。
  - 輪の辺に、折れ目と交わる所の頂点を足す（縁石の上端も地面に沿う）。
  - 三角形は earcut のまま輪から作り、通る折れ目で凸の片に切って扇に割る。どの三角形もメッシュの三角形 1 枚の中に収まり、そこでは地面が平面なので、頂点で「地面 + 0.15」なら面のどこでも「地面 + 0.15」。人（groundY + 0.15）が舗装の上面に立つ。
  - 切った点は位置（0.1 mm）で 1 つにまとめ、隣の三角形と同じ点を使う（ひびが無い）。earcut は 1 直線に並ぶ輪の頂点（直線の辺の上の交点の多く）を三角形に使わないので、三角形の辺がその点をまたぐ。切るとその位置に落ちるので、輪の点をそのまま使う。こうして輪の辺がいつも三角形の辺になり、縁石と舗装が合う。
  - 歩道の座標は `drawnGridOf(frame)`（`drawnGroundY` と同じ `toGeodetic`）で格子に移す。`densify`（4 m）はそのまま。`contains` の索引は切る前の輪（頂点が少なく速い）。
  - `liftedHeights` は残す（橋の床版の上など、地面がメッシュでない所の持ち上げ）。切った歩道では読みが無駄になるので、重心が地面から 1 mm 以内の三角形は辺の中点を見ない。持ち上げは 1 巡だけにした（main は 2 巡）。重心の省略を入れる前（2 巡目の省略だけの版）は、三角形が 2.7 倍に増えた分だけ作り直しの CPU が 1.6 倍、いちばん長い切れ端が 2 倍だった。2 巡目は、1 巡目がどの見本の不足も 3 頂点ごと持ち上げて埋めるので、1 巡目の後に新しく見つける物が無い（見本の高さは頂点の高さの重み付きの和で、どの頂点もその三角形の不足以上に上がる。変異「2 巡目を見ない」がテストを通ったので、レビュー 3 回目の指摘で 2 巡目を消した）。切った後と持ち上げの間で `yield` し、広い多角形 1 つが 1 フレームを埋めないようにする。
  - 速さ: 折れ目の通らない三角形はそのまま返す（多くの三角形）。点の鍵は mm に丸めた x・z を 1 つの数にまとめる（文字列の鍵より速い）。
- `just check-ground`（scripts/qa/ground-consistency.ts）は設計の PR 1 の合格線をすべて合否で見る（前の版の `KNWN` はやめた）。p0 の歩道は、コライダーの上面と縁石の上端が groundY から 0.25 m 以内、そこに立つ人の足（groundY + 0.15）と舗装の上面が ±0.10 m。前の版の「PR 1 の前より悪くない」（同じ三角形の頂点を DEM で置き直してページの中で前を作る）は、三角形が変わったので前を作れず、外した。前の値は本物の base を走らせた数で残す。p0 は街灯・信号柱・標識の柱・歩道の頂点・人がいつも居るので、そこで 1 つも見えなければ失敗にする（private なフィールドの改名で検査が黙って n/a になるのを防ぐ）。

採らなかったもの:

- `meshOf(dem.heightAt)`: 1 回の照会で画素 12・ジオイド 3・緯度経度の変換 6 回になる。頂点の緯度経度を作り直すので、タイルの境で読み込み済みの判定が隣に倒れ、無いタイルの 0 を混ぜることがある。
- `Terrain.surfaceAt`: チャンクが描かれるまで null。一度だけ置く物（街灯・歩道）が DEM に立ったまま残る。
- メッシュの解像度を上げる: 三角形が 16 倍になる。上げても三角形の面と双線形は一致せず、読む関数を 1 つにする必要は残る。
- 歩道を切るのを別の PR に回す（前の版）: 歩道は長い三角形が掘割をまたぎ、コライダーが最大 1.41 m 浮いて合格線 5 に届かず、歩道の上の人は base より深く沈んだ（下の「前の版の歩道」）。PR 1 だけでは置いた物と歩道が食い違うので積んだ。pavements.ts の差分は `rebuildSteps` の数行・import・`liftedHeights` の 2 つの省略だけにし、切る処理は新しいファイルに置いた。下書きの #27（2026-11-14 から動いていない）と `.worktrees/street-repair` の未コミットの差分が同じループと `liftedHeights` を書き替えているため（重なるのは数行）。
- 輪の頂点を詰める（`EDGE_STEP` を短く）・メッシュを細かくする: 折れ目の両側の 2 点を結ぶ弦は、どれだけ短くても「勾配の変化 × 長さ ÷ 4」だけ面から離れる（p0 の掘割で 4 m なら 0.27 m、設計 6 章 6）。広い歩道の三角形は数十 m ある。
- `Pavements` に上面を返す関数を足して人がそれを読む: 人は直るが、コライダーの浮き（合格線 5）は直らない。
- `liftedHeights` で済ませる（頂点の持ち上げ）: 持ち上げた頂点が車道側の輪にあると縁石が高くなり、人は持ち上げた分だけ舗装に沈む（前の版の外れの半分がこれ）。
- main.ts で歩道の多角形を先に切る（`pavementsOffCuts` のように）: `rebuildSteps` は輪のすべての辺に縁石の面とコライダーの四角を立てるので、切った辺ごとに歩道の中に壁が立つ。
- 切った点を（辺, 折れ目）の組で 1 つにまとめる: 1 つの族で切った辺は次の族で切れ端ごとに切られ、両隣の三角形で切れ端の名前が違う。位置の鍵にした。

## 確かめたこと

単体テスト（tests/drawnHeight.test.ts・tests/meshCreases.test.ts。合成の DEM（tests/cityDem.ts）は 5 m の段・4 m の掘割・ゆるい勾配）:[^drawn-tests]

- チャンクの全頂点（i, j = 64 を含む）で、`vertex` が buildChunk の読む画素とビットまで同じ。格子点では画素の値そのもの。
- 散らばった点とタイルの境（境の上と ±1e-7 タイル）の 1,000 点超で、`drawnHeightAt` と包みの `meshHeightAt` が、変更前の `meshHeightAt` の式とビットまで同じ。
- null: タイルの南東の角のマス（63, 63）の 2 枚の三角形で、自分・東・南・南東のタイルを 1 枚ずつ欠かした 8 通り。a 側（a・b・c を読む）は南東だけ欠けても値があり、d 側（d・c・b）は自分だけ欠けても値がある。残りの 6 通りは null。値がある 2 通りは、4 枚そろった時と同じ値。`sampleGlobal` の包み（`meshHeightAt`）は、無いタイルを 0 と読んで引かれた値を返す。
- **本物のメッシュとの比較**: `Terrain.buildChunk` で作ったチャンクを `surfaceAt`（描かれた三角形の鉛直の交点）で読み、`drawnGroundY` と比べた。ジオイドは傾いた格子（北へ 0.01° で 1 m、東へ 0.01° で 0.5 m。SPAWN で既定値）にして、メッシュが頂点ごとに足すジオイドと、照会点で 1 回足すジオイドが同じになることも見る。原点から約 0.7 km で最大 0.7 mm、約 3 km で最大 3.8 mm（線 5 mm）。
- **歩道を折れ目で切る**（tests/meshCreases.test.ts）: 長い帯（120 m × 4.5 m。輪は角の 4 点だけで、earcut は 120 m の三角形を張る）と、穴のある広場（60 × 40 m、穴 15 × 10 m）を、原点から約 0.7 km の合成の地面で切った。
  - どの三角形も、角・辺の中点・1/4 の点・重心で「地面 + 0.15」から 1 mm 以内。同じ多角形を切らずに輪だけで割ると 0.25 m を超えて外れる（地面が十分に折れていることの確かめ）。
  - どの三角形もメッシュの三角形 1 枚の中にある。面積は穴を引いた多角形と同じ（小数 6 桁）、穴の中に三角形は無い。
  - 内側の辺はちょうど 2 枚、輪の辺はちょうど 1 枚の三角形が使う（ひびも T 字の継ぎ目も無い）。輪は元の角を順に保ち、交点が増える。
  - `Pavements.rebuild` を通すと、コライダーを上から射た当たりが 2,000 点超で groundY + 0.15 から 2 mm 以内、縁石の面の上端も 2 mm 以内。
  - `liftedHeights` は平面の上では頂点ごとに 1 回と三角形ごとに 1 回（重心）だけ地面を読み、高さを変えない（tests/pavements.test.ts）。重心が地面から 1 mm 以上外れていれば辺の中点も見て、辺の中点の高い山も覆う。山を越える長い三角形は前と同じく持ち上げる。
- 変異（ファイルをその場で書き替え、毎回戻して SHA-1 が同じことを確かめた）: 前の版の 7 本（`drawnHeightAt` の null の検査 6 つを `?? 0` に、main.ts の `groundY` を `dem.heightAt` に）に加えて、この版の変異がすべて落ちる（最後の版、`keyOf` を数の鍵にし `isCrossed` の速い道を足した後に走らせ直した。速い道をいつも「切らない」にする・1 本の折れ目を見落とすの 2 本も落ちる）: `drawnGroundY` がジオイドを (0, 0) で読む・緯度経度を 1/1000 度に丸めた所で読む（前の版のテストは通した）、main.ts の `drawnGroundY(dem, frame, z, x)`（前の版の柵は通した）、折れ目の対角の族を外す・i − j にする、輪の点を位置の鍵に入れない、位置で 1 つにまとめない。`liftedHeights` の省略の変異は、重心で必ず止める・重心で止めない・2 巡目を必ず見るの 3 本が落ち、「2 巡目を見ない」は通る（1 巡目の後に 2 巡目が見つける物は無いので、同じ動きの変異。上の「何を変えたか」）。[^review-r2]

ヘッドレス（scripts/qa/ground-consistency.ts、`just check-ground`。報告と同じ URL・種・構図。33 合格・失敗 0・n/a 7、終了コード 0（`KNWN` は無くした）。歩道を切った直後の 1 本（`liftedHeights` の省略の前、07:09〜07:15Z、run-0709z-fix-cut/）も同じ数）:[^ground-run]

| 見たもの                                                                                                          | 前（DEM の双線形）                                                                        | 後（描かれた面、歩道を切った）                                           | 線      |
| ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------- |
| 街路の中心線 2 m 刻みの \|surfaceAt − groundY\| の最大（SPAWN 22,872 点・45.8 km / p0 の地域 37,478 点・75.0 km） | 4.414 m / 3.401 m                                                                         | 0.0005 m / 0.002 m                                                       | 5 mm    |
| 同じ標本で 0.3 m を超える延長                                                                                     | 883 m / 2,301 m（報告と同じ数）                                                           | 0 m / 0 m                                                                | 0 m     |
| p0 の 50 m 以内の街灯 9（描かれた柱の根元）・信号柱 2・標識の柱 11（コライダーの根元）、立ち止まった歩行者        | 報告で歩行者 +1.48・−1.07 m                                                               | 足元 − 描かれた面（+ 歩道の 0.15）が全部 0.000 m                         | ±0.10 m |
| p1 の街灯 4、p2 の街灯 6                                                                                          | 報告で p1 の街灯 +3.42 m                                                                  | 0.000 m                                                                  | ±0.10 m |
| p0 の 50 m 以内の歩道の頂点 766（p1 は 48。切ったので前の 290・31 より多い）                                      | —                                                                                         | 上面 −（描かれた面 + 0.15 + 持ち上げ）が 0.000 m、持ち上げた頂点 0       | ±0.10 m |
| p0 の手前に `placeCar` で置いて（`placed` の印で選ぶ）止まった車の、描かれた原点 − アスファルト                   | 報告で 1.459 m（低い車の基準 0.76 m）                                                     | 自動二輪（原点が地面、基準 −0.10 m）で −0.107 m、基準から −0.007 m       | ±0.10 m |
| p0 の歩道のコライダー（30 m、1 m 刻みの 399 点）の上面 − groundY                                                  | base 1.799 m・0.25 m 超 298 点（レビューの本物の base）。歩道を切る前の頭 1.409 m・245 点 | 399 点すべて 0.150 m                                                     | 0.25 m  |
| 同じ所の縁石の面の上端（0.5 m 刻み）                                                                              | base 1.858 m・0.25 m 超 560 点。切る前の頭 0.558 m・208 点                                | 1,016 点すべて 0.150 m                                                   | 0.25 m  |
| 同じ格子で、そこに立つ人の足（groundY + 0.15）と舗装の上面の差                                                    | base 最大 0.246 m・0.10 m 超 51 点。切る前の頭 1.259 m・0.25 m 超 162 点                  | 399 点すべて 0.000 m                                                     | ±0.10 m |
| 1 地域分の groundY の時間（東京駅 2,929 点・吾妻橋 5,318 点、旧と交互に 24 回の中央値）                           | 2.800 ms・5.025 ms                                                                        | 2.700 ms（0.964 倍、24 回のうち 21 回速い）・4.913 ms（0.978 倍、20 回） | 1.1 倍  |

- p1・p2 では、信号柱・標識の柱・立ち止まった歩行者が 50 m 以内に居なかった（n/a で、合格には数えない）。p2 は 50 m 以内に歩道が無い。
- p0 の立ち止まった歩行者は 20 秒で 51 回・3 人、足元 − 描かれた面（+ 歩道の 0.15）が 0.000 m。歩いている人の足元（0.25 秒おきに地面を読む）は p0 で 90 回のうち最大 0.042 m、p1 で 24 回のうち 2 回が 0.10 m を超え最大 0.122 m、p2 で 30 回のうち最大 0.050 m。PR 4 の範囲で、合格線にしていない。p1 で `placeCar` で置いた車（10 t トラック）は撮った時 6.3 m/s でこぶ（勾配 約 30 %）を走っていて、地面が描かれた面から 0.491 m 上に遅れていた（`p1-float-car.png` は止まった車ではない）。
- 撮影（`p0-control-pavement.png`）: 前の 2 本で写っていた「高い縁石」と「舗装の模様が縦に伸びた急な面」が消え、掘割へ下る歩道が低い縁石のまま地面に沿う。`p1-float-pavement.png`（報告の構図。坂の下 2.2 m から見上げる）では板の縁が浮いて見える。ピンと、その周り 3・6 m の 16 点を読むと（p1probe.json）、歩道の上の 4 点はコライダーの上面 − メッシュが 0.150 m で、どれも水域でも床版でもない。板の南と西（ローカルの +z と −x）の 3・6 m の 8 点は水域（`isWaterLocal` が真）で、水の上は地形を描かないので、そこに見えるのは水面になる（その下のメッシュは −2.2〜−0.2 m で、こぶ（DEM10B で埋めた空白、PR 3）が水域の中へ盛り上がっている）。横から低く撮った `p1-float-pavement-side.png` では縁石が地面に着いていて、上からの `p1-float-pavement-above.png` では板が水際（護岸の内側）に接している。報告の構図で浮いて見えるのは、板の向こうに描かれた地形が無く水面が見えるためと見ているが、手前の縁がどう見えるかを画素で確かめてはいない。p1 の 30 m の歩道（48 点）のコライダーと縁石の上端は groundY + 0.150 m（result.json）。
- null の帯（タイルの東端・南端の 1 マスが隣のタイルを待つ）で 0 に置かれた物が無いかを、別の 2 ページ（SPAWN と p0 で開始、落ち着いて 15 秒後）で全部の歩道の頂点（48,692 個・91,269 個、開始点から最大 1.2 km）と街灯で見た（歩道を切る前の版）。歩道の頂点で地面が null の物は 0、交通の車も地面と 0.3 m 以内。開始・移動の後に車を置くのは、その下のチャンクの当たり判定ができてから（`terrain.hasColliderAt`）なので、置く所で null にはならない。レビュー 2 回目は、タイルの南東の角のマスから開始して、±200 m の格子・歩道の頂点 94,795 個で null 0 を確かめた。
- 地形の物理コライダー（Rapier のレイ。`surfaceAt` とは別の経路）と groundY の差は、p1 の周り 600 m の 5,445 点（p2 を含む）で最大 0.001 m、p0 の周り 5,967 点で 0.000 m（前の地面は最大 4.42 m・1.60 m）。止まっている交通の車の地面 − メッシュは最大 0.008 m。[^review-1306z]
- 信号柱と標識の柱は、置く側が縁石を足さない（`groundY` そのもの）。歩道の上では舗装の上面より 0.15 m 下に根元がある。今回は変えていない。

頭と本物の base（origin/main の main.ts と pavements.ts に戻した写し、別の開発サーバー）の交互の計測（p0 で 4 組、SPAWN で 2 組。負荷平均は 8〜18 で動いた。各回の値と負荷は ab.log）:[^ab-fix]

| 見たもの                                                                                          | base                                                                                                                                                     | 頭                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 歩道の 1 m 格子（30 m）・1.5 m 格子（150 m）・3 m 格子（400 m）で、舗装の上面 −（groundY + 0.15） | p0: 最大 0.246・0.224・4.307 m、0.25 m 超は 400 m で 308 点（p0 から (227, 269) m の歩道が 4.3 m 上）。SPAWN: 最大 0.110・0.146・0.606 m、400 m で 83 点 | p0・SPAWN とも全部（p0 7,272 点・SPAWN 4,473 点まで）0.000 m                                                                                                                            |
| 同じ格子で、舗装の上面 − メッシュ − 0.15（車から見た縁石の超過）                                  | p0 の 400 m で最大 4.549 m、SPAWN 0.586 m                                                                                                                | 0.000 m                                                                                                                                                                                 |
| 実際の歩行者 45 秒・0.5 秒おき、歩道の上で「舗装の上面 − 足」                                     | p0: 4 回で最大 0.165〜0.213 m、0.25 m 超 0 回。SPAWN: 最大 0.339・0.441 m、0.25 m 超 45・60 回（3,411・3,354 回のうち）                                  | p0: 最大 0.150〜0.156 m、0.25 m 超 0 回。SPAWN: 最大 0.158・0.209 m、0.25 m 超 0 回                                                                                                     |
| 同じく歩道の外で \|足 − メッシュ\|                                                                | p0: 最大 0.478〜1.752 m、0.25 m 超 115〜291 回。SPAWN: 最大 0.170・0.174 m、0 回                                                                         | p0: 最大 0.155〜0.207 m、0 回。SPAWN: 最大 0.153・0.161 m、0 回                                                                                                                         |
| 歩道の描く三角形（上面 / 縁石の面 × 4）とコライダーの三角形                                       | p0: 80,193 / 91,277 面、445,301。SPAWN: 44,039 / 48,677 面、238,747                                                                                      | p0: 217,897 / 131,134 面、742,433。SPAWN: 121,578 / 71,078 面、405,890                                                                                                                  |
| 歩道の作り直し（同じ多角形を 3 回、`FrameWork` の 4 ms の予算で）                                 | p0（多角形 5,538）: CPU 951〜955 ms、いちばん長い切れ端 5.3〜6.2 ms（1 回だけ 8.4 ms）、8 ms 超 0。SPAWN（多角形 2,319）: 545 ms、5.2 ms                 | p0: 910〜933 ms（0.97 倍）、5.7〜7.0 ms、8 ms 超 0。SPAWN: 525 ms（0.96 倍）、5.5 ms。重心の省略の前（2 巡目の省略は入っていた）は p0 1,513〜1,752 ms・10〜11 ms・8 ms 超 2〜3 回だった |

- 歩いている人の 0.15〜0.21 m は 0.25 秒おきに地面を読む遅れ（PR 4）。base の p0 の歩道の外の 1 m 超は、DEM に立つ人がメッシュの掘割の上で浮いていた所。
- **橋の床版の上の歩道**（SPAWN の ±700 m、1 m 格子で床版の上かつ歩道の上の 677 点、上面 −（床版 + 0.15））: PavementTiles から作り直した歩道では、頭 最小 −0.081 m・−5 cm より下 7 点・+0.25 m 超 2 点（最大 0.287 m）、base 最小 −0.122 m・9 点・29 点（最大 0.622 m）で、頭の方が床版に沿う。**ゲームが作ったままの歩道では頭の方が悪い**: −5 cm より下が頭は 6 回とも 344 点、base は 4 回のうち 3 回が 175 点・1 回が 9 点（最小はどちらも −0.86 m）。原因は前からある競り合いで、歩道の作り直しが同じ読み込みの道路網の据え付け（`water.setRoadsAsync` が床版を置く）より先に走ると、床版の上の歩道がメッシュ（川底）の高さで作られて残る（`pavements_built` が `road_network_built` より 7〜8 秒先に出た回を頭と base の両方で見た。order.mts）。負けた時に頭の方が広く沈むのは、切った歩道が川底の起伏に細かく沿うためと見ている。直し方（PR 1 には入れていない）: 歩道を同じ読み込みの `water.setRoadsAsync` の後に作り直す。確かめ方は、頭のゲームが作ったままの歩道の数が作り直した 7 点に下がること。[^ab-fix] 後の枝 fix/paving-after-decks で、歩道を同じ読み込みの床版の後に作るようにし、ゲームが作ったままの歩道が 7 点になった（下の「歩道は同じ読み込みの橋の床版の後に作る」）。
- 頭の歩道の上の格子は、レビュー 2 回目の切る前の頭（30 m で 0.25 m 超 162 点、150 m で 144 点）と base（0 点・0 点）のどちらよりも良い。[^review-r2]

**フレームの時間**（依頼の合格線「今の 1.1 倍以内」）:

- 交通・歩行者・街灯などが毎フレーム読む groundY は、20 秒の CPU プロファイルで 1 フレームあたり頭 0.06〜0.46 ms、base 0.04〜0.19 ms（呼び出し元の内訳では、目立つ回は自動運転の回り込みの判定 autoRecovery.ts の 1 回の動きで、レビューでは base の側に出た）。1 回の値段は上の表で旧の 0.97〜0.98 倍。
- ヘッドレスの Chrome はメインスレッドが休まず（20 秒のうち休みは 4〜8 ms）、1 フレームの CPU 時間は rAF の間隔そのものになる。p0 で頭 47.6・42.3・50.1・41.7 ms、base 37.8・38.2・38.6・46.5 ms（頭が遅いのは 4 組のうち 3 組、比 1.26・1.11・1.30・0.90）、SPAWN で頭 47.0・42.2 ms、base 50.2・44.7 ms（比 0.94・0.94）。下の見せる・隠すの計測の「見せる」窓を組にすると、頭 36.1・35.8 ms、base 37.0・34.0 ms（比 0.98・1.05）。負荷（8〜18）の揺れが大きく、p0 の 3 組の遅れが変更によるものか揺れかは、この測り方では分けられない。
- 歩道の三角形が増えた分（p0 で歩道 445,301 → 742,433、場面全体 3.26 → 3.60 M）の描画は、同じページで歩道を見せる・隠すを 8 秒ずつ 3 回交互にして測った。最初の窓（立ち上がり）を除くと、頭で見せる 36.1・35.8 ms / 隠す 35.6・38.2 ms、base で 37.0・34.0 ms / 36.4・34.5 ms。歩道の分は ±1.5 % の揺れに埋もれて見えない。
- 歩道の作り直しは、上の表のとおり base と同じ程度。予算（1 フレーム 4 ms）で分けるので 1 フレームの上限は変わらず、多角形 1 つは割らずに処理するので、いちばん長い切れ端が 頭 5.7〜7.0 ms、base 5.3〜8.4 ms（重心の省略の前は頭 10〜11.5 ms で、2 倍だった）。作り直しは道路の読み込みのたび（新しい地域へ移った時と、掘割の穴が届いた時）に走る。
- メインスレッドのスクリプトの時間（CDP `Performance.getMetrics` の ScriptDuration ÷ フレーム数、20 秒。物理の Rapier も入る）: SPAWN で 3 組、base 34.9・42.4・39.3 ms、頭 34.6・40.1・38.1 ms（比 0.99・0.95・0.97）。p0 で 2 組、base 35.8・34.9 ms、頭 42.6（この回の間に負荷平均が 9.6 → 27.3 に上がった）・32.1 ms（比 1.19・0.92）。メインスレッドが休まないので、これもフレームの時間とほぼ同じ物を測っている。[^ab-fix]
- まとめ: 頭と base の組 13 組（上の rAF 6 組、見せる窓 2 組、ScriptDuration 5 組）のうち、比が 1.1 を超えたのは p0 の 4 組（1.11・1.19・1.26・1.30、1.19 は負荷が上がった回）、ほかの 9 組は 0.90〜1.05。SPAWN では 5 組すべて頭が速いか同じ。p0 の遅れが変更によるものか負荷の揺れかは分けられていない。**フレーム全体が今の 1.1 倍以内かは確かめられていない。**
- 確かめていないこと: 実機の GPU でのフレーム時間。ヘッドレスは描画をソフトウェアで行うので、三角形の増えの重さは実機と違う。

回帰（設計 7 章）:

- street-drive（全 18 か所、頭 1 回）: 7 か所合格（wall-24039751-left、wall-45068169-left・-right、kasumi-24402611-84、control-two-way・-one-way・-narrow）。不合格と invalid の 11 か所はどれも、レビュー 2 回目の頭（歩道を切る前）と base が同じ場所で落ちた種類の内に収まる（azabudai-north-portal-over は respawned・under、kasumi-24402611-75 は respawned・stopped-short・under で 3 回とも交通の車との事故のため invalid、ほかは stopped-short と unplaced）。新しい種類は無い。control-narrow は合格（base は偽の `under`）。kasumi-895902565-865 の 1 回目は、測っている間に pavements.ts を書き替えて開発サーバーがページを読み込み直したため error になり、読み込み直しの後に始まった 2 回目を数えた。[^sd-r3]
- check-bicycles（頭、既定の 5 段・120 秒）: 30 合格・失敗 0（自転車と交通の車の間隔の最小 1.04 m、自動運転 1.10 m、重なり 0、人身事故の段も合格）。[^bicycles-r3]
- 前の版の頭と base の交互の street-drive の control-narrow（頭 3 回とも合格、base 3 回とも偽の `under`）とフレーム間隔は、ab-head-base/ に残る。[^ab-run]

## PR 2: 地面を 1 つの関数から読む（枝 fix/ground-one-function）

PR 1 の後も、`groundY` を通らずに DEM の双線形（`dem.heightAt`）を読む所が残っていた。これを描かれた地面に移し、src で DEM を直接読める所を柵で縛った。[^one-function-tests]

| 所                                                                               | 前                     | 後                                                                                          |
| -------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------- |
| water.ts `groundLocal`（橋の床版の両端の土手、水際から 12 m 以内の最も高い地面） | `dem.heightAt`         | `drawnGroundY`（groundY と同じ面）                                                          |
| 高速道路の床版の `terrainAt`（盛土の壁が当たる地面。expresswayDeck.ts、main.ts） | `meshOf(dem.heightAt)` | `drawnEllipsoidalAt`（新しい純関数。`drawnHeightAt` + その点のジオイド）。`meshOf` は消した |
| game/pois.ts `localPosition`（POI の位置）                                       | `dem.heightAt`         | 注入した `groundY`（橋の上では床版）                                                        |
| world/transit.ts `lifted`（都営バスの見える判定の点）                            | `dem.heightAt`         | 注入した `groundY`                                                                          |
| debug の `groundEllipsoidal`（視点表の `ref: "ground"`）                         | `dem.heightAt`         | `drawnEllipsoidalAt`                                                                        |

- 歩道の上の 15 cm（`KERB`）を足す 3 か所（歩行者・街灯・オービス）は、main.ts の `kerbAt` と `footY` の 1 か所にした。
- **柵**（tests/groundSource.test.ts）: src の `dem.heightAt(…)`・`dem.sampleGlobal(…)`（`this.dem.` も。受け手が `dem` の物だけ）を、呼び出しの文字列ごとに許可リストと照らす。1 件ずつなので、同じ文字列の 2 つ目も落ちる。受け手を `dem` に限るのは、同じ名前の別の関数（pavements.ts の `liftedHeights` の引数、src/expressway の `heightAt`）を拾わないため。許可リスト:
  - terrain.ts（メッシュを作る画素そのもの）
  - terrainSurface.ts の `meshHeightAt`（タイルを持たない標本器からの描かれた地面。護岸と scripts/expresswayTerrainProbe.ts。設計の一覧に無かったので足した）
  - water.ts `samplesAt`（水位。何も立たない）
  - main.ts の `LocalFrame` の原点 2 か所（見た目に出ない）
  - main.ts の高速道路の掘割の擁壁（`groundAt`、下）
- **掘割の擁壁は DEM のまま**（設計の表に無い。判断した）: `ExpresswayDecks` は `groundAt`（DEM）と `terrainAt`（描かれた地面）の 2 つを受ける。掘割の擁壁の天端（`sideGround`）は P2.7-5 から DEM を読む。tests/expresswayGradeStructures.test.ts の W3 が決めているのは「盛土は `terrainAt`、掘割は `groundAt` の引数を読む」ことだけで、main.ts が `groundAt` に何を渡すかは決めていない。測ると、擁壁の天端（DEM の最高点）は描かれた地面の最高点から −1.153〜+1.219 m（p0 の地域の掘割の 46 側）。描かれた地面に移すと出荷している掘割の擁壁が最大 1.2 m 動くので、別の PR にする。
- `DemStore.heightAt` は消していない（許可リストの所と scripts が読む）。

確かめたこと（ヘッドレス、`just check-ground` の全段。前は src を触る前の同じ道具の実行）:[^one-function-run]

- **橋の床版の端**（設計の合格線。床版の端の高さ − その先 2 m の描かれた地面。両方にアスファルトの 0.10 m が乗るので、アスファルトの段と同じ。端が道の節点にあるときの 2 m 先は、径間の向きの延長）: 2 地域の最大 1.883 → 1.837 m。どちらも p0 の節点の端で、床版が地面の下にある（下の「床版が地面の下」。前からある）。節点の端を数えなかった最初の数え方では 0.732 → 0.422 m だった（下の訂正）。[^one-function-recount]

  | 地域  | 端（緯度,経度）      | 前     | 後     | 節点 |
  | ----- | -------------------- | ------ | ------ | ---- |
  | SPAWN | 35.683511,139.762139 | −0.577 | +0.422 |      |
  | SPAWN | 35.683602,139.761666 | +0.067 | +0.351 |      |
  | SPAWN | 35.686996,139.769517 | +0.358 | +0.246 |      |
  | SPAWN | 35.685357,139.770549 | +0.159 | +0.066 | 節点 |
  | SPAWN | 35.684518,139.773081 | +0.085 | +0.052 |      |
  | SPAWN | 35.684385,139.771275 | +0.065 | +0.049 |      |
  | SPAWN | 35.685281,139.771003 | +0.037 | +0.045 |      |
  | SPAWN | 35.686176,139.770672 | −0.104 | +0.043 |      |
  | SPAWN | 35.686073,139.770318 | −0.147 | +0.038 |      |
  | SPAWN | 35.684882,139.771355 | +0.122 | +0.038 |      |
  | SPAWN | 35.684072,139.772959 | +0.151 | +0.007 | 節点 |
  | SPAWN | 35.687322,139.769779 | +0.190 | +0.005 |      |
  | p0    | 35.659085,139.762471 | −1.837 | −1.837 | 節点 |
  | p0    | 35.658977,139.762435 | −1.883 | −1.762 | 節点 |
  | p0    | 35.657963,139.762243 | −0.404 | +0.436 | 節点 |
  | p0    | 35.658767,139.762199 | +0.233 | +0.353 |      |
  | p0    | 35.658486,139.762139 | +0.732 | +0.299 |      |
  | p0    | 35.659246,139.762680 | −0.140 | −0.140 |      |
  - 端の 2 m 先がほかの径間の床版（区間の継ぎ目）の端は数えない（前も後も 10）。前と後で数に出入りした端は無い（`--before` の `moved` が空）。
  - **訂正（2026-12-06、PR 2 のレビュー）**: 最初の版は、2 m 先で `deckAt` が値を返す端をすべて継ぎ目として数えなかった（前 14、後 15）。節点の端では、`deckAt` の最も近い点が節点に留まり、2 m 先も自分の径間が答えるので、継ぎ目でない端が外れていた。p0 の 35.657963,139.762243 の端（前は節点の手前の 35.657978,139.762240）を「後のビルドで 2 m 先が別の床版になり、数から外れた」と書いたが、別の床版は無く、径間が節点まで伸びただけだった。後は床版が端で描かれた地面の 0.437 m 上、2 m 先との段は +0.436 m（前は −0.404 m）。最初の数え方にこの端だけを足すと、2 地域の最大は 0.436 m（前の 0.732 以下）。今は check-ground が径間ごとに `deckAt` の判定をなぞり、ほかの径間の床版だけを継ぎ目にする（なぞりと `deckAt` の食い違いは全ページで 0）。[^one-function-review][^one-function-recount]
  - **床版が地面の下**（前からある。PR 2 では直していない）: p0 の節点の端 35.659085,139.762471 と 35.658977,139.762435 は、床版が端で描かれた地面の 1.856・1.749 m 下にある（前 1.856・1.870 m）。groundY はそこで床版の高さ（−0.25・0.17 m）を返し、6 m 先の描かれた地面（1.9〜2.0 m）まで 1.8 m 上がる（後のビルドで 3 m おきに読んだ）。道路網ではどちらの節点にも区間が 1 本しか無く（行き止まり）、2 m 先は街路の続きではない。周りの点の多くは `isWaterLocal` が真なのに、メッシュは約 2 m を読む。原因は調べていない。
  - 4 つの端は前より大きくなった（+0.067 → +0.351、+0.233 → +0.353、−0.404 → +0.436、+0.037 → +0.045）。
  - 残る段の内訳（後のビルドで、床版の端そのものの高さ − そこの描かれた地面を測った）: 0.422・0.351・0.353・0.299 m の 4 つは、床版が端で描かれた地面に乗っている（差 0〜0.012 m）。段は端から 2 m 先までに地面が下がる分で、土手を「水際から 12 m 以内で最も高い描かれた地面」に取るので、端が高まりの頂に置かれる。その高まりが何か（濠の周りの PR 3 のこぶか、盛土か）は調べていない（p0 の 2 つは濠から遠い）。ほかは端で地面から離れている（p0 35.657963,139.762243 は床版が地面の 0.437 m 上、SPAWN 35.686996,139.769517 は 0.25 m 上、p0 35.659246,139.762680 は 0.374 m 下、上の 2 つの節点の端は 1.7〜1.9 m 下）。理由は調べていない。
  - PR 1 の測り方（街路の中心線 0.5 m 刻みで床版に出入りする所の groundY − 床版。上の「ほかに残るもの」の基準値）: SPAWN 13 か所で中央値 0.17 → 0.015 m・最大 0.928 → 0.294 m・0.3 m 超 4 → 0、p0 3 か所で最大 0.476 → 0.379 m・0.3 m 超 2 → 1。
  - 合格線の外で、4 か所の水位のページの橋の端の最大（節点の端も数える）: 駒形 0.743 → 0.378、両国 0.737 → 0.877、日本橋 0.662 → 0.315、御茶ノ水 0.536 → 0.317 m（最初の数え方では 0.558 → 0.378、0.269 → 0.178、0.662 → 0.246、0.536 → 0.317）。両国は節点の端 35.694198,139.789574 が +0.737 → +0.877 m（床版が端で地面の 0.711 → 0.852 m 上）で、前より悪い。原因は調べていない。段の大きさが前より増えた端はほかに 7 つ（駒形 2・両国 2・日本橋 2・御茶ノ水 1、増えは最大 0.127 m: 両国 35.694456,139.787974 の +0.051 → −0.178）。[^one-function-recount]
  - レビューで測った値と見立て（記録。直していない。段の値はどれも合格線の 2 地域の外）:[^one-function-review]
    - 駒形の交差点 35.71080,139.80449: 街路の中心線 0.25 m 刻みで 0.1 m を超える段が、駒形のページ全体で 5 → 9 か所（0.2 m 超は 5 → 6）。径間 35.71080,139.80449>35.71050,139.80435 が 32 → 36 m に伸びて節点で終わり、周りの街路に +0.324・+0.306・−0.219 m の段ができた。ここの最大の段は 0.698 → 0.324 m、端そのものの浮きは +0.700 → +0.167 m。根は節点で切れる床版。
    - 端そのものの浮き沈みが少し大きくなった端が 3 つ: 駒形 35.704072,139.795865 は −0.052 → −0.094 m、駒形 35.707935,139.798112 は −0.050 → −0.073 m、日本橋 35.682188,139.779617 は +0.209 → +0.236 m。原因は調べていない。
    - `drawnGroundY` は隣の DEM タイルがまだ無いとき、タイルの端の格子 1 マス（約 15.5 m）で null を返す（前の `dem.heightAt` は値を返した）。土手の標本がすべて null なら、床版は反対側の土手か「水面 + 余裕」で作られ、次に道路網を作り直すまでそのまま。再現はしていない（6 か所とも径間の集合は前後で同じ）。
    - POI は地面が読めた最初の位置を、原点が動くまで覚える。床版ができる前に橋の上の POI を読むと、床版の下の地面に置かれたままになる（前のビルドも川底の DEM で、悪化ではない）。

- **高速道路の terrainAt**（`?expressway`、実行時の `ExpresswayDecks` の `terrainAt` を、全チャンクのリングで床版の縁から 0・0.5 m と、掘割の擁壁が読む 3 点で、左右）: 前の実行との差は SPAWN の 5,520 点で最大 0.00001 m、p0 の 32,312 点で 0.00002 m。同じページで前の式（`meshOf(dem.heightAt)` をページの中に写した物。前のビルドでは本物の terrainAt と差 0）と比べても 0.00001 m。タイルの読み込みの境に掛かる標本は 0 点、null の食い違いも 0。
- **水位**: 駒形・両国・日本橋 T.P. +0.059 m（潮）、御茶ノ水 +0.2051 m（観測所）、描かれた水面の頂点 +0.059・+0.2096 m。前と同じ（water.ts の水位の所は触っていない）。
- PR 1 の合格線はすべて通ったまま（街路の標本 0.0005・0.002 m、p0 の柱・人・歩道・止めた車、p1・p2 の街灯、groundY の時間 0.969・0.990 倍）。n/a の 7 つ（p1・p2 に信号柱・標識の柱・立ち止まった人が居ない、p2 に歩道が無い）は PR 1 の記録と同じ。
- 単体テスト: `drawnEllipsoidalAt` は `drawnHeightAt` + その点のジオイドで、無いタイルで null。傾いたジオイドの合成 DEM で、前の `meshOf(heightAt)` と 1 mm 以内。POI は渡された地面の上に立ち、地面が読めてから位置を覚える。都営バスの見える判定の点は渡された地面の 1.5 m 上。変異 11 通りがすべて単体テストで落ちる（高速道路の床版の 2 つの関数の入れ替え、都営バス・POI が地面を無視、`groundLocal`・debug の地面を DEM に戻す、ジオイドを外す、縁石を別に足す・外す）。柵は src を触る前に、移す 4 つの呼び出し（POI・都営バス・`groundLocal`・debug の地面。高速道路の `terrainAt` は掘割と同じ呼び出しを `meshOf` に通していた）で落ちた。

## 残ること

### 前の版の歩道（記録。歩道を切って直した）

歩道を切る前の頭（レビュー 1・2 回目）は、合格線 5 に届かず、歩道の上の人が base より深く沈んでいた。直し方を選んだ根拠として残す。[^review-r2]

- 原因: 歩道の多角形は輪の頂点だけで三角形に割られる。earcut は 1 直線に並ぶ輪の頂点（4 m おきの頂点の多く）を使わないので、辺が 26〜83 m の長い三角形が掘割（15 m で 4 m 下がる、勾配 約 27 %）をまたいで平らに張り、`liftedHeights` が頂点ごと持ち上げた。
- p0 の 30 m: コライダーの上面 − groundY が最大 1.409 m・0.25 m 超 245/399 点（本物の base 1.799 m・298 点）。縁石の上端 0.558 m・208/938 点（base 1.858 m・560 点）。p0 を通る横断で歩道の上面 − アスファルトが 0.62〜0.82 m。
- 人（groundY + 0.15 に立つ）: 格子で 0.25 m 超が 30 m で 0 → 162/399 点、150 m で 0 → 144/3,728 点。実際の歩行者（45 秒、0.5 秒おき、歩道の上）は base 0/995・0/887 回に対し、頭 3/973 回（最大 0.37 m、p0 から 29 m）・0/941 回。前の版のこの文書の「0.25 m を超えて沈んだ人は居ない」「立ち止まった人は歩道の上に居なかった」は誤りで、頭の 3 回のうち 2 回は p0 から 29 m の歩行者が 0.28〜0.40 m 沈み、立ち止まった人も歩道の上で 7 回見えた（差 0.000 m）。
- 歩道の外の人は前の版から直っていた（描かれた面から 0.25 m 超: base 157/3,631・256/3,740 回 → 頭 0 回）。

### ほかに残るもの

- **橋の床版の端（PR 2 の基準値）**: SPAWN の地域の街路の中心線で床版を出る 13 か所の「床版 → 地面」の段は、前（DEM）中央値 0.03 m・最大 0.45 m・0.3 m 超 2 か所、後 中央値 0.17 m・最大 0.93 m・0.3 m 超 4 か所。段そのものは描かれたアスファルトに前からある（床版の端は `groundLocal` が DEM で決め、アスファルトはメッシュ）が、交通の車と人がそこで跳ねるのは PR 1 から。レビュー 1 回目の最悪の端では、base の車はアスファルトから約 1.03 m 離れていた（DEM の段 −0.10 m、メッシュ +0.93 m）。PR 2 で `groundLocal` をメッシュに替えた（中央値 0.015 m・最大 0.294 m・0.3 m 超 0。上の「PR 2」）。[^review-1306z]
- **開けた地面の判定を通る所が増える**: `isOpenGround` は、コライダーへのレイ（メッシュ）と groundY を 1.2 m で比べる。街路の脇（幅/2 + 1.2 m、6 m 刻み）で新旧の地面で比べると、p1 の周り 700 m で 10,196 点のうち 175 点（1.7 %）、p0 の周りで 18,219 点のうち 32 点（0.18 %）が新しく通る。p1 の周りは設計の見込み（0.3〜0.5 %）より多い（濠の周りのこぶ）。歩行者・街灯・標識がその分増える。[^review-1306z]
- **こぶ（PR 3）**: p1・p2 の 5 m のこぶはメッシュそのものにある。物と歩道はこぶの上でアスファルトとそろうが、こぶは残る。PR 3 で直した（下の「DEM の空白を測量で埋める」）。
- **動く物（PR 4）**: 交通の車は 0.3 秒おき、歩行者は 0.25 秒おきに地面を読むので、坂で遅れる（歩道の上の歩行者で最大 0.21 m、動く車は最大 0.25 m）。
- **歩道の三角形が多い**: p0 で描く三角形が 1.67 倍（上の表）。ヘッドレスのフレーム時間には見えなかったが、実機の GPU では測っていない。減らすなら、折れの小さい折れ目（隣り合う 2 枚のメッシュの三角形がほぼ同じ平面）を切らない形がある（誤差は折れの量で抑えられる）。今は切れる所を全部切る。
- **`liftedHeights` の省略**: 重心が地面に乗っている三角形は辺の中点を見ない（持ち上げは 1 巡）。切った歩道（どの三角形もメッシュの平面の上）では結果が変わらない。地面がメッシュでない所（橋の床版の上）では、重心だけが地面に乗り辺の中点が床版の上に出る三角形を見落としうる。床版の上の歩道を測ると、作り直した歩道で頭は base より床版に沿っていた（上の「橋の床版の上の歩道」。重心の省略を外した版でも同じ 7 点）。
- **earcut が使わない輪の頂点**: 4 m おきの頂点のうち、1 直線に並ぶ物は earcut が三角形に使わない（前から）。縁石の面だけが使う。折れ目と交わる点は、切った三角形の点として位置で拾い直すので、輪の辺は三角形の辺になる。4 m おきの点は折れ目の間にあり、面の上にあるので継ぎ目に段は無い。
- **check-ground は private なフィールドを読む**（街灯の `metal`・`lamps`、歩道の `meshes`・`body`・`materials`・`kerbMaterial`、人の `list`、交通の `cars`）。PR 2 の段も、橋の区間（`spans`）・水位（`levelAt`）・高速道路の `terrainAt` を private なフィールドで読む。AGENTS.md は撮影の道具に debug の読み口（src/debug/viewHooks.ts）を使うよう言うが、PR 2 では足さなかった: この道具のためだけの src の面になり、同じ探りを読み口の無い base のビルドにも掛ける必要があったため。p0 の n/a を失敗にして、改名で検査が消えないようにしている。
- **原点から遠い所の誤差**: `drawnGroundY` は照会点の楕円体の法線に沿って地面を読むので、原点から d 離れると、地面の原点の高さからの差 Δy × (d / 地球の半径) だけ横にずれた所の高さになる（勾配を掛けた分が誤差）。単体テストで 3 km・勾配 約 30 % で 2.9 mm（傾いたジオイドで Δy が 1.6 m 増えた所で 3.8 mm）。台地（Δy が 30 m 程度）の急な坂の 3 km 先では 5 mm を超えうる。ヘッドレスの 2 地域はどちらも原点の近く（開始点）で、3 km より遠い所や原点の付け替えの後は測っていない。
- **TerrainHeight（`surfaceAt`）は残す**。路面の作り直しが 1 回に 10 万回規模で読む速い道。2 つが同じ面を返すことは、上の街路の標本（5 mm）で守る。
- **フレーム全体の 1.1 倍**は、ヘッドレスでは描画がメインスレッドを埋めるので決まらない（上の「フレームの時間」）。決めるには、実機か、負荷を固定した計測が要る。

前からあるもの（PR 1 では触っていない）:

- SPAWN のページの 350 m より遠い街灯は、歩道が来る前の地面のまま 0.15 m 低い（`settle` が 350 m 以内しか置き直さない。streetLights.ts）。
- SPAWN の地域の歩道の頂点 48,692 個のうち 730 個（床版の上 570、その近く 160）が、今の地面で計算し直した高さと最大 1.636 m 違った（歩道を切る前の版）。[^review-1306z] 原因は、歩道の作り直しが道路網の据え付け（床版を置く）より先に走る競り合いと分かった: その回は床版の上の歩道がメッシュ（川底）の高さで作られ、道路網が後から床版を置いても作り直されない。base でも起きる（4 回のうち 3 回、床版の上 677 点のうち 175 点が −5 cm より下）が、歩道を切った頭では 6 回とも 344 点で、広さは base より悪い（上の「橋の床版の上の歩道」）。作り直すと直る（頭 7 点、base 9 点）。[^ab-fix] 枝 fix/paving-after-decks で直した（下の「歩道は同じ読み込みの橋の床版の後に作る」）。
- p2 から 227 m の 2 本脚の標識は、両脚が同じ根元の高さを使い、30 % の坂で埋まる（頭 0.27・0.61 m、base 0.50・0.84 m）。250 m 以内で根元が 0.10 m 超ずれる柱は base 33/111 本、頭はこの 2/118 本だけ。[^review-r2]
- 開始直後（ready の時点）の車は、p1 で描かれた面の 3.85 m 上、p2 で 4.41 m 下にある。原点の高さが DEM の双線形のため（src/main.ts の `LocalFrame` の原点、PR 2 で残す所）。街路に置かれた後は 0.79〜0.85 m で、car_respawned は出ない。両ビルドで同じ。[^review-r2]
- street-drive の 18 か所のうち 11 か所は、頭と base で同じ種類で不合格（既知の一覧と基準を渡していない）。[^review-r2]

# 歩道は同じ読み込みの橋の床版の後に作る（2026-12-06 追記）

## 何が起きていたか

`refreshRoads`（main.ts）は 1 回の読み込みで 2 本の鎖を始め、どちらも道路の待ち行列（`SerialWork`）で終わる。歩道のタイル（PLATEAU）→ 歩道の作り直しと、街路のタイル・規制・水 → worker の道路網 → 据え付け（`installRoadNetwork`。その `water` の段の `water.setRoadsAsync` が橋の床版を置く）。待ち行列は着いた順に走らせるので、どちらが先かは通信と worker の速さで決まる。歩道が先の回は、歩道が groundY を読む時にその読み込みの床版がまだ無く（開始では 1 つも無い）、床版の上の歩道が川底のメッシュの高さで作られ、後から床版が置かれても作り直されずに残った。[^deck-order]

- 歩道が先の回（base-1）: 歩道の作り直しが開始から 8.5 秒で終わり、据え付けはその 0.03 秒後に始まった（worker の道路網はもっと前にできていて、待ち行列で歩道の後ろに並んでいた）。SPAWN の ±700 m の床版の上の歩道 677 点のうち 344 点が床版 + 0.15 m より 5 cm 超下（最小 −0.864 m）。同じページで PavementTiles から作り直すと 7 点。
- 道路網が先の回（この日の base 2 回・頭 2 回）: 据え付けが 2.3〜4.4 秒で始まり、歩道はその後ろ。沈むのは 7 点。この日は歩道のタイルが据え付けより遅く着き（着いた時刻が分かる頭の 1 回は開始から約 19 秒）、SPAWN の 6 回のうち 4 回が道路網が先だった。前の計測（2026-12-06 09 時台）では頭の 6 回とも歩道が先だった。

## 何を変えたか（枝 fix/paving-after-decks）

- `PavingOrder`（src/world/pavingOrder.ts、フレームを持たない状態だけの型）が、歩道を作る時を決める。読み込みの番号（`roadLoadSerial`）ごとに、その読み込みの床版が置かれたか（`decksPlaced`、据え付けの `water` の段の直後に呼ぶ）を覚え、床版より先に着いた歩道は持って（`held`）、床版が置かれた時に返す。main.ts はそれを待ち行列に入れ直し、据え付けの後に作る（`order: "afterDecks"`）。
- `decksPlaced` に渡す番号は、build を始める時に街路のタイル（`roadLines`）と一緒に控え（`buildRoadNetwork`・`recenter` の `roadDataLoad`）、`installRoadNetwork(network, load)` で渡す。据え付けの `water` の段で今の `roadDataLoad` を読む形（最初の版）は、原点の付け替えや places.json の据え付けの途中で次の読み込みのタイルが着くと、前の読み込みのグラフの床版で次の読み込みの番号を置いたことにし、次の読み込みの歩道がその読み込みにしか無い橋の下で作られて残る（レビューの指摘。コードの読みと、main.ts の配線を写したモデルを乱数で 20 万通り × 2 設定回して 1,980 通りで起きた。頻度は乱数の設定次第で、ゲームでは未計測）。
- 移動（`warpTo`）は `roadLoadSerial` を進めるので、`pavingOrder.begin` も呼んで持っている歩道を捨てる（前は次の `refreshRoads` まで多角形の参照が残った。作られはしない）。
- 持つ歩道は待ち行列の外で待つ。待ち行列の中で待つと、床版を置く据え付けがその後ろに並んで動かなくなる。
- 床版が来ないと分かったら（道路網の失敗・null。`refreshRoads` の鎖が終わり、据え付けうる build が 1 つも残っていない）、床版なしで作る（`beforeDecks`）。build の数は `refreshRoads`・places.json・`recenter` の build を数える。原点の付け替えが読み込みの途中で始まると、読み込みの build は古くなって据え付けず、付け替えの据え付けが床版を置くので、鎖の終わりだけでは早すぎる。
- 例外: 車が街路に置かれるのを待つ間（開始、`needsStreetSpawn`、移動中の `warping`）は、着いた歩道をすぐ作る（`beforeDecks`）。街路に置く時は縁石から離し（`keepLeftOffset`）、縁石を 10 秒しか待たない（`hasKerbs`）ので、据え付け 1 回分遅らせると縁石なしで置かれる。その読み込みの床版が後で置かれたら（`decksPlaced` が `check` を返す）、床版の上の点（各径間の 2 m おき、`WaterLayer.deckPointSteps`）に歩道があるかを数え、あれば作り直す（`onDecks`）。無ければ作り直さない（`pavements_deck_check` の `outcome: "none"`）。その読み込みの終わりに穴（P9）の敷き直しが来る時は、敷き直しが床版の上で `lastPaving` を作り直すので、ここでは作り直さない（`outcome: "relay"`）。来るかは `decksPlaced` の時に決める: 今の読み込みの鎖の途中（`roadsLoading` で番号が今のもの）で、待っている穴が敷き直す範囲にある（`CutRelay.willRelay`。`take()` と同じ範囲の判定）。`hasPending` だけでは、移動で終わった読み込みの穴が次の読み込みまで残り、範囲の外なら敷き直されないので足りない。
- 同じ読み込みの床版がもう一度置かれた時（原点の付け替え、places.json の作り直し）は同じ床版なので、何もしない。
- ログ: `pavements_built` に `order`（`afterDecks`・`beforeDecks`・`onDecks`）、その時に立っていた床版の径間 `deckSpans`、着いてから作り始めるまで `sinceArrivalMs`、作り直しの `FrameWork` の数（`durationMs`・`cpuMs`・`maxSliceMs`・`yields`）。新しい `pavements_deck_check`（`deckSpans`・`onPaving`・`rebuilt`・`outcome`。`outcome` は `rebuild`・`none`・`relay`、`rebuilt` は前の記録と読み比べるため残した）。歩道の失敗（タイルの到着・持った歩道を返した後・床版の確認）は `road_network_failed` ではなく `pavements_failed`（`step` が `arrival`・`released`・`deckCheck`）。ログの失敗を拾う QA の道具 4 本（frame-attribution.ts・perf-road-worker.mjs・perf-road-streaming.mjs・perf-scene-matrices.mjs）の正規表現にも足した。`lastPavements` は `lastPaving`（多角形・区・番号・着いた時刻）に替えた。穴（P9）の敷き直しはそれを読む。

採らなかったもの:

- 床版を置くたびに歩道を作り直す（`relayCuts` の形）: 1 回の作り直しが SPAWN の周りで CPU 0.56〜0.81 秒（ヘッドレスで 137〜185 フレーム、壁時計 3.4〜10.9 秒）。街路は 300 m 走るごとに読み直すので、水の近くでは毎回 2 回作ることになる。今の形で 2 回作るのは、車が置かれるのを待つ読み込み（開始・移動）で床版が歩道の下にある時だけ。
- タイマーで歩道を遅らせる: 据え付けに入るまでが読み込みごとに違う（SPAWN の開始で 2.3〜10.5 秒、GSI のタイルを止めた回で 32〜33 秒）。
- 例外を「歩道が 1 つも無い時」（`pavements.count === 0`）にする: 移動（warp）では前の場所の歩道が残るので、着地の街路置きが新しい縁石を持たない。

## 確かめたこと

単体テスト（tests/pavingOrder.test.ts 14 本と、tests/expresswayBore.test.ts の `CutRelay.willRelay` 1 本）:[^paving-order-tests]

- `PavingOrder`: 歩道が先（持って、床版で返す。据え付けと読み込みの終わりで二重に返さない）、道路網が先（すぐ作る）、車が待つ間（すぐ作り、床版で `check`）、同じ読み込みの床版の 2 回目（何もしない）、build の失敗（鎖の終わりで返し、後の床版で `check`）、床版なしで終わった後に着いた歩道、原点の付け替えが読み込みの build を古くした（付け替えの据え付けまで持つ）、新しい読み込みが古い持ち物を捨てる・古い床版が新しい歩道を返さない、どの読み込みのタイルも読む前の床版（開始直後の原点の付け替え）に何も求めない、移動で古い読み込みの終わりを無視する。
- 本物の `Pavements` と `SerialWork` で main.ts の流れを小さく: 歩道の仕事が据え付けより先に待ち行列に着いても、コライダーの上面が床版 + 0.15 m。持たずに着いた時に作ると川底 + 0.15 m（直す前の競り合い）。
- 同じく、原点の付け替えが読み込み 1 のタイルを据え付ける途中（`water` の段の前）に読み込み 2 が始まってタイルと歩道が着く順: build の始めに控えた番号を渡すと、読み込み 2 にしか無い橋の上の歩道が床版 + 0.15 m。`water` の段の今の番号を渡すと川底 + 0.15 m。
- `CutRelay.willRelay`: 読み込みの間に待たせた穴が、範囲の中なら真、範囲の外（移動で読み込みが別の所へ行った）なら `hasPending` が真でも偽で、その時 `take()` も何も返さない。`hasPending` を返す形にすると落ちる。
- `WaterLayer.deckPointSteps`: 径間の 2 m おきの点を数え、歩道が横にあれば 0。原点が動いた後は今の座標で読む。
- 変異 9 本（持たない、build を数えない、`check` を繰り返す、点を今の座標に移さない、失敗の後の歩道を `check` に入れない、古い持ち物を捨てない、床版なしの読み込みを待つ、「無し」の印を読み込み 0 と同じにする、古い読み込みの終わりで返す）はすべて落ちる（.qa/deck-order/probes/mutate.py）。main.ts の配線そのもの（`installRoadNetwork` に控えた番号を渡す行、移動の `begin`、敷き直しが来る時の判定）は Node では落とせない。据え付けの最中に次の読み込みが着く順は、上の小さな写しのテストが決めるだけで、main.ts の行が戻っても落ちない。

ヘッドレス（開発サーバーの頭と、origin/main 055c8b9 の写しに歩道の作り直しの `FrameWork` の数の記録だけを足した base、SPAWN = 35.68075,139.76345、`?time=day&weather=clear&seed=20261110&expressway`。床版の上の歩道は歩道を作り終えて 25 秒静かになってから、上の 677 点（動いた読み込みは新しい場所の ±700 m の 2,419 点）で数えた）:[^deck-order]

| 読み込み                                                                      | base                                                                                       | 頭                                                                                                                                                        |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SPAWN の開始、そのまま（歩道が先 2 回・道路網が先 4 回）                      | 歩道が先の 1 回 344 点、道路網が先の 2 回 7 点                                             | 3 回とも 7 点（歩道が先の 1 回は `beforeDecks` → `pavements_deck_check` 径間 10・歩道の上 466 点 → `onDecks`、道路網が先の 2 回は `afterDecks` 1 回だけ） |
| SPAWN の開始、GSI のベクトルタイル（街路と水）を 30 秒止めて歩道を先にした    | 344 点（最小 −0.864 m）                                                                    | 3 回とも 7 点（最小 −0.081 m。どれも `beforeDecks` → 466 点 → `onDecks`）                                                                                 |
| 橋の無い所の開始（新宿三丁目、35.691,139.705）、同じく歩道を先に              | —                                                                                          | `beforeDecks` 1 回、`pavements_deck_check` 径間 0・歩道の上 0・`rebuilt: false`。止めない回も `afterDecks` 1 回だけ                                       |
| 開始の後に車を北東へ 400 m 動かした読み込み（車は待っていない）、そのまま     | 道路網が先、8 点（2,419 点のうち）                                                         | 2 回とも道路網が先で `afterDecks` 1 回、8 点（PavementTiles から作り直しても 8 点）                                                                       |
| 同じく、動かした後の道路網の build を 60 秒止めて、新しい場所の歩道を先にした | 歩道が前の読み込みの床版（径間 10）で作られて残り、339 点（最小 −0.43 m。作り直すと 8 点） | 2 回とも歩道を 64・68 秒持ち（`sinceArrivalMs`）、据え付けの後に `afterDecks`（径間 20）1 回、8 点                                                        |

- 歩道の作り直し 1 回のフレームの値段（SPAWN の開始の計測の `pavements_built` の `FrameWork`、2,320 多角形）: 頭 10 回で CPU 0.66〜0.75 秒・いちばん長い切れ端 5.6〜11.6 ms・156〜177 回の yield、base 3 回で 0.67〜0.72 秒・5.6〜14.5 ms・161〜169 回。同じ `rebuildAsync` と `new FrameWork()`（1 フレーム 4 ms の予算）で、1 回の値段は変わらない。切れ端の 8 ms 超は、GSI のタイルを止めた回の 1 回目の作り直し（頭 3 回・base 1 回、負荷平均 17〜37）だけ。増えるのは、車が待つ読み込みで床版が歩道の下にある時の 2 回目（SPAWN の開始で CPU 0.66〜0.71 秒、壁時計 8.8〜10.5 秒）。
- `just check-ground`（頭、2026-12-06 11:41〜11:47Z）: 33 合格・失敗 0・n/a 7（PR 1 の記録と同じ数）。groundY の時間は旧の 0.968・0.971 倍。
- レビューの指摘を入れた後（2026-12-06 12:59〜13:02Z、負荷平均 7〜16）:[^deck-order-nits]
  - SPAWN の開始、GSI を 30 秒止めて歩道を先に: 7/677 点（最小 −0.081 m、作り直しても 7）。`beforeDecks`（CPU 0.54 秒）→ `pavements_deck_check` 径間 10・歩道の上 466・`outcome: "rebuild"` → `onDecks`（CPU 0.50 秒）。前の頭 3 回と同じ。
  - 掘割の横（35.6712,139.7715）の開始、同じく GSI を 30 秒止めた: `beforeDecks`（5,645 多角形、CPU 0.96 秒）→ `pavements_deck_check` 径間 1・歩道の上 47・`outcome: "relay"` → `ground_cuts_relaid`（穴 24・歩道 5,645）。床版の上の歩道は 13/186 点（作り直しても 13）。レビューの計測（同じ開始で `onDecks` を挟んで 3 回、13/186 点）から作り直しが 1 回減り、沈む点は同じ。
  - `just check-all`: 終了コード 0（245 ファイル、3,573 件合格・4 件スキップ）。
- 車を街路に置いた所は、頭と base の 6 回とも (−5.3, 20.5) m（縁石があってもなくても同じ所）。歩道が先の回は歩道の後に置かれる（頭 10.7 秒、base 8.7 秒）。道路網が先の回は、頭も base も縁石を 10 秒待ちきれずに縁石なしで置く（10.1〜10.3 秒、前から）。

## 残ること

- 道路網が先に着く開始では、車が 10 秒の打ち切りで縁石なしに置かれる（base でも同じ。この日の SPAWN は 6 回のうち 4 回）。置いた所は縁石がある時と同じだったが、縁石が車線にかかる所では違いうる。
- 新しい場所の歩道は、その読み込みの据え付けの後に出る（持った分だけ遅れる。人は `pavementsChanged` で、350 m 以内の街灯は `settle` で後から歩道に乗り直す）。読み込みの中心から外れた所なので、遠くで数秒、人が縁石の分低く立ちうる。
- 穴（P9）の敷き直しは `lastPaving` を作り直す。読み込みの歩道を持っている間に敷き直しが走ると、前の読み込みの歩道を作り直す（前から歩道を 2 回作る所で、回数は増えない）。
- 作り直すかを床版の点が歩道の上にあるか（`onPaving > 0`）だけで決めるので、歩道が沈んでいなくても作り直す。例: 同じ橋が前の読み込みから立っている所への移動で歩道が先に着いた時。値段は作り直し 1 回（CPU 0.5〜0.65 秒）。直すなら、数える点で歩道の上面が床版 + 0.15 m より 5 cm 超下の時だけ数える（点ごとに床版の高さが要るので、この変更では入れていない）。
- 敷き直しに任せる判定（`outcome: "relay"`）は、`decksPlaced` の後に着いた穴では効かない（その読み込みでは作り直しの後に敷き直しも走る。前と同じ回数）。
- 原点の付け替えの build が失敗した時は、読み込みの終わりと付け替えの終わりのどちらか遅い方で床版なしで作る。付け替えの据え付けが床版を置いた回と、build の失敗の回はヘッドレスで起こしていない（単体テストだけ）。

# DEM の空白を測量で埋める（2026-12-06 追記、PR 3）

## 何が起きていたか

DEM5A の PNG 版（2026-03 更新）は水面と、その脇の陸の一部を空白にしている。前はそれを DEM10B で埋めていた。皇居の濠の周りでは DEM10B が 10〜15 m を返し、測量の隣の値（3.3 m・7.3 m）より 7 m 高い。この値が 5×5 のメディアンを通って残り、格子点がそこに当たると岸の三角形が 5 m 持ち上がった（p1 のメッシュ 4.21 m、周りの測量値 3.1〜3.5 m。p2 12.83 m、7.1〜7.6 m）。PR 1・2 で物はこのこぶの上でアスファルトとそろったが、こぶそのものは残っていた。[^ground-unify]

## 数えたこと（空白の内訳）

2 地域（SPAWN と p0、それぞれ 3 × 3 タイル・589,824 画素）で、PNG 版の空白を (a) ゲームの水域（water.ts と同じ地理院 waterarea を z16 で 512 に塗った面）の中、(b) 水域の外でテキスト版に値がある、(c) 水域の外で両方の版が空白、に分けた。テキスト版は 18 枚とも読めた。[^dem-fill-count]

| 地域  | 空白   | (a) 水域・テキスト版に値 | (a) 水域・テキスト版も空白 | (b)   | (c) |
| ----- | ------ | ------------------------ | -------------------------- | ----- | --- |
| SPAWN | 36,387 | 34,858                   | 0                          | 1,529 | 0   |
| p0    | 47,118 | 15,620                   | 30,606                     | 872   | 20  |

- (c) は p0 の 20 画素だけ（15/29105/12906、海沿いの陸）。p0 の (a) のテキスト版も空白の 30,606 画素は、29105/12906 の海（30,093）と 29105/12905 の運河の一部（513）。
- テキスト版で埋めると、(b) の画素は前より中央値 4.0 m（SPAWN）・3.5 m（p0）低くなる（DEM10B が高かった）。(a) のテキスト版に値のある画素は中央値 5.2 m・4.7 m 低くなる（DEM10B の岸の高さ → 測量時の水面）。

## 何を変えたか（枝 fix/terrain-fill-dem-blanks）

- 埋めは src/world/demData.ts の純関数 `fillBlanks(png, { surveyed, coarse, quarter })` 1 つにした（2026-12-07 に下の「レビュー 1 回目の後」で順を改めた）。
  1. PNG 版の値を空白へ 1 画素ずつ内側へ運ぶ（値のある 8 近傍の平均、16 巡、`BLANK_REACH`、約 62 m。巡ごとに巡の前の値を読むので、訪ねる順に依らない）。これを「近傍」とする。
  2. 空白ごとに、テキスト版の値が近傍より `SURFACE_DROP`（0.5 m）以上低ければ測量時の水面、そうでなければ陸と見る。陸ならテキスト版の値（案 A）。
  3. 水面と、テキスト版も空白の所は、岸の高さを入れる。岸は、PNG 版の空白から `BANK_RIM`（2 画素）以内の画素（水際。測量で水路へ引き下げられている）を外して、その奥の PNG 版の値を同じように運んだもの（18 巡）。奥に何も無ければ近傍。テキスト版の無い（取れない・地理院に無い）タイルでは、陸と水を分けられないので、すべての空白に近傍（水際そのものから運んだ値）。
  4. 岸にも近傍にも届かない所はテキスト版の値（川の真ん中の水面。地形は描かない）、それも無ければ DEM10B（z14 の 4 分の 1）、最後に 0。
  - PNG 版に値のある画素は替えない。空白の無いタイルはビットまで同じで、テキスト版も DEM10B も取りに行かない。数はログ `dem_blanks_filled` の `pixels`（`surveyed` テキスト版、`bank` 水面の所に岸、`near` テキスト版も空白の所に岸か近傍、`coarse`、`zero`）。
- `DemStore.fetchRaw`（src/world/dem.ts）は、空白のあるタイルだけ、テキスト版（`loadSurveyed`。水位が読むものと同じ約束で、水に接するタイルは通信が増えない）と DEM10B を同時に待ち、`DemCompute.fill`（Worker の `fill` の仕事。Worker が使えなければ同じ埋めを 1 巡ずつ `FrameWork` で）で埋めてから平滑する。テキスト版の配列は Worker へ写すだけで渡さない（`surveyedAt` が同じ配列を読む）。テキスト版の取得の失敗（404 でないもの）は覚えず、次にそのタイルを要る所が取り直し、`dem_text_failed`（warn、`key`）を出す。404 は覚える。
- scripts/demTiles.ts の `BuildDem.raw` も同じ関数を呼ぶ。テキスト版は .cache/gsi-dem に `dem5a-15-x-y.txt` で貯め、404 は空のファイルで覚える。404 以外の失敗は投げる（出荷のデータが偶然の失敗に左右されないように）。
- 高速道路のデータ（ビルド時に同じ地面を読む）は作り直した（[高速道路の生成](expressway-generation.md)「DEM の空白の埋め方を替えて既定範囲を作り直した」）。
- **橋の床版の端を地面に下ろす**（src/world/water.ts）:
  - `bankFrom`: 土手を探す歩みを、陸に上がった後は節点の先へ進めない（陸に上がった先に節点があれば、節点が最も遠い土手）。土手は、水際から 12 m の内で地面が最も高い所から `BANK_TOL`（0.1 m）以内に最初に入る所（前は最も高い所）。床版は水の上の区間にしか描かないので、節点の先の土手に合わせた床版は節点で街路の上に浮いて終わり、ゆるい上りの先の節点まで伸びた床版は、半幅（最大 20 m）で節点に集まる街路にかぶさった（SPAWN の一石橋の脇の川沿いの街路が節点から 20 m で床版から 0.4 m 下りた）。
  - `deckHit`（`deckAt` と高欄の `otherDeckAt`）: 節点で終わる端の先は、ほかの径間がその節点へ届く時（継ぎ目）だけ床版とする（`markOpenEnds`、届くは 1 m の余裕）。前は節点へ切り詰めた最も近い点で、端の先の半幅の円盤が床版と答え、そこに床版は描かれていなかった。check-ground の `covers` も同じ規則にし、`deckAt` との食い違いを数えて 0 であることを見る。
  - 今の埋め方で water.ts の 2 つを外すと（2026-12-07、`cg-head-f`）、床版の端の段の最大が SPAWN 0.522・p0 2.124・両国 1.181・日本橋 0.522・御茶ノ水 0.364 m（base は 0.422・1.837・0.877・0.315・0.317 m）、出入りの 0.3 m 超が p0 4・日本橋 8・皇居の濠 5（base 2・4・4）で、14 項目が base に負ける。岸が平らになっても要る。

採らなかったもの:

- **テキスト版の値を水の中にもそのまま入れる（最初の版）**: 岸をまたぐメッシュのセル（約 15.5 m）が水面へ傾き、岸が水際まで沈んだ（水域に隣り合う陸の画素の描かれた地面が前より中央値 −1.85 m（SPAWN）・−1.44 m（p0）・−1.00 m（両国）、日本橋川の岸 35.688272,139.76826 が 4.91 → 0.14 m）。幅の広い橋の脇の段（SPAWN 35.684877,139.771577 で −0.86 m）、橋の端の周りの歩道の段（SPAWN のページで 0.3 m 超が 13 → 147 か所）の根も同じ（PR 3 のレビュー 1 回目）。[^dem-fill-review-r1]
- **ゲームの水域（地理院 waterarea の z16 の面）で水と陸を分ける**: DEM の水は水域の面より最大 4 画素（約 15 m）外へ広がる所がある。日本橋川の岸 35.688272,139.76826 は水域だけで分けると 0.54 m（土手は 3.7〜3.9 m、テキスト版の 0.1 m が水域の外の陸に入る）。水域を PNG 版の値の種から外す形（`mseed`）は、両国の橋の脇（35.695989,139.785713）の地面を 2.50 → 3.56 m に上げたが、水際を外す今の形でも 3.13 m（base 3.23 m）になり、高速道路の古川の測点は中央値 −1.67 m（今の形は −0.58 m）。DemStore が空白のあるタイルごとに z16 のベクトルタイル 4 枚（描画の 5 × 5 チャンクでは約 75 枚が道路・水域の読み込みの外）を待つ値段に見合わない。[^dem-fill-r1]
- **近傍だけで岸を入れる（水際を外さない）**: 水際の画素が水路へ引き下げられているので、水の中が水際の高さになり、岸の陸の画素が前より中央値 −0.93 m（SPAWN）。歩道の段は SPAWN のページで 147 か所（最大 0.74 m）、日本橋のページで 2,097 か所（base 810）残った。
- **陸か水かも水際の奥の値で決める**: p1 の陸（テキスト版 3.1〜3.3 m）が奥の高い土手に比べて水と見え、3.76 m（線 3.1〜3.5 m）に上がる。閾値を 1.5 m にしても 3.73 m。p2 も 7.8 m を超える。
- **水の中は岸の最高点を広げる（最大値の膨張）**: 皇居の濠の向こう岸（皇居側の高い石垣）の値が濠を渡って p2 へ届き、DEM10B のこぶと同じことになる。
- **床版を節点の先の土手まで描く**: 節点で交わるほかの街路に段ができる（PR 2 のレビューで駒形の径間が節点まで伸びて周りの街路に 0.2〜0.3 m の段が出たのと同じ）。
- **テキスト版を待つのに時間切れを付ける**: PNG 版と DEM10B にも無い。止まった要求はタイルを止める（前と同じ）。

## 確かめたこと（2026-12-07、レビュー 1 回目の後）

単体テスト（tests/demFill.test.ts・tests/demCompute.test.ts・tests/deckLanding.test.ts・tests/log.test.ts）:[^dem-fill-tests]

- テキスト版が陸と読む空白はその値、近傍より `SURFACE_DROP` 以上低い（水面）所は岸の高さ、テキスト版も空白の所も岸の高さ。岸は水際（`BANK_RIM`）の奥から運ぶ（水際の 1 m の画素は替えず、9 画素幅の水路が 4 m の土手の高さになる）。陸か水かは水際そのものから運んだ近傍で決める（p1 の形: 3.3 m の水際の奥に 4.5 m の上りがあっても 3.2 m の陸はテキスト版のまま）。岸に届かない川の真ん中はテキスト版の水面で、DEM10B を先に使わない。奥に何も無い所は近傍を巡ごとに運ぶ（同じ巡で埋めた隣を読まない）。16 巡で届かない所は DEM10B の 4 分の 1、その空白は 0。PNG 版に値のある画素は替えない。空白の無いタイルはビットまで同じ。
- `DemStore` を地理院の替わりの stub で: 埋めて平滑したタイルが `smoothGround(fillBlanks(…))` とビットまで同じで `dem_blanks_filled` の数（陸・岸・近傍が全部出る）が合う、テキスト版が取れなければ近傍と岸だけ、取れなかったテキスト版は warn を出して次に取り直す、404 は 1 回だけ聞いて warn を出さない、空白の無いタイルは PNG 版だけを取りに行く。
- 床版の端: 陸が節点の手前から始まる橋は節点で街路の上に立つ、ゆるい上り（1 m に 1 cm）の先の節点まで伸ばさず最初に土手の頂から 0.1 m 以内に入る所に下りる、節点で 2 つに分かれた橋の 2 つの片が同じ土手で継ぎ目の高さが合う、節点で始まる橋の端の先は街路、継ぎ目の外側の楔は床版のまま。
- 変異: 陸か水かを水際の奥の値で決める・水面の所に近傍を入れる・テキスト版も空白の所に近傍を入れる・`BANK_RIM` を 0 にする、`BANK_TOL` を外す、取れなかったテキスト版を覚える、テキスト版の無いタイルでも奥の岸を使う、の 7 本がそれぞれ 1〜4 本のテストで落ちる（.qa/dem-fill2 で 1 本ずつ当てた。最初の版の変異 16 本は当て直していない）。

純関数で（Node、.qa/dem-fill2/variants512.ts。水域はレビューと同じ z16 の waterarea を 512 で塗った面で、画素の組はレビューの数と同じ。old は DEM10B の埋め、旧頭は最初の版）:[^dem-fill-r1]

| 見たもの                                                                  | old                     | 旧頭                                              | 今                                               |
| ------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------- | ------------------------------------------------ |
| p1・p2 の描かれた地面（T.P.、線 3.1〜3.5・7.0〜7.6 m）                    | 4.21・12.83 m           | 3.18・7.07 m                                      | 3.22・7.09 m（テキスト版が無い時 3.24・7.33 m）  |
| 日本橋川の岸 35.688272,139.76826（土手 3.7〜3.9 m）                       | 4.91 m                  | 0.14 m                                            | 3.86 m                                           |
| 水域に隣り合う陸の画素の描かれた地面 − old、中央値・p5（SPAWN・p0・両国） | 0                       | −1.85・−1.44・−1.00 m（p5 −4.77・−3.61・−2.15 m） | −0.22・−0.35・0.00 m（p5 −2.59・−1.99・−0.89 m） |
| 同じ画素の描かれた地面 − その画素の測量値、中央値                         | +1.45・+0.79・+0.54 m   | —                                                 | +0.63・+0.28・+0.46 m                            |
| 潮の届く水に隣り合う陸の画素で T.P. +0.97 m より下（レビュー 2 回目の数） | 0/408・33/1541・29/1179 | —                                                 | 3/408・174/1541・34/1179                         |

- old は岸の陸を測量値より中央値 0.5〜1.4 m 高く描いていた（DEM10B が水の中に土手より高い値を入れていた）。「old からの下がりが 0」は測量に照らすと正しさの線にならないので、測量値との差を並べた。
- 最後の行は、レビューの道具（rv/shore.mts: SPAWN・p0・両国の周りの 3 × 3 タイルで、水域に隣り合う陸の画素の描かれた地面）でレビュー 2 回目が数え直した数。最初に書いた「34/2965 → 325/2965」「33/2009 → 48/2009」（旧頭 1085・593）は variants512.ts が別に選んだ画素の組で、表の他の行と同じ組ではなかった（下の「訂正」）。SPAWN の 0 → 3（408 中）はどちらでも同じ。[^dem-fill-review-r2]
- p0 の潮の届く岸の 174 画素の多くは、古川（実装者の組で下がりの大きい 5 点はすべて古川、35.653129,139.748518 など）のように PNG 版そのものが水路の中に水面の値（−0.6 m）を持つ所。空白はその値に引かれた近傍で陸と見え、テキスト版の水面（−0.5 m）が入る。PNG 版の値は替えない約束なので、ここは前（DEM10B の空白がメディアンで勝っていた）より低い。

ヘッドレス（`just check-ground --phases scan,decks,water --before <base の result.json> --ground-moves`。base は origin/main df49ac2 の写し（src・scripts・高速道路のデータが origin/main とバイト一致）を 127.0.0.1:5962 で、頭は 127.0.0.1:5960 で、同じ道具で 2026-12-06 17:05〜19:05Z。高速道路を作り直した後の頭は cg-final-vs）: 58 合格・失敗 0。素の実行（全段、cg-final-plain）は 59 合格・失敗 0・n/a 10（p1・p2 の信号柱・標識の柱・立ち止まった人、p2 の歩道と横断。前と同じ類）、groundY の時間は旧の 0.993・0.993 倍、p1 の横断の歩道の上面 − アスファルトは 0.05 m（3 点）。[^dem-fill-r1]

| ページ   | 床版の端の段の最大 | 出入りの 0.3 m 超 | 出入りの段の最大 |
| -------- | ------------------ | ----------------- | ---------------- |
| SPAWN    | 0.422 → 0.213 m    | 0 → 0             | 0.294 → 0.187 m  |
| p0       | 1.837 → 0.114 m    | 2 → 0             | 0.379 → 0.042 m  |
| 駒形     | 0.378 → 0.372 m    | 4 → 0             | 0.324 → 0.139 m  |
| 両国     | 0.877 → 0.297 m    | 5 → 0             | 1.069 → 0.034 m  |
| 日本橋   | 0.315 → 0.188 m    | 4 → 1             | 0.571 → 0.389 m  |
| 御茶ノ水 | 0.317 → 0.047 m    | 1 → 0             | 0.426 → 0.035 m  |
| 皇居の濠 | 1.812 → 0.524 m    | 4 → 3             | 0.688 → 0.340 m  |

- 出入りは節点も標本にした数え方（下の「訂正」）で、base も同じ道具で数え直した。
- 街路の中心線の勾配 15 % 超: SPAWN 160 → 35 m（新たに 15 % を超えた組 0）、p0 637 → 605 m（0）。10 % 超は 307 → 142 m・1,101 → 1,030 m、30 % 超は 41 → 0 m・254 → 248 m。
- 水位と描かれた水面の頂点は 5 か所とも同じ（駒形・両国・日本橋 T.P. +0.059、御茶ノ水 +0.2051、皇居の濠 +6.99 m）。
- チャンクがテキスト版を待つ時間（`DemStore.fetchRaw` はテキスト版と DEM10B の遅い方を待つ）: レビュー 2 回目の実行のログ（`dem_blanks_filled` 829 行・159 タイル、マシンの負荷平均 30〜100）で、テキスト版が DEM10B より後に着いた分の待ちが p50 94 ms・p90 397 ms・p99 1.58 s・最大 3.78 s。テキスト版の取得の失敗（`dem_text_failed`）は 0。負荷の低い時の値は測っていない。[^dem-fill-review-r2]
- 橋の端から 25 m 以内の歩道の上面を 1 m 格子で読んだ隣との差（レビューの道具 rv/paving.mts）: SPAWN のページで 0.3 m 超が 5 端・13 か所（最大 0.35 m）→ 0（最大 0.22 m）、日本橋のページで 33 端・810 か所（最大 1.31 m）→ 0（最大 0.29 m）。
- タイルの境（.qa/dem-fill/borders.ts、2 地域の 4 × 4 タイル、空白から 16 画素以内の境のマスの頂点の差が 1 m 超）: 両方の頂点が陸で 28 → 29（SPAWN）・23 → 24（p0。旧頭 35・27。1 m を新たに越えたのは 1.15〜1.36 m の 3 マス）、片方が水の中で 26 → 31・14 → 14（旧頭 47・29）、両方が水の中で 4 → 85・2 → 45（岸の高さを運ぶのはタイルの中だけで、川がタイルの境に沿う所では片方が岸、片方が水面になる。水の上は描かず当たりも無い）。

## 橋脚の足を測量まで下ろす（2026-12-07、レビュー 2 回目の後）

何が起きていたか: 埋めは水の上に岸の高さを運ぶ（テキスト版が水面と読む所と、テキスト版も空白の海）。高速道路の橋脚の足はビルドの地面（`BuildDem.heightAt`）に立つので、ゲームの水域の中に立つ橋脚の底（地面 − 0.6 m）が水面より 1 m 超上のものが 101 → 208 本（349 本中）に増え、base で水面に届いていた 243 本のうち 114 本が 1 m 超浮いた（台場の取付け 4848762:37 s 3850 の地面 0 → 5.63 m、高浜運河 45021972:10 は 0.94 → 4.34 m）。[^dem-fill-review-r2]

何を変えたか:

- `fillBlanks` が `bed` も返す: 埋めや水際が持ち上げる前の測量そのもの。空白ではテキスト版の値（陸、岸を運んだ水面、川の真ん中の水面）、両方の版が空白で岸を運んだ所は 0、水際（`BANK_RIM`）の PNG 版の画素は自分の値。DEM10B・0 で埋めた空白と、テキスト版の無いタイルの空白には無い。ゲームは使わない（`DemCompute.fill` は返さず、Worker も送らない）。
- `footGround`（平滑した地面と `bed` の低い方）と `cornerFoot`（4 画素のどれかで足が地面より低ければ 4 つの足の最小、無ければ地面の双線形）。scripts/demTiles.ts の `BuildDem.footAt` がこれで読み、`SolveOptions.pierFoot` で compile.ts の `chunkRun` に渡す。橋脚が立つかは今までどおり描かれた地面で決め（`isTallEnough`）、書く足の高さだけを `min(地面, pierFoot)` にする。
- 地面（`heightAt`）・縦断・ゲームの地形は変えない。高速道路のデータは作り直した（違うのは橋脚の足の値だけ。[高速道路の生成](expressway-generation.md)「DEM の空白の埋め方を替えて既定範囲を作り直した」）。

採らなかったもの:

- **描く側で下ろす**（expresswayDeck.ts で、ゲームの水域に立つ橋脚の底を水面 − 0.6 m へ）: `ExpresswayDecks` は水域を持たず、チャンクを非同期に作って持ち続ける。水域の層は自車の周りの z16 の 5 × 5 だけで、床版はもっと遠くまで作る。水域のタイルより先に作ったチャンクは浮いたまま残り、作り直しの道が要る。
- **岸を運んだ空白だけ（`bank`・`near`）に `bed` を置き、足を双線形に読む**（最初に作った形）: 水域の中で 1 m 超が 7 本残り、高浜運河の 45554540 s 4550 は base 1.06 → 3.80 m。空白の縁に立つ橋脚は 4 画素のうち岸の画素に引き上げられる。
- **それに 4 画素の最小を足す**: 潮位で数えると 4 本残り、台場の 45177681 s 3045 は 0.64 → 1.56 m、4848762 s 4270 は 0.38 → 1.08 m（どちらも PNG 版に値のある水際の画素で、5×5 のメディアンが運んだ岸の高さを拾った）。水際の画素の自分の値と、空白の陸のテキスト版を `bed` に入れて 0 本になった。
- **橋脚が立つかも足で決める**: 床版が描かれた地面の近くを低く通る所に橋脚が増える。どこまで下ろすかとは別の問い。
- **テキスト版も空白の所へ岸を運ぶのをやめる**（台場の路面も戻る）: 駒形の床版の端と引き換えになり、PR 3 の合格線（テキスト版も空白なら隣の測量値）を外れる。

確かめたこと:[^dem-fill-r2]

- 単体テスト（tests/demFill.test.ts・tests/expresswayPierFoot.test.ts・tests/demCompute.test.ts）: `bed` は空白でテキスト版の値（水面も陸も）、両方の版が空白なら 0、水際の 2 画素は PNG 版の値でその奥は無し、テキスト版の無いタイルの空白・DEM10B・0 の所・空白の無いタイルには無い。`cornerFoot` は 4 画素の 1 つに `bed` があれば最小、無ければ地面の双線形と同じ値、足は地面より上に出ない。合成網の高架で、`pierFoot` を渡さなければ足は地面のまま、渡すと水の上の橋脚だけ −0.5 m になり、立つ橋脚の位置は同じ、地面より高い値は無視する。
- 作り直したデータを作り直す前（レビュー 2 回目の頭）と比べると、違うのは 952 本の橋脚のうち 338 本の足の値だけ（下がった 338、上がった 0、最大 6.21 m・中央値 2.65 m）。橋脚の位置・数、チャンクのほかの値はすべて同じ（.qa の xw-pier-diff.mts）。下がった 338 本のうち 254 本はゲームの水域の中、84 本は外（水際、中央値 0.67 m・最大 6.2 m。地形の下に隠れる）。
- 水域の中の橋脚 349 本の底と水面（レビューの道具 piers.mts、base は origin/main df49ac2 の写し）: 水面より 1 m 超上は base 101・レビュー 2 回目の頭 208 → 0、最大 −0.15 m。base で水面に届いていた 243 本は 0 本が 1 m 超、base で 1 m 超だった 101 本はすべて 0.3 m 以内に。水面を潮の届く水の平均潮位（+0.059 m）だけで数えても base 102 → 0、最大 0.43 m（45177681 s 3045、base 0.64 m）。
- ページの中（127.0.0.1:5960、水面から真上へ ray）: 4848762:37 の所は ray が橋脚の中から出て 14.12 m 上の桁の下に当たる（レビューの頭は 4.97 m で橋脚の底に当たった、base は 9.55 m で桁の下。路面が 4.8 m 上がった分だけ高い）。35.63532,139.77985 は 14.50 m（頭 4.41 m）、高浜運河の 2 点は 10.02・10.38 m（頭 4.34・4.21 m、base 0.94・1.08 m で base は底が水面の 1 m 上だった）、45177681 s 3045 は 0.43 m。撮影は .qa の piers/fix-low-1.png（台場の取付けの橋脚が水面から立つ）。
- origin/main 2399c01（main の水域のマスクを Worker に移す変更と道路の近傍検索の変更の後）の上で、素の `just check-ground`（127.0.0.1:5960、DevTools 5961）: 59 合格・失敗 0・n/a 10。床版の端の段の最大は SPAWN 0.213・p0 0.114・駒形 0.372・両国 0.297・日本橋 0.188・御茶ノ水 0.047・皇居の濠 0.524 m、水位は 5 か所とも前と同じ、groundY の時間は旧の 0.965・0.946 倍で、レビュー 2 回目が df49ac2 の上で測った数と同じ。
- 下がった足の近くの別の床版（20 m 以内の測点で、路面が前の足 + 1 m より低いもの）は 24402611:20 s 3150 の脇の盛土 861095931:1（16.3 m 離れ、路面 4.70 m）だけで、足は真下へ伸びるので近づかない。トンネル・掘割・下の床版の上で下がった足は無い。

## 訂正（2026-12-07）

- 最初の版の「0.3 m を超える出入りが日本橋 4 → 1、両国 5 → 2、皇居の濠 4 → 2」は同じ物差しの比べではなかった。数え方は区間（segment）ごとに前の標本を捨てていたので、`deckHit` で床版が節点で終わると、節点での出入りは区間をまたいで数えられなかった（base は節点の先の円盤の中で出入りし、数えられていた）。今は各区間の両端の節点も標本にし、base も同じ道具で数え直した（上の表）。
- 最初の版の「床版の端の段の最大は前の最大以下」は 2 地域の最大 1 つ（p0 の前の 1.837 m）と比べていて、SPAWN の 0.422 → 0.452 m を見落としていた。今はページごとに比べる。
- 最初の版の「残ること」の岸のセルの傾き（幅の広い橋の脇の段、橋の端の周りの歩道の段、岸が水際まで沈む）は、埋め方を改めて直した（上の表）。
- レビュー 1 回目の後の版の表の「T.P. +0.97 m より下」の行は、「レビューと同じ画素の組」と書きながら p0・両国が別の組だった（34/2965 → 325/2965、33/2009 → 48/2009）。レビュー 2 回目が同じ道具で数え直した数（p0 33 → 174/1541、両国 29 → 34/1179）に替えた。[^dem-fill-review-r2]

## 残ること

- **PNG 版が水路の中に水面の値を持つ所**（古川・神田川の飯田橋など）: 埋めるのは空白だけなので、その値は残り、隣の空白も近傍に引かれて陸と見え、テキスト版の水面が入る。岸の陸の画素の描かれた地面は前（DEM10B の空白が 5×5 のメディアンで勝っていた）より低い。p0 の潮の届く岸（レビュー 2 回目の数え方、1,541 画素）で、高潮位 T.P. +0.97 m より下が 33 → 174、平均潮位 +0.06 m より下が 1 → 28。最も低い 35.655187,139.758217 は描かれた地面が 3.45 → −0.21 m（ページの中でも 3.66 m 下がった）。撮った潮位では低い岸と小さな護岸に見え、水は陸にかぶっていない（shore/head-furukawa-0.png と base-furukawa-0.png）。満潮の時は見ていない。[^dem-fill-review-r2]
- **岸が下がった所（レビュー 3 回目の数）**: 水域の外で PNG 版に値のある画素のうち、描かれた地面が自分の測量値より 1 m 超低くなった画素が新たに SPAWN 388・p0 219 ある（1 m 超低い総数は SPAWN 10,777 → 10,136、p0 14,707 → 14,783。1 m 超高いのは 12,476 → 11,052、14,770 → 13,252）。最も下がったのは古川の岸 35.653129,139.749076（測量 4.5 m、描かれた地面 4.1 → 1.5 m）と竹橋の北 35.689422,139.765041（4.29 → 2.45 m）。ページでは低い土手と小さな護岸に見え、水のかぶりも浮いた物も無い。ただしこの 2 点は check-ground の街路の走査（p0 は緯度 35.6573〜35.6691）の外で、街路の勾配は測っていない。
- **タイルの境の段（レビュー 3 回目の数）**: 空白から 16 画素以内で、タイルの境をはさむ陸どうしの隣り合う画素の段が 1 m を超える組は SPAWN 102 → 88、p0 34 → 37。最大は 7.67 → 6.63 m、6.34 → 6.34 m。新たに 1 m を超えたのは川が境に沿う所で、江戸橋 35.684106,139.7779 では 0.5〜1.2 → 3.4〜3.95 m になった。ここも街路の走査の外で、街路への影響は確かめていない。
- **皇居の濠の石垣の脇**: 水の上に石垣の上の高さ（12〜13 m）が運ばれ、岸の陸の画素の描かれた地面が測量値より高い所がある（SPAWN の岸の画素の測量値との差の p95 +6.6 m、old は +5.6 m）。濠の橋は上の表のとおり base より良い。
- **タイルの境の水の上**: 岸の高さを運ぶのはタイルの中だけで、川がタイルの境に沿う所では片方が岸、片方が水面になる（両方の頂点が水の中の 1 m 超が 4 → 85・2 → 45）。水の上は描かず当たりも無いが、ビルド時の `BuildDem.heightAt` はここを読む。
- **水域の層の外の遠い地形**: 水の面を描くのは自車の周りの z16 の 5 × 5 だけで、その外のチャンクは水の上にも地形を描く。テキスト版も空白の海では岸壁の高さが約 70 m 沖まで運ばれる（台場で 5〜6 m、その先は 0）。遠景での見え方は撮っていない。高速道路のデータはこの地面で解いたので、レインボーブリッジの台場の取付けの路面が 4.8 m 上がった（その区間の床版の走行は失敗 0。[高速道路の生成](expressway-generation.md)「DEM の空白の埋め方を替えて」）。橋脚の足は水の底まで下ろした（上の「橋脚の足を測量まで下ろす」）が、路面は戻していない（戻すには岸を運ぶのをやめることになる）。
- **確かめていないこと**: 台場の取付け・レインボーブリッジの上層 4 経路のほかの床版の走行（check-deck-drive）、街路の走行（check-street-drive）、check-bicycles、開いた端の近くの高欄（`otherDeckAt` も `deckHit` を使う）、高速道路の台帳で受けた 9 件の qa の視点。

[^dem-tiles]: 地理院 標高タイルの仕様

[^geoid-procedure]: ジオイド・モデルの利用手続

[^proj-egm]: PROJ-data us_nga

[^base-measure]: 建物底面と地形の高さ差の実測

[^dem-roughness]: DEM の凸凹の計測

[^floating-report]: 浮きの調査（floating-report）

[^ground-unify]: 地面を 1 つにする設計（ground-unify）

[^drawn-tests]: drawnHeightAt の単体テスト

[^ground-run]: 地面が 1 つかのヘッドレスの計測

[^review-1306z]: PR 1 のレビューの計測

[^ab-run]: 頭と base の交互の計測

[^review-r2]: PR 1 のレビュー 2 回目の計測

[^ab-fix]: 歩道を切った版の頭と base の交互の計測

[^sd-r3]: 歩道を切った版の street-drive

[^bicycles-r3]: 歩道を切った版の check-bicycles

[^one-function-run]: 地面を 1 つの関数から読む（PR 2）のヘッドレスの計測

[^one-function-tests]: PR 2 の単体テスト

[^one-function-review]: PR 2 のレビューの計測

[^one-function-recount]: 節点の端も数える check-ground の前後の計測

[^deck-order]: 歩道と床版の順の計測

[^paving-order-tests]: 歩道と床版の順の単体テスト

[^deck-order-nits]: 歩道と床版の順の、レビューの指摘の後の計測

[^dem-fill-count]: DEM の空白の内訳と埋め方の試し

[^dem-fill-tests]: DEM の空白の埋めと床版の端の単体テスト

[^dem-fill-run]: DEM の空白を埋めた版のヘッドレスの計測

[^dem-fill-r1]: レビュー 1 回目の後の埋め方の試しと計測

[^dem-fill-review-r1]: PR 3 のレビュー 1 回目の計測

[^dem-fill-review-r2]: PR 3 のレビュー 2 回目の計測

[^dem-fill-r2]: 橋脚の足を測量まで下ろした計測

# 掘削中に測られた所の上書き（2026-12-10 追記）

DEM5A が工事の掘削中に測られ、今は建物が建っている所は、`src/world/groundOverrides.ts` の表に 1 行ずつ書き（多角形・高さ T.P.・理由・決めた人と日）、欠けを埋めた後・平滑化の前のタイルの画素をその高さにする。ゲームの `DemStore.fetchTile` とビルドの `BuildDem` の両方が同じ関数を通す（tests/groundOverrides.test.ts）。規則ではなく決定の表。最初の行は日本橋一丁目（約 202 × 124 m、底 −6.0 m、高さ 3.67 m、日本橋川から 26 m）で、その上の 15 本の街路の縦の波（S6）が最大 1.5 m から 0.08 m 以下になる（[道路の形のルール](road-shape-rules.md)）。
