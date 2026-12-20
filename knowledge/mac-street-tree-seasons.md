---
type: Reference
title: Mac 版の街路樹の季節（樹種の表・葉の暦を Web から読み、木ごとの葉を日付で決める）
description: Mac 版が Web の streetTreeSeason.ts・streetTreeKinds.ts の表（葉の暦 13 種・樹種の表・補いの並木の樹種）を native/TreeRules.cmake でビルド時に読み、Game::moment() の日付から木ごとの葉の量と色を決めるまで（項目 12 の 12a、描画はまだ変えない）。Web と違う所とその理由、cmake で表を読むときの落とし穴、測った数（233 種のうち表に行の無い 31 種、モデルの無い 9 種、API の 6 月・1 月・11 月の木の数）。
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
  - id: harness
    resource: scratchpad の driver.cmake（read_rules を写しの TS に向けて native/TreeRules.cmake を include する）と mutate.py（TS の 1 か所を置き換える）。フラグ・エスケープ・4 要素・new RegExp・文字クラス・`.`・`?`・SEASONS のキー欠けの 9 通り（git 管理外）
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

# Web と違う所

| 項目               | Web                                                                     | Mac                                                                                 | 理由                                                                                                                                          |
| ------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 樹形               | 樹種の表の形（cone・umbrella・weeping など 6 形 × 3 段）                | 今のまま樹高で Small・Vase・Round（形は `TreeKind::form` に持つだけ）               | items-decisions で樹形も項目 12 に含めたが、12a は見た目を変えない。モデルの取り込みと配置の縮尺が変わるので描画のバッチで入れる              |
| 木の番号 look      | 調査の木は `seedAt(lon, lat)`、補いは `textSeed(道/番号/側)`            | `random01(seedAt(p))`（幹の向きと同じ数）                                           | Web も向きと look に同じ数を使う。Mac の seedAt はゲームの座標の別のハッシュなので、木ごとの値は Web と同じにならない（分布は同じ一様）       |
| 補いの並木の樹種   | 道ごとに PLATEAU の路線名、無ければ近所の格子のハッシュで重み付きに選ぶ | 道路名の FNV-1a、無ければ道の切れ端（交差点ごと）の中点の seedAt で、同じ重みで選ぶ | ネイティブの道路網は PLATEAU の路線を持たない。std::hash は実装で値が変わりうる。名前の無い道は交差点ごとに樹種が変わりうる（残っていること） |
| 補いの並木の大きさ | 樹種の中央値 × 0.85〜1.15                                               | 今のまま 6〜10 m・枝張 3.7 m                                                        | 12a は見た目を変えない                                                                                                                        |
| モデルの無い種     | 立てない（シュロ・竹など）                                              | 立てない                                                                            | 同じ。前の Mac は全種を立てていた。保存した地図の銀座四丁目で 1 本減った（props 4953 → 4952、画面の外）                                       |
| 表に行の無い種     | OTHER（round・yellow）                                                  | 同じ。tile の種番号が meta.json の外なら名前の無い種として OTHER                    | 同じ                                                                                                                                          |
| 日付の進み         | ゲームの時計（60 倍）で日が進む                                         | `Game::moment()`。プリセットの時刻は止まり、日付は「次の日」で進む                  | 時計の土台が進む時計を入れていない（items-decisions）                                                                                         |
| 品質の段           | graphics.streetTrees（full・simple・off）と 3 段の LOD                  | 0 と 2 の 2 段のまま                                                                | 季節とは別（計画で外した）                                                                                                                    |

# TS 側で名前を付けた数

式の中のリテラルを cmake の正規表現で読むより名前付きの定数にする方針（items-decisions）で、値を変えずに 2 つ名前を付けた。`streetTreeSeason.ts` の `OWN_DAYS_STRIDE = 7.31`（木の番号から自分の日のずれを出す倍率）と、`streetTrees.ts` の `OWN_SHADE_STRIDE = 13.7`（葉と樹皮の濃さのずれの倍率、BARK.spread と組む）。vitest（streetTrees・streetTreeData の 69 件）と tsc を通した。[^web]

# cmake で表を読むときの落とし穴

- SEASONS の種の切れ目を「括弧を `{}` に替えた後の `},` + 改行」で探すと、`{ on: P.ginkgoYellow, … },` のキーも同じ形で終わるので切れる位置を誤る。種は 1 段の字下げの行頭（`\n  ginkgo: `）で始まるので、そこを区切りにした。種の中は空白を全部除いてから `at(…)` と `{on:…}` を読み、書かれた `at(`・`on:` の数と読めた数が違えば FATAL_ERROR にする。oxfmt が 1 つのキーを複数行に折っても読める。
- cmake のリストは、要素に閉じていない `[` があると次の `;` で区切らない。`": ["` を MATCHALL で数えると 6 件が 1 件になった（TOKYO_PHENOLOGY）。数えるのは括弧を含まない形（`名前:`）にする。
- `string(REGEX MATCHALL "| \"…\"")` は TreeForm の行にも当たるので、LeafKind の型の宣言だけを切り出してから読む。
- 樹種の表（TABLE）の行を「パターンの後ろの `/,`」で探し、同じ `/,` の数と比べると、TS の書き方が変わったときに黙って誤る。シュロの行に `/u` を付けると行の数も `/,` の数も 1 つ減って一致したまま行が消え、`/サルスベリ|a\/b/` は `b/,` から読まれてパターンが `b` に化けた（12a のレビューで見つかった）。今は括弧を `{}` に替えてから、行を自分の括弧ごと（`[/…/, "形", "暦"]` か `[/…/, null]`、oxfmt の折り返しと末尾のカンマも可）で読み、読んだ行を消した残りにカンマと空白以外があれば FATAL_ERROR にする。
- C++ は std::regex（ECMAScript）で UTF-8 のバイト列を探す。`.`・`[…]`・`?`・`*` などはバイト 1 つに掛かり、Web の RegExp（UTF-16 の 1 文字）と答えが変わる（単体の C++ で `メタセ.イア`・`[イい]チョウ`・`サク?ラ` が一致しなかった）。そこで cmake は、パターンが名前と `|` と選択肢の終わりの `$`（`アカシア$`）だけで書かれていることを確かめ、他の記号（`\ . [ ] ( ) { } * + ? ^ $ "`）があれば行を示して止める。名前だけなら UTF-8 は文字の頭でしか一致しないので Web の RegExp.test と同じ答えになる。同梱の 233 種で Web の treeKindOf と形・葉の暦・known が全行一致した（表に行の無い種 31、モデルの無い種 9 も両方同じ）。[^parity]

TS の SEASONS のキーを 1 つ壊す（`at(4, 3, 0x9dbb4e, 0)` を `at(4, 3, 0x9dbb4e)` にする）と、cmake は「Read 7 of the 8 keys of ginkgo in SEASONS」で止まった。TABLE は、フラグ（`/ケヤキ/i`・シュロの行の `/u`）、エスケープした `\/`、要素が 4 つの行、`new RegExp(…)` の行で「Cannot read these rows of TABLE」、`[イい]チョウ`・`メタセ.イア`・`サク?ラ` で「uses more of RegExp than names」で止まった。どれも scratchpad に写した TS に TreeRules.cmake を `cmake -P` で読ませて確かめ、変えていない写しからの出力はビルドの TreeRules.hpp とバイトまで同じだった。[^harness]

# 検査が守っていること

- 調査の木の樹種がタイルの番号から `Placement::tree` まで届くこと: seasons-api は葉の暦 evergreen の木が半径内にあることを必須にし、1 月 25 日に葉の量 > 0.8 を条件なしで見る。補いの並木の 7 種（ADDED_SPECIES）に evergreen は無いので、evergreen は調査の樹種からしか植わらない。いちょうは補いの並木からも出るので、いちょうの本数だけでは守れなかった（12a のレビューで、meta.json の樹種名を全部未知にしたアプリが通った）。
- モデルの無い種を立てないこと: drive-tests の checkTreePlanting が、通信なしの既定の街で植わった調査の木を 1 本シュロ（kind なし）に、別の 1 本をいちょうに替えて Scene（Usage::Inspect）を作り直し、`treesWithoutModel` が 1 増えること、元の場所に何も立たないこと、いちょうにした木の `Placement::tree` がいちょうであることを見る。替える前に植わっていた木を選ぶので、立てられない場所の木で空振りしない。既定の出発地は `treesWithoutModel` が 0 なので、この分岐を ctest で通すのはこの検査だけ。

# 測った数

- 樹種: 233 種のうち表に行の無い種 31（OTHER）、モデルの無い種 9（Web の treeKindOf も同じ数）。葉の暦は Web の leavesOn と 1e-5 まで同じ。表に通すのは 1 回で約 10 ms（`tree_species_read` の durationUs 9,915〜10,690）。[^tests]
- 通信なしの既定の出発地（東京駅・丸の内）: 植えた木 1,308 本、モデルの無い種で外した木 0。半径 400 m の 653 本（いちょう 360）で、6 月 15 日は裸 0、1 月 25 日は裸 607 本・いちょうの葉 0、11 月 23 日（いちょうの黄葉日）はいちょうの葉 0.867・色 #e2b221。
- 保存した地図（.qa/mac/tiles）: 銀座四丁目で植えた木 773 本・外した木 1 本、丸の内で 834 本・0 本。変更前後の撮影（遠景のカメラ、昼、交通なし）は画素まで同じだった。

# 残っていること

- 葉の色・落葉・細枝・影の畳みの描画（12b）。
- 樹種ごとの樹形（6 形 × 段）の取り込みと配置の縮尺。items-decisions で項目 12 に含めたが、計画（item-12.json）の 12b〜12e にはこれを描くバッチが無く、どのバッチで入れるかはオーケストレーターがまだ決めていない。12a は形（`TreeKind::form`）を `Placement::tree` まで運ぶだけで、モデルは今も樹高で Small・Vase・Round を選ぶ。
- 補いの並木の大きさを樹種の中央値にすること。
- 名前の無い道（HUD の「一般道」）の補いの並木は、道の切れ端（交差点で切れる）ごとに樹種を引くので、12b で色が付くと交差点ごとに樹種が変わりうる。Web は近所の格子（経度 0.008°・緯度 0.0065°）のハッシュで 1 本の道をそろえる。
- 歩道の置き物（Kerbside.cpp）は `city.trees` を読むので、立てなくなったシュロなどの場所も今のまま避ける。

[^code]: native/TreeRules.cmake ほか（sources の code）

[^web]: src/world/streetTreeSeason.ts ほか（sources の web）

[^tests]: native/tests/Tests.cpp ほか（sources の tests）

[^parity]: Web と Mac の答えの突き合わせ（sources の parity）

[^harness]: TreeRules.cmake に壊した TS を読ませる検査（sources の harness）
