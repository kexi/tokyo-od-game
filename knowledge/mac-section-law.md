---
type: Reference
title: Mac 版の区間の規制の時刻と側（車両横断禁止・警笛鳴らせ）
description: 区間の規制（JARTIC の sections）を読み込み時にふるわず、時間帯と「どちらの向きを覆うか」ごと道に持たせ、判定の時刻で答える形に Mac 版を替えた記録（b7）。徐行・転回禁止・放置駐車・経路探索の転回の除外・交通の徐行が今の時刻で変わる。その上に車両横断禁止（符号 50）と警笛鳴らせ（符号 77）を Web の形と閾値で移し、警笛鳴らせの上では警音器使用制限違反を記録しない。native の自動運転は警笛鳴らせの区間に入る前に警音器を短く鳴らす（Web に無い動き）。Web と違う所と確かめた結果。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-21T23:00:00Z }
verified:
  - { by: "process:drive-tests-b7", at: 2026-12-21T23:08:00Z }
  - { by: "process:pilot-horn-mutation-b7", at: 2026-12-21T23:09:00Z }
  - { by: "process:check-mac-routes-b7", at: 2026-12-21T23:11:00Z }
sources:
  - { resource: src/rules/sections.ts }
  - { resource: src/rules/street/noCrossing.ts }
  - { resource: src/rules/street/horn.ts }
  - { resource: src/world/regulations.ts }
  - { resource: src/time/ruleTime.ts }
  - { resource: src/main.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/StreetRules.cmake }
  - { resource: native/src/City.hpp }
  - { resource: native/src/City.cpp }
  - { resource: native/src/Navigation.cpp }
  - { resource: native/src/SectionLaw.hpp }
  - { resource: native/src/SectionLaw.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/tests/Signals.cpp }
---

# Mac 版の区間の規制の時刻と側（車両横断禁止・警笛鳴らせ）

## 何を変えたか

### 区間の規制を道に持たせる形（土台）

- b6 までの native は、街を読み込む時にその時刻で有効な sections の行だけを残し（City.cpp の `Sources::active`）、道には `parking`・`stopping`・`noUturn`・`slow` の旗を立てていた。b7 では、行の時間帯を全部読んで（`readTime`、ruleTime.ts の readTime と同じ並び）、道に `SectionRule`（符号・時間帯・覆う向き・その行を見つけた標本点）の列として持たせる。
- 道は `Road::inForce(符号, RuleClock, 向き)` で答える。src/rules/sections.ts の `ruleInForce` に当たる。旗は全部これに替えた: 徐行（StreetLaw）、転回禁止（SegmentLaw）、放置駐車（parkingBan）、経路探索の転回の除外（Graph::plan）、交通の徐行（Guidance::speedFor の roadTarget）、標識の置き場（StreetPlan）、目的地の手前の止まり場所（Footpaths）、API の lane.noUturn。
- 時刻（RuleClock）は「分」と「曜日」。法の判定と自動運転の速度は `Game::ruleClock()`（分はゲームの時刻 `moment().minutes()`、曜日は City を作った時の曜日）を使う。時計を持たない所（経路探索、交通の車、街の組み立て）は `Graph::rulesAt`（City を作った時刻）を使う。
- 符号は src/rules/sections.ts の `JARTIC` 9 個を StreetRules.cmake が全部読む（数が合わなければ止まる）。片側の行の覆う側 `ONE_SIDED_ROW_SIDE`、両側を表す行の 2 番目の値、側を持つ符号 `LANE_SECTIONS`（busPriority と busLane に等しいことを確かめる）も regulations.ts から読む。

### 車両横断禁止（符号 50、第25条の2第2項）

- noCrossing.ts の形のまま。b2 の列（`Graph::chainOf`、Web の Segment）を単位にする。対面の道の左半分を、向き 0.7 超・3 km/h 超で、符号 50 が有効な道で走っていたら（列、列に沿った向き、時刻）を覚える。15 秒を過ぎるか別の列の道に乗ったら捨てる。覚えた列に車を投影し（`Graph::onChain`）、進む向きの右へ測量の幅の半分 + 1 m より外で、列の両端から 15 m より内側でなければ記録する。冷却 20 秒。
- 閾値は noCrossing.ts の `OFF_ROAD_M`・`JUNCTION_M`・`WINDOW_MS` と、名前を付けて export した `NO_CROSSING_ALIGN`（0.7）・`NO_CROSSING_MIN_KMH`（3）・`NO_CROSSING_COOLDOWN_MS`（20000）を LawRules.cmake が読む（値と振る舞いは変えていない）。

### 警笛鳴らせ（符号 77、第54条第1項）

- horn.ts の形のまま、これも列を単位にする。符号 77 の道に向き 0.5 超・3 km/h 超で入ったら記録を始め、30 m 進んだ時（10 m 以上走って列を出た時は出た時）に、入る 3 秒前から鳴っていなければ記録、冷却 15 秒。
- 最後に警音器が鳴った時刻を `Game::hornAt` に持つ（main.ts の lastHornAt。手で鳴らしても自動運転が鳴らしても）。
- 警笛鳴らせの道の上、出て 3 秒、警笛鳴らせの列が始まる交差点（自分の列の端）から 30 m 以内では、警音器使用制限違反（b3）を記録しない（main.ts の `isRequired`）。そのため checkRules は区間の規則を運転席の規則より先に見る。
- 閾値は horn.ts の `JUDGE_M`・`MIN_M`・`BEFORE_MS`・`AFTER_MS`・`APPROACH_M` と、名前を付けた `HORN_ALIGN`（0.5）・`HORN_MIN_KMH`（3）・`HORN_REQUIRED_COOLDOWN_MS`（15000）を読む。

## Web と違う所

- **時間帯の違う行の重なり**: applyRegulations は符号ごとに最初の票の時間帯 1 つだけを道に残す。native は（符号、時間帯、向き）ごとに見つけた標本点を持ち、その時刻に有効な行の点が過半数に届けば有効とする。7〜9 時の行と 17〜19 時の行が同じ道に重なる所では、Web は片方の時間帯しか効かない。native の形は、読み込み時に有効な行だけで票を数えていた b6 までの答えと、どの時刻でも同じになる（だから既存の旗を替えても走行の結果は変わらない）。
- **側の票**: laneSectionMatcher は両側・沿う向き・逆向きの行をそれぞれ一番近い 1 本で数える。native は届く範囲の行を全部数える。側を持つ符号（24・1112）を読む規則はまだ無い（b10 で使う）。
- **祝日**: native に祝日の暦は無い。曜日の符号は読み込み時と同じ表で読む（1・2 は土日、3・5 は日、4 は土、0・99 は毎日、ほかの符号は当たらない）。Web は 2・3・6 で祝日も見る。
- **時刻の出どころ**: 法の判定と自動運転の速度はゲームの分で、経路探索・交通・街の組み立ては City を作った分で読む。City はゲームの分が変わるたびに作り直されるので（リアルタイムの時刻だけは 5 分ごと）、ふだんは同じ。リアルタイムで 5 分の境をまたぐ間だけ、経路探索の転回の除外が判定より最大 5 分遅れる。
- **地図の外の道**: 測量の無い所で JARTIC の線から道を足す処理（City.cpp の `streets`）は、b6 までと同じく、作った時刻に有効な区間の行だけを使う。全部の行を使うと、経路を確かめてきた同梱の道が変わるため。
- **列と Segment**: 列は出入り 2 本の節点でつながる辺で、Web の Segment より長いことがある（mac-segment-law.md）。車両横断禁止の「列の端から 15 m」も列の端で測る。辺（約 20 m）ごとに測ると端から 10 m を超えることがなく、1 件も記録されない。
- **街の作り直し**: 新しい測量は列の番号を付け直す。車両横断禁止の左半分は捨てる（記録が減る側に倒す）。警笛鳴らせの入った道は、次の判定で同じ道の上にいれば新しい番号で続ける（`HornLaw::renumbered`）。捨てると区間の途中で入り直したことになり、入る前に鳴らした警音器が数えられず誤って記録される。
- **自動運転の警音器**: Web の自動運転は警音器を鳴らさず、horn.ts に自動運転の除外も無いので、警笛鳴らせの行が入れば Web の自動運転は記録される。native の自動運転は、まだ入っていない警笛鳴らせの道が今の速さで BEFORE_MS の半分（1.5 秒）以内に来たら、HORN_HELD_S の半分（0.2 秒）だけ鳴らし、最後に鳴らしてから 1.5 秒を過ぎていればまた鳴らす（信号で手前に止まった後も入る時に鳴っている）。入った道（判定の後も、出るまで）では鳴らさない（`HornLaw::enteredChain`）。規則の判定を切っている間は鳴らさない（入ったことが記録されず、鳴らし続けるため）。0.2 秒は警音器使用制限の判定（0.4 秒を超えて鳴らした時）に届かない。法令どおりの動きで、違反 0 を保つため（.qa/mac-port/law-decisions.md の 2）。
- **判定の間隔**: Web は 200 ms ごと、native は毎フレーム（ほかの規則と同じ）。

## データ

- 同梱のデータ（public/data/regs）の行数: 50 が 105、53 が 12、24 が 57、1112 が 175、77 は 0（設計の時に数えた）。警笛鳴らせは今のデータでは走行に現れず、作った道の単体テストでだけ確かめている。

## 確かめたこと

- 単体テスト（native/tests/Signals.cpp）: 時間帯（7:00〜9:30 が 7:46 に有効・10:00 に無効、夜をまたぐ窓、曜日の符号、除外）、時間帯の違う行の票、片側の 1112 の向き、7:00〜9:30 の徐行・転回禁止・駐車禁止・駐停車禁止が 8 時に記録され 10 時に記録されないこと、車両横断禁止（右の端の 1.5 m 外で 1 件、標識の無い道・交差点の 14 m 手前・右半分で 16 秒止まった後・隣の道に乗った後は 0 件）、警笛鳴らせ（鳴らさずに 30 m で 1 件、2 秒前の 0.2 秒で 0 件、区間の上と交差点の 8 m 手前で 1 秒鳴らしても使用制限違反 0 件、区間から 100 m 手前では 1 件）、自動運転が警笛鳴らせの道を違反 0 件で通り、入る前の BEFORE_MS の内に鳴らし、30 m 入った後は鳴らさないこと。
- 変異: 自動運転の `pilotHornAhead` を外すと、自動運転のテストが落ちる。`HornLaw::enteredChain` を判定の前だけ返す形にすると（判定の後、出るまで 1.5 秒ごとに鳴らし続けた最初の版）、「30 m 入った後は鳴らさない」のテストが落ちる。
- 走行: check-mac-routes（違反 0・到着 8）、check-mac-route、check-mac-departures が台本の時刻のまま通る。
