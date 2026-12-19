---
type: Reference
title: Mac 版の描画、走行テスト、トレースの再生
description: C++20 と Metal で動かす Mac 版の検証記録。M2 Max の 1080p 描画、地図の差し替え、Core ML、定点画像、右折待ち、合図（第53条）の判定と自動運転の合図、ログ破損時の検出を同じ入力で確かめる手順と限界。
tags: [rendering, roads, testing, logging, plateau, physics, traffic-law]
status: draft
stale_after: 2027-06-14T00:00:00Z
generated: { by: codex, at: 2026-12-13T21:05:00Z }
updated: { by: claude, at: 2026-12-19T03:33:00Z }
verified:
  - { by: "process:signals-ctest-b0-review", at: 2026-12-19T03:29:00Z }
  - { by: "process:sharp-left-sweep-b0", at: 2026-12-19T03:27:00Z }
  - { by: "process:city-routes-replay-b0-review", at: 2026-12-19T03:31:00Z }
  - { by: "process:signals-ctest-b0", at: 2026-12-19T02:01:30Z }
  - { by: "process:city-routes-replay-b0", at: 2026-12-19T01:58:00Z }
  - { by: "process:expressway-move-off-b0", at: 2026-12-19T02:02:00Z }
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

## 描画の比較

Apple の metal-cpp は `native/Dependencies.cmake` でコミットと SHA-256 を固定する。アプリ側の C++ とシェーダー側の MSL で材質番号がずれないよう、構成時に `Drive.metal` の列挙型を読む。Metal 4 の経路は共有メモリにフレームごとのインスタンスを書き、Compute で可視判定し、Indirect Command Buffer の範囲を GPU が決める。シェーダー検証を有効にした実機で範囲指定の実行が空になり、空と HUD だけが残った。検証中は未使用の命令をリセットし範囲を明示する。`just check-renderers` が両方の実行方法を直接描画と照合する。

`188bfd87` で `--benchmark --tiles .qa/mac/tiles --frames 2400 --mode throughput` に `--preset` と `--renderer` を指定。1 回目は Metal 4 を先、2 回目は直接描画を先にした。表は各試行でのフレーム当たり平均 CPU 描画時間。画面外、1920 × 1080、HUD は固定。実際の交通を反映した 600 フレームを 4 回再描画する。物理・入力・HUD 更新・画面同期を含むプレイ時の FPS はこの値から推定できない。

| 場面                 | 直接描画 1 回目 / 2 回目 | Metal 4 1 回目 / 2 回目 | 直接描画の平均描画回数 | Metal 4 の平均 ICB 実行回数 |
| -------------------- | ------------------------ | ----------------------- | ---------------------- | --------------------------- |
| 昼の追従 drive       | 1.940 / 1.185 ms         | 0.421 / 0.130 ms        | 867.6                  | 2.25                        |
| 雨の夜の運転席 cabin | 2.289 / 1.456 ms         | 0.202 / 0.113 ms        | 1144.0                 | 2.27                        |

ICB は複数の描画をまとめる。Metal 4 側が実際に描いた indexed draw はそれぞれ平均 550.3、603.4。共有メモリで計測対象のフレーム内コピーは 0 バイト。GPU 時間は追従の初回が 5.182 → 6.602 ms で、CPU 負荷と同じ方向には動かなかった。負荷や計測順で変わるため、機器をまたぐ性能保証には使わない。

夜の車体に見えた細かい汚れは、夜間の反射に局所的な輝度差が強く出たもの。反射用キューブマップの参照解像度を粗さに合わせた。初期の同じ構図で `+651+529` から 132 × 37 px を切り出し、左右に隣接する 4,847 組のうち RGB のどれかの差が 20/255 以上の数を比較。旧版 154、対照 27、修正後 32。これはその構図に限った比較で、別の時刻やカメラの画像を同じしきい値で判定しない。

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

## 合図（第53条）の判定と自動運転の合図

判定は Web 版の手順（main.ts の turnAt・laneHeld と `src/game/signalOmission.ts`）を `native/src/SignalLaw.cpp` に移した。6 秒、判定の 25 m、監視を始める 20 m、向き 0.7、車線を数える 15 km/h と向き 0.85、冷却 15 秒、classifyTurn の 22・50・150 度は `native/LawRules.cmake` が TS から読む。名前の無かった数値は TS 側で名前を付けて export した（値と振る舞いは同じ）。違反の行の `signal` に合図の記憶（何秒前か）、交差点からの距離、監視の長さ、角度、車線を残す。

- Web 版との違い:
  - 判定は毎 tick（120 Hz）で、Web 版は 200 ms ごと。
  - 高速の上の特例（`laneCountedIn` の `heldRun` と `isIntoMerged`、`src/world/laneLinks.ts`）は入れていない。native には合流リンク（LaneLink）が無いため。重なった別の run の床版や、ランプから本線へ入る所で、車線を変えたと数え得る（記録しすぎる側の違い）。
  - 車の下の道の探し方: Web 版は 30 m 以内の道を探し、車道幅の半分 + 1.5 m の内側を道の上と見る（main.ts の `onRoad`）。native は 21 m 以内、車道幅の半分 + 0.75 m（`lawLocateM`・`lawRoadMarginM`、以前からの `checkRules` の値）。
  - 発進の合図: native は測量の差し替え（`changeCity` からの作り直し）では 3 秒を構えない。Web 版は道路網が替わると経路を作り直し（autoDriver.ts の `needsGraphPlan` → `replan`／`plan`）、その `acceptRoute` が止まっていれば 3 秒を構える。native は走行中に測量を差し替える（`pilot-ginza` の 2 行程で `city_ready` が 14 回、うち走行中の作り直しが 11 回）。止まっている時（信号待ち、右折待ち）に差し替わるたびに 3 秒を構えると、同じ行程がそのつど遅れる。
  - ずれの合図（`MOVING_ACROSS_M` の 0.3 m）の測り方: Web 版は自動運転が追う横位置と目標の横位置の差（`target - this.lateral`。計画の上でまだ動く量）で測る。native は車の位置と経路の上の車の射影点との横の差で測る。native は計画に無い車のずれ（曲がりで外へふくらんだ分）にも合図を出す。
- 測量のたびに辺の番号が振り直されるので、`changeCity` で保持した車線を捨てる。リセットと翌日では、監視・車線・前回の位置・合図の記憶・発進の状態を捨てる。
- 自動運転中の合図の記憶は、自動運転が出した合図から取る。車の灯火は `Driver::advance` がハンドルが戻ると消すため。Web 版も `autopilot.driver.signal` を読む。手動では非常点滅表示灯を左右両方の合図として記憶する（Web 版の `carControls.ts` の `lamps()` と同じ）。以前は方向指示器だけを記憶し、非常点滅のまま曲がると native だけが記録した（`checkManualTurn`・`checkManualLaneChange` で確かめた）。
- 進む向き: 監視する節点、進入の向き、車線の数え方は、車の向きと道の向きの内積の符号で決める（main.ts の `dir`、`laneCountedIn` の `Math.sign(align)`）。`Graph::locate` は一方通行の道に車の向きによらず道の向きを返すので、以前は逆走すると後ろの交差点を監視し、25 m 先で -180 度の転回として「右折の合図なし」を記録していた（節点が 12 m 離れた交差点を直進した場合。`checkWrongWay`）。前の交差点は監視されず、そこで曲がっても記録されなかった。車線は Web 版と同じく、その道の車線を進む向きの左から数える。
- 自動運転の合図: 同じ判定を経路の上で先に走らせて（`previewSignals`。1 m 間隔、向きは経路の接線、速度は車線を数える側）区間を決める。曲がりは交差点の 30 m 手前から判定の位置まで、車線変更は max(30 m, 3 秒 × 制限速度) 手前から 35 m 先まで、合流は節点の 70 m 手前から 15 m 先まで。角度が境から 6 度以内でも出す。6 度は native の操舵の余裕で、規則の閾値ではない。
- 節点ごとに分類しない理由: native は大きな交差点を短い辺に分ける。45 度の折れが 2 つ続く場合、節点ごとではどちらも斜め右で合図が要らない。一方、判定は進入の向きと 25 m 先の向きで右折と見る。`checkPilotTurns` で確かめた。
- 再生だけでは足りなかった例: `ginza.jsonl` の 2 本目の八重洲二丁目。経路は長さ 9.8 m の辺の終わりの交差点の手前で曲がり始め、向きが 0.68 に落ちて監視が始まらなかった。代わりに交差する道の節点で監視し、曲がりと見なかった。車は経路より遅れて曲がるので進入路で監視が始まり、106 度の左折として記録された（左の記憶は無し）。そこで各交差点を「到着する辺の向き」と「節点から 25 m 先の経路の向き」で判定した区間も足した。重なって食い違う所は再生の区間を先に取る。
- 限界（鋭い左折）: 左へ 120 度を超えて折り返す交差点では、自動運転が自分の合図不履行を記録することがある。合図は経路の角度で決めるが、判定は節点から 25 m の所の車の向きで決める。その車の向きが経路の向きから 15〜40 度ずれ、150 度の境（左折か転回か）をまたぐ。
  - 原因は経路の形。`Graph::trace` は曲がりを、内側の車線の線どうしの交点の近くで、車が回れない半径で折り返す。曲がりの前後の点の間の弦は、片側 2 車線の 140 度で 2.45 m、片側 1 車線の 140 度で 5.70 m（片側 1 車線の 90 度は 10.38 m）。車の最小の回転半径は約 6 m で、140 度を回るには約 11 m の弦が要る。
  - 車は舵を切り切ったまま経路の外へふくらみ（片側 2 車線の 140 度で 7 m）、戻る時に向きが行き過ぎる（右折の合図なしの側）。150 度を超える道では回り切る前に 25 m に達する（左折の合図なしの側）。合図の 6 度の余裕は 22 度の境のためのもので、150 度の境では左右が逆になるので余裕では吸収できない。
  - 作った道（南からの進入路、左へ N 度の出口、右への脇道、制限 40 km/h、進入路の 80 m から出口の 150 m へ自動運転、交通なし）で測った。下の表は、節点の 20 m 以内に入った後、初めて 25 m を出た時の車の向き（度、+ が左）と、経路からの最大のずれ（m）。「未着」は 60 秒で着かなかったもの。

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
    | 160      | -163.2            | 11.0 | なし           | 128.2             | 7.6  | 左折の合図なし |
    | 165      | —                 | 20.6 | 未着           | 127.2             | 5.9  | 左折の合図なし |
    | 170      | —                 | 11.1 | 未着           | 137.5             | 4.3  | 左折の合図なし |

  - `checkPilotTurns` は、記録が出ないと分かっている 100 度と 115 度（片側 1・2 車線）だけを確かめる。同梱の台本（`check-mac-routes` など）には該当する場面が無く、記録は 0 件。
  - 直すには、外へふくらんでから回る（または切り返す）経路を `Graph::trace` で作るか、自動運転の経路で鋭い左折を避ける必要がある。どちらも経路の計画の変更で、この合図の移植には入れていない。速度を落とす・追従を締める直し方は採らなかった。片側 2 車線の 140 度では、舵が約 3.4 秒（2〜4.4 m/s）切り切ったままで、経路そのものが車の回れる半径より小さいため。
- 発進: 止まった状態で経路を受けると、右の合図を 3 秒出してから動く。停止線か前の車が 15 m 以内なら出さずに進む。一度出したら 0.5 m/s を超えるまでもう出さない（autoDriver.ts の moveOff）。測量の差し替え（`changeCity`）による経路の作り直しでは構えない（Web 版との違い。上を参照）。同じ停止で経路を設定し直しても、もう一度は出さない（`checkMoveOff`）。発進の 3 秒のぶん台本の時刻が遅れる。`checkGridlock` の再開の待ちを 1 秒から 4 秒にした。`expressway.jsonl` は 3 秒の発進の手順を足した（それが無いと距離が 1072.5 m で、下限 1100 m を割った）。
- e3f35f5b（未ビルドの途中の版）では、同梱データの台本で合図不履行が 5 件出ていた。`pilot-ginza` の auto-8（有楽町二丁目、進路変更）と auto-28（銀座四丁目、右折）、`pilot-partial` の tokyo-repeated-approach（大手町二丁目の右折、丸の内二丁目の進路変更）と tokyo-queue-handover（九段南一丁目、進路変更）。この変更の後は同じ台本で 0 件。`pilot-ginza` の 2 件は、同じ台本を新しい版で走らせた判定の時刻と一致した。auto-8（327.058 秒）は辺 7417 の上の車線 1 → 0 の変更で、今は車線変更の区間の中にあり左の合図が出ている。auto-28（105.208 秒）は -91.4° の右折で、今は右の合図が出ている。`pilot-partial` の 3 件は当時の記録に `signal` が無く、原因を切り分けていない（九段南一丁目は測量の直後で、辺の振り直しに合うという推測にとどまる）。
- `just check-mac-weather` は 4 本とも違反 0・接触 0 だが、雨の city-routes の akihabara-tokyo だけ到着しなかった（20 件中 19 件）。神田岩本町の右折待ちで、自車と一般車 2 台が互いに待ち、3 周期の後に手動へ戻った。発進の 3 秒を止めると同じ台本で到着するので、出発の時刻がずれて交通の巡り合わせが変わったと見ている。交差点の譲り合いの詰まりそのものは直していない。逆走と非常点滅の扱いを直した後の版でも同じ結果（雨の akihabara-tokyo が 900 秒で着かず、20 件中 19 件、違反 0・接触 0）。
- 同じ版で保存した地図（.qa/mac/tiles）を使った確認: `just check-mac-routes` は 8 件到着、`just check-mac-route` は 2 件到着、`just check-mac-departures` の 9 地点、`just check-mac-expressway` は、いずれも違反 0・接触 0。

## ログの調べ方

[macOS CI の初回実行](https://github.com/kexi/tokyo-od-game/actions/runs/49172348247) では標準エラーの 79 行目が `I` で始まり、JSON として読めなかった。出力元は未特定。`schema-api` は `--logs` の全行を検証してから、標準エラーに出た JSON オブジェクトの並びと照合する。標準エラーに診断文を 1 行足した試験は通り、保存記録にない JSON オブジェクトを 1 行足すと不一致を検出した。

`--check-schema log` と `--replay` は各行とセッション全体を検査する。途中で欠けたログの再生で、以前は終了を確認する前に 35 命令を実行した。現在は実行前に全行の順番・トレース・要求と応答の対応・終了を調べる。末尾の欠落、応答の取り違え、連番の変更を [API テスト](../native/tests/CheckApi.cmake) で検査する。再生時は `replay_validated` の `sourceTraceId`、`sourceBuild` を元ログと突き合わせる。8 行程の 65 命令を再生して、各応答から `jq -cS '[.op,.requestId,.state]'` を取り出し、記録時と一致することを `cmp` で確認した。同梱データと生成したルールはビルド識別子に含む。外部の地図のタイルや日時に依存する操作は入力も合わせる。
