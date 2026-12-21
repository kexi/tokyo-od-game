---
type: Reference
title: Mac 版の街路の規則（速度超過・逆走・通行止め・右側通行・徐行）
description: 続いたら記録する 5 つの街路の規則（src/rules/street の speed・oneway・closedRoad・keepLeft・slow）を、Web の閾値・続く時間・冷却で Mac 版に移した記録（b1）。閾値は TS で名前を付けて export し、native/LawRules.cmake がビルド時に読む。計時は lawTimers.ts と同じ「始まった時刻から閾値を超えたら」。法定速度は測量の幅 5.5 m で 60/30、高速の制限速度は posted を先に読む。自動運転は経路の先の遅い道の手前で落とす（Web の自動運転は徐行区間でも落とさない）。Web と違う所（交差点の中で逆走・通行止め・右側通行を判定しない、毎フレーム判定、徐行の時間帯は読み込んだ時刻で決まる、他の車は先読みしない）と、確かめた結果。食い違い交差点で経路の曲線が折り返し、自動運転が雨の日に右側通行で記録された件を経路の描き方で直し、check-mac-trips を晴れと雨の両方で走らせて条件の続いた最長も求めるようにした。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-20T08:30:00Z }
updated: { by: claude-opus-5-5, at: 2026-12-20T12:50:00Z }
verified:
  - { by: "process:drive-tests-b1", at: 2026-12-20T08:10:00Z }
  - { by: "process:drive-tests-b1-review", at: 2026-12-20T09:25:00Z }
  - { by: "process:pilot-trips-b1-review", at: 2026-12-20T09:30:00Z }
  - { by: "process:pilot-trips-100-b1-review", at: 2026-12-20T09:43:00Z }
  - { by: "process:pilot-trips-rain-b1", at: 2026-12-20T10:41:00Z }
  - { by: "process:jog-trace-mutation-b1", at: 2026-12-20T10:53:00Z }
  - { by: "process:junction-and-limit-mutation-b1", at: 2026-12-20T12:45:00Z }
  - { by: "process:city-routes-replay-b1", at: 2026-12-20T07:46:00Z }
  - { by: "process:expressway-replay-b1", at: 2026-12-20T07:51:00Z }
  - { by: "process:pilot-slows-ahead-mutation-b1", at: 2026-12-20T07:43:00Z }
  - { by: "process:vitest-street-rules-b1", at: 2026-12-20T08:04:00Z }
sources:
  - { resource: src/rules/street/speed.ts }
  - { resource: src/rules/street/oneway.ts }
  - { resource: src/rules/street/closedRoad.ts }
  - { resource: src/rules/street/keepLeft.ts }
  - { resource: src/rules/street/slow.ts }
  - { resource: src/game/lawTimers.ts }
  - { resource: src/world/roads.ts }
  - { resource: src/world/expresswayRoads.ts }
  - { resource: src/game/autoDriver.ts }
  - { resource: native/LawRules.cmake }
  - { resource: native/src/StreetLaw.hpp }
  - { resource: native/src/StreetLaw.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/src/Navigation.cpp }
  - { resource: native/tests/PilotTrips.cpp }
  - { resource: native/src/City.cpp }
  - { resource: native/src/Expressway.cpp }
  - { resource: native/tests/Physics.cpp }
  - { resource: native/tests/Tests.cpp }
---

# Mac 版の街路の規則（速度超過・逆走・通行止め・右側通行・徐行）

違反判定の移植の b1。条件が一定の時間続いたら記録する 5 つの規則を、Web 版の値と計時で Mac 版に揃えた。

## 値の出どころ

閾値は TS の側で名前を付けて export し（値と振る舞いは変えていない）、`native/LawRules.cmake` の `law_number` がビルド時に `law::` へ読む。名前が見つからなければビルドが止まる。C++ に値は写していない。

| 規則                                | TS の名前                                                                                                               | 値                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| 速度超過（speed.ts）                | `SPEED_OVER_KMH` / `SPEED_HELD_MS` / `SPEED_COOLDOWN_MS`                                                                | 制限 + 1 km/h 超が 3 s を超えたら、冷却 20 s                                    |
| 逆走（oneway.ts）                   | `ONEWAY_MIN_KMH` / `ONEWAY_AGAINST_ALIGN` / `ONEWAY_HELD_MS` / `ONEWAY_COOLDOWN_MS`                                     | 5 km/h 超、向き < −0.7、1.5 s、20 s                                             |
| 通行止め（closedRoad.ts）           | `CLOSED_ROAD_MIN_KMH` / `CLOSED_ROAD_HELD_MS` / `CLOSED_ROAD_COOLDOWN_MS`                                               | 5 km/h 超、1.5 s、20 s                                                          |
| 右側通行（keepLeft.ts）             | `KEEP_LEFT`（OVER_M・HELD_MS）/ `KEEP_LEFT_WIDTH_M` / `KEEP_LEFT_MIN_KMH` / `KEEP_LEFT_ALIGN` / `KEEP_LEFT_COOLDOWN_MS` | 幅 5.5 m 以上の対面、10 km/h 超、向き 0.8 超、中央から右へ 0.8 m 超が 2 s、15 s |
| 徐行（slow.ts）                     | `SLOW_OVER_KMH` / `SLOW_HELD_MS` / `SLOW_COOLDOWN_MS`                                                                   | 10 km/h 超が 1.5 s、20 s                                                        |
| 法定速度（roads.ts estimatedLimit） | `STATUTORY_LIMIT_KMH` / `NARROW_LIMIT_KMH` / `CENTRE_LINE_WIDTH_M`                                                      | 幅 5.5 m 以上 60、ほか 30、都市高速 60                                          |

`law_number` は負の数を読まないので、逆走の向きは正の 0.7 を名前にし、TS で `< -ONEWAY_AGAINST_ALIGN` と書いた。

## 計時

`HeldTimer`（native/src/StreetLaw.hpp）は lawTimers.ts の `heldSince` / `hasHeldOver` と同じく、条件が始まった時刻を持ち、`now - since > 閾値` で成立とする。記録した後も計時は戻さず、同じ種類は `Game::book` の冷却が 1 回にまとめる（Web の `law.commit` と同じ）。

前の native は毎フレーム dt を足して `>=` で比べ、最初のフレームで既に dt を数えていたため、閾値を 1.55 s・2.2 s と水増ししていた。記録した後に計時を 0 に戻してもいた。

車道の外（`onRoad` でない所）でも毎フレーム道の無い見方で判定を回し、5 つの条件をすべて止める（Web は道の外で `road` が null になり、条件がどれも成り立たない）。徒歩・タクシー・規則を切った間は計時を捨てる（徒歩の間は `Game::movement` が `checkRules` の前に戻るので、車を降りる所でも捨てる）。始まった時刻を持つ計時は、車道の外で判定を飛ばすと戻った最初のフレームで「外にいた時間」まで数えてしまう（2 s 超過・0.5 s 外・2 s 超過で記録された。テストで確かめた）。

## Web と違う所

- **交差点の中では逆走・通行止め・右側通行を判定しない**（native だけ。決定 7 と spec 2 で残した）。native は交差点で街路を短い道に切るので、交差点を抜ける・曲がる間に車の中心の下で見つかる道が、交わる街路や隣の街路の切れ端になり、それを逆に走る・閉じた街路に入った・右側を走ると読まれるため。交差点そのものは閉じた街路の一部でもない。範囲は 2 つの和: (1) 見つかった道の端の交差点（先は半径 + 3 m、後ろは道の半幅 + 3 m、前からの形）、(2) **車の中心が交差点のノードから半径 + 3 m の内**（2026-12-20 のレビューで足した）。見落とす側の違い。(2) は見つかった道がそのノードに繋がっていなくても効くので、b0 より広い（幅 38 m の道の交差点なら中心から約 22 m）。その内での運転者の逆走・通行止め・右側通行は記録しない。逆に、交差点の範囲の外まで続く分かれ道では、まだ読み違えて記録し得る。速度超過・徐行は Web と同じく交差点の中でも判定する。
  - (2) で広げた量（レビューの確認プログラムが、各出発地の中心から 1 km 以内の道を 1 m ごとに調べた値。b0 の形 = 見つかった道の端だけ → 今）: 一方通行で逆走を判定しない長さの割合は 東京駅 17%→20%、銀座 21%→24%、東京タワー 21%→24%、スカイツリー 22%→23%、渋谷 18%→20%、西新宿 22%→25%、秋葉原 27%→30%、お台場 8%→9%、芝公園 20%→22%。全長が判定の外になる一方通行の道は 東京駅 48→65 本（1129 本中）、銀座 94→122（3048）、秋葉原 215→252（4920）。幅 5.5 m 以上の対面の道（右側通行）は 22〜43% → 26〜45%、閉じた道は 5〜30% → 7〜32%。増え方は 1〜5 ポイント。決定 7 の「残す」より広いので、所有者（オーケストレーター）の確認を待っている。運転者が交差点の多い一方通行を逆に走れば記録されることは `checkOneWayAcrossJunctions` で確かめる（下の「確かめたこと」）。
  - (2) を足した理由（`check-mac-trips` で自動運転が自分を記録した 2 箇所）: 有楽町一丁目では、幅 20.5 m の道の外側の車線（自分の道の中心線から 8〜17 m）を走る車が、交差点の中で 2 回切られた閉じた一方通行の 2 本目・3 本目（端が交差点でない）に載っていると読まれ、通行止めと逆走の 2 枚を記録した（東京駅発の 3 行程）。右折して 3+3 車線の道に入った出口では、37° 離れて分かれる隣の道（交差点の先で 1 回切られている）の中心線の右に車の中心があり、右側通行を記録した。どちらも車は交差点のノードから半径 + 3 m の内にいた（有楽町一丁目は半径 19 m の内、右折の出口は 16.8 + 3 m の内）。
  - 道の選び方（`Graph::locate`、中心線までの距離 + 3.5 ×（1 − |向き|））は変えていない。車道の帯の外に出た距離で選ぶ形も考えたが、有楽町一丁目では閉じた道と経路の幅 38 m の道の両方の帯に車がいて、向きの項で閉じた道が選ばれ続け（約 1.7 s）、右折の出口でも隣の道の方が向きが合うので直らなかった。`locate` は合図・停止線・経路の見本も使うので、そちらを変えずに済む形にした。
  - 前の版のこの節は「通行止めは交差点の近くでも判定する…（車の向きに沿う道が選ばれる）」と書いていた。向きに沿う道が選ばれるのは、自分の道の中心線から約 6 m 以内の車線だけ（`locate` の費用で、交わる道に載る方が安くなる）。広い道の外側の車線では交わる道が選ばれ、有楽町一丁目では b0 からの通行止め 3 件がこれで出ていた。b0 は逆走と通行止めを 1 つの計時で数え、交差点の近くを両方から外していたので、b1 で通行止めから外したのは spec 2 と合っていなかった。通行止めにも同じ範囲を戻した。
- **毎フレーム判定する**。Web は 200 ms ごとに判定するので、成立は閾値を少し過ぎた次の判定の時。差は 1 判定の間隔（0.2 s）以内。
- **徐行の区間の時間帯・曜日**: b6 までは街を読み込んだ時刻で決まっていた（読み込む時に有効な行だけを道に付けていた）。b7 から道が時間帯ごと規制を持ち、判定のたびにゲームの時刻で答える（`Road::inForce`、[区間の規制の時刻と側](mac-section-law.md)）。祝日は見ない。
- **速さは車の前向きの速さ**（main.ts の `vehicle.speedKmh()` と同じく後退は負）。一方通行を許された向きへ後退しても逆走にしない。前の native は横すべりを含む地面の速さで、後退にも数えていた。
- **右側通行の幅は測量の幅**（`Road::envelope()`、Web の `line.width`）。車線に合わせて広げた車道の幅ではない。ただし測量の無い道（規制のデータから補った道、City.cpp で `id >= surveyed`）は `surveyWidth` が 0 で、`envelope()` は広げた後の幅になる。法定速度は広げる前の幅で決めるので、この道では 2 つが別の幅を見る（例: 補った 5.0 m・1+1 車線の道は 30 km/h だが、幅は 6.0 m になり右側通行の対象になる）。コードを読んだ結果で、実データで何本あるかは数えていない。
- **法定速度も測量の幅で決める**（City.cpp `match`）。前の native は車線に合わせて広げた後の幅で「6 m 以上は 60」としていた。広げる式（2 車線なら 6 m まで、最大 + 1.25 m）で GSI の 4.3 m の道は 5.55 m になり、5.5 m に揃えるだけでは 60 km/h と右側通行の対象になってしまう。
- **高速の上の逆走は今は noEntry に入る**。Web は OSM の高速を一方通行の規則から外し、expresswayWatch で通行区分違反にする。b14 で分ける。
- **記録の詳しい文**（速度超過の「規制 40 km/h を 52 km/h」、通行止めの種類と時間帯）は付けていない。

## 高速の制限速度

`native/src/Expressway.cpp` は chunk の `posted` を先に、無ければ `maxspeed`、どちらも無ければ法定の 60 km/h を読む（expresswayRoads.ts `limitOf` と同じ）。前は `maxspeed` か 60 で、配った高速のデータ 312 chunk のうち posted 40/50 で maxspeed の無い 160 chunk が 60 km/h になっていた（数えた: posted 40・maxspeed なし 115、posted 50・maxspeed なし 45）。

## 自動運転

`Guidance::speedFor` は、今いる道の目標速度に加えて、経路の 70 m 先までの道ごとに、その道の目標速度へ道の始まりの 3 m 手前で届く速さ（√(v² + 2·a·d)）を上限にする（`roadsAhead`、自動運転だけ）。減速度 a は Web の自動運転が曲がり角・右左折・譲る交差点の手前で使う 2.5 m/s² で、autoDriver.ts に `SLOWING_MPS2` と名前を付けて（3 箇所の `2 * 2.5 *` を置き換えた。値と振る舞いは同じ）`law::slowingMps2` として読む。70 m と 3 m は native だけの値。徐行の道の目標は `SLOW_OVER_KMH` から 0.23 m/s 下（9.2 km/h）。前は今いる道だけを見ていたので、60 km/h の道から徐行の道へ速いまま入り、落とす間に 1.5 s を超えて記録された。

Web の自動運転（autoDriver.ts `cruise`）は今の区間の制限速度 − 1.5 m/s を狙い、先の道の遅い制限も徐行の区間も見ない。Web でも同じ所で記録され得る（直していない）。

一般の車には先読みを掛けていない。誰も記録しない上、Web の交通も先読みしない。掛けると交通の並びが変わり、`partial-routes.jsonl` の tokyo-queue-handover で自動運転が止まっている車に 2.2 m/s で追突した（安全運転義務違反）。追突そのものは自動運転の車間の潜在的な問題として残る。

## 食い違い交差点で経路が折り返していた（雨の右側通行）

レビューで、秋葉原駅発の 21 番目の行程（check-mac-trips と同じ行程、出発 (367.8, −1375.7)）を雨で走ると、自動運転が t=159.8 s に e4400（対面 1+1、測量の幅 9 m）で右側通行を記録すると分かった。読み違いではなく、車は交差点の範囲の外で e4400 の中心線の右 4.2〜4.5 m を、経路の見本から最大 6.1 m 離れて走っていた。右側通行の条件の続いた時間は 晴れ 1.82 s・小雨 1.88 s・雨 2.02 s（閾値 2.0 s）。

原因は経路の描き方（`Graph::trace`）。4.3 m の一方通行 e4411 を北へ来て靖国通り（3+3 車線、中央分離帯）へ右折し、8.2 m 先で 9 m の道 e4399 へ左折する。2 つの曲がりは互いに重なり（どちらも 16 m 手前から曲げ始める）、続けた長さが約 40.2 m（道の書き出しと曲げ始めの式から計算した値で、実行中に記録したものではない）で、まとめる上限の 39 m をわずかに超えたので、間の真ん中（e4405 の中ほど）で 2 本の曲線に分けていた。そこは靖国通りの左端の車線で、もう e4399 の車線を越えた所なので、2 本目の曲線は東を向いて始まり北北西へ 5.7 m で向き直る、折り返した線になっていた。車はここで 7.7 km/h まで落としていても回り切れず、右へ膨らんだ。速さや追従を変えても直らない（車の最小の回転半径より小さい曲がり）。

直し方: 重なった 2 つの曲がりを真ん中で分けると、どちらかの曲線の終わりが始まりの向きの後ろに来る（120° 以下の曲がりで）ときは、39 m を超えても 1 本にまとめる（Navigation.cpp `folds`）。この形では 1 本にまとめた線は靖国通りをほぼまっすぐ渡る。39 m の上限そのものは変えていない（同じ向きの 2 つの曲がりを長くまとめると、間の街区を横切る）。U ターン（120° 超）は元から折り返す線なので外した。

Web との関係: Web の経路の線（drivePath.ts `cornerPath`）は角ごとに円弧を当て、半径を隣の角までの余地（`rRoom`）で縮め、余地が無ければ曲線を付けずに車線の線をそのまま繋ぐ。native の `Graph::trace` は曲がりの範囲を経路の距離で取って重なりをまとめる・分ける別の作りで、39 m の上限も今回の折り返しの判定も native だけにある。Web の同じ交差点を走らせて比べてはいない。

- check-mac-trips の 360 行程で経路が変わったのは 4 本（秋葉原の 21・銀座の 13・渋谷の 21 と 34）。銀座の 13 はレビューが挙げたもう 1 つ（右折の出口 e2193 で中央の右 2.26 m を晴れ 1.71 s・雨 1.82 s）で、これも折り返しが消えた。隣り合う区間の向きが逆になる所（dot < 0）は 360 行程で 10 → 8 か所（残りは秋葉原の 1 行程と芝公園の 3 行程）。
- `checkJogAcrossAvenue`（drive-tests）: 実データのこの交差点（35.6958 N 139.7700 E）の 13 本の道の座標・幅・車線をそのまま写して作り、晴れと雨で自動運転に走らせる。経路が折り返さないこと、右側通行の条件の続いた最長が閾値の半分（1.0 s）未満であること、記録が無いこと、着くことを求める。直す前の `trace` に戻すと経路の検査で落ち、経路の検査を外しても晴れで 1.82 s 続いて右側通行の検査で落ちることを確かめた。
- `checkPilotTrips` は各行程を晴れ（weather 0）と雨（weather 2）で走らせ、どちらも合図不履行・進路変更禁止・街路の 5 規則 0 件を求める。加えて、5 規則の条件の続いた最長（`Game::streetHolds`）を出し、どれも閾値の 3/4 未満であることを求める。結果（2026-12-20）: 晴れ・雨とも 360 行程・到着 292、街路の記録 0。最長は右側通行 1.09 s（晴れ）・1.11 s（雨）で、どちらも東京駅の 27 番目の行程の (−505, 860)。速度超過 0.70 s・0.68 s。逆走・通行止め・徐行は一度も成り立たなかった。ほかの記録は晴れ 7（信号 4・一時停止 3、前と同じ）、雨 8（芝公園の 37 番目の行程の出発 8.8 s で信号が 1 件増える。経路が変わった 4 本の外なので、この変更で生じたものではない。原因は調べていない。信号は b1 の範囲の外）。
- **check-mac-trips の行程は徐行の道を通らない**（`slowRoadTrips` 0）。配ったデータの徐行の区間（JARTIC 61）は少なく、9 出発地の中心から 1 km 以内の徐行の道は東京タワー 3・西新宿 6・芝公園 3 本だけ（レビューの数え）。徐行で自動運転を確かめているのは作った道の `checkPilotSlowsAhead` だけ。

## 確かめたこと（2026-12-20）

- `nix develop -c just test-mac`: 10 件すべて通る。drive-tests に足した検査:
  - `checkHeldStreetRules`: 5 規則の境目（制限 + 1 km/h ちょうどは記録しない、閾値の時間ちょうどは記録しない、4 km/h・後退・向き −0.6・交差点の近くの逆走、0.7 m の右、5.4 m の道、10 km/h、向き 0.75、9 km/h の徐行は記録しない）と、逆走 1 s の後に通行止め 1 s では両方とも記録しないこと（計時が別）。`streetSample` が一方通行を逆に向いた車を逆走の向きに読むこと。
  - `checkStreetRulesOffRoad`: 制限超過 2 s・車道の外 0.5 s・制限超過 2 s では記録せず、続けて 4 s なら記録する。車道の外で判定を飛ばす形に戻すと落ちることを確かめた。
  - `checkClosedCrossStreet`: 閉じた街路と交わる交差点の直進は記録せず、閉じた街路に沿って走れば通行禁止違反。
  - `checkPilotSlowsAhead`: 60 km/h の道から徐行の道、30 km/h の道へ入る経路を自動運転で走り、50 km/h を超えてから違反 0 件で着く。先読みを外す（`roadsAhead` を false にする）と徐行の側で落ちることを確かめた。
  - `checkExpressway`: 全 chunk の床版の制限速度が posted → maxspeed → 60 の順になり、posted だけの chunk があること。
- `nix develop -c just check-mac-routes .qa/mac/tiles`: 8 経路が着き、違反 0 件（変更前も 8 件・0 件）。
- `nix develop -c just check-mac-expressway .qa/mac/tiles`: 違反 0 件。床版の上の制限速度は 50 km/h（前は 60）。この recipe は違反を数えないので、ログの violation の行を数えた。
- `just check-mac-route`（2 件到着）と `just check-mac-departures`（9 地点）も違反 0 件。
- `just check-mac-weather` は 4 本とも違反 0 件だが、雨の city-routes の akihabara-tokyo だけ 900 s で着かない（20 件中 19 件）。神田岩本町の右折待ちで、自車・一般車・トラックが互いに待つ詰まりで、b0 の版でも同じ所・同じ結果だった（metal-desktop.md）。この変更で生じたものではない。
- `pnpm exec vitest run tests/streetRules.test.ts tests/traffic.test.ts tests/laneChangeBan.test.ts`（59 件）と `just check-types` が通る。

### レビューの後に確かめたこと（2026-12-20）

- `nix develop -c just check-mac-trips .qa/mac/tiles`（9 地点 × 40 行程、交通なし。前の確かめには入っていなかった）: 360 行程・到着 292・合図不履行 0・進路変更禁止 0。街路の 5 規則は全部 0 件（直す前の b1 は通行止め 3・逆走 3・右側通行 1、b0 系の基準は通行止め 3）。残る記録は信号 4・一時停止 3 で、b0 系の基準と同じ。`checkPilotTrips` は 5 規則を別々に数え（`streetBookings`）、どれも 0 件を求めるようにした（前は otherBookings を数えるだけで、この退行を止めなかった）。
- 範囲を決めた 360 行程の外でも確かめた: `drive-tests … --check-pilot-trips .qa/mac/tiles 100`（同じ種で 1 地点 100 行程、41 行程目からは新しい行程）で 900 行程・到着 716、街路の 5 規則は全部 0 件（残るのは信号 17・一時停止 8、合図不履行 0・進路変更禁止 0）。
- drive-tests に足した検査と、効いていることの確かめ:
  - `checkWideJunctionPieces`: 幅 20.5 m の道の外側の車線（中心線から 8 m 超）で、37° で入ってくる閉じた一方通行（交差点の内側 5 m で切ってある）の交差点を 18 km/h で直進しても記録しない。同じ閉じた道を交差点の外で逆に走れば通行止めと逆走の両方。(2) の範囲を外すと落ちる。
  - `checkTurnBesideFork`: 実データの右折の出口（3+3 車線の道へ右折、隣の道が 37° で分かれる）の道を作り、自動運転で走って右側通行を記録しない。(2) の範囲を外すと落ちる。
  - `checkStreetRuleBookings`: 一方通行を Game で逆に走ると noEntry だけ、冷却 20 s の内は 1 件で、続けて 25 s で 2 件目。徐行の道を 14.4 km/h で走ると徐行だけ。7 m の対面の道の右側の車線を 19 s 走ると右側通行だけで、冷却 15 s の内は 1 件・19 s で 2 件目（20 s の規則と取り違えると落ちる）。制限 40 の道を 52.5 km/h で走ると「速度超過（12km/h超過）」1 件（切り捨て）。
  - `checkOneWayAcrossJunctions`: 4.3 m の一方通行に 9 m の対面の道が 40〜60 m ごとに交わる形で、一方通行を 18 km/h で 55 s 逆に走ると逆走が 2 件以上（冷却の後にも）記録される。交差点の範囲 (2) を半径 + 25 m に広げる変異で落ちることを確かめた。交差点の範囲が区画の間まで隠していないことの下限の検査で、広げた量そのもの（上の数値）は確かめない。
  - `checkStatutoryLimitBySurvey`: 測量の道を `City` の組み立て（`streets` → `Sources::match` → `resolveLanes`）に通し、測量の幅 4.3 m の道（`match` の中で 2 車線に合わせて 5.55 m に広がる）が 30 km/h、5.5 m の道が 60 km/h になる。`match` の判定を広げた後の幅に戻すと落ちることを確かめた。なお測量の道の最後の幅は `resolveLanes` が測量の幅以下に戻すので、広がった 5.55 m は `match` の中だけの値。
  - `checkPilotSlowsAhead`: 道に入る時の速さが、徐行なら 10 km/h 以下、30 km/h の道なら 31 km/h 以下であることも求める。前は記録の有無だけで、58 km/h から 31 km/h へは `Driver::follow` が約 1 s で落とすので、30 km/h の場合は先読みが無くても通っていた。先読みを外すと徐行の場合も 30 km/h の場合も落ちることを、それぞれ確かめた。
  - `checkHeldStreetRules`: 通行止めも交差点の範囲の内では記録しないことに直した。
