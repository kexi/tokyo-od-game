---
type: Reference
title: Mac 版の潮位（気象庁の潮位表の取得・読み方・その時刻の潮位、API の tideM）
description: Web の src/world/tide.ts を Mac に移した（12c）。気象庁の潮位表 東京（TK.txt）の URL・書式の数・基準面・満潮の高さを native/TideRules.cmake でビルド時に TS から読み、固定幅の本文を C++ で読んで、Game::moment() の日付と時刻の潮位（平均水位からの高さ）を Frame と state.water に出す。取得はデスクトップの live の周回に乗せて年ごとに 1 回（成功も失敗も打ち切る）。API はダウンロードせず configure の tideM で与える。Web と違う所（API で取らない理由、プリセットで潮が止まる、空欄を 0 と読まない、ログの項目名 reason）。水面をこの潮位で上下させ護岸を満潮まで立てる描画は 12d（[川・運河・海の水面](rivers-and-water.md) の「Mac 版の潮と護岸」）。
tags: [water, testing, logging, licensing]
status: draft
stale_after: 2027-06-20T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-20T09:20:00Z }
verified:
  - { by: "process:drive-tests checkTide・checkGameTide・checkTideApi", at: 2026-12-20T09:00:00Z }
  - { by: "process:ctest tide-api（native/tests/tide.jsonl）と schema-api", at: 2026-12-20T09:00:00Z }
  - {
      by: "process:デスクトップ起動（ネットワークあり、23 秒で live の周回 1 回分）で tide_table_loaded {year 2026, hours 8760}、ログはスキーマどおり。2 周目に取り直さないことは checkGameTide（setLive の後 wanted が空）で確かめた",
      at: 2026-12-20T09:05:15Z,
    }
  - {
      by: "process:check-mac-route .qa/mac/tiles（--tiles の再生に潮位表の取得が入らない）",
      at: 2026-12-20T09:04:40Z,
    }
  - { by: "process:capture 出典画面（潮位表の行が 1 ページ目に読める、目視）", at: 2026-12-20T09:10:00Z }
sources:
  - id: web
    resource: src/world/tide.ts（URL・TK_DATUM・TK_MEAN・TK_AMPLITUDE・parseTideTable・jstHourOfYear・TokyoTide）、tests/water.test.ts の JMA tide table、src/game/credits.ts と src/i18n/ja.ts の credits.tide.* を読んだ（2026-12-20）
    title: Web 版の潮位
  - id: code
    resource: native/TideRules.cmake、native/src/Tide.hpp・Tide.cpp、native/src/Stream.cpp の Stream::live、native/src/Platform.cpp の Journey::update、native/src/Game.cpp の tideNow と setLive、native/src/Automation.cpp の configure と state
    title: Mac 版の実装
    author: claude-opus-5-5
  - id: tests
    resource: native/tests/Tests.cpp の checkTide・checkGameTide・checkTideApi、native/tests/tide.jsonl
    title: 振る舞いの検査
    author: claude-opus-5-5
---

# 何を移したか

Web の `TokyoTide` と同じく、気象庁の潮位表（東京・晴海、地点 TK）の毎時の推算潮位を 1 年分ずつ取り、その時刻の潮位を「水面を作った平均水位 `TK_MEAN` からの高さ」で返す。[^web]

- 値は TS から読む（`native/TideRules.cmake` → `TideRules.hpp` の `tokyo::tide`）: 潮位表基準面 `TK_DATUM`（−1.141 m）、`TK_AMPLITUDE` の式 `0.97 - TK_MEAN` の 0.97（`tide::HIGH`。`AMPLITUDE = HIGH - rules::TK_MEAN` は C++ で同じ式にする）、URL のテンプレートの `${year}` の前後、本文の書式の数（行の最小長 80、最小行数 365、年の桁 72〜74 と 2000、1 時間 3 桁 × 24、cm を m にする 100）。`TK_MEAN` は水路の他の高さと並べて `StreetRules.cmake` で読んだまま。[^code]
- 出典の行も TS から作る: `credits.tide.source` の `{tide}` に `credits.link.jmaTide`、続けて `credits.jma.responsibility`、`credits.ts` のリンク先 URL。出典画面ではアメダスの行の次に置いた。`credits.tide.use`（「水面を上げ下げしています」）は水面が動くようになった 12d で、街路樹の使い方の行と同じく次の 1 行に足した。
- 読み方は `parseTideTable` と同じ: 80 文字以上の行を日とみなし、365 行未満なら表ではない。年は 1 行目の 72〜74 桁目。うるう年の 366 日も読む。
- 補間は `TokyoTide.at` と同じ: i = clamp(floor(h), 0, n−2)、t = clamp(h − i, 0, 1)。年末の最後の 1 時間（とその先）は最後の値に張り付き、表の外を読まない。
- 失敗の扱いも同じ: 年ごとに 1 回だけ試し、表が無い・読めない・別の年の表・通信の失敗は、その年を平均水位のまま覚えて二度と取りに行かない。

# Web と違う所

| 項目       | Web                                  | Mac                                                                                                                               | 理由                                                                                                                                                                                        |
| ---------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| いつ取るか | `at()` が初めてその年を読んだとき    | デスクトップの live の周回（90 秒ごと）で `Tides::wanted(年)` を渡す。結果は成功も失敗も `Game::setLive` で記録                   | live の周回が既にアメダス・バスを非同期で取っている。年を答えと一緒に返すので、失敗しても 90 秒ごとに取り直さない                                                                           |
| API        | （無い）                             | 取らない。`configure` の `tideM`（−1.5〜1.5、null で解除）で与える。`state.water.source` は `fixed`・`table`・`mean`              | 録画の再現性（Automation の sync は壁時計とダウンロードを録画に入れない）と、読み取り専用の `--tiles` で記録に無いファイルを引くと missing が立って地図の読み込みが失敗する経路を避けるため |
| 時刻       | 進むゲーム時計の潮                   | `Game::moment()` の日付と時刻。プリセット（朝・昼・夕方・夜）では「その日のその時刻」で止まり、「東京の現在時刻」だけ実時間で動く | Mac のプリセットは時刻が固定（[時計](mac-game-clock.md)）。ゲーム時計を入れる項目ができたら `moment()` がそれを返す                                                                         |
| 空欄の桁   | `Number("   ")` は 0（基準面の高さ） | 表ごと捨てる                                                                                                                      | 表の穴を基準面（ほぼ最低の干潮）と読むと、その時刻だけ水が大きく引く。実際の TK.txt に空欄は無い                                                                                            |
| 失敗のログ | `tide_table_failed {year, error}`    | `tide_table_failed {year, reason}`（warn）、成功は `tide_table_loaded {year, hours}`（info）                                      | Mac のログの warn は項目名 reason にそろえている（log.schema.json）                                                                                                                         |

# 確かめたこと

- 単体: 合成した 365 行（各行 100+h cm、年 26）で year 2026・8760 時間・`hourly[5] = 1.05 + TK_DATUM`。364 行・79 文字の行・数字でない欄・空欄は表にならない。2025-12-31 15:30 UTC は 2026 年の 0.5 時間目。失敗した年と表の無い年は 0、補間、年末の張り付き、`wanted` が同じ年を 2 度返さないこと。`readTable` が 404 の空の本文・別の年・読めない本文を理由付きの失敗にすること。[^tests]
- API: 既定で `water = {tideM 0, source "mean"}`、`tideM 0.9` で fixed、`tideM 2` はスキーマで拒否して何も変えない、null と reset で mean に戻る。
- デスクトップ（2026-12-20、ネットワークあり）: 起動から 5.6 秒で `tide_table_loaded {year: 2026, hours: 8760}`。同じ周回のアメダスはタイムアウトしたが、潮位表とバスは届いた（失敗が別々に扱われること）。
- `--tiles` の再生（check-mac-route）と API の実行では潮位のイベントが 1 つも出ない。

# まだしていないこと

- 水面の上下と護岸は 12d で入れた（[川・運河・海の水面](rivers-and-water.md) の「Mac 版の潮と護岸」）。`Frame::tide` が Uniforms の `sky.z` でシェーダーに渡る。
- 河川を遡るほど潮の係数を減らす処理（Web の gauges）は移さない（項目の計画どおり、感潮 1・それ以外 0 の 2 値）。

[^web]: Web 版の潮位

[^code]: Mac 版の実装

[^tests]: 振る舞いの検査
