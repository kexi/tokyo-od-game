---
type: Reference
title: Mac 版の描画、走行テスト、トレースの再生
description: C++20 と Metal で動かす Mac 版の検証記録。M2 Max の 1080p 描画、地図の差し替え、Core ML、定点画像、右折待ち、運転席視点の傾き、ワイパーと雨量、フロントガラスの雨粒のシミュレーションと描画、ログ破損時の検出を同じ入力で確かめる手順と限界。
tags: [rendering, roads, testing, logging, plateau, physics]
status: draft
stale_after: 2027-06-14T00:00:00Z
generated: { by: codex, at: 2026-12-13T21:05:00Z }
updated: { by: claude, at: 2026-12-20T09:00:00Z }
verified:
  - { by: "process:rain-glass-captures-both-renderers", at: 2026-12-20T08:22:00Z }
  - { by: "process:check-renderers-rain-glass", at: 2026-12-20T08:33:00Z }
  - { by: "process:benchmark-cabin-rain-glass-on-off", at: 2026-12-20T08:43:00Z }
  - { by: "process:drive-tests-rain-glass", at: 2026-12-20T04:52:16Z }
  - { by: "process:cabin-rain-jsonl-replay", at: 2026-12-20T04:57:00Z }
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
- `just check-mac-routes` は 8 行程、計約 22.34 km。記録した地図で全行程が接触・違反なく停止して到着し、横断歩道との最小の離れは 11.415 m。`just check-mac-route` は別に丸の内と銀座の往復を検査する。`just check-mac-streets` の 5 地点、橋、地下道と、麻布台を通る `just check-mac-expressway` も個別に確認する。
- 三原橋のバスと右折に関する #328・#329 は、相手の幅と向き、対向車以外の横切りを C++ 側でも判定する。右折の予測範囲は 4.5 秒。相手の初期距離を 14、16、18 m に変えた検証で、3 件とも右折前に止まり、相手が通った後に発進。これは同じ条件の再現試験で、現実の運転判断に使うものではない。
- #330 の一時停止後と広い道路への進入待ちを交通車に反映。幅の比較には歩道を含む幅員、待つ位置には車道幅を使う。1.5 倍、余裕 3 秒、範囲 100 m は Web 版の `ROADWAY_ENTRY_YIELD` から読み取るゲームの仮定。C++ の `checkEntryYield` では幅員 32.5 m・車道幅 7.5 m に接続する最後の区間を 3 m とした。交差点中心の 3.75 m 手前が前の区間にあっても待ち、左折では合流先と同じ向きに来る車を待つことを確認。一時停止の試験は交差車がいる間の 2.5 秒は停止し、通過後に再発進する。信号のある交差点や別の高さの車は除く。
- #331 の三原橋を模した `checkKerbAhead` では、直線の一方通行路で縁石と車線中心の距離が 24 m の間に 1.52 m から 0.46 m に縮まる。建物だけを見る旧処理では、時速 50 km で車体側面と縁石の間隔を 30 cm より大きく保つ試験に失敗した。経路を作る際に歩道と交通島も左右で探り、手前から走行位置を移すと通過した。単一車線の一方通行では車道幅、複数車線では自車線の幅で補正を制限する。
- 押上で目的地を設定しないと、発進位置から 10.846 m、2.342 秒で壁に接触して自動運転が切れた。開始位置の車体が収まっても直後の道を通れるとは限らない。方角を指定しない街路では車線内の補正を掛けて先の 35 m の障害物を調べ、通れる候補を優先する。方角指定の定点と別の階層は対象外。`just check-mac-departures` で夕方の 9 地点を 12 秒ずつ走らせ、押上は 113.264 m、他の 8 地点は修正前と同じ距離。いずれも接触・違反なし。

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
- 設定は `Preferences::rainGlass`（既定 ON、保存キー `rainGlass`）。Web の画質設定「フロントガラスの雨粒」に当たるが、Mac の画質は解像度だけなので独立の項目にした（設定画面の行は 15-D）。API は `configure` の `rainGlass`、状態は `state.options.rainGlass` と `state.glass`（`drops`・`dropVolumeMm3`・`wetShare`＝微小水滴の被覆の平均・`film`＝膜の最大・`dry`）。描画へは `Frame::glass`（非所有のポインタ、OFF なら null）で貸す。`Frame` はリプレイの 240 枚に複製されるので、1000 粒と 320 × 180 の場は持たせない。そのためリプレイの画面は今のガラスを見せる（リプレイ中はガラスを進めない）。粒の描画用の詰め替え `packDrops`（`DropInstance`）も置いた。使うのは 15-D。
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
- resolve（`Drive.metal` の `rainGlass`）: 画素の視線とガラス面の交点でガラス座標を求め、Web の `shade()` を行ごとに移した（錯乱円の 6 タップ＋中心、`microDrop`、`throughCap` の 3 回の反射の直線展開、`filmTilt` の膜の筋、`throughWindow`、ミップの段の選び方、夜の glow＝1 − `g.sun.w`、膜のもや）。15-B までのハッシュ格子の歪みとワイパーの扇形の近似は消した（拭き取りは RainSim がする）。画面全体の雨筋は Mac 独自の表現として残した。
- 微分（`dfdx`・`fwidth`）は全画素で分岐の前に求める。画素ごとに抜けると同じ 2 × 2 の隣の微分が未定義になるので、ガラスに 1 画素も掛からない 2 × 2 だけを `quad_any` でまとめて抜ける（室内とピラーの分の負荷を払わない）。描くかどうか自体はフレーム単位の `GlassUniforms.size.z`（`glassWet`: 運転席で前を向き、設定 ON、ガラスに何かある）で決めるので、乾いた・OFF・運転席でないフレームは粒のパスもミップも場の更新もしない。
- 定数: `N_WATER`・`CONTACT_DEG`・`MICRO_CELL`・`GLASS_W`・`GLASS_H` を [CabinRules.cmake](../native/CabinRules.cmake) が `rainGlass.ts` から読み、TypeScript のリテラルのまま `#define` の前置き `rain::glassShaderPrefix` にして、両経路の MSL の前に置く。接触角の sin と cot はシェーダーの中で求める（`std::sin` は C++26 まで constexpr でないため、文字列で渡す）。`DRAW_SCALE`・`MIN_DRAWN`・`RUNNING_SPEED` などは `packDrops`（C++）が掛けるので MSL には渡さない。Web 側は粒テクスチャの大きさ `[2048, 1152]` / `[1024, 576]` を `DROP_TEXELS` に名付けただけで値は変えていない（`tests/rainGlass.test.ts` 13 件と `tsc --noEmit` を通した）。
- 設定画面に「フロントガラスの雨粒」（表記は `src/i18n/ja.ts` の `graphics.rainGlass` を cmake で読む）の ON/OFF の行と `Action::RainGlass`（API の `action` `rainGlass`）を足した。設定画面の枠は行数から高さを決める作りになっていたので、14 行目は 7 段目の空いた右に入り、枠の寸法は変えていない（計画の 12 行満杯の前提は main で既に解消されていた）。

Web と違うところ（理由）:

- フレームのコピー: Web は室内を描く前に街だけをコピー（`copyForGlass`、ミップ付き）するが、Mac は 1 つのパスで街と室内を描き、resolve が既にブルーム込みの `lit` を読む。そこで `lit` にミップを持たせ、濡れたフレームだけ `generateMipmaps` する。コピーで増えるのはミップだけなので、別のテクスチャ（1080p で約 22 MB）と blit を足さなかった。粒の中の街にはブルームも映る（Web は板を描いた後にブルームを掛けるので、粒の中の灯りがにじむ。Mac は粒の像ににじみが入る）。
- 室内のマスク: Web のコピーに室内は無いが、Mac の `lit` にはある。色の α（室内 0、トンネルの路面 0.5、外 1）を被覆として使い、参照先のミップで平均した α のうち外でない割合だけ暗い内装色（Web の `cabin`＝画面下中央のミップ 7 × 0.6）へ寄せる。夜の halo も外の割合を掛ける。描く画素は α を 2 倍して 0.99 を超えるところ（外とトンネルの路面）で、計器盤・ピラー・ミラーには屈折がにじまない。計画の「α ≥ 0.99」だとトンネルの路面（0.5）で粒が消えるので採らなかった。
- 板のメッシュの代わりに視線とガラス面の交点を使う（Mac は窓ガラスを不透明の反射材で描き、ガラスの板を別に描く経路が無い）。ガラスの範囲は交点が 0〜1 に入るところ。

検証（M2 Max、`claude/mac-15d-cabin`）:

- 撮影（丸の内二丁目、`out/drive --script` の `capture`、両レンダラー）: 昼・雨・ワイパー OFF の停車 20 秒（1000 粒）で、粒が点在し縁が暗く、上の窓ガラスの像や木の緑を粒の中に映す。ワイパー LO の上り途中では、腕が通った扇形が澄み、腕の前に押された粒の列がある（扇形と膜の向きが描いた腕と合う）。94 km/h（麻布十番、9 秒加速）では粒が尾を下に引いて上へ流れる。制動の傾きでも粒の領域はガラスの枠とずれず、計器盤とピラーに粒は無い。夜は粒が窓明かりを点として拾い、全体が灰色にならない。設定 OFF ではガラスが澄み、雨筋だけ残る。首都高のトンネル内（自動運転 46 秒）でも壁と路面に粒が出る。直接描画と Metal 4 の 3 枚（停車・拭き取り・夜）は fuzz 4% で差 0 px。`quad_any` の早抜けを入れる前後で 6 枚とも fuzz 2% で差 0 px。
- `just check-renderers`（API とシェーダーの検証あり）: 雨の運転席 `cabin` と続く `cabin-day` で両経路とも `glassPasses` 1、他の視点は 0、画像の差 0。比較は `glassPasses` が両経路で等しく `glassWet` と一致することも要求する。
- `drive-tests`: 前置きに `#define N_WATER 1.333` などが入り粒テクスチャが 2048 × 1152、`glassWet` が運転席の濡れたガラスで真・追従視点・後ろ向き・乾いたガラスで偽、`Action::RainGlass` で反転し drive.json の往復で保たれ 2 回で戻る、設定画面に行がある（3 つの画面の大きさで枠に収まり重ならない）。[cabin-rain.jsonl](../native/tests/cabin-rain.jsonl) に `action` `rainGlass` → 1 tick で乾く → もう一度で ON に戻り 1 秒で粒が付く、を足した。
- 性能（`out/drive --benchmark --preset cabin --mode throughput --frames 2400`、雨の夜・ワイパー LO、新しい `--rain-glass on|off` で同じビルドを比べた。別の作業ツリーのビルドが並行し load average 28〜132 の中なので揺れが大きい）: `quad_any` の早抜けを入れる前の版で、GPU の 1 フレームの中央値は Metal 4 が雨粒なし 4.10 / 4.44 ms → あり 4.49 / 5.79 ms、直接描画が 4.04 / 2.61 ms → 4.70 / 3.22 ms。早抜けを入れた後の `--mode stages` の Metal 4 の post 区間（ブルーム・粒のパス・ミップ・resolve）の中央値は 3 回で 0.55 / 0.40 / 0.32 ms → 1.00 / 2.05 / 0.75 ms で、雨粒は 0.4〜0.6 ms 程度を足す。早抜けの有無を同じビルドの同梱シェーダーの差し替えで 3 回ずつ比べた post の中央値は 0.73 / 1.38 / 1.36 ms と 2.08 / 1.44 / 1.43 ms で、負荷の揺れの中で早抜けが遅くなる兆しは無い。CPU は Metal 4 で 0.35〜0.44 ms → 0.40〜0.52 ms（粒の詰め替えと場の上げ）。上の表（雨の夜の運転席 cabin）は CPU の平均で、測り直した Metal 4 の雨粒ありの CPU 平均は 0.471 / 0.605 ms、直接描画は 2.285 / 3.836 ms（負荷が高く、表の 188bfd87 の値とは並べられない）。

## リンク（URL スキーム）で開く

`tokyo-open-drive://` は Info.plist の `CFBundleURLTypes` で登録し、`kAEGetURL` の Apple event を `NSAppleEventManager` で受ける（[Platform.cpp](../native/src/Platform.cpp) `listenForLinks`）。このアプリは `NSApplication` の委譲先を持たず、自前のループで `nextEventMatchingMask:` を回すので、実行時に作った小さなクラスを受け手にし、`finishLaunching` より前に登録する（リンクで起動した時の最初のイベントを取りこぼさないため）。受け手は文字列を貯めるだけで、読み取り（[Link.cpp](../native/src/Link.cpp) `parseLink`、プラットフォームに依存しない）と反映（`Game::openLink`）はデスクトップのループで行う。

どの Web ページからも開けるので、リンクでできることは出発地（`start`）・目的地（`route`）・時刻・天気だけにした。`--api` の操作（撮影の書き出し、`configure` の全項目、ソケット）はリンクから呼ばない。緯度経度は 23 区（`Catalog::town`）の内だけ、文字列は 120 バイトまでの正しい UTF-8 で制御文字なし、URL 全体は 2048 バイトまで。Web 版の共有リンク `?start=緯度,経度` は、ホストを `tokyo-open-drive://` に替えればそのまま開ける。ログには種類・結果・断った理由だけを書き、URL と緯度経度は書かない（Web 版で緯度経度の共有に注意を出しているのと同じ理由）。読み取りの境界は `drive-tests` の `checkLinkParsing`、画面ごとの動き（タイトルではタイトルのまま出発地だけ変える、一時停止中は移動して走行に戻る）は `checkLinks` で検査する。

## ログの調べ方

[macOS CI の初回実行](https://github.com/kexi/tokyo-od-game/actions/runs/49172348247) では標準エラーの 79 行目が `I` で始まり、JSON として読めなかった。出力元は未特定。`schema-api` は `--logs` の全行を検証してから、標準エラーに出た JSON オブジェクトの並びと照合する。標準エラーに診断文を 1 行足した試験は通り、保存記録にない JSON オブジェクトを 1 行足すと不一致を検出した。

`--check-schema log` と `--replay` は各行とセッション全体を検査する。途中で欠けたログの再生で、以前は終了を確認する前に 35 命令を実行した。現在は実行前に全行の順番・トレース・要求と応答の対応・終了を調べる。末尾の欠落、応答の取り違え、連番の変更を [API テスト](../native/tests/CheckApi.cmake) で検査する。再生時は `replay_validated` の `sourceTraceId`、`sourceBuild` を元ログと突き合わせる。8 行程の 65 命令を再生して、各応答から `jq -cS '[.op,.requestId,.state]'` を取り出し、記録時と一致することを `cmp` で確認した。同梱データと生成したルールはビルド識別子に含む。外部の地図のタイルや日時に依存する操作は入力も合わせる。
