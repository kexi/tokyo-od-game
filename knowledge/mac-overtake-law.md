---
type: Reference
title: Mac 版の追越しの規則（追越し禁止・はみ出し禁止）
description: Web の overtake.ts（追越し違反 符号 53 と、黄色の中央線の対面の道での通行区分違反 はみ出し禁止）を Mac 版に移した記録（b8）。「真後ろにいた車の横を通って前に出た」を交通の車ごとに見て、追越し禁止の道ならその場で、黄色の線の道なら体が中央線を越えていた時だけ、自分の半分へ戻るか 2.5 秒たった時に記録し、右側通行が既に記録した形は出さない。閾値は TS から cmake で読む。Web と違う所（高さの違う車を数えない、自転車の居場所、車の番号の付け直し、判定が止まった時に車の記録も捨てる、右側通行と交差点、対面の車線数が違う道の中央線の位置）と確かめた結果。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-22T00:55:00Z }
updated: { by: claude-opus-5-5, at: 2026-12-22T02:36:00Z }
verified:
  - { by: "process:drive-tests-b8", at: 2026-12-22T02:26:00Z }
  - { by: "process:overtake-mutations-b8", at: 2026-12-22T02:20:00Z }
  - { by: "process:check-mac-routes-b8", at: 2026-12-22T02:32:00Z }
  - { by: "process:check-mac-weather-b8", at: 2026-12-22T02:35:00Z }
  - { by: "process:check-mac-pilot-trips-b8", at: 2026-12-22T02:24:00Z }
sources:
  - { resource: src/rules/street/overtake.ts }
  - { resource: src/rules/street/keepLeft.ts }
  - { resource: src/rules/sections.ts }
  - { resource: src/physics/carBody.ts }
  - { resource: src/main.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/Overtake.hpp }
  - { resource: native/src/Overtake.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/City.hpp }
  - { resource: native/src/StreetLaw.cpp }
  - { resource: native/src/Geometry.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/src/TrafficSpacing.cpp }
  - { resource: native/tests/Signals.cpp }
---

# Mac 版の追越しの規則（追越し禁止・はみ出し禁止）

## 何を移したか

- overtake.ts の `OvertakeRule` を `OvertakeLaw`（native/src/Overtake.hpp・.cpp）に移した。`Game::checkOvertaking` が毎回の判定（checkRules）で、車両横断禁止・警笛鳴らせ（checkSections）の後に呼ぶ。道は合図の判定と同じ `Game::lawRoad`（車道の外では無し）。
- 相手は交通の車（`traffic.cars`）。同じ向き（向きの内積 0.7 超）で 1.4 m/s より速い車ごとに、
  - 自分の前 30 m 以内・横 1.2 m 以内なら「真後ろにいた」時刻を覚える。
  - 前後の距離が正から 0 以下に変わった回に、横 6 m 以内で、真後ろにいたのが 15 秒以内なら追越しとして判定する。判定したら真後ろの時刻を消す。
  - 数えない車（逆向き・止まっている・高さの違う車）になったら記録を捨てる。
- 追越しの判定:
  - 道で追越し禁止（符号 53、b7 の `Road::inForce`）が有効なら追越し違反（第30条）。
  - そうでなく、黄色の中央線（`Road::noOvertake`）の対面の道で、真後ろにいた時からの「中央線から左への車の中心の位置」の最小が車の半幅（`CAR_HALF.x` 0.92 m）より小さければ、はみ出しを保留にする。
- 保留は、自分の半分へ戻った回（その回の位置が半幅以上）か、`KEEP_LEFT.HELD_MS + SETTLE_AFTER_MS`（2.5 秒）を過ぎた回に決める。その間に中央線の右 0.8 m 超が 2 秒を超えて続いていたら右側通行（b1）が同じ第17条第4項を記録しているので出さない。そうでなければ通行区分違反（はみ出し禁止）。
- 横の位置は、対面の道を向き 0.7 超で走っている回だけ直近 15 秒ぶん持つ。飛んだ時（`law::jumpM`）は横の位置と保留を捨てる（overtake.ts の jump）。車の記録は Web と同じく残す。
- 冷却はどちらも 15 秒。

### 閾値の出どころ

- `OVERTAKE` の 5 行（BEHIND_M・IN_LINE_M・BESIDE_M・WINDOW_MS・MOVING_MPS）を LawRules.cmake が 1 行ずつ読み、キーの数（数字・小文字を含む名前も数える）が 5 でなければ止まる。
- 名前の無かった数に TS で名前を付けて export した（値と振る舞いは変えていない。.qa/mac-port/law-decisions.md の 4）: `OVERTAKE_ALIGN`（0.7、2 か所）、`OVERTAKE_COOLDOWN_MS`（15000、2 か所）、`SETTLE_AFTER_MS`（500）。
- 車の半幅は carBody.ts の `CAR_HALF.x` を読む。autoTraffic.ts の `OWN_WIDTH_HALF`（native の `body::OWN_WIDTH_HALF`）も 0.92 だが、規則が読むのは CAR_HALF で、TS でも別の数なので使わない。
- 右側通行の `KEEP_LEFT.OVER_M`・`HELD_MS` は b1 の `law::keepLeftOverM`・`keepLeftHeldS` をそのまま使う。記録の文言は ja.ts の `violationDetail.overtake`・`violationDetail.centreLine`。

## Web と違う所

- **高さの違う車**: Web は高さを捨てて比べる（overtake.ts の `setY(0)`）。native の交通は高速の床版の上も走り、床版は街路の車線の真上にあることが多いので、床版の下を走る自動運転が上の車と並べば追越しと数えうる（走行で起きた回数は測っていない）。高さの差が 2.25 m を超える車は数えない（`Traffic::safeSpeed` が別の高さとみなす幅と境界も同じ。2.25 m ちょうどは同じ高さ）。
- **自転車**: Web は相手の種類が bicycle なら数えない。native の自転車は歩行者の列（`Traffic::people`）を走り、`traffic.cars` に入らないので、同じことになる（コードには Web と同じ条件も残した）。
- **車の番号の付け直し**: Web は車の物そのもので記録を引く。native は `Traffic::Driver::id` で引くが、`Traffic::reset`（`*this = Traffic{}`）は番号を 1 から振り直すので、前の車の記録を別の車で読みうる。街の作り直し（changeCity）・交通の入り切り・リセット（forgetSignals）で車の記録を捨て、毎回その回に居ない車の記録も捨てる。
- **中央線の位置（対面の車線数が違う道）**: Web は向きごとの車線数が 1 つ（`seg.lanes`）で、中央線は必ず横の位置 0（道の軸）にある。native は対面の車線数が違い分離帯の無い道（`forward ≠ backward`、`median == 0`）で、黄色の線を軸ではなく `laneBoundary(forward)` に描く（Geometry.cpp）。2+1 なら線は 2 車線の側から見て軸の右 laneSpan/6 にあり、2 車線の側の内側車線の中心が軸の上に来る。そのため「中央線から左への車の中心の位置」は軸（`Match::side`）ではなく、描いた線（`Road::centreLine()`、分離帯があれば 0）から測る（`leftOfCentreLine`、City.hpp）。軸から測ると、(a) 2 車線の側の内側車線で抜くと体が線の手前でもはみ出しになり、(b) 1 車線の側では体が線を laneSpan/6 近くまで越えても記録しなかった（2026-12-22 のレビューで分かり、同じ日に直した）。右側通行（StreetLaw.cpp の `streetSample`）も同じ関数で測る。はみ出しを出さない条件（右 0.8 m 超が 2 秒超）が右側通行の記録と揃っている必要があるため。右側通行はこれで 1 車線の側が laneSpan/6 だけ厳しく、2 車線の側が同じだけ緩くなった（mac-street-law.md）。該当しうる道は、同梱の roadlanes の対面で車線数が違う行のうち黄色の線（regs の noOvertake）に沿うもの約 1.5 km（レビューの行単位の平面近似。native の辺ごとの照合では数えていない）。
- **判定が止まった時（徒歩・タクシー・規則オフ）**: native は `OvertakeLaw::reset()` で横の位置・保留に加えて車の記録（真後ろにいた時刻と前後の距離）も捨てる（Driving.cpp の `!prefs.rules || walking || inTaxi()`）。Web の `OvertakeRule` には stop() が無く、止まった時は main.ts が `lawPrevPos = null` にするだけなので、次の判定で飛んだ扱い（`hasJumped`）になって横の位置と保留は消えるが、車の記録（`seen`）は残る。native が捨てるのは、車両横断禁止（`NoCrossingLaw`）と同じく、止まる前に読んだものを戻った後の判定と比べないため。止まっている間も交通の車は走り続け、運転者の車は徒歩やタクシーで別の所に移りうるので、止まる前の「前にいた（前後の距離が正）」という記録が、戻った最初の判定で「0 以下」と比べられると、並んでいないのに横を通って前に出たと読みうる（横 6 m 以内に居合わせ、真後ろにいたのが 15 秒以内なら判定まで進む）。影響: 止まる前に真後ろにいた車を、戻ってから 15 秒以内に抜いても、native は数えない（Web は数える）。戻ってから改めて真後ろ（前 30 m・横 1.2 m）に付けば、そこからは Web と同じに数える。
- **右側通行と交差点**: はみ出しを出さない条件は Web の式のまま（右 0.8 m 超が 2 秒超）。native の右側通行は交差点の近くでは判定しない（決定 7、mac-street-law.md）ので、交差点の近くで長くはみ出して抜いた時は、Web なら右側通行が記録されるところ、native ではどちらも記録されない。
- **道の単位**: 黄色の線の旗は辺（約 20 m）ごとの `Road::noOvertake`（測量の黄色の証拠）で、Web は Segment の `noOvertake`。追越し禁止は b7 と同じく道の符号の票で答える（向きは問わない。Web の ruleInForce も向きを見ない）。
- **判定の間隔**: Web は 200 ms ごと、native は毎フレーム（ほかの規則と同じ）。

## 自動運転

- 新しい動きは足していない。自動運転は前の車を抜かず、`Traffic::safeSpeed`（native/src/Driving.cpp の pilot）で後ろに付く。止まっている車と 1.4 m/s 以下の車は数えないので、止まった車の横を回るのは追越しにならない。
- 前にいた車が曲がるために減速し、自動運転がその横を通って前に出ると追越しに数えられる（Web も同じ）。符号 53 は同梱のデータで 12 行、黄色の線は対面の道で体が中央線を越えたときだけなので、走行で出ないことを確かめた（下）。

## 確かめたこと

- 単体テスト（native/tests/Signals.cpp）:
  - 追越し禁止（2 車線ずつの対面の道に符号 53）: 20 km/h の車の真後ろから隣の車線へ出て並ぶと 1 件。横に 7 m 離れて並ぶと 0 件。真後ろにいたのが 14 秒前なら 1 件、16 秒前なら 0 件。相手が止まっていれば 0 件。同じ抜き方でも相手が 6 m 上（床版の上）なら 0 件。どの走りも接触なし。
  - はみ出し禁止（黄色の線の 2 車線ずつの対面の道）: 中心を中央線の 0.3 m 右に出して抜くと centreLine 1 件・keepLeft 0 件。中心が左 1.0 m のまま抜くと 0 件。右 1.6 m に 2 秒を超えていたら keepLeft の 1 件だけ。
  - 自動運転: 黄色の線の 1 車線ずつの道で 40 m 前を 20 km/h で走る車に、BEHIND_M より近くまで追いつき、一度も並ばずに後ろに付き、記録 0 件。
  - 対面の車線数が違う黄色の線の道（`checkCentreLineAsymmetric`、線は軸から 1.75 m ずれる。道の辺を北向きに描いた形と南向きに描いた形の両方）: 2 車線の側で、外側車線から内側車線（中心が軸の上、線の左 1.75 m）へ出て抜くと 0 件。1 車線の側で、中心を線の左 0.65 m（軸の左 2.4 m）に出して抜くと centreLine 1 件。右側通行の `streetSample` の横の位置が、北向き・南向きどちらに走っても描いた線からの距離になること。
  - 保留の決着（`checkCentreLineSettles`）: 線の右 0.3 m に出たまま戻らずに抜くと、並んでから HELD_MS + SETTLE_AFTER_MS（2.5 秒）の 0.1 秒前までは 0 件、0.1 秒後には 1 件。
  - 記録の捨て方（`checkOvertakeMemory`、`OvertakeLaw` だけを呼ぶ）: 追越し禁止の道で真後ろにいた車と並ぶと追越し、その間に `forgetCars()` を呼ぶと同じ番号の車と並んでも 0 件。黄色の線の道で線の右 0.3 m で抜いて戻ると centreLine、保留中に飛ぶ（`jumped`）と 0 件。
- 変異（1 つずつ入れて drive-tests が落ちることを確かめ、戻した）: はみ出しの横の位置を軸から測る（2+1 の内側車線のテスト）、右側通行の横の位置を軸から測る・中央線のずれに進む向きの符号を掛けない（streetSample のテスト）、保留の 2.5 秒の決着を消す（2.5 秒のテスト）、飛んだ時に保留を残す（飛ぶテスト）、`forgetCars()` で何も捨てない（forgetCars のテスト）。前の版で入れた変異: 右側通行の重なりの除外を外す（右 1.6 m のテスト）、15 秒の窓を 20 秒にする（16 秒前のテスト）、動いていない車も数える（止まった車のテスト）、半幅を -0.5 m にする（0.3 m 右のテスト）、横 6 m を 8 m にする（7 m のテスト）、符号 53 を見ない（追越し禁止の 1 件のテスト）、高さの条件を外す（6 m 上の車のテスト）。
- 走行: check-mac-routes（交通 62 台、違反 0・到着 8）、check-mac-weather（小雨・雨の銀座と city-routes、交通あり、4 本とも違反 0）。
- 中央線の測り方を直した後（2026-12-22）: check-mac-routes（交通 62 台、違反 0・到着 8）と check-mac-weather（4 本とも違反 0）をやり直した。右側通行の測り方が変わったので、自動運転の行程（`drive-tests --check-pilot-trips .qa/mac/tiles 80 1`、10 地点 × 80 行程、晴れと雨、交通なし）も走らせた: 800 行程・到着 618、街路の 5 規則の記録 0、右側通行の条件の続いた最長 1.26 s（閾値 2 s の 3/4 未満）。ただし合図不履行が晴れ・雨とも 1 件（(−10.8, 1880) の右折、「右折の合図なし」）あり、この検査は終了コード 1 で落ちた。この変更は自動運転の走り方に触れず（変えたのは規則の判定の横の位置だけ）、その行程で右側通行・追越しの記録も無いので、この変更の前からあるものと見ている（変更前のビルドで同じ行程は走らせていない）。合図は b8 の範囲の外。
