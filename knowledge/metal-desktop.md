---
type: Reference
title: Mac 版の描画、走行テスト、トレースの再生
description: C++20 と Metal で動かす Mac 版の検証記録。M2 Max の 1080p 描画、地図の差し替え、Core ML、定点画像、右折待ち、運転席視点の傾き、ワイパーと雨量、ログ破損時の検出を同じ入力で確かめる手順と限界。
tags: [rendering, roads, testing, logging, plateau, physics]
status: draft
stale_after: 2027-06-14T00:00:00Z
generated: { by: codex, at: 2026-12-13T21:05:00Z }
updated: { by: claude, at: 2026-12-20T03:45:00Z }
verified:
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

## 街路樹の季節の撮影

`out/drive --script native/tests/seasons-capture.jsonl --tiles .qa/mac/tiles > .qa/mac/seasons.jsonl` で、1 月 25 日・3 月 31 日・6 月 15 日・11 月 23 日・11 月 28 日・12 月 10 日を chase・far・行幸通りの見下ろし（標高 60 m から西へ）の 3 視点、1 月 25 日の夕方を 2 視点で撮る（20 枚）。応答の `result.path` が PNG。Metal で撮影するので ctest の seasons-api（数だけ）とは分けた。畳みが 2 経路で同じことは `just check-renderers` の bare-trees（1 月 25 日）で見る。確かめた点と数は [Mac 版の街路樹の季節](mac-street-tree-seasons.md)。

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

## リンク（URL スキーム）で開く

`tokyo-open-drive://` は Info.plist の `CFBundleURLTypes` で登録し、`kAEGetURL` の Apple event を `NSAppleEventManager` で受ける（[Platform.cpp](../native/src/Platform.cpp) `listenForLinks`）。このアプリは `NSApplication` の委譲先を持たず、自前のループで `nextEventMatchingMask:` を回すので、実行時に作った小さなクラスを受け手にし、`finishLaunching` より前に登録する（リンクで起動した時の最初のイベントを取りこぼさないため）。受け手は文字列を貯めるだけで、読み取り（[Link.cpp](../native/src/Link.cpp) `parseLink`、プラットフォームに依存しない）と反映（`Game::openLink`）はデスクトップのループで行う。

どの Web ページからも開けるので、リンクでできることは出発地（`start`）・目的地（`route`）・時刻・天気だけにした。`--api` の操作（撮影の書き出し、`configure` の全項目、ソケット）はリンクから呼ばない。緯度経度は 23 区（`Catalog::town`）の内だけ、文字列は 120 バイトまでの正しい UTF-8 で制御文字なし、URL 全体は 2048 バイトまで。Web 版の共有リンク `?start=緯度,経度` は、ホストを `tokyo-open-drive://` に替えればそのまま開ける。ログには種類・結果・断った理由だけを書き、URL と緯度経度は書かない（Web 版で緯度経度の共有に注意を出しているのと同じ理由）。読み取りの境界は `drive-tests` の `checkLinkParsing`、画面ごとの動き（タイトルではタイトルのまま出発地だけ変える、一時停止中は移動して走行に戻る）は `checkLinks` で検査する。

## ログの調べ方

[macOS CI の初回実行](https://github.com/kexi/tokyo-od-game/actions/runs/49172348247) では標準エラーの 79 行目が `I` で始まり、JSON として読めなかった。出力元は未特定。`schema-api` は `--logs` の全行を検証してから、標準エラーに出た JSON オブジェクトの並びと照合する。標準エラーに診断文を 1 行足した試験は通り、保存記録にない JSON オブジェクトを 1 行足すと不一致を検出した。

`--check-schema log` と `--replay` は各行とセッション全体を検査する。途中で欠けたログの再生で、以前は終了を確認する前に 35 命令を実行した。現在は実行前に全行の順番・トレース・要求と応答の対応・終了を調べる。末尾の欠落、応答の取り違え、連番の変更を [API テスト](../native/tests/CheckApi.cmake) で検査する。再生時は `replay_validated` の `sourceTraceId`、`sourceBuild` を元ログと突き合わせる。8 行程の 65 命令を再生して、各応答から `jq -cS '[.op,.requestId,.state]'` を取り出し、記録時と一致することを `cmp` で確認した。同梱データと生成したルールはビルド識別子に含む。外部の地図のタイルや日時に依存する操作は入力も合わせる。
