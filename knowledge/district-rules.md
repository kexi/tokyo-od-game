---
type: Reference
title: 地区ルール表と 1 階の店舗帯（PLATEAU の用途・階数で外壁を決める）
description: PLATEAU LOD1 の建物ごとの用途（bldg:usage）・地上階数・用途地域を、タイルの batch table / property table が捨てられる前に数バイトずつ抜き出し、地区ルール表（src/world/districtRules.ts）で外壁の型・窓の使い方・1 階が店舗かを決め、外壁シェーダーに 1 階の店舗帯（ショーウィンドウ・看板帯・営業時間外のシャッター）を足した方法。実タイルの属性キーと値、読めた割合、仮定を記録する。
tags: [plateau, rendering, mobile]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5/1m, at: 2026-12-09T18:40:00Z }
verified:
  - { by: process:vitest, at: 2026-12-09T18:36:00Z }
  - { by: process:headless-chrome, at: 2026-12-09T18:33:00Z }
  - { by: process:vitest, at: 2026-12-21T05:40:00+09:00 }
  - { by: process:headless-chrome, at: 2026-12-21T05:50:00+09:00 }
sources:
  - id: tile-survey
    resource: 2026-12-10 02:27 JST に 13-bldg-lod1-latest を丸の内（35.6812, 139.7671）・新宿（35.6905, 139.7003）・高円寺（35.7055, 139.6497）で葉まで下り、b3dm 30 枚の batch table と台東区の 3D Tiles 1.1 の glb 1 枚の EXT_structural_metadata を Node で読んだ（scratchpad の probe.mjs・parse.mjs・bin.mjs・taito.mjs）
    title: 実タイルの属性の調査
    author: claude-opus-5-5/1m
  - id: plateau-root-survey
    resource: 2026-12-10 に 11・12・13・14 の bldg-lod1-latest の根から区市町村の tileset.json を全部読み、asset.version と葉の拡張子を数えた（versions.mjs）
    title: 区市町村ごとの 3D Tiles の版
    author: claude-opus-5-5/1m
  - id: coverage-log
    resource: just serve-dev（port 5291）のページで丸の内に着いたときの building_facade_prepared の行（.qa/logs、2026-12-10 02:50 JST）
    title: 読めた記録の数
    author: claude-opus-5-5/1m
  - id: rule-tests
    resource: tests/districtRules.test.ts・tests/buildingRecords.test.ts・tests/facadeData.test.ts
    title: ルール表・抜き出し・属性の詰め方のテスト
  - id: shots
    resource: scripts/qa/views/citylook.json を変更前後に撮った .qa/citylook/before・.qa/citylook/after（0f4860e9、9 枚・失敗 0、WebGPU）と .qa/citylook/webgl-flat（WebGL 2・夜の窓 単色）、遠景の facade の値を数えた .qa/citylook/far-check.ts（ヘッドレス Chrome、1280×720、2026-12-10 03:2x JST）
    title: 丸の内・新宿・高円寺の昼・夜・深夜の地上の画
    author: claude-opus-5-5/1m
  - id: chiba-tiles
    resource: 2026-12-20 に 12-bldg-lod1-latest（12100_chiba-shi_city_2024 の 12101 中央区）を富士見・栄町・千葉銀座の 3 点で葉まで下り、data64.b3dm・data68.b3dm の batch table（911 棟）を Node で読んだ（.qa/r7b-probe/probe.py）
    title: 千葉市の実タイルの属性
    author: claude-opus-5-5
  - id: chiba-urf
    resource: PLATEAU 配信サービスのカタログ（api.plateauview.mlit.go.jp/datacatalog/plateau-datasets）の 12100_chiba-shi_city_2024_citygml_1_op_urf_UseDistrict_mvt。scripts/useDistricts.ts で chiba-chuo の箱の z14 42 枚を public/data/zones に書いた（2026-12-20）
    title: 千葉市の都市計画決定情報（用途地域）
  - id: chiba-shots
    resource: scripts/qa/views/chiba.json の shops（fujimi-walk・sakae-nakadori-walk）・reference.ref-fujimi・sakaecho の前後（.qa/views/chiba/r7b-before・r7b-after）、東京の回帰に signboards.json の koenji-lane・koenji-station の前後（.qa/views/signboards/r7b-before・r7b-after、10 % を超えて違う画素 0）、富士見本通りの看板の候補を数えた .qa/r7b-probe/sites.ts
    title: 千葉駅東口の商店街の前後
    author: claude-opus-5-5
---

# 何を変えたか

建物ごとの外壁の型は、これまで LOD1 の形の高さだけから乱数で選んでいた（[外壁シェーダー](building-facade-shader.md)）。1 階の路面店も、外壁の型（オフィス・雑居ビル・バルコニーのマンションの 4 割）から決めていた。いまは PLATEAU の建物の記録を読み、1 か所の表で決める。

| 段       | 場所                                      | すること                                                                                                                         |
| -------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 抜き出し | `src/world/buildingRecords.ts`            | タイルの表から、建物（feature id）ごとに用途・用途地域・地上階数（各 1 バイト）と gml_id のハッシュ（4 バイト）を配列に取る      |
| 近景     | `BuildingFacadePlugin.processTileModel`   | load-model の前（表がまだ scene にある）に読み、外壁の計算（Worker）へ写しを渡す                                                 |
| 遠景     | `Buildings.createFarTiles` の load-model  | `dropLoadRecords` の前に読み、フレームの予算で後から走る `prepareFarTile` まで WeakMap に預ける                                  |
| ルール   | `src/world/districtRules.ts` `facadeRule` | 用途・用途地域・地上階数・高さから、外壁の型（8 種）・窓の使い方（office/home/mixed/shop/works）・1 階が店舗か・描く階高を決める |
| 詰め方   | `src/world/facadeData.ts` `packFacade`    | 頂点属性 `facade` の x の整数部に、型（下位 3 bit）・使い方 + 1（次の 3 bit）・店舗（bit 6）。小数部は今までどおり建物の明るさ   |
| 描画     | `src/world/facade.ts` `shopFront`         | 1 階の店舗帯。描画呼び出し・テクスチャ取得は増やさない                                                                           |

`facade` は vec2 のまま。three のパイプラインの鍵に属性の形が入り、代役（`facadeShaderLayouts.ts`）・遠景の事前コンパイル・QA の部品の場面がそれに合わせてあるため、成分を足さずに x に詰めた。使い方のビットが 0 の値（古い値・代役）は、今までどおり型の使い方で描く。

# 実タイルの属性（2026-12-10 の調査）

13-bldg-lod1-latest は 62 の区市町村のうち 61 が 3D Tiles 1.0 の b3dm、台東区だけが 1.1 の glb（`EXT_mesh_features`・`EXT_structural_metadata`）。千葉（12）も多古町だけ 1.1。[^plateau-root-survey] 1.1 の glb は three では `_feature_id_0`、b3dm は `_batchid` になる（[頂点構成](facade-shader-layout-performance.md)の 3 構成と同じ）。

キー名は両方の形式で同じ。b3dm では文字列は JSON の配列、数値は JSON の配列（欠けは `null`）か、欠けの無いタイルでは binary の列（地上階数は `BYTE`、高さは `DOUBLE`）。3d-tiles-renderer の `BatchTable.getPropertyArray` が両方を同じに返す。1.1 では欠けは `noData`（文字列 `￿`、INT8 −128、FLOAT64 の最大値）で、`PropertyTableAccessor.getPropertyValue` が `null` にする。[^tile-survey]

| キー                                                    | 使い方                     | 値（丸の内 245 棟・新宿 207 棟・高円寺 951 棟の最も細かいタイル）                                                                                                                                                               |
| ------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bldg:usage`                                            | 用途                       | 丸の内: 不明 130・業務施設 68・運輸倉庫施設 21・その他 11・商業施設 9 …／新宿: 商業施設 100・業務施設 35・不明 21・店舗等併用住宅 14 …／高円寺: 店舗等併用住宅 296・共同住宅 239・住宅 168・不明 88・商業施設 86・業務施設 48 … |
| `bldg:storeysAboveGround`                               | 地上階数                   | 欠け: 丸の内 143/245・新宿 21/207・高円寺 88/951。1〜54                                                                                                                                                                         |
| `uro:BuildingDetailAttribute_uro:districtsAndZonesType` | 用途地域                   | 丸の内: 商業地域 232・第1種住居地域 13／新宿: 商業地域 207／高円寺: 商業地域 539・近隣商業地域 224・第1種中高層住居専用地域 123・第1種低層住居専用地域 65                                                                       |
| `gml_id`                                                | 建物ごとのシード           | `bldg_<UUID>`、欠けなし                                                                                                                                                                                                         |
| `bldg:measuredHeight`                                   | 使わない（形の高さを使う） | 欠け 3〜36（`uro:lod1HeightType` が「取得不可のため一律値（3m）」の建物）                                                                                                                                                       |

丸の内の「不明」の多くは `bldg:class` も「不明」か「普通無壁舎」（駅の上屋・地下の出入口など）。

- 地上階数は高さと合わない値がある（6 階で 205.2 m、14 階で 14.4 m）。階高（高さ ÷ 地上階数）が 2.4〜6 m の外なら無いものとして扱う（`STOREY_BELIEVED_M`）。
- `bldg:measuredHeight` ではなく形の高さを使う。LOD1 は高さで押し出した形なので同じ値で、欠けが無い。

## 読めた割合

丸の内に着いたときの近景 282 メッシュ: b3dm 264・glb 18・表なし 0、80,665 棟のうち用途あり（不明・その他・空を除く）71,601（89 %）、地上階数あり 72,112（89 %）。[^coverage-log] glb の 18 メッシュは台東区で、1.1 の経路も実タイルで通った。

`building_facade_prepared` の行に `recordsB3dm`・`recordsGlb`・`recordsNone`・`buildings`・`withUsage`・`unknownUsage`・`withStoreys`・`readMs`・`maxReadMs` を足した。抜き出しが黙って空振りすると、全部の建物が高さの選び方に落ち、画面では違いが分かりにくいため。

遠景にも記録が届いていることは、新宿で 60 秒後の遠景の外壁の `facade` を 285 点数えて確かめた: 使い方が型の使い方と違う（記録からしか出ない組）6 点、店舗 9 点。[^shots]

変更前の夜・深夜の画（.qa/citylook/before）は、外壁の時計が空の時刻ではなくゲームの時計（time=night の既定の時刻）で描かれていた。上の階の窓の点き方の前後の違いには、時計の直しとルールの変更の両方が混ざっている。

# 用途地域の無い地域（千葉市、2026-12-21）

千葉市の LOD1 は、調べた 911 棟のどれにも `uro:…districtsAndZonesType` と `bldg:storeysAboveGround` が無い（用途は 不明 226・業務施設 224・商業施設 180・住宅 99 …）。[^chiba-tiles] 用途地域が空だと、千葉駅東口の商業地域の建物が「それ以外」の店の割合（業務施設 0.25）・袖看板の `unknown` の係数（0.5）になり、屋上広告（rooftopRules.ts）も出ない。富士見本通りを歩行者の目で撮ると、1 階は店でない壁が多く、袖看板は 1 本も無かった。

PLATEAU の同じ配信サービスにある千葉市の都市計画決定情報（`urf:UseDistrict`、2024）のベクトルタイルを、`just make-use-districts`（scripts/useDistricts.ts）が chiba-chuo の箱の z14 42 枚だけ取って public/data/zones に JSON で書く（`[ZONES の番号, 輪]`、5 桁に丸め、1.4 MB）。[^chiba-urf] 12 種の名前はすべて `ZONES` にあった。

- 埋める場所は 1 か所: 近景は `BuildingFacadePlugin.processTileModel`（`markElevatedStations` の後、外壁の計算に送る前）、遠景は `prepareFarTile`（同期なので、近景が取ったタイルからだけ）。記録の配列をその場で書き換えるので、外壁・袖看板・屋上・路上の小物が同じ用途地域を見る（src/world/useDistricts.ts）。
- 記録に用途地域のある建物は書き換えない。東京には zones のタイルが無く、メッシュの最初の頂点の z14 タイルの近く（近景 1 枚・遠景 3 枚）に無ければ頂点を回さずに戻る。高円寺の 2 視点は前後で 10 % を超えて違う画素が 0（ImageMagick の compare、RMSE 0.45 % は JPEG と撮影の揺れ）。[^chiba-shots]
- 建物の位置は頂点の平均（ECEF）。境の上の建物は真ん中で決まる。
- Why not 用途地域が空なら商業地域とみなす: 郊外の住宅地にも店が並ぶ。Why not 国土数値情報 A29: 2019 年と古く、PLATEAU の建物と同じ出典で揃えられるため。

同じ開発サーバーで zones の meta.json を外した版と比べると、富士見本通りの起点から 80 m 以内で袖看板を出す建物（枚数のある候補）は 1 棟（柱 2）から 9 棟（全部 商業地域、柱 5）になった。ただし 5 棟が `no-street` で出ない。地理院の幅員が 4.3 m（実際は壁から壁まで 14 m ほどで、両側が広い歩道）で、壁が幅員の縁から 4.2〜4.7 m 離れ、`SIGNBOARD_WALL.maxSetback`（3 m）を超える。東京も変わる値なので、この変更では動かしていない（残った課題）。

千葉駅東口の商業地域の中心は、電柱も置かない（[住宅街の電柱と電線](utility-poles.md) の `POLE_FREE_DISTRICTS`）。

# ルール表（仮定）

**以下は調べた統計ではなく、東京の街並みについてのこのゲームの仮定。** コードの表 `RULES` が正本。

| 用途                                             | 外壁の型（高さで重み）                                                                                                          | 窓         | 1 階が店舗の割合（商業系の用途地域／ほか）                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| 業務施設                                         | 12 m 以下 タイル・雑居、30 m 以下 タイル・コンクリート、60 m 以下 コンクリート・タイル・ガラス、超高層 ガラス 6・コンクリート 4 | office     | 0.6 / 0.25                                                                           |
| 商業施設・商業系複合施設                         | 30 m 以下 雑居 4・タイル 1、60 m 以下 雑居・タイル・コンクリート、超高層 コンクリート・ガラス                                   | mixed      | 0.95 / 0.9                                                                           |
| 宿泊施設                                         | 30 m 以下 小さい窓・タイル、それ以上 タイル・コンクリート・ガラス                                                               | home       | 0.4 / 0.15                                                                           |
| 住宅                                             | 小さい窓 3・レンガ 1                                                                                                            | home       | 0 / 0                                                                                |
| 共同住宅                                         | 12 m 以下 小さい窓・レンガ、それ以上 バルコニー                                                                                 | home       | 0.1 / 0                                                                              |
| 店舗等併用住宅・店舗等併用共同住宅               | 12 m 以下 雑居・小さい窓、それ以上 バルコニー 3・雑居 1                                                                         | home       | 1 / 1                                                                                |
| 作業所併用住宅                                   | 小さい窓 2・金属パネル 1                                                                                                        | home       | 0.3 / 0.3                                                                            |
| 官公庁施設・文教厚生施設                         | コンクリート・タイル                                                                                                            | office     | 0〜0.1 / 0                                                                           |
| 運輸倉庫施設・工場・農林漁業用施設・供給処理施設 | 金属パネル                                                                                                                      | works      | 0 / 0                                                                                |
| 空・不明・その他・防衛施設・表に無い値           | 前からの高さだけの選び方（`BY_HEIGHT`）                                                                                         | 型の使い方 | オフィス・雑居の型で 0.6 / 0.25（用途地域が無ければ 0.6）、バルコニーの型はその 4 割 |

- 用途地域が第1種・第2種低層住居専用、田園住居、第1種中高層住居専用なら、店舗等併用住宅のほかは店にしない（建築基準法 別表第二で店舗が小規模な兼用住宅などに限られる地域）。
- 高さ 5 m 未満（一律 3 m の建物・物置・上屋）は店にしない。
- 階高: 信じられる地上階数なら、外壁のテクスチャの階（3.5 m）をその階高に伸ばす（2.8〜4.6 m に収める）。頂点属性の y は「テクスチャの階で数えた高さ」になる。窓の段が実際の階数と合い、1 階の店舗帯は 1 階分の高さになる。
- 乱数: `gml_id` のハッシュを建物のシードにした。同じ建物は近景・遠景のどのタイルでも同じ型・明るさ・店になる（前はタイルごとのシードで、近景と遠景で型が違うことがあった）。記録の無い建物は前のまま（タイルと batch id のシード）。

駅ビルは用途の値では分からないので、名前と高架の線から用途を `駅舎`（PLATEAU に無い値）に置き換え、窓の使い方 station の専用の帯で描く（[駅ビルの外壁](station-facade.md)）。

屋上に載せる物（塔屋・室外機・給水タンクなど）も、同じ記録から `src/world/rooftopRules.ts` が決める（[屋上の設備](rooftops.md)）。

# 1 階の店舗帯

店舗の建物の 1 階（テクスチャの階で 0〜1 段目）を、6.4 m（2 ベイ）ごとの店の並びにする。全部 `shopFront` の straight-line の計算で、テクスチャは読まない。

| 1 階の中の高さ      | 描くもの                                                                               |
| ------------------- | -------------------------------------------------------------------------------------- |
| 0〜4 %              | 台座（暗い石）                                                                         |
| 4〜70 %（約 2.4 m） | ショーウィンドウ。店の両端 5 % ずつは柱（外壁のテクスチャの色）、中央に細い方立て      |
| 72〜94 %            | 看板帯。外壁の色を 0.55 倍した幕板に、8 色のどれかの無地の看板（文字・ロゴは描かない） |
| 94 % より上         | 外壁                                                                                   |

- 営業時間は店の種類で決める（`SHOP_KINDS`、店ごとに ±30 分ずらす）。コンビニ 8 % は終日、飲食 22 % は 11〜23 時、酒場 8 % は 17〜翌 1 時、物販 30 % は 10〜20 時、カフェ 14 % は 8〜21 時、サービス 18 % は 9〜18 時で土日祝は休み。**これも仮定**（東京の路面店のよくある営業時間）。
- 営業中: ガラスは透明（roughness 0.07）、夜は店の灯り（光の強さは前の路面店の 3.6、色温度は種類ごと: コンビニ 6500 K、飲食・酒場は電球色に近い）、看板は内照で光る（看板の色 × 1.6）。昼も店の中の灯りの 12 % を見せる（`SHOP_DAY_SHOWN`、ガラス越しに中が少し見える）。「部屋の奥行き」設定では、前からの店の部屋（2 ベイ・奥行き 8 m）がそのまま出る。
- 営業時間外: 75 % はシャッター（灰色、10 cm の段、画素より細いと平らに）、残りは消灯したガラス。看板も消える。
- 窓の点灯は、店舗帯では時刻の割合の乱数ではなく営業中かどうかで決める。上の階は窓の使い方（ルール表の use）の割合のまま。
- 店舗帯の地面際の暗がりは 0.75 までに抑えた（全部の 65 % 減だと、昼のガラスとシャッターが泥のように暗かった）。
- 画質「単色」（スマホ・低）でも店舗帯の形・看板・シャッターは描き、夜は営業中の店のガラスが前と同じクリーム色に光る。
- 遠景（`farFacadeMaterial`）は、店舗の建物の 1 階だけ、窓の割合の代わりに「店の点灯割合 × ガラス 0.6」で光らせる（少し明るくなる程度）。店の点灯割合は近景と同じ営業時間の表から CPU で出す（`shopOpenShare`、`LIT_BY_HOUR.shop` ではない）。階が画素より小さくなると窓の平均に戻す。
- 細部は、それぞれの幅が 1 画素を切るところで消す（方立て 7.7 cm、柱 32 cm、台座 14 cm、シャッターの段）。1 階が数画素の高さになると、行ごとの面積の割合（ガラス 66 %・幕板 22 %・看板 13 %）で色・ガラス・看板の光を平均する。

## 効かなかったこと・落とし穴

- 昼に店の灯りを 30 % 見せると、ショーウィンドウが白く光る板になり、ガラスに見えなかった（新宿の昼）。12 % にした。シャッターも 0.5 の灰色では白く見え、0.4 にした。
- 外壁の時計（点灯割合・営業時間）は `env.now()`（ゲームの時計）で、QA の撮影とリプレイが空を固定する `showMoment` は空・太陽・雨にしか効いていなかった。深夜 01:30 の空なのに窓と店は 21 時台のまま（店の半分近くが営業中）に写った。`Environment.shownNow()`（見せている時刻）を足し、`main.ts` の外壁の時計をそれにした。リプレイでも、その時の空と窓・店がそろう。

- `litShareNode.element(int(use))` で、use を属性から解いた値（float の select）にすると、three 0.186 が添字を f32 のまま WGSL に書き、遠景の外壁のパイプラインが作れなかった（"index must be of type 'i32' or 'u32'"）。近景は同じ書き方で通っていた。5 つの要素の select の鎖（`litShareOf`）にした。
- `getPropertyTableData` は行の全部の列（長い `attributes` の JSON 文字列・浸水の列を含む）を解く。1 列ずつ `getPropertyValue` で読む。
- 記録の無い建物に、前の規則（オフィス・雑居の型なら必ず路面店）をそのまま移すと、店舗帯は 1 階全体を置き換えるので（前は窓の点き方だけ）、不明の建物が記録のある業務施設（0.6）より店だらけになった（商業地域・45 m で 85 %、レビューの実測）。オフィスと同じ確率を掛けた。
- 表の読み取りが例外を出したら、その建物は記録なし（高さの選び方）にし、`building_records_failed` を出す。遠景の load-model の中で投げると、`dropLoadRecords` とタイルの準備が飛ばされるため。
- 3D Tiles 1.1 の glb の property table（`mesh.userData.structuralMetadata`）は、前から `dropLoadRecords` で外していない（b3dm の表だけ外す）。この変更は保持を増やしていない。外すなら別の変更で。
- 記録の配列は Worker に送る前に写す。送ると元の配列が切り離され、Worker が失敗して代わりの経路で計算すると、記録が空（高さの選び方）になる。

# 確かめ方

- 撮影: `just serve-dev` を起動し、`just shoot-views citylook`（視点表 `scripts/qa/views/citylook.json`、丸の内・新宿・高円寺 × 昼 11:00・夜 19:30・深夜 01:30）。
- 画質を変えて撮る: `pnpm exec tsx scripts/qa/views.ts citylook --out .qa/citylook/webgl-flat --graphics '{"backend":"webgl","windows":"flat"}'`（`--graphics` は撮る前に画質の設定を localStorage に入れる。この変更で足した）。
- 壁の型と店を調べる: `--pick x,y` の結果に、当たった壁の `facade`（x の整数部が型・使い方・店、y が階で数えた高さ）と feature id が出る（この変更で足した）。`facadeData.ts unpackFacade` で読める。
- 読めた記録の割合: `.qa/logs/latest.jsonl` の `building_facade_prepared` の `recordsB3dm`・`recordsGlb`・`recordsNone`・`withUsage`・`withStoreys`。

# 残った課題

- GPU の部品の場面（`scripts/qa/building-gpu-parity.html`・`facade-layouts-parity.html`・`facade-shadow-parity.html`）は古い形の `facade` の値のままで、店舗帯を描かない。営業時間と店の箱を足すと、WebGL2/WebGPU × 夜の窓の各設定で店舗帯の一致も見られる。
- 遠景には読めた記録の数のログが無い。複数のメッシュの b3dm では同じ表をメッシュごとに読み、近景のログの `buildings` を重ねて数える（今の実タイルは 1 タイル 1 メッシュ）。

- 店は建物の全部の壁の 1 階に出る。LOD1 には道路に面した壁の情報が無く、路地側・隣の建物に接した壁にも店が並ぶ。道路の縁（`roadNetwork`）との距離で壁を選ぶなら、タイルの読み込みで壁ごとの計算が要る。
- 用途「不明」が多い地区（丸の内のタイルで 53 %）は、高さの選び方のまま。用途地域だけで決める表を足す余地がある。
- 看板の色・営業時間・店の割合は仮定。直すなら商業統計や経済センサスの業種構成から。
- 電柱は [住宅街の電柱と電線](utility-poles.md)、突き出しの看板は [袖看板](signboards.md) で入れた。自販機などの街路の小物は次の PR（ユーザーの選んだ順）。
- 千葉の富士見本通りなど、地理院の幅員が歩道を含まない（壁が幅員の縁から 3 m より遠い）通りに袖看板が出ない（`no-street`）。描いた歩道の外の縁から測るか、`maxSetback` を変えるかは東京の画も変わるので、前後を撮って決める。[^chiba-shots]
- 千葉市の地上階数は無いまま（高さと階高から数える）。
- 遠景のタイルを、近景が zones のタイルを取る前に用意すると、その建物は用途地域 0 のまま残る（近景の同じ建物と 1 階の店が違いうる）。
- Mac 版（native）は zones を読まない。無電柱化の箱（`POLE_FREE_DISTRICTS`）だけ PoleRules.cmake 経由で効く。
- 昼 11:00 の土曜でも 1 階はシャッターが多い。東京（高円寺）も同じで、千葉に固有ではない（`SHOP_KINDS` の営業時間と `SHUTTER_SHARE`）。
- 計時はしていない。足した計算は店舗帯の hash 3 回と select 数十（全部の壁の画素で走る）。前の計測と同じく、混んだマシンのヘッドレスでは差が測れないため。

[^tile-survey]: 実タイルの属性の調査

[^plateau-root-survey]: 区市町村ごとの 3D Tiles の版

[^coverage-log]: 読めた記録の数

[^rule-tests]: ルール表・抜き出し・属性の詰め方のテスト

[^shots]: 丸の内・新宿・高円寺の昼・夜・深夜の地上の画

[^chiba-tiles]: 千葉市の実タイルの属性

[^chiba-urf]: 千葉市の都市計画決定情報（用途地域）

[^chiba-shots]: 千葉駅東口の商店街の前後
