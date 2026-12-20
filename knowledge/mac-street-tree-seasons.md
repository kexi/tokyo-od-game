---
type: Reference
title: Mac 版の街路樹の季節（樹種の表・葉の暦を Web から読み、樹種の樹形と日付の葉の色・落葉で描く）
description: Mac 版が Web の streetTreeSeason.ts・streetTreeKinds.ts・streetTreeSpec.ts の表（葉の暦 13 種・樹種の表・樹形 6 種の寸法・補いの並木の樹種）を native/TreeRules.cmake でビルド時に読み、Game::moment() の日付から木ごとの葉の量と色を決め（12a）、樹種の樹形で立てて葉の色・落葉・細枝・影の畳みを描く（12b）まで。名前の無い道の補いの並木を Web と同じ近所の格子と種別の鍵でそろえる。Web と違う所とその理由、cmake で表を読むときの落とし穴、測った数（233 種のうち表に行の無い 31 種、モデルの無い 9 種、objectsFor の所要時間、2 経路の画素比較）。
tags: [rendering, opendata, testing, logging]
status: draft
stale_after: 2027-06-19T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T04:30:00Z }
verified:
  - { by: "process:drive-tests checkSeasons・checkTreeKinds・checkGameClock", at: 2026-12-19T04:07:00Z }
  - {
      by: "process:ctest seasons-api（native/tests/seasons.jsonl、CheckSeasons.cmake）",
      at: 2026-12-19T04:08:00Z,
    }
  - {
      by: "process:capture 銀座四丁目・丸の内（--tiles .qa/mac/tiles、変更前後の PNG の画素が同じ）",
      at: 2026-12-19T04:10:00Z,
    }
  - {
      by: "process:vitest tests/streetTrees.test.ts・streetTreeData.test.ts と tsc",
      at: 2026-12-19T03:57:00Z,
    }
  - {
      by: "process:Web（tsx で TS を直接読む）と Mac（Seasons.cpp を単体でビルド）の突き合わせ。meta.json の 233 種の treeKindOf が全行一致、leavesOn が 13 種 × 730 点（0.5 日ごと）× look 6 通りで葉の量・色とも差 1e-5 以下",
      at: 2026-12-19T04:40:00Z,
    }
  - {
      by: "process:TreeRules.cmake に壊した TS の写しを cmake -P で読ませる 9 通り（すべて FATAL_ERROR）と、変えていない写しの出力がビルドの TreeRules.hpp とバイトまで同じこと",
      at: 2026-12-19T04:55:00Z,
    }
  - {
      by: "process:drive-tests checkTreePlanting。Geometry.cpp のモデルの無い種を外す分岐を消す・数えるだけにする 2 通りで落ちることを確かめて戻した",
      at: 2026-12-19T05:05:00Z,
    }
  - {
      by: "process:seasons-api を meta.json の樹種名を全部未知にしたアプリの写しで回し、evergreen が無いことで落ちることを確かめた",
      at: 2026-12-19T05:08:00Z,
    }
  - {
      by: "process:TreeRules.cmake に壊した TS の写しを読ませる 25 通り（SEASONS・TOKYO_PHENOLOGY・ADDED_SPECIES のヘルパー・スプレッド・続けた配列 7 通りを含む）。壊す 22 通りはすべて FATAL_ERROR、コメントを足す 3 通りは出力がビルドの TreeRules.hpp とバイトまで同じ。同じ 25 通りを前の TreeRules.cmake に読ませると 7 通りが黙って通った",
      at: 2026-12-20T02:40:00Z,
    }
  - {
      by: "process:drive-tests checkTreePlanting の look の検査。Geometry.cpp の look の代入を消すと落ちることを確かめて戻した",
      at: 2026-12-20T02:43:00Z,
    }
  - {
      by: "process:drive-tests checkTreeModels・checkTreeDress・checkTreePlanting の補いの並木の検査（鍵を切れ端ごと・twig を -1・lights.x を常に 1 にする 3 通りで落ちることを確かめて戻した）",
      at: 2026-12-20T04:45:00Z,
    }
  - {
      by: "process:just check-renderers に 1 月 25 日の bare-trees を足し、直接描画と Metal 4 の画素が一致（シェーダー検証つきも changedFraction 0）",
      at: 2026-12-20T04:47:00Z,
    }
  - {
      by: "process:out/drive --script native/tests/seasons-capture.jsonl --tiles .qa/mac/tiles の 20 枚を目で確かめた（6 日付 × chase・far・行幸通りの見下ろし、1 月 25 日の夕方）",
      at: 2026-12-20T05:00:00Z,
    }
  - {
      by: "process:影のパスだけ畳みを外した写しとの 1 月 25 日の昼の画素の差（Pillow、差 8 以上の画素を数え、差の画像を目で確かめた）",
      at: 2026-12-20T06:00:00Z,
    }
  - {
      by: "process:just check-mac-seasons（CheckSeasonsCapture.cmake）。Drive.metal の folded() を常に false・prepare の葉の tint を外す・cast から placed() を外す 3 通りのビルドで、それぞれ落葉・6 月の緑・木の脇の日当たりの検査で落ちることを確かめて戻した",
      at: 2026-12-20T07:30:00Z,
    }
  - {
      by: "process:TreeRules.cmake が ADDED_SIZE と textSeed の本体を読む（ビルドの TreeRules.hpp に addedSizeLeast 0.85・addedSizeRange 0.3）。vitest tests/streetTrees・streetTreeData と tsc",
      at: 2026-12-20T07:30:00Z,
    }
sources:
  - id: web
    resource: src/world/streetTreeSeason.ts（TOKYO_PHENOLOGY・SEASONS・leavesOn）、src/world/streetTreeKinds.ts（TABLE・OTHER）、src/world/streetTreeAssumptions.ts（ADDED_SPECIES・BARK）、src/world/streetTreePlan.ts（addedRow）、src/world/streetTrees.ts（TWIGS_UNDER・葉の tint）、src/gpu/math/color.ts（setHex はリニアに直す）を読んだ（2026-12-19）
    title: Web 版の街路樹の季節と樹種
  - id: code
    resource: native/TreeRules.cmake、native/src/Seasons.hpp・Seasons.cpp、native/src/City.cpp の Catalog と loadLocalTile、native/src/Geometry.cpp の trees()、native/src/Automation.cpp の auditTrees と state
    title: Mac 版の実装
    author: claude-opus-5-5
  - id: tests
    resource: native/tests/Tests.cpp の checkSeasons・checkTreeKinds・checkTreePlanting、native/tests/seasons.jsonl、native/tests/CheckSeasons.cmake
    title: 振る舞いの検査
    author: claude-opus-5-5
  - id: parity
    resource: scratchpad の web.mts・leaves.mts（tsx で src/world/streetTreeKinds.ts・streetTreeSeason.ts を読む）と native.cpp・leaves.cpp（native/src/Seasons.cpp と生成した TreeRules.hpp を clang++ で単体ビルド）の出力の diff（git 管理外）
    title: Web と Mac の答えの突き合わせ
    author: claude-opus-5-5
  - id: capture
    resource: native/tests/seasons-capture.jsonl と native/tests/CheckSeasonsCapture.cmake（GPU が要るので ctest の外で just check-mac-seasons。同梱の地図で 6 日付と夕方を撮り、丸の内のいちょうの並木の 3 日付を measure で測る。12b の 1 回目の撮影は保存した地図 .qa/mac/tiles）
    title: 季節の撮影
    author: claude-opus-5-5
  - id: harness
    resource: scratchpad の driver.cmake（read_rules を写しの TS に向けて native/TreeRules.cmake を include する）と mutate.py（TS の 1 か所を置き換え、置き換えがちょうど 1 か所に当たったことを確かめ、cmake 自身の終了コードと出力のヘッダーを見る）。TABLE のフラグ・エスケープ・4 要素・new RegExp・文字クラス・`.`・`?` の 8 通り、SEASONS のキー欠け・ヘルパー（`bare(…)`・`full(…)`）・キーのスプレッド・P. を使わない日付のキー・`0.7 * 1`・`7e-1`・種の名前の引用符と字下げ・種の段のスプレッドの 10 通り、TOKYO_PHENOLOGY のスプレッド・引用符の 2 通り、ADDED_SPECIES のスプレッドと `].concat(…)` の 2 通り、3 つの表にコメントを足す 3 通り（git 管理外）
    title: TreeRules.cmake に壊した TS を読ませる検査
    author: claude-opus-5-5
---

# 何をしたか（12a）

Web の街路樹は、日付から木ごとに葉の量（0 = 裸 〜 1 = 満葉）と色を決める（[street-trees.md](street-trees.md)）。Mac 版は樹種を読んでいたが使わず、葉は固定 3 色の緑だった。12a では表を Web から読み、木ごとの葉を決めるところまでを入れた。描画（葉の札の畳み、細枝、季節の色）は 12b で、見た目は変えていない。[^code]

- 表はビルド時に native/TreeRules.cmake が TS から読み、`TreeRules.hpp`（`tokyo::rules::trees`）を作る。葉の暦の 13 種（LeafKind）、樹形 6 種（TREE_FORMS）、気象庁の平年日（TOKYO_PHENOLOGY）、季節のキー（SEASONS）、樹種の表 27 行（TABLE）と OTHER、補いの並木の 7 種（ADDED_SPECIES）、MONTH_STARTS・YEAR・OWN_DAYS、TWIGS_UNDER・TREE_MARKS・BARK.spread。C++ に値を写していない。
- `season::leavesOn(leaf, day, look)` は Web の leavesOn の移植。色は Web の `Color.setHex` と同じくリニア sRGB に直してから補間する（テストのしきい値が Web と同じになる）。API の `#rrggbb` は Web の getHexString と同じ式で sRGB に戻す。
- 樹種は `Catalog` で一度だけ表に通す（data/trees/meta.json の 233 種）。街は出発地・時刻・日付が変わるたびに作り直すので、`City` では引かない。ログ `tree_species_read` に種の数と所要時間を出す。
- 日付は時計の土台（[mac-game-clock.md](mac-game-clock.md)）の `Game::moment()` を読み、`Frame::day`（`season::dayOfYear`）で描画に渡す。API の既定の 2026-06-15 は 165 日目で、13 種すべてが満葉の緑（桜だけ 9 月 15 日へ 0.95 → 1 の途中で平均 0.967）。
- API: `state.dayOfYear`、`inspect` の `trees: true`（半径内の本数・裸・細枝の見える薄さ・葉の量の平均・葉の暦ごとの本数と平均の色）。ログ `scene_ready` に植えた本数 `treesPlanted` とモデルの無い種で外した本数 `treesWithoutModel`（`city_ready` の `trees` は街が読んだ調査の木の数で、意味が違うので名前を分けた）。

# 何をしたか（12b）

12b で葉の色と落葉を描き、樹種の樹形で立てた。[^code]

- **樹形**: street_trees.glb の 6 形（Cone・Vase・Round・Small・Umbrella・Weeping）を近景（0）と遠景（2）の 2 段で取り込み、樹種の表の form で選ぶ（Web の treeNode と同じ名前）。縮尺は Web の treeScale（高さは TREE_SPEC の高さとの比、横は枝張の比を STRETCH の 0.6〜1.6 倍に収める）。調査に枝張の無い木は樹高 × spreadPerHeight。補いの並木は ADDED_SPECIES の樹種の中央値 × 0.85〜1.15。TREE_SPEC・STRETCH は TreeRules.cmake で読む。
- **頂点の印**（Assets.cpp の treeMark、Drive.metal と同じ取り決め）: 頂点色の w に、葉は落ちる順番（TREE_MARKS.leafFrom〜1）、幹は -1、細枝は -2（`order <= twig / 2`）。前は `order < .02` をすべて幹にしていて、細枝と幹の区別が消えていた。葉の地色は陰りだけの灰色 `((shade × range + least) × gain)^(1/2.2)`（Web の LEAF_LIGHT。streetTrees.ts で名前を付けて export した）。前の緑がかった地色では桜の白・桃やいちょうの黄が緑灰色に濁る。
- **インスタンス**（`dressed`）: tint = (葉の色 × own, 葉の量)、lights.x = 葉の量 ≥ TWIGS_UNDER なら 1（細枝を隠す）。own は Web と同じ `1 + (fract(look × OWN_SHADE_STRIDE) − 0.5) × 2 × BARK.spread`。色は Web のリニアの値を `^(1/2.2)` で閉じて渡す（lit が albedo を pow 2.2 で開くため）。木の判定は名前の前方一致をやめて `Placement::tree`。
- **畳み**（Drive.metal の folded）: Foliage で、葉の札の順番 ≥ tint.a（Web の isFallen）か、細枝で lights.x > 0.5（isCovered）なら、頂点を木の足元（transform の平行移動）に置く。3 頂点が 1 点に重なり塗りに残らない。色のパス（prepare）と影のパス（cast）の両方で同じ関数を通す。影だけ入れないと裸木に葉の影が残る。
- **露出**: Web の gain（1.3）は葉の灰色に入れた。Mac の lit は three.js の MeshStandard と式が違うので、Mac の絶対値を 1 つだけ持つ（葉の albedo × 1.25、幹と細枝は前のまま 1.04）。前の緑の地色 × 1.37 と、6 月 15 日の撮影で樹冠の明るさが近くなる値（下の測った数）。
- **控え**（TreeDresses）: 葉の色は毎フレーム、範囲内の木ごとに求めていた（leavesOn は鍵を最大 8 つ走査し、fmod と pow を含む）。描画のスロットごとに「シーンの通し番号と日付」が変わったときだけ全部の木を求め直し、毎フレームは控えを写す。Scene は共有の const なので控えを持たせない（`Scene::serial` は解放したシーンの跡に作ったシーンを見分けるため）。求め直しをログ `tree_dresses`（treesDressed・dayOfYear・durationUs）に出す。
- **名前の無い道の補いの並木**: Web の addedRow と同じ鍵 `種別:round(経度/0.008),round(緯度/0.0065)` に `:species` を付けて Web と同じ textSeed（UTF-16 の符号単位の FNV-1a と最後の `h ^ h>>>15`）で引く。格子の幅は streetTreePlan.ts の ADDED_STREET_GRID、種別の綴りは roadClass.ts の kindFromGsi から読む。Mac の guideClass（地理院の rdCtg 0・1・その他）を national・prefectural・local に写す。名前のある道は路線の代わりに名前を同じ鍵の形に入れる。Web の鍵の書き方（テンプレート文字列）が変わったら cmake が止まる。
- **出典**: 出典画面に Web の credits.streetTrees.source（「出典：東京都建設局「都道の街路樹」…を加工して作成。」と「この著作物を改変（…）して利用しています。」）を、credits.ts の URL とライセンスを入れて 1 文 1 行の 2 行で出す（licensing-decisions の都の書式）。1 行目は横に縮めて描かれるが読める（出典画面の撮影で確かめた）。

# Web と違う所

| 項目               | Web                                                                     | Mac                                                                                  | 理由                                                                                                                                     |
| ------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 樹形               | 樹種の表の形（cone・umbrella・weeping など 6 形 × 3 段）                | 同じ 6 形 × 2 段（近景・遠景）。段は Scene を作るときに街の中心からの距離で 1 回選ぶ | 中景の段は今の LOD の仕組み（0 と 2）に無い（計画で外した）                                                                              |
| 木の番号 look      | 調査の木は `seedAt(lon, lat)`、補いは `textSeed(道/番号/側)`            | `random01(seedAt(p))`（幹の向きと同じ数）                                            | Web も向きと look に同じ数を使う。Mac の seedAt はゲームの座標の別のハッシュなので、木ごとの値は Web と同じにならない（分布は同じ一様）  |
| 補いの並木の樹種   | 道ごとに PLATEAU の路線名、無ければ近所の格子と種別の鍵で重み付きに選ぶ | 路線の代わりに道路名、無ければ Web と同じ格子と種別の鍵。textSeed も Web と同じ式    | ネイティブの道路網は PLATEAU の路線を持たない。名前の無い道は同じ鍵なら Web と同じ樹種になる。`has`（ADDED_SHARE）の間引きは入れていない |
| 補いの並木の大きさ | 樹種の中央値 × 0.85〜1.15（木の番号 textSeed(道/番号/側)）              | 同じ式。木の番号は `random01(seedAt(p))`                                             | Mac に道の番号の並びが無い                                                                                                               |
| 葉の露出           | three.js の MeshStandard、LEAF_LIGHT.gain                               | gain は同じ、Mac の lit で葉の albedo × 1.25                                         | Mac の照明の式が違う。前の 6 月の明るさに合わせた Mac の絶対値 1 つ                                                                      |
| 出典の生物季節観測 | 出典画面に無い（葉の時期はゲームの仮定と書く）                          | 同じ（足さない）                                                                     | 計画は「気象庁 生物季節観測」の行を足す案だったが、Web に文言が無い。Web の credits.streetTrees.use の書き方に合わせた                   |
| 葉の色の計算       | フレームごとにインスタンス属性を書く（日付が変わったとき）              | スロットごとの控え（シーンと日付が変わったとき）                                     | 同じ考え方。Mac は Scene を const で共有する                                                                                             |
| モデルの無い種     | 立てない（シュロ・竹など）                                              | 立てない                                                                             | 同じ。前の Mac は全種を立てていた。保存した地図の銀座四丁目で 1 本減った（props 4953 → 4952、画面の外）                                  |
| 表に行の無い種     | OTHER（round・yellow）                                                  | 同じ。tile の種番号が meta.json の外なら名前の無い種として OTHER                     | 同じ                                                                                                                                     |
| 日付の進み         | ゲームの時計（60 倍）で日が進む                                         | `Game::moment()`。プリセットの時刻は止まり、日付は「次の日」で進む                   | 時計の土台が進む時計を入れていない（items-decisions）                                                                                    |
| 品質の段           | graphics.streetTrees（full・simple・off）と 3 段の LOD                  | 0 と 2 の 2 段のまま                                                                 | 季節とは別（計画で外した）                                                                                                               |

# TS 側で名前を付けた数

式の中のリテラルを cmake の正規表現で読むより名前付きの定数にする方針（items-decisions）で、値を変えずに名前を付けた。

- 12a: `streetTreeSeason.ts` の `OWN_DAYS_STRIDE = 7.31`（木の番号から自分の日のずれを出す倍率）と、`streetTrees.ts` の `OWN_SHADE_STRIDE = 13.7`（葉と樹皮の濃さのずれの倍率、BARK.spread と組む）。
- 12b: `streetTreePlan.ts` の `ADDED_STREET_GRID = { lon: 0.008, lat: 0.0065 }`（名前の無い道の近所の格子）、`streetTrees.ts` の `LEAF_LIGHT = { least: 0.2, range: 0.8, gain: 1.3 }`（葉の札の明るさ）、`streetTreePlan.ts` の `ADDED_SIZE = { least: 0.85, range: 0.3 }`（補いの並木の大きさ、樹種の中央値 × 0.85〜1.15。12b のレビューで Geometry.cpp にリテラルを写していたのが見つかった）。ADDED_SIZE は値に加えて `const size = ADDED_SIZE.least + ADDED_SIZE.range * seed;` の使い方も cmake が一字一句確かめる（名前が残って式から外れても黙らないため）。
- 名前を付けられない式: Mac は Web の textSeed（FNV-1a を UTF-16 の符号単位に掛けて 1 回畳む）と同じ式を Seasons.cpp に持つ。値の表ではないので、cmake が streetTreePlan.ts の textSeed の本体の 3 行（初期値 `0x811c9dc5`、`Math.imul(h ^ text.charCodeAt(i), 0x01000193)`、`((h ^ (h >>> 15)) >>> 0) / 4294967296`）を一字一句確かめ、変わればビルドを止める。Tests.cpp の固定値 4 つ（node で出した値）は、Web 側が変わっても落ちないため。

vitest（streetTrees・streetTreeData）と tsc を通した。[^web]

# cmake で表を読むときの落とし穴

- SEASONS の種の切れ目を「括弧を `{}` に替えた後の `},` + 改行」で探すと、`{ on: P.ginkgoYellow, … },` のキーも同じ形で終わるので切れる位置を誤る。種は 1 段の字下げの行頭（`\n  ginkgo: `）で始まるので、そこを区切りにした。種の中は空白を全部除いてから `at(…)` と `{on:…}` を読み、読めたキーを消した残りが `{` `,` `}` だけでなければ、種の名前と残りを示して FATAL_ERROR にする。oxfmt が 1 つのキーを複数行に折っても読める。
- 書かれた `at(`・`on:` の数と読めた数を比べるだけだと、別の書き方のキーはどちらの数にも現れず、黙って消える。ginkgo の最後のキーを `bare(12, 14, 0xd39a1c)` や `...WINTER` に、willow の `at(4, 20, …)` を `full(4, 20, …)` にしても通り、willow の満葉が 4/20 から 10/30 にずれた（12a の 2 回目のレビューで見つかった。willow を見る検査は 1 月の裸だけなので気づかない）。種の段のスプレッド（`...EXTRA,`）も前の種の中身に付いたまま通った。どの表も「読んだものを消した残り」で守る。コメントは読む前に除く（前は SEASONS と TOKYO_PHENOLOGY にコメントの行を足すとビルドが止まった）。
- cmake のリストは、要素に閉じていない `[` があると次の `;` で区切らない。`": ["` を MATCHALL で数えると 6 件が 1 件になった（TOKYO_PHENOLOGY）。TOKYO_PHENOLOGY の残りは `[` を含んだままなので、リストにせず文字列のまま残りを調べる（前は `名前:` の数と比べていたが、スプレッドや引用符の名前はどちらの数にも現れない）。
- ADDED_SPECIES は `value: [` から最初の `]` までを読むと、`].concat(…)` で続けた行を黙って落とす。`], verified:` までを読み、読んだ行を消した残りがカンマと空白だけであることを確かめる（前は `species:` の数と比べていて、`...EVERGREEN_ROWS,` のスプレッドが通り、重みがずれた）。
- `string(REGEX MATCHALL "| \"…\"")` は TreeForm の行にも当たるので、LeafKind の型の宣言だけを切り出してから読む。
- 樹種の表（TABLE）の行を「パターンの後ろの `/,`」で探し、同じ `/,` の数と比べると、TS の書き方が変わったときに黙って誤る。シュロの行に `/u` を付けると行の数も `/,` の数も 1 つ減って一致したまま行が消え、`/サルスベリ|a\/b/` は `b/,` から読まれてパターンが `b` に化けた（12a のレビューで見つかった）。今は括弧を `{}` に替えてから、行を自分の括弧ごと（`[/…/, "形", "暦"]` か `[/…/, null]`、oxfmt の折り返しと末尾のカンマも可）で読み、読んだ行を消した残りにカンマと空白以外があれば FATAL_ERROR にする。
- C++ は std::regex（ECMAScript）で UTF-8 のバイト列を探す。`.`・`[…]`・`?`・`*` などはバイト 1 つに掛かり、Web の RegExp（UTF-16 の 1 文字）と答えが変わる（単体の C++ で `メタセ.イア`・`[イい]チョウ`・`サク?ラ` が一致しなかった）。そこで cmake は、パターンが名前と `|` と選択肢の終わりの `$`（`アカシア$`）だけで書かれていることを確かめ、他の記号（`\ . [ ] ( ) { } * + ? ^ $ "`）があれば行を示して止める。名前だけなら UTF-8 は文字の頭でしか一致しないので Web の RegExp.test と同じ答えになる。同梱の 233 種で Web の treeKindOf と形・葉の暦・known が全行一致した（表に行の無い種 31、モデルの無い種 9 も両方同じ）。[^parity]

TS の SEASONS のキーを 1 つ壊す（`at(4, 3, 0x9dbb4e, 0)` を `at(4, 3, 0x9dbb4e)` にする、`bare(…)`・`full(…)`・`...WINTER` に替える、`{ on: [12, 14] }`・`0.7 * 1`・`7e-1` と書く、種の名前に引用符を付ける・字下げを変える、種の段にスプレッドを入れる）と、cmake は「Cannot read the keys of ginkgo in SEASONS ([] shown as {}), left: …」で止まり、残りを示した。TOKYO_PHENOLOGY のスプレッドと引用符の名前は「Cannot read these days of TOKYO_PHENOLOGY」、ADDED_SPECIES のスプレッドは「Cannot read these rows of ADDED_SPECIES」、`].concat(…)` は「Cannot read added from treeAssumptions」で止まった。3 つの表にコメントの行を足しても出力は変わらない。TABLE は、フラグ（`/ケヤキ/i`・シュロの行の `/u`）、エスケープした `\/`、要素が 4 つの行、`new RegExp(…)` の行で「Cannot read these rows of TABLE」、`[イい]チョウ`・`メタセ.イア`・`サク?ラ` で「uses more of RegExp than names」で止まった。どれも scratchpad に写した TS に TreeRules.cmake を `cmake -P` で読ませて確かめ、変えていない写しからの出力はビルドの TreeRules.hpp とバイトまで同じだった。[^harness]

# 検査が守っていること

- 調査の木の樹種がタイルの番号から `Placement::tree` まで届くこと: seasons-api は葉の暦 evergreen の木が半径内にあることを必須にし、1 月 25 日に葉の量 > 0.8 を条件なしで見る。補いの並木の 7 種（ADDED_SPECIES）に evergreen は無いので、evergreen は調査の樹種からしか植わらない。いちょうは補いの並木からも出るので、いちょうの本数だけでは守れなかった（12a のレビューで、meta.json の樹種名を全部未知にしたアプリが通った）。
- モデルの無い種を立てないこと: drive-tests の checkTreePlanting が、通信なしの既定の街で植わった調査の木を 1 本シュロ（kind なし）に、別の 1 本をいちょうに替えて Scene（Usage::Inspect）を作り直し、`treesWithoutModel` が 1 増えること、元の場所に何も立たないこと、いちょうにした木の `Placement::tree` がいちょうであることを見る。替える前に植わっていた木を選ぶので、立てられない場所の木で空振りしない。既定の出発地は `treesWithoutModel` が 0 なので、この分岐を ctest で通すのはこの検査だけ。
- 木ごとの番号 `Placement::look`（auditTrees と 12b の描画が読む）: 同じ checkTreePlanting が、植わった調査の木の look が `random01(seedAt(p))`（幹の向きと同じ数）であること、木ごとに違う（最小と最大の差が 0.5 より大きい）ことを見る。Geometry.cpp の look の代入を消すと落ちる。

# 測った数

- 樹種: 233 種のうち表に行の無い種 31（OTHER）、モデルの無い種 9（Web の treeKindOf も同じ数）。葉の暦は Web の leavesOn と 1e-5 まで同じ。表に通すのは 1 回で約 10 ms（`tree_species_read` の durationUs 9,915〜10,690）。[^tests]
- 通信なしの既定の出発地（東京駅・丸の内）: 植えた木 1,308 本、モデルの無い種で外した木 0。半径 400 m の 653 本（いちょう 360）で、6 月 15 日は裸 0、1 月 25 日は裸 607 本・いちょうの葉 0、11 月 23 日（いちょうの黄葉日）はいちょうの葉 0.867・色 #e2b221。
- 保存した地図（.qa/mac/tiles）: 銀座四丁目で植えた木 773 本・外した木 1 本、丸の内で 834 本・0 本。変更前後の撮影（遠景のカメラ、昼、交通なし）は画素まで同じだった。
- 12b の樹形と縮尺: 通信なしの既定の出発地で植えた木は 1,308 → 1,307 本（樹冠の幅が変わり、案内標識を隠す木の判定で 1 本外れた）。描く三角形は measure-renderer の平均で 1,253,518 → 1,256,511（+0.24 %）。
- 12b の葉の色の計算（drive-tests の中で 100 回の平均、ほかのワークツリーのビルドと並行のため揺れる）: objectsFor は木を染めないとき 32〜52 µs、範囲内の木を毎回染めると 200〜280 µs（leavesOn が大半。std::fmod をやめて静かなときで 1,307 本 56 µs）。控え（TreeDresses）を使うと 57 µs 前後で、求め直しは保存した地図の丸の内で 838 本 72〜80 µs（`tree_dresses`）。
- 12b の measure-renderer（drive プリセット 600 フレーム、ロードアベレージ 250 超の中で 3 回ずつ）: Metal 4 の cpuMs の中央値は前 0.64〜2.60 ms、後 0.41〜0.57 ms、直接描画は前 2.33〜3.19 ms、後 1.91〜2.69 ms。揺れの中で悪化は見えない。[^tests]
- 12b の露出: 6 月 15 日の遠景のカメラで、近くの樹冠の葉らしい画素（緑が赤と青以上）の平均の輝度は、前の緑の地色 × 1.37 が 52.9、灰色の地色で Mac の倍率なしが 37.6、× 1.25 で 48.5。少し奥の木は 97.6・86.5・99.6。
- 12b の 2 経路の比較: check-renderers の 11 視点（1 月 25 日の bare-trees を足した）すべてで changedFraction 0、最大の画素差 1。シェーダー検証つきも同じ。
- 12b の影の畳みの A/B: 影のパス（cast）だけ畳みを外したアプリの写しで 1 月 25 日の昼を撮ると、遠景のカメラで 42,869 画素、行幸通りの見下ろしで 19,199 画素が変わり（差 8 以上）、どれも外した方が暗い。差は裸木の下の歩道の影と樹冠の中の自分の影だけ。2 経路は同じ `placed()` を通るので、check-renderers の一致はこれを確かめない。
- 12b の画素の検査（`just check-mac-seasons`、同梱の地図、丸の内の中央分離帯にいちょうが並ぶ通りを東から見下ろす。目は 35.6814, 139.765, 50 m、見る先は 35.6821, 139.763）: 並木の矩形 [0.45, 0.56, 0.505, 0.83] の平均（百万分の一）と、木の脇の車道の矩形 [0.396, 0.778, 0.4375, 0.815] の輝度。しきい値は壊していないビルドと壊したビルドのほぼ中間に置いた。

  | 検査                            | 壊していない   | 壊したビルド                      | しきい値            |
  | ------------------------------- | -------------- | --------------------------------- | ------------------- |
  | 1/25 の青 − 緑（葉が無い）      | +18,231        | folded() が常に false: −131,050   | −50,000 以上        |
  | 6/15 から 1/25 に失った緑       | 54,751         | folded() が常に false: −65,911    | 25,000 以上         |
  | 6/15 の緑 − 赤、緑 − 青         | 89,817、59,648 | 葉の tint を外す: 29,409、−31,032 | 60,000、15,000 以上 |
  | 11/23 の min(赤, 緑) − 青（黄） | 154,622        | 葉の tint を外す: 約 −61,000      | 50,000 以上         |
  | 1/25 の車道の輝度 − 6/15        | 51,460         | cast から placed() を外す: 0      | 26,000 以上         |

  日付で日の向きは変わらない（6/15 と 11/23 の車道の輝度が同じ 369,240）。撮影 23 枚と検査で約 7 秒。保存した地図ではなく同梱の地図にしたのは、check-mac-optics と同じく `just check-mac` から .qa/mac/tiles なしで回すため。

- 12b の撮影（[^capture]、保存した地図）: 1 月 25 日は落葉樹が裸で細枝が見え、常緑樹だけ緑。3 月 31 日は桜が白〜桃で、いちょうなどは芽吹きの薄い緑。6 月 15 日は全部緑で、細枝が樹冠から突き出ない。11 月 23 日は行幸通りのいちょうが円錐形で黄、ケヤキが橙。12 月 10 日は散りかけ。1 月 25 日の夕方は日が低く、影は目では確かめられない。

# 残っていること

- 樹皮の色（BARK_OF）、風の揺れ、夜の照り返し、車道上の枝払い、植樹桝（計画で外した）。幹と細枝は今も 0x675244 の 1 色。
- 木の向きは今も幹の番号の乱数（Web は道の向き）。
- Web が main で足した公園・緑地の木（woodTrees.ts、同じモデルと材質を使う）は Mac に無い。
- 補いの並木の間引き（ADDED_SHARE の `has`）、幅員の下限（ADDED_FROM_WIDTH）、調査のある都道を外す条件は Web と違う（Mac は幅 6 m 以上で交差点に触れない切れ端）。
- Web と並べた色の比較はしていない（このワークツリーでは Chrome を開かない）。
- 近景の裸木で、細枝の札が細い枝ではなく枝の筋の入った茶色の板に見える（1 月 25 日の遠景のカメラの手前のケヤキ、11 月の見下ろしで葉が 0.72 未満の木の暗い塊）。Web は距離でアルファの切り方を変える（streetTrees.ts の cover）が、Mac は一律 0.46。Web と並べていないので差かどうかは未確定。並べられる環境で比べ、差があれば細枝だけアルファの閾値を上げるか cover の式を読む（12b のレビューの nit）。
- 名前の無い道の補いの並木は 12b で Web の鍵にそろえた。「同じ名前の道・同じ鍵の名前の無い道の切れ端に植わった補いの並木は 1 種」を drive-tests の checkTreePlanting が見る（通信なしの既定の出発地で、2 本以上の切れ端を持つ名前のある道 12・名前の無い鍵 4。鍵を切れ端ごとにすると落ちる）。
- Web の TABLE の並びで、調査の樹種「ニセアカシア」「モリシマアカシア」は、前の行の「カシ」に先に当たって round・evergreen になる（後ろの「アカシア$」の行に届かない）。Mac は Web をそのまま写しているので同じ答えで、直すなら Web 側の表（12a のレビューの補足）。
- 歩道の置き物（Kerbside.cpp）は `city.trees` を読むので、立てなくなったシュロなどの場所も今のまま避ける。

[^code]: native/TreeRules.cmake ほか（sources の code）

[^web]: src/world/streetTreeSeason.ts ほか（sources の web）

[^tests]: native/tests/Tests.cpp ほか（sources の tests）

[^parity]: Web と Mac の答えの突き合わせ（sources の parity）

[^harness]: TreeRules.cmake に壊した TS を読ませる検査（sources の harness）

[^capture]: 季節の撮影（sources の capture）
