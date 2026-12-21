---
type: Reference
title: Mac 版の都市高速の構造データと名前付き地点（DeckIndex・expresswaySpots・rampChain）と、地点への移動・床版上の保持
description: Mac 版が都市高速のタイルから床版の面だけでなく chunk の id・run・k・next・decks・車線と路肩、run の両端、入口の記録を持つようにした（DeckIndex）。Web 版の expresswaySpots（入口・出口・路線の名前付き地点）と rampChain（入口ランプの chunk の連なり）を C++ に移し、API の help に地点を出す。Web と同じ地点になることの確かめ方と、Mac で変えた所（id を文字列のまま持つ、事業者名の判定を語彙で行う、空白の範囲、起動時に全タイルを読む）。 07-2a で、X の一覧・広域地図・API の spot から地点へ移って床版（出口・路線）や入口のランプへ着地し、アクセルを踏むまでその場に保つ（arrivalFor・DeckHold）ようにした。その Web との違い（待ち時間なし、本線へ同じ地域で置く、chunk の端から 2 m、壁があれば chunk をたどる、駐車ブレーキでの保持、R は向きを問わない、API の layer warp は保持しない）。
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
- 入口の街路側の着地（approach：足の手前の街路、右折なら右車線）は 07-2b。それまでは一覧から選んだ入口もランプの床版に置く。connector（OSM の平面の都市高速の線）は Mac の街路に無いので、Web の `connector` 着地も無い。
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
