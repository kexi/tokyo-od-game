---
type: Reference
title: Mac 版の違反の判子（叩きつけ・揺れ・音・フェード）
description: Web 版の判子（src/game/stamp.ts と style.css の .stamp）を Mac 版に移した記録（② 02-1）。値は stamp.ts の名前付きの表と style.css から StampRules.cmake で読む。時間はメニューの時計（menuTime）で進め、違反・確認標章・放置違反金の 3 か所で押す。Web と違う所（揺らすのは HUD、乗算合成なし、消音を守る、二重枠の外枠とフェードは意図どおり描く）とその理由、確かめた結果と描画の時間。
tags: [traffic-law, rendering, audio, testing]
status: draft
stale_after: 2027-06-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests-02-1", at: 2026-12-23T00:00:00Z }
  - { by: "process:api-stamp-script-02-1", at: 2026-12-23T00:00:00Z }
  - { by: "process:stamp-captures-02-1", at: 2026-12-23T00:00:00Z }
sources:
  - { resource: src/game/stamp.ts }
  - { resource: src/style.css }
  - { resource: src/main.ts }
  - { resource: native/StampRules.cmake }
  - { resource: native/src/Stamp.cpp }
  - { resource: native/src/Overlay.cpp }
  - { resource: native/src/Sound.cpp }
  - { resource: native/src/Driving.cpp }
  - { resource: native/src/Game.cpp }
  - { resource: native/tests/Tests.cpp }
  - { resource: native/tests/stamp.jsonl }
---

# Mac 版の違反の判子（叩きつけ・揺れ・音・フェード）

項目 ② の最初のバッチ（02-1）。切符・行政処分・記録画面（02-2 以降）の土台。

## 値の出どころ

stamp.ts の式の中にあった数と文言を、値を変えずに名前付きの表へ出した: `STAMP_SCATTER`（散らし位置）、`STAMP_TIMES`（着地 120 ms・フェード開始 2200/3600 ms・消える 3000/4400 ms）、`STAMP_THUD`（音）、`STAMP_WORDS`（違反・確認標章・駐停車禁止場所・駐車禁止場所・放置違反金・円）。main.ts の呼び出しも `STAMP_WORDS` を使う。tests/stamp.test.ts が散らし位置と時刻の関係を固定する。

見た目と動きは style.css の `.stamp`・`.stamp-main`・`.stamp-sub`・`.stamp.severe`・`.stamp.fade` と `@keyframes stamp-slam`・`stamp-shake` を native/StampRules.cmake が正規表現で読む（色、枠と外枠の太さ・間隔、角丸、余白、最小幅、字の大きさの式、字間、行の高さ、小字の罫線、slam の時間と cubic-bezier、3 つのキーフレーム、揺れの 3 点、フェード 0.8 秒、インクのむらの放射グラデーション）。どれか読めなければ FATAL_ERROR。

Mac 側に持つ値は 1 つだけ（Stamp.cpp）: ページの字の大きさ 16 px（ブラウザの既定。body にも #stamps にも font-size が無い）。行の組み方は CSS と同じく書体の値から決める: ヒラギノ明朝 ProN W6 の ascent 0.88・descent 0.12・leading 0.5 em（CoreText で確認）。大字は line-height 1.1 の行に半分ずつの余白で置き（ベースラインは行の上から 0.93 em）、小字は `line-height: normal` = 1.5 em。そのため小字のある印（確認標章・放置違反金）は小字の下に descent と leading の半分ぶんの空きができるが、Web の CSS でも同じになる。

## 計画（item-02.json）と違った所

- 散らし位置の角度: 計画の n=1 は 9° だったが、`-14 + (23 % 22)` は -13°。Web の式どおり -13° にした（vitest と drive-tests の両方で確かめる）。
- 確認標章を押す場所: 計画は放置車両の画面を開く所（door）だったが、Web は監視員が標章を貼った時（main.ts の patrolEvent === "ticketed"）に押す。Mac も `ParkingPatrol::Event::Ticketed` で押す。駐停車禁止かは `leftCar.ban == law::Kind::parkingNoStop`。
- 放置違反金: Mac の Pay は book を通るので、book の中で押すと「放置違反金」の違反名の印と金額の印の 2 つになる。Web の chargeOwner は book を通らず金額の印 1 つ。計上だけの `Game::enter` を分け、Pay は enter の後に「放置違反金／12,000円」を押す（金額は toLocaleString と同じく 3 桁区切り）。出頭（Appear）は Web と同じく book で違反名の印。
- 描画の呼び出しは `page()` の後（今の render は arrival の扱いで分かれている）。不透明な読み込み画面の下では描かない。半透明の読み込み画面は印の上に重ねる。

## Web と違う所と理由

| 所                   | Web                                                                                                                                                                                                                                                                                                      | Mac                                                                     | 理由                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 揺らす物             | `#scene`（3D の canvas）。HUD と印は揺れない                                                                                                                                                                                                                                                             | HUD のページを揺らし、印は揺らさない                                    | 3D 画面を揺らすには Frame・Optics の uniform・resolve パスに位置のずれを通す必要がある。0.22 秒・3 px のために描画経路と 2 つのレンダラーの比較を変えない。ボタンの当たりは論理座標なので揺れない                                                          |
| 合成                 | `mix-blend-mode: multiply`                                                                                                                                                                                                                                                                               | 通常の合成（不透明度は slam の 0.92）                                   | HUD は透明な別のビットマップを最後に重ねる方式で、CoreGraphics の乗算は 3D 画面に効かない                                                                                                                                                                  |
| インクのむら         | `mask-image` の放射グラデーション                                                                                                                                                                                                                                                                        | 一度だけ描く印の絵の中で DestinationIn の放射グラデーション（1 → 0.72） | 同じ式。枠と字にまとめて掛かる                                                                                                                                                                                                                             |
| 外枠（outline）      | CSS の意図は二重枠。ただし `mask-image` の既定の `mask-clip: border-box` で外枠が切られている可能性がある                                                                                                                                                                                                | 二重枠を描く（外枠も 0.72 以上の濃さ）                                  | ブラウザを開けない環境で Web の実際の絵を確かめられなかった。stamp.ts の説明（double-framed seal）と severe の外枠の指定が意図を示すので意図に合わせた。Web で外枠が見えないと分かったら、Web を直すか Mac を合わせるかを決める                            |
| フェード（未確認）   | `.stamp` の `animation: stamp-slam … both` は終了後も最後のキーフレーム（opacity 0.92）を保つ。アニメーションの値は通常の宣言より優先されるので、`.stamp.fade { opacity: 0 }` が効かず、3.0 秒の `el.remove()` で突然消えている可能性が高い（prefers-reduced-motion の時は slam が無いのでフェードする） | 2.2 秒から 0.8 秒かけて薄れ、3.0 秒で消える                             | CSS のカスケードの規則からの推定で、ブラウザでは確かめていない（Chrome を開けない）。stamp.ts の説明（lingers, then fades）と `.stamp.fade` の transition が意図を示すので意図に合わせた。Web を直す（フェードもキーフレームにする等）かはオーナーが決める |
| 音量                 | `ctx.destination` へ直結。音量と消音（F8）を無視する                                                                                                                                                                                                                                                     | 消音・音量 0 なら鳴らさない。音量の 10 段を Web の 0〜1 として掛ける    | 消音しても鳴るのは Web の見落としとみなした。走行中だけの `mix.gain` とは別の gain にした（確認標章と放置違反金は道路の画面の外で押される）                                                                                                                |
| 衝撃音の重なり       | 0.25 秒以内に 2 つの印が着地すると、2 つの音が重なる                                                                                                                                                                                                                                                     | 1 つだけ鳴らす（後の着地で鳴らし直す）                                  | 散らし位置の印が 0.25 秒以内に 2 つ押されるのは稀で、音声スレッドに 2 声を持たせるほどではないと判断した。衝撃音の大きさ（既定の音量で警音器の 3〜5 倍の振幅）もまだ誰も聞いていないので、実機で聞いてから走行音の尺度に寄せるか決める                     |
| 時間                 | setTimeout（実時間）                                                                                                                                                                                                                                                                                     | `Game::menuTime`（どの画面でも進む）                                    | 携帯電話は計上の直後に一時停止する（cabin law）。`seconds` だと印が止まって残る                                                                                                                                                                            |
| 視差効果を減らす     | `prefers-reduced-motion` で slam と揺れを止める                                                                                                                                                                                                                                                          | macOS の「視差効果を減らす」（Platform が `Overlay::still` に入れる）   | 同じ意味の OS の設定                                                                                                                                                                                                                                       |
| 読み（英語・中国語） | 小さな行で訳を添える                                                                                                                                                                                                                                                                                     | 無し                                                                    | Mac 版は日本語だけ                                                                                                                                                                                                                                         |
| ゲームパッドの振動   | あり                                                                                                                                                                                                                                                                                                     | 無し                                                                    | 計画の範囲外                                                                                                                                                                                                                                               |
| 逮捕の判子（severe） | 警察の処理から押す                                                                                                                                                                                                                                                                                       | 描画と音は作ったが呼び出し元が無い                                      | 警察（③）の項目で結線する                                                                                                                                                                                                                                  |

フォント: `.stamp` の "Hiragino Mincho ProN" の weight 900 はヒラギノ明朝 ProN の W6 で描かれるので、`Font::Seal` を `HiraMinProN-W6` にした。`CTFontCreateWithName` は無い名前でも失敗せず代わりの書体を返す（drive-tests で無い名前を引いて確かめた）ので、解決後の PostScript 名を `Canvas::fontName` で確かめる検査を置いた。

CSS のアニメーションの timing function はキーフレームの区間ごとに掛かる（0→35 % と 35→100 % の両方に cubic-bezier(0.2, 0.7, 0.3, 1.2)）。stampPose もそう計算する。y が 1 を超えるので着地の直前に 0.94 より小さくなる。不透明度は 0〜1 に切る。

## 確かめたこと

- drive-tests の `checkStamps`: shortLabel・3 桁区切り・散らし位置（n=0,1,2）・slam とフェードの各時刻（通常 2.2/3.0 秒、severe 3.6/4.4 秒）・視差効果を減らした時・揺れのキーフレーム・音（0.25 秒以降は 0、severe の方が大きい、有限）・一時停止中も menuTime で消えること・書体名・1100 × 860 に描いた時の中央付近の赤い画素（印なしで 0、ありで 1500 超）・同じ Overlay で別の Game の同じ番号の印（別の文言）を描くと、新しい Overlay で描いた画素と一致すること。
- Signals.cpp の `checkParkedCar`: 確認標章の小字が駐車禁止の場所では「駐車禁止場所」、駐停車禁止の場所では「駐停車禁止場所」（字そのもので比べる）。
- API の [stamp.jsonl](../native/tests/stamp.jsonl)（ctest の api-stamp）: ベルトを締めずに発進して座席ベルト装着義務違反を 1 件、`state.stamp` の count・live・last、4 秒後に消えること、`/violations` は 1 のまま。応答とログをスキーマで検査した。
- 撮影（out/drive --script で capture、1920 × 1080）: 違反の 10 tick 後（slam の途中で少し小さい）、1 秒後（静止、二重枠とむら）、携帯電話の画面の上。目で見て確かめ、撮った画像は消した。

## 描画の時間

印は押した時に 1 度だけ、傾けずに静止の大きさで絵（CGImage）に描き、HUD を描くたびにはその絵を位置・角度・slam の拡大・不透明度で重ねるだけにした（StampArt.hpp、Overlay が印ごとに持ち、HUD の幅か倍率が変わったら描き直す）。絵は印の番号だけでなく文言・小字・severe・押した時刻の全部で引く。API の `reset` は Game を作り直して番号を 0 に戻すが Overlay は残るので、番号だけで引くと前のゲームの印の絵が別の違反の印として撮影に写った（レビューで再現された誤り）。`reset` は Overlay の絵も捨てる（`Overlay::forgetStamps`）ので、前と全く同じ印でも `stamp_drawn` がもう一度出る。`stamp_drawn` は絵を描いた時に 1 回、その時間を出す（seal・severe・durationUs）。

1920 × 1080 の撮影（HUD の倍率 1.256、座席ベルト装着義務違反の 11 字）で、1 回の HUD の描画に足される時間を測った（M2 Max、他のビルドと並行。一時的に毎回ログを出して 6 回ずつ）:

| 描き方                                                   | 1 回の HUD に足される時間               |
| -------------------------------------------------------- | --------------------------------------- |
| 毎回図形で描く（透明レイヤー + インクのマスク + 枠と字） | 3.0〜3.5 ms                             |
| 同、マスクなし                                           | 1.5〜2.2 ms                             |
| 同、レイヤーもマスクもなし                               | 0.5〜0.9 ms                             |
| 絵を 1 度描き、毎回は傾けて重ねる（採用）                | 1.0〜1.6 ms（傾けなければ 0.7〜1.1 ms） |
| 絵を描く 1 回（`stamp_drawn`）                           | 1.8〜2.1 ms                             |

補間の質（High と Medium）で差は無かった。HUD の描き直しは 30 Hz なので、印が出ている 3 秒の間だけメインスレッドの時間が 1/30 秒あたり約 1.3 ms（4 % ほど）増える。全画面の透明レイヤーを使った最初の版は初回 14 ms かかった（レイヤーがビットマップ全体の大きさになるため）。
