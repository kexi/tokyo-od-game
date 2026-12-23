# TOKYO OPEN DRIVE for macOS

リポジトリのルートから `just run-mac` を実行し、出発地を選んで **Enter** で走り始めます。起動時の描画、スクリーンショット、テスト撮影は 1920 × 1080 が基準です（設定の「画質」の既定 高）。ウインドウを変更すると表示領域に合わせて描画します。

## ビルドと起動

macOS、Metal 対応 GPU、Apple の C++ コンパイラと macOS SDK が必要です。Metal 4 の実機検証には M2 Max、macOS 27.2.1、SDK 27.2 を使いました。ビルドには CMake 3.24 以降、Ninja、just を使います。プロジェクトの開発ツールは `nix develop` にあります。

```sh
just build-mac
just run-mac
```

- 初回は [Dependencies.cmake](Dependencies.cmake) が Apple 公式の [metal-cpp](https://developer.apple.com/metal/cpp/) などを取得し、SHA-256 を照合します。既存のゲームのデータ、モデル、テクスチャと出典をアプリに同梱します。
- `out/Tokyo Open Drive.app` はローカル用のアドホック署名です。`out/drive` は同じ実行ファイルへのリンクです。Mac 版の実行に Node.js やブラウザは不要です。
- 通常起動では周囲の地形、建物、街路などをネットワークから読み込みます。起動中、スタート後、出発地の変更やワープの後は読み込み画面が出て、進み具合をバーで示します（周辺データが先に揃っていればスタートの画面は出ません）。タイトルでは左下に割合が出ます。スタートの画面は長くても約 20 秒で閉じ、同梱した道路で走り始めます。時間がかかるときは Esc で、スタートならタイトルへ戻り、ワープなら元の場所に残ります。`out/drive --offline` は同梱した道路だけで開始するため、街の見た目や障害物が変わります。
- シートベルトは外れた状態で始まります。発進の前に B で締めてください（10 km/h を超えると違反になります）。自動運転に切り替えると自動で締まります。
- セーブ先は `~/Library/Application Support/dev.kexi.tokyo-open-drive/drive.json` です。テストセッションは独立しており、操作を送ったときだけシミュレーションを進めます。

| やりたいこと                 | 通常のキー配置                                        |
| ---------------------------- | ----------------------------------------------------- |
| 発進、ブレーキ、操舵         | W、S、A、D または矢印。停車後に S を長押しすると後退  |
| 駐車、乗降、シートベルト     | Space、Q、B                                           |
| ウインカー、ライト、ワイパー | コンマとピリオド、L、Tab                              |
| 目的地を検索して自動運転     | M で検索、Enter で決定、J で切替                      |
| 視点、時間帯、天気           | C または V、T、Y                                      |
| 出発地を変える、道路に復帰   | X、R                                                  |
| 撮影、操作一覧、出典         | 0、1、I                                               |
| 地面の写真、標高             | 2（F2）で地理院写真と PLATEAU オルソを切替、6（F6）   |
| 一時停止、戻る               | P、Esc                                                |
| 空から見る（俯瞰・遠景）     | C か V で視点を切替。ドラッグで回転、スクロールで高さ |

- 画面の右端に、Web 版と同じ並びのボタン（ツールバー）が出ます。各ボタンにはキーキャップでキーを表示し、ポインタを乗せると左に説明が出ます。点いているスイッチ（自動運転、ハザード、合図、ライト、ハイビーム、ワイパー、ベルト、消音、ミニマップ）は明るく塗られます。HUD は画面全体で拡縮するので、16:9・16:10・4:3 のどれでも 29 個を 3 列に並べます（Web 版は幅 1400 px 未満だと主な 15 個を 2 列）。ボタンの描き直しはログ `toolbar_drawn`（`buttons`・`wide`・`durationUs`）に出ます（点灯・大きさ・キー配置・徒歩が変わった時だけで、ポインタが別のボタンへ移っただけの描き直しでは出しません）。徒歩中は、乗降のボタンが出ていない 2 列の時だけ自動運転のボタンが乗降になります。運転席視点では前が見えるように隠れます。設定の「ツールバー」で消すと、下部中央の 4 ボタン（ナビ・自動・視点・操作）に戻ります。
- 視点は C で 追従 → 運転席 → ボンネット → 俯瞰 → 遠景 と進み、V で戻ります。俯瞰と遠景で街を空から見られ、ドラッグで向きと傾き、スクロールで距離（高さ）を変えます。

## リンクで開く（URL スキーム）

アプリは `tokyo-open-drive://` のリンクで開けます。ブラウザ、メモ、ターミナルの `open` などから開くと、起動していなければ起動し、起動中ならそのウインドウで反映します。macOS がスキームを覚えるのはアプリを一度開いたときです（`just run-mac` か Finder で開く）。

```sh
open 'tokyo-open-drive://start?q=銀座'
open 'tokyo-open-drive://start?lat=35.6717&lon=139.7650&name=銀座四丁目'
open 'tokyo-open-drive://route?q=東京駅&time=night&weather=rain'
open 'tokyo-open-drive://?start=35.6717,139.7650'
```

| リンク                                    | 動き                                                                                                      |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `start?q=名前`                            | 検索の最初の候補（今いる所から近い順）から出発します。タイトル画面ではタイトルのまま出発地だけ変えます    |
| `start?lat=…&lon=…`、`start?at=緯度,経度` | その地点から出発します。`name=` で表示名を付けられます。遊べる範囲（23 区・千葉市中央区）の外は開きません |
| `route?q=名前`、`route?lat=…&lon=…`       | 目的地にして案内します。タイトル画面なら走り始めます                                                      |
| `?start=緯度,経度`                        | Web 版の共有リンク（`?start=`）の `https://…/tokyo-od-game/` を `tokyo-open-drive://` に替えた形          |
| `open`                                    | アプリを前に出すだけです                                                                                  |

- どのリンクにも `time=morning|day|dusk|night|now`（朝・昼・夕方・夜・東京の現在時刻）と `weather=clear|drizzle|rain|amedas` を付けられます。
- どの Web ページからでも開けるため、リンクでできるのは出発地・目的地・時刻・天気の変更だけです。ファイルの書き出しや AI 操作のソケットは開きません。事故の通報中と駐車違反の対応中は開かずにその旨を表示します。
- ログ（`link_opened`・`link_rejected`、受け口を登録できなかったときの `link_listener_failed`）には種類と理由だけを残し、URL と緯度経度は書きません。

## AI からの操作

### まず 1 回走らせる

```sh
out/drive --cli help
out/drive --cli schema kind=request
just run-mac-scenario native/tests/drive.jsonl
just run-mac-scenario native/tests/night.jsonl
```

[drive.jsonl](tests/drive.jsonl) は加減速、検索、乗降などを検査します。[night.jsonl](tests/night.jsonl) は夜と雨の運転席を撮影します。撮影結果の `result.path` が PNG、`result.metadata` が状態と描画統計を含む JSON です。保存先は既定で `.qa/mac/api/<traceId>/` です。

### 同じウインドウを操作する

1 つ目の端末で `just start-mac-session demo` を起動します。2 つ目で次を実行します。

```sh
out/drive --cli --session demo start
out/drive --cli --session demo configure traffic=false time=day
out/drive --cli --session demo step ticks=120 throttle=0.8 requestId=accel
out/drive --cli --session demo expect path=/speedKmh gte=10 lte=15
out/drive --cli --session demo capture name=accel
out/drive --cli --session demo shutdown
```

`--serve demo` は画面を開かずに待ち受けます。接続は同じユーザーのローカル Unix ソケットを使います。通常起動したゲームは操作を待ち受けません。`--cli` をセッション名なしで実行すると、命令ごとに新しい状態で始まります。

### 標準入出力で制御する

`out/drive --api` では、標準入力に 1 行 1 要求の JSON を送り、標準出力から 1 行 1 応答を読みます。診断ログは標準エラーとファイルに出ます。プロセスを終了するには `shutdown` または EOF を送ります。

```jsonl
{"op":"start","requestId":"begin"}
{"op":"configure","traffic":false,"time":"day","weekday":1}
{"op":"configure","hour":18.2,"date":"2026-12-24"}
{"op":"step","ticks":120,"throttle":0.8,"requestId":"accel"}
{"op":"expect","path":"/speedKmh","gte":10,"lte":15}
{"op":"inspect","streetAudit":true,"radius":200,"limit":20}
{"op":"capture","name":"accel","requestId":"frame"}
{"op":"shutdown"}
```

- 1 tick はシミュレーション時間で 1/120 秒です。`input` で入力を保持し、`step` で進めます。`expect` は現在の状態を検査します。`until` は最初に条件が成立した tick で止まります。[8 経路の例](tests/city-routes.jsonl) は `/tripCount` が 1 になるまで最大 108000 tick 待ちます。
- 時刻は `time`（`morning`・`day`・`dusk`・`night` = 7:00・13:00・17:27・21:15）か `hour`（0〜24 の小数。18.2 は 18:12、24 は 0 時）で指定します。後から送った方が有効で、1 つの要求に両方は書けません。日付は `date`（日本の日付、`YYYY-MM-DD`）で、曜日は日付から決まります。`weekday` だけを送ると、同じ週（日曜〜土曜）のその曜日へ日付を動かします（`date` と一緒なら `weekday` は使いません）。指定しなければ 2026-06-15（月曜）の 13:00 です。`state` の `hour`・`date`・`weekday`・`dayOfYear`（1 月 1 日を 0 とする日数。2 月 29 日は 3 月 1 日と同じ）で確かめられ、`action` の `newDay` は 1 回目で 1 日の終わり（`state.screen` が `dayEnd`）を開き、そこでもう 1 回送る（翌日へ）と日付が 1 日進みます。デスクトップは起動した日の日本の日付で始まり、「今日の運転を終える」→「翌日へ」ごとに 1 日進みます（記録には残しません）。[clock.jsonl](tests/clock.jsonl) は 3:00・18:12・17:45 を撮影します。
- 街路樹の葉は日付で決まります（Web 版の streetTreeSeason.ts と同じ表と気象庁の東京の平年値）。`inspect` に `"trees":true` を付けると、半径 `radius` の中の木の本数、葉が無い本数 `bare`、細枝が見える薄さの本数 `thin`、葉の量の平均 `meanShare` と、葉の暦の種類（`ginkgo`・`cherry` など）ごとの本数・葉の量・平均の色 `#rrggbb` を返します。[seasons.jsonl](tests/seasons.jsonl) は 6 月 15 日・1 月 25 日・11 月 23 日（いちょうの黄葉日）を数えます。木は樹種の樹形（いちょうの円錐形、桜の傘形、枝垂れなど 6 形）で立ち、その日の葉の色と量で描かれます（落ちた葉と、葉の多い季節の細枝は影ごと畳む）。[seasons-capture.jsonl](tests/seasons-capture.jsonl) は同梱の地図で 1 月 25 日・3 月 31 日・6 月 15 日・11 月 23 日・11 月 28 日・12 月 10 日を 3 視点で、1 月 25 日の夕方を 2 視点で撮影します。`just check-mac-seasons` はこれに加えて丸の内の中央分離帯のいちょうの並木を 3 日付で撮り、`measure` の矩形で 1 月に葉が畳まれて緑も黄も無く、木の脇の車道に日が当たること（影のパスの畳み）、6 月の緑、11 月の黄を画素で検査します（Metal で撮影するので ctest には入れず、`just check-mac` に含めています）。
- 潮位は気象庁の潮位表（東京）の毎時の推算潮位で、Web 版の tide.ts と同じ URL・書式・基準面を読みます。デスクトップはストリーミングが有効なとき、ゲームの日付の年の表を live の周回で 1 回だけ取り（ログ `tide_table_loaded`、取れなければ `tide_table_failed` でその年は平均水位のまま）、`Game::moment()` の時刻の潮位を使います。API は潮位表をダウンロードしません（録画の再現性と `--tiles` の再生のため）。`configure` の `tideM`（平均水位からの m、-1.5〜1.5、`null` で解除）で与え、`state.water` の `tideM` と `source`（`mean`・`table`・`fixed`）で確かめます。感潮の水（岸の低い川・運河・海）の水面はその潮位だけ上下し、岸の高い水（閘門や堰で保たれた水）は動きません。護岸はその水の満潮（平均水位 + 潮位表の最高の上がり幅）より 0.2 m 高く立ち、満潮の 0.3 m 上までが濡れた色です。`inspect` に `"water":true` を付けると、半径 `radius` の中の最寄りの水の `point`・`distanceM`・平均水位 `levelM`・潮の受け方 `tidal`（1 か 0）・満潮 `highM`・今の水面 `surfaceM`（`levelM + tidal × tideM`）を返します（無ければ `null`）。ctest の `tide-api` は同梱の地図で（出発地の近くに水が無いので値の検査は飛ばす）、`just check-mac-tide` は保存済みの地図で水面の高さを検査し、続けて芝の古川の水際を +0.9 m と −1.2 m で撮って、水面が画面上で護岸を上下すること（水際の矩形の青 − 赤）を画素で検査します。[tide.jsonl](tests/tide.jsonl)、[tide-capture.jsonl](tests/tide-capture.jsonl)、[knowledge](../knowledge/mac-tide.md)。
- 応答の `ok` と `state` を読み、失敗なら `error.code` と `error.message` を確認します。シナリオの途中で失敗すると後続の応答も記録し、終了コードで失敗を返します。
- `configure` の `graphics` は設定画面の「画質」です。`{"preset":"low"}` のようにプリセット（`ultra`・`high`・`medium`・`low`、Web 版の `src/graphics.ts` の PRESETS）を当て、`{"resolution":"2"}` のように行を 1 つずつ変えます。両方あればプリセットを先に当てます。行と値はビルド時に `graphics.ts` から読むので（[GraphicsRules.cmake](GraphicsRules.cmake)）、Mac で描画に効く行だけを受け付け、知らない行・値・プリセットは要求全体を `unknown_graphics` で断ります（エラー文に有効な値を並べます）。いまの行は `resolution`（1280 × 720 の `2.25`・`2`・`1.5`・`1`・`0.75` 倍 = 1620p・1440p・1080p・720p・540p。`2.25` は Mac だけの段でどのプリセットにも当たらずカスタム）、`shadows`（影の地図の一辺 `4096`・`2048`・`1024`・`off`）、`bloom`（`high`・`low`・`off`）、`reflections`（空の映り込み `high`・`low`・`off`。`high` は車が 1.65 m 動くか時刻が進むと街のキューブを描き直し、`low` はその幅を Web の REFLECTIONS の比で 3 倍にし、`off` はキューブを描かず、Web の灰色のスタジオ光を時刻・天気・トンネルで暗くして映します）、`windows`（夜の窓 `rooms`・`lit`・`flat`。`rooms` は店先の奥の部屋まで、`lit` は部屋を描かず点灯のばらつきだけ、`flat` は点いた窓を 1 色に）、`wetRoads`（雨の路面 `full`・`simple`・`off`。`full` は水たまりと波紋、`simple` は濡れた色と艶だけ、`off` は乾いた路面）、`rainGlass`（`on`・`off`）、`traffic`（車と歩行者の数 `many`・`normal`・`few`。Web の `device.ts` の TRAFFIC の比で、Mac の上限（車 62 台、歩行者 52・95・65 人）を `normal` に対し `few` は車 28 台・歩行者半分、`many` は車 92 台・歩行者 1.4 倍にします。`many` でも張り直しの直後は `normal` と同じ 62 台で、残りは走行中の補充で数秒〜十数秒かけて増えます（街の差し替えのたびの張り直しを `normal` と同じ長さに保つため）。Web は再読み込みで反映しますが、Mac は交通が ON ならその場で張り直し、ログに `traffic_spawned` を残します）、`antialias`（`on`・`off`。4× MSAA。次回の起動で反映し、窓なしの API では次の `capture` が描画を作り直します）です。既定は 高（1080p・影 2048・映り込み high・ブルーム high・窓 rooms・路面 full・雨粒あり・交通 normal・AA あり、移植前と同じ絵と台数）。`capture` の `render` に実際に描いた `msaa`・`shadowMap`（影なしは 0）・`reflections`・`bloom`・`windows`・`wetRoads`・`rainGlass` が入ります。`state.options.graphics` に `preset`（どれにも一致しなければ `custom`）・各行の値・描画先の画素数 `target`・次回起動で反映する行が変わったか `restartRequired` が入り、変更はログの `graphics_changed` に残ります。デスクトップの窓も `--serve --window` の窓もこの画素数で描き、`capture` の大きさは変わりません。CLI では `out/drive --cli --session demo configure graphics='{"preset":"low"}'` と書きます。設定画面の「画質」の行とタイトルの「画質」の行は画質画面（`state.screen` が `graphics`）を開き、`action` の `graphics` も同じです。画質画面は Web 版の 設定 › 画質（`graphicsPanel.ts`）と同じく先頭がプリセット、続いて Mac で描画に効く行が `graphics.ts` の順に並び、クリックで次の選択肢に進みます（`action` の `graphicsPreset` は 最高→高→中→低 の順でカスタムは選べず、`graphicsItem` は `index` の行を進めます。`index` が無いときと行の外のときは `unknown_graphics`）。次回の起動で反映する行には「＊」が付き、起動時から変わると「アプリを再起動すると反映されます」と出ます。戻るは開いた画面（設定かタイトル）に戻ります。[settings.jsonl](tests/settings.jsonl)、[settings-refused.jsonl](tests/settings-refused.jsonl)
- `configure` の `bloom`（`high`・`low`・`off`）は画質の行 `bloom`（画質画面の「光のにじみ（ブルーム）」）の旧来の書き方で、`graphics` の `bloom` と同じです。`state.optics.bloom` にしきい値と強さが入ります。`capture` に `measure`（`rect` は左上からの u0, v0, u1, v1、`above` は表示値）を付けると、矩形ごとの平均輝度・最大輝度・隣の画素との差・`above` 以上の画素の割合を `result.measures` に返します。[optics.jsonl](tests/optics.jsonl) が昼夜の例です。`just test-mac` の `optics-api` はスキーマと描いたパスの数、ブラーを描いたか、レンズフレアの CPU の値（太陽の画面上の位置、`inView`、夜の灯りのゴースト 0.5）、雨の運転席でガラスの水を描いたか（`glassPasses`）と、雨粒の設定を OFF→ON にした後に同じ状態を 4 枚撮って一致するかを、`just check-mac-optics` は画素（夜の明るさの増分、ブレーキ灯のにじみ、計器を覆わないこと、昼にほぼ変えないこと、ブラーの横の流れと消失点の鮮明さ、GPU が測った `sunSeen` とゴーストの明るさ、太陽が背後なら変えないこと、雨粒がガラスの細部を増やし計器盤を変えないこと、ブラーがワイパーの膜を鮮明にしないこと）を検査します。画素の検査は Metal で撮影するので ctest には入れていません（CI の仮想 GPU はテールランプなどを描かない。[knowledge](../knowledge/metal-desktop.md)）。
- `state.toolbar` は右端のボタン列です。`visible`（道路の画面で HUD とツールバーが ON、運転席視点でない）、`wide`（全ボタンが出る広さか）、表示中の `buttons`（Web 版の名前 `id`、キーキャップ `key`、点灯 `active`、`click` にそのまま渡せる中心 `x`・`y`）が入り、隠れている間 `buttons` は空です。`configure` の `toolbar`（`state.options.toolbar`）と `action` の `toolbar` で切り替えます。[toolbar.jsonl](tests/toolbar.jsonl) が天気のボタンを押す例です。
- `configure` の `motionBlur`（`strong`・`light`・`off`、既定は `light`）は設定画面の「ブラー（速度と旋回）」と同じです。40 km/h を超えると消失点（車の 300 m 先・1 m 上）へ向かって流れ、視点が回ると横に流れます。`state.optics.blur` は運転者の視点を 1920 × 1080 で描いたときの `{active, radial, swing, focus}`（`focus` は左上からの u, v、視界の外なら `null`）で、`capture` の `result.render.optics.blur` は撮った視点・大きさでの同じ値です。歩行中・タクシー・リプレイ・`view` を付けた撮影では掛かりません。運転席の計器とピラーはぼけません。
- `configure` の `lensFlare`（`on`・`off`、既定は `on`）は設定画面の「レンズフレア」と同じです。太陽が画面にあると、中心を通る線上のゴースト・太陽のまわりの輪・光条を足し、夜は街灯や前照灯のゴーストを足します（光のにじみ が なし のときは出ません）。`state.optics.flare` は運転者の視点を 1920 × 1080 で描いたときの `{inView, sunUv, cap, ghosts}`（CPU の値。`sunUv` は左上からの u, v、測らないときは `null`）で、`capture` の `result.render.optics.flare` は撮った視点での同じ値に、GPU が太陽の円盤のうち見えていると測った割合 `sunSeen` を足したものです。建物・車内の屋根やピラー・雲が太陽を隠すと `sunSeen` が 0 になり、フレアは描かれません。デスクトップの画面では Web と同じく測った値を 0.08 s かけてならします（電柱が一瞬横切ってもフレアは消えません）。`capture` は 1 フレームで撮るので、ならさない値です。
- `configure` の `farLights`（`full`・`simple`・`off`、既定は `full`）は設定画面の「遠くの車の光（夜）」の 遠（8 km）・近（3.5 km）・なし と同じで、`action` の `farLights` は順に切り替えます。`capture` の `result.render.farLightSlots` が描いた枠の数で、昼と なし では 0 です。後方ミラーには描きません。
- `state.farLights` は遠くの車の光（夜、幹線と都市高速を流れる前照灯と尾灯）の CPU の値で、`lit`（夜の度合いと雨から 0〜1、昼は 0）・`reachM`（設定の距離、なし は 0）・`fill`（時刻の交通量から、一般道と都市高速の車線の枠に車がいる割合）です。光を置く枠は街を作るたびに中心のまわりへ 1 回置き、ログ `far_lights_laid` に枠の数を出します（道路と都市高速は最初に置く時に 1 回だけ読み、`far_paths_read` に本数と時間を出します）。`just test-mac` の `farlights-api`（[farlights.jsonl](tests/farlights.jsonl)）が夜・昼・雨の昼と、18 時の晴れと雨の `lit` と、東京駅で 5,000 枠以上を置いて落とさないこと、描いた枠の数が設定と昼夜に従うことを検査し、`just check-mac-farlights` は地平の下の帯の明るさ（遠・近・雨のそれぞれが、測った値のまわりの範囲に収まる）と、対面の道の左半分が赤く右半分が白いこと（左側通行）も検査します（Metal で撮影するので ctest には入れず、`just check-mac` に含めています）。[knowledge](../knowledge/far-lights.md)
- `configure` の `ground`（`none`・`photo`・`plateau`・`pattern`、API の既定は `none`）は街の地面に貼る航空写真（Web 版の F2 / 2 の「地面」）です。`action` の `ground` は Web と同じ切替（`photo` なら `plateau`、それ以外は `photo`、トースト「地面: 地理院 全国最新写真」「地面: PLATEAU オルソ画像 2023」）、`elevation` は Mac だけの標高表示（キー 6 / F6。以前の 2 / F2）です。デスクトップは起動のたびに `photo` から始め（保存しません）、写真を作業スレッド 1 本で裏で取って、届いたチャンクから差し替えます（目のチャンクに近い順。届くまで古い写真を描き、設定の「周辺データの通信」が OFF の間は取りに行きません）。走行 HUD の下端には、街のデータか写真を描いている間「地理院タイル ｜© OpenStreetMap contributors」（Web の index.html `#attribution`）を出します。`photo` は地理院タイルの全国最新写真、`plateau` は PLATEAU のオルソ画像 2023、`pattern` は通信なしの検査用の模様（チャンクの東ほど赤、南ほど緑）。写真は z15 のチャンクを目の周りに 5×5 並べ、目のチャンクから z18・z17・z16 の順に、`capture` の直前に撮影の視点の周りで同期に取ってから描きます（取得の早さで絵や `--replay` が変わらないように。窓つきセッションでは描く前に同じことをします）。取得は `--live` か `--tiles` のストリームを通るので、どちらも無いセッションでは `photo`・`plateau` を取らず（失敗にはしない）、`pattern` だけが載ります。写真があるのは地形の上面だけで、歩道・擁壁の天端・公園の芝・道路はそのままです。反射の映り込みとルームミラーにも同じ写真が映ります。`state.ground` は `style` と、直前の撮影で描いたその様式のチャンク数 `chunks`・タイル数 `tiles`・取れなかったタイル `missing`（下地の灰色 #5d6b6e）で、撮影前と様式を切り替えた直後は 0 です。1 枚も取れなかったチャンクは載せず（今の舗装のまま）、API はゲーム内の 60 秒後、デスクトップは実時間の 60 秒後（一時停止中やタイトル画面でも数える）に取り直します。ログは `imagery_loaded`・`imagery_failed`（チャンクごと）と `ground_settled`（撮影前の確定、要求したチャンクがあったときだけ）、デスクトップの `ground_streamed`（裏の読み込みがひと続き終わったとき。描いたチャンク数・要求数・テクスチャ作りの時間 `uploadUs`）です。ctest の `ground-api`（[ground.jsonl](tests/ground.jsonl)）が GPU と通信なしで状態を、`just record-mac-ground`（初回、ネットワークが要る）と `just check-mac-ground`（保存済みタイルで再生）が東京駅と日比谷公園を俯瞰・ボンネット・夜と雨の運転席で撮って（[ground-views.jsonl](tests/ground-views.jsonl)、撮影は `.qa/mac/api/<traceId>/`）チャンク数・タイル数・欠けを検査します。`out/drive --check` は模様を真上から撮って東西・南北の向きを、`just check-renderers` は模様つきの 3 ケース（俯瞰、描画中に 1 枠を差し替える俯瞰、運転席のミラー）で直接描画と Metal 4 の一致を検査します。様式を切り替えると映り込みのキューブも描き直します。[knowledge](../knowledge/mac-ground-imagery.md)
- 地平までの地面と薄い霞は、国土地理院の粗い標高とシームレス写真（z11 の 5×5）を取れたときだけ描きます。`capture` の `result.render.farGroundTiles` は描いたタイルの数（25 か 0）で、0 のときは従来の濃い霧です。オフラインと、このタイルを含まない `--tiles` の記録では 0 です。オフラインは取りに行かないのでログも出ません。記録に無い時と取得に失敗した時は、ログ `far_ground_skipped` に理由を出します（街の読み込みは失敗しません）。視点表の `farGround: true` のセッションは 25 枚でなければ撮影を失敗にするので、`just shoot-mac-views` には遠い地面のタイルを含む記録を渡します。記録に加えるには `--live --tiles <folder>` で 1 回撮影します（撮影しない走行は取りません）。[knowledge](../knowledge/far-skyline.md)
- `help` が操作一覧と出発地を返します。使える引数は [要求](schemas/request.schema.json)、返り値は [応答](schemas/response.schema.json) を参照してください。カメラの `view.eye` と `view.lookAt` の高さは既定が地表からの m、`ref: "tp"` が標高です。
- 遠くの街並みは、近くの街と同じ PLATEAU LOD1 の tileset を粗い階層（各区市町村の大きい建物）だけ半径 20 km まで読み（Web の TilesRenderer と同じ辿り方なので、1,080 行・56° の画面では区の根が約 12.7 km より遠い区は立ちません）、地平までの地面があるときだけ描きます（壁は屋根の輪郭から立て直し、夜は窓ごとに、窓が 1 画素を切ると階ごとの割合で灯る簡略版の外壁。どのタイルを読むかは Web の TilesRenderer と同じ辿り方）。`capture` の `result.render.farSkylineTiles` は描いたタイルの数で、地面が無いとき・記録に描く区市町村の tileset.json が無いときは 0 です（入り口の誤差でその場所から辿らない遠い区は、無くても数えません）。ログは `far_skyline_ready`（タイル・棟・三角形・バイト・読み飛ばした数）、`far_skyline_skipped`（`not_recorded`・`fetch_failed`・`no_tiles`）、街を組むたびの `far_skyline_shown`（近くの街が同じ建物を持つ所を除いた三角形）。視点表の `farSkyline: true` のセッションは 0 枚なら撮影を失敗にします。10g より前の記録では描かないので、`just record-mac-views .qa/mac/tiles-far` のように別のフォルダへ収録し、同じフォルダを `just shoot-mac-views` に渡します（既存の `.qa/mac/tiles` を経路の検査のために変えないため）。[knowledge](../knowledge/far-skyline.md)
- `help` の `expresswaySpots` は都市高速の名前付きの地点（入口・出口・路線、Web 版の `src/game/expresswayWarp.ts` expresswaySpots と同じ規則）です。`name`・`role`（`entrance`・`exit`・`route`）、車を置く床版の chunk `xid`（`<run>:<k>`）とその測点の `lat`・`lon`・`runS`（路線の距離 m）、入口のランプが街路を離れる点を持つか `hasApproach` を返します。同梱のデータでは 7 件で、`printf '%s\n' '{"op":"help"}' '{"op":"shutdown"}' > .qa/mac/spots.jsonl` を `out/drive --script .qa/mac/spots.jsonl --logs .qa/mac/spots` で流して確かめます。
- 都市高速の地点へは `warp` の `spot`（地点の名前）で移ります。出口・路線はその床版の左車線に進行向きで、入口はランプの手前の街路に、ランプへ入る交点の 40 m ほど手前からそちらを向けて置きます（右折で入るなら右車線、ほかは左車線）。街路とつながらない入口（同梱の道路だけのときなど）はランプの床版（地上端から 2 m 上、上り向き）に置き、ランプも見つからなければ本線の床版に置きます（ログ `warp_approach_missed`）。`direct: true` なら入口でも床版へ直接置きます（デスクトップの「都市高速へ（いちばん近い所）」と同じ）。`route` の `spot` は、その地点の床版を案内の終点にします（下を通る街路では終わらない）。床版へ置いた車はアクセルを踏むまでその場に保たれ、停止中のブレーキでも後退しません。`state.driver.deckHold` が `warp`（移動）・`replace`（R で床版へ戻した）・`null`、`state.road.xid` が足元の床版の chunk、`state.arrival` が最後の移動の `{place, landing, lane}`（`landing` は `street`・`deck`・`approach`（ランプの手前の街路）・`connector`（街路からランプへの取付け）・`ramp`・`main`）です。ログは同じ span の `warp_start` と `warp_landed`。デスクトップでは X の一覧の出発地の後ろに地点が並び（検索では「入口」「高速」などでも見つかる）、広域地図では入口が緑の点になります。[expressway-warp.jsonl](tests/expressway-warp.jsonl) が `just test-mac` でこれらを確かめます。
- 都市高速の入口には、口の黄と白の市松（立入防止カラー舗装）、左右の看板、ランプの上の ETC の門型と路面の「ETC」が立ちます。`inspect` に `"entranceAudit":true` を付けると、ランプの全体が描かれている入口を近い順に返します。`run`・`name`（名前の無い入口は `null`）、口の `mouth` と上り方向の `bearing`、市松の数 `paving`、「ETC」の帯の数 `roadText`、看板の `boards`（`picture`・`point`・向き `facingDeg`）、`gate`（口からの距離 `d`、OSM の料金所に立てたか `from`: `osm`・`assumed`、`point`、`bearing`、開閉バーの長さ `lengthM`）です。ゲートの開閉バーは、車（自車と一般車）がゲートの 30 m 手前から 6 m 先までのランプに居る間だけ上がります。`state` の `/expressway` の `gates` が読み込んだ地域のゲートの数、`open` がバーの上がっている数です。バーが動き出すと `gate_bar`（`run`、`open: true`）、閉じ切ると `open: false` をログに 1 行ずつ書きます。ログは街を組むたびに入口ごとに 1 行の `entrance_marks_planned`（`durationUs` つき）も書きます。値は `src/world/entranceMarks.ts` と `entranceAssumptions.ts` からビルド時に読みます。[entrance-marks.jsonl](tests/entrance-marks.jsonl) が `just test-mac` で芝公園・汐留・台場の目印と、芝公園のゲートを自動運転で通る間のバー、その再生の一致を確かめます。
- 入口の手前の街路の左側には、案内標識 103-A（入口の方向、ランプの口の近く）と 104（入口の予告、50〜200 m 手前）が立ちます。`inspect` の `"streetAudit":true` の応答の `entranceBoards` が、`radius` 内の板を近い順に、ランプの `run`・`kind`・口からの距離 `before`・位置・向き `bearing`・103-A の矢印 `arrowDeg`（左が正、104 は `null`）・板の大きさ・`sightClear`（手前に標識・信号・街路灯・電柱が無いか）・30 m 手前の車線から見る `view`（`capture` の `view` にそのまま渡せる）で返します。ログは街を組むたびに板ごとに 1 行、`entrance_board_placed` か、立てる場所が無ければ理由 `reason` の付いた `entrance_board_unplaced` です。距離の候補と板の寸法は `src/world/entranceBoards.ts` と `src/signs/` からビルド時に読みます。街の中心から遠くて手前の柱が揃っていない入口の板は、立てもログに書きもせず、近くで組み直した時に決めます。`just check-mac-entrances` が芝公園・汐留・台場の 2 枚ずつと、離れた所で組んだ街でも板の距離が変わらないことを確かめます。
- 運転席視点（`camera: "cockpit"`）は車体のロール・ピッチに従って傾きます。撮影結果の `view.rollDeg` が視線まわりの傾き（度、水平なら 0、`state.driver.physics.rollRad` と同じ向き）です。目の位置は `cockpit.glb` の `DriverEye` から読みます。[cabin.jsonl](tests/cabin.jsonl) が加速・制動・旋回の運転席を撮影します。`just check-mac-cabin` はこれを同梱の地図で流し、応答とログのスキーマ、旋回中の `rollDeg` が 1° を超えること、直進中は ±0.5° 以内であることを検査します（Metal で撮影するので ctest には入れていません）。
- ワイパー（Tab、`action` の `wiper`）は OFF → 間欠 → LO → HI の 4 段で、`state.driver.wipers` が 0〜3 を返します。周期は Web 版の `src/game/cockpit.ts` から読みます（LO は 1 分に 40 往復、HI は 60 往復、間欠は LO の 1 往復のあと 4 秒休む）。OFF にすると拭いている途中の 1 往復を 1 秒以内に終えて止まります。天気を切り替えると、雨が降っていれば LO、降っていなければ OFF になります（API の `configure` は晴れ以外なら LO）。`state.rainMmH` はフロントガラスに当たる雨量（mm/h）で、雨は 8、小雨は 2.88、アメダスは 10 分間降水量 × 6、晴れは 0 です。トンネルの中でも減らしません（Web 版と同じ）。ガラスの位置は `cockpit.glb`、寸法とワイパーの表は `src/game/rainGlass.ts` から読み、車体と一緒に傾きます。
- フロントガラスの雨粒は Web 版の `RainSim` を移したシミュレーションで、Web 版と同じく運転席視点（`camera: "cockpit"`、徒歩・タクシー中を除く）の間だけ毎 tick 進みます。ほかの視点の間は粒がそのまま残ります。`state.glass` が粒の数（最大 1000）・体積（mm³）・微小水滴の被覆の平均・ワイパーの膜の最大・乾いているかを返します。`configure` の `rainGlass`（既定 true、画質の行 `rainGlass` の旧来の書き方）を false にすると次の tick でガラスが乾き、以後は進めません。[cabin-rain.jsonl](tests/cabin-rain.jsonl) が停車の雨・ワイパー・OFF・追従視点では進まないことを確かめます（GPU を使わないので `just test-mac` の `cabin-rain` で毎回流します）。
- ガラスの粒は Web 版の `RainGlass` と同じ光学で描きます。粒ごとに球冠を通した視線で街を上下逆に映し、微小水滴、ワイパーの膜の筋、夜の灯りの点も描きます。描くのは運転席で前を向き、設定がオンで、ガラスに何かあるフレームだけです（`--api` の `capture` の `render.glassPasses` が 1）。画質画面の「フロントガラスの雨粒」の行と `action` の `rainGlass` で切り替えます。計器盤・ピラー・ミラーには屈折がにじみません。屈折率・接触角などは `src/game/rainGlass.ts` から読みます。`out/drive --benchmark --preset cabin --rain-glass off` で、同じビルドの雨粒なしと比べられます。

## 車両の物理

手動運転では、ブレーキを踏んで停止し、そのまま 0.38 秒待つと後退に切り替わります。駐車ブレーキを使っている間は切り替わりません。移動や R で都市高速の床版に置かれた直後は、エンジンをかけてアクセルを踏むまで車が保たれ、後退にも切り替わりません（Web 版の deckHold と同じ）。R は床版の上なら床版の左車線へ、進行向きで戻します。雨や下り坂では停止までの距離が伸びます。

`state.driver.physics` には乗員込みの質量 `massKg`、対地速度 `groundMps`、横速度 `lateralMps`、ヨー角速度 `yawRateRadS`、加速度・勾配・姿勢・制動と後退の状態が入ります。`wheels` は右前、左前、右後、左後の順で、各輪の舵角 `steerRad`、回転角 `spinRad`、ばねの縮み `compressionM` を返します。接触ログには法線方向の接近速度 `closingMps` と、力積があれば `impulseNs` が入ります。

違反の記録画面には発生時の速度も表示されます。API の `state.lastTicket` は違反前は `null`、違反後は直近の切符の `name`、`seconds`、`speedKmh`、`points`、`fine`、`kind`、`article`、`criminal` と、違反の記録の鍵 `key`（`savedAt` のミリ秒を 15 桁・台帳の `id` を 4 桁にゼロ埋めした `<savedAt>-<n>`）、下の台帳の `id`・`status`・`by` を返します。接触による切符には、力積を加える直前の自車の対地速度を残します。接近速度 `closingMps` は相手の動きや接点での回転も含むので、切符の速度とは異なります。違反名だけを使う場合は引き続き `state.lastViolation` を参照できます。

違反は検挙の台帳（Web 版の `src/game/traffic.ts` の TrafficLaw）に入ります。記録しただけの違反は未検挙で点数も反則金も数えず、検挙されたときに加わり、撮影された違反は後日の通知を待ちます。警察が無効なとき（API の既定）は、違反は記録と同時に検挙されます（検挙した者は、接触の事故が `accident`、放置駐車が `parking`、それ以外が Mac だけの `spot`）。警察が有効なときは、事故と放置駐車のほかは見ていた巡回車が検挙します（下の追跡）。`state.lastTicket` の `id`（ログの `ticketId`）・`status`（`uncaught`・`caught`・`notice`）・`by`（`none`・`spot`・`patrol`・`accident`・`parking`）と、`state.uncaught`（未検挙の件数）・`state.pendingPoints`（後日の通知の点数）で確かめます。ログは記録の `violation`（`ticketId`・`ticketStatus`）、検挙の `violation_cited`（`by`・`via`・`points`・`totalPoints`）、後日の通知の `violation_noticed` です。記録画面は違反名の下に「検挙（現認）」などの状態を出します。[knowledge](../knowledge/mac-police.md)

巡回するパトカー・覆面パトカー・白バイ（Web 版の `src/game/policePatrol.ts` と main.ts の updatePolice）が街を回ります。デスクトップでは走り出して 15 秒後から 12 秒おきに、自車から 250〜450 m の交差点間 40 m 以上・幅員 5.5 m 以上の地上の道の左車線に、3 台まで出ます（種別はパトカー 50%・白バイ 30%・覆面 20%。数はすべて TS から [PursuitRules.cmake](PursuitRules.cmake) が読みます）。それぞれ 300〜900 m 先の道へ経路を引いて走り、経路の残りが 20 m を切ると次の道を選び、自車から 1100 m 離れるか経路が引けないと去ります。30 秒（BLOCKED_GIVE_UP。青でない信号で待っている間は数えません）止まった車は、その場から引き直します。引き直した所から自分の車長も進まないうちにもう一度同じだけ止まると去ります。ただし自車の視界の近く（60 m 以内で自車の後ろでない）や自車に止められている間は、去らずに引き直します。その間は経路が引けなかった回も去らず、元の経路のまま 30 秒後にもう一度引きます（視界の外なら去ります）。追突されて道から外れた車（交通が駐車扱いにした車）は、滑りが止まった後にその場から引き直します。街の差し替えと交通の出し直し（「車・歩行者」・台数・R）の後は、同じ目的地へ引き直します。車体は一般車と同じ交通の入れ物にあり（接触・車間・追越しの判定を共用）、「車・歩行者」を OFF にしても走り続けます。API の新しいセッションでは出ず、`configure` の `police`（`true` で巡回が始まり、`false` で全車が去る）で切り替えます。`police` 操作は検査と撮影用で、`spawn`（`patrol`・`unmarked`・`shirobai`）を自車の車線の `behindM` m 後ろ（既定 30）か `aheadM` m 前に置き（結果は `unitId`、置けなければ `police_no_spot`）、`lights` で赤色の警光灯を点け、`clear` で全車を消します。`state.police` の `units` に各車の `id`・`kind`・`state`・`x`・`z`・`gapM`（自車からの距離）・`speedKmh`・`lights`、`inspect` の車に `official` と `unitKind` が入ります（`story` は物語のバッチが入るまで `null`）。ログは出現の `police_spawn`（`unitId`・`unitKind`・`gapM`・`durationUs`）、経路の `police_route`（`length`・採ったかどうかの `planned`・`durationUs`。出現しなかった候補の分は出しません）、候補がすべて外れた更新の `police_spawn_missed`（`tries`・`streets`・`durationUs`）、退出の `police_off_duty`（`reason` は `far`・`no_route`・`stuck`・`lingering`・`cleared`。車が残っていれば `x`・`z` と、最後に速さを決めたもの `constraint`）です。ctest の `police-api`（[police.jsonl](tests/police.jsonl)）が置く・走る・残る・消すと 2 回の実行での位置の一致、交通も警察も止まっていた後に置いた車が溜まった時間を 1 回で進まないことを、`pilot-ginza-police`（[ginza-police.jsonl](tests/ginza-police.jsonl)）が巡回の中で自動運転が接触・違反なしに着くことと、巡回車が 8 台以上出たこと（`pilot-police-trace` の `MIN_POLICE_SPAWNS`）を検査します。保存済みタイルで同じ往復を走る `just check-mac-police-routes` は、2 回の到着、接触・違反なし、巡回車が 6 台以上出たことを確かめます。

警察が有効なとき、違反は現認で検挙に変わります（Web 版の `src/game/pursuitDirector.ts` と main.ts の book・startPursuit）。記録した違反は未検挙で、接触の事故は事故として検挙し、追跡か停止の最中で警察が見ていれば事件に加わり、前方 70 m・左右 75 度（25 m 以内は全方向）に自車を見ている巡回車があればその車が追跡を始めます。誰も見ていなければ「（未検挙）」の字幕だけで点数は付きません。追跡が始まると拡声器の呼びかけ（読み上げの列に入り、音量は距離で下がります）、自動運転の解除、画面上部の赤と青に点滅する追跡チップが出て、覆面は 6 秒だけ灯を点けずに追ってから灯を上げます。追跡中は 9 秒おきに呼びかけ、22 m 以内で 2.5 秒止まると停止（`pulledOver`）、猶予の 12 秒を過ぎても 25 km/h を超えて走ると逃走になり、反則金のある記録は刑事手続に変わります。段階 1 で 450 m 離れると逃げ切り（`escaped`）で、記録は後日の通知になり、1 日の終わりの郵便で検挙されて点数が加わります（1 日の終わりの「郵便」に出頭通知書の行が出ます）。追跡中の人身事故は事故の画面を開かず、過失運転致傷か危険運転致傷を記録して `crashed` で終わります。警察車両にまっすぐ加速して当たると公務執行妨害と器物損壊です。止まると最寄りの巡回車が後ろの空いた位置（7.5・10・13・16.5・20 m）に付き、自車は動かず、3.2 秒後に処分の一言を字幕で言って全記録を検挙し、巡回車は 20 秒の `leaving` の後に巡回へ戻ります（窓口の会話は路肩の停止のバッチで入ります）。取締り中は復帰・ドア・移動・タイトルへ・今日の運転を終える・自宅へ・タクシー・自動運転・判定・車と歩行者を受け付けず、「いまはできません（取り締まり中）」（移動は「いまは移動できません（取り締まり中）」）と言います。一時停止は効き、追跡も止まります。読み込みで車が止められている間と街の差し替えの後 2 秒は、止まったと数えません。`police` 操作に `witness`（法令の種類の id。見ている巡回車が現認したことにして記録し、結果は `ticketId`。見ている車が無ければ `police_no_witness`）・`advance`（秒。逃げたことにして追跡を進め、停止の判定を 12 秒保留）・`end`（`pulledOver`・`gaveUp`・`boxedIn`・`crashed`・`checkpoint`・`escaped`）を足しました（追跡が無ければ `police_no_pursuit`）。`state.police.pursuit` に `stage`・`fleeing`・`elapsedS`・`fledS`・`nearestM`・`inSight`・`leadId`・`unitIds`、`stop` に `pursuitEnd`・`disposal`・`fled`・`safe`・`elapsedS`・`unitId`・`ticketIds`、`lastEnd`（最後の追跡の終わり方）と `enforcing` が入ります。ログは `pursuit_begin`・`patrol_pursuit`（`unitKind`・`ticketIds`）、`pursuit_fleeing`、`pursuit_stage`（`pursuitStage`）、`pursuit_end`（`pursuitEnd`・`fled`・`pursuitStage`・`records`・`ticketIds`）、`pursuit_criminal`（`why`・`ticketIds`）、`pursuit_dangerous_injury`（`item`・`points`・`ticketId`）、`pursuit_unit_hit`（`unitKind`・`deliberate`・`speedKmh`）、`stop_begin`（`pursuitEnd`・`disposal`・`safe`・`issues`・`ticketIds`）、`stop_ticket`（`disposal`・`ticketIds`・`totalPoints`）、`stop_end`（`disposal`）で、追跡と停止のログは追跡の span（`pursuit-<n>`）とその子の停止の span（`stop-<n>`）の下に出ます。1 日の終わりの郵便は `violation_cited` の `via: post` です。ctest の `police-chase-api` が [police-stop.jsonl](tests/police-stop.jsonl)（座席ベルトを見られて止まり、青切符で検挙）と [police-flee.jsonl](tests/police-flee.jsonl)（信号無視が加わって逃げ、逃げ切り、翌日の郵便）を走らせ、ログの順と停止のトレースの再生の一致を確かめます。[knowledge](../knowledge/mac-police.md)

逃走して追跡開始から 30 秒（段階 2）で緊急配備になります（Web 版の `pursuitDirector.ts` の onStage）。白バイとパトカーが 1 台ずつ、巡回車と同じく自車から 250〜450 m の道に出て（4 回まで場所を選び直し、巡回の 3 台の枠とは別）、先頭車の記録を持って灯を点け、最後に見た位置へ向かいます。字幕「緊急配備：…」と、画面左の地図の上に警察無線の欄（「警察無線（演出）」）が出て、本部の指令と 2 台の了解が 4.5 秒に 1 件ずつ欄と読み上げに入ります。欄は最新 3 行で、停止すると「対象車両、停止。…」を出して 6 秒後、逃げ切ると「対象車両を見失った。…」を出して 8 秒後に消えます（ゲーム秒）。全車が 450 m より遠い状態が段階 1 は即時、段階 2 は 25 秒、段階 3 は 40 秒続くと逃げ切りで、1 台でも 450 m 以内に戻ると数え直します。逃げ切った後は 120 秒（追跡・停止の間は数えません）で運転者が特定され、字幕と `pursuit_identified`（`laterKind` は `laterVisit`・`laterArrest`、`ticketIds`）が出て、逮捕に当たる事件（`pursuitLaw.ts` の ARREST_KINDS か無免許を含むもの）は全記録がその場で検挙されます（物語は物語のバッチで入ります）。特定の待ちの間も取締り中で、移動・復帰・ドア・タイトルへ・今日の運転を終える・判定を受け付けません（自動運転・タクシー・自宅へ・車と歩行者は、巡回車か追跡か停止が車に関わっている間だけ断ります）。追跡中で灯の点いた車はサイレン（450 Hz から 1.5 秒で 1200 Hz、2.6 秒で戻る矩形波を 2400 Hz の低域通過に通したもの、20 m で最大・900 m より遠いと無音、ドップラーあり）を鳴らし、近い 2 台を視点の向きで左右に振り分けます。停止中と覆面の尾行中は鳴らしません。`police` 操作に `identify`（`true` で特定の待ちを 0 にして次の更新で特定。待ちが無ければ `police_no_identify`）を足し、`state.police` に `radio`（`lines` が欄の文、`queued` が追跡の列に残る数）・`identify`（`{leftS}` か `null`）・`audio`（`sirens` が鳴っている台数、`nearestM`・`hz` が最寄りの距離と聞こえる音程）が入ります。ログの `pursuit_stage` に `backupUnits`（出た応援の台数）が入ります。数と文はすべて TS（`spatialAudio.ts` の POLICE_SIREN・SIREN_CUTOFF_HZ・PLACE.siren・LEVEL.siren、`spatialMath.ts` の dopplerFactor、`pursuitDirector.ts` の MANHUNT_UNITS・RADIO_ACK_UNITS・RADIO_CLEAR_MS、`main.ts` の RADIO_FALLBACK、`style.css` の #police-radio）から読みます。ctest の `police-chase-api` は [police-flee.jsonl](tests/police-flee.jsonl) の 2 回目の走行で段階 2・無線・サイレン・特定を確かめ、同梱道路で出た応援の台数（0〜2）を表示します。サイレンは音を撮れないので、音程と音量は drive-tests の純粋関数と描いた波形で確かめています（`hz` は各車の灯が点いてからの周期で数えた値で、鳴らす 2 つの声は近い順の枠ごとに自分の周期で回るので、位相はずれます）。

逃走が 60 秒（段階 3）に達すると、警察ヘリと検問が来ます（Web 版の `pursuitDirector.ts` の onStage・setCheckpoint と `pursuitScene.ts` の Heli・Checkpoint）。ヘリは車の進行方向 340 m 先の定位置（高さ 80 m、左右に ±90 m 振れる）のさらに 650 m 先・40 m 上から飛んで来て、40 m 以内で定位置に着き（`orbit`）、機首を車に向けます。建物（街の壁）と車の上の屋根が間に無ければ 0.5 秒ごとに車を見て、見ている間は全車が遠くても逃げ切りになりません。夜は車の位置の路面に光だまりを出し、ローター音（23 Hz の矩形波を 260 Hz の低域通過）を鳴らします。追跡が終わると飛び去って消えます。検問は自車の道から交差点ごとに最もまっすぐな道（高架でない・幅 4 m 以上・通行止めでない）をたどって 220 m を超えた道に置き（420 m までに置けなければ無し、自車が高架の上なら無し）、コーンのテーパー・コーンバー・「検問中」の看板・赤色灯 2 基・誘導灯を振る警察官（交通整理の服、6〜9 月は夏服。月はゲームの日付）と、空いていれば車線をふさぐ本物のパトカー（灯を点けて止まり、当たれば体当たりの判定）を出します。区域（手前 25 m から先 4 m）で止まると検問で検挙され、警察官に 25 km/h 以上でほぼ正面から 3 m 以内に向かうと公務執行妨害が 1 回付きます。検問は逃げ切りか停止の終わりで片付きます。無線と字幕が知らせ、ログ `pursuit_checkpoint`（`aheadM`・`durationUs`・パトカーの `unitId`）が出ます。`state.police` に `heli`（`state` は `off`・`in`・`orbit`・`out`、`at`・`toStationM`・`heightM`・`sees`）と `checkpoint`（`x`・`z`・`aheadM`・`halfWidthM`・`pieces`・`unitId`・`officer`（`x`・`z`・`dress`）・`inside`・`views`（`capture` の `view` にそのまま渡せる `approach` と `board`）か `null`）、`audio.rotorM` が入ります。配置・灯・振り・見通しの数はすべて TS（`pursuitScene.ts` の HELI・HELI_FLIGHT・HELI_LAMPS・CHECKPOINT_LAYOUT・BATON_WAVE・SIGN_ART、`pursuitDirector.ts` の CHECKPOINT_AHEAD・CHECKPOINT_ROUTE・HELI_SIGHT_MS、`officer.ts`・`human.ts`、`main.ts` の SIGHT_LINE）から読みます。ctest の `police-chase-api` は [police-chase.jsonl](tests/police-chase.jsonl) で段階 3・ヘリの定位置と高さ・検問の距離と服装・検問での検挙と片付けを確かめます。[knowledge](../knowledge/mac-police.md)

オービス（速度違反自動取締装置。Web 版の `src/world/orbis.ts`）は、`public/data/police.json` の `orbis` 25 台のうち、街の中心から `City::radius`（1450 m）以内のものを、街を組むたびに道路網へ置いて描きます（撮影はまだしません）。OSM の取締方向（無ければ一方通行の向き、無ければ立つ側、どれも無ければ両方向）の、同じ種別の道（首都高は高速の床版、一般道は街路）の 30 m 以内の片に合わせ、取締方向の車線が 2 本以上なら門型、1 本なら柱型です。交差点に掛かった装置は、柱の足が他の車道から外れるまで交差点間の道に沿って ±3 m ずつ最大 30 m 動きます。高架の 5 台は置かず、トンネルの片と取締方向に車線の無い片には合わせません（Mac だけの扱い）。予告看板はデータの点のうち、置いた装置の向きのものだけを路端の左 0.9 m に置きます（範囲内で置けなかった装置の看板は置かず、範囲外の装置の看板は置きます）。地上の看板の足が別の道を含むどれかの車線から 0.3 m（街路の監査の `inLanes` と同じ LANE_CLEAR）以内に入るときは、道に沿って ±3 m ずつ最大 30 m 動かし、外れなければ立てません（Mac だけの扱い。同梱の道路網で道が重なって描かれる所のため）。形は `public/models/orbis.glb` で、門型は路端 + 1 m の柱から最も遠い車線の 0.5 m 先までの梁と歩廊、車線ごとの箱（梁が 12 m を超える一方通行は向こうの路端にも柱）、柱型は路端 + 0.8 m の柱と箱 1 つで、案内標識と同じ 510 m まで描きます。ストロボの窓は休止色（暗い赤）で 420 m まで描きます。地上の街路の柱と看板の柱は街路の柱（`orbisPole`・`orbisSign`）として予約され、チェーンの柱看板・袖看板・路端の備品・街路樹が避けます（信号・標識・街灯・電柱は動きません）。柱には Web と同じ高さ・半径の当たりがあります（頂が上の高架の桁・鉄道の桁・建物の下面に届く柱と、車線から 0.3 m 以内に入った装置の柱を除く）。値は `src/world/orbis.ts` と `orbisData.ts` から [OrbisRules.cmake](OrbisRules.cmake) がビルド時に読みます。`state.orbis` は置いた装置の数 `fixed`・看板の数 `signs`・可搬式の数 `portable`（まだ 0）と、自車にいちばん近い装置 `nearest`（`siteId`・`kind`・`lanes`・`limitKmh`・取締りの超過 `thresholdKmh`・`distanceM`・取締方向の `bearing`・`expressway`）です。`inspect` に `"orbis":true` を付けると、`orbis.sites`（各装置の位置、車線の寸法 `kerbM`・`laneEdgeM`・`laneWidthM`、`layer`、`origin`、柱の `poles`（`lat`・`lon`・足の高さ `baseM`・頂の高さ `topM`）、門型の梁の長さ `beamLengthM`（柱型は `null`）など）と `orbis.signs`（`siteId`・`beforeM` など）を近い順に返します（`radius` を付ければその内側だけ、無ければ全部。`limit` 件まで）。`"streetAudit":true` の `kinds` には `orbisPole`・`orbisSign` が数えられます。ログは街を組むたびに `orbis_placed`（`sites`・`signs`・`portable`、置かなかった数 `orbisSkipped` の `elevated`・`unmatched`、車線を避けて動かした看板 `signFeet.moved` と立てなかった看板 `signFeet.dropped`、`durationUs`）と、部品を立てた `orbis_stood`（部品の数 `pieces`・窓の数 `strobes`、柱の `orbisPosts` の `reserved`（街路の柱として予約）・`walled`（当たりを付けた）・`inLanes`（車線から 0.3 m 以内に残り当たりを付けなかった）、`durationUs`）を書きます。ctest の `api-orbis`（[orbis.jsonl](tests/orbis.jsonl)）が、第二京浜・駒沢通り・環七通り（柱型）の装置と、東京駅の周りに置かれないことを確かめ、柱型と国道131号の大森東の動かした看板の `inspect` の応答もスキーマ検査の対象にします（看板の足が車線から外れることは drive-tests が全装置の街で確かめます）。`just check-mac-orbis` は第二京浜の門型の窓を夜と昼に正面から撮り（[orbis-capture.jsonl](tests/orbis-capture.jsonl)）、休止色が Web の暗い赤（赤が青より十分大きく、夜に光らない）であることを画素で検査します（Metal で撮影するので ctest には入れず、`just check-mac` に含めています）。[knowledge](../knowledge/mac-orbis.md)

違反のたびに、Web 版と同じ赤い判子が画面の中央付近に押されます（叩きつけ・揺れ・音・3 秒でフェード。重い判子は 4.4 秒）。違反名は全角括弧の中を除いた大きな字になり、放置車両確認標章は「確認標章」と場所、放置違反金は「放置違反金」と金額を小さな字で添えます。位置・角度・時間・音・寸法は `src/game/stamp.ts` と `src/style.css` からビルド時に読みます（[StampRules.cmake](StampRules.cmake)）。Web 版は 3D の画面を揺らしますが、Mac 版は HUD を揺らします。macOS の「視差効果を減らす」が有効なら叩きつけと揺れを省きます。印の時間はメニューの時計で進むので、一時停止やスマートフォンの画面でも消えていきます。API の `state.stamp` には、この回に押した数 `count`、表示中の数 `live`、最も新しい表示中の判子 `last`（大きな字 `text`、小さな字 `sub`、`severe`、押してからの秒 `ageS`、中央からのずれ `dx`・`dy`（CSS px）と `angleDeg`。表示中が無ければ `null`）が入ります。初めて描いた時にログ `stamp_drawn`（`seal`・`severe`・`durationUs`）を 1 回出します。[stamp.jsonl](tests/stamp.jsonl) がベルトの違反で押して消えるまでを確かめます。

「今日の運転を終える」（走行記録の画面、API の `action` の `newDay`）で、Web 版と同じ「今日の運転の終わり」の画面が開きます。ポスト（後日の通知の出頭通知書と行政処分の通知が届いたか。後日の通知はここで検挙され点数が加わります）、今日の記録（走行距離・違反の件数と検挙・未検挙の内訳・今日検挙された反則金など・累積点数と前歴）、行政処分（免許停止の日数か免許取消の欠格期間）が並び、停止のときだけ「停止処分者講習を受ける」（API の `course`。1 回だけ、停止日数が短くなる）を押せます。Esc と一時停止では閉じず、開いてから 0.5 秒はクリック（API の `click` を含む）を受け付けません（走行記録のボタンのダブルクリックで、読む前に処分が執行されないように。API の `newDay` は受け付けます）。「翌日へ」（もう一度 `newDay`）で処分が執行されます: 停止は日数、取消は 365（`DAYS_PER_YEAR`）× 欠格年数の日数を `suspendedDays` に入れ、前歴を 1 増やし、累積点数を 0 にします。続けて停止日数を 1 日減らし、日付を進めてタイトルへ戻ります。累積点数は処分の執行でだけ 0 になり、反則金などは累計です（Web と同じ）。処分の段階・講習の短縮日数・欠格年数は `src/game/sanctions.ts` から、文言は `src/i18n/ja.ts` からビルド時に読みます（[SanctionRules.cmake](SanctionRules.cmake)、[WordingRules.cmake](WordingRules.cmake)）。HUD の札と走行記録の一行は同じ表で「免許停止の対象」「免許取消の対象」を出し分け、停止中は「免許停止中　あと N 日」を出します。停止中は発進時に注意を出し、降りた後に乗るときは 1 回目に無免許運転の警告を出して、5 秒以内にもう一度押すと乗ります（Web と同じ。運転は止めません）。停止中は Web と同じく走行中の法令の検査（速度・信号・ベルト・無灯火など）をせず、携帯電話・事故・放置駐車だけ計上します。前歴と残りの停止日数は累積点数と一緒に保存します。Web 版の免許センターへの出頭と 17:00 の期限は無く、Web 版でセンターが見つからないときと同じく「翌日へ」でその場で執行します。API の `state.licence` に前歴 `prior`・残りの停止日数 `suspendedDays`・この回で終えた日数 `day`・いまの点数での処分 `standing`（`none`・`suspension`・`revocation`）、1 日の終わりの間だけ `state.dayEnd` に保留中の処分 `kind`・`days`・`shortened`・`years`・`courseTaken` が入ります（ほかの画面では `null`）。ログは Web と同じ `day_end`（`distanceM`・`violations`・`caught`・`notices`・`points`・`sanction`）と `sanction`（`kind`・`suspendedDays`・`course`・`prior`）、1 日の終わりを初めて描いた時の `day_end_drawn`（`sanction`・`durationUs`）です。[sanction.jsonl](tests/sanction.jsonl) が携帯電話 2 回の 6 点から講習・翌日までを確かめます。

違反の記録（Web 版の `#violations`、`src/game/violationReview.ts`）は、走行記録と 1 日の終わりの「違反の記録を見る」（API の `action` の `review`、`state.screen` が `review`）で開きます。前の日と前の起動の分、続けて今日の分を 1 から番号を振って 1 ページ 2 件ずつ並べ、開いたときは最後のページです（↑↓・スクロールで 1 件ずつ送る）。見出しの下に「今回 N 件（これまでの記録 M 件も表示）・違反点数・反則金など」、各カードに違反の瞬間の画面（無ければ「画面なし」）と「リプレイで見る」、違反名、条文・違反点数・反則金（0 円も、非反則行為は「罰金（刑事手続）」）、日時（ゲームの日付と時刻、`6/15(月) 13:00`。祝日の表は無いので「・祝」は付きません）、場所（町名と道路名）、速度（規制速度か法定速度と並べて）、内容、手続、状態を出します。状態は台帳のもので、いまは計上と同時に検挙なので「検挙（現認）」、接触の事故は「検挙（事故の処理）」、放置駐車は「検挙（駐車監視員）」です。戻るは開いた画面へ戻り、1 日の終わりから開いたときは処分が保留のまま 1 日の終わりへ戻ります（その間は他の画面を開けません）。1 日の終わりには「運転のアドバイス」（`src/game/drivingTips.ts` の違反ごとのヒント。件数の多い順、無違反なら「今日は違反がありませんでした…」）が入ります。画面に入る件数だけ描き、API の `state.advice` には全部が入ります（1 日の終わりの間だけ。ほかの画面では `null`）。`state.review` は違反の記録の間だけ `total`（全件）・`earlier`（前の起動の件数）・`first`（表示中の先頭の添字）・`records`（表示中の 2 件の `key`・`name`・`kind`・`article`・`points`・`fine`・`criminal`・`status`・`by`・`clock`・`place`・`speedKmh`・`limit`・`limitKind`（`sign`・`statutory`・`null`）・`detail`・画面があるか `snapshot`・リプレイで見られるか `replayable`）です。デスクトップ版は記録を `drive.json` の隣の `violations.json` に新しい方から 500 件（`violationStore.ts` の KEEP）保存し、記録が増えた・台帳が状態を変えた・日が変わった後 2 秒ごと（`SAVE_INTERVAL_MS`）と終了時に書きます。このビルドで読めない記録（表に無い違反の種類など）は表示しませんが、次の保存でそのまま書き戻します。ファイル全体が読めないとき（別の版・壊れた JSON）は `violations.json.unreadable-<ミリ秒>` へ移してから空で始め（ログ `violations_unreadable` の `movedTo`）、移せなければその起動では書きません。保存の `id` は Web と同じく記録の鍵（`key`）で、台帳の `id` は走行ごとに 1 から振り直すので保存しません。API とスモークテストは読み書きせず、`key` の時刻にゲームの日時を使うので再生で同じ応答になります。ヒントの表・保存の上限・曜日の文字は TS から、文言は `ja.ts` からビルド時に読みます（[RecordRules.cmake](RecordRules.cmake)、[WordingRules.cmake](WordingRules.cmake)）。ログは `violations_loaded`（`records`・`skippedRecords`・`durationUs`）、`violations_saved`（`records`・書き戻した読めない記録の数 `unreadableRecords`・`durationUs`）、`violations_save_failed`、開くたびに 1 回の `review_drawn`（`records`・`durationUs`）です。[review.jsonl](tests/review.jsonl) がベルトと携帯電話の 2 件・1 日の終わりのアドバイス・翌日の記録を確かめます。

違反を計上したフレームの画面（HUD なし）を、Web 版と同じ 480 × 270・品質 0.7 の JPEG（`violationReview.ts` の `SHOT_WIDTH`・`SHOT_HEIGHT`・`SHOT_QUALITY` をビルド時に読む）にして、デスクトップ版は `violations.json` の隣の `shots/<記録の鍵>.jpg` に保存し、違反の記録のカードに出します。500 件を超えて落とす記録は画面も消します。API とスモークテストは撮りません（`snapshot` は常に `false`）。目で確かめるための `--serve --window` だけは、その回の出力フォルダの `shots` に撮ります。ログは `violation_shot`（`records`・`width`・`height`・`bytes`・追加描画と読み戻しの `drawUs`・`durationUs`）と、失敗の `screen_grab_failed`（`reason`）です。カードの「リプレイで見る」（API の `action` の `replayRecord`、`index` は全件の中の記録の番号 = `first` + ページ内の位置。無い・範囲外は `unknown_record`）は、記録の 6 秒前（`REPLAY_LEAD_MS`）か録画の先頭の遅い方からリプレイを開き、戻るで道路へ戻ります。Mac のリプレイは直近 24 秒（10 Hz × 240 枠）なので、この起動の、録画に残っている記録だけが再生でき、ほかは「記録が残っていません（直近 24 秒のみ）」と出ます。1 日の終わりとタイトルから開いた記録では出さず（処分が保留のまま、または開始せずに道路へ出ないように）、翌日へで録画は空になります。[knowledge](../knowledge/mac-violation-records.md)

交通切符（Web 版の `#ticket-dialog`、`src/game/ticketForm.ts`、`state.screen` が `ticket`）は、Web 版と同じ様式（青切符は別記様式第25、赤切符は共用書式）で描きます。1 件でも非反則行為（`criminal`）があれば赤切符で合計の反則金はなく、ほかは青切符です。反則行為の種別 14 行と各行に当たる違反の種類、様式の活字（見出し・欄の名前・納付書と出頭通知票の文）、記入欄の架空の既定値、制限速度が分からない速度超過の基準 60 km/h は `ticketForm.ts` の `TICKET_ROWS`・`TICKET_TEXT`・`TICKET_DEFAULTS`・`TICKET_STATUTORY_KMH` を、用紙・罫線・手書きのインク・札・角印の色と字の大きさ・列の幅は `style.css` の切符の節をビルド時に読みます（[TicketRules.cmake](TicketRules.cmake)）。告知番号「第 青-NNNNNN 号」は、Web は毎回乱数ですが、Mac は記録の鍵から決めます（同じ記録なら同じ番号）。手書きの欄は Web の CSS 自身の代わりのフォント（ヒラギノ角ゴ W3）に Web と同じインク色で描きます。用紙は 1 回だけ絵にして画面にはその一部を見せ、↑↓・スクロールで窓を止まる位置（`state.ticket` の `stops` 個）の間で送ります。止まる位置は頭・種別・明細・供述書・納付書の始まりのうち窓が届くところと用紙の下端で、窓の高さより離れた 2 か所の間には途中の位置を足すので、1 回押すたびに必ず動き、どの行も飛ばしません（短い 1 件の切符では 2 か所ほど）。入口は 2 つです。放置車両確認標章で「出頭する」（`appear`）を選ぶと、その記録の青切符が受け取るまで閉じない形で開きます（`mustAccept` が `true`。Esc・一時停止・リンクでは閉じず、「切符を受け取る」の `accept` で道路へ戻る）。「放置違反金を納める」（`pay`）は所有者への命令なので切符を出しません。違反の記録のカードの「切符を見る」（API の `action` の `ticket`。`index` は `replayRecord` と同じ記録の番号で、検挙した記録のうち放置違反金でないものだけ。ほかは `unknown_record`。1 日の終わりの上で開いた記録では出さず、違反の記録でない画面と 1 日の終わりの上では `wrong_screen`）は、その 1 件の様式を見るだけで、戻るで違反の記録の同じページへ戻ります。警察項目の路側停止のために `Game::issueTicket`（台帳の id と、受け取りで `cite` する検挙者）を開けてあります。`state.ticket` は表示中だけ `{red, number, totalPoints, totalFine（赤は null）, mustAccept, part, stops, offset, clock, place, rows, items}`（`part` は止まる位置の番号、`offset` はそのときの窓の用紙の上からの位置） で、`rows` は 14 行の `{code, label, checked, note}`（`note` は速度超過の行の実測と超過）、`items` は記録ごとの `{name, article, points, fine（非反則は null）}`、ほかの画面では `null` です。違反の記録のカードの `ticketable` が「切符を見る」が出るかどうかです。ログは開くたび 1 回の `ticket_drawn`（`records`・`red`・`durationUs`）です。[ticket.jsonl](tests/ticket.jsonl)、[knowledge](../knowledge/ticket-forms.md)

`just measure-physics` で加速、80 km/h からの制動、連続カーブの追従誤差、壁への接触、合流、坂のすれ違い、歩行者の横断を再現し、JSON で比較できます。試験条件や急停止の数え方は [車の旋回、制動、接地と衝突](../knowledge/vehicle-physics.md) を参照してください。

## トレースと再現

デスクトップは `~/Library/Logs/dev.kexi.tokyo-open-drive/`、テストは `.qa/logs/` に日付別の JSON Lines を保存します。`latest.jsonl` は新しく起動したプロセスで切り替わります。並列テストでは `--logs` を分けるか、応答の `log` にある実ファイルを開いてください。

```sh
mkdir -p .qa/mac
out/drive --script native/tests/drive.jsonl --logs .qa/mac/test-a > .qa/mac/result.jsonl
out/drive --check-schema request native/tests/drive.jsonl
out/drive --check-schema response .qa/mac/result.jsonl
out/drive --check-schema log .qa/mac/test-a/latest.jsonl
jq -c 'select(.requestId == "accelerate") | {event,traceId,spanId,parentId,seq,durationUs}' .qa/mac/test-a/latest.jsonl
out/drive --replay .qa/mac/test-a/latest.jsonl --logs .qa/mac/test-b
```

1 イベント 1 行です。`traceId` を起動単位、`requestId` を命令単位、`spanId` と `parentId` を処理の親子関係に使います。`seq` は同じトレース内の順序、`elapsedUs` は起動時からの経過、`build` には Git のコミットと、ソース・生成したルール・同梱した地図やモデルなどから計算したハッシュが入ります。外部の `--tiles` に保存した地図はこのハッシュに含みません。命令の内容や検索語もログに残るので、外部に渡す前に確認してください。

`--replay` は開始から終了までのログを検査し、通過した記録の `api_request` を順に実行します。途中で切れた記録、連番の欠落、応答の取り違えは最初の命令を実行する前に検出します。再生側の `replay_validated` に元の `sourceTraceId`、`sourceBuild`、`commandCount` が残ります。標準エラーには macOS の診断が混ざることがあるため、機械処理には `--logs` の保存先を使います。ファイルの上限 24 MiB を超えると `trace_limit` 以降は標準エラーだけに出ます。長いシナリオでは `2>full.stderr` も保存し、`grep '^{' full.stderr > full.jsonl` で抽出した記録を `--check-schema log full.jsonl` で検証してください。

再現性が必要なら時刻、日付、天候を明示し、記録と再生の両方で同じ `--tiles` を指定します。カメラを含む画像は描画環境に依存します。

## 検査

| コマンド                      | 調べること                                                                                                                                                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `just test-mac`               | C++ 単体テスト、スキーマ、API と再生、銀座往復、経路が途切れたときの停車                                                                                                                                 |
| `just lint-mac`               | clang-tidy。Apple Clang の PCH を使わない専用のビルド設定                                                                                                                                                |
| `just measure-physics`        | 加減速・勾配・操舵・衝突・すれ違い・横断の反復計測                                                                                                                                                       |
| `just measure-offline-routes` | 同梱道路で同じ地域の全経路（23 区の 72 経路）の到着・操作返却、未完了と違反の検査                                                                                                                        |
| `just check-mac-weather`      | 保存した地図で小雨と雨の各 10 経路を自動運転                                                                                                                                                             |
| `just lint-schema`            | 要求・応答・ログの JSON Schema とシナリオ検査                                                                                                                                                            |
| `just check-mac-optics`       | ブルーム・ブラー・フレア・雨粒の画素（Metal で撮るので ctest の外）                                                                                                                                      |
| `just check-mac-graphics`     | 画質の高・低・最高の MSAA・影・ブルーム・雨粒・映り込み・窓・雨の路面の実効値、映り込みなしの昼のガラスとアンダーパスの車体の明るさ、低の設定での 2 つの描画経路の一致（Metal で撮る。保存の地図を使う） |
| `just check-mac-farlights`    | 遠くの車の光の描いた枠の数と、地平の下の帯の明るさ                                                                                                                                                       |
| `just check-mac`              | `test-mac`、`lint-mac`、`check-mac-optics`、`check-mac-seasons`、`check-mac-farlights`、Metal 読み戻しとログ検査                                                                                         |
| `just check-renderers`        | 直接描画と Metal 4 の画像と命令数。API とシェーダーの検証を有効化                                                                                                                                        |
| `just check-ane`              | Core ML の割り当て候補、CPU との最大誤差と所要時間                                                                                                                                                       |
| `out/drive --smoke`           | フォーカス前の初回描画、入力、走行、リサイズを試し、自動で閉じる                                                                                                                                         |

[ログのスキーマ](schemas/log.schema.json) はイベント名、レベル、計測結果の定義元です。ビルド時に C++ のイベント一覧と `benchmark.schema.json` が生成されます。`out/drive --check-schema benchmark ファイル名` でも検査できます。

### スタート地点を地図で選ぶ

タイトルの「地図で選ぶ」（出発地を選ぶ画面にも同じボタン）で、地理院の標準地図に遊べる範囲（東京 23 区と千葉市中央区）を重ねた地図が開きます。ドラッグで移動、スクロールとピンチで拡大縮小、矢印キーで 80 px 移動、`+` / `-` で 1 段、`/` か検索欄のクリックで検索です。タップした点（18 px 以内）、町丁、検索結果を選び、「ここからスタート」で出発地を変えます。選んだ地点は記録の `startPoint` に残り、次の起動で同じ名前（駅・タワー・入口・「{町丁} 付近」）に戻ります。地図タイルは周辺データの通信が ON のときだけ取得し、OFF では範囲と点だけを描きます。

API では `action` の `startMap` で開き、`map` で動かして選びます。`centre`・`zoom`・`pan`・`tap` の順に適用し、`tap` は緯度経度をその時の画面の位置に直してクリックと同じ吸着を通します（画面外は `off_map`）。`query` は地図の検索に入り、`accept` で先頭を選び、`startHere` で出発します。状態は `state.map`（`chosenName`・`results`・`tiles` など）で読めます。

```jsonl
{"op":"action","name":"startMap"}
{"op":"map","centre":{"lat":35.658581,"lon":139.745433},"tap":{"lat":35.6587,"lon":139.7455}}
{"op":"expect","path":"/map/chosenName","eq":"東京タワー"}
{"op":"action","name":"startHere"}
```

撮影は `just record-mac-maps`（`--live --tiles` で地図タイルも保存）と `just check-mac-maps`（保存済みタイルだけで撮り、見えるタイルの欠けが 0 件であることを確かめる）です。出発地の地図と広域地図の両方を撮り、画像は `.qa/mac/maps/` に出ます。オフラインの操作は `just test-mac` の [start-map.jsonl](tests/start-map.jsonl) と [wide-map.jsonl](tests/wide-map.jsonl) が確かめます。

### 広域地図

走行中か一時停止中に `Shift` + `O`（一時停止の「広域地図」でも）で、同じ標準地図に自車の位置と向き・カーナビの経路・目的地・自宅・ランドマーク（z10〜）・駅（z12〜）・スポット（z15〜、分類の色）を描いた地図が開きます。開いている間はゲームが止まり、中心は自車、ズームは前に閉じた時のままです。操作は出発地の地図と同じで、右上の ◎ で自車へ戻ります。タップした点・町丁、または検索（ランドマーク・区・警察署・運転免許試験場・スポット・目的地）で選び、「ここを目的地にする」で時間制限のない案内を始めるか、「ここへ移動」でそこへ移ります。移動しても自宅・出発地・案内中の目的地は変わりません。タクシー乗車中は移動できません。

API では `action` の `wideMap` で開き（タイトルでは開かない）、`map`・`query`・`accept` は出発地の地図と同じです。`mapHere` が ◎、`setDestination` と `warpHere` が 2 つのボタンです。`state.map.kind` は `wide` になり、移動はログの `warp_requested` と `warp_start` に残ります。都市高速の入口の緑の点（z12〜）や検索で見つけた地点への「ここへ移動」は、X の一覧から選んだときと同じく、入口ならランプの手前の街路（つながっていなければランプ）、出口・路線なら床版に着きます。

```jsonl
{"op":"start"}
{"op":"action","name":"wideMap"}
{"op":"map","centre":{"lat":35.658581,"lon":139.745433,"zoom":16},"tap":{"lat":35.6587,"lon":139.7455}}
{"op":"action","name":"setDestination"}
{"op":"expect","path":"/navigation/target","eq":"東京タワー"}
```

単発の確認は、`just start-mac-session maps` を起動しておき、別の端末で `out/drive --cli --session maps start`、`out/drive --cli --session maps action name=wideMap`、`out/drive --cli --session maps capture name=wide-map` の順に実行します。

### 実際の地図を使う回帰テスト

通常の API テストはオフラインです。初回は `--live --tiles .qa/mac/tiles` で必要な公開データを記録し、以降は `--tiles .qa/mac/tiles` だけで同じデータを読みます。タイルを更新するときは保存先を分けます。再生でファイルが足りない場合は失敗します。

```sh
just record-mac-route
just record-mac-routes
just check-mac-route
just check-mac-routes
just check-mac-weather
just record-mac-views
just shoot-mac-views
just record-mac-chiba
just check-mac-chiba
```

`record-mac-chiba` / `check-mac-chiba` は千葉駅（出発地の 10 番目、`warp` の `start: 9`）から千葉県庁まで自動運転し、千葉駅前大通りの規制速度 40 km/h と道路名を確かめます（[chiba.jsonl](tests/chiba.jsonl)）。`check-mac-departures` の千葉駅もこの地図で走ります。

`check-mac-weather` は銀座往復と市内 8 経路の出発時に天候を設定し、一般車と歩行者を有効にします。合格条件は各経路を 900 秒以内に完走し、接触・違反がなく、到着時に速さが 0.01 m/s 以下、横断歩道から 2.25 m 以上離れていることです。各回の入力と応答は `.qa/mac/weather/` に残ります。地図の保存先を変えた場合は `just check-mac-weather 保存先` で指定できます。

自動運転では経路の終端で減速し、停車してから到着を判定します。時間制限のあるミッションでは目的地まで 22 m 未満、時間制限のない案内では 180 m 未満で到着です。先に進める道が見つからないときや、地図更新のたびに同じ区間を周回してしまうときは、車を止めて到着には数えません。自動運転を入れ直すと、それまでに通った区間の履歴を消して再探索します。

`just test-mac` は同梱の道路だけを使った [渋谷と東京駅の往復](tests/partial-routes.jsonl) と東京駅発の西新宿方面も検査します。壁、同じ経路の周回、動かない車列のそれぞれで、未到着のまま停車し、操作を返すことを確かめます。前方の交通で速度の上限と対地速度がともに 0.01 m/s 未満の状態が最長信号周期の 3 回分（210 秒）続くと、自動運転を解除します。目的地は残り、車列が動き出したら再開できます。

`just measure-offline-routes` は、追加タイルを使わずに全出発地間を走らせる長い検査です。標準出力の JSON に到着、停車後の操作返却、未完了を分けて記録し、各走行の所要時間や残りの直線距離を載せます。接触・違反・未完了、停止せずに終了した経路、到着が 16 件を下回る場合は検査が失敗します。ログは `.qa/mac/offline-routes.log` に残ります。

`record-mac-views` と `shoot-mac-views` は [視点表](../scripts/qa/views/metal.json) と Web 版のレビュー手順を共有します。撮影にはアプリ、一覧作成には pnpm の開発依存と Chrome を使います。撮影後は `.qa/views/metal/round-NN/` の画像と JSON を照合し、[レビュー手順](../knowledge/review-loop.md) に沿って `just check-convergence metal` を実行します。視点を増やすと直前の周は新しい表の枚数に足りず、同じ番号で撮り直されます。

個別に走行を調べるには `record-mac-route`、`record-mac-streets`、`record-mac-underpass`、`record-mac-bridges` と、対応する `check-mac-…` を使います。麻布台は `out/drive --script native/tests/expressway.jsonl --live --tiles .qa/mac/tiles` で収録し、`just check-mac-expressway` で走り直せます。都市高速の入口は `just record-mac-entrances`（初回、ネットワークが要る）と `just check-mac-entrances` で調べます。[entrances.jsonl](tests/entrances.jsonl) で芝公園入口と汐留入口へ移り、手前の街路の右車線に保持なしで着地すること、そこから自動運転でランプを上がって本線に出るまで違反と接触が無いことを、一般車なしとありの両方で確かめます。ランプの足と街路の接続の結果は、ログの `ramps_joined`（つないだ足の数と規則の内訳、所要）と `ramp_unattached`（つながらなかった足）に、床版の桁下へ切り下げた建物の数は `buildings_cut_above_deck` に出ます。

電柱は `just record-mac-poles`（初回、ネットワークが要る）と `just check-mac-poles` で調べます。[poles.jsonl](tests/poles.jsonl) で高円寺・銀座・浅草・丸の内へ移り、`inspect` の `streetAudit.poles` で本数・巻き・装備・外した理由と、無電柱化の地区・幹線・信号のある横断歩道を渡る人の線に立つ柱が 0 本であることを確かめ、昼と夜を撮影します。`inspect` に `"poleSites": true` を付けると `streetAudit.poles` に全柱の `sites` と柱の立たなかった測点の `bare`（理由は `skipped` のキー名）が付き、柱を種で突き合わせられます。同じ中心で時刻と曜日だけ変えて作り直した街（高円寺の 8:00・日曜 22:30・13:00、銀座の火曜 8:00）では全柱が同じ位置にあることを調べます。柱は標識・信号・街灯より先に、時刻で変わらないものだけから計画し、標識の側が柱を避けます（Web と逆。標識は時刻の規制で出入りし、街は 5 分ごとに作り直されるため）。高円寺（PLATEAU の道路が少ない）と銀座（PLATEAU の道路に囲まれた）からそれぞれ東へ 240 m ずらして作り直した街とも比べ、両方の中心から 470 m 内では 1 本も変わらないこと、700 m 内（どちらも計画する）と、作り直した後に車の前に来る帯（古い中心から 700 m 内・新しい中心から 470 m 内）では、1 m を超えてずれた柱が 4 %、消えた・現れた柱が 2 %・1 %（700 m 内・前方の帯）、5 cm を超えるずれ全体が 25 % を超えないことを調べます。柱は PLATEAU の車道部を、街が描く中心の 3×3 ではなく柱のためだけに読む 5×5 の道路タイル（`survey_loaded.poleRoads`）から引くので、残るずれはほとんどが 1 m 未満の、道を PLATEAU に合わせた分です。保存済みタイルに外周の 16 枚が無いときは止まらずに内側の 9 枚だけで判定するので、外周を足すには `just record-mac-poles` をネットワークありで流します。電線は同じ道の隣の柱どうしと、交差点ごとに道の端の柱どうしを最短の木で結んで張ります（45 m まで、幹線と角の敷地を横切らず、高架・鉄道の桁・張り出しの下と、電線が地面から法令の高さ（道路上 5 m、道路横断の電力線 6 m）を割る径間は張らない）。`streetAudit.poles` の `spans`・`crossings`（車道をまたぐ径間）・`unwired`（径間の無い柱）・`drops`（引込線）・`lowestWireM`・`lowestWireAt`・`lowestCrossingM`（電線の最下点と真下の地面の差）・`wireVertices` と、各柱の `drops`、`poleSites` のときの `spanSeeds`（径間を両端の柱の種で）で確かめ、ログ `utility_poles_placed` にも `spans`・`crossings`・`unwired`・`drops` が入ります。`just check-mac-poles` は高円寺と浅草で径間・引込線があり、最下点（監査は径間を 32 分割して測る）が 5 m 以上、径間の無い柱が 1 割未満であることと、時刻だけ変えて作り直した街で径間が同じであること、東へ 240 m ずらした街でも両方の中心から 470 m 内の柱どうしの径間が同じであることを調べ、最後に [poles-shaders.jsonl](tests/poles-shaders.jsonl) で高円寺の電線を direct と Metal 4 の両方でシェーダー検証（`MTL_SHADER_VALIDATION`、異常で中断）付きで昼夜撮ります（`check-renderers` はオフラインで電線が無いため）。電線は 1 画素未満になると 0.75 画素の幅を保ち、覆う割合だけのサンプルを書いて薄くします（Web の不透明度の代わり。後方ミラーと映り込みには描かない）。柱は地理院の幅員のある道にしか立たないので、オフライン起動とタイル外の道には出ません。規則と Web 版との違いは [電柱と電線](../knowledge/utility-poles.md) にあります。柱には Web と同じ割合で貼り紙とはり札が付きます（チラシ 28 %・はがした跡 22 %・板 5 %、何も無い柱が約半分。どの柱に何が付くかは柱の種だけで決まり、作り直しても同じ）。図柄は `assets/poles/textures/posters.png` の 24 面を材質の層に 1 面ずつ読み、柱のチャンクに焼いて 80 m の範囲で描きます。`streetAudit.poles` の `papers`・`remnants`・`plates`・`unpostered`（チラシ・跡・板を持つ柱と何も無い柱の数）と各柱の `posters`（`form`・`layer`・`kind`・`bottomM`・`yawDeg`・`radiusM`。面は柱の `bearing` から `yawDeg` を引いた向きを向く）で確かめ、ログは `pole_posters_drawn` です。`just check-mac-poles` は高円寺と浅草でチラシ・跡・板があり、何も無い柱が 35〜65 % であることも調べます。Web との違いは [電柱の貼り紙とはり札](../knowledge/pole-posters.md) にあります。

架空のチェーンの店先は `just record-mac-townscape`（初回、ネットワークが要る）と `just check-mac-townscape` で調べます。[townscape.jsonl](tests/townscape.jsonl) で秋葉原・芝公園・御徒町へ移り、`inspect` に `"streetAudit": true` を付けた応答の `townscape.chainSpots` に、`radius` 内の OSM の場所（`data/chainspots.json`）の数 `total`、置いた物の内訳 `built`（`front` 店先か給油所の帯・`pole` 柱の看板・`canopy` 屋根）と置けなかった理由 `skipped`（`no-street`・`no-ground`・`far`・`no-room`・`covered`）、柱の看板の立つ場所の数 `poleSigns` と、Web の規則なら立つ柱の看板を Mac の足元の守り（PLATEAU の車道部など）が道から離れた位置や敷地の奥へ動かした数 `guardMoved`・置けずに落とした数 `guardDropped`、当たりのある部品の数 `solids` と、その足元が走行車線 `inLanes`・車道部 `onRoad`・水部 `inWater`・建物 `inBuilding`・渡り口 `inMouth`・柱 `postClashes` に掛かる数、柱の看板の面と板・給油所の屋根の板が建物に入る数 `signsInBuilding`（建物は壁の輪郭ではなく描いた屋根の面で、部品の足元の 15 × 15 の点で調べる）、チェーンの店先に掛かったシャッター・庇の数 `frontClashes`（どれも 0 が正しい）、近い順の `items`（`siteId` はファイルの行、`kind`・`built`・`skip`・守りの扱い `guard`（`none`・`moved`・`dropped`）・位置・幅・向き・`capture` の `view` にそのまま渡せる視点）を返します。街を組むたびにログ `chain_spots_placed`（`spots`・`judged`・`built`・`skippedSpots`・`solids`・`guardMoved`・`guardDropped`・`durationUs`）が出ます。店先は街を組むときに中心から 710 m 内を 1 回だけ計画し（オフラインでは建物が無いので計画しない）、描く距離は 700 m です。寸法と光の係数は `src/world/chainSpotsPlan.ts`・`chainSpots.ts` から、チェーンの並び・色・図柄の割り付けは `assets/chainspots/chains.json` から読みます。夜は図柄の面と給油所の屋根の下が光ります（面の種類 `LitSign`）。規則と Web 版との違いは [チェーン](../knowledge/chain-spots.md) にあります。

屋上の設備（塔屋・機械室・高置水槽・キュービクル・室外機・冷却塔・屋上広告の骨組み・手すり・パラペット）も同じ `just check-mac-townscape` で調べます。銀座四丁目を加えた 4 か所の `townscape.rooftops` に、部品が載った屋根の数 `roofs`、部品の内訳 `parts`、首都高の床版か鉄道の高架に入るので描かない数 `hidden`、描く部品の中心が自分の天面の外にある数 `offRoof`・1 つの屋根で当たりのある部品どうしが重なる数 `overlaps`・床版か高架に入る数 `underDeck`（どれも 0 が正しい。床版は計画が使う切り抜き点ではなく道路の幅と桁下で調べる）、隠したものを先にした近い順の `items`（部品・`hidden`・位置・描く寸法 `sizeM`・向き・建物に入らず上から見下ろせる `view`）を返します。街を組むたびにログ `rooftops_planned`（`buildings`・`roofsRead`・`roofsPlanned`・`roofTwins`・`roofParts`・`roofPartsHidden`・`durationUs`）が出ます。何をどこに載せるかは Web 版の `rooftopRules.ts`・`rooftopPlan.ts` を一手ずつ移したもので、規則の表・しきい値・寸法は `RooftopRules.cmake` がビルド時に TS と `assets/rooftops/parts.json` から読みます。Web と同じ結果になることは `tests/fixtures/rooftops.json`（`pnpm exec tsx scripts/rooftopFixture.ts` で Web のコードから書き出す）と比べる単体検査で確かめます。屋上だけの単体検査は `.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --check-rooftops` で数秒です。違いと測った数は [屋上の設備](../knowledge/rooftops.md) にあります。

袖看板（雑居ビル・商店の道路側の壁から突き出す看板）も同じ `just check-mac-townscape` で調べます。4 か所に西新宿・渋谷駅前を加え、秋葉原・西新宿・渋谷は昼（13:00）と夜（21:15）の両方で `townscape.signboards` を返します: 規則で看板を持つ建物 `buildings`、列のある建物 `placed`、`columns`・`panels`・営業中で光る `lit`、隣の建物で外した列 `hidden`、頼んだ列に足りなかった理由別の `skipped`（道に面していない・幅が足りない・別の道の車道・柱・電線・高架）、そして先端の地面 + 4.5 m より低い `lowEdges`・壁の上端か条例の高さを越える `overTop`・壁から 1.5 m か幅員の縁から 1 m を越える `tooFarOut`・描いた建物の中 `inBuilding`・柱（架空のチェーンの柱看板と当たりのある部品を含む）に近い `postClashes`・電線（電柱の電線と案内標識の板）に 0.3 m より近い `wireClashes`・高架の下 `underDeck`・1 棟に同じ店が 2 回の `sameShopTwice`（どれも 0 が正しい）、近い順の `items`（中心・幅・下端と上端・階・面・店の種類・点灯・向き・道から見る `view`）。`signSites: true` で半径内の全部の看板を `sites` に足します（2 つの街を看板ごとに比べる用）。街を組むたびにログ `signboards_placed`（`buildings`・`signedBuildings`・`signColumns`・`signPanels`・`signPanelsLit`・`signSkipped`・`signHidden`・`signTwins`・壁が輪に閉じず外した棟 `signOpenWalls`・`durationUs`）が出ます。どの建物のどの壁に何枚掛けるかは Web 版の `signboardRule`・`signboardPlan.ts` を一手ずつ移したもので、規則の表・しきい値・乱数の番号は `SignboardRules.cmake` がビルド時に TS から読みます。Web と同じ結果になることは `tests/fixtures/signboards.json`（`pnpm exec tsx scripts/signboardFixture.ts` で Web のコードから書き出す）と比べる単体検査で確かめます。袖看板だけの単体検査（図柄のページと描いた形を含む）は `.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --check-signboards` で数秒です。看板は街の場面を組むときに静的チャンクへ焼きます（箱の道に沿った 2 面が店の図柄、残りは灰色の枠、壁への暗い腕 2 本）。図柄は `assets/signboards/textures/signboards.png` の 48 面を原寸で 4 面ずつ 512 角の層 12 枚（`signboard:<ページ>`）に詰め直したものです。営業中の店の面だけ夜に内から光り（面の種類 `LitSign`、光の強さは `signboards.ts` の `GLOW`）、営業中かは街を組んだ時刻で決まるので、時刻を変えると街ごと組み直されて点灯が変わります。場面を組むたびにログ `signboards_drawn`（`signsDrawn`・`signsLitDrawn`・`signVertices`・`durationUs`）が出ます。撮影は同じ townscape.jsonl の `*-signs-*`（秋葉原の路地の昼・夜・雨、秋葉原の 1 棟の近く、西新宿の昼・夜、渋谷の夜・約 300 m 先まで・深夜 3 時（`configure` の `"hour": 3`））で、多視点レビューの視点表 `scripts/qa/views/metal.json` の `signs-akihabara`・`signs-shibuya`・`signs-shinjuku` にも同じ視点があります。違いと測った数は [袖看板](../knowledge/signboards.md) にあります。

出発地点の検査では、9 地点で目的地を指定せず、夕方の交通がある状態で自動運転を 12 秒ずつ試します。初回は `out/drive --script native/tests/departures.jsonl --live --tiles .qa/mac/tiles` で記録し、次回から `just check-mac-departures` を実行します。接触と違反に加え、発進後に自動運転が解除されていないことも調べます。

### 描画性能を測る

```sh
out/drive --benchmark --tiles .qa/mac/tiles --renderer metal4 --preset drive --mode throughput --frames 2400
out/drive --benchmark --tiles .qa/mac/tiles --renderer direct --preset drive --mode throughput --frames 2400
```

`drive` は昼の追従、`cabin` は雨の夜の運転席、`parked` は静止です。`--bloom high|low|off` で光のにじみ、`--shadows 4096|2048|1024|off` で影、`--antialias on|off` でアンチエイリアス、`--reflections high|low|off` で空の映り込み、`--windows rooms|lit|flat` で夜の窓、`--wet-roads full|simple|off` で雨の路面、`--traffic many|normal|few` で車と歩行者の数（この 6 つは `--compare-renderers` にも付けられます）、`--blur strong|light|off` でブラー、`--far-lights full|simple|off` で遠くの車の光（夜の `cabin` だけ）を変えて比べられます（既定は `high`・`light`・`full`）。報告の `blurFrames` は、用意した走行のうちブラーが実際に掛かるフレームの数です。自動運転は街なかの速さで走るので 0 になることがあり、そのときの `--blur` の比較はどちらもブラーなしです。`throughput` は最大 600 フレームの走行を用意して繰り返し、固定 HUD で画面外に描画します。物理計算、HUD の更新、ディスプレイの同期は計測外です。`latency` はフレームごとに完了を待ち、`stages` は Metal 4 の工程別の時刻を測ります。

## 実装の範囲

アプリ本体とテストは C++20 です。[AppKit の呼び出し](src/Apple.hpp) には Objective-C ランタイムを使い、GPU 部分は [描画](src/Drive.metal) と [カリング](src/Cull.metal) の Metal Shading Language です。[Metal 4 経路](src/GpuDriven.cpp) ではフレームを多重化し、共有メモリにインスタンスを書き、Argument Table と GPU 生成の Indirect Command Buffer を使います。非対応環境では直接描画を選びます。

地図を組み立てるとき、建物の高さから空の遮蔽を計算します。`coremlcompiler` があるときは C++ で生成したモデルを同梱し、Core ML に CPU と Neural Engine の利用を許可します。実行先は Core ML が決めます。モデルを使えない場合は同じ処理を CPU で行います。

Web 版とデータやルールを共有していますが、ゲーム全機能の一致は未確認です。特に道路の全地点、小型の案内標識、店舗ごとの営業時間、交通参加者の全組み合わせは検証範囲に含みません。[検証記録](../knowledge/metal-desktop.md) に測定条件と制約を残しています。
