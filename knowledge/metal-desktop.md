---
type: Reference
title: Mac 版の描画、走行テスト、トレースの再生
description: C++20 と Metal で動かす Mac 版の検証記録。M2 Max の 1080p 描画、地図の差し替え、Core ML、定点画像、右折待ち、合図（第53条）の判定と自動運転の合図、運転席視点の傾き、ワイパーと雨量、フロントガラスの雨粒のシミュレーションと描画、ツールバーとキー表、ログ破損時の検出を同じ入力で確かめる手順と限界。
tags: [rendering, roads, testing, logging, plateau, physics, traffic-law, input]
status: draft
stale_after: 2027-06-14T00:00:00Z
generated: { by: codex, at: 2026-12-13T21:05:00Z }
updated: { by: claude-code, at: 2026-12-25T10:32:00Z }
verified:
  - { by: "process:drive-tests-photo-developed-as-web-fixture", at: 2026-12-25T10:26:00Z }
  - { by: "process:check-mac-photo-and-8-captures-eyeball", at: 2026-12-25T10:32:00Z }
  - { by: "process:drive-tests-photo-darkroom-flash-and-fail-first", at: 2026-12-25T08:10:00Z }
  - { by: "process:smoke-screenshot-drawus-encodeus-6-runs", at: 2026-12-25T07:40:00Z }
  - { by: "process:screenshot-toast-flash-help-hud-pictures-eyeball", at: 2026-12-25T07:34:00Z }
  - { by: "process:serve-window-violation-shot-durationus-6-shots", at: 2026-12-23T03:50:00Z }
  - { by: "process:toolbar-on-foot-unique-ids-fail-first-and-api-walk", at: 2026-12-22T15:50:00Z }
  - { by: "process:drive-tests-toolbar-picture-hover-press-pixels-and-fail-first", at: 2026-12-22T14:46:00Z }
  - { by: "process:toolbar-wide-everywhere-captures-4x3-16x10-1100-16x9-eyeball", at: 2026-12-22T14:47:00Z }
  - { by: "process:drive-tests-key-table-against-old-switch-and-toolbar-layout", at: 2026-12-22T12:40:00Z }
  - { by: "process:api-toolbar-click-and-toolbar-captures-eyeball", at: 2026-12-22T12:50:00Z }
  - { by: "process:traffic-spawned-durationus-warp-normal-many-and-top-up-fill", at: 2026-12-22T11:35:00Z }
  - { by: "process:traffic-many-autopilot-cars-per-second-and-arrival", at: 2026-12-22T11:45:00Z }
  - { by: "process:traffic-density-api-tick-timing-and-benchmark", at: 2026-12-22T11:20:00Z }
  - { by: "process:shopfront-lit-flat-day-night-luma-fail-first-and-rooms-cmp", at: 2026-12-22T09:45:00Z }
  - { by: "process:replay-current-graphics-unit-mutation-and-capture", at: 2026-12-22T09:00:00Z }
  - { by: "process:flat-shopfront-hue-capture-eyeball", at: 2026-12-22T08:50:00Z }
  - { by: "process:default-lit-captures-cmp-shader-swap-cc30a943", at: 2026-12-22T08:56:00Z }
  - { by: "process:check-mac-graphics-cube-windows-level-icb", at: 2026-12-22T08:10:00Z }
  - { by: "process:studio-shelter-cut-mutation-underpass", at: 2026-12-22T07:50:00Z }
  - { by: "process:check-mac-graphics-studio-day-glass-underpass", at: 2026-12-22T07:22:00Z }
  - { by: "process:web-device-studio-intensity-code-read", at: 2026-12-22T07:05:00Z }
  - { by: "process:check-mac-graphics-surfaces-cube-redraws", at: 2026-12-22T06:46:02Z }
  - { by: "process:benchmark-stages-reflection-redraw-counts", at: 2026-12-22T06:43:42Z }
  - { by: "process:night-luma-per-surface-row", at: 2026-12-22T06:40:00Z }
  - { by: "process:default-captures-cmp-before-after-g4", at: 2026-12-22T06:08:00Z }
  - { by: "process:check-mac-graphics-presets-compare-low", at: 2026-12-22T05:30:00Z }
  - { by: "process:shadow-map-remade-live-renderer-sha256", at: 2026-12-22T05:27:00Z }
  - { by: "process:default-captures-cmp-before-after-g3", at: 2026-12-22T05:05:30Z }
  - { by: "process:benchmark-gpu-ms-graphics-presets", at: 2026-12-22T05:16:00Z }
  - { by: "process:drive-tests-graphics-overlay-layout-mutations", at: 2026-12-22T04:02:15Z }
  - { by: "process:session-graphics-screen-title-captures", at: 2026-12-22T03:33:10Z }
  - { by: "process:drive-tests-api-settings-graphics-screen", at: 2026-12-22T03:30:00Z }
  - { by: "process:session-settings-captures-graphics", at: 2026-12-22T02:50:20Z }
  - { by: "process:smoke-first-drawable-1080p-graphics", at: 2026-12-22T02:45:15Z }
  - { by: "process:drive-tests-api-settings-graphics", at: 2026-12-22T02:44:00Z }
  - { by: "process:graphics-rules-cmake-mutations", at: 2026-12-22T02:42:00Z }
  - { by: "process:desktop-bring-forward-posted-events", at: 2026-12-21T12:00:00Z }
  - { by: "process:desktop-loading-screens", at: 2026-12-21T00:57:00Z }
  - { by: "process:check-mac-optics-rain-glass", at: 2026-12-20T10:09:00Z }
  - { by: "process:rain-glass-captures-both-renderers", at: 2026-12-20T08:22:00Z }
  - { by: "process:check-renderers-rain-glass", at: 2026-12-20T08:33:00Z }
  - { by: "process:benchmark-cabin-rain-glass-on-off", at: 2026-12-20T08:43:00Z }
  - { by: "process:drive-tests-rain-glass", at: 2026-12-20T04:52:16Z }
  - { by: "process:cabin-rain-jsonl-replay", at: 2026-12-20T04:57:00Z }
  - { by: "process:measure-offline-routes-log-session", at: 2026-12-20T11:40:00Z }
  - { by: "process:drive-tests-begin-guard-mutation", at: 2026-12-20T11:10:00Z }
  - { by: "process:pilot-trips-b0-review2", at: 2026-12-20T04:08:00Z }
  - { by: "process:review-scripts-b0-review2", at: 2026-12-20T03:58:00Z }
  - { by: "process:city-routes-replay-b0-review2", at: 2026-12-20T04:00:00Z }
  - { by: "process:signals-mutations-b0-review2", at: 2026-12-20T03:05:00Z }
  - { by: "process:signals-ctest-b0-review", at: 2026-12-19T03:29:00Z }
  - { by: "process:sharp-left-sweep-b0", at: 2026-12-19T03:27:00Z }
  - { by: "process:city-routes-replay-b0-review", at: 2026-12-19T03:31:00Z }
  - { by: "process:signals-ctest-b0", at: 2026-12-19T02:01:30Z }
  - { by: "process:city-routes-replay-b0", at: 2026-12-19T01:58:00Z }
  - { by: "process:expressway-move-off-b0", at: 2026-12-19T02:02:00Z }
  - { by: "process:drive-tests-wiper-wiring", at: 2026-12-20T03:38:00Z }
  - { by: "process:drive-tests-wipers-glass", at: 2026-12-19T04:30:00Z }
  - { by: "process:cabin-jsonl-wipers", at: 2026-12-19T04:32:47Z }
  - { by: "process:glass-debug-captures", at: 2026-12-19T04:24:00Z }
  - { by: "process:check-renderers-glass", at: 2026-12-19T04:34:00Z }
  - { by: "process:benchmark-cabin-before-after", at: 2026-12-19T04:40:00Z }
  - { by: "process:ci-optics-captures-50571830482", at: 2026-12-20T03:10:00Z }
  - { by: "process:compare-renderers-validation", at: 2026-12-19T02:50:00Z }
  - { by: "process:optics-api", at: 2026-12-19T02:48:41Z }
  - { by: "process:drive-tests-cockpit-camera", at: 2026-12-19T03:29:00Z }
  - { by: "process:check-mac-cabin", at: 2026-12-19T03:31:00Z }
  - { by: "process:cabin-jsonl-captures", at: 2026-12-19T03:32:00Z }
  - { by: "process:desktop-title-visible", at: 2026-12-14T20:35:17Z }
  - { by: "process:compare-renderers-validation", at: 2026-12-14T20:34:34Z }
  - { by: "process:desktop-background-smoke", at: 2026-12-14T20:34:14Z }
  - { by: "process:ctest-first-frame", at: 2026-12-14T20:34:11Z }
  - { by: "process:metal-views-4d63e2a8", at: 2026-12-13T21:00:40Z }
  - { by: "process:ctest-macos", at: 2026-12-13T21:05:12Z }
  - { by: "process:city-routes-replay", at: 2026-12-13T21:13:35Z }
  - { by: "process:departures", at: 2026-12-13T21:12:16Z }
  - { by: "process:checkEntryYield-ctest", at: 2026-12-13T22:21:00Z }
  - { by: "process:checkKerbAhead-ctest", at: 2026-12-13T22:30:55Z }
  - { by: "process:schema-api-stderr", at: 2026-12-13T22:31:54Z }
  - { by: "process:vitest", at: 2026-12-13T21:02:23Z }
sources:
  - { resource: native/README.md }
  - { resource: native/src/Platform.cpp }
  - { resource: native/src/Platform.hpp }
  - { resource: native/src/Arrival.hpp }
  - { resource: native/src/LoadingScreen.cpp }
  - { resource: native/src/Render.cpp }
  - { resource: native/src/Cabin.cpp }
  - { resource: native/src/Cabin.hpp }
  - { resource: native/CabinRules.cmake }
  - { resource: src/game/rainGlass.ts }
  - { resource: native/src/RainGlass.cpp }
  - { resource: native/tests/RainGlass.cpp }
  - { resource: native/tests/cabin-rain.jsonl }
  - { resource: src/world/weatherSpells.ts }
  - { resource: native/tests/CheckCabin.cmake }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/FrameView.cpp }
  - { resource: native/tests/cabin.jsonl }
  - { resource: public/models/cockpit.glb }
  - { resource: src/game/cockpit.ts }
  - { resource: native/schemas/log.schema.json }
  - { resource: native/src/GpuDriven.cpp }
  - { resource: native/src/Optics.cpp }
  - { resource: native/tests/CheckOptics.cmake }
  - { resource: native/src/Drive.metal }
  - { resource: native/src/MetalRenderer.hpp }
  - { resource: native/src/Benchmark.cpp }
  - { resource: native/src/Cull.metal }
  - { resource: native/src/Sky.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/CheckApi.cmake }
  - { resource: native/tests/city-routes.jsonl }
  - { resource: native/tests/departures.jsonl }
  - { resource: native/tests/CheckBuildId.cmake }
  - { resource: native/src/LaneClearance.cpp }
  - { resource: native/src/SignalLaw.cpp }
  - { resource: native/tests/Signals.cpp }
  - { resource: native/LawRules.cmake }
  - { resource: src/game/signalOmission.ts }
  - { resource: src/game/autoDriver.ts }
  - { resource: src/world/laneLinks.ts }
  - { resource: scripts/qa/views/metal.json }
  - { resource: tests/kerbAhead.test.ts }
  - { resource: tests/rightTurnAcross.test.ts }
  - { resource: tests/trafficStopSignYield.test.ts }
  - { resource: src/world/streetLifeAssumptions.ts }
  - { resource: tests/reviewLoop.test.ts }
---

[起動・操作・API の手順](../native/README.md) と [多視点レビュー](review-loop.md) を併せて使う。以下の実測は M2 Max、macOS 27.2.1、SDK 27.2 の 1 台。初回のオンライン取得と、保存済み地図の検証は分ける。

## 起動直後にウインドウが黒いとき

実際に起動したアプリのログで `scene_installed`、`drawable_resized`、`desktop_first_frame` の順に確認する。最後のイベントは Metal にウインドウへの初回描画を送った時点で、画面への表示完了時刻は測っていない。同名の検証用ビルドがある場合は、アプリのパスと `session_start.build` を照合する。ログの `latest.jsonl` は後から起動した別のビルドを指すことがある。

ウインドウが表示されていてもフォーカスを得ていないことがある。修正前の通常起動では、街の準備が終わってから描画先の初回設定まで約 43 秒かかった。`out/drive --smoke` は以前は常にフォーカスありで動作した。初回だけフォーカスなしにすると、修正前のループでは 5 秒待っても描画されずに失敗した。

表示中はフォーカスを待たずにタイトルを 1 回描く。描画先を取得できなければ次回に再試行する。最小化中や非表示中は待つ。走行中にフォーカスを失ったときは一時停止画面を描いてから待つ。

修正後の `out/drive --smoke` は 5 回とも `focused=false` のまま 1920 × 1080 の初回描画を開始から 1.07〜1.22 秒で送った。最初の 1 枚でメニューの時間と走行の tick が進まないことも検査する。通常のアプリでも `focused=false` で約 1.06 秒後に送り、クリックする前に街並みとタイトルと開始ボタンが表示されたことを画面で確認した。

### 読み込み画面（2026-12-21）

起動のログ 2 本では、ウインドウができるまで 1.2〜1.8 秒、できてから最初の描画まで 0.6〜2.5 秒が黒いままだった。描画器と同梱の道路は別スレッドで作り、その間は Core Animation のレイヤーに読み込み画面を出す（HUD を描く描画器がまだ無いため）。最初の描画を送ったら外す。

同じ日の別のログでは、フォーカスのないウインドウが 1.8 秒の最初の描画から 48.7 秒まで何も読み込まず、その間に受け付けた開始 4 回と移動も画面に出なかった。待機の判定が `drive.update` より先にあったため。読み込むものがある間は、フォーカスがなくても読み込みと描画を続ける（`DesktopFrame::Load`。ゲームの時間は進めない）。入力を受けたときも描き直す。

スタートとワープの画面は `loading_shown`・`loading_lifted` の `kind`（`launch`・`start`・`warp`）、`reason`（`ready`・`bundled`・`failed`・`timeout`・`cancelled`）、`durationUs` で追える。ワープは着く先の道路ができるまで閉じないので、Esc でやめられる（5 秒後に案内を出す）。`open -g` で背面に起動し、リンクでスタートとワープを送った 1 回では、起動 2.0 秒、スタート 3.4 秒、ワープ 6.4 秒だった（他のビルドと同時、通信の速さで変わる）。

### 背面で開いたとき（2026-12-21）

ほかのアプリを使っている間に端末から `open` すると、ウインドウは見えても `isActive`・`isKeyWindow` はどちらも偽のままだった（`-g` の有無によらず同じ）。ゲームが受け取ったクリックとキーは `sendEvent:` に渡さないので、そのまま背面に残る。上の 48.7 秒のログでも、開始や移動を何度も受け付けたのに時間は 0 のままだった。

背面の自分のウインドウに左クリックかキーが届いたら、`NSRunningApplication` の `activateWithOptions:` で前面に出す（`bringsForward`、`Desktop::bringForward`）。背面で時間を進めない方針（`DesktopFrame`）は変えない。

アプリの中でイベントを 1 つ投函して、前面になるかを各 1 回比べた。

| 方法                                                  | 前面になったか |
| ----------------------------------------------------- | -------------- |
| 何もしない                                            | ならない       |
| `sendEvent:` に渡す                                   | ならない       |
| `makeKeyAndOrderFront:`・`activateIgnoringOtherApps:` | ならない       |
| `activateWithOptions:`                                | なる           |
| `NSWorkspace` で自分を開き直す                        | なる           |

修正後は Return の投函から 0.2 秒後に前面になり、約 4 秒で 469 tick 進んだ。投函したイベントはウインドウサーバーを通らない。実際のマウスのクリックでは確かめていないので、`sendEvent:` の結果は本物のクリックに当てはまるとは限らない。

## 画質（解像度とプリセット、2026-12-22）

設定の「画質」は Web 版の `src/graphics.ts`（GRAPHICS_ITEMS・PRESETS・PRESET_LABEL）と `src/i18n/ja.ts` のラベルを構成時に `native/GraphicsRules.cmake` で読み、`GraphicsRules.hpp` に出す。C++ 側（`native/src/Graphics.cpp`）は Web の純関数（withPreset・withItem・needsReload・parseGraphics・matchingPreset）と同じ意味の関数だけを持ち、値の表は持たない。

- **Mac が持つのは描画に効く行だけ**（cmake の `nativeGraphics`、G3 で `resolution shadows bloom rainGlass antialias`、G4 で `reflections windows wetRoads` を足した）。描かない行まで持つと、画面が何も変わらない選択でプリセットが カスタム に変わるため。行を描画に配線する変更でこの一覧に足す。ブラー・レンズフレア・遠くの車の光は先に別の設定として入っていて、まだプリセットでは動かない（⑳ の後続でプリセットに結ぶ。光のにじみとフロントガラスの雨粒は G3 で結んだ、下の節）。
- **プリセットは保存せず毎回求める。** 解像度がどの 2 つのプリセットでも違うので、行の値から一意に決まる（Web は preset を保存し、一致の先頭を取る。結果は同じ）。
- **解像度は 1280 × 720 の倍率**（`resolutionFor`、0.75・1・1.5・2 = 540p・720p・1080p・1440p）。Web はウインドウの画素の倍率だが、Mac の描画先はウインドウの pt に依らない画素数（`fitWindow`、Retina を二重に掛けない）なので、固定の 720p に掛ける。
- **Mac だけの段 2.25（2880 × 1620）を残す。** 旧設定の「高精細 1620p」を選んでいた保存の画素を保つため（オーナーの決定）。どのプリセットにも当たらず カスタム と表示する。ラベル「高精細」は Web に無いので cmake の `macOptions_resolution` に置いた。
- **既定は 高**（1080p）。Web の PC の既定（最高、`defaultGraphics`）は読まない。高が移植前と同じ出力で、`--smoke` が初回ドローアブル 1920 × 1080 を要求し、QA の基準画像もそのまま使えるため。
- **保存の移行**: 保存は Web の `tod.graphics` と同じ形の `"graphics": {"preset":"high","resolution":"1.5"}` を書き、旧 `"quality"` は書かない（version は 1 のまま）。`graphics` が無い古い保存は `quality` の 0・1・2 を 720p・1080p・1620p の解像度に移す（同じ画素数）。
- **設定画面の行**は「高 1080p」（プリセット名と描画先の行数、どれにも一致しなければ カスタム）。クリックで画質画面（G2、下の節）を開く。
- **API の窓**（`--serve --window`）もデスクトップと同じく画質の画素数で描く。`capture` の大きさは要求の `width`・`height` のまま変わらない。
- **graphics.ts の形が変わったら構成で止める。** `GraphicsRules.cmake` には G2 以降も行を足していくので、読めなかった所を黙って落とさない。選択肢は 1 行の形と oxfmt が折り返した形の両方を読み、行の中の `value:` の数と読めた数が違えば止める。onReload は options の後ろに書かれても読む（行の範囲は次の `key:` まで）。PRESETS と PRESET_LABEL（custom を除く）は 2 字下げの行をすべて id として読み、読めない行があるか両者の id が違えば止める。Mac の既定 `macDefaultPreset`（high）が PRESETS に無ければ止め、その添字を `defaultPreset` として出す（C++ で名前を引くと、無いときに -1 から先頭の 1620p になるため）。解像度の値が数でなければ止める（`Graphics.cpp` は倍率として読む）。`nativeGraphics` が GRAPHICS_ITEMS と違う順なら止める（設定画面の行の順を Web と揃える）。
- 次回起動で反映する行（Web の onReload から、Mac が即時に張り直す traffic を除いたもの）は `Game::graphicsLoaded`（起動時の設定）と比べて `restartRequired` を出す。G3 からアンチエイリアスがこの行になった（下の節）。

### 画質画面とタイトルの画質行（G2）

Web の 設定 › 画質（`src/game/graphicsPanel.ts` の buildGraphicsPanel）とタイトルのプリセット（buildTitlePreset）に当たる `Screen::Graphics`。行は `GraphicsRules.hpp` の `items[]` から作るので、`nativeGraphics` に行を足すと画面の行も増える。Web と違う所と理由:

- **選択ではなくクリックで次へ進むセル。** オーバーレイにポップアップのメニューが無く、設定画面のほかのセルもクリックで巡回するため。プリセットのセルは 最高→高→中→低→最高 と回り、カスタム へは行かない（Web も select の カスタム は disabled）。カスタム からのクリックは先頭の 最高 にする。
- **次回起動の行は名前の後ろに「＊」。** Web は「{label}（再読み込みで反映）」を付けるが、セルの幅（321）に入らず、Mac はページの再読み込みではなくアプリの再起動になるため。注記「＊ の項目は次回の起動で反映されます」と、起動時から変わったときの黄色の「アプリを再起動すると反映されます」は Mac 独自の文言なので Overlay に直書きした。いまの行（解像度）は即時なので、注記の行ごと出さない（G3 でアンチエイリアスが入ると出る）。
- **再読み込みボタンは作らない。** オーバーレイからアプリを起動し直せないため。
- **「いまの描画方式: {backend}」は ja.ts の `graphics.running` を cmake で読み**、{backend} に既存の表示値（GPU 名と Metal / Metal 4）を入れる。タイトルの行の「画質」は `title.graphics`、設定のセルと画面の題の「画質」は `settings.graphics`（index.html の 設定 › 画質 の見出し）を同じく cmake で読む。
- **タイトルの行はプリセットを変えずに画質画面を開く。** Web はタイトルの select でプリセットを直接選ぶが、クリックで巡回すると欲しくないプリセットを通り、解像度が変わるたびに窓の描画先がすぐ作り直されるため。
- **行のピッチは 67 で固定（設定画面のように詰めない）。** 箱の高さは注記ありで 250 + 67 × 行数なので、16:9 の窓（仮想キャンバス 860）に収まるのはセル 9 行（17 項目）まで。G3 以降で行が 9 行を超える変更では、`settings()` と同じく `860 - 2 × 24` を上限にピッチを詰めるか列を増やす。`checkGraphics` の配置の検査（下）が、超えたときに止める。
- **戻るは開いた画面に戻る。** 設定から開いたときは設定へ（`Game::graphicsFromSettings`）、タイトルから開いたときはタイトルへ。`previous` は設定の下の画面（タイトル・一時停止・道路）を持つので使えない。
- API: `action` の `graphics`（画面を開く）・`graphicsPreset`・`graphicsItem`（`index` の行。`index` が無いとき・負・行の外は `unknown_graphics` で断る。省くと 0 番の行が黙って進むのを避けるため）。G1 の暫定の `quality`（解像度の巡回）は、G1 が未マージのうちに改名した。

確かめたこと（G2）: `just test-mac` の `drive-tests`（checkGraphics に追加: 各行の末尾の次が先頭、行を 1 つだけ変えたとき needsRestart がその行の restart と一致、プリセットの巡回が順に回って カスタム を通らず元に戻る、カスタム からは先頭、解像度のセルの値「高 1080p」「高精細 1620p」、設定→画質→戻る→設定→戻る→タイトル、タイトル→画質→完了→タイトル、範囲外の行の添字で変わらない。オーバーレイの配置: 1920 × 1080・1100 × 860・2560 × 1080 で描き、タイトルと設定に `Action::Graphics` の region が 1 つずつ、画質画面にプリセットのセルが 1 つ・`graphicsItem` が行ごとに 1 つで option が添字と一致・戻るがあり、3 画面とも全 region がキャンバスに収まって重ならない。タイトルの行とプリセットのセルの中心を `Overlay::activate` で押すと、画面が開きプリセットが進む）と `api-settings`（settings.jsonl に画面の開閉と 2 つのセルを追記、graphics_changed が 6 件、settings-refused.jsonl の範囲外と `index` なしの graphicsItem が unknown_graphics）。配置の検査は、タイトルの行の region を外す・画質画面のセルの option を 1 ずらす・タイトルの行を 16 上げて 操作方法 / 設定 に重ねる、の 3 通りで `drive-tests` が止まることを確かめた（行が 1 つのいまは、行どうしの option の取り違えまでは区別できない）。`--serve --window` のセッションで画質画面とタイトルを 1920 × 1080 で撮影し、行の並び・描画方式の行・完了の位置と、タイトルの画質行が既存のボタン・下部の状態表示と重ならないことを見た。「＊」と注記は、次回起動の行がまだ無いので撮影では確かめていない。

確かめたこと（G1）: `just test-mac` の `drive-tests`（checkGraphics: 既定=高=1920 × 1080、各プリセットの解像度、withItem の未知の値・行、1620p が カスタム、parseGraphics の空・preset のみ・不正値・旧 quality、save→restore の往復と旧保存の移行、設定の行の巡回）と `api-settings`（settings.jsonl の期待値、graphics_changed が 5 件、settings-refused.jsonl の 4 要求が unknown_graphics で断られ状態が 高 のまま）。`out/drive --smoke` の初回 `drawable_resized` が 1920 × 1080。`--serve --window` のセッションで 低 にすると窓の `drawable_resized` が 960 × 540、2.25 で 2880 × 1620 になり、設定画面の行が「低 540p」「カスタム 1620p」「高 1080p」と出ることを撮影で見た（構成の検査を足した後にも 低・1620p を撮り直し、同じ表示と drawable_resized を確かめた）。構成の検査は、graphics.ts の写しを変えて `cmake -P` で読ませて確かめた。選択肢を引用符の違う形で足す・PRESETS の id だけを変える・high を消す・解像度に "auto" を足す・id を引用符で囲む・`nativeGraphics` を逆順にする、の 6 通りすべてで止まった。折り返した選択肢と options の後ろの onReload は正しく読み、元の graphics.ts からは前と同じヘッダー（`defaultPreset` の行が増えただけ）が出た。描画の中身（影・ブルームなど）がプリセットで変わることはまだ確かめていない（未配線）。

### 影・アンチエイリアス・光のにじみ・フロントガラスの雨粒（G3、2026-12-22）

Web の `src/device.ts`（`shadows: g.shadows !== "off"`・`shadowMapSize`・`antialias`）、`src/world/bloom.ts`（`GRAPHICS.settings.bloom`）、`src/game/cockpit.ts`（`rainGlass === "off"` で進めない）に当たる。`nativeGraphics` に 4 行を足し、Game から描画へは `Frame::effects`（`Effects`）で渡す。（訂正）以前は「リプレイが録った時の値を持つ既存の箱」と書き、リプレイは録画したときの画質で描いていたが、Web と違うので G4 のレビューの 3 回目で直した（下の G4 の節の「リプレイは今の画質で描く」）。

- **影**: `Effects::shadowMap`（`shadowMapSize`: off は 0、数はそのまま）。レンダラーは影テクスチャの一辺を `Resources::shadowSize` に持ち、フレームの先頭で違えば `wait()` の後に作り直す（`shadow_map_ready` に一辺と `durationUs`）。off のときは作り直さず古い地図を残し、直接描画は「Sun shadow」パスを飛ばし（投影する chunk も選ばない）、Metal 4 は影のビュー（`ActiveViews::shadow`）を立てない。シェーダーは `Uniforms.lightUp.w`（地図の 1 texel、off は 0）が 0 なら `shadowAt` で 1 を返す。作り直した地図は Metal 4 の引数表と residency set が古い方を持つので、`GpuDriven::retarget()` で全スロットを `dirty` にする（色の `colorKey` のような resource ID の比較にしないのは、解放したテクスチャの ID が新しい方に再利用されうるため）。既定 2048 は C++ に書かず、`GraphicsRules.cmake` が PRESETS.high.shadows を `graphics::defaultShadowMap` に出す（`Effects` の既定と最初のテクスチャ）。
- **Uniforms を 224 → 256 バイトにしなかった（計画と違う）。** `CullView` は `Uniforms` + 32 バイトで、ビューを 256 バイト間隔に置いて同じアドレスを constant と device の両方で読む前提（`Cull.metal`・`GpuDriven.cpp`）。256 にすると `CullView` が 288 になり、間隔の作り直しが要る。影は既存の `lightUp.w` に載るので広げなかった。G4（空の映り込み・夜の窓・雨の路面）は読まれていなかった `sky.w` に載せたので、間隔は変えずに済んだ（下の節）。
- **アンチエイリアス（次回起動）**: `Renderer(catalog, mode, antialias)` で 4× MSAA か 1 サンプルかを決め、パイプラインもその数で作る。デスクトップは保存の読み込みより先にレンダラーを作るので、`savedGraphics(path)`（`storedGraphics` を共用）で画質だけ先に読んで渡し、`Game::graphicsLoaded` にも同じ値を入れる（`--smoke` は既定）。API は窓なしなら次の capture の前にレンダラーと Scene を作り直し（`Automation::prepareRenderer`。再起動に当たる）、作った時の画質の「次回起動の行」を `graphicsLoaded` に写す（`matchLaunch`）。窓あり（`--serve --window`）は `TestWindow` がレンダラーを持つので作り直さず、`restartRequired` のまま。`--benchmark` と `--compare-renderers` に `--antialias on|off`・`--shadows 4096|2048|1024|off` を足した。
- **光のにじみ・フロントガラスの雨粒は画質の行へ一本化した。** 以前は `Preferences::bloom`・`Preferences::rainGlass` という別の設定で、プリセットが動かせなかった。いまは `prefs.graphics` だけが値を持ち、`Preferences::bloom()`（`optics::bloomIndex` の添字）と `rainGlass()` で読む。ブルームの描画（10a の連鎖、`bloom.ts` の MODES）は変えていない。旧来の入口は別名として残した: `configure` の最上位の `bloom`・`rainGlass`、`action` の `bloom`・`rainGlass`、`state.options.bloom`・`rainGlass`（optics.jsonl・cabin-rain.jsonl と録画ログが使うため）。いずれも `setGraphics` を通るので `graphics_changed` が出て、プリセットは カスタム になりうる。設定画面の 2 つのセルは外した（画質画面の行と二重になるため。Web も 画質 パネルにだけある）。生成していた `cabin::rainGlassLabel` と `optics::bloomLabel` は使い手が無くなったので消した。
- **保存の移行**: 保存は `graphics` の中にだけ書き、最上位の `bloom`・`rainGlass` は書かない。読むときは `graphics` の行 → 最上位の旧キー → 保存したプリセットの値、の順（旧キーを見ないと、雨粒を切っていた人に 高 の ON が戻るため）。
- **既定の画素は変わらない。** 高の 4 行は移植前の固定値（影 2048・MSAA 4×・ブルーム high・雨粒 ON）と同じ。変更前の HEAD（3c452bf5）で撮った夜の追従・昼・雨の運転席（`--script` の metal4、1920 × 1080）と、変更後の同じ 3 枚が `cmp` でバイト一致した（変更前どうしも 2 回撮って一致を確かめてから比べた）。
- **影 off でも車の足元の暗がりは残る。** 自車の接地の影（`Drive.metal` の `cityGrid.w`）は太陽の影の地図ではない Mac 独自の近似なので、影の行では消さない。

確かめたこと（G3）: `just test-mac`（`drive-tests` の checkGraphics に追加: 高=影 2048・ブルーム high・雨粒・AA、`Frame{}` の既定が高、最高 4096・中 1024・off 0、中のブルーム low、低は影・ブルーム・雨粒・AA なし、次回起動の行はアンチエイリアスだけ、`Game::view` が画質の影・ブルーム・雨粒を Frame に渡す、`savedGraphics`。checkSettings: ブルームの各値の往復と最上位キーを書かないこと、旧キーの移行、`graphics` の行が旧キーに勝つ、保存なし・低のプリセットだけの保存、`Action::Bloom` の巡回と カスタム、設定画面に 2 つのセルが無いこと。`api-settings`: settings.jsonl に既定の 4 行、低で影 off・AA off・`restartRequired` true、最高 4096、影だけ変えて カスタム→戻して 最高、プリセットの後に行、最上位の bloom・rainGlass、`action bloom`、graphics_changed 10 件）。`just check-mac-graphics`（graphics.jsonl を撮影し CheckGraphics.cmake: 高 msaa 4・shadowMap 2048・bloom high・rainGlass、低 1・0・off・false、最高 4096、`restartRequired` が低の後 true で capture 後 false、`metal_ready` の samples 1、`shadow_map_ready` が 4096→2048→1024→2048 の 4 件（昼に、描画済みのレンダラーの上で 最高→高→1024→off→2048 と変える）、作り直した 2048 の地図で撮った 2 枚が新しいレンダラーの 高 と SHA-256 で一致し、最高・1024・影なしは 高 と違う、昼の平均輝度 低 0.409 > 高 0.326（影が消える）、夜 高 0.224 > 低 0.219（ブルームが足す）、雨の運転席で雨粒 off なら glassPasses 0。同じシナリオを `TOKYO_RENDERER=direct` でも流して同じ検査を通し、続けて `--compare-renderers --antialias off --shadows off` を `MTL_SHADER_VALIDATION=1` で 20 ケースとも一致。Metal 4 のシナリオは `MTL_SHADER_VALIDATION=1` でも一度流して違反なし）。`just check-renderers`（既定、main を取り込んだ後に 40 行とも ok）。`out/drive --check` と `just check-mac-optics`（旧来の `configure` / `action` の bloom・rainGlass でブルームと雨粒の画素を見る）も通した。撮影は目で見た: 低で建物と街路樹の影が消え、夜のテールランプのにじみが消える。最高と高の昼は 1920 × 1080 のうち 20,594 画素（約 1%）が影の縁で 8 段より大きく違う。画質画面に 6 セル（プリセット・解像度・影・光のにじみ・フロントガラスの雨粒・アンチエイリアス＊）と注記「＊ の項目は次回の起動で反映されます」が出て、設定画面から 2 セルが消えた。

gpuMs の実測（Apple M2 Max、Metal 4、`--benchmark --preset drive --frames 300`、平均 / p95）: 高 1920 × 1080 で 4.50 / 4.88 ms。低の 4 行（影 off・AA off・ブルーム off・雨粒 off）を 1920 × 1080 で 3.16 / 3.47 ms、低の解像度 960 × 540 で 1.77 / 2.05 ms。最高（影 4096）2560 × 1440 で 6.83 / 7.51 ms。

### 空の映り込み・夜の窓・雨の路面（G4、2026-12-22）

Web の `src/world/environment.ts`（updateReflections と REFLECTIONS）、`src/world/facade.ts`（emission の flat・lit・rooms）、`src/world/streetLights.ts`（wetMode の off・simple・full）に当たる。`nativeGraphics` に `reflections`・`windows`・`wetRoads` を GRAPHICS_ITEMS の順に足した（`resolution shadows reflections bloom windows wetRoads rainGlass antialias`）。

- **3 行はシェーダーの「段」として渡す。** `GraphicsRules.cmake` の `levels_<key>`（off/low/high・flat/lit/rooms・off/simple/full）が選択肢の名前を 0（いちばん簡素）〜 2（いちばん豊か）に結び、graphics.ts の選択肢がこの 3 つと違えば構成で止める（並び順で数えると、選択肢の追加や改名で段が黙ってずれるため）。C++ は `surfaceLevel`、`Effects::reflections`・`windows`・`wetRoads`、既定は PRESETS.high から出す `graphics::default_<key>`（`Frame{}` も 高）。
- **Uniforms は広げず `sky.w` に載せた（計画と違う）。** 計画は G3 が `Uniforms.surface` を用意する前提だったが、G3 は `CullView` の 256 バイト間隔のために広げなかった（上の節）。`sky.w` は運転席の印を持っていたが、フロントガラスの雨粒が resolve から抜けて（15-D）以来どのシェーダーも読んでいない。そこへ `reflections + 3 × windows + 9 × wetRoads`（0〜26、float で正確）を入れ、`Drive.metal` の `surfaceLevels` が戻す。`reflection()`・`mirror()` は Uniforms を写すので、反射のキューブとルームミラーも同じ段で描く。
- **空の映り込み 高**: 移植前のまま（車が 1.65 m 動くか時刻が 0.025 h 進むとキューブ 6 面を描き直す）。**低**: その距離と時刻の幅を REFLECTIONS の `low.step / high.step`（3）倍にする（4.95 m）。Web の低は地図を 64 texel に小さくもするが、Mac のキューブは 192 texel のミップを路面・窓・車体が粗さで読み分けるので、小さくすると 高 と同じ段の絵がぼける。描き直す間隔だけを Web の比で伸ばした。**なし**: `updateProbe` が false を返してキューブを描かず（直接描画は `reflectCity` を呼ばず、Metal 4 は `ActiveViews::cube` が立たない）、`probeHour = -1` にして、次に 低・高 に戻ったフレームで必ず描き直す。シェーダーはキューブを読む 4 か所（`cityReflection` を通る窓・水面・濡れた路面と、直に読む車体・ガラス）で `studio()` を返す。
- **キューブは描いたときの夜の窓の段を覚え、段が変わると描き直す（レビューで直した）。** キューブの壁（`surroundings`）は `surfaceLevels(g).y` で窓を灯すので、flat ではキューブの窓も 1 色になる。以前の `updateProbe` は再利用の条件に位置・時刻・雨・`dayOff` しか見ず、停車中に flat へ切り替えると、車が 1.65 m（低は 4.95 m）動くまで rooms の窓を映したキューブが残った（画質画面は停車・一時停止中に開くので、切り替えた直後は必ずこの状態。レビューの実測で、最初から flat の絵と高の後に flat にした絵が 960 × 540 の 165,482 px で違った）。`probeWindows` に段そのもの（0〜2）を持たせ、条件に足した。lit と rooms はキューブでは同じ絵なので、flat かどうかだけを見れば足りるが、「同じ設定なら同じキューブ」をキューブがどの段を見分けるかに依らず保つため、段の全体で比べた（lit と rooms を行き来すると 1 回余分に描く）。
- **なしは Web のスタジオ光を、environment.ts が決める明るさで映す。** Web のなしは灰色の部屋（`gpu/program.ts` の `STUDIO`。真下 0.18 から真上 (0.68, 0.72, 0.79) へ光線の高さで混ぜる）。`environment.ts` はこの部屋の明るさ（`scene.environmentIntensity`）を、夜 0.06・晴れの昼 0.5 × `DAYLIGHT_BALANCE.sky`（0.25）・曇りの昼 0.35・低い太陽で +0.1（`STUDIO_LIGHT`）にし、トンネルでは `1 − SHELTER_SKY_CUT`（0.08）倍にする。ところが Web の描画（`gpu/device.ts` の draw）は環境の地図が無いと `screen.w` に −1 を渡し、シェーダーはスタジオを強さを掛けずに返すので、Web の画面ではスタジオが時刻にもトンネルにも依らず昼の明るさで光る（2026-12-22、コードで確認。Web の画面は撮っていない）。Mac は `environment.ts` の意図のほうを移した: `studio()` は部屋の勾配 × `STUDIO_LIGHT` の式（昼は `g.sun.w`、曇りは `g.up.w`、低い太陽は `g.sky.x`）× 遮蔽（`g.shadowCenter.w`）で `SHELTER_SKY_CUT` を引く。値は 3 つの TS から `GraphicsRules.cmake` が読み、シェーダーの前に `#define` で置く（`STUDIO` と `STUDIO_LIGHT` は Web 側で名前を付けて export し、`SHELTER_SKY_CUT` は export を足した。値は変えていない）。Mac だけの倍率は置かない: Web の値のままで晴れの昼の店先のガラスが 高 の 1.04 倍、上の階のガラスが 1.01 倍、俯瞰の全画面が 1.01 倍になった（Web の skyLight.ts も、晴れの昼のスタジオと空の地図をほぼ同じ明るさに置いている）。
- **なしのスタジオの入力は environment.ts と 2 点違う（コードで確認、画素では確かめていない）。** (1) 曇りの割合を雨の強さ（`g.up.w` = `Frame::rain`）からそのまま取るので、Mac だけの小雨（`Preferences::rain` が 0.36）では曇り 0.36 になる。Web の雨は有るか無いかで、雨なら `overcast` が 1 へ向かう（environment.ts の `cloudTarget`）。Mac の空（`Drive.metal` の雲の量・星）も同じ `g.up.w` で曇るので、スタジオだけを `isRaining` の 2 値にすると、小雨の空とスタジオの曇り方が食い違う。(2) Web のスタジオは拡散の環境光（`gpu/program.ts` の irradiance）にも使われるが、Mac のなしが替えるのは鏡面の映り込みの 4 か所（`cityReflection` と、キューブを読むほかの 3 か所）だけで、拡散の環境光は映り込みの行に依らず Mac の空の式（`skylight()`）のまま。
- **以前は空の色（`skyWith`）を返していた（誤りとして訂正）。** 空の色の地平は空でいちばん明るく（昼 (0.78, 0.9, 1.08)）、水平・下向きの光線（キューブなら通りや壁が映る向き）まで地平の色になるので、昼の店先のガラスが白い板に、俯瞰のカーテンウォールが白に近い淡色になった（左の店先 高 0.321 → 0.508、俯瞰の全画面 0.497 → 0.568）。屋根も見ないので、アンダーパスの中でも車体とガラスが昼の空で光った（車体の矩形 0.176 → 0.238）。スタジオに替えた後はそれぞれ 0.335、0.503、0.163。夜の車体は 高 0.115 に対し 0.141、雨の夜は 0.132 に対し 0.152 で、キューブに映る暗い街より少し明るい（夜 0.06 の灰色の部屋のため）。
- **夜の窓 rooms**: 移植前のまま。**lit**: 店先のガラスの奥の部屋（`groundFloor` の `interior()`）を描かない。Mac の部屋の奥行きは 1 階の店先にだけあり（Web は上の階の窓にもある）、上の階の窓の点灯のばらつきはどの段でも残る。部屋の代わりに、店先は平らな明かりになる。明るさは近く（rooms が部屋を描く 82 m 以内）で部屋の平均（`ambient × 0.3`）、82 m より先で rooms と同じ `ambient × 0.45` なので、夜の lit と rooms は遠くで同じ絵、近くで同じ平均になる。店の灯り（`ambient` のうち開いた区画の項）は、どの距離でも昼に facade.ts の `SHOP_DAY_SHOWN`（0.12）倍へ落ちる（`night + (1 − night) × SHOP_DAY_SHOWN`。Web の `fShop × SHOP_DAY_SHOWN` も距離に依らない。値は `FarLightRules.cmake` が facade.ts から読む。Web 側は export を足しただけで値は変えていない）。最初の直しでは昼の割合を近くにだけ掛けたが、昼の開いた区画が近く 0.033 × tint、遠く 0.137 × tint となり、遠ざかると店先が約 4 倍明るくなったので、どの距離にも掛けた（近くの矩形の値は変わらない）。**以前は近くでも `ambient × 0.45` をそのまま出していた（レビューの 4 回目で誤りとして訂正）**: 部屋の絵より明るく、昼にも減らないので、近くの 1 階の店先が昼も夜も 高 より明るい不透明な板になった（晴れの昼の店先の矩形 leftShop / rightShop で 高 の 1.19 倍 / 1.17 倍、晴れの夜で 1.31 倍 / 1.23 倍。その頃の夜の全画面の平均輝度は rooms 0.2173、lit 0.2239、flat 0.2242。映り込みなしは 0.2128、路面 簡易 0.2163 で暗い側）。直した後は晴れの夜で 1.05 倍 / 1.01 倍（全画面 lit 0.2178、flat 0.2168）、晴れの昼で 0.77 倍 / 0.74 倍。**昼に 高 より暗いのは Mac の rooms との差**: Web は rooms の店先も昼は `SHOP_DAY_SHOWN` 倍に落とすが、Mac の rooms（高）は移植前の絵を保つため落とさない。0.3 は Mac の `interior()` の平均に合わせた Mac だけの値で、晴れの夜の店先の矩形を 0.30 と 0.22 で撮って（0.30: 1.05 / 1.01、0.22: 0.89 / 0.88）決めた。低（映り込みなし・flat・簡易）の夜は窓の行が明るくする分を映り込みなしが打ち消し、高 とほぼ同じになる。**flat**: 点いた窓を 1 色にする（色温度・ブラインド・明るさのばらつきを使わない）。色は facade.ts の `FLAT_WINDOWS.colour` を構成時に読み（Web 側で名前を付けて export した。値は変えていない）、明るさはその用途の窓の平均（`paneMean(home)`。住宅と事務所で分ける）の輝度に合わせる。遠景（`FarSkyline`）も用途ごとに `paneMean` で灯るので、近景と遠景の継ぎ目で明るさが揃う（最初は住宅にも事務所の平均を使い、住宅の窓が遠景より約 13 % 明るかった。レビューの 3 回目で直した）。1 階の店先（`groundFloor`）も flat では夜に同じ色相にし、明るさは区画ごとの `ambient` の輝度のままにする（Web の flat も店先の帯を `FLAT_WINDOWS` の 1 色で灯す: facade.ts の `fLit = fShopOpen`）。色相は `1 − day` で混ぜ、昼は区画ごとの色に戻す（Web の flat の発光は `night` を掛けるので昼は 0。昼に色相を掛けると、晴れの昼の店先のガラスが一面の黄土色になった。レビューの 4 回目で直した）。Mac の flat は昼も lit と同じ `SHOP_DAY_SHOWN` 倍の灯りを残す（Web は 0）: Mac の flat は上の階の窓も時刻の割合で灯す（下の段落）ので、店の明るさも lit と同じ時刻と昼の割合にそろえた。以前は店先だけ区画ごとの暖色〜寒色が残り、左右の建物の 1 階が白っぽい灰色とベージュに分かれた。Web の倍率 1.2 は Web の灯り（USE_POWER）に対する値なので使わない。
- **flat の点灯率は Web と違う。** Web の flat は時刻に依らず 4 割の窓を点ける（`step(0.6, hash)`）。Mac は時刻と建物の割合（`g.windows`、`buildingShare`）のまま。遠景（`FarSkyline`）が時刻の割合で灯るので、近くの壁だけ 4 割にすると、近景から遠景へ移る所で明るさが変わるため。
- **リプレイは今の画質で描く（レビューの 3 回目で直した。G4 より前からの差）。** `Game::frame()` はリプレイ中、録った `Frame` を返す。以前は `effects` ごと録画したときのまま返したので、高 で走って 低 に下げてからリプレイを開くと、影 2048・ブルーム high・キューブの描き直し・店先の部屋・水たまりが 高 のまま描かれ、録画が設定の切り替えをまたぐと再生の途中で影の地図とキューブが切り替わった。Web のリプレイ（`src/game/replay.ts`）は姿勢だけを録り、描画はその時の `GRAPHICS.settings` で行う。いまはリプレイの分岐で `effects`（`Game::effects()`、`view()` と同じ関数）、フロントガラスの雨粒の有無（`Frame::glass`）、遠くの車の光の届く距離と点き方（`far.reach`・`far.lit`。点き方は録った時刻と雨で、今の行から求める）を今の設定から作り直す。時刻と天気は録ったままにした（画質の行ではなく、Mac のリプレイが元から録っている走行の状態のため）。
- **雨の路面 full**: 移植前のまま（水たまりと波紋の反射）。**simple**: 水たまりと波紋をやめ（反射の向きを揺らさず、粗い側の膜だけ）、濡れて暗く艶が出ることと街灯の筋は残す（Web の simple: 膜だけ）。**なし**: 舗装（アスファルト・区画線・縁石・点字ブロック）の濡れ（暗さ・艶・反射・街灯の筋・テールランプの路面のにじみ）を 0 にする。空・霧・降る雨・水面のさざ波は `rain` のまま（Web のなしも路面を乾かすだけ）。Web のなしは壁の濡れ（facade の uWet）も 0 にするが、Mac の壁には濡れが無いので何もしない。

確かめたこと（G4）: 既定の画素は変わらない。G3 の先端（c8565e48）で撮った夜・雨の追従と俯瞰、雨の運転席（marunouchi-rain と同じ手順）の 3 枚を Metal 4 と `TOKYO_RENDERER=direct` で撮り（それぞれ 2 回撮ってバイト一致を確かめてから）、変更後の同じ 6 枚が `cmp` でバイト一致した。`just test-mac`（checkGraphics に追加: 高・最高は {2, 2, 2}、中 {1, 1, 1}、低 {0, 0, 1}、`Frame{}` は 高、各行の選択肢がそれぞれ別の段、off=0・lit=1・full=2、`Game::view` が段を Frame に渡す。toJson と changedRows の 8 行）。`just check-mac-graphics`（雨の夜に 高 → なし → 低 → flat → 路面なし → 高 と撮り、capture の `render.reflections`・`windows`・`wetRoads` が各段、低は 高 と同じ絵（同じ場所では同じキューブ）、なし・低の後の 高 も 高 とバイト一致（なしと低が、何も動かない所で 高 のキューブを変えない。戻ったときに描き直すことは、レビューの後に Metal 4 の `icbExecutions` で数で確かめるようにした。下の段落）、なし・flat・路面なしは 高 と違い、車体の輝度・窓の輝度が変わり、路面なしの道は 0.162 で濡れた 0.316 より暗い。低の夜は窓の行（上の lit・flat の店先）で明るくなり、映り込みの行で暗くなる（当時は空の色の映り込みで 高 0.2173 < 低 0.2194、スタジオに替えた後は 低 0.2171）ので、ブルームと影の明暗の検査は、その 1 行だけを変えた撮影（`night-bloomless`・`day-shadowless`）との比較に替えた。中の値（低・lit・簡易）も検査に入れた: lit は rooms とも flat とも違う絵、路面は 乾き 0.162 < 簡易 0.291 < 水たまり 0.316 の順に明るい。低がキューブを描く回数は、同じ走行（`--benchmark --frames 600`、保存の地図なし）を 高・低・なし で回し、Metal 4 のキューブの 6 回の実行（`icbExecutions` の平均のなしからの増分）で 低 が 0 より多く 高 の半分以下であることを確かめる。直接描画でも同じ検査を通し、`--compare-renderers --antialias off --shadows off --reflections off --windows flat --wet-roads simple` が `MTL_SHADER_VALIDATION=1` で全ケース一致）。`just check-renderers`（既定、全ケース ok）。撮影は目で見た: なしで道と車体に街が映らず灰色の部屋の光だけ、flat で上の階の窓が同じクリーム色、lit と flat で店先の奥の部屋が消える、路面なしで雨の夜の道が乾いた暗いアスファルトになる、低の運転席に破綻なし、画質画面に 9 セル（プリセット＋8 行）が 2 列 5 段で収まる。

確かめたこと（G4 のなしの訂正、2026-12-22）: 直す前の HEAD（1f17410f）で、晴れの昼（graphics.jsonl と同じ場所）・俯瞰・夜・雨の夜・夕方と、保存の地図のアンダーパス（underpass.jsonl の east の warp から自動運転で 7.5 秒、/road/underpass が true）を 高 となしで撮り、レビューの値（左の店先 0.321 → 0.508、俯瞰 0.497 → 0.568、車体 0.176 → 0.238）を再現した。検査を先に足し、古い `studio()` で `just check-mac-graphics` が「店先がなしで 1 割より明るい」で止まることを確かめてから直した（最初の検査で止まるので、残りの検査が古い式で止まることは各撮影の値で確かめた: 俯瞰 0.568 > 0.547、アンダーパスの車体 0.238 > 0.176）。遮蔽の引き算を外した変異（`open` を常に 1）では、アンダーパスの車体が 0.189 で 高 の 0.176 を超え、検査が止まる。`just check-mac-graphics` に足した検査: 晴れの昼に映り込みの行だけを off にした撮影（`day-reflectionless`）の左右の店先・上の階のガラス、俯瞰（`overhead-reflectionless`）の全画面が 高 の 1.1 倍以下。`studio-underpass.jsonl`（保存の地図、`tiles` の引数）で、なしの車体が 高 より明るくない（0.163 と 0.176。古い式では 0.238）。どれも Metal 4 と直接描画の両方で通る。既定（高）の画素は、同じ 6 枚（昼・俯瞰・夜・雨・夕方・アンダーパス）の SHA-256 が直す前と後、Metal 4 と直接描画で一致した。Web 側は値を名前に括り出しただけで、生成する WGSL は `vec3f(.18)` が `vec3f(0.18)`、`vec3f(.68,.72,.79)` が `vec3f(0.68,0.72,0.79)` になる（同じ値）。`just check-webgpu` は Chrome を開けない環境なので流していない。

確かめたこと（G4 のレビューの 2 回目、2026-12-22）: `graphics.jsonl` の雨の夜で、flat に切り替えた撮影（`flat-windows`）の後に 映り込み なし（`flat-reflectionless`）→ 高（`flat-windows-fresh`）と撮り、2 枚がバイト一致することを `just check-mac-graphics` で求めた。直す前のビルドでは、この比較より先に「rooms に戻った `rain-high-again` が `rain-high` と違う」で止まった（`flat-windows-fresh` が描いた flat のキューブが lit・rooms の間も残ったため。夜の窓の段をキューブが覚えていないことの別の現れ）。直した後は Metal 4 と直接描画の両方で通る。Metal 4 では、キューブの 6 面が `icbExecutions` の 6 回に当たるので、なしの直後の 低（`low-reflection`）、flat に切り替えた `flat-windows` が `no-reflection` より、`flat-windows-fresh` が `flat-reflectionless` より、それぞれちょうど 6 多いことも求めた（実測 7 と 1。直す前は `flat-windows` が 1 で描き直していなかった）。映り込み なしの下限も足した: 晴れの昼の車体の矩形（0.44〜0.56 × 0.6〜0.7）で、なしが 高 の 0.6 倍以上（実測 0.2156 と 0.2697）。上限の検査だけでは `studio()` が 0 を返しても通るため。夜の車体は なし のほうが明るい（上の訂正の段落）が、そこを下限に使うと既知の差を性質として固めてしまうので、昼の比にした。

確かめたこと（G4 のレビューの 3 回目、2026-12-22）: リプレイ: `just test-mac` の checkGraphics に「夜に 高 で 4 秒走ってリプレイを開くと、録った絵の影 2048・遠くの車の光が点いている。開いたまま 低 と遠くの車の光 なしにすると、同じ録画の `frame()` が影 0・ブルーム off・{0, 0, 1}・雨粒なし・遠くの光 0」を足した。リプレイの分岐の 4 行を外したビルドでは「a replay draws with the 画質 of now」で止まることを確かめた。`graphics.jsonl` の最後にも、高 に戻して 1 秒走った後にリプレイを開き `replay-high`（高）、開いたまま 低 にして `replay-low` を撮り、`render` の段が 低（MSAA 1・影 0・ブルーム off・雨粒 off・off flat simple）であることを `CheckGraphics.cmake` で求めた（Metal 4 と直接描画の両方で通る）。直前の `configure time` で街を作り直すとリプレイが消える（`changeCity` の `replay.clear()`）ので、1 秒走らせてから開く。flat の店先: 雨の夜の flat を撮り、上の階の窓と左右の建物の 1 階の店先が同じクリーム〜ベージュの色相になったことを目で見た（直す前は白っぽい灰色とベージュ）。flat を変えた後も `check-mac-graphics` の flat の検査（`flat-windows` と `flat-windows-fresh` のバイト一致、窓の輝度の変化、`icbExecutions` の差 6）はすべて通った。既定（rooms）と lit の画素は変わらない: アプリの Resources の `Drive.metal` だけを直す前（cc30a943）のものに差し替えて、雨の夜の追従（rooms と lit）・夕方の雨の運転席・晴れの昼の俯瞰の 4 枚を Metal 4 と直接描画で撮り、変更後の同じ 8 枚と `cmp` でバイト一致した（同じ差し替えで flat の 1 枚は違ったので、差し替えは効いている）。`check-mac-graphics` の撮影は `.qa/mac/graphics-shots` に書き、検査が通ったら消す（以前は `.qa/mac/api` に 1 回約 85 MB ずつ溜まった）。`compare-low` も通ったら消す。

確かめたこと（G4 のレビューの 4 回目、2026-12-22）: `graphics.jsonl` に晴れの昼の lit・flat（`day-lit`・`day-flat`）と晴れの夜の lit・flat（`night-lit`・`night-flat`）を、`day-high`・`night-high` と同じ場所・同じ矩形（leftShop・rightShop・upper）で足し、`CheckGraphics.cmake` で店先の矩形が 高 の昼は 0.7〜1.1 倍、夜は 0.9〜1.1 倍にあることを求めた（`night-high` に矩形を足しても絵は変わらない）。先に検査を足し、直す前のシェーダー（885e97d8）で撮った結果で「昼の leftShop が lit で 1 割より明るい」（382351 対 321116）で止まることを確かめてから直した。昼の割合だけを入れた途中の版（近くも 0.45 のまま）は、昼 0.85 / 0.83 倍で通るが、夜は 1.31 / 1.23 倍のままで夜の上限に掛かる。直した後の値は Metal 4 と直接描画で同じ（昼 lit・flat 0.2463 / 0.1997 対 高 0.3211 / 0.2681、夜 lit 0.2815 / 0.2734、flat 0.2806 / 0.2732 対 高 0.2673 / 0.2703。昼は lit と flat が同じ輝度: flat の色相は夜の項にだけ掛かる）。高（rooms）の画素は変わらない: 直す前と後のビルドで同じ `graphics.jsonl` を Metal 4 と直接描画で流し（直す前のビルドと、origin/main を取り込んだ後に昼の割合をどの距離にも掛ける前と後のビルドで 2 回）、rooms の撮影すべて（晴れの昼・最高・1024・影なし・夜・ブルームなし・雨の夜・映り込みなし / 低・路面なし / 簡易・夕方の雨の運転席 2 枚・俯瞰 2 枚・リプレイ 高）が `cmp` でバイト一致した。違ったのは lit・flat・低 を含む撮影だけ。上の 3 回目の段落の「lit の画素は変わらない」は 3 回目の変更についての記録で、4 回目で lit の近くの店先は意図して変わった。下限が効くこと: lit・flat の近くの店先の明かりを 0 にした変異では、昼の店先が 高 の 0.58 倍 / 0.57 倍（leftShop / rightShop）、夜が 0.27 倍 / 0.39 倍で、昼 0.7・夜 0.9 の下限で止まる。撮影は目で見た: 昼の lit・flat の店先は近くも遠くも暗いガラス（黄土色の板は消えた）、夜の lit は 高 と同じ明るさの平らな店先、雨の夜の flat は上の階と同じ色相。撮影は確認後に消した。

映り込みの描き直し（Apple M2 Max、Metal 4、`--benchmark --tiles .qa/mac/tiles --preset drive --mode stages --frames 2400 --reflections …`）: キューブを描いたフレームは `icbExecutions` の平均（キューブの無いフレームは 2、あるフレームは 8）から 高 5.5 %（約 131 回）、低 2.0 %（約 47 回）、なし 0 で、低は 高 の 36 %（距離の比 3 にほぼ合う。走行は 600 フレームの 55.6 m を 4 周）。`passIntervalsMs.reflection` の平均は 高 0.043 ms、低 0.029 ms、なし 0.023 ms（別の回では 0.037 / 0.024 / 0.009）で、描かないフレームにも前後のパスの時刻の差が出るため、生の平均の比は 65 % 前後になり、計画の「平均が 高 の半分以下」は生の平均では満たさない。描き直しの回数は 3 分の 1 になるので、間隔は Web の比のまま（3 倍）にした。CPU（`--mode throughput --frames 2400`、2 回）: 変更前 0.168 / 0.184 ms、変更後 0.129 / 0.161 ms（平均、ほかのワークツリーのビルドと同時に計測）で悪化なし。

### 車と歩行者の数（G5）

Web の 画質 › 車と歩行者の数（`src/graphics.ts` の traffic 行、`src/device.ts` の TRAFFIC: 少 crowdScale 0.5・maxAiCars 10、普通 1・22、多 1.4・34）。`GraphicsRules.cmake` が TRAFFIC を読み（`trafficSteps[]`・`trafficBase`）、`Graphics.cpp` の `trafficDensity` が普通に対する比 `{cars, people}` を返す。Web と違う所と理由:

- **Web の絶対値ではなく比で使う。** Mac の交通は 358 m の範囲に湧かせる独自の上限（車はリセットで 62 台・補充で 60 台、歩行者は横断 52・全体 95・補充の閾値 65 人、`Traffic.cpp`）で動いており、Web の 22 台に合わせると 高 の街が薄くなり、録った台本（drive.jsonl・ginza.jsonl・再生の一致）がすべて変わる。普通を Mac の上限そのもの（比がちょうど 1.0）とし、少・多はその比を掛けて切り捨てる（車はリセット 28 / 62 / 62、補充 27 / 60 / 92、歩行者 全体 47 / 95 / 133）。cmake は 高 プリセットの traffic が普通でないと構成を止める。⑬（交通量）が Web の上限そのものへ移すときは、この比の写像を置き換える。
- **即時に張り直す（Web は再読み込み）。** `Traffic::reset` が街の交通を一度に作り直せるので、`Game::setGraphics` で比が変わり交通が ON なら `resetTraffic()`（設定の 車・歩行者 の ON と同じ手順）を呼ぶ。行に「＊」は付かない（`liveOnMac`）。保存の 少・多 は `restore` の最後に張り直す（コンストラクタが既定の 普通 で湧かせた後なので）。張り直しはログ `traffic_spawned`（比・台数・人数・`durationUs`）に残る。
- **比は `Traffic::density` に持ち、`reset` が受け取る。** `reset` の冒頭で `*this = Traffic{}` とするので、引数で渡して消した直後に入れ直す。`tick` の補充（60 台・65 人）もこの値で縮める（`reset` だけを縮めると、最初の補充で 少 が 60 台へ戻る）。
- **多 でもリセットで湧かせる車は 普通 と同じ 62 台まで。** 残りは `tick` の補充（0.65 秒ごとに 6 回、上限 92 台）に任せる。リセットは設定の変更だけでなく `Game::changeCity`（走行中に中心から `recentreDistance` = 238 m 離れるたび、メインスレッド）でも走り、最初の版のように 95 台を試行 741 回で一度に湧かせると、その 1 フレームが 普通 の約 2 倍になったため（下の負荷の節）。補充の湧く位置は 135〜315 m 先なので、増える車は遠くから現れる。少 はリセットでも自分の比（28 台）で止まる。
- **多 は遠くの歩道も多めに使う。** 歩道の人は 75 m より先の道の 1/3 にしか置かないため、普通 でも 95 人に届く前に候補が尽き（実測 92 人）、上限を上げるだけでは 多 が増えなかった（試作で 80 人。乱数の並びがずれて普通より少ない）。多 のときだけ 2 本目の乱数で残りの道も (比 − 1)/2 の割合で使い、使う割合を 1.4/3 にした（実測 111 人。車のリセットを 62 台に留めた後は乱数の並びが変わり、settings.jsonl の街で 98 人）。普通・少 では 2 本目を引かないので、乱数の消費順は変わらない。
- **道の両側の歩道は一緒に埋まる。** 上限の判定は道ごとなので、最後の道の 2 本目の歩道で 1 人超えうる（少 で 48 人）。普通 の動き（95 → 96 になりうる）を変えないため、判定はそのままにした。
- Web の crowdScale はベビーカー・歩道の自転車の上限にも掛かるが、Mac にはまだその人がいないので掛けていない。
- `--benchmark` と `--compare-renderers` に `--traffic many|normal|few` を足した。Game はコンストラクタで交通を湧かせるので、画質は代入ではなく `setGraphics` で渡す（既定では何も変わらずログも出ない）。その前に `graphicsLoaded` にも同じ画質を入れ、レンダラがその行で作られていることを示す（入れないと `--antialias off` で `graphics_changed` の `restart` が true と記録される）。

負荷（Apple M2 Max、2026-12-22、`.qa/mac/tiles`、昼晴れで停車、交通の tick は 1/30 秒ごと）: API で交通なしの 3600 tick（30 秒）と、交通ありで 600 tick 慣らした後の 3600 tick の `api_response` の `durationUs` の差を、900 回の交通の tick で割った。2 回ずつ測り、普通 219.9 / 219.2 us（車 60・人 66）、多 407.2 / 420.4 us（92・133）、少 58.3 / 59.4 us（27・48）。多 は普通の約 1.9 倍で、増分の約 0.19 ms は 60 fps の 1 フレーム（16.7 ms）の約 1%。描画は `--benchmark --renderer metal4 --preset drive --tiles .qa/mac/tiles --frames 1200 --traffic normal|many` を交互に 2 回: GPU の平均 普通 6.714 / 6.737 ms、多 6.911 / 6.304 ms、fps 423.0 / 423.1 → 411.9 / 412.9（約 −2.5%）、`instanceBytes` 169,444 → 204,189。多 の 2 回目は GPU が下がり CPU が 0.588 ms（他の回は 0.13〜0.15 ms）で、原因は確かめていない。その後、別のワークツリーのビルドが同時に動く中で 多・普通・多・普通 を測り直すと、fps 358 / 385 / 350 と 普通 422 / 363、GPU 7.3〜8.1 ms と揺れが差より大きく、比べられなかった。静かな回の差は CPU・GPU とも 10% の目安を下回る。

張り直し（`Traffic::reset`）の 1 フレーム: レビューで、最初の版（多 でリセットに 95 台・試行 741 回）は 多 の張り直しが 普通 の約 2 倍と分かった（ログ `traffic_spawned` の `durationUs`、同じ地点で 少・普通・多 を 15 回ずつ切り替えて 4 地点・2 回: 普通 の中央値 25.5 / 25.3 ms、多 54.0 / 54.1 ms。自動運転 3 経路の `changeCity` では 普通 16〜61 ms、多 25〜117 ms）。上の tick の平均だけでは見えない負荷で、10% の目安を超えていた。そこで 多 のリセットを 普通 と同じ 62 台・480 回に留めた。直した後（2026-12-22、`.qa/mac/tiles`、load average 約 8、API の `warp` で東京駅・銀座・東京タワーへ移る = `changeCity` と同じ張り直し、`configure` で比を変える張り直しも含め 普通・多 を 3 回ずつ）: 普通 23.8〜41.0 ms、多 24.6〜41.4 ms で、同じ地点どうしの差は 1 ms 未満（東京駅 31.8〜32.0 対 31.8〜32.5、東京タワー 40.1〜41.0 対 40.9〜41.4）。張り直しの時間は台数より地点で決まる。リセット直後の 多 は 62 台で、補充で 0.5 秒後に 63〜67 台、92 台に届くのは 3 地点で 6〜16 秒後。補充中の 60 tick（0.5 秒）の `api_response` は中央値 普通 2.2 ms・多 2.9 ms、最大 2.9 ms・4.9 ms で、補充の 1 回（6 台まで）は 1 フレームの数 ms に収まる。走行中の実効台数（同じ日、`.qa/mac/tiles`、自動運転の 東京駅→秋葉原 と 銀座→東京タワー の最初の 420 秒、1 秒ごとの `/traffic/cars`）: 普通 平均 60.3 / 60.5 台（最小 58 / 57）、多 平均 90.1 / 90.0 台（最小 63 / 64）、歩行者は 普通 81.7 / 83.0 人・多 115.6 / 114.5 人。その間の `changeCity` の張り直しは 普通 19.9〜57.5 ms、多 21.2〜55.0 ms で、同じ経路の同じ位置どうしでほぼ同じ。街なかの速さでは張り直しの間隔が補充の時間より長く、62 台に戻っても多くの時間は 92 台近くにいる。多 で 東京駅⇄秋葉原・銀座→東京タワー の 3 経路を到着まで走らせ、どれも違反 0・事故なしで、到着時 91〜92 台。これらから、多 に Mac 用の上限（台数を 普通 より下げる）は設けていない（未決 4）。高速道路のように張り直しの間隔が短い所では補充が満ちる前に戻りうるが、測っていない。

接地影（レビューの計測、参考）: 接地影は 96 体ぶん（`MetalRenderer.hpp` の 192 個と Cull の 96 ビット）で、あふれた分は黙って落ち、車を先に入れるので歩行者の影から消える。多 で地図のある 10 地点を 4 回ずつ `inspect`（半径 80 m、車からの距離）した最大は渋谷区道玄坂二丁目の 90 体（車 14・人 76）、普通 は自動運転 3 経路の最大で 72 体。⑬・⑭ で人や自転車が増えるときは、近い順に入れるかスロットを増やす。

既定（普通）の湧き方が変わらないことの根拠は、比がちょうど {1, 1} になる単体テスト（`Settings.cpp`）と、比 1 では上限が元の値そのもの・リセットの試行 480 回・歩道の 2 本目の乱数を引かないので乱数の消費順が変わらないコードにある。ctest の再生の一致（pilot-ginza・pilot-trace・schema-api）は同じバイナリで録って再生する決定性の確認で、G5 の前後の一致を比べるものではない。

確かめたこと（G5）: `just test-mac`（checkGraphics に追加: 普通 は高・中ともちょうど {1, 1}、各段が TRAFFIC の maxAiCars・crowdScale の比、低 は薄く最高は濃い、直線の街で同じ乱数の並びから 少 ≤ 普通 = 多 の車（多 のリセットは 普通 と同じ台数）・各上限以下（上限は `Traffic::carsAtReset` などを参照）、行を変えるとその場で張り直し、交通 OFF では湧かせず ON にした時に選んだ数で湧く、保存の 少 が起動の交通に効く。toJson と changedRows に traffic、次回起動の行はアンチエイリアスだけ。`api-settings`: settings.jsonl に start → 交通 ON → 普通 で 29 台以上 → 少 で 28 台以下・48 人以下・`restartRequired` false → 多 にした直後は 62 台以下、600 tick 後に 63 台以上・93 人以上（その街の 普通 は 62 台・92 人、多 は直後 62 台・98 人、600 tick 後 69 台）を追記、graphics_changed 12 件）。`--benchmark --traffic` の報告は `--check-schema benchmark` を通る。既存の台本（drive・ginza・再生の一致を含む ctest 18 本）は無変更で通った。撮影（最初の版、多 がリセットで 95 台を湧かせていた時）: 俯瞰で 少（車 28・人 48）と 多（95・133）を同じ地点で撮り、多 で車と歩道の人が増えていること、画質画面に 10 セル（プリセット＋9 行、「車と歩行者の数 多」、＊ はアンチエイリアスだけ）が 2 列 5 段で収まることを目で見た。

## ツールバー（⑳ T1、2026-12-22）

Web の右下のボタン列（`src/game/toolbar.ts` の ITEMS、33 個）を HUD に足した。`ToolbarRules.cmake` が ITEMS の順・id・ラベルとツールチップのキー（ja.ts から日本語）・wide を読み、`style.css` の `#hud-toolbar` からボタンの幅 120・高さ 34・間隔 6・文字 13 / キーキャップ 10・余白 8・列数 2 と、広い画面の列数 3、キーキャップ（`#hud-toolbar kbd` の min-width 1.6em・padding 1px 4px・枠 1px と白の不透明度 0.3・下辺 2px・角 4px・opacity 0.8、ラベルとの間隔はボタンの gap 6）を読む（`ToolbarRules.hpp`）。ボタンの大きさは HUD の論理座標（1100 × 860 が収まる倍率）で CSS px と同じ数にする。広い画面の条件（`min-width: 1400px` かつ `min-height: 760px`）は読まない（下の理由）。どの Mac の Action を呼ぶかは `Toolbar.cpp` の表で、名前では写さない。Web と違う所と理由:

- **置き場所は右下ではなく右端、得点のプレートの下（y = 180）から。** Mac の右下は速度計で、文字盤（h − 143 の半径 108、影 4）が下から 255 まで届く。免許停止の警告プレートの下端 168 に 12 空けて並べ、3 列 10 段で下端 574（h = 860 で速度計まで 30 余る）。右端は天気・得点のプレートと同じく画面端から 28。並びは Web と同じ行優先。
- **全ボタン（3 列 29 個）を出す条件は、Web の `min-width: 1400px` / `min-height: 760px` ではなく「3 列がプレートと速度計の間に入り、右半分に収まるか」。** Web の条件は窓が広がっても HUD の大きさが変わらないページの CSS px で、「ボタンを足す余白があるか」を表す。Mac の HUD は 1100 × 860 が収まるように全体を拡縮する（`logicalSize`）ので、論理座標では高さは常に 860、幅は縦横比だけで決まり、Web の条件をそのまま当てると単位が合わない。最初の版はそうしていて、レビューで次の食い違いが分かった（訂正）: MacBook の全画面（16:10、論理 1376）は 1400 に届かず 15 個（Web なら 1512〜1728 CSS px で 33 個）、既定の窓（16:9、最大 1312 × 738 pt で Web なら 15 個の大きさ）は 29 個、既定の窓から全画面にするとボタンが 14 個減った。論理 1100 × 860 以上なら 3 列 10 段が必ず入るので、Mac では実質いつも 29 個になる（16:9・16:10・4:3・1100 × 860・21:9 を単体テストで確かめる。入らない大きさでは Web と同じ 2 列 15 個、単体テストでは 1100 × 500 で確かめる）。案として窓の大きさを pt で Overlay に渡し Web の条件を pt で比べる方法もあったが、窓の無い API の撮影は画素数しか持たず、同じ capture の絵が画面の倍率で変わってしまうので採らなかった。
- **運転席視点では隠す（Web は常時）。** オーナー決定（既定 ON、運転席では隠す）。徒歩では出す。設定 › ツールバー（Mac だけの行、ja.ts に文言が無いので C++ の文字列）で消せ、`drive.json` の `toolbar` に保存する（無い古い保存は ON）。ON のときは下部中央の 4 ボタン（ナビ・自動・視点・操作）を出さない（全部ツールバーにあるので二重になる）。OFF なら 4 ボタンが戻る。
- **出さない 4 個:** phoneZoom（Mac のスマホに拡大が無い）、nav（Web の M はナビ表示の切替。Mac の M は目的地の検索で、それは mission のボタンが持つ）、tv・tvChannel（Mac にテレビが無い）。計画では wideMap も外す予定だったが、広域地図（⇧O、`Action::WideMap`）が先に入ったので出す。ITEMS にボタンが増えると単体テスト（出さない id はこの 4 つだけ）が落ち、表に足すか外すかの判断を促す。
- **mission は `Action::Nav`（目的地を検索、キー M）。** `Action::Mission` は即ミッション開始なので使わない。ツールチップは Mac の画面に合わせて「目的地を検索（駅名・スポット・地図・ミッション）」に上書きした。
- **ground は Web と同じ「地面」（訂正 2026-12-23、⑪ 11-C）。** 以前は Mac の Ground（2 / F2）が標高表示の切替だったので、ラベルを「標高」に上書きしていた。⑪ で Ground が Web と同じ地面の写真の切替になったので上書きを外し、ラベルとツールチップは Web の「地面」「地面: 地理院写真 / PLATEAU オルソ」になった。標高表示は 6 / F6（`Action::Elevation`）に移り、ボタンは無い（[Mac 版の地面の航空写真](mac-ground-imagery.md)）。
- **キーキャップは Mac のキー表から引く（Web の keyFor ではない）。** 設定は Esc ではなくキーなし（Mac の Esc は一時停止）。自動運転は WASD で J、矢印配置で A。数字キーを F キーより前に並べ、1・2・5・8・0 と出す（Web の Mac 表示と同じ）。
- **点いているスイッチを明るく塗る（Web には無い）。** 自動運転・ハザード・合図・ライト点灯（オートで点いた時も）・ハイビーム・ワイパー・ベルト・消音・ミニマップ。地面（写真の切替）は 2 つの様式を行き来するだけで ON / OFF が無いので塗らない（Web にも点灯は無い。⑪ 11-C までは標高の表示中に塗っていた）。置き換えた下部の「自動」ボタンが自動運転中に明るくなっていたのを、ほかのスイッチにも広げた。
- **徒歩中に自動運転のセルを乗降（Q）にするのは、乗降のボタンが出ていない（2 列 15 個の）時だけ（決定）。** 置き換えた下部ボタンと同じ扱い。3 列 29 個（実際の画面ではいつも）では、Web と同じく自動運転のまま残す（徒歩中に押しても何もしないのは Web も Mac も同じ、`Game::action` の Pilot）。計画の既定は「いつも差し替える」で、一度その形に戻したが、29 個が常時になった今は徒歩中にいつも乗降が 2 つ並び、自動運転が消え、`state.toolbar.buttons` に id `door` が 2 つ出て `autopilot` を id で引けなくなった（レビューで important として指摘、訂正）。計画が差し替えを決めた前提（狭い画面では乗降のボタンが出ない）は 2 列 15 個の時にしか成り立たないので、そこだけに限った。単体テストが 3 列（徒歩）で cells[1] が自動運転・乗降が 1 つ、2 列 15 個（徒歩）で cells[1] が乗降、どの配置でも id が重複しないことを確かめる。
- **音のボタンは消音中に明るく塗る。** 計画どおり（地図は表示中に明るい）。消音は普段と違う状態なので目立たせる。API のセッションは消音で始まるので、撮影では 音 が点いている。
- **ボタンは別の絵に描いて取っておき、HUD の描き直しではそれを写す。** 29 個のラベルとキーキャップを HUD の描き直し（30 回/秒）ごとに描くと、1920 × 1080 の HUD 1 回が約 2.4 ms から約 4.1 ms に増えた（drive-tests の中で `Overlay::draw` を 300 回ずつ交互に測った一時的な計測、load average 約 12）。どれかのボタンの点灯・ポインタの乗ったボタン・大きさ・キー配置・徒歩が変わった時だけ描き直す（キーの文字列で比べる、`Painter::toolbar`）。直した後（同じ計測を 100 回 × 15 組の最小、load average 約 10）: ツールバーあり 1.66 ms、なし（下部の 4 ボタン）1.79 ms、毎回描き直させた場合 3.51 ms。合図の点滅では描き直さない（点灯は合図の向きで決め、点滅は見ない）。
  - 描き直すかのキーには、セルごとに「ポインタが乗っているか」と「点いているか」を別の文字で書く。最初の版は 1 文字（乗っていれば h、でなければ点灯で l か .）にまとめていて、ポインタを乗せたままスイッチを押すとキーが変わらず、ポインタを外すまで古い絵が残った（レビューで指摘、訂正）。drive-tests の `checkToolbar` が、ハザードにポインタを乗せたまま ハザード・ベルト・地図・ハザード を切り替え、毎回描き直すこと、使い回した Overlay の画素が新しい Overlay で同じ状態を描いた画素と一致すること、何も変えなければ描き直さず同じ画素になることを確かめる（`Overlay::toolbarDrawn()`）。キーを元の 1 文字に戻すとこの検査で落ちることを確かめた。
  - 描き直しの所要時間はログ `toolbar_drawn`（`buttons`・`wide`・`durationUs`）に出す。出すのは点灯・大きさ・キー配置・徒歩が変わった描き直しだけで、ポインタが別のボタンへ移っただけの描き直しでは出さない（最初の版は出していて、ポインタをツールバーの上で動かすと HUD の描き直しの上限 30 回/秒近くまで行が増えた。レビューの nit で直した。所要時間はホバーの描き直しも同じなので、計測は失わない）。2026-12-22、load average 約 17 の中で: drive-tests の 1920 × 1080 で 2.6 ms、API の撮影で 1440 × 1080 は 12.2 ms（最初の描画、文字の準備を含む）、1728 × 1080 は 17.3 ms、1100 × 860 は 5.4 ms、1920 × 1080 は 3.6 ms。毎フレームではないので 30 回/秒の予算には効かないが、大きさが変わった直後の 1 回は長い。
- ツールチップは、ポインタが乗ったボタンの左に「title (キー)」（Web の `labelToolbar` の title と同じ書式）をプレートで出す。API の撮影はポインタを持たないので、絵では確かめていない。ポインタが窓の外に出た時と、窓が前面でなくなった時はポインタを無しにする（Platform.cpp。最初の版は最後の位置が残り、右端のボタンの上を通って窓の外へ抜けると、ホバーの色とツールチップが出たままになりえた）。
- **4:3 などの幅の狭い画面でも 3 列 29 個を出す。** 1100 × 860（4:3 に近い）ではツールバー（372 × 394）が画面幅の約 34%・高さの約 46% を覆い、右側（対向車線）の車がボタンの裏に隠れることがある（レビューの撮影で、自動運転中に右前のタクシーがほぼ隠れた）。16:9 では幅の約 24% で、重なりはわずか。同じ論理幅なら Web は 2 列 15 個（幅 246）になる。オーナー決定の範囲（既定 ON）で変えておらず、気になる時は 設定 › ツールバー で消せる。抑えるなら「3 列が画面幅の一定割合以内」を全ボタンの条件に足す案がある（未決、オーナー判断）。
- **タイトルのボタンは確認なしでタイトル画面へ移る（Web は確認のダイアログを出し、取り締まり中は断る、main.ts の `#title-dialog` と `enforcing()`）。** Mac のタイトルは画面の切替だけで（`Game::action` の Title は `setScreen(Screen::Title)`）、日を終えず走行の状態も失わない。タイトルから開始すると続きから走れる（レビューで `action title` → `action start` の後も tick と道路の画面が続くことを確かめた）ので、確認を出す理由が無い。
- 不透明な読み込み画面の間は出さない（`toolbarVisible` が `Game::covered()` を見る）。その間 HUD は読み込み画面だけを描き、ボタンも押せないので、`state.toolbar.visible` も false にする。
- 下部の 4 ボタン（ツールバー OFF の時）のキーもキー表（`keyCap`）から引く。操作方法の画面（`help()`）とスマホの画面（`phone()`）のキーの文字はまだ C++ に直書きで、キー表を変えても追従しない（未了）。
- 重なりの単体テストは、HUD の部品の矩形を `Overlay` の `driving()` から手で写した `hudParts`（tests/Settings.cpp）と比べる。プレートや速度計を動かしてもこの検査は落ちない（未了。`ui.regions()` と、クリック域を持たないプレートの矩形を返す関数から作るのが本筋）。

キー表: いままでの `keyAction`（Platform.cpp の switch）を `Keys.hpp` の `keyBindings[]`（キーコード・キーキャップ・Action・配置・Shift）にし、`keyAction` と `keyCap` を同じ表から引く（Keys.cpp）。Shift は O の広域地図だけが見る（それ以外は Shift の有無を問わない、元の switch と同じ）。`Settings.cpp` に元の switch を写して残し、キーコード 0〜255 × 配置 2 × Shift 2 のすべてで同じ Action を返すことを確かめている。

API: `state.toolbar`（`visible`、`wide`、表示中のボタンの `id`（Web の名前）・`key`・`active`・中心の `x`・`y`（click の 0〜1、最後の capture の大きさで計算））、`state.options.toolbar`、`configure` の `toolbar`、`action` の `toolbar`。隠れている間 `buttons` は空（押せる所が無い）。

確かめたこと（T1）: `just test-mac`（drive-tests の `checkToolbar`: 元の switch との全組一致、keyCap が keyAction の逆引き、出さない id、1920 × 1080・1100 × 860・1440 × 1080・1728 × 1080・2560 × 1080 の論理サイズでボタンが画面内・互いに・速度計のクリック域・天気と得点と警告のプレート・案内・通知の最大幅・状態表示と重ならない、天気のセル中心が toolbar.jsonl のクリック位置、表示条件、スイッチごとの明るさ、天気にポインタを乗せた描画とツールチップの文、描画したクリック域と OFF で下部 4 ボタンが戻る、保存と古い保存。`api-toolbar`: start → 表示・wide・7 番目が天気でキー Y・自動運転のキー J → 天気のセルを click で小雨 → 運転席で隠れる → `toolbar:false` → `action` の `toolbar` で戻る。既存の drive.jsonl・ginza.jsonl などは無変更で通った）。撮影: 昼・夜雨（ハザード・ライト・ワイパー・消音・地図が点灯）・運転席（出ない）を `.qa/mac/tiles` の東京駅前で撮って目で見た。レビュー後（全ボタンの条件を直した後）、雨でハザード・ワイパー・消音・地図が点いた状態を 1440 × 1080・1728 × 1080・1100 × 860・1920 × 1080 で撮り、どれも 29 個 3 列で、速度計・プレート・通知と重ならず、キーキャップが読めることを目で見た。

## 違反の瞬間の画面の追加描画（② 02-4、2026-12-23）

違反を計上したフレームで、HUD なしの絵をもう 1 回描いて読み戻し、480 × 270 の JPEG（品質 0.7）にする（Render.cpp `keepShots`。読み戻した後は別スレッドで、下の「スクリーンショットと写真の保存」に書いた。記録は [違反の記録](mac-violation-records.md)）。窓の大きさのまま描いて CPU で縮める。480 × 270 で描くと `resize` が描画先と窓の drawable をその大きさで作り直し、次のフレームで窓の大きさに戻すので、GPU の待ちと確保が 2 回ずつ入るため（この案は計測していない。コードからの判断）。

計測（M2 Max、`--serve --window` の 1920 × 1080、交通なし、昼、東京駅前の `.qa/mac/tiles`。ログ `violation_shot`）: 6 枚で、描画と読み戻し `drawUs` 9.6〜28.0 ms（最初の 1 枚が最も重い）、縮小・JPEG・書き込みを足した `durationUs` 13.5〜32.7 ms（後半は毎回 4.0〜4.7 ms）、JPEG は 38〜41 KB。同じ場面の通常の capture の GPU は 3.8〜4.9 ms で、描画の大半は読み戻しのための完了待ちと CPU 側の命令作成。

計測の経路: 上の 6 枚は API の `--serve --window`（`Automation::shoot`）で、窓も 1920 × 1080 だったので描画先の作り直しは入っていない。デスクトップのループ（Platform.cpp）と、解像度 200%（2560 × 1440）の値はまだ測っていない。② 02-4 のレビューで、`Automation::shoot` が窓の大きさでなく 1920 × 1080 固定で描いていたため、1080p 以外の窓では撮るたびに描画先と drawable を 2 回作り直していた（ログ `drawable_resized` が 2560 × 1440 → 1920 × 1080 → 2560 × 1440）。`display()` と同じく `window->size(renderTarget(...))` の大きさで描くよう直した。直した後に同じ経路で解像度 200%（2560 × 1440）の窓で 2 件撮ると、撮影の前後に `drawable_resized` は出ず、`drawUs` 31.9・16.2 ms、`durationUs` 37.8・22.0 ms だった（交通なし、昼、ほかの worktree のビルドと並走の可能性あり）。レビューの別の計測（同じ経路・1080p・ほかの worktree のビルドと並走）では `drawUs` 27.9〜30.0 ms・`durationUs` 32.2〜34.2 ms だった。

判断: 違反 1 件につき 1 フレームだけ 16.6 ms の予算を超えることがある。同じ種類の違反には数秒以上の間隔（cooldown）があり、続けて毎フレーム起きることはないので、このまま入れた。次のフレームへ遅らせても重さは変わらず、絵が違反の瞬間からずれるだけなので遅らせない（Web も違反のフレームで grab する）。縮小と JPEG の約 4 ms は別スレッドへ移せるが、記録への反映（`keptShot`）をメインスレッドへ戻す仕組みが要るので見送った（Web は worker で encode する。差として残す）。

## スクリーンショットと写真の保存（⑰ 17-1、2026-12-25）

キー 0・F12・ツールバーの「スクショ」の撮影を Web（`src/game/screenshot.ts`）にそろえた。

- **絵を作って書く所は 1 つ**: [Photo.cpp](../native/src/Photo.cpp) の `Darkroom`（Web の `src/game/darkroom.ts` に当たる）。描画ループは HUD なしの描画と読み戻しだけを行い、縮小・PNG か JPEG への変換・書き込みは 1 本の作業スレッドが順に行う。違反の瞬間の画面（`keepShots`）もここを通る。結果は `drain()` で次のフレーム以降に受け取り、知らせ・ログ・記録への印は `tellPicture` がループの側で行う。作業スレッドからはログもゲームの状態も触らない。
- 一時ファイル（`<名前>.tmp`）に書いてから改名する（`writeWhole`、Images.cpp）。終了のときは、渡した絵を書き終えてから閉じる。スレッドは最初の 1 枚で作る（撮らない実行には無い）。
- **名前**は `tokyo-open-drive-YYYYMMDD-HHMMSS.png`（現地時刻）。前はエポックのミリ秒だった。接頭辞と並びは [PhotoRules.cmake](../native/PhotoRules.cmake) が screenshot.ts から読む。
- **文言**は ja.ts の `toast.screenshot`・`toast.screenshotFailed`・`help.screenshot`（WordingRules.cmake）。先頭の絵文字 📷 は、ほかの文言と同じく落とす（HUD の書体に無い）。
- **シャッターの白**（`.shutter-flash`: 0.7 から 0.25 秒の ease-out で消える）は style.css から読み、書き終えた後に始める（Web の `flashShutter` も保存の後）。残り秒は `Overlay::shutter` に置き、窓のループが実時間で減らす。`Game` に置かないのは、窓だけの見た目で `state` に出ないことと、ゲームの tick は一時停止で止まり白が残ることのため。保存した絵には入らない。

Web と違う所と理由:

| 所                 | Web                                      | Mac                                                                                       | 理由                                                                                              |
| ------------------ | ---------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 同じ秒の 2 枚目    | 同じ名前のまま。番号はブラウザが付ける   | `_2`〜`_9`（9 枚を超えたら失敗の知らせ）                                                  | 自分で書くので、付けないと前の絵を上書きする。`-2` は「-」が「.」より前に並び、撮った順が崩れる   |
| 保存先の知らせ     | ダウンロード                             | 知らせはファイル名だけ（Web の文）。保存先（ピクチャの Tokyo Open Drive）は README に書く | 文言を Web と 1 つにそろえるため。前は「ピクチャの Tokyo Open Drive に保存しました」だった        |
| 大きさ             | canvas の実寸                            | 1920 × 1080 で描き直す                                                                    | 前からの Mac の決まり（README）                                                                   |
| 白が掛かる範囲     | 開いているダイアログの下、ほかの画面の上 | どの画面でも全面の一番上（HUD を隠していても）                                            | Mac の知らせは道路の HUD にしか出ない。一時停止や地図で撮ったときは、白だけがキーへの手応えになる |
| 視差効果を減らす   | 撮るたびに `prefers-reduced-motion`      | 起動時に読んだ値（判子と同じ `Overlay::still`）                                           | 同じ設定を 2 通りに扱わないため                                                                   |
| 窓が前面でないとき | 光る                                     | 光らず、光っている途中なら消してから止まる                                                | 前面でない窓は 1 枚描いて止まるので、白いまま残る                                                 |

ログ `captured` は、窓の撮影で `file`・`drawUs`（ループで描画と読み戻しに使った時間）・`encodeUs`（ループの外の時間）・`bytes`・`flash` を持つ。API の `capture` は前と同じ項目で、今もその場で書く（応答が絵のパスを返すため）。失敗は `photo_failed`。

計測（M2 Max、`out/drive --smoke` を 6 回、1920 × 1080・同梱の道路・昼、ほかの worktree のビルドと並走で load average 7〜8）: `drawUs` 11.3〜18.4 ms、`encodeUs` 78.6〜81.1 ms、PNG は 3.01 MB。前は両方がループの中にあったので、1 枚で約 90〜100 ms 止まっていた計算になる（前のビルドでは計っていない）。今ループに残るのは描画と読み戻しの分だけ。違反の画面は `--serve --window` の 2 枚で `drawUs` 9.9・13.0 ms、`encodeUs` 4.0・4.4 ms。

検証: `drive-tests` の checkPhoto（Photo.cpp。`--check-photo` で単独でも走る）が、名前、同じ秒の名前の並び、ディスクにある名前を避けること、PNG が画素まで同じこと、書けないときの理由、終了のときに書き終えること、知らせとログ、白の始まり・減り方・どの画面でも出ることを見る。番号を `-2` にする、終了のときに残りを捨てる、の 2 通りで落ちることを確かめた。`--smoke` は 0 のキーで 1 枚撮り、一時フォルダに Web の名前の 1920 × 1080 が 1 枚だけあることを見る。白が窓のループで 0.25 秒で消え、消えた後に HUD が描き直されることは、HUD の描画ごとに残り秒を一時的に出力して見た。知らせと操作一覧と白は、HUD を PNG に書き出して目で見た。通常起動の窓で「視差効果を減らす」を切り替えて見ることはしていない。

## 通行人の写真の現像（⑰ 17-2、2026-12-25）

「フィルムの色」は Web の `Look`（`src/game/photoDevelop.ts`: 露出・ホワイトバランス・粒状・傾き・樽・ぼかし・流し・ドラレコの刻印）と読んだ（オーナーの決定）。[PhotoDevelop.cpp](../native/src/PhotoDevelop.cpp) の `photo::develop` が、HUD なしで 1.5 倍に描いた絵を 640 px の写真にする。

- **使う所はまだ API だけ**: `capture` の `photo`（[photo.jsonl](../native/tests/photo.jsonl)）。Web で現像するのは Y の投稿写真で、撮り手・立ち位置・刻印の文字列を決める部分（`cameraFor`・`witnessShot.ts`）は Mac に無い（⑯ SNS の持ち物）。アプリの画面からは見えない。⑯ は `develop()` を `Darkroom` の作業スレッドで呼べばよい。ただし Web の撮り手は、現像と同じ `tilt` でカメラも回す（witnessShot.ts の `cam.rotateZ`）。API の `photo` は現像の傾きだけなので、カメラを回す方も ⑯ で移す。API がその場で現像するのは、応答が結果を返すため。
- **値は 1 つ**: 式の中の数に photoDevelop.ts で名前を付け（`AUTO_EXPOSURE`・`GRAIN`・`VIGNETTE`・`EDGE`・`STREAK`・`STAMP`）、写真の大きさは witnessShot.ts の `FRAME_SIZES` にまとめ、[PhotoRules.cmake](../native/PhotoRules.cmake) が読む。名前を付ける前と後のコードで控えのファイルは同じ（SHA-1 で比べた）。
- **画素は Web と同じ**: `just make-photo-fixture` が TS の `developRows` の結果を `tests/fixtures/photoDevelop.json` に書き、vitest が今の TS と、drive-tests が C++ と比べる。傾きも樽も無い 4 件は完全一致、ある 3 件は 1 チャンネル ±1 まで許す（cos の最下位が V8 と libm で違いうる）。そのために double で計算し、積和の融合（FP_CONTRACT）を切り、半分は偶数へ丸め、明るさの和は Web と同じく下の行から足す。
- ぼかし・流し・刻印（`finishPhoto`）は CoreGraphics で描くので、Web の Canvas 2D とビット一致はしない。

Web と違う所と理由:

| 所                         | Web                                                                                                                                                                            | Mac                                                                                                                              | 理由                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 現像の元の絵               | `Composer.toDisplay`（frame.ts）: 街だけを描き、画面と同じ出力（レンズの色収差と周辺減光・トーンマップ・色調整・粒子）に通す。街のパス（ブルーム・フレア・ブラー）は掛からない | 画面と同じ最後のパスを通した絵。ブルーム・フレア・ブラーはそのフレームだけ切り、Mac の周辺減光は入る。色収差・粒子・色調整は無い | 色収差・粒子・色調整は Mac の画面にも無い（⑳）                                |
| 縮めるときの補間（ぼかし） | canvas の既定（低）                                                                                                                                                            | 高                                                                                                                               | `scaledImage` を使い回す。戻すときはどちらも高品質                            |
| 刻印の書体                 | `ui-monospace, Menlo, monospace` の太字（ブラウザが選ぶ）                                                                                                                      | Menlo Bold                                                                                                                       | `Canvas` の等幅は Menlo だけ。Web でも `ui-monospace` が無ければ Menlo になる |

縦長（9:16）は四隅がほぼ黒くなる。周辺減光を幅の半分を 1 として測る Web の式のままで（四隅で 1 − 0.22 × 4.16）、Mac の誤りではない。

画面全体の色調整（Web の `graphics.grading`: AgX と `assets/grade/street.cube`、[トーンマップと色調整](tone-mapping.md)）は Mac に無い。`Drive.metal` の resolve は固定の曲線（`film`）だけで、`nativeGraphics` にも `grading` の行が無い。⑳ で扱う。「フィルム」の名を持つ設定 `graphics.film`（フィルムの質感、`src/render/lens.ts` の色収差・粒子・ハレーション）も Mac に無く、これは `Look` とは別のもの。⑳ で色調整と一緒に見る。

計測（M2 Max、保存した地図の丸の内、ほかの worktree のビルドと並走）: 1 枚の現像 `developUs` は 640 × 360 で 3.9〜5.7 ms、640 × 480 で 5.2〜5.4 ms、ぼかしと流しのある 360 × 640 で 9.2 ms、JPEG と書き込みの `encodeUs` は 1.3〜2.4 ms（45〜135 KB）。自動露出は昼 1.27、夜 1.84、朝の太陽を正面に入れると下限の 0.85。夜にブルームとフレアを残すと元の絵が明るくなり、自動露出が下がる（同じ場面で 1.84 → 1.82）ので、写真では切る。

検証: `just check-mac-photo` が、JPEG の実寸、ブルームとフレアが無いこと（同じ向きの普通の撮影にはあること）、`probes` の `pixel` が写真の座標であること、自動露出の上下限、夜の方が大きく持ち上がること、粒状、同じ要求で同じファイルになること、ログ `photo_developed` の数を見る。drive-tests の checkPhoto は控えとの一致のほか、10 行ずつの現像、傾きの向き、傾けても隅に縁が伸びないこと、流しの重ね順、刻印の範囲を見る。撮った 10 枚は目でも見た（刻印が読める、樽・傾き・流し・粒が出ている）。

## 描画の比較

Apple の metal-cpp は `native/Dependencies.cmake` でコミットと SHA-256 を固定する。アプリ側の C++ とシェーダー側の MSL で材質番号がずれないよう、構成時に `Drive.metal` の列挙型を読む。Metal 4 の経路は共有メモリにフレームごとのインスタンスを書き、Compute で可視判定し、Indirect Command Buffer の範囲を GPU が決める。シェーダー検証を有効にした実機で範囲指定の実行が空になり、空と HUD だけが残った。検証中は未使用の命令をリセットし範囲を明示する。`just check-renderers` が両方の実行方法を直接描画と照合する。

`188bfd87` で `--benchmark --tiles .qa/mac/tiles --frames 2400 --mode throughput` に `--preset` と `--renderer` を指定。1 回目は Metal 4 を先、2 回目は直接描画を先にした。表は各試行でのフレーム当たり平均 CPU 描画時間。画面外、1920 × 1080、HUD は固定。実際の交通を反映した 600 フレームを 4 回再描画する。物理・入力・HUD 更新・画面同期を含むプレイ時の FPS はこの値から推定できない。

| 場面                 | 直接描画 1 回目 / 2 回目 | Metal 4 1 回目 / 2 回目 | 直接描画の平均描画回数 | Metal 4 の平均 ICB 実行回数 |
| -------------------- | ------------------------ | ----------------------- | ---------------------- | --------------------------- |
| 昼の追従 drive       | 1.940 / 1.185 ms         | 0.421 / 0.130 ms        | 867.6                  | 2.25                        |
| 雨の夜の運転席 cabin | 2.289 / 1.456 ms         | 0.202 / 0.113 ms        | 1144.0                 | 2.27                        |

ICB は複数の描画をまとめる。Metal 4 側が実際に描いた indexed draw はそれぞれ平均 550.3、603.4。共有メモリで計測対象のフレーム内コピーは 0 バイト。GPU 時間は追従の初回が 5.182 → 6.602 ms で、CPU 負荷と同じ方向には動かなかった。負荷や計測順で変わるため、機器をまたぐ性能保証には使わない。

夜の車体に見えた細かい汚れは、夜間の反射に局所的な輝度差が強く出たもの。反射用キューブマップの参照解像度を粗さに合わせた。初期の同じ構図で `+651+529` から 132 × 37 px を切り出し、左右に隣接する 4,847 組のうち RGB のどれかの差が 20/255 以上の数を比較。旧版 154、対照 27、修正後 32。これはその構図に限った比較で、別の時刻やカメラの画像を同じしきい値で判定しない。

## ポスト処理（ブルーム）

街のパス（MSAA の「Atmosphere and city」）と resolve の間に、ブルームの全画面パスを描く（Web の bloom.ts の移植。値と校正は [空・光・ブルーム](sky-light-and-bloom.md) の「Mac 版」）。

- 順番は prefilter → down（1/32 まで）→ up（加算）→ compose → resolve。直接描画（Render.cpp）と Metal 4（GpuDriven.cpp）で同じ順。resolve の入力は常に compose の出力 `lit`。
- `Uniforms` と `CullView` は Cull.metal も同じ並びで読む。（訂正 2026-12-23）航空写真の窓（⑪ 11-B）で `Uniforms` を 224 → 272、`CullView` を 256 → 304 バイトに広げた。256 バイト間隔は要らなかった。304 は 16 の倍数で、Metal 4 の Apple GPU ではシェーダー検証でも違反は出ない（[Mac 版の地面の航空写真](mac-ground-imagery.md)）。ブルーム・ブラー・レンズフレアの値は別の `OpticsUniforms`（512 バイト、レンズフレアの表を含む。[Optics.hpp](../native/src/Optics.hpp) で static_assert）。Metal 4 は slot ごとの共有バッファに直接書く（`copiedBytes` は 0 のまま）。直接描画は `setFragmentBytes` で、その分を `copiedBytes` に数える。
- Metal 4 の argument table は、連鎖を確保し直したとき（resize）にだけ書く。prefilter 用 1 つ、読む段ごとに 1 つ（down と up が共有）、compose 用に始まりの段ごとに 1 つ。どれもフレームごとには書き換えない。Metal 4 は表から読む描画先の依存を追わないので、各パスの先頭で `barrierAfterQueueStages(Fragment → Fragment)` を置く。連鎖の 5 段と `lit` は bind の作り直しで residency set に足す（抜けると `MTL_DEBUG_LAYER` 付きの check-renderers が落ちる）。
- 10c で連鎖の前に太陽の探り（1 × 1）、up の後に夜の灯りのゴーストの isolate を足した（[空・光・ブルーム](sky-light-and-bloom.md) の「Mac 版のレンズフレア」）。
- 統計: `FrameStats.postPasses`（探り・連鎖・isolate・compose の数。高 11、低 9、なし 2、夜に灯りのゴーストがあると +1）。画質から計算した値ではなく、各経路が全画面パスを描くところで数えた値（直接描画は全画面パスの関数の中、Metal 4 は primary の中。resolve は含めない）。draws と executions には数えない（空と resolve も数えていない）。Metal 4 の `bindings` には表を設定した回数として足す。タイムスタンプは既存の「post」区間に全部入り、数は変えていない。
- `just check-renderers` の 10 ケース（10b で speed、10c で flare を足して 12）は、夜（1001 × 607）を 低、歩道の地図を なし、他を 高 で描き、どの分岐も 2 経路で画素一致（2026-12-19、API とシェーダーの検証あり、平均誤差 0、最大 1/255）。比較の述語に「postPasses が両経路で等しく、画質から決まる数（optics::postPasses）にも等しい」を足した。描いた数を数えるので、片方の経路がパスを落とすと落ちる。
- 10e で遠くの車の光を街のパスの最後に足した（[夜に遠くを流れる車の光](far-lights.md) の「Mac 版」）。`farlights` を足して 15 ケースになり、夜のケースはどれも灯りが入る。比較の述語に「farLightSlots が両経路で等しく、`far::drawnSlots` とも等しい」を足した。`--benchmark` は `--far-lights full|simple|off`。
- 10f で街と遠くの車の光の間に地平までの地面を 1 回描く（[遠景](far-skyline.md) の「Mac 版」）。`horizon-day`・`horizon-night`・`horizon-rain` を足して 18 ケースになり、比較の述語に「farGroundTiles が両経路で等しく、地面のある場面だけ 25」を足した。Metal 4 は灯りと同じく専用の表に持ち替え、ICB は使わない（executions の上限 9 は変わらない）。`--benchmark --tiles` は記録に遠い地面があれば描く。
- 10g で地平までの地面の次に遠くの街並みを 1 回描く（[遠景](far-skyline.md) の「Mac 版の遠くの街並み」）。`skyline-day`・`skyline-night` を足して 20 ケースになり、比較の述語に「farSkylineTiles が両経路で等しく、塔の場面では 0 でない」を足した。Metal 4 は専用の表（頂点・main view の globals・地面の place、外壁の atlas）で、ICB は使わない（executions の上限 9 は変わらない）。直接描画との画素差は 0。
- `--benchmark` に `--bloom high|low|off` を足した（report の `bloom`）。測った費用は [空・光・ブルーム](sky-light-and-bloom.md) の「Mac 版」。
- capture の `measure`（矩形ごとの平均輝度・最大輝度・平均 RGB・隣の画素との差 `detail`・表示値のしきい値以上の割合 `shareAbove`）は 8 bit の画像を CPU で数える。GPU のフレーム内では測らないので、後段の HUD も含む（測るときは `hud: false`）。

### CI の仮想 GPU は画面が違う（既知の差）

GitHub Actions の mac ジョブ（`macos-15`）の GPU は `Apple Paravirtual device`（`metal_ready` の `device`、`metal4: false` なので直接描画）。同じ optics.jsonl を撮ると、手元の M2 Max（Metal 4・直接描画のどちらでも同じ値）と画面そのものが違う（2026-12-20、PR #358 の run 50571830482 で撮影の PNG をアーティファクトに残して見た。50573331974 も同じ値）。

- 自車のテールランプとナンバープレートが描かれない。遠くの建物は模様のない暗い箱で、遠くの地面は白い。近くの建物・街灯・木・自車の車体は描かれる。
- 地図・模型・テクスチャの数（`city_ready`、`scene_ready` の chunks・triangles、`models_ready` の models 86・textures 118）は手元と同じなので、データではなく描画の差。
- このためブルームの画素の検査は CI では成り立たない。夜の後ろの矩形の R の増分は手元 +0.088 に対し CI +0.0057、運転席の計器の変化は手元 0 に対し CI 0.000558。夜（なし）の膝超えは手元 3.24 %、CI 2.05 %。
- 対処: 画素の検査は `just check-mac-optics`（`CheckOptics.cmake` に `IMAGE=ON`）に移し、ctest の optics-api はスキーマ・描いたパスの数・連鎖の確保だけを調べる（`check-mac-cabin` と同じく、Metal で撮るものは ctest に入れない）。仮想 GPU の描き方の原因は調べていない。

## 地図の差し替えと天空遮蔽

- Web 版の道路の組み立て時間を抑える変更（#327）を受け、Mac 版では新しい地図のバッファー準備をワーカー側へ移した。 `scene_installed` の `prepareUs` は準備、`durationUs` は交換、`geometryBytes` は形状の量。デスクトップでは渡し終わった CPU 側の形状を解放する。
- 保存済みの銀座・丸の内・秋葉原の地図で、前の GPU 処理の完了後に 9 回ずつ計測（`6b04dd18` の前後）。交換の中央値は順に 16.974 → 1.839 ms、14.561 → 2.481 ms、16.355 → 1.075 ms。移した準備は 16.559、14.448、20.781 ms。形状は約 126〜165 MB。読み込み全体の所要時間、GPU 待ち、ゲームの状態更新を含めた値ではない。
- `just check-ane` では Core ML の演算計画の 2 層とも Neural Engine が候補。CPU 版との最大絶対誤差は 0.00048828125。11 回の測定例は CPU 1.50 ms、モデル 2.76 ms。実際の演算割り当ては Core ML が決める。モデルを開けない場合も CPU で生成できる。
- `63855dd4` では入力面に直接描き出し、出力面から読み出して、地図更新時の 1 MiB の中間画像 2 枚を省いた。上記 3 地点で各 31 回を旧・新・新・旧の順に計測。各地点で結果の SHA-256 はすべて一致した。銀座の中央値は順に 6.64、5.94、8.38、7.57 ms。高速化は確認できなかった。

## 定点画像と走行

`just shoot-mac-views` で昼夜、交差点、車道脇、橋、掘割、トンネルなどを固定視点で撮る。34 枚から 40 枚へ表を増やす前の指摘には、街路の備品、雨の高架下、擁壁と路面の継ぎ目などがあった。40 枚の 1 周目で河岸の笠石の隙間も見つけた。`4d63e2a8` の 2 周目までで `just check-convergence metal` が 2 周連続で新しい Critical・Warning がなく未解決もないと判定した。

- 1920 × 1080、4 倍 MSAA、Metal 4。40 視点の数値では投影誤差の最大は 0.000184 px 未満（上限 0.5 px）。複数のパスを含め ICB の実行は 7〜8 回。対象の範囲や画角は [視点表](../scripts/qa/views/metal.json) を参照。
- 2026-12-21 に遠くの車の光の 3 視点（レインボーブリッジ・東京タワーの展望台の高さ・京葉道路、夜の晴れと雨の 6 枚）を足して 46 枚にした。6 枚は同じ手順（`metalPlan` の命令を `out/drive --script --live`）で撮って見たが、46 枚の周と収束判定はまだ回していない。
- `just check-mac-routes` は 8 行程、計約 22.34 km。記録した地図で全行程が接触・違反なく停止して到着し、横断歩道との最小の離れは 11.415 m。`just check-mac-route` は別に丸の内と銀座の往復を検査する。`just check-mac-streets` の 5 地点、橋、地下道と、麻布台を通る `just check-mac-expressway` も個別に確認する。
- 架空のチェーンの店先（コンビニの帯・柱の看板・駐車場の精算機・給油所の屋根）は `just record-mac-townscape`（初回、ネットワークあり。秋葉原・芝公園・御徒町を `.qa/mac/tiles` に足す）と `just check-mac-townscape` で調べる。`inspect` の `"streetAudit": true` の応答の `townscape.chainSpots` で、当たりのある部品の足元が走行車線・PLATEAU の車道部・水部・渡り口・建物・柱に重ならず、柱の看板の面と板・屋根の板が描いた建物に入らないこと（すべて 0）、足元の守りが落としたままの柱の看板が 20 % 以下であることを確かめ、昼と夜を 10 枚撮る。面の新しい種類 `LitSign` を `Drive.metal` に足したので `just check-renderers` も回す。規則と Web との違いは [チェーン](chain-spots.md)。
- 屋上の設備（塔屋・室外機・水槽・キュービクル・冷却塔・屋上広告の骨組み・手すり・パラペット）も `just check-mac-townscape` で調べる（銀座四丁目を加えた 4 か所の `townscape.rooftops` で天面からのはみ出し・重なり・床版や高架の線路に入る数がすべて 0、屋上を見下ろす 5 枚）。部品はチャンクに焼かずインスタンスの束（`Scene::rooftops`）で描くので `just check-renderers` も回す。直接描画が影の地図に入る遠い高い屋根の部品を落としていた差を直した。規則と Web との違いは [屋上の設備](rooftops.md)。
- 袖看板は計画（`townscape.signboards` の違反がすべて 0）に加えて、描いた形を `just check-mac-townscape` の `*-signs-*` の 9 枚で目で確かめる: 字が左右どちらから見ても読める、夜は営業中の店だけ光り白地が白飛びしない、腕が壁に届き宙に浮かない、車道へ 1 m より深く出ず信号・標識を隠さず隣の建物に刺さらない、300 m 先でページ内の隣の店の色がにじまない、深夜 3 時は全部消える（図柄に 24 時間の業種が無いため）。単体検査（`--check-signboards`）は図柄のページの画素・UV と、合成の街から組んだ場面の面の向き・範囲・光、21:15 と 03:00 で光だけが変わることを見る。看板はチャンクに焼き、面の種類は既存の `LitSign` なので `just check-renderers` も回す。描き方と測った数は [袖看板](signboards.md)。
- 三原橋のバスと右折に関する #328・#329 は、相手の幅と向き、対向車以外の横切りを C++ 側でも判定する。右折の予測範囲は 4.5 秒。相手の初期距離を 14、16、18 m に変えた検証で、3 件とも右折前に止まり、相手が通った後に発進。これは同じ条件の再現試験で、現実の運転判断に使うものではない。
- #330 の一時停止後と広い道路への進入待ちを交通車に反映。幅の比較には歩道を含む幅員、待つ位置には車道幅を使う。1.5 倍、余裕 3 秒、範囲 100 m は Web 版の `ROADWAY_ENTRY_YIELD` から読み取るゲームの仮定。C++ の `checkEntryYield` では幅員 32.5 m・車道幅 7.5 m に接続する最後の区間を 3 m とした。交差点中心の 3.75 m 手前が前の区間にあっても待ち、左折では合流先と同じ向きに来る車を待つことを確認。一時停止の試験は交差車がいる間の 2.5 秒は停止し、通過後に再発進する。信号のある交差点や別の高さの車は除く。
- #331 の三原橋を模した `checkKerbAhead` では、直線の一方通行路で縁石と車線中心の距離が 24 m の間に 1.52 m から 0.46 m に縮まる。建物だけを見る旧処理では、時速 50 km で車体側面と縁石の間隔を 30 cm より大きく保つ試験に失敗した。経路を作る際に歩道と交通島も左右で探り、手前から走行位置を移すと通過した。単一車線の一方通行では車道幅、複数車線では自車線の幅で補正を制限する。
- 押上で目的地を設定しないと、発進位置から 10.846 m、2.342 秒で壁に接触して自動運転が切れた。開始位置の車体が収まっても直後の道を通れるとは限らない。方角を指定しない街路では車線内の補正を掛けて先の 35 m の障害物を調べ、通れる候補を優先する。方角指定の定点と別の階層は対象外。`just check-mac-departures` で夕方の 9 地点を 12 秒ずつ走らせ、押上は 113.264 m、他の 8 地点は修正前と同じ距離。いずれも接触・違反なし。

## 街路樹の季節の撮影

`just check-mac-seasons` は native/tests/seasons-capture.jsonl を同梱の地図で流し、1 月 25 日・3 月 31 日・6 月 15 日・11 月 23 日・11 月 28 日・12 月 10 日を chase・far・見下ろし（標高 60 m から西へ）の 3 視点、1 月 25 日の夕方を 2 視点、丸の内のいちょうの並木を 3 日付で撮る（23 枚、応答は .qa/mac/seasons.jsonl、`result.path` が PNG）。並木の 3 枚は `measure` の矩形で落葉・影の畳み・季節の色を画素で検査する（CheckSeasonsCapture.cmake）。Metal で撮影するので ctest の seasons-api（数だけ）とは分け、ブルームと同じく `just check-mac` に含めた。畳みが 2 経路で同じことは `just check-renderers` の bare-trees（1 月 25 日）で見る。確かめた点と数は [Mac 版の街路樹の季節](mac-street-tree-seasons.md)。

## 合図（第53条）の判定と自動運転の合図

**2026-12-24 から、交差点で曲がったかは 25 m 先の車の向きではなく、出ていった道の向きで見る**（[交差点で曲がったかの判定](junction-turn.md)）。この節の「車の向きと比べる」「節点ごとに分類しない」「鋭い左折」の説明は、それより前の形の記録。

判定は Web 版の手順（main.ts の laneHeld、`src/game/junctionTurn.ts`、`src/game/signalOmission.ts`）を `native/src/SignalLaw.cpp` に移した。6 秒、判定の 25 m、監視を始める 20 m、向き 0.7、車線を数える 15 km/h と向き 0.85、冷却 15 秒、classifyTurn の 22・50・150 度は `native/LawRules.cmake` が TS から読む。名前の無かった数値は TS 側で名前を付けて export した（値と振る舞いは同じ）。違反の行の `signal` に合図の記憶（何秒前か）、交差点からの距離、監視の長さ、角度、車線を残す。

- Web 版との違い:
  - 判定は毎 tick（120 Hz）で、Web 版は 200 ms ごと。
  - 高速の上の特例（`laneCountedIn` の `heldRun` と `isIntoMerged`、`src/world/laneLinks.ts`）は入れていない。native には合流リンク（LaneLink）が無いため。重なった別の run の床版や、ランプから本線へ入る所で、車線を変えたと数え得る（記録しすぎる側の違い）。
  - 車の下の道の探し方: Web 版は 30 m 以内の道を探し、車道幅の半分 + 1.5 m の内側を道の上と見る（main.ts の `onRoad`）。native は 21 m 以内、車道幅の半分 + 0.75 m（`lawLocateM`・`lawRoadMarginM`、以前からの `checkRules` の値）。
  - 発進の合図: native は測量の差し替え（`changeCity` からの作り直し）では 3 秒を構えない。Web 版は道路網が替わると経路を作り直し（autoDriver.ts の `needsGraphPlan` → `replan`／`plan`）、その `acceptRoute` が止まっていれば 3 秒を構える。native は走行中に測量を差し替える（`pilot-ginza` の 2 行程で `city_ready` が 14 回、うち走行中の作り直しが 11 回）。止まっている時（信号待ち、右折待ち）に差し替わるたびに 3 秒を構えると、同じ行程がそのつど遅れる。
  - ずれの合図（`MOVING_ACROSS_M` の 0.3 m）の測り方: Web 版は自動運転が追う横位置と目標の横位置の差（`target - this.lateral`。計画の上でまだ動く量）で測る。native は車の位置と経路の上の車の射影点との横の差で測る。native は計画に無い車のずれ（曲がりで外へふくらんだ分）にも合図を出す。
  - 道の単位: Web 版の `Segment` は交差点から交差点までの折れ線で、main.ts の `toNode` はその道のりを測り、車線は segment ごとに比べる。native の辺は 20 m 以下の直線の片（保存した地図の 9 地点で 166,168 本中、20 m を超えるのは 354 本）。片のまま測ると、2 つの誤りが出た（どちらもレビューの再現）。
    - 「節点まで 20 m」が「交差点の手前の最後の片に入った時」になった。押上ではその片が 0.7 m しかなく、斜めの脇道が先に監視を始めて、手動の直進を 46 度の左折と記録した。今は節点までの距離を、出入り 2 本の節点を越えて交差点まで道のりで測る（`junctionAhead`）。
    - 車線を片の中でしか比べず、片の継ぎ目をまたぐ進路変更を数え落としていた。今は並び（車線の数・幅・位置の差が 5 cm 未満）の同じ次の片とは続けて比べ（Web 版の同じ segment に当たる）、並びが変わる継ぎ目では数え直す（新しい segment に当たる）。
    - 確かめたテスト: `checkSideStreetAhead`（2 m の片の先の交差点を 57 km/h で直進して 0 件）、`checkPieceJoint`（継ぎ目で車線をまたいで 1 件、右の合図で 0 件）、`checkLaneRecount`（左へ 1 車線広がる継ぎ目を真っすぐ走り 0 件。前の片では車線 0、次の片では車線 1 になる）。どれも、直す前の数え方に戻すと落ちることを確かめた（`checkLaneRecount` は並びの比較を常に同じとみなすと落ちる）。
  - 左端の車線が終わる継ぎ目: 同じ中心線のまま片側 5 車線が 3 車線へ狭まる道（西新宿二丁目の辺 1747 → 1756）では、左端の車線が継ぎ目で終わる。経路は継ぎ目の手前で、前の片の車線の線をまたぐ。合図なしに手動でなぞれば「進路変更の合図なし」を記録する（`checkLaneEnds`）。自動運転はそこで合図を出す。
    - 記録する理由: 終わる車線から隣へ移るのは、第53条の「進路を変えるとき」に当たると見たため。Web 版も、一つの `Segment` の中で車線の線をまたげば数える（`laneChangeSide`。`Segment` の `lanes` は segment ごとに一つ）。
    - 異論がある点: レビューはこの場面を手動で 0 件にするよう求めた。Web 版の車がこの継ぎ目のどこで横へ移るかは走らせて確かめていない。
  - 進路変更禁止（第26条の2第3項）は、自動運転にも手動と同じく記録する。以前は経路が左端の車線のまま右折するため数えるだけにしていた（6ff3d39d の暫定、`Game::laneChangesWaived`）。b9 で車線の計画を入れて戻した（[車線の計画と通行帯違反](mac-lane-plan.md)）。6 回目のレビューの後に残した例外（回り道の無い届かない曲がり・継ぎ目の曲線の中だけ数えるだけにする）も、7 回目のレビューの後に外した。
- 測量のたびに辺の番号が振り直されるので、`changeCity` で保持した車線を捨てる。リセットと翌日では、監視・車線・前回の位置・合図の記憶・発進の状態を捨てる。
- 自動運転中の合図の記憶は、自動運転が出した合図から取る。車の灯火は `Driver::advance` がハンドルが戻ると消すため。Web 版も `autopilot.driver.signal` を読む。手動では非常点滅表示灯を左右両方の合図として記憶する（Web 版の `carControls.ts` の `lamps()` と同じ）。以前は方向指示器だけを記憶し、非常点滅のまま曲がると native だけが記録した（`checkManualTurn`・`checkManualLaneChange` で確かめた）。
- 進む向き: 監視する節点、進入の向き、車線の数え方は、車の向きと道の向きの内積の符号で決める（main.ts の `dir`、`laneCountedIn` の `Math.sign(align)`）。`Graph::locate` は一方通行の道に車の向きによらず道の向きを返すので、以前は逆走すると後ろの交差点を監視し、25 m 先で -180 度の転回として「右折の合図なし」を記録していた（節点が 12 m 離れた交差点を直進した場合。`checkWrongWay`）。前の交差点は監視されず、そこで曲がっても記録されなかった。車線は Web 版と同じく、その道の車線を進む向きの左から数える（以前は逆走で左右が鏡になり、右への車線変更を左と数えた。片側 2 車線の一方通行で `checkWrongWay` が確かめる）。
- 自動運転の合図: 同じ判定を経路の上で先に走らせて（`previewSignals`）区間を決める。向きは経路の接線、速度は車線を数える側。
  - 見る間隔は 1 m。ただし、片か車線が変わる 1 m は 5 cm 間隔で見直す。経路の左右 0.3 m（ずれの合図を出し始める幅）でも車線を数える。以前の 1 m 間隔では、毎 tick（5〜14 cm）の判定が見る 1 m 未満の出来事を見落とした。西新宿では継ぎ目の 0.3 m 手前で車線の線をまたぐのを見落とし、合図を出さずに記録された。
  - 車が経路から外れて自分で線をまたぐ所（交差点を出る途中など）は、判定と同じ数え方で 0.5 秒先を見て、その側の合図を出す（`SignalLaw::crossing`）。
  - 曲がりの区間の中で経路が車線の線をまたぐ所は、またぐ 10 m 前から 5 m 後まで、車線変更の側を出す。右折の手前で左に車線が増え、経路が左へ寄るため。
  - 区間の長さ: 曲がりは交差点の 30 m 手前から判定の位置まで、車線変更は max(30 m, 3 秒 × 制限速度) 手前から 35 m 先まで、合流は節点の 70 m 手前から 15 m 先まで。角度が境から 6 度以内でも出す。6 度は native の操舵の余裕で、規則の閾値ではない。
- 節点ごとに分類しない理由: native は大きな交差点を短い辺に分ける。45 度の折れが 2 つ続く場合、節点ごとではどちらも斜め右で合図が要らない。一方、判定は進入の向きと 25 m 先の向きで右折と見る。`checkPilotTurns` で確かめた。
- 再生だけでは足りなかった例: `ginza.jsonl` の 2 本目の八重洲二丁目。経路は長さ 9.8 m の辺の終わりの交差点の手前で曲がり始め、向きが 0.68 に落ちて監視が始まらなかった。代わりに交差する道の節点で監視し、曲がりと見なかった。車は経路より遅れて曲がるので進入路で監視が始まり、106 度の左折として記録された（左の記憶は無し）。そこで各交差点を「到着する辺の向き」と「節点から 25 m 先の経路の向き」で判定した区間も足した。重なって食い違う所は再生の区間を先に取る。
- 鋭い左折: 左へ 120 度を超えて折り返す交差点では、自動運転が自分の合図不履行を記録し得る。合図は経路の角度で決めるが、判定は節点から 25 m の所の車の向きで決める。その車の向きが経路の向きから 15〜40 度ずれ、150 度の境（左折か転回か）をまたぐ。そこで経路の計画（`Graph::plan`）で、こうした曲がりに回り道の費用（1200。50 km/h で 1.2 km 分）を掛け、避けられる所では避ける。禁止にはしない。下の表の道のように他に道が無ければ、今も通る。
  - 原因は経路の形。`Graph::trace` は曲がりを、内側の車線の線どうしの交点の近くで、車が回れない半径で折り返す。曲がりの前後の点の間の弦は、片側 2 車線の 140 度で 2.45 m、片側 1 車線の 140 度で 5.70 m（片側 1 車線の 90 度は 10.38 m）。車の最小の回転半径は約 6 m で、140 度を回るには約 11 m の弦が要る。
  - 車は舵を切り切ったまま経路の外へふくらみ（片側 2 車線の 140 度で 7 m）、戻る時に向きが行き過ぎる（右折の合図なしの側）。150 度を超える道では回り切る前に 25 m に達する（左折の合図なしの側）。合図の 6 度の余裕は 22 度の境のためのもので、150 度の境では左右が逆になるので余裕では吸収できない。
  - 作った道（南からの進入路、左へ N 度の出口、右への脇道、制限 40 km/h、進入路の 80 m から出口の 150 m へ自動運転、交通なし）で測った。下の表は、節点の 20 m 以内に入った後、初めて 25 m を出た時の車の向き（度、+ が左）と、経路からの最大のずれ（m）。「未着」は 60 秒で着かなかったもの（片側 2 車線の 155 度は判定の後に止まった）。

    | 道の角度 | 片側 1 車線の向き | ずれ | 記録           | 片側 2 車線の向き | ずれ | 記録           |
    | -------- | ----------------- | ---- | -------------- | ----------------- | ---- | -------------- |
    | 100      | 99.9              | 0.3  | なし           | 100.9             | 0.3  | なし           |
    | 115      | 114.7             | 0.8  | なし           | 121.8             | 1.5  | なし           |
    | 120      | 119.8             | 1.3  | なし           | 135.0             | 2.3  | なし           |
    | 125      | 125.8             | 1.9  | なし           | 150.8             | 3.2  | 右折の合図なし |
    | 130      | 133.3             | 2.6  | なし           | 162.3             | 4.3  | 右折の合図なし |
    | 135      | 143.2             | 3.4  | なし           | 165.5             | 5.6  | 右折の合図なし |
    | 140      | 155.9             | 4.3  | 右折の合図なし | 162.0             | 7.0  | 右折の合図なし |
    | 145      | 170.4             | 5.4  | 右折の合図なし | 149.1             | 10.0 | なし           |
    | 150      | -174.6            | 6.6  | なし           | —                 | 14.5 | 未着           |
    | 155      | -161.0            | 7.9  | なし           | 165.3             | 11.2 | 未着           |
    | 160      | -163.2            | 11.0 | なし           | 128.2             | 7.6  | 左折の合図なし |
    | 165      | —                 | 20.6 | 未着           | 127.2             | 5.9  | 左折の合図なし |
    | 170      | —                 | 11.1 | 未着           | 137.5             | 4.3  | 左折の合図なし |
    | 175      | 143.7             | 11.3 | 左折の合図なし | 153.9             | 2.8  | なし           |

  - 費用の測り方: 判定と同じく、交差点の手前 20 m の向きから、節点から 25 m の所の向きまでで測る。`Graph::trace` が曲がり始める 16 m 手前も含めて測る。
    - 節点ごとに測らない理由は 2 つ。大きな交差点を短い辺に分けると、折り返しが節点ごとに約 70 度に分かれる。25 m 以内に左折が 2 回続くと、判定は 1 回の折り返しとして見る。
    - 角度は辺ごとの曲がりを足して測る。両端の向きの差で測ると、180 度を超えて回る右の転回（-186 度）が、左へ 174 度の折り返しに見える。この誤りで、同梱の city-routes の芝公園 → 銀座の経路が変わり、保存した地図の外へ出た。
  - 費用の値: 保存した地図の 9 地点で、300 m〜1.2 km の無作為な経路 2,700 本のうち、判定と同じ測り方で左へ 120 度を超える曲がりを含む割合を測った（経路の上で判定を 25 cm ごとに走らせた）。費用なしで 7.0%、300 で 3.6%、600 で 2.6%、1200 で 2.3%。平均の長さは 1,160 m から 1,174 m になった。
    - 600 では、東京タワーの街の 4.3 m の道からの出発で、540 m 長い回り道より折り返しを選び、記録された。1200 では `check-mac-trips` の 360 行程で 0 件だった。
    - 残る 2.3% の中身は数えていない。何度も現れた 2 か所を見ると、1 か所は道そのものが折り返す曲線の道（お台場）で、車は沿って走れる。もう 1 か所は 5 本が集まる交差点（渋谷）だった。
  - `Graph::trace` で外へふくらむ曲がりを作る案は、この変更では入れていない。
    - 片側 1 車線（幅 7 m）どうしの 140 度以上の折り返しは、半径 6 m の 1 回の旋回では道に収まらない（切り返しが要る）。trace を直してもここは残る。
    - 片側 2 車線どうしの 125〜140 度は、出口の反対の車線へ出てから戻る形なら収まる見込みで、trace で直せる余地がある（2 本の道の帯と交差点の円で試算しただけで、作っていない）。
    - 経路の形を変えると全ての自動運転の曲がりに響くので、このバッチでは計画の費用で避けるだけにした。表の道のように回り道が無い所では、下の表どおり今も記録する（01e2dbd8 で sweep を走らせ直し、表と同じ結果）。
  - 確かめたテスト: `checkSharpLeftPlan` が 2 つを確かめる。上の表と同じ 140 度の道に、角を 2 回左折して回る道を足すと、計画は回り道（449 m）を取り、記録は 0 件。回り道の無い道では、計画は折り返し（283 m）のまま。後者では今も「右折の合図なし」が出る（表の 140 度、片側 1 車線と同じ）。
  - `checkPilotTurns` は、記録が出ないと分かっている 100 度と 115 度（片側 1・2 車線）を確かめる。
- 発進: 止まった状態で経路を受けると、右の合図を 3 秒出してから動く。停止線か前の車が 15 m 以内なら出さずに進む。一度出したら 0.5 m/s を超えるまでもう出さない（autoDriver.ts の moveOff）。測量の差し替え（`changeCity`）による経路の作り直しでは構えない（Web 版との違い。上を参照）。同じ停止で経路を設定し直しても、もう一度は出さない（`checkMoveOff`）。発進の 3 秒のぶん台本の時刻が遅れる。`checkGridlock` の再開の待ちを 1 秒から 4 秒にした。`expressway.jsonl` は 3 秒の発進の手順を足した（それが無いと距離が 1072.5 m で、下限 1100 m を割った）。
- e3f35f5b（未ビルドの途中の版）では、同梱データの台本で合図不履行が 5 件出ていた。`pilot-ginza` の auto-8（有楽町二丁目、進路変更）と auto-28（銀座四丁目、右折）、`pilot-partial` の tokyo-repeated-approach（大手町二丁目の右折、丸の内二丁目の進路変更）と tokyo-queue-handover（九段南一丁目、進路変更）。この変更の後は同じ台本で 0 件。`pilot-ginza` の 2 件は、同じ台本を新しい版で走らせた判定の時刻と一致した。auto-8（327.058 秒）は辺 7417 の上の車線 1 → 0 の変更で、今は車線変更の区間の中にあり左の合図が出ている。auto-28（105.208 秒）は -91.4° の右折で、今は右の合図が出ている。`pilot-partial` の 3 件は当時の記録に `signal` が無く、原因を切り分けていない（九段南一丁目は測量の直後で、辺の振り直しに合うという推測にとどまる）。
- `just check-mac-weather` は 4 本とも違反 0・接触 0 だが、雨の city-routes の akihabara-tokyo だけ到着しなかった（20 件中 19 件）。神田岩本町の右折待ちで、自車と一般車 2 台が互いに待ち、3 周期の後に手動へ戻った。発進の 3 秒を止めると同じ台本で到着するので、出発の時刻がずれて交通の巡り合わせが変わったと見ている。交差点の譲り合いの詰まりそのものは直していない。逆走と非常点滅の扱いを直した後の版でも同じ結果（雨の akihabara-tokyo が 900 秒で着かず、20 件中 19 件、違反 0・接触 0）。
- 01e2dbd8 で保存した地図（.qa/mac/tiles）を使った確認:
  - `just check-mac-routes` は 8 件到着、`just check-mac-route` は 2 件到着。`just check-mac-departures` の 9 地点と `just check-mac-expressway`（1,121.183 m）も含め、いずれも違反 0・接触 0。
  - 経路の計画の比較（af67fb2c の版で録ったログの `route_planned` と比べた）: 違ったのは city-routes の akihabara-tokyo の出発時の計画だけ（2,449 m → 2,466 m）。その後の作り直しは同じ長さ。ginza・departures・expressway は同じ。
  - `just check-mac-trips`（9 地点 × 40 行程、交通なし）の結果:
    - 合図不履行は 0 件（af67fb2c では 29 件）。
    - 進路変更禁止の記録は 0 件（af67fb2c では 5 件）。数えただけのものは 5 件。
    - 到着は 360 件中 293 件。
    - 合図と関係の無い記録が 10 件ある（信号無視 4、一時不停止 3、通行禁止 3）。af67fb2c でも 11 件で、変わっていない。
    - 費用 1200 は、この 360 行程で最後の 1 件を消すように選んだ値。そこで、見ていない行程でも確かめた（`just check-mac-trips .qa/mac/tiles 120`。地点ごとの初めの 40 本は同じで、残りの 720 本は新しい）。1,080 行程で合図不履行 0、進路変更禁止の記録 0（数えただけ 21）、到着 871。合図と関係の無い記録は 35 件（信号無視 20、一時不停止 10、通行禁止 4、徐行 1）。
  - レビューの 4 本の台本（交通あり、`out/drive`）では、どれも違反 0 件。直す前は 4 本とも記録していた。
    - 銀座一丁目行きは到着した。直す前は 68.9 秒に記録していた。
    - 西新宿二丁目行きは 148 秒まで 0 件。直す前は 74.6 秒に記録していた。
    - 岩本町三丁目行きは 306 秒まで 0 件。直す前は 266.6 秒に記録していた。
    - 日本橋本石町二丁目行きは 572 秒まで 0 件。直す前は 376.8 秒に記録していた。
    - 着かなかった 3 本は、そこで保存した地図の外へ出て止まった（Incomplete --tiles snapshot）。

## 運転席視点と車体の傾き

運転席のカメラは cockpit モデルと同じ行列（`pose(位置, 車高 + rideHeight, ヨー) × Pose::tilt()`、[Assets.cpp](../native/src/Assets.cpp) の `addCar`）に乗る。目は `cockpit.glb` の `DriverEye`（親の行列まで掛けた位置、(−0.370, 0.3513, −0.0730)）、画面の上は車体の +Y。Web 版も `DriverEye` のワールド行列にカメラを置くので（`src/game/cockpit.ts` の `placeCamera`）、加減速と旋回で計器盤と窓枠は画面に留まり、外の景色だけが傾く。以前の Mac 版は目を水平に固定し、ピッチ × 14 m だけ注視点を下げていたので、傾く車内モデルとカメラがずれ、ロールでは地平線が傾かなかった。

- 車内の配置は [Cabin.cpp](../native/src/Cabin.cpp) の `readCabin` が `cockpit.glb` の JSON から読む（`DriverEye`、`Mirror_Rear`、`Windshield`、`WiperArm_R`・`WiperArm_L` の extras）。メッシュは展開しない。ノードか項目が無ければ例外で止め、直書きの値に戻さない。`DriverEye` の −Z が車の +Z を向かなくなった場合も止める。
- Web 版との違い: Web 版は `DriverEye` の向き（水平）のまま見る。Mac 版は以前からの見下ろし（16 m 先で 1.55 m 下、約 5.5°）、画角 67°、マウスの上下を車体座標で足している。この構図は変えていない（Web に揃えるかは別に決める）。傾きの量（[Suspension.cpp](../native/src/Suspension.cpp) の係数）も Rapier に合わせていない。
- API の撮影結果の `view.rollDeg` は視線まわりの傾き（度）。カメラの左側が上がる向きが正で、`state.driver.physics.rollRad` と同じ向き。正規化した基底から求め、double で 0.0001° に丸める（水平な車体のピッチだけで出る 1e-7° 程度の誤差を 0 にするため。float で丸めると JSON に 1.9522000551223755 のような桁が残った）。画面の右の軸に高さが無い（|right.y| < 1e-6）ときは 0 を返す。真下に近い調査カメラでは `Projection` が東向きの固定軸に切り替え、注視点が目の真下からわずかに南へずれると上の軸が南を向くので、atan2 が同じ北が上の絵を −180 と読んでいた（高さ 100 m で 0.55 mm 南、レビューで見つかった）。

検証（M2 Max、`claude/mac-15a-cabin`）:

- `drive-tests` の `checkCockpitCamera`: 水平な車体では目が旧式（位置 − 左 × 0.37 − 前 × 0.07305、高さ + 1.21125）と 1 mm 以内、視線の y 成分が −1.55/√(16² + 1.55²)。傾いた車体の 4 例（ロール 0.05・ピッチ 0.03、ピッチ −0.03、マウスの左右 0.4 rad、後方視点）で、目が「車体行列 × DriverEye」と 0.1 mm 以内、上が車体の +Y、視線が「車体行列 × yaw(左右 + 後方なら π) × 見下ろし」と 1e-5 以内、視線と車体の +Y の内積が見下ろしの y 成分と 1e-5 以内。後方視点では車内を描かない。ロール 0.05 rad の `rollDeg` が 2.8〜2.95°、同じロールの後方視点は符号だけ反転（ピッチ 0 なら式の上で対称、差 1e-3° 以内）。運転席から撮った調査カメラと追従カメラは 0。`checkView` で真下を向くカメラ（注視点が 0.5 mm 南・北・真下）も 0。`checkProjection` で上を視線まわりに 10° 回すと像が同じ角度回ることも確かめる。
- この検査が効くことは、実装をわざと壊して確かめた（`Driving.cpp` を書き換えて `drive-tests` を流し、元に戻した）: 旧来の「注視点をピッチ × 14 m 下げる」補正を残す、ピッチを二重に掛ける、後方視点の π を落とす、の 3 通りとも視線の検査で落ちた。以前の検査（ピッチ −0.03 で視線が 0.02 以上上がる）は、ピッチが全く乗らない場合しか落とせなかった。
- [cabin.jsonl](../native/tests/cabin.jsonl)（丸の内二丁目、昼、交通なし。`just check-mac-cabin` で実行し、応答とログのスキーマ、旋回の `rollDeg` > 1°、直進の ±0.5° 以内を [CheckCabin.cmake](../native/tests/CheckCabin.cmake) が検査する）: 加速 2 秒でピッチ −0.0158 rad、制動 40 tick で +0.0253 rad、旋回（舵 0.6 で 1 秒）でロール 0.0339 rad・`rollDeg` 1.9522。加速・制動のピッチは変更前と同じ値。加速と制動の 2 枚で、計器盤とハンドルの 2 領域（500×150+250+620、420×200+1100+880）は fuzz 6% で差 0 px（変更前は 15 px と 435 px）。地平線だけが制動で上がった。計画の 1.5 秒の旋回は変更前後とも店先に接触したので 1 秒にした。前の命令の入力は保持されるので、制動ではアクセル 0、旋回ではブレーキ 0 を明示する。
- [night.jsonl](../native/tests/night.jsonl) の `marunouchi-rain`（水平な路面の運転席）: 目の高さの差は 3.8 µm（`DriverEye` の y 0.3512537 と旧直書き 0.35125 の差）。2,073,600 px のうち 3% を超えて違うのは 135 px（RMSE 0.26%）。夜の追従視点は画素一致。
- 直接描画（`TOKYO_RENDERER=direct`）と Metal 4 の cabin 3 枚は fuzz 4% で一致。傾いた旋回の構図でも両経路の可視判定に差は無かった。
- 直した（15-B、下の節）: 以前の [Drive.metal](../native/src/Drive.metal) の `glassDrops` は視線をヨーだけの車体座標に直していたので、車体が傾くと雨粒の格子がガラスに対してピッチ角だけずれた（式からの見積もりで制動 0.025 rad、ガラスまで約 1 m で約 2.5 cm）。

## ワイパーと雨量、ガラスの位置

- ワイパーは Web 版と同じ 4 段（`state.driver.wipers` の 0 OFF、1 間欠、2 LO、3 HI）。`src/game/cockpit.ts` の `updateWipers` を [Cabin.cpp](../native/src/Cabin.cpp) の `Driver::advanceWipers`・`Driver::wiperSwing` に移した。LO は毎秒 40/60 往復、HI は 60/60 往復、間欠は LO の 1 往復（1.5 秒）と 4 秒の休み（周期 5.5 秒）、腕の振れは sin(πt)。OFF にすると拭いている途中の 1 往復を毎秒 1 往復の速さで終えて止まる。値は [CabinRules.cmake](../native/CabinRules.cmake) が TS から読む（`40 / 60` を C++ の整数除算にしないよう `float(40) / float(60)` で出す）。以前の Mac 版は 3 段（低速 0.81・高速 1.38 往復/秒、1 − cos の曲線）だった。
- 間欠の途中で別の段に切り替えると腕が跳ぶ（間欠だけ位相を休みつきで読むため）。Web 版も同じなので揃えたままにした。直すなら両方で直す。float の sin(π) は −8.7e-8 なので、振れは 0 で下を切る。
- Mac 版だけの挙動: 天気を切り替えると、雨が降っていれば LO（以前は低速 1）、降っていなければ OFF にする（API の `configure` は晴れ以外なら、雨の報告の無いアメダスでも LO）。Web 版の通常操作ではワイパーは手動で、簡単操作の雨量感知（`src/game/carControls.ts`）は移していない。
- 走り直し（`resetOnRoad`。出発地の選び直し・道路に戻る・リンクの start など）でもワイパーの段は保つ。Web の `controls.wipers` はリセットで戻らないため。以前は `Driver{}` で OFF に戻り、`weather=rain` 付きの start リンクで LO にした直後に止まっていた。結線（`Game::tick` が腕を進め、`Game::frame` が `sweep` を渡す）と天気キー・リセット・リンクの段は `drive-tests` の `checkWiperWiring` と `checkLinks` が守る。
- 雨量 `state.rainMmH`（`Preferences::rainMmH`）: 雨は `weatherSpells.ts` の `STEADY_RAIN_MM_H`（8）、アメダスは 10 分間降水量 × 6（`rainRateMmH` と同じ、未取得は 0）。小雨は Mac 版だけの天気で Web に値が無いので、Mac が飛沫やグリップに使っている雨の係数 0.36 を掛けて 2.88 mm/h にした（オーケストレーターの決定）。トンネルの中でも減らさない（Web 版 `src/main.ts` と同じ）。今は状態に出すだけで、使うのは雨粒のシミュレーション（15-C）。
- ガラスの位置と軸は `cockpit.glb` の `Windshield` の extras、寸法とワイパーの表は `src/game/rainGlass.ts` の `GLASS_W`・`GLASS_H`・`WIPER_SPECS` から読む。`checkGlassRules` が両者の一致を守る。表は式の中のリテラル（`0.9518 * GLASS_W`、`3.53 * DEG`）だったので、Web 側で値を変えずに割合と度の `WIPER_SPECS` に括り出し、`WIPER_BLADES` はそこから同じ式で作るようにした（`tests/rainGlass.test.ts` と `tsc --noEmit` を通した）。
- [Drive.metal](../native/src/Drive.metal) の `glassDrops` を、世界の向きの視線とガラス平面の交点で書き直し、ガラスとワイパーの直書き（原点・法線・寸法・目の位置・ピボット・半径・角度）を全部消した。`GlassUniforms`（128 バイト、[Cabin.hpp](../native/src/Cabin.hpp) の `glassUniforms`）を、直接描画は `setFragmentBytes(…, 2)`、Metal 4 はスロットごとの共有バッファを resolve の Argument Table の 2 番（表は 3 本に拡張）に束ねる。`Uniforms` の 224 バイトは変えていない（空いた `controls.w` は 0）。
- 計画との違い: ガラスの角は世界座標ではなく目からの相対で渡す。地図の原点から数 km の位置どうしをシェーダーの float で引くと mm 単位の段になり、粒と拭き跡の縁が走行中にちらつくため。CPU 側も車体の回転 ×（ガラスの角 − 目）で求め、大きな座標どうしを引かない。`Frame` には車体行列・ブレード角・雨量を足さず、`Frame::car`（`Pose::body()`）と `Frame::sweep` から求める（リプレイの `Frame` の複製を増やさないため）。
- 歪みの見た目（ハッシュ格子）はこのバッチでは変えていない。球冠の屈折に置き換えるのは 15-D。

検証（M2 Max、`claude/mac-15b-cabin`）:

- `drive-tests` の `checkWipers`: LO は 180 tick（1.5 秒）、HI は 120 tick で上まで振れて戻る。間欠は 1.5 秒の往復のあと 4 秒止まり、660 tick（5.5 秒）で次が動く（いずれも ±1 tick。float の位相が 1 tick 前後で折り返すため）。LO の 0.5 秒目で OFF にすると 1 秒以内に 0 で止まり、以後 6 秒動かない。全段で振れは 0〜1。`checkGlassRules`: glb と `rainGlass.ts` の寸法と 2 本 × 6 項目が 1e-4 以内。u・v・法線が直交する単位ベクトル。ガラス上の点への視線をシェーダーと同じ式に通すと、地図の原点から約 3.2 km の位置で水平・ピッチ 0.03 rad とも 1 mm 以内でその点のガラス座標に戻る。ピッチ 0.03 rad で法線が 0.03 rad 傾く。`checkRainRate`: 雨 8、小雨 2.88、晴れ 0、アメダスの 10 分 0.5 mm で 3、未取得で 0。
- [cabin.jsonl](../native/tests/cabin.jsonl): `wiper` 4 回で 1→2→3→0、`configure` の雨で `rainMmH` 8・`wipers` 2、小雨 2.88、晴れ 0。
- 変更前後の撮影（丸の内二丁目、夕方・雨・運転席・ワイパー OFF・水平、トーストを黒で隠す）: 両レンダラーとも fuzz 3% で 0.12 px（実質一致）。水平な車体では世界の向きの式が旧来の車体座標の式と同じ絵になる。加速（ピッチ −0.0124 rad）と制動（+0.0197 rad）では 850〜920 px 違い、差はガラスの範囲の粒の格子だけ（ピッチだけずれていた格子が車体に乗った）。`night.jsonl` の `marunouchi-rain` は腕の位置が変わった分の 11,335 px、夜の追従視点は画素一致。
- ガラスの矩形を青、右と左の拭き跡の扇形を緑と赤で塗る一時的なシェーダー（コミットしない）で、0.4 秒おきの 4 枚と加速・制動・旋回を両レンダラーで撮った。右（運転席側）の扇形の縁は腕のメッシュに沿う。左（助手席側）は、腕のメッシュがガラス面から 2〜3 cm 外にあり視線がガラスに浅く当たるため、縁が見えている腕より約 5°（1920×1080 で約 48 px）手前（下）に見える。CPU で求めた「ガラス面上のブレード先端」の画面位置は扇形の角と一致するので、シェーダーの誤りではなく視差。表も glb も Web と共有なので Web でも同じ。ブレードの接地線で拭くか腕の見かけに合わせるかは 15-D で Web と一緒に決める。ガラスの下端はどの傾きでもカウルと同じ画面位置に留まった。
- 直接描画と Metal 4 は、ワイパー 4 枚と傾き 3 枚で fuzz 4% の差 0 px。`just check-renderers`（Metal の API 検証とシェーダー検証あり）は 10 視点 × 2 回とも `changedFraction` 0。
- 性能: 足したのはフレームごとの 128 バイトの uniform と、もともとあった交点計算の定数を uniform の読み出しに替えたことだけ。`out/drive --benchmark --tiles .qa/mac/tiles --preset cabin --mode throughput --frames 2400` を変更前（`1aa71d28`）と変更後で 2 回ずつ測った（同じ作業ツリーで入れ替えてビルド。別の作業ツリーのビルドが同時に走っていたので揺れが大きい）。フレームの中央値は、直接描画の CPU が 3.48 / 3.10 ms → 2.22 / 2.90 ms、GPU が 3.37 / 3.37 ms → 3.71 / 3.22 ms、Metal 4 の CPU が 0.78 / 0.50 ms → 0.70 / 0.41 ms、GPU が 4.24 / 5.71 ms → 4.53 / 5.81 ms。同じ版の 2 回の間の揺れ（Metal 4 の GPU で 4.24 と 5.71 ms）の中に収まり、変更による差は読み取れない。

## フロントガラスの雨粒のシミュレーション（RainSim）

- `src/game/rainGlass.ts` の `RainSim`（着水・保持と滑り・風での吹き上げ・合体・尾の水滴・分裂・ワイパーの拭き取りと押し上げ・微小水滴の場・膜）を [RainGlass.cpp](../native/src/RainGlass.cpp) に行ごとに移した。粒は double の並列配列、場（水深・膜・しきい値）は float、`fieldBytes` は 1 セル 2 バイト、乱数は Web と同じ mulberry32（`Math.imul`・`>>>` を uint32 の演算に置き換え、seed 1 と 20261005 の先頭の値が node と一致）。`Game::tick` のワイパー更新の直後に、運転席視点（`Game::driverSeat()`: `camera == 1` で、徒歩・タクシー・タイトルでない。後ろを見ている間も含む）の間だけ毎 tick 1/120 s ずつ進める。Web も `cockpit.update()` の先頭で `!this.active` なら戻り（`src/game/cockpit.ts`）、`sim.step` を呼ぶのはその中の `updateWipers` だけで、`cockpit.setActive(isInCar && chase.mode === "cockpit" && !isFilmed)`（`src/main.ts`）なので、追従視点・徒歩・タクシーではガラスが止まる。乾いていても進め、腕の前回の角を追わせる。
  - 訂正: 最初の版（`ae3e23fa`）は計画の「Web も視点に依らない（cockpit.ts:345-346）」に従って全視点で進め、ここにもそう書いていた。これは `updateWipers` の中だけを読んだ誤りで、レビューで `update()` の先頭の早期リターンが見つかった。Mac が違える理由（描くのは運転席だけ）も無く、運転席以外でも雨の間 1 tick 約 144〜280 µs を払うだけだったので、Web に合わせた。
- 定数は [CabinRules.cmake](../native/CabinRules.cmake) が `rainGlass.ts` から `tokyo::rain` に double で読む（ワイパーの表と寸法も double で別に出す。float の `cabin_number` は `1.0e-3` の指数表記を読めず、体積の 1e-12 の釣り合いも保てないため）。式の中のリテラルを正規表現で読む代わりに、Web 側で値と計算順を変えずに名前を付けた: `CONTACT_DEG`（60）、`FILM_FULL_SHARE`（0.04）、Marshall–Palmer の `MP_SLOPE`（4.1）・`MP_EXPONENT`（−0.21）・`MM_H_PER_M_S`（3.6e6）、`MAX_DROPS`（1000）、`GLASS_SEED`（20261005）、描画の `RUNNING_SPEED`（2e-3）・`TAIL_SPEED`（0.15）・`TAIL_MAX`（1.6）。
  - レビューで、式の中の調整値がまだ約 20 個 C++ に写されていると指摘された（Web が調整し直すと Mac が黙ってずれ、性質のテストは境界が広くて落ちない）。同じやり方で名前を付けて読むようにした: しきい値の散らばり `THRESHOLD_MIN`・`THRESHOLD_SPAN`、上限での入れ替えの試行 `EVICT_TRIES`、飛沫の `SPLASH_STEP`・`SPLASH_PIECES_MAX`・`SPLASH_SPREAD`・`SPLASH_SHARE_MIN`、気流の分布 `AIR_BASE`・`AIR_GAIN`、保持力 `HOLD_BASE`・`HOLD_GAIN`、蛇行 `WANDER_SCALE`・`WANDER_OFFSET`、尾の粒 `TRAIL_SHARE_MIN`・`TRAIL_SHARE_SPAN`・`TRAIL_BACK`、分裂 `SPLIT_GAP`、押し上げ `DEPOSIT_LEAD_DEG`・`DEPOSIT_SIZE_MIN`・`DEPOSIT_SIZE_SPAN`・`DEPOSIT_MIST`、合体で残す量 `COARSEN_KEEP`、膜の打ち切り `FILM_CUTOFF`、乾いたとみなす量 `TRACE_DIVISOR`、蒸発で消える大きさ `DRIED_A2`、被覆の表 `COVER_STEPS`・`COVER_RANGE`。
  - 計算の形は変えていない（割り算は割り算のまま、`2 * DEG` は `DEPOSIT_LEAD_DEG * DEG`）。名前付けの前後で Web の `RainSim` を同じ入力（seed 20261005、30 mm/h の 30 秒で停車→30 m/s→8 m/s・ワイパーあり、その後 10 秒止む）で 4,800 step 回し、600 step ごとの粒数・体積と、x・a・`fieldBytes` の SHA-256 が一致した。native も `cabin-rain.jsonl` の `state.glass`（697 粒・2908.256 mm³・膜 0.953）が前と同じ。`tests/rainGlass.test.ts` の 13 件と `tsc --noEmit` も通した。
  - C++ に残る数は、式の一部で調整値でないものだけ: ½ρu² の 0.5、球の体積の π/6、分裂の ∛2、smoothstep の 3 と 2、ノイズの中心の 0.5、乱数の中心の 0.5、セルの中心の 0.5、掃いた幅の 2a、Λ を 1/mm から 1/m にする 1000、被覆のバイトの 255、蒸発の a² の 2、mulberry32 と hash2 の定数（node の値との一致を検査）、丸め誤差よけの 1e-9・1e-7・1e-6・1e-4・1e-3。C++ で計算するのは Web も式で作る値（球冠の体積係数 KAPPA、FRONTAL、格子の数とセルの寸法、被覆の表）。
- 設定は当初 `Preferences::rainGlass`（既定 ON、保存キー `rainGlass`）の独立の項目だった。G3 で画質の行 `rainGlass` に一本化し、`Preferences::rainGlass()` が `prefs.graphics` から読む（上の「画質」の G3 の節。旧保存キーは移行で読む）。API は `configure` の `rainGlass`、状態は `state.options.rainGlass` と `state.glass`（`drops`・`dropVolumeMm3`・`wetShare`＝微小水滴の被覆の平均・`film`＝膜の最大・`dry`）。描画へは `Frame::glass`（非所有のポインタ、OFF なら null）で貸す。`Frame` はリプレイの 240 枚に複製されるので、1000 粒と 320 × 180 の場は持たせない。そのためリプレイの画面は今のガラスを見せる（リプレイ中はガラスを進めない）。粒の描画用の詰め替え `packDrops`（`DropInstance`）も置いた。使うのは 15-D。
- Web と違うところ（理由）:
  - ワイパーが通るセルの角度順の表は、全シミュレーションで 1 つを共有して初回に作る（Web は RainSim ごとに作る）。テストが Game を何百も作り、そのたびに 115,200 回の atan2 と 2 回の並べ替えを払うため。値は同じ（安定ソートで同じ角度のセルの順も保つ）。
  - OFF にするとガラスを乾かす（計画の指示）。Web は唯一の `RainGlass` を進めないだけで作り直さない（`cockpit.ts` の `rain` は 1 個で、`graphics.ts` の rainGlass 項目に再読み込みも無い）ので、ON に戻すと前の粒がそのまま見える。Mac は OFF の間の古い粒を戻さない。作り直しは、設定を変える各所（configure、設定画面、保存の読み込み）ではなく `Game::tick` で行う（一度でも進めたガラスなら新しい `windshieldRain()` にする）。どの経路で OFF にしても同じ次の tick で乾く。
  - Web では運転席以外の視点でワイパーの位相もガラスと一緒に止まる（`updateWipers` が `cockpit.update()` の中にあるため）。Mac のワイパーは 15-B から全視点で動く。そのため運転席に戻った最初の step では腕の前回の角が古く、その間に腕が動いた帯を一度に拭く（上端での折り返しにあたれば押し上げも起こる）。腕が実際に動いた範囲なので見た目の破綻にはならないと判断し、ワイパーを Web のように止めることはしなかった。
  - tick の dt は float の 1/120 ではなく double の 1/120 を渡す。float では余りが積もり、約 44 時間ごとに 1 tick で 2 歩進むため。場の更新は 1/120 を 4 回足すと 1/30 にちょうど届き、30 Hz（node でも同じ）。
  - 被覆のバイトの添字は、範囲外を Web の `| 0` のように折り返さず 256 で頭打ちにしてから整数にする（C++ で範囲外の double を整数にするのは未定義のため）。水深が MICRO_SCALE の 8 倍を超えた時点で表は 255 なので、通常の範囲では同じ値になる。
  - pow・exp・atan2 の末尾のビットは V8 と一致しないので、Web との数値の一致は求めず、性質（下のテスト）を Web のテストと同じ境界値で合わせた。
- トンネルの中でも雨量を減らさない（Web と同じ、オーケストレーターの決定）。

検証（M2 Max、`claude/mac-15c-cabin`）:

- `drive-tests` の `checkRainGlass`（`tests/rainGlass.test.ts` と同じ保証と境界値）: 触れた 1.0 mm と 0.8 mm の粒が 1 つになり体積の相対誤差 1e-12 未満・半径 1e-9 以内。SLIDE_RADIUS が 2〜3 mm、1 mm の粒は 1 秒後も y 0.6（5e-10 以内）、4.5 mm の粒は 2 cm 以上下がる。40 km/h で 2 mm の粒は動かず 100 km/h で 5 cm 以上上がる。1/30 と 1/144 の刻みで 1 秒後の y の差 5e-7 未満。5 mm の粒が滑ると 1.5 mm 未満の粒が 3 個以上。ブレードの帯の粒は消え、rOut + 4 cm の粒は残る。50 mm/h で上限 300 にちょうど届き超えない。rainFlux(8, 80 km/h) は停車の 2.5 倍超、雨 0 の粒は 0。雨が無ければ 2 秒後も乾いている。8 mm/h の 3 秒でガラスの両端 10% に粒が届く。膜は乾いたガラスで 0、4 mm/h で 9.75 秒拭くと 0.9 超、雨が止んで 30 秒拭くと 0。mulberry32 と hash2（負のセルを含む）が node の値と一致。`packDrops` の半径・尾・向き。`checkGlassWiring`: 運転席で雨の 10 秒の走行で粒が付き `Frame::glass` に渡る（ワイパー OFF なら膜 0）、同じ 10 秒を 2 回流すと粒数・体積・場のバイトが一致、ワイパー LO で膜の最大が 0.5 を超える（ワイパーの角が Game 経由でシミュレーションに届く）、追従視点の 10 秒では乾いたまま、OFF の次の tick で乾き `Frame::glass` が null。`checkSettings`: 保存キー `rainGlass` の往復と、キーの無い古い保存で ON。
- [cabin-rain.jsonl](../native/tests/cabin-rain.jsonl): 雨・ワイパー OFF の停車 3 秒で 697 粒（2,908 mm³、被覆 0.027）、LO で 3 秒拭くと膜の最大 0.953、`rainGlass=false` の 1 tick 後に乾く。ON に戻して追従視点で 3 秒降らせても乾いたまま、運転席に戻して 1 秒で粒が付く。`just test-mac` の `cabin-rain`（ctest）で毎回流す（GPU を使わない）。`out/drive --replay` の応答の `state.glass` は 20 行とも元と一致。
- 負荷: `drive-tests` の `rain_glass_measured`（8 mm/h・40 km/h・ワイパー LO、7200 step = 60 秒）が 1.04 秒（1 tick 約 144 µs、粒は上限近くの 971 個）。別の作業ツリーのビルドが並行して走り load average が 20〜36 の中での値で、main を取り込んだ後に load average 270〜350 の中で測り直すと 1.28〜2.00 秒だった。静かな機械ではもっと短い。60 fps の 1 フレーム（2 tick）では約 0.3 ms で、運転席視点で雨の間だけ main スレッドに乗る。乾いていれば 1 tick は格子の初期化（34 KB）と空の走査だけ。標本を取ると、時間の多くは場の更新（30 Hz で 57,600 セル）と合体の近傍探索で、どちらも Web と同じ計算。`just check-mac-weather` は視点を指定しない（追従視点）ので、運転席だけで進めるようにした後はガラスを進めず、この負荷は乗らない（全視点で進めていた最初の版では、最長 108,000 tick の雨の経路 1 本あたり最大でおよそ 15 秒延びる見込みだった）。

## フロントガラスの雨粒の描画（光学）

`src/game/rainGlass.ts` の `RainGlass`（`drawDrops`・`dropMaterial`・`makePaneMaterial`）を直接描画と Metal 4 の両方に移した（15-D）。

- 粒のパス「Glass drops」: `packDrops` の配列（最大 1000 × 24 バイト、slot ごとの共有バッファ）を 1 粒 1 四角形でインスタンス描画し、ガラス座標の `glassCaps`（RGBA16Float 2048 × 1152、Web のデスクトップの大きさ `DROP_TEXELS`）に球冠の中の位置（RG、前乗算）と被覆（A）を書く。合成は前乗算の over、毎回 0 でクリア。ガラスの v 上向きを目標の行 0 側に置くので、resolve はガラス座標のまま読む（Web と同じ向き）。
- 微小水滴と膜の場: slot ごとの RG8Unorm 320 × 180 に、`fieldVersion` が変わったときだけ `replaceRegion` で上げる。slot ごとにしたのは、GPU がまだ読んでいる前のフレームの場を書き換えないため。
  - レビューで、設定を OFF→ON にしたあと同じ状態を 5 枚撮ると 1 枚だけ 1,209 px 違うと指摘された（直接描画と Metal 4 の両方で再現）。`fieldVersion` が `RainSim` ごとに 0 から数える番号だったため、作り直したガラスが前のガラスと同じ tick 数だけ進むと同じ番号に達し、前のガラスの場をその番号で上げた slot が上げ直さず、古い場（膜なし）を描いていた。新しい `Game`（API の `reset`）も同じ仕組みに当たる。番号はプロセス全体の `std::atomic` のカウンタから取るように直した（作ったときと、場が変わるたびに新しい値を取る）。slot 側で（世代, 番号）の組を比べる案も考えたが、1 つの番号で作り直し・新しい `Game`・コピーをまとめて覆えるので採らなかった。
- resolve（`Drive.metal` の `rainGlass`）: 画素の視線とガラス面の交点でガラス座標を求め、Web の `shade()` を行ごとに移した（錯乱円の 6 タップ＋中心、`microDrop`、`throughCap` の 3 回の反射の直線展開、`filmTilt` の膜の筋、`throughWindow`、ミップの段の選び方、夜の glow＝1 − `g.sun.w`、膜のもや）。15-B までのハッシュ格子の歪みとワイパーの扇形の近似は消した（拭き取りは RainSim がする）。画面全体の雨筋は Mac 独自の表現として残した。
- 微分（`dfdx`・`fwidth`）は全画素で分岐の前に求める。画素ごとに抜けると同じ 2 × 2 の隣の微分が未定義になるので、ガラスに 1 画素も掛からない 2 × 2 だけを `quad_any` でまとめて抜ける（室内とピラーの分の負荷を払わない）。描くかどうか自体はフレーム単位の `GlassUniforms.size.z`（`glassWet`: 運転席で前を向き、設定 ON、ガラスに何かある）で決めるので、乾いた・OFF・運転席でないフレームは粒のパスもミップも場の更新もしない。
- 定数: `N_WATER`・`CONTACT_DEG`・`MICRO_CELL`・`GLASS_W`・`GLASS_H` を [CabinRules.cmake](../native/CabinRules.cmake) が `rainGlass.ts` から読み、TypeScript のリテラルのまま `#define` の前置き `rain::glassShaderPrefix` にして、両経路の MSL の前に置く。接触角の sin と cot はシェーダーの中で求める（`std::sin` は C++26 まで constexpr でないため、文字列で渡す）。`DRAW_SCALE`・`MIN_DRAWN`・`RUNNING_SPEED` などは `packDrops`（C++）が掛けるので MSL には渡さない。Web 側は粒テクスチャの大きさ `[2048, 1152]` / `[1024, 576]` を `DROP_TEXELS` に名付けただけで値は変えていない（`tests/rainGlass.test.ts` 13 件と `tsc --noEmit` を通した）。
- 設定画面に「フロントガラスの雨粒」の ON/OFF の行と `Action::RainGlass`（API の `action` `rainGlass`）を足した。G3 で行は画質画面へ移り（表記は graphics.ts の行のラベルを `GraphicsRules.cmake` が読む）、`Action::RainGlass` は画質の行を巡回する別名として残した。

Web と違うところ（理由）:

- フレームのコピー: Web は室内を描く前に街だけをコピー（`copyForGlass`、ミップ付き）するが、Mac は 1 つのパスで街と室内を描き、resolve が既にブルーム込みの `lit` を読む。そこで `lit` にミップを持たせ、濡れたフレームだけ `generateMipmaps` する。コピーで増えるのはミップだけなので、別のテクスチャ（1080p で約 22 MB）と blit を足さなかった。粒の中の街にはブルームも映る（Web は板を描いた後にブルームを掛けるので、粒の中の灯りがにじむ。Mac は粒の像ににじみが入る）。
- 室内のマスク: Web のコピーに室内は無いが、Mac の `lit` にはある。色の α（室内 0、トンネルの路面 0.5、外 1）を被覆として使い、参照先のミップで平均した α から外の割合を `saturate(2α)` で見積もり、残りだけ暗い内装色（Web の `cabin`＝画面下中央のミップ 7 × 0.6）へ寄せる。2 倍するのはトンネルの路面（0.5）を外に数えるためで、半分が室内・半分が外のミップの texel も外と数える粗い見積もり。Web の `cabin` は街の路面を読むが、Mac の同じ位置は計器盤なので、粒の縁は Web より暗い。ワイパーの腕は室内の材質（α 0）なので、腕の上には水を描かない（Web は腕も窓の外として板を重ねる）。夜の halo も外の割合を掛ける。描く画素は α を 2 倍して 0.99 を超えるところ（外とトンネルの路面）で、計器盤・ピラー・ミラーには屈折がにじまない。計画の「α ≥ 0.99」だとトンネルの路面（0.5）で粒が消えるので採らなかった。
- 動きのブラー（main の motionBlur）との順番: Web は街をぼかしてからガラスが屈折させるので、resolve もブラーを掛けた色を下地にして水を重ねる。粒の中の像は `lit` のミップ（ぼかす前）から読む。粒の中に縮んだ像ではブラーの差が見えないため、ぼかした像のミップは作らなかった。ただしワイパーの膜はほぼ等倍（ミップ 1.5 段）で街を見せるので、膜の画素は膜が曲げた先の点の周りで main の `smeared()` を取り直す（画素ごとの分岐の中だが、微分を使わず level 0 だけを読むので許される）。最初の版は膜の画素がぼかす前の `lit` を 8 割ほど見せ、拭いた扇形だけブラーが消えていた（強のブラー・94 km/h・LO で、扇形の矩形を撮って並べると直す前は木と建物の縁が立ち、直した後は雨粒 OFF と同じく流れた）。
  - その直し方（`smeared()` を level 0 で読む）には別の問題があり、レビューで指摘された。ブラーが効く間（既定の「弱」でも約 42 km/h 以上か旋回中）は、膜が街をミップ film × 1.5 段でぼかす処理が抜ける。そのため拭いた扇形が停車時より鮮明になり、膜の筋のずれが段々に見えた（70 km/h・LO で、扇形の detail がブラー OFF 0.0202 → 弱 0.0263 と増えた）。Web はぼかした後のフレームをミップ付きでコピーし、膜はその lod で読むので、ブラーと膜のぼかしが両方掛かる。
  - そこで `smeared()` に読む段 `lod` の引数を足した（街は 0、膜は膜の段。明示の段なので画素ごとの分岐の中でも使える）。中心には既に読んだ `behind` を使い、結果は `seen` と同じく外の割合で内装色へ寄せる。ブラーの長さが 0 なら `seen` に戻る。
  - `optics.jsonl` の 60 km/h・LO の同じ tick で比べた detail（ブラー弱 / OFF）: 左の扇形は直す前 0.0307 / 0.0193、直した後 0.0192 / 0.0193。右の扇形は直した後 0.0275 / 0.0308。3 倍の切り抜きでも、直す前の鋸歯状の縁が消え、OFF と同じにじみになった。
- 板のメッシュの代わりに視線とガラス面の交点を使う（Mac は窓ガラスを不透明の反射材で描き、ガラスの板を別に描く経路が無い）。ガラスの範囲は交点が 0〜1 に入るところ。

検証（M2 Max、`claude/mac-15d-cabin`）:

- 撮影（丸の内二丁目、`out/drive --script` の `capture`、両レンダラー）: 昼・雨・ワイパー OFF の停車 20 秒（1000 粒）で、粒が点在し縁が暗く、上の窓ガラスの像や木の緑を粒の中に映す。ワイパー LO の上り途中では、腕が通った扇形が澄み、腕の前に押された粒の列がある（扇形と膜の向きが描いた腕と合う）。94 km/h（麻布十番、9 秒加速）では粒が尾を下に引いて上へ流れる。制動の傾きでも粒の領域はガラスの枠とずれず、計器盤とピラーに粒は無い。夜は粒が窓明かりを点として拾い、全体が灰色にならない。設定 OFF ではガラスが澄み、雨筋だけ残る。首都高のトンネル内（自動運転 46 秒）でも壁と路面に粒が出る。直接描画と Metal 4 の 3 枚（停車・拭き取り・夜）は fuzz 4% で差 0 px。`quad_any` の早抜けを入れる前後で 6 枚とも fuzz 2% で差 0 px。
- `just check-renderers`（API とシェーダーの検証あり）: 雨の運転席 `cabin` と続く `cabin-day` で両経路とも `glassPasses` 1、他の視点は 0、画像の差 0。比較は `glassPasses` が両経路で等しく `glassWet` と一致することも要求する。
- 画素の検査（[optics.jsonl](../native/tests/optics.jsonl) の末尾、`reset` の後の雨の運転席。判定は [CheckOptics.cmake](../native/tests/CheckOptics.cmake)）:
  - ctest（`optics-api`）で毎回見るもの: 濡れた capture の `glassPasses` が 1、OFF が 0。OFF→ON で作り直したガラスを前と同じ tick 数（1,800）進め、tick を進めずに 4 枚撮ると、扇形と画面全体の detail と輝度が 4 枚で一致する。直す前のビルドでは 2 枚目が 0.0318（ほかは 0.0255）で落ちることを確かめた。
  - `just check-mac-optics`（IMAGE=ON）で加えて見るもの: 同じ tick の雨粒あり・OFF で、ガラスの矩形の detail が 1.1 倍以上（0.0301 と 0.0254）、計器盤の輝度と detail の差が 50 ppm 以内（実測 0）。60 km/h・LO の同じ tick で、ブラー弱の膜の扇形の detail が OFF の 1.03 倍以下。直す前のビルドの結果（左の扇形 0.0307 と 0.0193）はこの条件で落ちる。
- `drive-tests`: 別々に作った 2 つのガラスの `fieldVersion` が違い、作り直して同じだけ進めても前のガラスの番号に戻らない。前置きに `#define N_WATER 1.333` などが入り粒テクスチャが 2048 × 1152、`glassWet` が運転席の濡れたガラスで真・追従視点・後ろ向き・乾いたガラスで偽、`Action::RainGlass` で反転し drive.json の往復で保たれ 2 回で戻る、設定画面に行がある（3 つの画面の大きさで枠に収まり重ならない）。[cabin-rain.jsonl](../native/tests/cabin-rain.jsonl) に `action` `rainGlass` → 1 tick で乾く → もう一度で ON に戻り 1 秒で粒が付く、を足した。
- 性能（`out/drive --benchmark --preset cabin --mode throughput --frames 2400`、雨の夜・ワイパー LO、新しい `--rain-glass on|off` で同じビルドを比べた。別の作業ツリーのビルドが並行し load average 28〜132 の中なので揺れが大きい）: `quad_any` の早抜けを入れる前の版で、GPU の 1 フレームの中央値は Metal 4 が雨粒なし 4.10 / 4.44 ms → あり 4.49 / 5.79 ms、直接描画が 4.04 / 2.61 ms → 4.70 / 3.22 ms。早抜けを入れた後の `--mode stages` の Metal 4 の post 区間（ブルーム・粒のパス・ミップ・resolve）の中央値は 3 回で 0.55 / 0.40 / 0.32 ms → 1.00 / 2.05 / 0.75 ms で、雨粒は 0.4〜0.6 ms 程度を足す。早抜けの有無を同じビルドの同梱シェーダーの差し替えで 3 回ずつ比べた post の中央値は 0.73 / 1.38 / 1.36 ms と 2.08 / 1.44 / 1.43 ms で、負荷の揺れの中で早抜けが遅くなる兆しは無い。CPU は Metal 4 で 0.35〜0.44 ms → 0.40〜0.52 ms（粒の詰め替えと場の上げ）。上の表（雨の夜の運転席 cabin）は CPU の平均で、測り直した Metal 4 の雨粒ありの CPU 平均は 0.471 / 0.605 ms、直接描画は 2.285 / 3.836 ms（負荷が高く、表の 188bfd87 の値とは並べられない）。main（動きのブラーを含む）を取り込んだ後に同じ比較を 2 回ずつ流すと（load average 32〜139）、GPU の中央値は Metal 4 が 5.31 / 4.86 ms → 5.88 / 4.70 ms、直接描画が 4.37 / 5.08 ms → 5.24 / 5.03 ms、CPU の中央値は Metal 4 が 0.22 / 0.16 ms → 0.33 / 0.58 ms、直接描画が 1.24 / 1.29 ms → 1.28 / 1.40 ms で、揺れの中で 0.5 ms 前後を超える差は読み取れない。膜のブラーを膜の段で読むように直した後の `--rain-glass on`（load average 214）は、Metal 4 が 366 fps・CPU 中央値 0.90 ms・GPU 中央値 3.68 ms、直接描画が 223 fps・3.00 ms・2.94 ms。

## リンク（URL スキーム）で開く

`tokyo-open-drive://` は Info.plist の `CFBundleURLTypes` で登録し、`kAEGetURL` の Apple event を `NSAppleEventManager` で受ける（[Platform.cpp](../native/src/Platform.cpp) `listenForLinks`）。このアプリは `NSApplication` の委譲先を持たず、自前のループで `nextEventMatchingMask:` を回すので、実行時に作った小さなクラスを受け手にし、`finishLaunching` より前に登録する（リンクで起動した時の最初のイベントを取りこぼさないため）。受け手は文字列を貯めるだけで、読み取り（[Link.cpp](../native/src/Link.cpp) `parseLink`、プラットフォームに依存しない）と反映（`Game::openLink`）はデスクトップのループで行う。

どの Web ページからも開けるので、リンクでできることは出発地（`start`）・目的地（`route`）・時刻・天気だけにした。`--api` の操作（撮影の書き出し、`configure` の全項目、ソケット）はリンクから呼ばない。緯度経度は 23 区（`Catalog::town`）の内だけ、文字列は 120 バイトまでの正しい UTF-8 で制御文字なし、URL 全体は 2048 バイトまで。Web 版の共有リンク `?start=緯度,経度` は、ホストを `tokyo-open-drive://` に替えればそのまま開ける。ログには種類・結果・断った理由だけを書き、URL と緯度経度は書かない（Web 版で緯度経度の共有に注意を出しているのと同じ理由）。読み取りの境界は `drive-tests` の `checkLinkParsing`、画面ごとの動き（タイトルではタイトルのまま出発地だけ変える、一時停止中は移動して走行に戻る）は `checkLinks` で検査する。

## ログの調べ方

[macOS CI の初回実行](https://github.com/kexi/tokyo-od-game/actions/runs/49172348247) では標準エラーの 79 行目が `I` で始まり、JSON として読めなかった。出力元は未特定。`schema-api` は `--logs` の全行を検証してから、標準エラーに出た JSON オブジェクトの並びと照合する。標準エラーに診断文を 1 行足した試験は通り、保存記録にない JSON オブジェクトを 1 行足すと不一致を検出した。

`--check-schema log` と `--replay` は各行とセッション全体を検査する。途中で欠けたログの再生で、以前は終了を確認する前に 35 命令を実行した。現在は実行前に全行の順番・トレース・要求と応答の対応・終了を調べる。末尾の欠落、応答の取り違え、連番の変更を [API テスト](../native/tests/CheckApi.cmake) で検査する。再生時は `replay_validated` の `sourceTraceId`、`sourceBuild` を元ログと突き合わせる。8 行程の 65 命令を再生して、各応答から `jq -cS '[.op,.requestId,.state]'` を取り出し、記録時と一致することを `cmp` で確認した。同梱データと生成したルールはビルド識別子に含む。外部の地図のタイルや日時に依存する操作は入力も合わせる。

`Trace::begin` はそれより前にログが 1 行でも出ていると例外で止まる。セッションは必ず `session_start` から始まり、全行が同じ `traceId` と `build` を持つ（log.schema.json）。2026-12-20 には `just measure-offline-routes` が "Changed traceId or build"（その前の 2 行は "Expected session_start"）で落ちた。drive-tests が `Trace::begin` の前に `Catalog` を読み込み、その中の `tree_species_read`（街路樹の暦の PR）と `expressway_spots_read`（都市高速の PR）が仮の build `native-tests` のまま先頭に出ていた。アプリ本体（Main.cpp・Commands.cpp）は先にセッションを開いているので起きない。drive-tests も同じ順にし、通常のテスト実行もセッション `native-tests` の中で行う。これで CI の ctest が順番の崩れを例外で検出する。`Catalog` を読み込む前に `Trace::begin` を戻すと、ctest の drive-tests が "Events were logged before session_start" で落ちることを確かめた。直した後の `measure-offline-routes` は schema の検査と到着数の検査を通った。
