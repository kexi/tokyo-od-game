---
type: Reference
title: Mac 版の違反の記録と運転のアドバイス（履歴の保存・記録の画面）
description: Web 版の違反の記録（violationReview.ts・violationStore.ts・main.ts openReview）と運転のヒント（drivingTips.ts）を Mac 版に移した記録（② 02-3）。Ticket に記録の項目（id・状態・検挙者・日時・場所・制限速度）を足し、drive.json の隣の violations.json に 500 件まで保存する。表は RecordRules.cmake、文言は WordingRules.cmake で TS から読む。API の再生一致のため id の時刻をゲームの日時にしたこと、1 日の終わりの上に開く記録の扱い、Web と違う所と理由。
tags: [traffic-law, testing, logging]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:api-review-script-02-3", at: 2026-12-23T00:00:00Z }
  - { by: "process:review-captures-02-3", at: 2026-12-23T00:00:00Z }
sources:
  - { resource: src/game/violationReview.ts }
  - { resource: src/game/violationStore.ts }
  - { resource: src/game/drivingTips.ts }
  - { resource: src/game/traffic.ts }
  - { resource: src/i18n/law.ts }
  - { resource: src/i18n/ja.ts }
  - { resource: src/main.ts }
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
---

# Mac 版の違反の記録と運転のアドバイス（履歴の保存・記録の画面）

項目 ② の 3 つ目のバッチ（02-3）。[行政処分と 1 日の終わり](mac-licence-sanctions.md)（02-2）の次。違反の瞬間の画面とリプレイは 02-4、切符の様式は 02-5 で足す。

## 値と文言の出どころ

- native/RecordRules.cmake が traffic.ts の `Detector`（7 値）と `ViolationStatus`（3 値）を、violationStore.ts の `KEEP`（500）と `SAVE_INTERVAL_MS`（2000）を、i18n/law.ts の `WEEKDAYS`（日〜土）を、drivingTips.ts の `TIPS`（33 行、各キーの文は ja.ts の tips.*）と `tips.default` を読む。どれも読めた数を元の書き方と照合する（型は `"…"` の数 = `|` の数 + 1、TIPS は読めた行の数 = 本体の行の数、20 行未満なら FATAL_ERROR、曜日は UTF-8 で 21 バイト = 漢字 7 文字）。CMake の正規表現には `{n}` が無く、文字列の長さはバイトで数えることに注意。
- 保存の間隔 2000 は main.ts の `setInterval(…, 2000)` の式の中にあったので、violationStore.ts に `SAVE_INTERVAL_MS` として括り出し、main.ts もそれを使うようにした（値は同じ）。
- 文言は WordingRules.cmake に review.*、`violation.points`、`fine.criminal`・`fine.amount`、`dialog.reviewSummary`・`dialog.reviewSummaryEarlier`、`dayEnd.advice`・`dayEnd.clean`、`hud.reviewOpen` を足した。

## 流れ

1. `Game::enter`（計上）で Ticket に記録の項目を入れる: `id`（`savedAt` を 15 桁・通し番号を 4 桁にゼロ埋め）、`session`（`Trace::id()`）、`status`（caught）、`clock`（`Game::moment()` から `M/D(曜) HH:MM`）、`place`（町名と道路名）、`lat`・`lon`、`limit` と `limitPosted`（`Road::posted`、計画の `Road.limitPosted` は既にあった `posted` で足りた）。`by` は接触の事故（`reportContact`）で accident、放置駐車の出頭・放置違反金で parking、ほかは無し。
2. 翌日へ（`Game::nextDay`）は今日の切符を捨てずに `Game::history` の後ろへ移す。
3. デスクトップは起動時に `ViolationStore::load` で violations.json を読み、記録が増えたか日が変わった後（`historyDirty`）、2 秒ごと・窓が前面でなくなった時・終了時に `ViolationStore::save` で新しい方から 500 件を tmp → rename で書く。
4. 違反の記録（`Screen::Review`）は走行記録と 1 日の終わりの「違反の記録を見る」（`Action::Review`、API の `review`）で開く。開いた画面を `Game::reviewFrom` に覚え、戻るでそこへ戻る（`previous` は道路・一時停止・タイトルしか覚えないため）。
5. 1 日の終わりに「運転のアドバイス」（`adviceFor(今日の切符)`、無ければ dayEnd.clean）と「違反の記録を見る」を足した。

## API の再生一致のための決め

`just test-mac` の schema-api は drive.jsonl を流した応答と `--replay` の応答の `state` を JSON として比べる。drive.jsonl は違反を出すので、`lastTicket.id` に実時刻のミリ秒を入れると必ず落ちる。そこで `savedAt` の時刻源を分けた: デスクトップ（`Game::realClock`）は実時刻、API とテストはゲームの日時（その日の JST の 0 時 + 時刻）+ 走行の秒数。`session` は再生で必ず変わるので `state` には出さない（保存のファイルと「前の起動」の数え分けにだけ使う）。

## 1 日の終わりの上の記録

Web は #day-end（modal）の上に #violations（modal）を重ねる。Mac で同じにするため:

- 1 日の終わりのゲート（NextDay・Course 以外を捨てる）に Review を通した。
- 1 日の終わりから開いた記録では、戻る・一時停止（どちらも 1 日の終わりへ戻る）と ↑↓ 以外を捨てる。ヘルプや移動を `pauseAt` で開くと、`previous`（タイトルか道路）へ抜けて処分が執行されないまま残るため。`openLink` も busy にする（`Game::dayEndOpen()`）。
- 記録から戻っても `dayEndAt` は立て直さず、`pending` と講習は保ったまま。`day_end_drawn` も出し直さない（同じ 1 日の終わりで、新しく開いたのではない）。

## Web と違う所と理由

| 所                       | Web                                                                        | Mac                                                                                                    | 理由                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 保存先                   | ブラウザの IndexedDB（記録ごとに画面の JPEG）                              | drive.json の隣の violations.json（1 つの JSON）                                                       | Mac にブラウザの保存先は無い。画面の絵はまだ無い（02-4）ので 1 ファイルで足りる                                                                                                 |
| 書く時機                 | 2 秒ごとに変わった記録だけ（ViolationSync の署名）                         | 増えたか日が変わった後、2 秒ごとに全件（500 件まで）を書き直す                                         | 1 ファイルなので差分にできない。書くのは計上の後の 1 回だけなので重くない（数 ms）。③ が状態を後から変えるようになったら、その時に dirty を立てる                               |
| 記録の時刻（`savedAt`）  | 実時刻                                                                     | デスクトップは実時刻、API はゲームの日時                                                               | 上の「再生一致」。`id` の形と並び順は同じ                                                                                                                                       |
| 日時の文字               | `M/D(曜・祝) HH:MM`（ゲームの時計）                                        | `M/D(曜) HH:MM`（`Game::moment()`）                                                                    | native に祝日の表が無い（City.hpp の規制の曜日も同じ）                                                                                                                          |
| 場所                     | 区・町名と近くの交差点名（`（…交差点付近）`）                              | 町名と道路名                                                                                           | Mac の街に交差点名の表（Web の `junctionNames`）が無い。計画どおり道路名で代えた                                                                                                |
| 状態の行                 | `by` が無ければ「検挙（事故の処理）」（`v.by ?? "accident"`）              | `by` が無い検挙は「検挙」（review.caught の「（」の前）                                                | Web では検挙された記録はいつも `by` を持つ。Mac は誰も見ていない違反も即時に検挙として数える（③ B2 まで）ので、事故と書くと誤り                                                 |
| 「今回 N 件」            | このページの読み込み（セッション）の記録の数、反則金などはセッションの合計 | この起動の記録（`session` が今の `Trace::id()`）の数。違反点数と反則金などは保存された累計（`record`） | Mac の点数・反則金は前から保存の累計。セッションだけの反則金の合計は持っていない                                                                                                |
| 1 日の終わりのアドバイス | 全部を並べ、ダイアログが縦に伸びてスクロールする                           | 画面に入る件数だけ描く（最初の 1 件は必ず）。API の `state.advice` は全部                              | HUD の画面はスクロールしない。停止＋講習のある日でも 1100 × 860 に収まる（drive-tests で全種類の違反の日を確かめる）。読みやすさのため 1 日の終わりの幅を 660 から 760 に広げた |
| AI 指導員                | オンデバイス AI があれば指導員の一言を足す                                 | 無し                                                                                                   | Mac にオンデバイス LLM の経路が無い（計画で外した）                                                                                                                             |
| リプレイで見る           | 記録ごとのボタン                                                           | 無し（02-4）                                                                                           | 違反ごとのクリップは 02-4 で移す                                                                                                                                                |
| 閉じるボタン             | 「閉じる」                                                                 | 「戻る ESC」                                                                                           | Mac のほかの画面（走行記録・出典）と同じ見出しの部品を使う                                                                                                                      |

## 確かめたこと

- drive-tests の checkRecords: `recordClock`（12/19(土) 13:00 と 07:30 のゼロ埋め）、`recordId`、`momentMs`、携帯電話 2 回で id が 0001→0002 と増え、caught・`by` 無し・ゲームの日時の savedAt、翌日へで履歴へ移り次の日の分が後ろに続く、速度の 3 つの文、状態の行（事故の処理・検挙・未検挙）、条文の行（0 円・罰金）、`tipFor`（そのまま・末尾の数字を落とす・表に無い seatBelt は既定）、`adviceFor`（多い順・同数は先の順）、保存と読み戻しで全項目が一致、501 件で最古が落ちる、未知の kind と型違いの 2 件だけ落ちて残りを読む、壊れた JSON は空で例外にならず `violations_unreadable`、置き場所が空なら何も書かない、書けない場所は `violations_save_failed` で続く（デスクトップでしか出ない `violations_*` と `review_drawn` はここでログのスキーマに通す。読めなかった件数の項目ははじめ `skipped` にしたが、電柱のログの同名のオブジェクトと重なってスキーマが上書きされていたので `skippedRecords` にした）、開いたら最後のページ・↑↓で 1 件・戻るで走行記録、1 日の終わりの上でヘルプ・移動・タイトル・翌日へ・設定・リンクが効かず戻ると処分が保留のまま、`review_drawn` は 1 回・`day_end_drawn` は出し直さない、全種類の違反と停止の日でボタンが画面に収まる。Collisions.cpp で接触の切符が `by` accident で履歴に移ること。
- api-review（review.jsonl）: ベルトと携帯電話の 2 件 → 走行記録 → 記録（total 2・earlier 0・first 0・2 件目 3 点 caught・by null・日時 6/15(月) 13:00）→ 戻るで走行記録 → 1 日の終わりのアドバイス 2 件（ベルトは TIPS に無いので既定の文、次に携帯電話）→ 記録 → ヘルプが効かない → 戻るで 1 日の終わり → 翌日 → 記録に前日の 2 件。応答とログをスキーマで検査した。
- デスクトップの読み込み・2 秒ごとの保存・終了時の保存・実時刻の id（Platform.cpp）は自動の検査が無く、再起動して前回の分が出ることも未確認（実の HOME で起動すると利用者の drive.json と violations.json に試験の違反が入るため、走らせていない）。
- 撮影（1920 × 1080）で、記録の 2 枚、0 件、走行記録のボタン、1 日の終わりのアドバイス、停止＋講習＋アドバイスの 1 日の終わり（はじめ講習のボタンと見出しが重なっていたので間隔を直した）、1 日の終わりから開いた記録を目で確かめた。
