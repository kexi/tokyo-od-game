---
type: Reference
title: Mac 版のオービス（固定式の配置計画と予告看板、撮影の判定の移植）
description: Web 版のオービス（src/world/orbis.ts）を Mac 版に移す記録（項目 ④）。04-1 では police.json の orbis を Catalog で読み、City を組むたびに固定式と予告看板の置き場所を道路網から決め（描画なし）、撮影の判定（crossing / photographs）を純関数として入れた。どの値を TS から読むか、Web と違う所とその理由、データ上置けない装置、確かめたこと。
tags: [traffic-law, roads, testing]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests checkOrbis（ctest drive-tests）", at: 2026-12-23T00:00:00Z }
  - {
      by: "process:非高架 20 台の総当たり（API の warp と inspect orbis）、駒沢通りの上下の state.road",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:ctest api-orbis（native/tests/orbis.jsonl）と応答・ログのスキーマ検査",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:vitest tests/orbis.test.ts・tests/portableOrbis.test.ts、tsc --noEmit",
      at: 2026-12-23T00:00:00Z,
    }
---

# Mac 版のオービス

Web 版のオービス（`src/world/orbis.ts`、データは `public/data/police.json` の `orbis`）を Mac 版（`native/src/Orbis.cpp`）に移す記録。Web 側の調べ（型・予告看板・OSM からの抽出）は [orbis.md](orbis.md)。

## 04-1: 配置計画（描画なし）

- `Catalog::orbis` が police.json の `orbis` を読む。残すのは parseOrbis と同じく、lon・lat が数で signs が配列の行だけ。OSM のノード ID は 2^31 を超える（13277772585）ので `int64_t`。
- `City` を組むたびに `orbis::plan` が `City::orbis`（固定式の `fixed`、予告看板の `warnings`、置かなかった数）を作り、ログ `orbis_placed` を書く。呼ぶのは `buildRetainingWalls()` の後で、グラフ（交差点間の道と、その時刻の車線）が出来上がった所。
- 値は TS から読む（`native/OrbisRules.cmake` → `OrbisRules.hpp`）。式の中に書かれていた数（方位の一致 0.7、立つ側 2 m、門型の車線数 2、ずらし幅の並び、柱の足の路端 +1 m と余白 0.3 m、看板の路端 0.9 m と向き 0.5、ジャンプ 40 m と 45°、覆う範囲 −0.5 / +0.3 m、判定距離 60 m）は、`orbis.ts` で値を変えずに名前付きの const にし、`const NAME = 値;` だけを正規表現で読む。式の中のリテラルを読むと、式を書き換えたときに黙って外れるため。首都高の OSM 種別（motorway / motorway_link）も `orbisData.ts` の isExpresswayClass から読む。
- Web の Segment（交差点から交差点までの道）は、native の `Graph::chainLinks` / `chainSpans`（出入り 2 本の節点でつながる片の列）で代える。clearSpot のずらしはこの列に沿って動き、「同じ道以外の地上の車道」を避ける。native の Road は 18 m 以下の片なので、片のままでは交差点の前後で止まってしまう。

### Web と違う所（Mac 独自のガード）

| 違い                                                                                     | 理由                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 範囲は `City::radius`（1450 m）。Web の RANGE 1300 は読まない                            | Web の RANGE は道路グラフの届く距離。native の道路網は City の半径まであり、半径の内側で置かない理由が無い                                                                                                                   |
| トンネルの片には合わせない                                                               | native はトンネルの中にも片があり、地上の装置が真下のトンネルの片に合いうる（計画の既定案）。Web の道路網が装置の近くにトンネルの片を持つかは確かめていない。全 20 台の総当たりでは、このガードで落ちた装置は無い            |
| 方位があるとき、その向きに車線の無い片には合わせない（clearSpot でも同じ）               | native は向きごとの車線数を持ち、一方通行の片は逆向きが 0。Web の Segment は両向きで 1 つの数なので要らない                                                                                                                  |
| 車線数は片の向きごとの `lanes(sign)`、幅は `laneSpan()/2` と `laneWidth(sign)`           | Web の laneChange.ts に当たる native の車線の割り付け（City.hpp）。OSM の lanes は使わない（Web も同じ）                                                                                                                     |
| 予告看板のさかのぼり探索 walkUpstream は移していない                                     | 非高架の 20 台すべてが取締方向の signs 点を持ち、現データでは実行されない。単体テスト（checkData）が「非高架の全件が取締方向ごとの点を持つ」ことを守り、police.json を作り直して点の無い装置が出たら落ちる。そのとき移植する |
| ログ `orbis_placed` に `orbisSkipped`（`elevated`・`unmatched`）と `durationUs` を足した | Web には無い。ログのスキーマで `skipped` は電柱の形で使われているので別の名前にした                                                                                                                                          |
| `inspect` の `orbis` は `radius` が無ければ全部を返す                                    | `inspect` の `radius` は上限 500 m（他の監査と共用）。看板は 1.5 km 手前に立つので、上限を広げるより「指定が無ければ全部」にした                                                                                             |

### データ上置けない装置

- 高架の 5 台は置かない（Web も同じ）。
- 非高架の 20 台を 1 台ずつ、その経緯度へ移動して置かれたかを見た（同梱データだけ、2026-12-23）。一般道の 15 台はすべて置かれた（2403824496 は方位が無く両方向に 2 基、11135957561 環七は取締方向の車線が 1 本で柱型、ほかは門型）。首都高 5 台のうち置かれたのは 1 号羽田線の 5658394129（掘割、`layer` 1、制限 60）の 1 台だけ。4 号新宿線の 267810141、湾岸線の 3438615394、都心環状線の 13277735834・13277772585 は `unmatched`（同梱の expressway タイルに合う床版が無い）。
- 東京駅の周りでは 13277772585 が範囲内で `unmatched` に数えられ、API シナリオの「東京駅では 0 台」はこれに依る。expressway のタイルが増えたら書き換える。
- 駒沢通りの上下 2 台は別々の一方通行の車道に置かれる。西行き（4196797452）は標識の制限 40（`road.posted`）、東行き（4196797453）は標識が合わず法定の 60 になっている。東行きの装置は 30 超過で撮るので 90 km/h まで撮らない。規制の合わせ方（City の regs）の問題で、04-3 で撮影を入れるときに見直す。

### 確かめたこと（2026-12-23）

- `drive-tests` の checkOrbis: orbis.test.ts の配置・判定・看板の各項目を合成の道で、データの 25 台・高架 5 台・看板点、実データの第二京浜（4204247709、方位 213°、3 車線の門型）と羽田線（5658394129）。
- `api-orbis`: 第二京浜の約 100 m 手前で `nearest` が 4204247709、看板 2 枚。駒沢通りは上下の 2 台（制限は上の通り 40 と 60）。東京駅では 0 台（高架 1・未配置 1）。
- `orbis_placed` の `durationUs` は 1〜12 µs（第二京浜・駒沢通り・東京駅）。
