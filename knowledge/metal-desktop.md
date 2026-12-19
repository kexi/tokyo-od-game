---
type: Reference
title: Mac 版の描画、走行テスト、トレースの再生
description: C++20 と Metal で動かす Mac 版の検証記録。M2 Max の 1080p 描画、地図の差し替え、Core ML、定点画像、右折待ち、ログ破損時の検出を同じ入力で確かめる手順と限界。
tags: [rendering, roads, testing, logging, plateau, physics]
status: draft
stale_after: 2027-06-14T00:00:00Z
generated: { by: codex, at: 2026-12-13T21:05:00Z }
updated: { by: claude-opus-5-5, at: 2026-12-19T04:00:00Z }
verified:
  - { by: "process:compare-renderers-validation", at: 2026-12-19T02:50:00Z }
  - { by: "process:optics-api", at: 2026-12-19T02:48:41Z }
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
  - { resource: native/src/Render.cpp }
  - { resource: native/schemas/log.schema.json }
  - { resource: native/src/GpuDriven.cpp }
  - { resource: native/src/Optics.cpp }
  - { resource: native/tests/CheckOptics.cmake }
  - { resource: native/src/Drive.metal }
  - { resource: native/src/Cull.metal }
  - { resource: native/src/Sky.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/CheckApi.cmake }
  - { resource: native/tests/city-routes.jsonl }
  - { resource: native/tests/departures.jsonl }
  - { resource: native/tests/CheckBuildId.cmake }
  - { resource: native/src/LaneClearance.cpp }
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
- `Uniforms`（224 バイト）と `CullView`（256 バイト）は Cull.metal も同じ並びで読むので増やさない。ブルームの値は別の `OpticsUniforms`（32 バイト、[Optics.hpp](../native/src/Optics.hpp) で static_assert）。Metal 4 は slot ごとの共有バッファに直接書く（`copiedBytes` は 0 のまま）。直接描画は `setFragmentBytes` で、その分を `copiedBytes` に数える。
- Metal 4 の argument table は、連鎖を確保し直したとき（resize）にだけ書く。prefilter 用 1 つ、読む段ごとに 1 つ（down と up が共有）、compose 用に始まりの段ごとに 1 つ。どれもフレームごとには書き換えない。Metal 4 は表から読む描画先の依存を追わないので、各パスの先頭で `barrierAfterQueueStages(Fragment → Fragment)` を置く。連鎖の 5 段と `lit` は bind の作り直しで residency set に足す（抜けると `MTL_DEBUG_LAYER` 付きの check-renderers が落ちる）。
- 統計: `FrameStats.postPasses`（連鎖と compose の数。高 10、低 8、なし 1）。画質から計算した値ではなく、各経路が全画面パスを描くところで数えた値（直接描画は全画面パスの関数の中、Metal 4 は primary の中。resolve は含めない）。draws と executions には数えない（空と resolve も数えていない）。Metal 4 の `bindings` には表を設定した回数として足す。タイムスタンプは既存の「post」区間に全部入り、数は変えていない。
- `just check-renderers` の 10 ケースは、夜（1001 × 607）を 低、歩道の地図を なし、他を 高 で描き、どの分岐も 2 経路で画素一致（2026-12-19、API とシェーダーの検証あり、平均誤差 0、最大 1/255）。比較の述語に「postPasses が両経路で等しく、画質から決まる数（optics::postPasses）にも等しい」を足した。描いた数を数えるので、片方の経路がパスを落とすと落ちる。
- `--benchmark` に `--bloom high|low|off` を足した（report の `bloom`）。測った費用は [空・光・ブルーム](sky-light-and-bloom.md) の「Mac 版」。
- capture の `measure`（矩形ごとの平均輝度・最大輝度・平均 RGB・隣の画素との差 `detail`・表示値のしきい値以上の割合 `shareAbove`）は 8 bit の画像を CPU で数える。GPU のフレーム内では測らないので、後段の HUD も含む（測るときは `hud: false`）。

## 地図の差し替えと天空遮蔽

- Web 版の道路の組み立て時間を抑える変更（#327）を受け、Mac 版では新しい地図のバッファー準備をワーカー側へ移した。 `scene_installed` の `prepareUs` は準備、`durationUs` は交換、`geometryBytes` は形状の量。デスクトップでは渡し終わった CPU 側の形状を解放する。
- 保存済みの銀座・丸の内・秋葉原の地図で、前の GPU 処理の完了後に 9 回ずつ計測（`6b04dd18` の前後）。交換の中央値は順に 16.974 → 1.839 ms、14.561 → 2.481 ms、16.355 → 1.075 ms。移した準備は 16.559、14.448、20.781 ms。形状は約 126〜165 MB。読み込み全体の所要時間、GPU 待ち、ゲームの状態更新を含めた値ではない。
- `just check-ane` では Core ML の演算計画の 2 層とも Neural Engine が候補。CPU 版との最大絶対誤差は 0.00048828125。11 回の測定例は CPU 1.50 ms、モデル 2.76 ms。実際の演算割り当ては Core ML が決める。モデルを開けない場合も CPU で生成できる。
- `63855dd4` では入力面に直接描き出し、出力面から読み出して、地図更新時の 1 MiB の中間画像 2 枚を省いた。上記 3 地点で各 31 回を旧・新・新・旧の順に計測。各地点で結果の SHA-256 はすべて一致した。銀座の中央値は順に 6.64、5.94、8.38、7.57 ms。高速化は確認できなかった。

## 定点画像と走行

`just shoot-mac-views` で昼夜、交差点、車道脇、橋、掘割、トンネルなどを固定視点で撮る。34 枚から 40 枚へ表を増やす前の指摘には、街路の備品、雨の高架下、擁壁と路面の継ぎ目などがあった。40 枚の 1 周目で河岸の笠石の隙間も見つけた。`4d63e2a8` の 2 周目までで `just check-convergence metal` が 2 周連続で新しい Critical・Warning がなく未解決もないと判定した。

- 1920 × 1080、4 倍 MSAA、Metal 4。40 視点の数値では投影誤差の最大は 0.000184 px 未満（上限 0.5 px）。複数のパスを含め ICB の実行は 7〜8 回。対象の範囲や画角は [視点表](../scripts/qa/views/metal.json) を参照。
- `just check-mac-routes` は 8 行程、計約 22.34 km。記録した地図で全行程が接触・違反なく停止して到着し、横断歩道との最小の離れは 11.415 m。`just check-mac-route` は別に丸の内と銀座の往復を検査する。`just check-mac-streets` の 5 地点、橋、地下道と、麻布台を通る `just check-mac-expressway` も個別に確認する。
- 三原橋のバスと右折に関する #328・#329 は、相手の幅と向き、対向車以外の横切りを C++ 側でも判定する。右折の予測範囲は 4.5 秒。相手の初期距離を 14、16、18 m に変えた検証で、3 件とも右折前に止まり、相手が通った後に発進。これは同じ条件の再現試験で、現実の運転判断に使うものではない。
- #330 の一時停止後と広い道路への進入待ちを交通車に反映。幅の比較には歩道を含む幅員、待つ位置には車道幅を使う。1.5 倍、余裕 3 秒、範囲 100 m は Web 版の `ROADWAY_ENTRY_YIELD` から読み取るゲームの仮定。C++ の `checkEntryYield` では幅員 32.5 m・車道幅 7.5 m に接続する最後の区間を 3 m とした。交差点中心の 3.75 m 手前が前の区間にあっても待ち、左折では合流先と同じ向きに来る車を待つことを確認。一時停止の試験は交差車がいる間の 2.5 秒は停止し、通過後に再発進する。信号のある交差点や別の高さの車は除く。
- #331 の三原橋を模した `checkKerbAhead` では、直線の一方通行路で縁石と車線中心の距離が 24 m の間に 1.52 m から 0.46 m に縮まる。建物だけを見る旧処理では、時速 50 km で車体側面と縁石の間隔を 30 cm より大きく保つ試験に失敗した。経路を作る際に歩道と交通島も左右で探り、手前から走行位置を移すと通過した。単一車線の一方通行では車道幅、複数車線では自車線の幅で補正を制限する。
- 押上で目的地を設定しないと、発進位置から 10.846 m、2.342 秒で壁に接触して自動運転が切れた。開始位置の車体が収まっても直後の道を通れるとは限らない。方角を指定しない街路では車線内の補正を掛けて先の 35 m の障害物を調べ、通れる候補を優先する。方角指定の定点と別の階層は対象外。`just check-mac-departures` で夕方の 9 地点を 12 秒ずつ走らせ、押上は 113.264 m、他の 8 地点は修正前と同じ距離。いずれも接触・違反なし。

## リンク（URL スキーム）で開く

`tokyo-open-drive://` は Info.plist の `CFBundleURLTypes` で登録し、`kAEGetURL` の Apple event を `NSAppleEventManager` で受ける（[Platform.cpp](../native/src/Platform.cpp) `listenForLinks`）。このアプリは `NSApplication` の委譲先を持たず、自前のループで `nextEventMatchingMask:` を回すので、実行時に作った小さなクラスを受け手にし、`finishLaunching` より前に登録する（リンクで起動した時の最初のイベントを取りこぼさないため）。受け手は文字列を貯めるだけで、読み取り（[Link.cpp](../native/src/Link.cpp) `parseLink`、プラットフォームに依存しない）と反映（`Game::openLink`）はデスクトップのループで行う。

どの Web ページからも開けるので、リンクでできることは出発地（`start`）・目的地（`route`）・時刻・天気だけにした。`--api` の操作（撮影の書き出し、`configure` の全項目、ソケット）はリンクから呼ばない。緯度経度は 23 区（`Catalog::town`）の内だけ、文字列は 120 バイトまでの正しい UTF-8 で制御文字なし、URL 全体は 2048 バイトまで。Web 版の共有リンク `?start=緯度,経度` は、ホストを `tokyo-open-drive://` に替えればそのまま開ける。ログには種類・結果・断った理由だけを書き、URL と緯度経度は書かない（Web 版で緯度経度の共有に注意を出しているのと同じ理由）。読み取りの境界は `drive-tests` の `checkLinkParsing`、画面ごとの動き（タイトルではタイトルのまま出発地だけ変える、一時停止中は移動して走行に戻る）は `checkLinks` で検査する。

## ログの調べ方

[macOS CI の初回実行](https://github.com/kexi/tokyo-od-game/actions/runs/49172348247) では標準エラーの 79 行目が `I` で始まり、JSON として読めなかった。出力元は未特定。`schema-api` は `--logs` の全行を検証してから、標準エラーに出た JSON オブジェクトの並びと照合する。標準エラーに診断文を 1 行足した試験は通り、保存記録にない JSON オブジェクトを 1 行足すと不一致を検出した。

`--check-schema log` と `--replay` は各行とセッション全体を検査する。途中で欠けたログの再生で、以前は終了を確認する前に 35 命令を実行した。現在は実行前に全行の順番・トレース・要求と応答の対応・終了を調べる。末尾の欠落、応答の取り違え、連番の変更を [API テスト](../native/tests/CheckApi.cmake) で検査する。再生時は `replay_validated` の `sourceTraceId`、`sourceBuild` を元ログと突き合わせる。8 行程の 65 命令を再生して、各応答から `jq -cS '[.op,.requestId,.state]'` を取り出し、記録時と一致することを `cmp` で確認した。同梱データと生成したルールはビルド識別子に含む。外部の地図のタイルや日時に依存する操作は入力も合わせる。
