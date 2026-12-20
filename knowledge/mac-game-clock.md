---
type: Reference
title: Mac 版のゲームの時計と日付（Game::moment、API の hour・date、空と灯火の時刻）
description: Mac 版で「いまの日付と時刻」を返す所を Game::moment() の 1 か所にまとめた。API の configure に任意の時刻 hour と日付 date を足し、曜日は日付から決める（weekday だけなら同じ週の中で日付を動かす）。デスクトップは起動した日の日本の日付 + 「今日の運転を終える」の回数で、記録には残さない（Web も訪問ごとに今日から始まる）。空の明るさは時刻だけの式のまま 1 つの関数に移し、灯火の点く暗さは Web の nightFactor と LAMPS_NIGHT を cmake で読む。Web の太陽位置の式（日付で季節が変わる）を採らなかった理由と数値。
tags: [rendering, testing, roads, logging]
status: draft
stale_after: 2027-06-19T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-19T03:00:00Z }
verified:
  - { by: "process:drive-tests checkClock・checkGameClock・checkClockApi", at: 2026-12-19T02:45:00Z }
  - { by: "process:check-mac-routes（到着 8・違反 0、到着時刻が変更前と同じ）", at: 2026-12-19T02:40:00Z }
  - { by: "process:capture native/tests/clock.jsonl（3:00・18:12・17:45、目視）", at: 2026-12-19T02:38:00Z }
  - {
      by: "process:desktop --offline（起動日 2026-12-19 土曜・夜のプリセットで街を作り直す）",
      at: 2026-12-19T03:06:00Z,
    }
  - { by: "process:vitest（main.ts・skyLight を読む 47 files）と tsc", at: 2026-12-19T02:48:00Z }
  - {
      by: "process:check-mac-expressway（13:00 の床版・トンネルの /driver/headlights）",
      at: 2026-12-19T03:13:45Z,
    }
sources:
  - id: code
    resource: native/src/Clock.hpp・Clock.cpp、native/src/Game.cpp の Game::moment と nextDay、native/src/Automation.cpp の configure と state、native/src/Platform.cpp の Journey、native/SkyRules.cmake
    title: Mac 版の時計の実装
    author: claude-opus-5-5
  - id: web
    resource: src/world/environment.ts（gameMs・startNextDay・computePresetHour）、src/geo/sun.ts（sunPosition）、src/world/skyLight.ts（nightFactorAt・LAMPS_NIGHT）、src/time/ruleTime.ts（tokyoDate・gameClock）、src/main.ts の isDark を読んだ（2026-12-19）
    title: Web 版の日付と空の扱い
  - id: sun
    resource: src/geo/sun.ts の sunPosition を Python に写し、東京駅（35.68075, 139.76345）の太陽高度を 2026-06-15・2026-12-19・2026-03-20・2026-09-23 の各時刻で計算した（scratchpad、git 管理外）
    title: 季節ごとの太陽高度
    author: claude-opus-5-5
  - id: tests
    resource: native/tests/Tests.cpp の checkClock・checkGameClock・checkClockApi、native/tests/clock.jsonl
    title: 振る舞いの検査
    author: claude-opus-5-5
---

# 1 か所で「いま」を返す

`Game::moment()` が日付（年・月・日、日本の暦）・曜日（日曜 0 〜 土曜 6、規制の表と同じ数え方）・時刻 h（0 ≤ h < 24）を返す。時刻と日付を読む所（空と灯火、HUD の時計、街の時間帯規制と曜日、API の `state`、ログ）はすべてこれを読む。前は壁時計を読む所が 2 つあった（`Preferences::hour()` の「東京の現在時刻」と、`City` の曜日 -1 のときの既定）。`City` の既定の曜日は月曜（固定日の曜日）にし、壁時計を読まない。[^code]

- 時刻: API の `hour`（任意の小数）> プリセット `moment`（朝 7:00・昼 13:00・夕方 17.45 = 17:27・夜 21.25 = 21:15）> 東京の現在時刻。`hour` は `Preferences::clock` に入り、プリセットを選ぶ（API の `time`、デスクトップの T、リンクの `time=`）と消える。保存しない（デスクトップはプリセットしか選べない）。24 は同じ日の 0 時として扱う（`momentOf` が 24 で割った余りにする）。
- 日付: `firstDay + days`。`firstDay` はデスクトップでは起動した日の日本の日付、API では `date` か固定日 2026-06-15（月曜）。`days` は「今日の運転を終える」（`newDay`）の回数。東京の現在時刻のときだけは、壁時計の今日 + `days`（日付と時刻を 1 回の `std::time` から出すので、0 時をまたいでも食い違わない）。

## Web との対応

Web の時計は `Environment.gameMs`（epoch ms）で、ページを開くと `Date.now()` から始まり、保存しない。「次の日」は `startNextDay(8)` で翌日の 8:00 に飛ぶ。[^web]

| 項目             | Web                                                            | Mac                                              | 違う理由                                                                                                       |
| ---------------- | -------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 始まりの日       | 開いた日の今日                                                 | デスクトップは起動した日、API は 2026-06-15      | API は再現のため固定（記録と再生で同じ規制）                                                                   |
| 日の進み         | 保存しない                                                     | 保存しない（drive.json に足さない）              | 同じ                                                                                                           |
| 次の日の時刻     | 翌日 8:00、リアル時刻なら朝へ                                  | 選んでいるプリセットのまま、日付だけ進む         | Mac は進む時計（60 倍）を入れない（items-decisions）。時刻は保存される好みなので、日を終えるたびに書き換えない |
| プリセットの時刻 | 太陽の位置から（朝 = 高度 9°、夕方 = 20 時から戻って 3° 以上） | 7・13・17.45・21.25 の固定                       | 下の「太陽」                                                                                                   |
| 灯火             | `nightFactor > LAMPS_NIGHT` か雨                               | 同じ式と値（cmake で読む）。雨は 0.15 を超える量 | Mac の雨は量（小雨 0.36、アメダスは換算）なので、ごく弱い観測値では空に任せる（前と同じ）                      |

# 太陽: Web の式を採らなかった理由

Web の空は `sunPosition(date, lat, lon)`（天文年鑑の近似）で、日付で季節が変わる。Mac の空は時刻だけの式（6 時に昇り 18 時に沈む春分の太陽、`sin((h − 6) / 12 · π)`）で、4 つのプリセットはこの式で見た目を合わせてある。東京駅の太陽高度（度）を計算すると:[^sun]

| 日付                       | 3:00  | 7:00 | 13:00 | 17.45 | 18.2  | 21.25 | Web のプリセット（朝・昼・夕方） |
| -------------------------- | ----- | ---- | ----- | ----- | ----- | ----- | -------------------------------- |
| 2026-06-15（API の固定日） | −14.6 | 28.8 | 69.0  | 16.1  | 7.6   | −21.6 | 5.33・11.67・18.58               |
| 2026-12-19                 | −44.8 | 1.7  | 27.8  | −11.3 | −20.0 | −56.8 | 7.75・11.67・16.08               |
| 2026-03-20                 | −33.3 | 14.3 | 50.5  | 4.3   | −4.8  | −39.6 | 6.58・11.83・17.50               |

Mac の 17.45 は春分の Web の夕方（17.50）とほぼ同じ。日付で太陽を動かすと、プリセットの時刻が固定のままでは、夕方 17:27 が 6 月は高度 16° の午後、12 月は −11° の夜になる。プリセットを Web と同じく太陽から決めると、時刻が変わって街の時間帯規制（`City` の minutes）が変わり、記録済みのシナリオ（city-routes は昼 13:00 月曜）の前提が崩れる。items-decisions の「今の 4 プリセット + 任意の時刻」に従い、空は時刻だけの式のまま `daylightAt(hour)` に移した。日付が季節を変えるのは潮位・季節・オービスなど日付を読む項目からで、光の作り直しは ⑩ が持つ。

`daylightAt` の値は前の Render の式と同じ（プリセットの見た目は変わらない）。0.25 h ごとの変化の最大は、明るさ 0.294・低い太陽 0.343・太陽の向き 12.8°（向きの上下を 0.16 で止める所の折れ）で、跳びは無い。24:00 と 0:00 は同じ空。[^tests]

# 灯火のしきい値をそろえた

前は 4 つのプリセットに合わせた時刻のしきい値が 3 つあった: 自車の灯火 6.45 / 17.15、交通の灯火 6.5 / 17.35、HUD の月 6 / 18。17.2 時では自車だけ点き、空はまだ昼の明るさだった。今は 1 つの `lampsLit(hour, rain)` で、Mac の太陽の高度から Web の `nightFactorAt`（smoothstep(−高度, −2°, 8°)）を出し、`LAMPS_NIGHT`（0.25、太陽が約 1.3° 沈んだ所）を超えたら点く。値は src/world/skyLight.ts から native/SkyRules.cmake で読む（main.ts の 0.25 は名前を付けて export した。値は同じ）。[^code]

- 点く時刻は 5.92 時より前と 18.08 時より後。夕方のプリセット（17.45、高度 8.25°）では点かなくなった。Web の夕方（高度 3°）も点かない。雨（0.15 を超える量）とトンネルでは時刻によらず点く。
- HUD の天気の月は「太陽が地平線の下」（`daylightAt(h).elevation < 0`）のまま。前の 6 / 18 と同じ。

# API

`configure` の `time` と `hour` は後から送った方が勝つ。同じ要求に両方は書けない（`invalid_value`）。JSON のキーの順番は残らない（nlohmann::json は std::map）ので、1 つの要求の中では「後」が決まらないため。`date` は YYYY-MM-DD（スキーマの pattern）で、暦に無い日（2026-02-30）は C++ で断る。`weekday` だけなら同じ日曜〜土曜の週のその曜日へ日付を動かす（月曜 1 は 2026-06-15 のまま、既存のシナリオは変わらない）。`date` と `weekday` を両方送ったら `weekday` は使わない（仕様の「date があれば曜日は日付から」。断ると、`weekday: 1` を書いた既存の行に後から `date` を足したシナリオが落ちる）。分か日付が変わったときだけ街を作り直し（規制と曜日は街に焼き込む）、失敗したら時計を元に戻す。`state` に `date` を足した（`hour`・`weekday` は前から）。ログは `clock_set`（reason: launch・configure・next_day）、`region_requested` と `drive_started` に `date`・`weekday` を足した。[^code]

デスクトップの `Journey` は、作った街の moment（`built`）と今の moment を比べ、分（東京の現在時刻は 5 分単位）か日付が違えば作り直す。起動直後の街は固定日の 13:00 で作るので、起動した日の曜日やプリセットが違えば最初の更新で作り直す。前は通信なしで出発地が既定のとき、保存したプリセットの時刻と違う規制のまま走ることがあった。`out/drive --offline` を土曜（2026-12-19）に夜のプリセットで起動すると、`region_requested` が minutes 1275・weekday 6 で出て、通行止めの道路が 778 本（月曜 13:00 の街）から 761 本に変わった（`--smoke` は `Journey::update` を呼ばないので、この経路は通らない）。

# 残っていること

- 祝日: Web の `gameClock` は祝日と前日の曜日を見る（曜日コード 2・3・6）。Mac の `City` は土日だけ見ていて、祝日は入れていない。
- 時刻で変わる交通量・歩行者の人数は Mac にまだ無い（⑬）。3:00 でも昼と同じ台数が出る。
- 撮影（丸の内二丁目、晴れ、交通あり）で見た限り、3:00 の空と路面は夜のプリセット（21:15）と同じ暗さで、窓の明かりは時刻の表どおり 3:00 の方が少ない。18:12 は薄明（空は青紫、窓の明かりと対向車の前照灯が点く）。17:45 は前照灯なしの低い太陽。夕方のプリセット（17:27）は前は灯火が点いていたが、今は点かない。夜の街路樹が明るく見えるのは 21:15 でも同じで、時計の変更とは関係ない。

[^code]: native/src/Clock.hpp・Clock.cpp ほか（sources の code）

[^web]: src/world/environment.ts ほか（sources の web）

[^sun]: sunPosition の計算（sources の sun）

[^tests]: native/tests/Tests.cpp（sources の tests）
