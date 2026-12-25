---
type: Reference
title: Mac 版の違反の記録と運転のアドバイス（履歴の保存・記録の画面・違反の瞬間の画面とリプレイ）
description: Web 版の違反の記録（violationReview.ts・violationStore.ts・main.ts openReview）と運転のヒント（drivingTips.ts）を Mac 版に移した記録（② 02-3）。Ticket に記録の項目（key・日時・場所・制限速度）を足し、状態と検挙者は ③ B2 の台帳（Ticket::Status・Detector）をそのまま保存する。drive.json の隣の violations.json に 500 件まで保存する。表は RecordRules.cmake、文言は WordingRules.cmake で TS から読む。API の再生一致のため key の時刻をゲームの日時にしたこと、台帳の整数 id と履歴の key を分けた理由、1 日の終わりの上に開く記録の扱い、違反の瞬間の画面（shots/<key>.jpg）とリプレイで見る（直近 24 秒の録画）（② 02-4）、Web と違う所と理由。
tags: [traffic-law, testing, logging]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:api-review-script-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:review-captures-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:desktop-temp-home-load-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:drive-tests-merge-b2", at: 2026-12-23T00:00:00Z }
  - { by: "process:drive-tests-02-4-shots-replay-mutation", at: 2026-12-23T03:40:00Z }
  - { by: "process:api-review-script-02-4", at: 2026-12-23T03:40:00Z }
  - { by: "process:serve-window-shot-and-replay-captures-02-4", at: 2026-12-23T03:43:00Z }
  - { by: "process:drive-tests-02-4-recording-cadence-mutation", at: 2026-12-23T05:40:00Z }
  - { by: "process:serve-window-violation-shot-darkroom-17-1", at: 2026-12-25T07:52:00Z }
sources:
  - { resource: src/game/violationReview.ts }
  - { resource: src/game/violationStore.ts }
  - { resource: src/game/drivingTips.ts }
  - { resource: src/game/traffic.ts }
  - { resource: src/i18n/law.ts }
  - { resource: src/i18n/ja.ts }
  - { resource: src/main.ts }
  - { resource: src/world/regulations.ts }
  - { resource: src/style.css }
  - { resource: index.html }
  - { resource: native/RecordRules.cmake }
  - { resource: native/WordingRules.cmake }
  - { resource: native/src/Violations.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/src/Overlay.cpp }
  - { resource: native/src/Platform.cpp }
  - { resource: native/src/Automation.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/review.jsonl }
  - { resource: src/game/darkroom.ts }
  - { resource: native/src/Render.cpp }
  - { resource: native/src/Images.cpp }
  - { resource: native/src/Photo.cpp }
---

# Mac 版の違反の記録と運転のアドバイス（履歴の保存・記録の画面・違反の瞬間の画面とリプレイ）

項目 ② の 3 つ目のバッチ（02-3）。[行政処分と 1 日の終わり](mac-licence-sanctions.md)（02-2）の次。違反の瞬間の画面とリプレイは 02-4、切符の様式は 02-5 で足す。

## 値と文言の出どころ

- native/RecordRules.cmake が violationStore.ts の `KEEP`（500）と `SAVE_INTERVAL_MS`（2000）を、i18n/law.ts の `WEEKDAYS`（日〜土）を、drivingTips.ts の `TIPS`（33 行、各キーの文は ja.ts の tips.*）と `tips.default` を読む。どれも読めた数を元の書き方と照合する（TIPS は読めた行の数 = 本体の行の数、20 行未満なら FATAL_ERROR、曜日は UTF-8 で 21 バイト = 漢字 7 文字）。CMake の正規表現には `{n}` が無く、文字列の長さはバイトで数えることに注意。
- 保存の間隔 2000 は main.ts の `setInterval(…, 2000)` の式の中にあったので、violationStore.ts に `SAVE_INTERVAL_MS` として括り出し、main.ts もそれを使うようにした（値は同じ）。
- traffic.ts の `Detector` と `ViolationStatus` は、はじめ RecordRules.cmake で `record::Detector`・`record::Status` に読んでいた。③ B2（検挙の台帳）が `Ticket::Status`（uncaught・caught・notice）と `Ticket::Detector`（none・spot・patrol・accident・parking）を先に main へ入れたので、main と合わせる時に record:: の方を消し、台帳の型と `statusName`・`detectorName` だけを使う形にした。理由: 同じ状態を 2 つの型で持つと、③ の B3 以降が台帳を動かした時に記録の方がずれる。Web の 7 つの検挙者のうち officer・orbis・orbisPortable・sns は Mac にまだ無く、spot は Mac だけのもの（[警察](mac-police.md) の B2）。保存に Mac の型に無い検挙者や状態があれば、その行は読めない行として扱う（下の「流れ」の 3）。台帳より前の 02-3 のビルドが保存した `by` の無い検挙は、その時の挙動どおり spot として読む（Web の `v.by ?? "accident"` に倣うと、事故でない記録が「事故の処理」と出るため）。
- 状態の行（violationReview.ts statusText）も台帳の `statusText`（Driving.cpp、文言は PursuitRules.cmake の review._）だけを使う。02-3 の `statusLine` と、WordingRules.cmake の review.caught・notice・uncaught・review.by._ は消した。
- 文言は WordingRules.cmake に review.* の残り、`violation.points`、`fine.criminal`・`fine.amount`、`dialog.reviewSummary`・`dialog.reviewSummaryEarlier`、`dayEnd.advice`・`dayEnd.clean`、`hud.reviewOpen` を足した。

## 流れ

1. `Game::commit`（計上。台帳に未検挙で入る）で Ticket に記録の項目を入れる: `key`（`savedAt` を 15 桁・台帳の `id` を 4 桁にゼロ埋め）、`session`（`Trace::id()`）、`clock`（`Game::moment()` から `M/D(曜) HH:MM`）、`place`（町名と道路名）、`lat`・`lon`、`limit` と `limitPosted`（`Road::posted`、計画の `Road.limitPosted` は既にあった `posted` で足りた）。速度超過の切符は判定に使った道の `limit` と `posted` を持って来て、それを記録に入れる。ほかの切符は HUD の `Game::limit`・`posted` を写す。HUD の値は 0.155 秒ごとにしか更新されないので、道が変わった直後の速度超過では、判定に使った制限とずれうるため。`status` と `by` は台帳のもの: `book`・`enter` が計上の直後に `cite` し、接触の事故（`reportContact`）で accident、放置駐車の出頭・放置違反金で parking、ほかは spot（現認）の検挙になる。点数と反則金は `cite` でだけ加わる。
   - 台帳の `id`（整数、走行ごとに 1 から、ログの `ticketId`）と履歴の `key`（文字列）を分けた。Web では文字列の `id` 1 つが台帳もログも履歴も指すが、Mac の台帳は ③ B2 で整数の id を選び、履歴は起動をまたぐので走行ごとに 1 へ戻る整数では指せないため。key の通し番号は台帳の id と同じ数にした（どちらも計上ごとに 1 つ増え、Web の `recordCount` 1 つに当たる）ので、02-3 の `recordSerial` は消した。
   - 保存の `id` は Web の形のまま key を書き、台帳の id は保存しない（読んだ記録は id 0 で、`Game::ticket` は見つけない）。`absorbedBy` は台帳では吸収した記録の id、保存では Web と同じくその記録の key を書く（`ViolationStore::save` が引き当てる）。前の起動の記録は読んだ key を `absorbedByKey` に持ち、そのまま書き戻す。
   - API の `lastTicket` は `id`（整数）と `key`（文字列）を別の名前で出す。`review.records[]` は前の起動の記録に台帳の id が無いので `key` だけを出す。
2. 翌日へ（`Game::nextDay`）は今日の切符を捨てずに `Game::history` の後ろへ移す。
3. デスクトップは起動時に `Game::loadHistory` で violations.json を読む。記録が増えたか、台帳が記録の状態を変えたか（`cite`・`noticeTicket`・`toCriminal`・`absorb`）、日が変わった後（`historyDirty`）は、2 秒ごと・窓が前面でなくなった時・終了時に `Game::keepHistory` で書く。中身は新しい方から 500 件で、tmp → rename で書く。Platform.cpp に残したのは、この 2 つの関数の呼び出しだけ。dirty かどうかの判断と保存は Game 側にあるので、drive-tests から同じ道を通せる。
   - 読めない行（表に無い kind・status・by、型違い）は表示しない。ただし生の JSON のまま `Game::historyUnread` に持ち、保存の時に `savedAt` の順で書き戻す（`savedAt` が数値でなければ先頭）。500 件の切り詰めの外に置くが、このビルドが読めない行を増やすことは無いので、膨らまない。
   - ファイル全体が読めない時（version 違い・JSON の破損）は、`violations.json.unreadable-<ms>` へ rename してから空で始める（ログ `violations_unreadable` の `movedTo`）。rename できなければ、その起動では書かない（`Game::historyBlocked`）。退避したファイルは、それを読めるビルドに戻っても自動では戻らない（バイト列は残るので、手で戻せる）。
   - 理由: 後の形式（version 2）や新しい違反の種類の記録を、古いビルドの次の保存が消さないようにするため。この機械では複数のワークツリーのビルドが同じ `~/Library/Application Support/dev.kexi.tokyo-open-drive` を使うので、法令の種類が少ない古いブランチのビルドで違反を 1 件出すだけで起こりうる。Web の IndexedDB は、kind で記録を落とさない。
4. 違反の記録（`Screen::Review`）は走行記録と 1 日の終わりの「違反の記録を見る」（`Action::Review`、API の `review`）で開く。開いた画面を `Game::reviewFrom` に覚え、戻るでそこへ戻る（`previous` は道路・一時停止・タイトルしか覚えないため）。
5. 1 日の終わりに「運転のアドバイス」（`adviceFor(今日の切符)`、無ければ dayEnd.clean）と「違反の記録を見る」を足した。

## API の再生一致のための決め

`just test-mac` の schema-api は drive.jsonl を流した応答と `--replay` の応答の `state` を JSON として比べる。drive.jsonl は違反を出すので、`lastTicket.key` に実時刻のミリ秒を入れると必ず落ちる。そこで `savedAt` の時刻源を分けた: デスクトップ（`Game::realClock`）は実時刻、API とテストはゲームの日時（その日の JST の 0 時 + 時刻）+ 走行の秒数。`session` は再生で必ず変わるので `state` には出さない（保存のファイルと「前の起動」の数え分けにだけ使う）。

## 1 日の終わりの上の記録

Web は #day-end（modal）の上に #violations（modal）を重ねる。Mac で同じにするため:

- 1 日の終わりのゲート（NextDay・Course 以外を捨てる）に Review を通した。
- 1 日の終わりから開いた記録では、戻る・一時停止（どちらも 1 日の終わりへ戻る）と ↑↓ 以外を捨てる。ヘルプや移動を `pauseAt` で開くと、`previous`（タイトルか道路）へ抜けて処分が執行されないまま残るため。`openLink` も busy にする（`Game::dayEndOpen()`）。
- 記録から戻っても `dayEndAt` は立て直さず、`pending` と講習は保ったまま。`day_end_drawn` も出し直さない（同じ 1 日の終わりで、新しく開いたのではない）。

## 違反の瞬間の画面とリプレイ（② 02-4）

- 大きさと品質は violationReview.ts に括り出した `SHOT_WIDTH`・`SHOT_HEIGHT`・`SHOT_QUALITY`（480・270・0.7）を、再生の前置きは `REPLAY_LEAD_MS`（6000）を RecordRules.cmake で読む。main.ts の `darkroom.grab(…, 480, 270, 0.7)` と `r.at - 6000` は値を変えずにこの名前を使うようにした。
- 計上（`Game::commit`）が記録の鍵を `Game::shotsDue` に積み、デスクトップ（Platform.cpp）は次に見せるフレームを `keepShots`（Render.cpp）で HUD なしでもう 1 回描いて読み戻す。480 × 270 への引き伸ばし・JPEG 化・`shots/<key>.jpg` への書き込みは、スクリーンショットと同じ別スレッドの `Darkroom`（Photo.cpp、⑰ 17-1）が行い、書き終えた記録に `tellPicture` が印（`Game::keptShot`）を付ける。はじめは描画ループの中で全部行っていた。API（`--serve --window`）だけは、`state` の `snapshot` が書き終わりの時期で変わらないよう、その場で書き終わりを待つ。同じフレームで計上した記録は 1 枚を写す（main.ts の pendingShots と同じ）。Web も 3D のキャンバスだけを drawImage で 480 × 270 に引き伸ばす（darkroom.ts）。読み込み画面の間は撮らない。失敗はログ `screen_grab_failed` を出して「画面なし」のまま。追加の描画はレンズフレアの読みを動かさない（`flareSettle` 0）。生の読みで上書きすると、次に見せるフレームでフレアの 0.08 秒のなじませが飛ぶため。
- 記録に絵があるかは保存せず、起動時に `shots/<key>.jpg` があるかで決める。同じフォルダを使う古いビルドが項目を落として書き直しても、絵を書いた直後に落ちて保存が無くても、取りこぼさないため。KEEP を超えて落とす記録は絵も消す。読めない行（別のビルドの記録）の絵は消さず、フォルダの掃除もしない。
- API とスモークテストは撮らない（置き場所が空）。撮れば `state` の `snapshot` が再生で変わるため。窓のある `--serve --window` だけは、その回の出力フォルダの shots に撮る（目で確かめるため。プレイヤーのフォルダには書かない）。
- 違反の記録のカードは 240 × 135 の枠に絵を描き（Overlay の ShotPictures が鍵ごとに最大 8 枚を保持。読めない絵は「画面なし」で覚え、毎フレーム読み直さない）、その下に「リプレイで見る」を置く。
- 再生できるのは、この起動の記録で、記録の秒が録画の最初の枠の clock 以上・最後の枠の clock + 0.1 秒以下のとき（main.ts の `recorder.start ≤ r.at ≤ recorder.end`）。再生は記録の 6 秒前か録画の先頭の遅い方の枠から（`Game::replayFrame`。clock で探す。録画は一時停止の間は止まるので、枠の番号からの計算にしない）。戻るは道路へ。
- 1 日の終わりの上で開いた記録と、タイトルから開いた記録（`onTitle()`。タイトルへは録画を消さない）では再生を出さない。前者は道路へ戻ると処分が執行されないまま残り、後者は開始せずに道路へ出てしまうため。`openReview` は `pauseAt` と同じく、道路・一時停止・タイトルから開いた時に `previous` をその画面にする。API の `review` で道路やタイトルから直接開くと、`previous` が前のページのまま残り、タイトルで再生を出したり、道路の直前の記録で出さなかったりしたため（レビューで見つかり、drive-tests と review.jsonl に直接開く 2 経路を足した）。タイトルから開いた時は、録画に残っていても「記録が残っていません」を出さない（1 日の終わりの上と同じく何も出さない）。キーの 5（`Action::Replay`）をタイトルで押した時の同じ穴は 02-4 より前からあり、今回は直していない。翌日へは録画を空にする。タイトルから開いた記録で前日の分を再生すると、戻るで開始せずに道路へ出てしまうため（デスクトップでは新しい日の City を作るので、前日の枠はどのみち描けない）。
- API は `action` の `replayRecord`（`index` は 違反の記録 の全件の中の番号。無い・範囲外は `unknown_record`）。`state.review.records[]` に `snapshot` と `replayable`。

## Web と違う所と理由

| 所                           | Web                                                                                   | Mac                                                                                                                        | 理由                                                                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 保存先                       | ブラウザの IndexedDB（記録ごとに画面の JPEG を data URL で）                          | drive.json の隣の violations.json（1 つの JSON）と、画面の絵は shots/<key>.jpg                                             | Mac にブラウザの保存先は無い。絵を JSON に入れると 2 秒ごとの書き直しが絵の分だけ重くなる（02-4）                                                                                                     |
| 書く時機                     | 2 秒ごとに変わった記録だけ（ViolationSync の署名）                                    | 増えたか、台帳が状態を変えたか（cite・notice・toCriminal・absorb）、日が変わった後、2 秒ごとに全件（500 件まで）を書き直す | 1 ファイルなので差分にできない。書くのは計上の後と台帳が状態を変えた後だけなので重くない（数 ms）                                                                                                     |
| 記録の時刻（`savedAt`）      | 実時刻                                                                                | デスクトップは実時刻、API はゲームの日時                                                                                   | 上の「再生一致」。key（Web の `id`）の形と並び順は同じ                                                                                                                                                |
| 日時の文字                   | `M/D(曜・祝) HH:MM`（ゲームの時計）                                                   | `M/D(曜) HH:MM`（`Game::moment()`）                                                                                        | native に祝日の表が無い（City.hpp の規制の曜日も同じ）                                                                                                                                                |
| 場所                         | 区・町名と近くの交差点名（`（…交差点付近）`）                                         | 町名と道路名                                                                                                               | Mac の街に交差点名の表（Web の `junctionNames`）が無い。計画どおり道路名で代えた                                                                                                                      |
| 状態の行                     | `by` が無ければ「検挙（事故の処理）」（`v.by ?? "accident"`）                         | 台帳の `statusText`。巡回車の無い現認は「検挙（現認）」                                                                    | 02-3 でははじめ `by` の無い検挙を「検挙」だけにしたが、③ B2 の台帳が検挙者 spot を持つようになったので、その文に合わせた                                                                              |
| 読めない記録                 | IndexedDB は kind に関係なく全件を持ち続ける                                          | 表示しないが、生の JSON のまま次の保存で書き戻す。ファイル全体が読めなければ `.unreadable-<ms>` へ退避                     | 1 ファイルを書き直す形なので、読めない分を持っておかないと消える（上の「流れ」の 3）                                                                                                                  |
| 区域の制限（ゾーン 30 など） | `limitKind` は `zone`。`speedText` は sign 以外を「法定速度」と書く                   | 「規制速度」と書き、`limitKind` は `sign` で保存する                                                                       | Mac は区域の中の道も `Road::posted` を立てる（City.cpp）。法的には区域規制も規制速度なので Mac の読みの方が正しい。Web の文を直すかどうかは利用者の判断として申し送る                                 |
| 放置駐車の出頭の記録         | 汎用の book() を通る。パトカーに見られていなければ未検挙                              | 「検挙（駐車監視員）」（`by` parking）                                                                                     | Mac にはまだ見る巡回車が無い（③ B4 まで）。出頭は監視員が見つけた結果なので、見つけた者を書いた                                                                                                       |
| 放置違反金の記録             | `by` parking。ただし id も context も無いので保存されず、日時・場所・速度の行も出ない | `enter()` を通すので、key・日時・場所付きで violations.json に残る                                                         | Mac は切符をすべて同じ `enter()` で計上する。記録を分けて保存しない理由が無い                                                                                                                         |
| 開いた時の位置               | 一覧の先頭（最も古い記録）から見える。scrollTop の指定は無い                          | 最後のページ（最新の 2 件）から開く                                                                                        | Mac は 2 件ずつのページで送る。先頭から開くと、今日の分が前の起動の分の下に埋もれる                                                                                                                   |
| 「今回 N 件」                | このページの読み込み（セッション）の記録の数、反則金などはセッションの合計            | この起動の記録（`session` が今の `Trace::id()`）の数。違反点数と反則金などは保存された累計（`record`）                     | Mac の点数・反則金は前から保存の累計。セッションだけの反則金の合計は持っていない                                                                                                                      |
| 1 日の終わりのアドバイス     | 全部を並べ、ダイアログが縦に伸びてスクロールする                                      | 画面に入る件数だけ描く（最初の 1 件は必ず）。API の `state.advice` は全部                                                  | HUD の画面はスクロールしない。停止＋講習のある日でも 1100 × 860 に収まる（drive-tests で全種類の違反の日を確かめる）。読みやすさのため 1 日の終わりの幅を 660 から 760 に広げた                       |
| AI 指導員                    | オンデバイス AI があれば指導員の一言を足す                                            | 無し                                                                                                                       | Mac にオンデバイス LLM の経路が無い（計画で外した）                                                                                                                                                   |
| リプレイで見る               | 記録ごとのボタン。直近 5 分の録画か、記録ごとに切り出した前後 5 秒のクリップを再生    | 直近 24 秒の録画にある記録だけ。無い記録は初めから「記録が残っていません（直近 24 秒のみ）」                               | Mac の録画は 10 Hz × 240 枠（12 tick ごと、下の訂正）。5 分化とクリップは ② の別バッチ（決定）。押す前から分かるので先に出す。文の「24 秒」は Game::replayFrames から作り、ja.ts の「5 分」は使わない |
| 撮影の失敗のログ             | `screen_grab_failed` の項目は `error`                                                 | 同じ名前で、項目は `reason`                                                                                                | Mac のほかの `*_failed`（`photo_failed` など）が `reason` で揃っており、ログのスキーマは名前ごとに 1 つの形なので、Mac の慣わしに合わせた                                                             |
| 閉じるボタン                 | 「閉じる」                                                                            | 「戻る ESC」                                                                                                               | Mac のほかの画面（走行記録・出典）と同じ見出しの部品を使う                                                                                                                                            |

## 確かめたこと

- 02-4（違反の瞬間の画面とリプレイ）:
  - drive-tests の checkViolationMoment: 左が赤・右が青の 480 × 270 を品質 0.7 で書いて読み戻し、寸法と色が合い、品質 1 より小さい。1920 × 1080 を 480 × 270 へ引き伸ばす。置き場所が無ければ撮影を頼まない。計上で `shotsDue` に鍵が積まれる。直前の記録は replayable で、再生の枠が記録の 6 秒前の最初の枠。別の起動の記録は不可、録画の先頭より前からは始めない。`ReplayRecord` で Replay・その枠、戻るで道路。1 日の終わりの上とタイトルから開いた記録では出さず押しても開かない（タイトルの方は外すと落ちることを確かめた）。走行記録を経ずに直接開く 2 経路も確かめる: タイトルから直接開いた記録は出さず戻るでタイトルへ、タイトルでページを開いた後の道路から直接開いた記録は出して Replay へ（`openReview` の `previous` の更新を外すと両方とも落ちることを確かめた）。翌日へで録画が空。30 秒走ると不可で押しても開かない。文は「記録が残っていません（直近 24 秒のみ）」。KEEP を超えた記録の絵が消え、ほかの絵（別のビルドの分も）は残る。起動時にファイルのある記録だけ snapshot。カードの枠に絵の赤が出て、snapshot を外すと出ない（描画を外すと落ちることを一度確かめた）。
  - api-review（review.jsonl）: 翌日の記録は snapshot false・replayable false、タイトルでページを開いた後の道路から直接開いた記録は replayable、新しい携帯電話の違反は replayable、`replayRecord` index 2 で replay、戻るで road、タイトルから直接開くと false で押しても review のまま・戻るで title、30 秒後は false で押しても review のまま。
  - 訂正（② 02-4 のレビュー）: 録画の間隔ははじめ float の残り時間（`historyTime = 0.1f` から 1/120 を引く）で数えていて、12 回引いても正の端数が残るので、実際は 13 tick ごと（9.2 Hz、240 枠で約 26 秒）だった。カードの「直近 24 秒」と合わず、再生も実時間より約 8% 速かった。また `replayable` の上限（最後の枠 + 0.1 秒）が、最後の枠のちょうど 12 tick 後に計上した記録を float の丸めで外し、tick を進めずに開くと「記録が残っていません」になった（全 tick の約 1.6%。携帯電話の違反 → 携帯のページの走行記録 → 違反の記録で踏める）。間隔を tick の数（`frequency / replayHz` = 12）で数えるようにし（`Game::historyTicks`、録画を空にする時に 0 へ戻す）、上限は最後の枠から 12 tick（間の最大 11 tick に 1 tick の余裕）にした。
  - drive-tests（訂正で追加）: 60 秒の全 tick で、その時の `seconds` の記録が replayable で再生の枠がある（13 tick 間隔と元の上限に戻すと落ちることを確かめた）。30 秒走った録画が 240 枠ちょうどで、枠の間が全て 0.1 秒（間隔を 13 tick にすると落ちることを確かめた）。録画の 2 枠の間の 13 通りの位置（0〜12 tick）で携帯電話の違反を計上し、tick を進めずに違反の記録を開くと replayable で `ReplayRecord` が Replay を開く。その記録は 23.5 秒後も replayable で 24.5 秒後は不可。`keptShot` が今日の記録と、翌日へで history に移った記録の両方に snapshot を立てる。
  - `--serve --window` で 2 件の違反 → 記録を撮って目で見た: 2 枚の絵が違反の瞬間の後ろからの視点で、HUD・判子が写っていない。`replayRecord` で再生が始まり、範囲外の番号は `unknown_record`。

- drive-tests の checkRecords: `recordClock`（12/19(土) 13:00 と 07:30 のゼロ埋め）、`recordKey`、`momentMs`、携帯電話 2 回で key が 0001→0002 と増え（台帳の id 1・2 と同じ）、caught・`by` spot・ゲームの日時の savedAt、翌日へで履歴へ移り次の日の分が後ろに続く、速度の 3 つの文、状態の行（事故の処理・現認。未検挙と後日の通知は Pursuit.cpp の checkLedger）、条文の行（0 円・罰金）、`tipFor`（そのまま・末尾の数字を落とす・表に無い seatBelt は既定）、`adviceFor`（多い順・同数は先の順）、台帳が保存の後に記録を変えた時（cite で caught と検挙者、noticeTicket で notice、toCriminal の procedure、absorb の absorbedBy）も historyDirty が立って書かれること、Web の刑事の `fine: null` を criminal・反則金 0 と読むこと、key の形（15 桁・`-`・4 桁以上）でない id の行を読めない行に回すこと（API の `review.records[].key` の pattern と合わせるため）、保存と読み戻しで全項目が一致（状態は caught・notice・uncaught の 3 つ。台帳の id は戻らず 0、`absorbedBy` は吸収した記録の key になり、次の保存でもそのまま）、501 件で最古が落ちる、未知の kind と型違いの 2 件だけ落ちて残りを読む、壊れた JSON は空で例外にならず `violations_unreadable`、置き場所が空なら何も書かない、書けない場所は `violations_save_failed` で続く（デスクトップでしか出ない `violations_*` と `review_drawn` はここでログのスキーマに通す。読めなかった件数の項目ははじめ `skipped` にしたが、電柱のログの同名のオブジェクトと重なってスキーマが上書きされていたので `skippedRecords` にした）、開いたら最後のページ・↑↓で 1 件・戻るで走行記録、1 日の終わりの上でヘルプ・移動・タイトル・翌日へ・設定・リンクが効かず戻ると処分が保留のまま、`review_drawn` は 1 回・`day_end_drawn` は出し直さない、全種類の違反と停止の日でボタンが画面に収まる。Collisions.cpp で接触の切符が `by` accident・台帳の id と key 付きで履歴に移ること。
- api-review（review.jsonl）: ベルトと携帯電話の 2 件 → 走行記録 → 記録（total 2・earlier 0・first 0・2 件目 3 点 caught・by spot・key・日時 6/15(月) 13:00）→ 戻るで走行記録 → 1 日の終わりのアドバイス 2 件（ベルトは TIPS に無いので既定の文、次に携帯電話）→ 記録 → ヘルプが効かない → 戻るで 1 日の終わり → 翌日 → 記録に前日の 2 件。応答とログをスキーマで検査した。
- drive-tests（レビュー対応で追加）:
  - `Game::loadHistory`・`keepHistory` を通す。読み込んだ直後は書かない（ファイルの mtime が変わらない）。計上の後に書き、書くと旗が下りる。表に無い kind と型違いの 2 行は、元のとおりファイルに残る（`violations_saved` の `unreadableRecords` 2）。
  - 1 回目の Game で計上・保存した記録を、session を別の起動のものに書き換えてから 2 回目の Game で読む。`records()` に入り、`fromEarlierRuns` が 1 になり、2 回目は何も書かない。
  - version 2 のファイルと壊れた JSON は、元のバイト列のまま `.unreadable-<ms>` へ退避する。そのログ `movedTo` もスキーマで検査する。書き込みを禁じたフォルダで退避できない時は、計上しても上書きしない。
  - Physics.cpp で、速度超過の切符が判定した道の制限を持つことを、標識の無い道（法定）と有る道（規制）で確かめた。
- デスクトップを一時フォルダの HOME で起動した（`HOME=<一時フォルダ> out/drive --offline`）。種として 2 行を置いた: 別の起動の記録 1 件と、表に無い kind の行 1 件。
  - ログ `violations_loaded` は records 1・skippedRecords 1 で、スキーマを通った（kill で止めたので session_end が無いことだけが不一致）。
  - 25 秒動かしても violations.json は書かれなかった（dirty でないので 2 秒ごとの保存が書かない）。
  - 実の `~/Library/Application Support/dev.kexi.tokyo-open-drive/drive.json` の mtime は前後で変わらず、violations.json も作られなかった。
- まだ確かめていないこと（手での確認）:
  - デスクトップで違反を出して保存し、再起動して前回の分が出ること。この Mac では、合成のキー入力にアクセシビリティの許可が無い（System Events の `UI elements enabled` が false）ため、違反を出せなかった。
  - 終了時の保存。アプリにシグナルの処理が無いので、外から正常に終了させられない。
  - 保存と読み込みの中身は、上の drive-tests が Game の同じ関数で確かめている。
- カードの見た目は style.css に合わせた。画面の枠は 240 × 135（はじめ 256 × 144 で、コメントの計算も誤っていた）。見出しは HUD の赤 `0xff6858`（Web の #ff8a8a とは少し違う。Canvas.hpp の HUD の色に揃え、新しい色は足していない）、状態の行は淡色（Web の .sub）。寸法と色は style.css から読まず C++ に書いている（未解決。cmake で読む表にするのは後回し）。
- 撮影（1920 × 1080）で、記録の 2 枚、0 件、走行記録のボタン、1 日の終わりのアドバイス、停止＋講習＋アドバイスの 1 日の終わり（はじめ講習のボタンと見出しが重なっていたので間隔を直した）、1 日の終わりから開いた記録を目で確かめた。
