---
type: Reference
title: Mac 版の都市高速の構造データと名前付き地点（DeckIndex・expresswaySpots・rampChain）
description: Mac 版が都市高速のタイルから床版の面だけでなく chunk の id・run・k・next・decks・車線と路肩、run の両端、入口の記録を持つようにした（DeckIndex）。Web 版の expresswaySpots（入口・出口・路線の名前付き地点）と rampChain（入口ランプの chunk の連なり）を C++ に移し、API の help に地点を出す。Web と同じ地点になることの確かめ方と、Mac で変えた所（id を文字列のまま持つ、事業者名の判定を語彙で行う、空白の範囲、起動時に全タイルを読む）。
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
- 地点への移動（X の一覧、床版への着地、R の床版復帰、保持）はまだ無い。help に出すだけ。
