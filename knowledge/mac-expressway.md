---
type: Reference
title: Mac 版の都市高速の構造データと名前付き地点（DeckIndex・expresswaySpots・rampChain）と、地点への移動・床版上の保持・ランプの足と街路の接続
description: Mac 版が都市高速のタイルから床版の面だけでなく chunk の id・run・k・next・decks・車線と路肩、run の両端、入口の記録を持つようにした（DeckIndex）。Web 版の expresswaySpots（入口・出口・路線の名前付き地点）と rampChain（入口ランプの chunk の連なり）を C++ に移し、API の help に地点を出す。Web と同じ地点になることの確かめ方と、Mac で変えた所（id を文字列のまま持つ、事業者名の判定を語彙で行う、空白の範囲、起動時に全タイルを読む）。 07-2a で、X の一覧・広域地図・API の spot から地点へ移って床版（出口・路線）や入口のランプへ着地し、アクセルを踏むまでその場に保つ（arrivalFor・DeckHold）ようにした。その Web との違い（待ち時間なし、本線へ同じ地域で置く、chunk の端から 2 m、壁があれば chunk をたどる、駐車ブレーキでの保持、R は向きを問わない、API の layer warp は保持しない）。 07-2b で、ランプの足を Web の joinExpressway の規則 (b)(c) で前方の街路の線分へ接続線でつなぎ（RampJoin.cpp）、入口は手前の街路の車線（右折なら右車線）に着地して（entranceLanding）、街路から自動運転で本線まで上がれるようにした。移していない規則 (a)、高さの差 1.7 m の条件を書く。床版に立ち入る建物は Web の cutAboveDecks と同じ規則で桁下へ切り下げる（DeckCuts.cpp。芝公園入口の料金所の屋根が床版を塞がなくなる）。
tags: [roads, testing, logging]
status: draft
stale_after: 2027-06-20T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-20T08:40:00Z }
verified:
  - {
      by: "process:help の expresswaySpots と Web の expresswaySpots（tsx で同じタイルを読む）の突き合わせ（7 件の順・名前・役割・xid・runS・lat/lon・approach の有無が一致）",
      at: 2026-12-20T08:21:00Z,
    }
  - { by: "process:drive-tests checkExpresswaySpots・checkExpressway", at: 2026-12-20T08:25:00Z }
  - {
      by: "process:vitest tests/entranceMarks.test.ts・tests/expresswayWarp.test.ts（SEAM_REACH_M の括り出し後）",
      at: 2026-12-20T08:25:20Z,
    }
  - {
      by: "process:ctest expressway-warp（native/tests/expressway-warp.jsonl、オフライン）と drive-tests checkExpresswayWarp。保持の分岐を外すと「the brake at a standstill does not back a held car」で落ちることも確かめた",
      at: 2026-12-20T09:50:00Z,
    }
  - {
      by: "process:out/drive --script で 7 地点すべてに warp（出口・路線・direct は deck、芝公園入口と汐留入口は ramp、warp_approach_missed / warp_deck_missed は 0 件）",
      at: 2026-12-20T09:44:00Z,
    }
  - {
      by: "process:ctest expressway-warp に足したタイトルの再読み込み（時刻を変えてもランプに保持）・新しい日（床版に保持）・タイトルの →（街路へ、保持なし）。タイトルの再着地を元の reset(home.p) に戻すと /road/xid の行で落ちることを確かめた",
      at: 2026-12-20T11:40:00Z,
    }
  - {
      by: "process:ctest expressway-warp に足した X の一覧の右の地図のタップ（click op）。ログで warp_start（source locations）と warp_landed が同じ spanId で出て、log スキーマの違反 0 を確かめた",
      at: 2026-12-20T12:50:00Z,
    }
  - {
      by: "process:drive-tests の walledDeckCity（斜めの壁を置いた合成の床版）で、R・救護後の復帰・deckLanding が壁の手前の床版に置くことを確かめた。修正前の ExpresswayWarp.cpp に戻すと、deckLanding の表明と R の表明の両方で落ちる。out/drive --script（タイルなし）で芝公園出口から 4 秒走って壁に当たった車が、R で床版（24402611:18、y=14.61）に残ることも確かめた",
      at: 2026-12-20T13:25:00Z,
    }
  - {
      by: "process:drive-tests checkRampJoin（接続の規則・着地の合成の街）。右折の判定の符号を逆にすると左折の車線の表明で落ちる",
      at: 2026-12-21T10:00:00Z,
    }
  - {
      by: "process:checkRampJoin に足した表明（坂のランプの (c)、床版の継ぎ目のそばの (c)、RouteGoal::onDeck、同梱の街を平らな地形で組んだ City の接続線）。City.cpp の joinFeet の呼び出し・offLevel の onDeck の分岐・(c) の床版の高さ・高さの条件・継ぎ目からの余白をそれぞれ外すと落ちることを確かめた",
      at: 2026-12-21T11:06:30Z,
    }
  - {
      by: "process:check-mac-trips の合図不履行の行程と check-mac-underpass を、07-2b の前（ef71e21e）と後のビルドで流し、同じ違反・同じ失敗になることを確かめた",
      at: 2026-12-21T11:07:00Z,
    }
  - {
      by: "process:just check-mac-entrances（記録した地図、交通なし）。芝公園入口・汐留入口とも landing approach・右車線・床版でない街路に着地し、自動運転で本線の chunk（24402611:22・45021976:3）まで違反 0・接触 0",
      at: 2026-12-21T10:01:00Z,
    }
  - {
      by: "process:drive-tests checkDeckCuts（Web の tests/buildingCut.test.ts と deckSurface.test.ts の deck cut points に当たる表明、同梱の床版に料金所の屋根を置いた City）。切り下げの呼び出し・厚みの無い建物の壁・屋根が覆う判定・またぐ物の除外・盛土の地面・トンネルの除外・外壁の高さ・最も低い桁下をそれぞれ外すと落ちることを確かめた",
      at: 2026-12-21T12:01:00Z,
    }
  - {
      by: "process:just check-mac-entrances（交通なしと交通ありの 1 周ずつ。交通ありも 2 回流して応答が一致）、check-mac-routes・check-mac-departures・check-mac-expressway を切り下げの前後で流して応答が一致。capture で両入口の先の宙に浮いた板が消えたことを見た",
      at: 2026-12-21T12:58:00Z,
    }
  - {
      by: "process:openOverStreet の結果と Web の crossesLine（tsx、保存した地理院のタイル）の突き合わせ。drive-tests checkOpenStructures に足した表明は、寄せた線で見るように戻すと落ちる",
      at: 2026-12-21T12:38:00Z,
    }
  - {
      by: "process:out/drive の capture で、両入口の着地直後（後方視点）・俯瞰・曲がり終わり・登り、データの全ランプの足 10 か所の俯瞰を見た",
      at: 2026-12-21T10:03:00Z,
    }
  - {
      by: "process:check-mac-expressway・check-mac-routes・check-mac-departures を変更の前後で流し、応答を突き合わせた（到着・違反・接触は同じ。麻布台は差 0、ほかは車輪の回転角と位置の mm 以下の差）",
      at: 2026-12-21T09:56:00Z,
    }
---

# Mac 版の都市高速の構造データと名前付き地点

## 何を持つようにしたか

- `DeckIndex`（native/src/ExpresswaySpots.hpp）: タイルの chunk（id・run・k・cls・name・ref・next・最初と最後の測点の距離・車線数・車線幅・路肩・トンネルか・decks・全測点の lon/lat/s）、run（cls と start / end の kind・parent・parentS）、entrances。id は 1 度だけ登録し、先に読んだ方を残す（Web の Map と同じ）。
- `City::decks` は街の 3×3 タイルぶん、`loadDecks` が床版の Road を切るときに同じ chunk を登録し、各 Road に `chunk`（`City::decks.chunks` の添字）を入れる。床版は `split` で切られないので、測点 `station` と `stationSpan` は chunk の s0〜s1 に収まる（checkDeckChunks が全 11 タイルで確かめる）。
- `Catalog::expressway` は meta.json の全タイル（同梱 11 枚、312 chunk）から作る名前付き地点。Web も一覧のために全タイルを直接読む（expresswayWarp.ts fetchExpresswayTiles）。起動時の所要は `expressway_spots_read` の `durationUs` で 5.3〜9.1 ms（M2 Max、2026-12-20 の 3 回: 5,341・6,093・9,108 µs）。
- 値（MAX_CHAIN_HOPS・MERGE_TRAIL_M・EXIT_LEAD_M・OPEN_END_REACH_M と、入口の街路側着地で使う APPROACH_M ほか）は native/ExpresswayRules.cmake が expresswayWarp.ts から、seam をたどる 1 m は entranceRamp.ts の `SEAM_REACH_M` から、距離の球の半径は expressway/geo.ts の `R` から読む。1 m は式の中のリテラルだったので、TS 側で名前付きの export に括り出した（値と振る舞いは同じ）。

## Web と同じであることの確かめ方

- `out/drive --script .qa/mac/spots.jsonl`（help と shutdown の 2 行）の `expresswaySpots` を、Web の `expresswaySpots(tiles)` を tsx で同じタイルに当てた出力と並べた。7 件（汐留入口・汐留出口・芝公園出口・芝公園入口・都心環状線・1号羽田線・11号台場線）の順、xid、runS、lat/lon、approach の有無がすべて一致した。
- drive-tests の checkExpresswaySpots は Web の tests/expresswayWarp.test.ts と tests/entranceMarks.test.ts の同じ観点を出荷タイルで見る: 名前と役割、事業者名の除去、分合流（汐留入口 = 45021976 の 186.25 m など）、合流の先・分流の手前の範囲、分流の無い出口（4853799 の start を open に）と 100 m より遠い本線、名前の無い入口（台場）、approach の記録、rampChain の seam（861095931 → 207111988、23705286 → 45068172）と未読の chunk で止まること。

## Mac で変えた所

- id は数値にせずデータの文字列のまま持つ。Web が文字列で比べ、`<run>:<k>` の組み立ても同じにするため。`Road::run`（int64）は合流の判定に既にあり、そのまま残した。
- 事業者名の判定（roadNames.ts hasOperatorWord）は OPERATOR_PATTERNS の正規表現ではなく、既存の語彙 names.txt（OPERATOR_WORDS）を「どこかに含むか」で見る。JavaScript の正規表現（ローマ字の語の境界、英語名の `[\s_-]*` 区切り）を std::regex に移すより、語彙で十分なため: 地点の名前はデータの日本語の施設名で、語が含まれれば事業者を指すことに変わりない。Web より狭い所: 英語の語の中の空白は 1 つ以上の空白とだけ照合し、`_`・`-` 区切りは見ない。Web より広い所: ローマ字の語が長い語の一部に現れても事業者名とみなす（Web はローマ字の別の語を通すために語の境界を見る）。どちらも出荷データの日本語の名前では結果が変わらない。
- 名前の前後の空白（JavaScript の `\s` と `trim()`）は ASCII の空白、ノーブレークスペース、全角空白、BOM だけを空白とする。std::regex に Unicode の文字クラスが無いため。出荷データの名前（8 種）には空白そのものが無い（2026-12-20、python で Zs と制御空白を数えて 0）。
- 距離は Web と同じ haversine（球の半径も同じ値）で測る。Mac の投影（project）は楕円体の係数を含み Web の球の距離とわずかに違うので、OPEN_END_REACH_M の境目で結果が変わりうるため。

## 地点への移動と床版上の保持（07-2a）

- 着地は `arrivalFor`（native/src/ExpresswayWarp.cpp）1 か所で決める。出口・路線・`direct` の入口は chunk（`City::decks` の添字）の Road のうち地点に最も近いものへ、入口はランプの chunk の始点（入口の点から GROUND_END_REACH_M 以内）から END_CLEARANCE_M 上へ置く。ランプが無ければ本線の床版（`main`、warn `warp_approach_missed`）、床版も無ければ街路（warn `warp_deck_missed`）。地域の読み込み前の「道路が無い」判定（Platform・Automation の sync / warp）と、着地そのもの（`Game::changeCity`、タイトルでの再着地）が同じ関数を通るので、判定と着地が食い違わない。
- 保持（`DeckHold.hpp`）は deckHold.ts の stepDeckHold / isStopExcused をそのまま写した純関数。PEDAL_RELEASE は cmake で deckHold.ts から読む。保持中は Driving.cpp の分岐でタクシー同乗と同じ「駐車ブレーキだけ」の入力を与える。75条の8 の停止検査は違反の移植側が `Game::stopExcused()` を読む（ここでは入れない）。
- 移動の一覧（X）は出発地の後ろに 7 地点を並べ、検索語があれば地点を先に出す。地点の照合だけは warp.ts searchPlaces と同じく、名前・種別・別名（expresswayWarp.ts `EXPRESSWAY_AKA`、cmake で読むために TS 側で名前付きの export にした）を NFKC で畳んで語ごとに含むかで見る。語の分け方は広域地図の `atlas::Finder` と同じ `atlas::searchWords`（全角空白でも分ける）を使う。最初の版は istringstream で ASCII 空白だけで分けていたので、IME の全角空白で区切った「入口　汐留」が X の一覧でだけ 0 件だった（2026-12-20 のレビューで見つかり、drive-tests checkWarpList に足した）。広域地図は入口を緑の点にし、検索にも全地点を足す（main.ts warpPlaces の末尾）。

## 移動で Mac が Web と違う所

- 待ち時間（WARP_WAIT_MS・WARP_DECK_WAIT_MS・deckWarpStep）と `warp_landed` の `durationMs`・`streetFirst` は写さない。Mac は地域を裏で組んでから 1 度に差し替えるので、床版の collider を待つ段が無い。
- 入口のランプが見つからないとき、Web は本線の点へもう 1 度移動する（足の周り 400 m にしか collider が無いため）。Mac の City は足から City::radius まで床版を持つので、同じ地域のまま本線へ置く。
- 床版への着地の「端から 2 m」は chunk の端から測る。Mac は chunk を測点ごとの短い Road に切るので、Road の端から 2 m では意味がない。地点に最も近い点が壁（City::collision）に当たるときは、同じ chunk を測点の前後へ 1 m ずつ、100 m までたどって壁の無い最初の点へ置く。同じ距離なら手前（測点の小さい側）を先に試す。100 m 以内に無ければ床版には置かず、街路へ回す（`warp_deck_missed`）。Web は collider の有無だけを見て、壁は見ない。
  - 最初の版は「次に近い Road へ」としていた。ところが Road の最寄りの点は chunk の測点で決まり、chunk の端でしか切られない。そのため次の Road でも同じ測点に戻り、同じ壁に当たっていた。2026-12-20 のレビューの後、壁を置いた合成の床版（drive-tests checkDeckLanding）で落ちることを確かめてから直した。
- 保持は Web の運動学的な車体（駐車中の車と同じ）ではなく、駐車ブレーキだけの入力で行う。Mac の車輪は既に坂で転がらない（Vehicle.cpp longitudinal）ので、止めるべきは停止中のブレーキが後退に切り替わることだけ。
- R の床版復帰は車の下 `DECK_REPLACE_REACH_M`（10 m）以内の床版（Graph::locate、layer 1）へ、車の向きに関係なく床版の進行向きで置く。City::spawn に車の向きを渡すと 60° を超えて回った車が下の街路へ落ちるため。Web の行き止まり壁の判定（DEAD_END_SPAWN_M）は、Mac に端の壁が無いので写さない。事故の救護後の復帰も同じ経路を通る（Web の placeOnStreet と同じ）。
- R で車に最も近い車線の点が壁に当たるとき（斜めの壁に鼻先を当てて止まった場合など）は、着地と同じく chunk の前後をたどり、壁の無い最初の点へ置く（`deckLaneAt`）。
  - 同じ距離なら手前を先に試す。車は手前から来たのでそこは空いており、先を選ぶと当たった壁の向こうへ飛ぶ。
  - 100 m 以内に無ければ、従来どおり街路へ置く。Web は壁を見ずに床版へ戻し、壁の中の車は物理が押し出す。Mac は掃引（BodySweep）が壁の中の車をそこで止めたままにするので、壁の無い点を探す。
  - 最初の版は最も近い 1 点しか試さなかった。そのため配信なし（タイルなし）で芝公園出口から 4 秒走って当たった車が、R で下の街路（y=0.03）へ落ちていた（2026-12-20 のレビュー）。今は expressway-warp.jsonl の wall-* の行がこの実走を、drive-tests の walledDeckCity が合成の壁を確かめる。
- 別の持ち主の課題（記録だけ）: タイルなしのときに立つ代替の建物（box (-1733.0,2874.7)-(-1711.0,2897.5)、bottom -1.3、top 41.5）が、芝公園出口の着地から 46〜50 m 先で床版の 2 車線を斜めに塞ぐ。
  - レビュアの数えでは、芝公園出口の周りの街で床版の左車線の点の 2.3%、ほかの 3 地点の街でも 1.0% が壁に当たる。
  - 記録済みタイル（.qa/mac/tiles）では同じ場所に壁は無い。
  - R は壁の手前へ戻すが、そのまま進めば同じ建物にまた当たる。直すのは代替の建物を床版の下に立てない側。
- API の `warp` に `layer` と `bearing` で選んだ車線は、床版でも保持しない。Web に相当する置き方が無く、既存のシナリオ（麻布台の expressway.jsonl）は置いた直後に自動運転で走り出すため。`spot` で移ったときだけ移動と同じく保持する。
- タイトルの左右の出発地（START_ENTRANCES）には入口を足さない。出発地の番号は保存・スキーマ・ベンチマークに結び付いており、タイトルからも X の一覧で同じ入口を選べるため。
- Mac だけの追加: X の一覧の右の地図にも地点を緑の点で描く（Web の移動の画面には地図が無い）。
- 目的地の一覧（M、Screen::Map）の検索には地点が出ない。Web は検索語があると目的地も warpPlaces()（末尾に 7 地点）から探す（main.ts の目的地の画面）ので、「芝公園出口」を目的地にできる。計画は「Web も移動の一覧だけに出す」としていたが、Web のコードとは合っていなかった（2026-12-20 のレビュー）。Mac でも広域地図の「ここを目的地にする」なら地点を選べる。目的地の一覧に足すのは ⑤ ナビの側の仕事として残す。
- 床版復帰の届く距離 `DECK_REPLACE_REACH_M` は、Web の main.ts placeOnStreet が名前の無い `10` で書いていたのを、値を変えずに deckHold.ts の名前付きの export にし、ExpresswayRules.cmake で読む。最初の版は C++ にも `10` を写していた（2026-12-20 のレビューで訂正）。
- 着地と R の「端から 2 m」（`END_CLEARANCE_M`）も同じ扱いにした。Web の deckLanding と placeOnStreet は名前の無い `2` を書いており、名前付きの `END_CLEARANCE_M` は entranceLanding だけが使っていた。そのため Web がどちらかだけを変えると、Mac だけが別の位置に置くおそれがあった。今は 3 か所とも export した `END_CLEARANCE_M` を使い、値は変えていない（2026-12-20 のレビュー）。
- ログの Web との違い（grep で突き合わせるとき用）:
  - 行き先のキーは `to` ではなく `place`（共有の `to` は数値のため）。
  - `warp_expressway_spots {tiles, spots}` は出さない。Mac は起動時に全タイルを読み、07-1 の `expressway_spots_read {tiles, chunks, spots, durationUs}` が同じ中身を出す。
  - `warp_start` に `source`（`locations` / `expressway` / `wideMap` / `api`）を足した。X の一覧の行と、同じ画面の右の地図のタップの両方が `locations`。Web の `entranceRun` は `run`。リンクの start・タイトルの ←/→・新しい日の再着地は移動ではないので `warp_start` を出さない。
  - `warp_landed` の `lane` は車線の番号ではなく `left` / `right`、`surfaceY` は `y`、`durationMs` は計画（arrivalFor）と配置の `durationUs`。`streetFirst` は無い（待ち時間の段が無いため）。
  - `warp_start` と `warp_landed` は同じ spanId。デスクトップでは要求と着地が別のフレームになるので、`Game::warpSpan` に span と行き先を持ち、着地で `TraceResume` する。行き先（Place の p と名前）が一致する着地でだけ再開するので、読み込み中にタイトルの ←/→ や新しい日で別の所へ着いても、着かなかった移動の span で `warp_landed` を出さない。

## ランプの足と街路の接続（07-2b）

最初に、記録した地図で 07-2a までの接続（足から 12 m・高さ 1.7 m 以内の街路の節点へ、床版の端そのものを動かす）を調べた。計画の見込みとは逆だった。

- 芝公園入口は付いていなかった。日比谷通り（片側 3 車線、18 m）が足の 12.6 m 前を通るが、最寄りの節点は 12.9 m 先にあり、12 m に入らない。
- 汐留入口は付いていた。ただし床版の端が 11.2 m 横の海岸通りの節点まで引き伸ばされ、5 m の測点の区間が 15 m の斜めの床版になっていた。端が入口の点から 5 m を超えて離れるので `rampLanding` が見つけられず、07-2a の着地は `ramp` ではなく `main`（`warp_approach_missed`）だった。ctest はタイルなしで、足が付かないので気付けなかった。

今は `joinRamps`（native/src/RampJoin.cpp）が、グラフを組む前に Web の expresswayRoads.ts joinExpressway と同じ順で足をつなぐ。床版は動かさず、街路をその点で切り、足までの接続線（`Road::connector`）を敷く。

- (b) 足から出口の向きへ `LEAD_M` 5 m の線が横切る街路。無ければ、その先で車道の縁が `RAMP_REACH_M` 15 m 以内にあり、向きから `LEG_MAX_DEG` 45° 以内で届く最寄りの点。
- (c) 足の内側で床版を横切る街路。接続線なしで床版と街路に同じ節点を置く。
  - 節点は床版の線の上、その点での床版の高さに置き、街路の方を合わせる。高さの条件 1.7 m も、足ではなくその点の床版と街路で比べる。
  - 最初の版は床版の端を街路の高さへ動かし、足の高さと比べていた。坂のランプでは床版が街路へ折れてくぼみ、床版の下を 2.4 m 空けて通る街路にもつながった。2026-12-21 のレビューで見つかり、20% の坂の合成のテスト（checkRampJoin）で確かめて直した。出荷データに (c) の足は無いので、実際の街は変わらない。
- 最後に、45° を超えて曲がる最寄りの点。どれも無ければ行き止まりのまま（ログ `ramp_unattached`）。
- 値は cmake が expresswayRoads.ts から読む。1 街ぶんの所要は 0.5〜0.6 ms（ログ `ramps_joined` の `durationUs`、M2 Max）。出荷データの足は 10 か所（入口 3・出口 3・レインボーブリッジ下層の街路 4）で、全部つながった。(b) が 9、45° を超える最後の規則が 1、(c) は 0。

接続線は Web と同じく都市高速の一部（`deck`、layer 1、`/road/deck` は true、`xid` は無し）で、地面の上の舗装だけを描く。壁高欄・外側線は無く、街路の車線の線は junction の規則で切れる。床版の足の壁高欄には端の面を足した（床版が続いていたときは見えなかった）。

### 入口の着地

`entranceLanding`（ExpresswayWarp.cpp）は expresswayWarp.ts の entranceLanding をそのまま移した。足から接続線を戻り、街路との交点 J で最も曲がらずに入る街路の、J の `APPROACH_M`（接続線が長ければ短く）手前に J を向けて置く。J で `TURN_DEG` を超える右折なら右車線、ほかは左車線（第34条第2項）。J へ入れる街路が無ければ接続線の始点（`connector`）、それも無ければランプ（`ramp`）。地面に置いた車は保持しない。

- 芝公園入口・汐留入口とも `approach`・右車線。芝公園は 3 車線の右車線、汐留は一方通行の海岸通りの 2 車線の右車線で、J の手前 40 m 前後。
- 置く点が壁・歩道・島・掘割の縁に掛かるときは `ramp` へ回す（City::carFits。City::spawn と同じ検査）。Web はこの検査をしない。

### Web と違う所

- 規則 (a)（GSI の高速道路の線をたどる平面の続き）は移していない。Mac はタイルを読むときに高速道路の線を捨てており、(b) だけで 10 か所全部が付くため。汐留入口の接続線は、Web（(a)、約 32 m）より短い 14 m 前後になり、J は Web より足に近い。
- 足と街路の高さの差が 1.7 m（`footRise`）を超える所はつながない。タイルなしでは街路が 0 m、足が 3.6〜4.2 m になり、つなぐと壁のような坂になるため。だからタイルなしの入口は今も `ramp` に着地する（ctest expressway-warp）。
- 接続線の高さは、街路の高さと足の高さを直線で結ぶ。Web は地形の高さ。30 m 以下の長さでは、縁石や壁を拾った DEM の 1 画素が足元のこぶになるため。
- API の `route` に `spot` を足した。案内の終点を床版にする（`RouteGoal::onDeck`）。Mac の経路は、終点に平面で近い街路を高架より先に選ぶので、これが無いと本線を行き先にできない。

### 床版に立ち入る建物

PLATEAU の建物のうち、高架・盛土の床版に屋根が掛かって桁下より上へ出るものは、桁下の 0.3 m 下まで切り下げる（`DeckCuts::lower`、native/src/DeckCuts.cpp）。Web の `Buildings.cutAboveDecks`（deckCuts.ts・buildingCut.ts）と同じ規則で、値は cmake が両ファイルから読む。

- 盛土の「桁下」は地面と床版の下面の低い方。芝公園入口のランプは盛土なので、料金所の屋根（PLATEAU の 9.7 m の普通無壁舎）は T.P. 3.7 m まで下がり、地面の下に隠れる。
- 最下点が路面から 4.5 m 以上高い建物は、床版をまたぐ物として残す。
- 汐留入口の料金所の屋根（15.2 m の無壁舎）は、板にする規則（openOverStreet）の側も直して消えた。
  - 前は、海岸通りが下を通るとして板になり、またぐ物として宙に残っていた（07-2b の前から）。地理院の中心線はこの屋根の外形の 0.5 m 外を通るのに、PLATEAU の車道に合わせて 2.9 m 寄せた線で見ていたため。
  - 今は Web の openOverStreets と同じく、寄せる前の地理院の線（`Graph::surveyed`）で見る。屋根は箱のまま残り、下を通る都心環状線の床版に合わせて地面の下まで切り下げられる。
  - 保存した地図で check-mac-entrances・check-mac-routes・check-mac-expressway の街の無壁舎 1,599 棟を、Web の `crossesLine`（tsx、同じ地理院のタイル）と突き合わせた。Mac が板にする 46 棟はすべて Web も板にする。逆に、Web の規則では板になる高さなのに Mac が板にしない物が 3 棟ある（35.66310,139.76087・35.68363,139.78330・35.70060,139.77851）。Mac は凸包ではなく実の外形で見るためと思われるが、1 棟ずつは確かめていない。
- 街を組むとき、板にする規則の後、壁を立てる前に掛ける。Web もタイルを読むときに板にしてから切る。厚みが無くなった建物は壁を立てないが、一覧からは消さない。消すと、同じ場所の地理院の外形が新しい箱を床版の上に立てるため。
- 外壁の様式と階高は切る前の高さで選ぶ（`Building::surveyedHeight`）。Web は切る前に外壁を決めるため。
- 切った建物の屋上には設備の箱を置かない。桁下まで 0.3 m しか無く、床版に刺さるため。
- ログは Web と同じ `buildings_cut_above_deck` で、`reason` と `meshes` は無い。Mac は街を組むときに 1 度だけ掛け、メッシュの単位を持たないため。
- 外形から立てる代替の建物（屋根の面を持たない）は切らない。Web に無い建物で、規則が当てる屋根の三角形も無い。上の「別の持ち主の課題」の箱は残ったまま。
- 所要は床版の点（1 街 2〜5 万点）を作る分も含めて 1.1〜1.8 ms（ログ `buildings_cut_above_deck` の `durationUs`、街を組むときだけ、M2 Max）。切られる建物は芝公園 8 棟、汐留 2 棟、麻布台 2 棟。
- 訂正（2026-12-21 のレビュー）: 最初の版は、床版が 4.5 m 空けて下を通る無壁舎も板にしていた。「Web は街路だけを見るので同じ建物が箱のまま床版を塞ぐ」と書いていたのは誤りで、cutAboveDecks を見落としていた。Web が 2026-12-13 に直した「柱の無い板が宙に浮く」見た目を芝公園で作っていたので、Web の規則に置き換えた。
- Web の挙動はソースとデータの照合で確かめた。Web の画面では見ていない。

### 残り

- `just check-mac-trips` は 07-2b から落ちる。400 行程のうち合図不履行が 1 件（晴れ・雨とも。出発地 1 の行程 37、「右折の合図なし」、中央区銀座八丁目）、到着は 316。07-2a までは 0 件・318。
  - 原因は接続ではなく、元からある自動運転の合図漏れ。街路を切ると道の数が変わり、行程の抽選（PilotTrips.cpp の `pick() % usable.size()`）が変わって、当たっていなかった行程が選ばれる。
  - 確かめ方: 下の走行を、07-2b の前（ef71e21e）と後の両方のビルドで流した。どちらも 234.625 s に同じ所（銀座八丁目、-95.6° の右折、直前まで左の合図）で同じ違反が 1 件出る。経路にも床版や接続線は無い。

    ```jsonl
    { "op": "start" }
    { "op": "configure", "traffic": false, "time": "day", "weekday": 1 }
    { "op": "warp", "start": 1 }
    { "op": "warp", "lat": 35.66752005636822, "lon": 139.76275572611678, "bearing": 47.39066149053019 }
    { "op": "route", "lat": 35.663459431092534, "lon": 139.76412061546708 }
    { "op": "action", "name": "pilot" }
    { "op": "until", "path": "/tripCount", "eq": 1, "maxTicks": 60000 }
    { "op": "expect", "path": "/violations", "eq": 0 }
    { "op": "shutdown" }
    ```

  - 到着が 318 から 316 に減った 2 件の内訳は切り分けていない。400 行程の 5 秒ごとの位置に、床版の中心線から 4 m 以内に 3 点以上乗った行程は無く、街路の行程が高速へ上がった形跡は記録に無い（2026-12-21 のレビュー）。
  - 直すのは自動運転の合図の側（入り組んだ交差点を右・左・右と続けて折れる間、左の合図を出し続ける）。この行程は上の 9 行だけで再現できる。
- `just check-mac-underpass` も落ちるが、07-2b の前（ef71e21e）でも同じ 4 つの expect が同じ値で落ちる（10 秒で 80.1 m・76.9 m しか進まず、まだ掘割の中）。07-2b の影響ではない。
- 自動運転の経路は左車線をたどる。右車線に置かれた芝公園入口でも、一度左へ寄ってから右折する（違反には数えられない。車線を選ぶ経路は ⑤ ナビの LaneUse の側）。
- 自動運転は幅 5 m 未満の道を 18 km/h で走る（Guidance::speedFor）。ランプ（4.75 m）もこれに当たり、合流まで遅い。狭い街路のための値で、床版を外すかは別に決める。
