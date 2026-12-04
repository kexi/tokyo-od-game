---
type: Reference
title: 都営バス GTFS（派生データ public/data/toei-bus の作り方・数値・ID の対応）
description: 都営バスを時刻表どおりに走らせる準備（設計の PR A）。ODPT の ToeiBus-GTFS.zip から、23 区に掛かる系統パターン（shape と標柱の並び）・標柱・暦・時刻プロファイルを public/data/toei-bus/{meta,network,timetable}.json に焼く scripts/toei-bus.ts（just make-toei-bus-data）とスキーマ src/transit/data.ts。設計書の数値（748 本・8,297 プロファイル・170 便など）を同じ feed で再現したこと、翌日以降の feed で shape と標柱の並びが 1 対 1 でなくなった 5 本とその扱い（パターンに shape の欄、id に ~2）、ODPT の ID と GTFS の ID の対応、データの形と大きさ、CKAN のデータセット名とライセンス、標柱の射影の 2 つの誤り（往復する線の同距離の通過・小さなループ）と直し（間隔と時刻表の罰、局所最小の候補）、時刻表に対して速すぎる 2 区間（shape と時刻表の食い違い、toei_bus_too_fast）、落とし穴、確かめていないこと。ゲームはまだ読まない。
tags: [opendata, licensing]
status: draft
stale_after: 2027-02-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-03T23:40:00Z }
verified:
  - { by: process:vitest, at: 2026-12-04T00:20:00Z }
  - { by: process:tsc, at: 2026-12-04T00:20:00Z }
  - { by: process:make-toei-bus-data, at: 2026-12-04T00:05:00Z }
  - { by: process:curl, at: 2026-12-03T23:33:00Z }
  - { by: claude-fable, at: 2026-12-04T00:00:00Z }
sources:
  - id: feed
    resource: https://api-public.odpt.org/api/v4/files/Toei/data/ToeiBus-GTFS.zip（ODPT の公開 API、鍵なし。dataodpt.blob.core.windows.net の期限つき URL へ 302）。同梱したのは feed_version 20261204_030818（SHA-256 346e614398b8ef40a11582d6eecb44db9fd8f8f52a493bc900f8416d5f6b0bff、2026-12-04 08:34 JST に just make-toei-bus-data が取得）。比べたのは 20261202_030911（SHA-256 c6885c87824e38b7e49f7214fcf77f6e0129736ece11b19fee41e839d51ed479、設計書が数えた版）と 20261203_030901（SHA-256 094f11edbbbd2e51961473cf8c8122e25bd16ae3f98067a5ba39521d95ceaa1d）。同じ日の早い時刻（取りかかった時と 08:20 JST ごろ）は api-public.odpt.org・ckan.odpt.org とも接続がタイムアウトし（example.com は 200）、08:33 JST には読めた
    title: 都営バス GTFS-JP
    author: 東京都交通局・公共交通オープンデータ協議会
  - id: ckan
    resource: https://ckan.odpt.org/dataset/b_bus_gtfs_jp-toei を 2026-12-04 08:33 JST に curl で読んだ。データセット名「東京都交通局 バス関連情報 / Bus information of Bureau of Transportation, Tokyo Metropolitan Government」、ライセンス Creative Commons Attribution 4.0 International (CC BY 4.0)、クレジット表示の提供者名「東京都交通局・公共交通オープンデータ協議会」、リソースは「バス関連情報 / Bus information」（GTFS/GTFS-JP）の 1 つで、その URL が上の ToeiBus-GTFS.zip。CKAN の API（/api/3/action/package_show）は /dataset へ 301 され使えない。zip の attributions.txt は東京都交通局（運行・データ源）と公共交通オープンデータ協議会（作成者）、feed_info.txt の発行者は東京都交通局
    title: ODPT CKAN のデータセット
  - id: design
    resource: 設計書「都営バスを実物に近づける（GTFS + ODPT リアルタイム）」（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外、2026-12-03、設計担当 Fable）の §1 事実・§3.8 派生データ。地理院中心線との距離・リアルタイムの結合・鮮度・都営の網の割合・ID の対応は設計書の値で、この担当は測り直していない
    title: 設計書
    author: claude-fable
  - id: script
    resource: scripts/toei-bus.ts（just make-toei-bus-data）、scripts/gtfs.ts（scripts/bus-hours.ts と共有）、src/transit/data.ts。2026-12-04 08:34 JST にキャッシュを空にして実行し、download → toei_bus_gtfs_read → toei_bus_stop_far 29 行 → toei_bus_data_written（当時のキャッシュは .cache/toei-bus、今は .cache/gtfs）。射影を直した後は同じ zip から作り直し、toei_bus_stop_far 29 行・toei_bus_too_fast 2 行。直しの前後の stopM の比較と、2 回通る標柱の一覧は、直す前の network.json の写しと比べる使い捨てのスクリプトで出した。他の 2 つの feed は使い捨ての集計スクリプト（リポジトリに残していない）で、readTables(unzip(zip)) を buildToeiBus に渡し、区の絞り込みを `() => true`（全域）と AreaIndex.lookup（同梱）の 2 通りで数えた。20261202 の zip は .qa/realism-data/gtfs/bus.zip。標柱の射影の作り物の確認（同じ stopM に別の標柱が並ぶ所、2 回通る標柱の 2 つの stopM）も同じ方法で、同梱データで前者 1 件（40005-2 の始発 0066-01 が線の始点より 135 m 手前で 0 に寄った）、後者 1 件（12101-3 の 0702-07 が 0 m と 1,859.9 m、線長 1,877 m）だけだった
    title: ビルドスクリプトと出力
    author: claude-opus-5-5
  - id: tests
    resource: tests/toeiBusData.test.ts（26 件：小さな GTFS でのビルダー 13 件（shape の無い便・区の外の shape の削除、点の順と差分、系統名、同じ shape の別の標柱の並び、標柱の射影と 2 回通る標柱、離れた標柱と速すぎる区間の記録、プロファイル、便の並びと 24 時以降、暦の曜日の bit と calendar_dates だけのサービス、系統の食い違いと trip_id の検査、発行者の検査）、placeStops 5 件（前の標柱に止める、往復する線の同点に近い 2 回の通過（時刻表なし・あり）、150 m 以内のループの 2 回目の通過、gapCost の形。往復の 2 件は罰の重みを 0 にすると落ちることを確かめた）、tooFastStretches 3 件（71.4 km/h を出す、波01 の 2,867 m／2 分を出さない、便の合計）、同梱データ 5 件（スキーマ・各ファイル 1.5 MB 以下・stopM の単調・プロファイル長・鍵の一意））、tests/log.test.ts の 4 イベントの見本
    title: データのテスト
    author: claude-opus-5-5
  - id: review
    resource: Fable のレビュー（2026-12-04、調整役経由）。04001-3 の 2364-01 が同距離の 2 回の通過で帰りに付いていたこと（往き 4,695 m が正しい）、04001-3 の 3,894 m／2〜3 分と 01201-2 の 2,380 m／1 分の速すぎる区間、2 回通る標柱で候補が近い所が他に 10 か所あること、波01 の 2,867 m／2〜3 分（176 便）は本当であること
    title: データのテスト
    author: claude-opus-5-5
---

# 何をしたか

都営バスを GTFS の時刻表どおりに走らせる一連の PR（設計書の A〜G）の最初の段。ビルド時に GTFS の zip から、ゲームが読む小さな JSON を 3 本作る。**ゲームの動作は変えていない**（実行時に読むのは PR B 以降）。[^design]

- `scripts/toei-bus.ts`（`just make-toei-bus-data`）: zip を `.cache/gtfs/` に取得して（`GTFS_ZIP=<zip>` で手元の写し、count-bus-hours と共有）SHA-256 を記録 → feed_info の発行者が「東京都交通局」か検査 → shape の無い便を落とす → 23 区（`public/data/areas.json`）に 1 点も入らない shape とその便を落とす → 系統パターン・標柱・暦・時刻プロファイルを作り、スキーマと横断の検査（`toeiBusProblems`）を通してから書く。[^script]
- `scripts/gtfs.ts`: zip の取得と表の読み込みを `scripts/bus-hours.ts` と共有（bus-hours の出力は変わらない。20261203_030901 で平日の便 15,046・05:02・23:39）。
- `src/transit/data.ts`: 3 ファイルの Zod スキーマ、`decodeLine`、`tripClock`、`toeiBusProblems`。PR B〜D はここの型で読む。
- 出典: 出典画面の ODPT の段（`credits.odpt.credit` の `more`）の先頭に「東京都交通局 バス関連情報」（CKAN のデータセット名）のリンク。i18n の文は変えていない。[データ・ソフトウェアの利用条件](licensing-decisions.md) の ODPT の行に同梱を追記。[^ckan]

# 数値（設計書 §1 の再現）

同じビルダーで feed を数えた。「全域」は区の絞り込みなし、「同梱」は 23 区の絞り込みあり（実際に書くもの）。[^script]

| 項目                                   | 設計書（20261202）                     | 20261202 全域           | 20261202 同梱           | 20261204 全域           | 20261204 同梱（同梱した版） |
| -------------------------------------- | -------------------------------------- | ----------------------- | ----------------------- | ----------------------- | --------------------------- |
| 便                                     | 58,983                                 | 58,983                  | —                       | 60,708                  | —                           |
| shape の無い便                         | 86                                     | 86                      | —                       | 86                      | —                           |
| shape                                  | 748                                    | 748                     | 681                     | 753                     | 686                         |
| 区の外の shape（とその便）             | 67                                     | —                       | 67（915 便）            | —                       | 67（915 便）                |
| 残る便                                 | —                                      | 58,897                  | 57,982                  | 60,622                  | 59,707                      |
| 系統パターン                           | 748                                    | 748                     | 681                     | 758                     | 691                         |
| 時刻プロファイル                       | 8,297                                  | 8,297                   | 8,116                   | 8,548                   | 8,367                       |
| shape の点・長さ                       | 45,514 点・5,378 km                    | 45,514・5,378 km        | 33,489・4,323 km        | 45,889・5,414 km        | 33,864・4,360 km            |
| 点の間隔 中央 / p90 / 最大             | 78 / 277 / 1,974 m                     | 77.7 / 277.3 / 1,974    | 88.9 / 301.3 / 1,974    | 77.8 / 276.8 / 1,974    | 88.7 / 300.1 / 1,974        |
| stop_times                             | 1,110,349 行・全行 arrival = departure | 同じ（違う行 0）        | —                       | 1,143,734・違う行 0     | —                           |
| 標柱と線の距離 中央 / p90 / p99 / 最大 | 6.8 / 12.2 / 21.8 m                    | 6.8 / 12.2 / 22.0 / 190 | 7.3 / 12.8 / 23.6 / 190 | 6.8 / 12.3 / 22.0 / 190 | 7.3 / 12.8 / 23.6 / 190     |
| 表定速度 p10 / 中央 / p90              | 9.9 / 12.3 / 15.4 km/h                 | 9.9 / 12.3 / 15.3       | 9.9 / 12.3 / 15.1       | 9.9 / 12.3 / 15.4       | 9.9 / 12.3 / 15.2           |
| 停留所間隔 中央                        | 370 m                                  | 338 m                   | 341 m                   | 339 m                   | 342 m                       |
| 同じ標柱を 2 回通る便                  | 170                                    | 170                     | 29                      | 170                     | 29                          |
| calendar_dates の終わり                | 2027-01-27                             | 2027-01-27              | —                       | 2027-02-01              | —                           |
| timetable.json                         | 799 KB（gzip 157 KB）                  | 987 KB（gzip 175 KB）   | 957 KB（170 KB）        | 1,018 KB（182 KB）      | 988 KB（177 KB）            |

- 設計書の数（便・shape の無い便・shape・点・長さ・間隔・stop_times・プロファイル・2 回通る便・暦の終わり・区の外の 67 本）は 20261202 で一致した。
- 違うもの:
  - 停留所間隔は設計書 370 m に対しこちら 338 m。こちらはパターンごとの隣り合う stopM の差の中央で、設計書の数え方（便ごとの重み、直線距離など）は分からない。
  - timetable.json の大きさは設計書 799 KB に対し 987 KB（同じ feed・全域）。設計書の大きさは試作の形のもので、数え方が分からない。上限 1.5 MB には収まる。
  - 表定速度の p90 15.3 と 15.4、標柱の p99 22.0 と 21.8 は百分位の取り方の差と見ている（未確認）。
- 同梱した 20261204_030818 の 3 ファイル: meta.json 432 B（gzip 362 B）、network.json 637,445 B（gzip 171,571 B）、timetable.json 988,100 B（gzip 177,092 B）。gzip は Node の zlib の level 9 で、GitHub Pages が実際に返す大きさは測っていない。一番大きい timetable.json は上限の 66 %。
- 便 59,707・パターン 691・プロファイル 8,367・標柱 3,322・系統 140・サービス 77。20261203_030901（同梱 便 59,521・パターン 691・プロファイル 8,306）も同じ形で通った。

設計書の値で、測り直していないもの: shape と地理院中心線の距離（p50 1.9 m、p95 10.8 m、15 m 超 2.2 %）、リアルタイムの結合 99.5 %、鮮度（from 時刻の古さ中央 61 s）、同時刻台数（平日 08:00 時刻表 809 便）、都営の網が 23 区の 250 m 格子の 44 %。[^design]

# ID の対応

設計書が 2026-12-03 08:09 JST のリアルタイムで解いた対応（この担当は確かめていない）。[^design]

| ODPT                                             | GTFS                          | 規則                             |
| ------------------------------------------------ | ----------------------------- | -------------------------------- |
| `odpt.BusTimetable:Toei.T01.08501-1-09-170-0756` | trip_id `08501-1-09-170-0756` | 末尾がそのまま trip_id           |
| `odpt.BusroutePattern:Toei.T01.8501.1`           | shape_id `08501-1`            | 系統番号を 5 桁にゼロ埋め        |
| `odpt.BusstopPole:Toei.ShibuyaStation.636.6`     | stop_id `0636-06`             | 停留所 4 桁・標柱 2 桁にゼロ埋め |

- trip_id は `shape_id-service_id-HHMM`（HHMM は始発の時刻、24 時以降は `2410` のように 24 以上）。ビルドが残った便すべてで検査し、合わなければ止まる。3 つの feed とも全便が合った。
- 派生データでは、パターンの `shape` が shape_id。trip_id は `${pattern.shape}-${services[s]}-${tripClock(startMin)}` で組み立て直せる。

# 派生データの形（src/transit/data.ts）

```ts
// meta.json
{ generatedAt, feedVersion, feedStart, feedEnd /* YYYYMMDD の整数 */, sha256,
  source: { id, title, publisher, url, license } }
// network.json
{ poles: [stop_id, lat, lon][],                      // stop_id 順
  routes: string[],                                  // route_short_name（空なら long_name、route_id）
  patterns: { id, shape, route, headsign,
              line: number[],   // 1e-6 度の整数で [lat0, lon0, dlat1, dlon1, …]
              stops: number[],  // poles の添字。同じ標柱が 2 回来ることがある
              stopM: number[]   // 線に沿った距離 m（haversine、0.1 m）、減らない
            }[] }
// timetable.json
{ services: string[],                                // 便のある service_id（calendar_dates だけのものも）
  calendar: [service, dowMask, startYmd, endYmd][],  // dowMask の bit d は Date#getDay() === d（日曜 0、平日 62）
  exceptions: Record<"YYYYMMDD", [added: number[], removed: number[]]>,
  profiles: [pattern, deltasMin: number[]][],        // deltas は 停留所数 − 1
  trips: number[][] }                                // service ごとに [profile, startMin, …]、startMin 順
```

- 設計書 §3.8 の形との違いは 1 つ: パターンに `shape` を足した。下の落とし穴 1 のとおり、20261203 以降は標柱の並びが 2 つある shape が 5 本あるため。`id` は一意（便の多い方の並びが shape_id、もう一方が `00106-2~2`）、`shape` が結合の鍵。PR B は `busroutePattern → shape` で引き、同じ shape のパターンが 2 つあれば最頻プロファイルを持つ方を取る想定。
- 23 区に 1 点でも入る shape は線を全部残す（区の外へ延びる部分も切らない）。
- `generatedAt` が入るので、作り直すと中身が同じでも meta.json は変わる（PR G で消した旧 busstops.json と同じ）。

# 落とし穴

1. **shape と標柱の並びは 1 対 1 とは限らない。** 20261202 は 748 本とも 1 対 1 だったが、20261203・20261204 では 5 本が 2 通り: `00106-2`・`00107-2` は一部の便（16 便）が 1 停留所を飛ばし、`01713-1`・`01713-2`・`72812-2` は始発か終点が同じ停留所の別の標柱（`0608-03` と `0608-04` など）。設計書の「パターン = shape」は前の feed では正しかった。shape を鍵にして便を束ねると、プロファイルの長さが合わなくなる。
2. **feed は毎日変わる。** 20261202 → 20261204 で便 +1,725、shape +5、calendar_dates の終わり 2027-01-27 → 02-01。作り直すたびに数が動くので、テストは数を固定せず、形と一貫性だけを見る。
3. **停車時間は無い。** stop_times は分単位で、全行 arrival = departure（3 つの feed で違う行 0）。同じ分の停留所が続く（delta 0）。
4. stop_sequence は数として並べる（文字列だと "10" < "2"）。
5. 24:00 を過ぎる時刻（`24:10:00`）は前日のサービスの続き。startMin は 1440 を超える。
6. calendar.txt に無く calendar_dates.txt だけにあるサービスがある（`01-179` など）。services はそれも含む。
7. **同じ標柱を 2 回通る便（全域 170、同梱 29）。** 前の停留所より先の最も近い点を貪欲に取ると、ループの始発の標柱が終点側の通過に吸われ、後の停留所が全部終点に寄る。距離の和だけで選んでも、往復する線の同距離の通過で外れる（下の「標柱の射影」）。
8. **線から 50 m 以上離れた標柱が 29（最大 190 m）。** 多くは始発（stopIndex 0）や終点で、shape が営業所・ターミナルの中まで描かれていない所。`0989-06` は 149 m、`1512-02` は 190 m。PR C・F で標柱を経路へ射影するときに 25 m 以内を前提にしない。ビルドは `toei_bus_stop_far`（warn）で全部出す。
9. ODPT につながらないことがある（2026-12-04 は早い時刻に何度かタイムアウトし、08:33 JST には読めた）。手元の zip は `GTFS_ZIP=<zip>`、または `.cache/gtfs/ToeiBus-GTFS.zip` に置いて作る（`just count-bus-hours` と同じ場所・同じ変数。2 つのスクリプトが別の版を読まないよう `scripts/gtfs.ts` の `readToeiBusGtfs` に 1 本化した）。
10. ODPT CKAN の API（`/api/3/action/package_show`）は `/dataset` へ 301 されて JSON が返らない。データセットのページ（HTML）を読む。
11. scratchpad など package.json の外の集計スクリプトを tsx で動かすと CommonJS 扱いになり、`scripts/toei-bus.ts` の top-level await で止まる。拡張子を `.mts` にする。

# 標柱の射影（レビューで見つかった 2 つの原因と直し）

Fable のレビュー（2026-12-04）で、最初の版の `placeStops` が線からの距離の和だけで標柱の位置を選んでいたことの誤りが見つかった。[^review]

1. **往復で同じ道を戻る線では、同じ標柱を同じ距離で 2 回通る。** 04001-3（井96、40 便）は 96 点のうち 84 点が往きと帰りで重なり、13 番目の標柱 `2364-01` が往き 4,695 m・帰り 5,268 m のどちらにも 10.5 m。距離の和は同点で、帰りに付いていた（前の標柱から直線 187 m なので往きが正しい）。
   - 直し: 隣の標柱との線に沿った間隔に罰を足した（`gapCost`）。間隔が「直線距離 × 1.5 + 200 m」と「時刻表の（分 + 1）× 6 m/s」の大きい方を超えたら、超えた比の対数 × 50 m。短すぎる（直線 − 60 m 未満）ときは 1 m あたり 0.2 m。さらに分に比例する間隔（（分 + 0.5）× 60 s × 3.4 m/s）との比の対数 × 5 m で、僅差だけを時刻表で決める。時刻表は各パターンの便の最も多いプロファイル。
   - 対数にした理由: 04001-3 では 2364-01 の次の区間で線そのものが 3.9 km 長い（下の 3）。1 m あたりの罰だと超過がどこに付いても同じ額なので、標柱を帰りへ動かして超過を隣の区間と分け合うほうが安くなった。対数なら 1 区間に長さを寄せるほうが安い。
   - 時刻表の項がないと決まらない所: 16401-2（橋63）の `1125-02` は 550 m の行き止まりの枝の付け根にあり、枝の前後とも 5 m。前の区間 2 分・次の区間 5 分なので枝は停留所の後と分かる（5,521 m のまま）。
2. **候補が「150 m 以内の区間ごとの最近点 1 つ」だった。** 150 m 以内に収まる小さなループは 2 回の通過が 1 つの候補になり、後の停留所が前の停留所の位置に止められる。
   - 直し: 150 m 以内の距離の局所最小をすべて候補にした。
3. **直らないもの（shape と時刻表の食い違い）。** 時刻表に対して速すぎる区間を `toei_bus_too_fast`（warn）で出す。基準は「間隔 ÷（分 + 1）」が 65 km/h を超えること。波01（ＮＭ０１）の 2,867 m／2 分（57.3 km/h）、986 m／0 分（59.1 km/h）は本当にそう走るので出ない線にした。残るのは 2 区間で、標柱をどこに置いても解けない。
   - 04001-3 の `2364-01` → `0004-01`: 直線 355 m・2 分なのに、shape は往きの道を 4,467 m 戻る（89.3 km/h）。
   - 01201-2（井98、15 便）の `0218-01` → `0217-01`: 直線 402 m・1 分なのに、shape は 0217-01 の前（22 m）を先に通って 424 m で 0218-01 に来て、2.4 km 回ってから 0217-01 に戻る（71.4 km/h）。
   - PR B・E は、この区間で基準位置が跳ぶ前提で扱う（例: その区間だけ時刻表の分で直線を補間する、パターンを使わない）。

同梱データ（20261204_030818）で直しの前後を比べた。[^script]

- stopM が動いた標柱は 2 つ。20 m を超えたのは 04001-3 の `2364-01`（5,267.9 → 4,694.8 m）だけ。
- 線が同じ標柱を 2 回、似た距離で通る所（両方 30 m 以内、距離の差 10 m 以内、100〜700 m 離れた通過）は 20 パターンに 23 か所あった。04001-3 以外の 22 か所はすべて前と同じ位置のまま。
  - 多くは終点（市01 の `2597-01`、学05 の `3334-01`、里22 の `0369-06` など）。
  - 途中のものは前後の区間の分と合っている（北47 の `0881-06`・`0881-07`、王78 の `1517-02` など）。
- レビューの「10 か所」をそのまま特定する手段はなかったので、上の条件で数え直した。

# 確かめていないこと

- 設計書の停留所間隔 370 m・timetable 799 KB との差の理由。
- 射影の罰の重み（50 m・0.2 m・5 m、1.5 倍 + 200 m、6 m/s）は上の事例で決めた仮定。PR C の照合で標柱が経路に付かない例が出たら見直す。
  - 限界（2026-12-04 のレビューで確認）: 2 区間の無料枠を両方埋めるほうが 1 区間の超過より安くなることがあり、「長い 1 区間に寄せる」とは限らない。20261202 の区外（同梱しない）で、梅76甲 `28302-2`・`28304-2` の `0460-02` が 10,115 → 11,749 m に動いた（前の区間 1,167 m → 2,801 m・2 分、56 km/h で警告は出ない）。旧配置が正しいと推測（実際の経路は未確認）。同梱データには該当しない。
- 速すぎる区間の閾値（65 km/h）と判定は scripts 側にしかなく、データに印が無い。PR B で `src/transit/data.ts` へ移すか欄を足す。→ 2026-12-04、PR B で `TOO_FAST_KMH`・`isTooFast` を `src/transit/data.ts` へ移し、ビルドと台帳が同じ定義を使う（データに欄は足していない）。台帳での扱いは [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md)。
- GitHub Pages が返す gzip 後の大きさ。
- ID の対応（ODPT のリアルタイム側）は設計書の値のまま。PR B で結合を書くときに確かめる。→ 2026-12-04、PR B で実データ 2 回（686 件・652 件）と結合し、上の表の規則で便 674・635 件が引けた（[都営バスを時刻表とリアルタイムで走らせる](transit-buses.md)「ID の対応」）。

# 作り直しの手順

```sh
just make-toei-bus-data                       # .cache/gtfs に zip が無ければ取得
GTFS_ZIP=path/to.zip just make-toei-bus-data
pnpm exec vitest run tests/toeiBusData.test.ts
```

ログは 1 行 1 イベント。`toei_bus_gtfs_read`（feed_version・SHA-256・落とした数）、`toei_bus_data_written`（パターン・プロファイル・便・各ファイルの bytes と gzipBytes）、`toei_bus_stop_far`（warn、パターン・標柱・距離）、`toei_bus_too_fast`（warn、パターン・区間・間隔・分・速さ・便）。`just make-toei-bus-data | jq -c 'select(.event == "toei_bus_data_written")'` で数を読む。

[^design]: 設計書

[^script]: ビルドスクリプトと出力

[^ckan]: ODPT CKAN のデータセット

[^review]: レビュー
