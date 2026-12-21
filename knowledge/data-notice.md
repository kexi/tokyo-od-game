---
type: Reference
title: 起動時のデータ量のお知らせ（従量課金の回線への注意と、確認までダウンロードしない作り）
description: ページを開くと、ゲーム本体・地図・3D 都市モデルを読み込む前に dialog#data-notice で読み込む量の目安を示し、従量課金の回線をすすめない。「読み込んで始める」まで main.ts を import しない（src/start.ts）。目安は公開版を空のキャッシュから 5 地点で実測した値（パソコン 958〜1,566 MB・スマホ 255〜594 MB、ほぼ PLATEAU の建物）。次回から表示しない、同じタブの読み込み直しでは聞かない、QA のブラウザは答えた扱い。
tags: [plateau, mobile, testing, i18n]
status: draft
stale_after: 2027-03-13T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-13T04:00:00Z }
verified:
  - { by: process:vitest, at: 2026-12-13T04:00:00Z }
sources:
  - id: measure
    resource: "scripts/qa/measure-download.ts を けいさんの Mac（Apple GPU、ヘッドレス Chrome、1280×720、キャッシュ無効）で公開版 https://kexi.github.io/tokyo-od-game/ に 2026-12-13 に掛けた結果（.qa/download/prod-desktop.json・prod-mobile.json・desktop-120.json・tokyo-180.json、その Mac の上だけにある）"
    title: 実測
  - id: code
    resource: "src/dataNotice.ts・src/start.ts・index.html の dialog#data-notice・scripts/qa/browser.mjs の dataNotice、tests/dataNotice.test.ts（2026-12-13）"
    title: 実装とテスト
    author: claude-opus-5-5
---

# 起動時のデータ量のお知らせ

## 何をするか

- ページを開くと、タイトル画面の上に `dialog#data-notice`（showModal）を出す。読み込む量の目安（パソコン・スマートフォン）、走るとさらに読み込むこと、会話 AI（約 2.0 GB）は選んだときだけであること、従量課金の回線（モバイルデータ通信・テザリング・上限のあるプラン）での利用はすすめないことを書く。言語の切り替えボタンはダイアログの中にもある（i18n/boot.ts が文書の全部の `button[data-lang]` を結ぶ）。
- `navigator.connection` が `type: "cellular"` か `saveData` なら赤い 1 行を足す（Android の Chrome だけが言う。目安にすぎず、ダイアログはだれにでも出す）。
- 「読み込んで始める」まで何も読み込まない。index.html のゲームのスクリプトは `src/start.ts` で、答えを待ってから `import("./main")` する。静的 import にすると main のチャンク（約 7.2 MB、gzip 2.6 MB）がページと一緒に来る。答える前に来るのはページ・CSS・i18n のチャンク（gzip 約 140 kB）・Yomogi のフォントの CSS だけ（コンテナのヘッドレス Chrome で確かめた）。
- 「やめる」と Esc は閉じて、タイトルの進み具合の行に「読み込みを止めています」と「読み込む」ボタンを出す。押せばもう一度聞く。
- 「次回から表示しない」は localStorage `tod.dataNotice = "skip"`。チェックしなくても、そのタブで答えたら sessionStorage `tod.dataNotice = "ok"` で、画質・スタート地点の変更やタイトルへ戻るときの読み込み直しでは聞かない。ストレージが使えないときは毎回聞く（安全な側）。
- 答えはログ `data_notice_answered`（accepted・forever・metered）。

## 目安の数（DATA_SIZES）

公開版を `scripts/qa/measure-download.ts` で、空のキャッシュ（新しいプロファイル + `Network.setCacheDisabled`）から、新宿・浅草・池袋・渋谷・東京駅で 1 回ずつ。スタートの読み込み画面が上がった後、通信が止まるまで待った合計（走り出す前、車は止めたまま）。

| 開始地点 | パソコン（MB） | スマホ（Android を名乗る、MB） |
| -------- | -------------- | ------------------------------ |
| 新宿     | 1,479          | 360                            |
| 浅草     | 1,566          | 334                            |
| 池袋     | 1,557          | 594                            |
| 渋谷     | 1,225          | 326                            |
| 東京駅   | 958            | 255                            |

- ほとんどが PLATEAU の建物（`assets.cms.plateau.reearth.io` の bldg LOD1 3D Tiles）。新宿のスタートでも豊島区・文京区・世田谷区・千代田区のタイル（1 枚 8〜14 MB）が来ていて、遠景のスカイラインの分が大きい。地理院のタイルは 20 MB 前後、ゲームの自分のファイル（kexi.github.io）は約 17〜20 MB。
- ダイアログは幅で言う: パソコン「約 0.9〜1.6 GB」・スマホ「約 250〜600 MB」（`rangeText`: 1,000 MB 以上は GB で 0.1 刻み、未満は 50 MB 刻み、下は切り下げ・上は切り上げ）。
- スタートの前と後の分け目は回線の速さで大きく動く（速い回はスタートの前に 630〜1,340 MB が届いていた: タイトルの間から建物を読む）ので、合計だけを言う。
- 入っていない物: 歩行者の声のモデル（日本語 chibi-tts 約 10 MB を Hugging Face から、読み込めないときは同梱の sanoTTS-jp 約 6.1 MB。既定で入、Worker が取るのでページの監視に出ない）、走って新しい場所へ行った分、会話 AI（約 2.0 GB、選んだ人だけ）。
- `--tail` の既定は 120 s。30 s では遅い回線で取得の途中で打ち切られ、東京駅が 89 MB と少なく出た（120〜180 s で取り直した値を表に載せた）。

## 測り直すとき

- `pnpm exec tsx scripts/qa/measure-download.ts --label prod`（スマホは `--mobile`、地点は `--places Shinjuku,Asakusa`）。タイルのサーバーに届く機械で掛ける（クラウドのコンテナからは PLATEAU・地理院に届かない）。1 回の全地点で数 GB を通信する。
- 新しいビルドに掛けると、答える前の分を `notice` の段として数える（ページだけのはず）。
- 建物の読み方（遠景の範囲・画質の既定）を変えたら測り直して `src/dataNotice.ts` の `DATA_SIZES` を直す。

## QA のブラウザ

`scripts/qa/browser.mjs` の `launch` は、ページを開く前に sessionStorage へ答えを書く（`dataNotice: true` で聞かせる）。QA の道具はどれも `launch` を通るので、今までどおりすぐ読み込む。
