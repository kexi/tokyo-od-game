# Directory Update Log

## 2026-12-05

- **Update**: [交差点の曲がり方](turn-paths.md) に、Fable の再レビューの nit を反映した。
  - 先の道の曲がりは、曲がる向きにさらに曲がる所だけ数えるようにした（反対へ曲がる先の道で弧が消え 2.07 m 越えていた）。そのテストも足した。
  - `rRoom` で最小回転半径より小さくなる弧を書いた（10t の右折で半径 3.34 m）。
  - 弧の無い大型車の右折で車道から出た量が増える原因（次の交差点の左折の弧）を書いた。
  - 残っている悪化と、根の直し（大型車の道の選び方、乱数の列が変わるので別の PR）を書いた。
- **Update**: [交差点の曲がり方](turn-paths.md) の「交通の車（TrafficAI）の曲がり方」を、Fable のレビューで訂正・追記した。
  - 道が弧と寄せの範囲（先の道は 8 m 先まで）で 45° 以上曲がる所では弧を作らない。銀座 (415, 17) の道 1595 は 88° の頂点があり、道が 163° 折れて 10t が車道から 21 m 出ていた。
  - バス・トラックの右折は、両方の車道が 14 m 以上の所だけ弧にした（調整役の決定。7.5 m 以上の 24 か所のうち 10t が 10 か所で悪くなっていた）。
  - 曲がる道の上では、T1 の `kerb.shift` を、道がもう右へ寄せた分だけ減らす。
  - 実のグラフの表は `isBeside` で頭打ちになっていたので訂正し、左折・右折・車道から出た量・置き直しを測り直した。
  - テストの上限を「直す前の値」以下にし、第34条第1項から見た車体の右側（7.5 m で約 0.78 m 越える）を書いた。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) の訂正の数を、レビュー後の値にした。
- **Update**: [交差点の曲がり方](turn-paths.md) に「交通の車（TrafficAI）の曲がり方」を追加（fix/traffic-turn-arcs）。交通の車の右左折で、pure pursuit の目標点が手前の車線をノードまで進んでから次の車線へ跳んでいた（大型車が左折で中心線を越えた）。そこで src/world/trafficTurn.ts の曲がる弧を使うようにした。弧は cornerPath を共有し、`CornerSpec.minRadius` で車の最小回転半径を足した。長い車は左折の前に右へ寄り、右折では中央に寄る。目標点は弧に沿って車の位置から後輪 4 m 先、`pose` も弧の上、弧の始まりで 15 km/h。自動運転の Route を使わない理由と、別の弧を書かない理由も書いた。作り物の角（14 m の左折 90° でバス 3.69 → 0 m、10t 4.22 → 0 m）と、銀座四丁目の実のグラフ 52 か所（バスの中央値 2.48 → 0.41 m）での計測を記録。車道 7.5 m の大型車など、弧では中心線と縁石の角を両立できない所と、その上限も記録。第34条の文言を e-Gov で取り直した（2026-12-05、文言は同じ）。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) の「左折の後の振れ」を訂正。直す場所は `aheadPose` でなく、目標点（`ahead`）と `pose` だった。直した前後の数と残り（7.5 m 以下の道が絡む左折）を書き、「残っていること」を直した。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) に PR G のレビュー（Fable）の調べを追加。左折の後の振れ（作り物の 90° の角で BusPilot のバス 3.69 m・汎用 bus 3.71 m・10t トラック 4.20 m・乗用車 1.02 m・ホイールベース 2.67 m のバス 1.11 m、銀座の実のグラフで 5.9 m と 2.5 m）はホイールベースで決まり、traffic-ai.ts `drive` の目標点に曲がる弧が無いのが原因（pre_existing、第34条に反する、T1 の後に `aheadPose` で直す）。覆いの計時「最初の 1 回 2.6〜2.8 ms」は覆いができた後の作り直しだったと訂正。73507-1 の輪とリプレイで都営バスの合図・扉を再生しないことを未確認・pre_existing として記録。最終のコードでのヘッドレス 21/21 を記録。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) に「PR G: 後片付け」（chore/transit-cleanup）と「都営バスの作業（PR A〜G）の最終状態」を追加。都営の系統が載る街路に汎用の bus を湧かせない配線（src/transit/routeCover.ts、shape の辺を 50 m 格子に入れ街路の 1/4・1/2・3/4 点が 12 m 以内、高速道路は除く、Transit.carriesRoute を main.ts で TrafficAI.noGenericBus へ、乱数の列は不変、Node と銀座四丁目のヘッドレスでの計時）、busstops.json・読み込み・`busstops_written`・出典の「バス停情報」の削除（使っていたのは使っていない引数と data_loaded の数だけ）、交通の車の方向指示器の発光を createVehicle で 0 に、左折の先 6〜20 m の標柱は次の道に付ける直しを試したが曲がった後の振れ（作り物の角で中心線を越えて 3.7 m、戻るのは 35〜40 m 先）の中に斜めに止まったので戻して記録、始発で待つバスの後ろの列と 90 s の見切りの後の接触は直さない理由、`transit_route_cover`。古い記述（コンストラクタの引数、方向指示器、PR G に渡すもの）に PR G での扱いを追記。
- **Update**: [データ・ソフトウェアの利用条件](licensing-decisions.md) の ODPT の行から busstops.json の前例を外し、PR G で消したことと残る出典を書いた。[都営バス GTFS](toei-bus-gtfs.md)・[時刻による交通量](traffic-volume-by-hour.md) の busstops.json・`noGenericBus` の配線の記述を直した。
- **Update**: [ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) の T1 に「Fable のレビューで直したこと」を追加。寄り終わっていない pass を掛け金が拾って 0.27〜0.70 m・30〜37 km/h で抜いていたのを、外せた判断だけを保ち寄り終わっていなければ寄せを保って下がるようにした。追い越した止まっている自転車を look が次のフレームからまた拾って動けなくなっていた（149 通り中セダン 5・バス 17）のを毎フレーム外すようにし、止まった自転車の横に止まった車も解く。停留所へ寄るバスが気にしない自転車に最大 0.48 m 重なっていたのを、自分の寄せが正なら付くようにした。ログの鍵から上限の値を外し、中央を越える pass の対向の確認を上限の速さで見る。テスト 12 件。B1 の「後ろ 25 m に車がいれば右へ出ない」を必須とし、止まって譲るのは規則 6 が当たる所だけとした。
- **Update**: [ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) に「車道の自転車の後ろの交通の車（T1）」を追加（feat/traffic-kerb-pass）。`AdoptSpec` の任意の欄（`vehicle`・`kerbRider`・`accel`・`decel`・`wheelbase`）、`AdoptedCar` の `steer`・`yaw`・`followedS`、`VehicleKind` の `"bicycle"`（持ち主が createBicycle で作り、createVehicle は null を返す理由）、look() の他車ループで kerbPass を先に当て free・寄り終わった pass は実際の位置で外し follow は laneSpot で拾う流れ、純関数 src/world/trafficKerb.ts（掛け金・間に合わない follow・行き過ぎ・寄せの速さ・`kerbRoom`・時間で見る `isOncomingClear`）、`TrafficAI.crossings`・`counts()`・ログ `traffic_kerb_pass`・`traffic_kerb_follow`。設計から変えた点（余り 0.05 m と「実際の間隔が判断した間隔に届いてから外す」、止まった自転車の横を今の間隔が許す速さで進む、上限が自転車より 1 m/s 速くない pass は付く、第50条の判定は交通 AI に無い）、tests/trafficKerbPass.test.ts と直しを外して落ちることの確かめ、自転車のいない交通がバイト一致のこと、まだのこと、B1 への申し送り。
- **Update**: [時刻による交通量と大型車の比率](traffic-volume-by-hour.md) に `counts()` を追記。
- **Update**: [ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) に「歩道の自転車（P1）」を追加（feat/pavement-cyclists）。JARTIC 81（普通自転車歩道通行可、第63条の4第1項第1号）の歩道でだけ歩行者の仲間として乗る、徐行 2.1 m/s と車道寄りの線と歩行者で止まる（第2項、数値は全部仮定）、81 の無い区間では降りて押す（第2条第3項第2号）、状態ごとの振る舞い、自転車の箱を体に足して当たれば人身事故（`pavement_cyclist_injured`）、片付けの順、ヘッドレスの計測（東雲二丁目の昼に 1 人・3 時と traffic=full で 0）、設計から外れたこと、B1・B2 への申し送り。Fable のレビューで訂正: 京橋二丁目の 81 が「脇の 4.3 m の路地に付く・害は無い」は誤りで、実際は昭和通り自身の地下道とその取付け（`prefectural`・平行・6 本が `tunnel`）に付き、地上の 9 m の車道 2 本（11 m・19 m）には regulations.ts 477 行の届く範囲 max(6, 幅員/2 + 2) m が届かない取りこぼし。当てはめと片側だけの 81（regulations.ts 520 行）を未対応として記録。押す自転車を車道と反対の側に置き（車道の端を歩くと箱が車道へ約 1 m 出ていた）、同じ向きに歩く人の後ろではその人の速さに合わせるようにした。
- **Update**: [時刻による歩行者の人数](crowd-by-hour.md) の人数の内訳に歩道の自転車を追記。
- **Update**: [時刻による自転車の台数](bicycle-volume.md) を訂正。歩道の自転車の確率 0.2 × 形 × 雨を湧いた歩行者に掛けると、人数がもう持つ時刻と雨が二重に掛かる（雨で 0.455 倍）。人数の時刻と雨を割り戻す `pavementBicycleShareOfCrowd` と時刻で縮める上限 `pavementBicycleCapAt` を足し、`streetBicycles` をそれにした。「未配線」の記述を直した。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) に PR E（feat/transit-buses）の節を追加。Fable のレビューで、同じ便のバスを 1〜5 秒ごとに出し入れしていたこと（出現と退場が同じ 450 m、道が終わる前に外していた、外れた便を止めるものが無かった）と直し（出す半径 350 m、外れた便を 60 s・道が終わった便は同じグラフの間出さない、止まってから外す、60 m 以内では外さない、決めた停留所の標柱が鎖から外れたら取りやめる）、出現を便の数で数え直したことも記録。再レビューで、出す半径を 350 m にした直しが誤り（400 m まで見る `isSeen` の内側なので、正面から来るバスが視界に入らない。作り物の試験で 16,200 フレーム中 0）だったことを訂正として並べて残し、450 m に戻して見えないバスの退場を 500 m に、`route_end`・`route_lost` の同じグラフでの止めを 180 s にした。src/world/transit.ts の書き直し、src/transit/pilot.ts（操縦役）・fleet.ts（上限・退場・置き直し・付け替えの純関数）、main.ts の 4 か所、前扉を標柱に合わせる `haltAhead = d − 4.425 + 0.25 + 半長` の導き方（設計書の d + 0.85 との差）、外れたバスも上限に数えること、出現前の 300 m の先読み、速すぎる区間では基準なしで走り付け替えにも出さないこと、`traffic=full` でも出す理由、ログ 8 件、tests/transitPilot.test.ts、ヘッドレス（just check-transit-buses）と銀座四丁目の負荷の結果を記録。
- **Update**: [都営バスの shape を街路網に照合する](transit-route-match.md) の PR E への申し送りに、PR E での扱いへのリンクを追加。
- **Update**: [ゲームの時計と壁時計](game-clock.md) に、src/world/transit.ts の `Date.now()` を消して `WALL_READS` の許可を外したことを追記。
- **Update**: [Blender CLI での路上キャラクター](street-characters-blender.md) に「ゲームでの使い方（PR M1）」を追加。`src/world/bicycleModel.ts`（bicycle.glb の読み込み、変種の複製、乗る人の姿勢、車輪・クランク・ペダル・ハンドル、足を着いて止まる姿を IK で解く）、`tests/bicycleModel.test.ts` で足裏をペダルのノード・手と腰を extras の握りと腰に突き合わせたこと（握りとサドルにはノードが無い）、human.glb のノードで骨格を組む理由（膝の z 0.012）、デバッグのフック（設計の `debug.streetLife.place` ではなく `targets.find({ bicycle })` にした理由）と視点表 street-life.json の 9 コマ、当たりの箱の高さを human.glb の頭と髪の範囲から 1.85 m にしたこと、足を着く姿の仮定を `streetLifeAssumptions.ts` の `BICYCLE_MODEL_ASSUMPTIONS` に置いたこと。[ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) に M1 の節を追加。
- **Update**: [車と人の質量・乗員・質量で決まる衝突](vehicle-mass-and-collisions.md) の自転車の行を、ブリヂストンサイクルの仕様表（アルミーユ 16.1〜17.4 kg、2026-12-05 取得）で出典つきにし、制動を 4 → 3.4 m/s²（JIS D 9301、二次資料）に直した。設計書の 16.1〜22.9 kg の上の端は確かめていないと明記。
- **Update**: [アセット台帳](asset-manifest.md) に `bicycle`・`bicycle-textures` が使われるようになったことを追記。
- **Update**: [多視点レビュー](review-loop.md) の対象の種類に `{ bicycle }` を追加。
- **Update**: Fable のレビューで [Blender CLI での路上キャラクター](street-characters-blender.md)・[ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) を訂正。足を着くとき左脚が左ペダルを貫いていた（クランク 75〜105°・265〜295°）のを、クランクを水平にしてから 0.4 s で足を下ろすようにしたこと、腕がハンドルに付いて行かなかった（0.45 rad で 11.5 cm）のを上腕を横へ倒す解き方で直したこと、ベビーカーの「まだのこと」の古い記述、bicycles-and-strollers.md の generated・verified の時刻（コミットより後になっていたのでコミット時刻の手前に）。

## 2026-12-04

- **Update**: [自動運転の復帰と他の交通](autopilot-recovery.md) を 3 回目のレビューで訂正。止まっている自転車を行き過ぎて止まると、後ろになった自転車に付き続けて動かなかった（横断歩道の上で 120 秒）ので、鼻先が前端を越えたら下がるのをやめるようにした。L1（直前に自転車が寄って詰まった通過は数えない、6 m・2 m の場合）と B1（右へ出る前の後方確認、第26条の2第2項を e-Gov で確かめた。横断歩道の手前で止まっている自転車は譲るものだけではない）への申し送りを足した。 [ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) の「自動運転・ロボタクシー」に A1 の参照を足した。
- **Update**: [自動運転の復帰と他の交通](autopilot-recovery.md) の「間に合わない follow」を再レビューで訂正。左折以外は前の pass を保って抜き切る、としていたのをやめ、理由が何であっても寄せを保って第26条の速さまで下がるようにした（自転車が路上駐車をよけて 1 m 寄ると 56 km/h・0.10 m で過ぎていた。左折では前の pass を残していたため横に並んだ瞬間に掛け直して抜き、曲がる車体が自転車に重なった）。譲っている自転車の横の pass は境の揺れで保たない（`heldOf` が null）。横断歩道の手前で譲って止まった自転車との行き詰まりを B1・T1 への申し送りに書いた。
- **Update**: [自動運転の復帰と他の交通](autopilot-recovery.md) の「左端の自転車の横を抜く」をレビューの指摘で訂正。(1) 境の揺れが上限つきの pass も 0.9 m・上限なしへ持ち上げていた（入りが実質 0.9 m）のを、`held` を "full"／"capped" に分けて直した。(2) 付いている自転車を第50条の判定に渡していなかった（対面 4.3 m で交差点の中に止まった）。(3) 後端の手前で pass → follow（左折）に変わると、寄せを戻しながら横に並んだ（0.76 m・30 km/h 超、設計 §3.3 の穴）。並んでいる間は左へ戻さず、間に合わない follow は左折なら寄せを保って下がり、それ以外は抜き切るようにした。第38条第2項に自転車の除外が無いことを e-Gov で確かめ、横断歩道の直前で止まっている自転車は抜かないことにした。違反の判定の丸めの余り、閾値の置き場所とテストをここで書いた理由も記録。
- **Update**: [自動運転の復帰と他の交通](autopilot-recovery.md) に「左端の自転車の横を抜く（A1）」を追加。判断の純関数 src/game/kerbPass.ts（規則 1〜7・境の揺れ・`isSidePassOffence`、法令に無い値は全部 `Assumption`）、AutoDriver の `kerbRiders`（車線の中だけで寄る・合図なし・寄り終わるまで前の車・並んだら判断を保つ・自転車は故障の列にしない）、`DriveObstacle.kind` の `"rider"` と `halfWidth`・`yielding`、`halfLengthOf("bicycle")`。第18条第3項と第30条の括弧書き（特定小型原動機付自転車等を除く）を e-Gov で確かめて法令の表に足し、1 m・20〜30 km/h は警察庁の目安で法令の値ではないと明記。設計書 §1.5 の「横 1.68 m で拾われる」が 0.35 m の線では当たらないこと、設計から変えた 2 点（見る距離 `max(40 m, 速さ × 5 s)`、余り 0.1 m）、交差点の優先と切り返しの確認で rider も車両として見ること、列に rider がいれば待ち行列にすること、tests/kerbPass.test.ts・tests/autoKerbRider.test.ts の結果を記録。「自転車は交通の一覧に入っていない」を訂正。
- **Update**: [時刻による自転車の台数](bicycle-volume.md) をレビューの指摘で訂正。四輪の流入計が 509 池袋六ツ又で A 4,804・B〜F 0（方向別の行の和 40,574）、6001 の側道で欠けていた（6,468 台）のを、方向別の行の和で足すようにした（四輪 4,173,392 → 4,215,630、車道の自転車 ÷ 四輪 2.28 → 2.26 %、p90 5.91 → 5.54 %）。「独立の集計と一致」は同じ絞り込みどうしの一致だったと訂正。509 の 3 つの数（40,574・44,341・45,378）が合わないことも記録。
- **Creation**: [時刻による自転車の台数](bicycle-volume.md) を追加（PR V1、feat/bicycle-volume）。警視庁「交通量統計表」令和6年11月調査の主要交差点（区部）91 か所・主要断面 11 本を集計する scripts/bicycle-volume.ts（`just make-bicycle-volume`、zip 2 本の SHA-256 を照合、取得と手元の写しで表がバイト一致）、生成物 src/world/bicycleVolumeTable.ts、純関数 src/world/bicycleVolume.ts（8 時 1/2/3 台・3 時 0 台、雨 0.65、歩道の自転車の確率と上限、?traffic=full で 0、未配線）、仮定の置き場所 src/world/streetLifeAssumptions.ts、流入計の行だけを足す理由、全方向計が流入計の和と合わない 5 交差点（全方向計が流入 A〜D だけの和）、自転車道の 2 交差点（7,540 台）を車道・歩道に足さず別に出すこと、設計書 §1.3 の値と全部一致したこと、ファイル名が版ごとに上書きされることを記録。
- **Update**: [データ・ソフトウェアの利用条件](licensing-decisions.md) に警視庁「交通量統計表」の行を追加（カタログの license_id CC-BY-4.0、警視庁の「権利、リンクについて」の出典・加工の書式と例外事項、版ごとの上書き）。
- **Creation**: [ふだんの道の自転車とベビーカー](bicycles-and-strollers.md) を追加（PR S1）。ベビーカーを押す歩行者: 法令の当てはめ、割合の式と仮定（`src/world/streetLifeAssumptions.ts`）、id のハッシュでの選び方と spawnSeed を動かさないこと、押す姿勢と stroller.glb の extras の照合、状態ごとの振る舞い、当たり判定（箱を同じ質量に足す、てこで横の当たりが事故にならなかったのでヨーの慣性を 1e6 にした実測）、`obstaclePoints()`、`?traffic=full`、ヘッドレスの計測、設計から外れたこと（accident の withStroller と保存したクリップの描画は main.ts の範囲外で未）を記録。レビューの指摘で、体を作った直後の 1 ステップだけ箱が +Z 側にあった誤り（`setRotation` で直しテストを足した）、人が倒れている間もベビーカーを障害物として残す（持ち主なしの質量）、起き上がった後は人が歩いて戻る、話し相手へゆっくり向く、`stroller_pusher_injured` に `accident` と結べる値、リプレイの描き方と最初の湧きの偏りの記述の訂正、法令の取得日を反映。
- **Update**: [Blender CLI での路上キャラクター](street-characters-blender.md)・[アセット台帳](asset-manifest.md)・[時刻による歩行者の人数](crowd-by-hour.md) に、ベビーカーが使われるようになったこと・台帳の status・人数の内訳を追記。
- **Update**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) を Fable のレビューで更新。`isSpawnable` が id を見ず、自分の便から 300〜600 m 離れたバスの便が出現可になって同じ便が 2 台出たのを直したこと、同梱データの 60 倍で時の切り替わりごとに 45〜60 % 前後が外れる実測（8 時 → 9 時に 818 台中 保持 432・外れ 386・出現可 358）と「5 回で台数が増えない」は毎時くり返す作り物でだけ成り立つこと、外れたバスも上限に数えること、`transit_clock_jump` の `kind`・`leapS`、`reason` の enum、haversine を `src/geo/ellipsoid.ts` に 1 本化したこと、PR E に回した 2 点（`m: null` の扱い、出所が変わった印）を記録。
- **Creation**: [都営バスを時刻表とリアルタイムで走らせる](transit-buses.md) を追加（都営バスの PR B、feat/transit-schedule）。src/transit/ の calendar.ts・schedule.ts・busClock.ts・live.ts・ledger.ts・tripIndex.ts（未配線）、バス時計と跳びの判定（60 倍では世界の時計の分秒が一周するときにも −1 時間跳ぶこと）、速すぎる 2 区間（04001-3・01201-2）で基準位置を null にし、節の時間を標柱の直線距離で割り振る決定（線に沿って割り振ると隣の 187 m が 5 s・140 km/h になった）、ODPT の ID の対応を 2026-12-04 の実データ 2 回で確認（便で結合 674/686・635/652、捨てたのは区外の梅70・梅76丙）、transit_source_changed・transit_feed_mismatch・transit_calendar_expired・transit_clock_jump、PR E に渡す型を記録。`TOO_FAST_KMH` と判定を scripts/toei-bus.ts から src/transit/data.ts へ移した。
- **Update**: [ゲームの時計と壁時計](game-clock.md) に、都営バスのバス時計と、src/transit/ を `WORLD_FILES` に入れたこと、src/world/transit.ts の `Date.now()` 2 か所を PR E まで `WALL_READS` で許したことを追記。
- **Update**: [時刻による歩行者の人数](crowd-by-hour.md) をレビューの指摘で訂正。(1) 区部の行と単位の和の差 20 を「"-" の分」と書いたのは誤りで、区ごとに −5〜+14 と符号がばらばら・"-" の無い区にも差があるので推計の端数とした。(2) 名前の違う 11 町丁を区の昼夜間人口比で代用していたのをやめ、別名の表 TOWN_ALIASES で表の行に結んだ（戸塚町 7,618 → 234,294、神田多町 448,556 → 78,579 など。結合 3,135・"-" 6・不一致 0、dd の最大は 357,144）。(3) 目標が下がったときの減らし方を 1 フレーム 1 人から「10 秒続けて超えたら 1 秒に 1 人」に替えた（境をまたぐと 0.7 秒で 40 人消えていた）。(4) 目撃者の補正（目標 ÷ 12）が 0 になる町丁の数を仮定に書いた。dd の無い古い areas.json では d を使う。
- **Update**: [時刻による交通量と大型車の比率](traffic-volume-by-hour.md) に「操縦役つきの車は数えない」を追加。`TrafficAI` の操縦役のフック（`CarPilot`・`adopt`・`release`・`noGenericBus`、都営バスを交通の車として走らせるため。設計は .qa/realism-design/toei-bus-gtfs.md §3.3）で載せた車を目標台数に数えず `trimToTarget` でも消さないこと、`count()` は全車のままで `genericCount()` が目標と比べる数なこと、湧かせ方の乱数を変えないこと、`noGenericBus` が bus を同じ乱数のまま普通の車にすること、tests/trafficPilot.test.ts（スタブの操縦役）を記録。
- **Update**: [車と人の質量・乗員・質量で決まる衝突](vehicle-mass-and-collisions.md) に「大型車の後ろの車間」を追加。流れる車の look が前の車の中心までを読み、`standstill`（4.75 m + 自分の半長）がセダンの前提だったため、止まった 8t 車・バス・10t 車の後ろのセダンの前端が後端から 0.35 m・−0.50 m・−1.24 m（めり込み）だったこと、`consider` に前の車の半長 − 2.25 m を渡して引くようにし、どの車種の後ろも 2.50 m になったこと（二輪の後ろは 3.70 → 2.50 m）、tests/trafficRearGap.test.ts、していないこと（帯と線はまだ中心で拾う）を記録。[自動運転の復帰と他の交通](autopilot-recovery.md) の D3 の「動かさなかった閾値」の横に追記。
- **Creation**: [都営バス GTFS](toei-bus-gtfs.md) を追加。派生データ public/data/toei-bus/{meta,network,timetable}.json を作る scripts/toei-bus.ts（`just make-toei-bus-data`）とスキーマ src/transit/data.ts、設計書 §1 の数値の再現（20261202 で一致、20261204_030818 を同梱）、shape と標柱の並びが 1 対 1 でない shape 5 本と `shape` の欄、ID の対応、CKAN のデータセット名・リソース・ライセンス（CC BY 4.0）、落とし穴を記録。レビューで見つかった標柱の射影の誤り（往復する線で同距離の 2 回の通過を帰りに付けた 04001-3 の 2364-01、150 m 以内のループ）と直し、速すぎる区間の警告 `toei_bus_too_fast` も記録。
- **Update**: [データ・ソフトウェアの利用条件](licensing-decisions.md) の ODPT の行に、都営バス GTFS の派生データの同梱と出典画面のリンクを追記。

## 2026-12-03

- **Creation**: [時刻による歩行者の人数](crowd-by-hour.md) を追加。東京都 第11表 町丁・字等別昼間人口（推計、令和2年国勢調査、CC BY 4.0、CSV の SHA-256 とカタログの license_id を照合）を区と正規化した町丁名で areas.json に結ぶ scripts/daytimePopulation.ts と `just add-daytime-density`（dd だけを足す。dd を外すと元のファイルとバイト一致）、結合の数（3,125 結合・「-」5・名前の違い 11、依頼文の 37 行・3,120 との違い）、区の昼夜間人口比による代わりの値、人数の式（対数の尺度・夜と昼の基準を係数の重みで混ぜる・活動・雨 0.7・旧来の上限で頭打ち）と密度のまま混ぜなかった理由、4 地点の表、目標が下がったときの減らし方（pedestrians.ts trimToCrowd）、`?traffic=full` で旧来の式のままにしたこと、ヘッドレスの計測（scripts/qa/crowd-hour.ts・`just measure-crowd-hour`）を記録。
- **Update**: [時刻による交通量と大型車の比率](traffic-volume-by-hour.md)・[性能の基準値](perf-baseline.md)・[POI 座標の品質](poi-coordinate-quality.md)・[目撃者の撮影](witness-phones.md)・[追跡とその後](pursuit-and-aftermath.md) に、歩行者の人数が昼夜の密度・時刻・雨で決まるようになったこと（`?traffic=full` では旧来の式のまま）への参照を追記。
- **Update**: [データ・ソフトウェアの利用条件](licensing-decisions.md) に東京都総務局統計部の昼間人口（カタログ t000003d0000000627、CC BY 4.0）の行を追加。
- **Creation**: [時刻による交通量と大型車の比率](traffic-volume-by-hour.md) を追加。道路交通センサス（令和3年度・東京都）の 23 区の一般道・24 時間観測 76 区間から時間帯係数と大型車比率を集計する scripts/traffic-volume.ts（`just make-traffic-volume`、CSV の SHA-256 を照合）、交通 AI の目標台数 round(上限 × 係数) と大型の確率（bus は 6 % のまま・0〜5 時台は 0、残りをトラック。bus を大型の 6/14 に連動させた最初の版が GTFS の便数と逆向きになった経緯も）、0〜5 時台の bus 0 の根拠（scripts/bus-hours.ts・`just count-bus-hours`、都営バス GTFS の始発 05:02・終着 23:39）、視界の外で 200 m より遠い車から 1 フレーム 1 台減らす方式、幹線に偏った 76 区間（一般国道 61・主要地方道 15）を全道路に当てる仮定、交通量と密度の仮定・休日が未対応なこと、性能・メモリの計測は `?traffic=full` で満車のまま測ること、ヘッドレスでの台数（scripts/qa/traffic-hour.ts・`just measure-traffic-hour`。昼 31・夜 16→14・3:00 で 30→11）を記録。
- **Update**: [データ・ソフトウェアの利用条件](licensing-decisions.md) に国土交通省 道路交通センサス（公共データ利用規約 1.0、URL つきの出典と「を加工して作成」。利用規約 https://www.mlit.go.jp/link.html はレビュー担当が確認）の行を追加。
- **Update**: [性能の基準値](perf-baseline.md) に、基準値は交通が常に上限まで湧いていたときの値で、以後の計測は `?traffic=full` を付けて満車のまま測ることを追記。

## 2026-11-15

- **Update**: [ヘッドレス Chrome での検証](headless-browser-testing.md) に「音を出さない」を追加。QA の Chrome を `--mute-audio` で起動し、macOS で `--mute-audio` が届かない speechSynthesis はページ側の `quietSpeech()` で黙らせること、`pmset -g assertions` での確かめ方、走行・撮影の結果が変わらないこと（tests/qaQuietSpeech.test.ts）を記録。

## 2026-11-11

- **Update**: [車と人の質量・乗員・質量で決まる衝突](vehicle-mass-and-collisions.md) を訂正。「自車が 3 km/h を超えて動いている」と書いていた人身事故の判定が、実際は接近の速さ（歩行者の歩く速さを含む）で見ていて、止まった車に人が歩いて当たると事故・違反になっていたこと、当たる直前の自車の水平の速さ 1 km/h（道路交通法の考え方で「止まっている」に線を置く。第72条・違法駐停車はゲーム上の簡略化）に直したこと、事故の後の瞬間移動でひき逃げになっていたのを、瞬間移動で 80 m の外にいる間は離脱の判定と 119 の期限を保留するように直したこと（`pedestrian_bump`・`incident_jump`・`incident_resumed` のログ、tests/pedestrianAccident.test.ts・tests/massContacts.test.ts）を記録。

## 2026-11-10

- **Creation**: [道路標識の定義とレジストリ](sign-system.md) を追加（段階 G1a）。src/signs/defs/*.ts を定義の正にし、scripts/signs.ts が assets/signs/registry.json と catalog.json を書く。catalog.json は変換前とバイト一致。別表第一の番号表 assets/signs/law-table.json を e-Gov 法令 API から読む scripts/sign-law-table.ts、突き合わせテスト tests/signRegistry.test.ts（22 件）、`just show-sign-coverage` を記録。e-Gov の表では 125-B の図が -087 で、旧 law_table.py の null と食い違うこと（G1a では旧表のまま）を記録。

## 2026-10-05

- **Update**: [ティザー動画の撮り方](teaser-movie.md) に「ゲームの音（曲に重ねる）」を追加。撮り直さずに、区間ごとの場面（sounds.mjs）をゲーム自身の GameAudio・SpatialAudio・判子の音・テレビの音で OfflineAudioContext に鳴らし（sfxPage.mjs）、カットに並べて曲と混ぜ（mix.py、ダッキング −6 dB、ゲームの音のリミッター）、−16 LUFS・真のピーク −1 dBTP 以下で映像はそのままで入れ直す仕組み（sound.mjs、`just make-teaser-en` の既定、`just mix-teaser-sound`）。コマから読んだ時刻と仮定したもの、ゲームに音が無いので足さなかったもの（オービスのシャッター・Y の通知・切符・ノック・発信音・ワイパー・足音・声）、loudnorm を使わなかった理由、結果のラウドネス（英語版 −16.0 LUFS・−2.2 dBTP、日本語版の音付き out/teaser.sfx.mp4 −16.1 LUFS・−2.9 dBTP）を記録。

- **Update**: [ティザー動画の撮り方](teaser-movie.md) に英語版の紹介動画（`teaser.mjs --lang en` → out/teaser.en.mp4、115.5 秒、`just make-teaser-en`）を追加。言語ごとのカット表 `scripts/teaser/cuts.mjs`（区間・長さ・字幕・カードの文言・音楽の区切り）、カット 39 区間と字幕、英語版だけの段取り（一時停止とアイドリング停止の条例のトースト、固定式・可搬式オービス、白バイからの逃走、路肩の会話、事故と 119・110 とレーダー、目的地の検索、歩いて塔を見上げる・定型の返答での会話、運転席を見回す、偽のゲームパッドでの割り当て、夜の東京タワーとスカイツリー）、入れなかったもの、落とし穴 15 件。切符の前に路肩の会話が入り、待つだけでは切符が開かなくなっていたこと（段取り 4 の横に訂正、日本語版も同じコードで会話を進める）を記録。

- **Update**: [ゲームパッドと Pro コントローラー](gamepad-and-procon.md) を訂正。実機でジャイロの操作が動いたことと、振動が弱かったこと（70–90 Hz・既定 0.7 では感じない）を記録し、効果を振動子の共振（≈160 / 320 Hz）の近くに寄せて振幅の下限と既定の強さ（1.0）を上げた。元の値と見誤りは「振動が弱かった」に残した。
- **Update**: [交差点の曲がり方](turn-paths.md) に「進路変更禁止（黄色の車線境界線）」を追加。第26条の2第3項・第20条第3項を e-Gov で確認、路上の緑の矢印が黄色の線を越えた原因（右折の 120 m 手前で始まる車線の移動が区間に食い込む、区間の中からの経路が左端から始まる、レーン案内の車線数と判定の車線数の違い、自動運転の移り途中・乗った直後の車線）、`src/world/laneChange.ts` に寄せた定義（判定・路面の黄色の線・経路・自動運転・ナビ）、`planLanes`・`laneBands`・右左折の曲線の終わり・行けない右左折の引き直し（`route_lane_blocked`）、テスト 7 件と実データ 4 地点 600 経路の計測（判定に当たる経路 172 → 5、回数 362 → 5）、落とし穴 4 件を記録。落とし穴 8（走り始めの車線を左端に）を訂正。[ナビの案内パネル](nav-panel.md) に車線案内の落とし穴 5 を追記。`bin/lint-knowledge.sh` に sources のテストが実在するかの検査を追加。
- **Update**: just のレシピ名を「動詞-名詞」に統一（`default` だけ例外）。文書・台帳・スクリプトの `just …` を新しい名前に直した（例: `logs` → `show-logs`、`logs-errors` → `show-errors`、`logs-trace` → `trace-span`、`og` → `make-og-image`、`car-model` → `make-car-model`、`check` → `check-all`）。この履歴の古い行は当時の名前のまま残す。
- **Creation**: [ゲームパッドと Nintendo Switch Pro コントローラー](gamepad-and-procon.md) を追加（Chrome の Gamepad API での Pro コンの標準配置・ZL/ZR が 0/1・dual-rumble を Chromium のソースで確認、既定の配置、割り当ての規則と保存 `tod.pad` 版 1、スティックの曲線と踏み込み、WebHID のレポートとサブコマンドと初期化、Chrome のドライバが IMU を切ることへの見張り、相補フィルタ、HD 振動の符号化、テスト 61 件、実機で確かめる手順と未確認の点）。tag `input` を tags.yml に追加。
- **Update**: [遠景](far-skyline.md) に「ヒープが増え続けた」を追加（訂正）。遠くの街並みの `UnloadTilesPlugin` が共有のマテリアルを dispose して全タイルを組み直させていたこと、遠い地面の DEM の取り直し、外したもの・上限（LRU 40〜64 MB・200〜320 件、DEM ≤ 36）・4 ms の予算・事前の pipeline 作成と、それを確かめるテスト。
- **Creation**: [車と人の質量・乗員・質量で決まる衝突](vehicle-mass-and-collisions.md) を追加（質量の表と出典、ハイブリッドの出力の推定、国民健康・栄養調査からの歩行者の体重、乗員と重心、Rapier の車輪のエンジン力・ブレーキ・ばねの実測、クラスごとの 0–100 km/h と停止距離、solver groups と自前の運動量交換による衝突、退けた案 3 つ、ケガの重さを被害者の Δv に、落とし穴 5 件、まだのこと）。[構造化ログ](logging.md) の単位の接尾辞に `Kg`・`Kj` を追加。
- **Update**: [構造化ログ](logging.md) に AI のデバッグループを追加（開発・プレビューサーバーがページの行を `.qa/logs/<日付>/<traceId>.jsonl` と latest.jsonl に書く受け口と、その受け付け条件・上限、`uncaught_error` の中身と開発サーバーでの source map、全行の `build`、`session_start`・`drive_started` と `?seed=`・`?time=`・`?weather=` での再現と限り、`just logs*` のレシピ、見つける → 直す → 再現 → 比べる の手順）。`fatal` を `uncaught_error` の `source: "fatal"` に置き換え、イベントは 125 種に。
- **Creation**: [遠景](far-skyline.md) を追加（遠くの塔が浮いて見えた原因 3 つ、夜のゴーストの上下逆の柱を CPU の段で再現して点光源だけにした記録、雨のガラス・フレームの複写・レンズフレアは逆さでなかった確認、地平までの地面・遠くの街並み・霞の設計、基部の高さと DEM の照合、予算の見積もり、落とし穴 5 件）。[空・光・ブルーム・レンズフレア](sky-light-and-bloom.md) の夜の灯りのゴーストと、[深度フォグ](atmosphere-and-replay-data.md) の線形の霧の下限を訂正。[ランドマーク](landmarks-blender.md)・[PLATEAU 建物](plateau-buildings.md)・[地形・ジオイド](terrain-and-geoid.md) に遠景の節を追記。
- **Creation**: [構造化ログ](logging.md) を追加（src/log.ts と src/logEvents.ts の 122 イベントの Zod スキーマ、名前と単位の規約、検査のモード、traceId と span の表、`window.__game.debug.logs`、jq の手順、イベントの足し方）。移行前の 121 か所の棚卸しで見つけた食い違い（`event` フィールドが行のイベント名を、スクリプトの `level` が行のレベルを上書き、同じ名前で形の違う `written`・`closure_area_implausible`、単位の書き方）と旧名との対応表を記録。tag `logging` を tags.yml に追加。
- **Creation**: [東京都公式ホームページの RSS](tokyo-gov-rss.md) を追加。RSS の一覧（報道発表の RSS 2.0 が 1 本）、形式、CORS が無いこと（HEAD・GET・OPTIONS で確認）、著作権・リンクの規定、RSS の再配布に事前の申請が要ることを記録した。これを受けて、Y に都の報道発表を Gemma の要約つきで流す依頼は作らずに止めた。申請が通ったときの設計の下書き（要約のキャッシュを含む）も残した。[データ・ソフトウェアの利用条件](licensing-decisions.md) に都のホームページの行と、規約を受けて変えた設計の 5 を足した。
- **Creation**: [自動運転の復帰と他の交通](autopilot-recovery.md) を追加（Hybrid A* の切り返しと実車の物理での実行、立ち往生の後退と 3 回での諦め、待ち行列と障害物の見分け、第17条第5項第3号・第30条に沿った追い越し、第26条の車間距離、第36条・第37条・第43条・第50条、発進と後退の合図、e-Gov で確かめた条文、テスト 19 件、落とし穴 7 件）。東京駅丸の内でロボタクシーが経路を作れなかった原因（ループの頂点に付いた行き先の無い指定方向外進行禁止と、25 m 以内に道が無い広場）と修正前後の計測を記録し、[ティザー動画の撮り方](teaser-movie.md) の「原因は調べていない」の横に原因へのリンクを追記。
- **Update**: [追跡とその後](pursuit-and-aftermath.md) を訂正（警察官の胴が透けた原因は GLTFLoader が複数材質のノードを Group にすること、パトカーの重なり、警察官が残ること、ヘリの位置を車の前方上空に変更）し、路肩での停止を通行人が Y に投稿する場面を追記。
- **Creation**: [違反の瞬間のカクつき](violation-hitch.md) を追加（違反のフレームでしていたことの見積もりと Node での現像の実測、目撃ポストの下書きと 2.5〜5.5 秒後の投稿、FrameGate、単色の探りと車のすぐ先で切る far、暗室ワーカー、スマホ・探り・ワーカーの事前コンパイル、AI は写真の後、測り方と比べる数、残り（写真の 1 回の描画、救急車の PointLight で全材質が組み直される候補）、落とし穴 4 件）。[WebGPU への移行](webgpu-migration.md) の「通行人の写真」と「キャンバスの画像」、[ゲーム内 SNS「Y」](social-app.md) の速さの表と撮影、[違反を撮影する通行人](witness-phones.md) の画面の本文を、変えた振る舞いに合わせて更新。
- **Update**: [交通規制と信号機](traffic-regulations.md) に「対象車両のカテゴリ A しか読んでいなかった」を追加（訂正）。太子堂一帯と瀬田の環八の終日「通行止め」の原因は、対象車両 1_C = 100100100（大型貨物自動車等）だけの環七の区域（317 km²）と環八の線を、A が空なので全交通の通行止めと読んでいたこと。同じ読み違いの行数（通行止め 4,799・指定方向外進行禁止 428 ほか）、B〜D を読む規則と A だけを読み続けるもの（専用通行帯・駐車可・除外）、区域の面積の上限 5 km² と閉鎖率の警告、区域の境界の道路を閉じないこと（三軒茶屋の国道246）、前後の区間数（太子堂 2,732 → 374、瀬田の国道・都道 93 → 0、丸の内 45 → 38）と確かめ方を記録。「対象期間で捨てたのは 141 行」も訂正（対象期間の行は 0、141 行は車種で捨てていた）。
- **Creation**: [ナビの目的地の一覧（23 区の駅・名所・注目の目的地）](destinations.md) を追加（public/data/destinations.json の形と生成、駅のまとめ方と事業者の注記、名所の種類ごとの規則と件数、位置の決め方と区外に落ちた重心の寄せ方、wikidata・名前・内側の部分でまとめる規則、注目の目的地 29 件の解決結果、入れなかったもの、出典表示に行が要ること、落とし穴 6 件）。
- **Update**: [オービス](orbis.md) に「固定式を増やせるか」と「可搬式オービス（ゲームが置く）」を追加。OSM の再調査（取りこぼし 0、`type=enforcement` の関係はすべて取り込み済み）、23 区の箱が川崎市にかかり 3 台が区外だったので OSM の区の境界で 25 台に絞ったこと（「28 台」の記述の横に訂正）、警視庁の速度管理指針・速度取締指針・公開交通取締り・重点取締場所に装置の位置が無いこと、可搬式の使われ方と 15 km/h（Wikipedia のみ）・反則行為の手続き（第125・126条）・予告看板・人が付くかで確かめられたこと／られなかったこと、配置の規則と密度（合成の格子と実データ 7 地点）、判定と記録（`orbisPortable`）、三脚のモデル、落とし穴 5 件（JARTIC の 20 km 四方の終日通行止めの区域で太子堂一帯が全部通行止めになっていること、FNV-1a の偏り、地理院の短い区間、通学路の時間指定の通行止め、places.json より先の配置）。
- **Creation**: [追跡とその後](pursuit-and-aftermath.md) を追加（路肩での停止の手順・判定・演出・会話、逃走の 3 段階と終わり方、物語のパネル、e-Gov で確かめた条文の当てはめ。依頼の「第125条第2項」を第126条第1項第2号・第130条第1号に訂正、2026-07-21 の危険運転致死傷の号の繰り下げと第4号の数値基準を記録）。
- **Update**: [警察車両のモデリング](police-vehicles-blender.md) に警察ヘリと検問の資材を追記（索引の説明も更新）。
- **Creation**: [ティザー動画の撮り方](teaser-movie.md) を追加（仮想時計でのコマ送り撮影、セッションと区間、演出の決まりごと、信号無視から切符・Y までと自動運転タクシーの段取り、落とし穴 6 件。レンズフレアの探りが太陽の中心に黒い四角を出すことと、東京駅前で乗せた自動運転タクシーが経路を作れず降ろすことを記録）。
- **Update**: [多言語対応（日本語・English・中文）](i18n.md) にフェーズ 2（ゲーム画面）を追記。906 キー（計 1,067）で、ナビのパネルと音声（言語ごとの文の型、ja-JP / en-US / zh-CN の声、声が無いときは話さない）、交差点名（英語は OSM の name:en を案内標識の書き方で、中国語は「…路口」）、HUD・時計（Intl）・通知・ダイアログ・操作の一覧、違反名と条項（`lawRef` の組み立て）、切符の要約の枠、テレビ、出典（必須の原文 + 訳）、歩行者との会話（声は日本語のまま字幕を訳す、会話 AI に返答の言語を指示）、119・110 を訳した。記録は日本語のまま保存して表示のときに訳し直す仕組み（reverse.ts）、日本語が変わった 4 か所（古い鍵の名前）、残り（Y、地名、画面での確認）を記録。「フェーズ 2 で訳すもの」の表を「訳したもの」に置き換え、落とし穴の古い 2 項目を更新。
- **Update**: [ゲーム内 SNS「Y」](social-app.md) に「言語（日本語・English・中文）」を追加（ポストは選んだ言語で見せ、観光客の英語・中国語はそのままと決定、開いたポストの「日本語から翻訳 · 原文を表示」、phrase を持って setLang で書き直す仕組み、スロットの語を文の言語で埋める表、件数・相対時刻の書き方、訳 1 言語 1,025 文と画面の文言 130 キー、訳していないもの）。「表は今は空」を訂正。落とし穴 1 件。[多言語対応](i18n.md) に Y の節を追加。
- **Update**: [WebGPU への移行](webgpu-migration.md) に main の 2 回目の統合（ナビの案内パネル・多言語対応・Y のポスト・ゲーム時計 60 倍・ガラスの UV の向き）を追記。描画方式・レンズフレアの行と描画方式の表示・シェーダー作成中の読み込み表示を i18n のキーに。
- **Update**: [WebGPU への移行](webgpu-migration.md) に「色をそのまま見せるマテリアル（信号のレンズ・オービス）」を追加（ACES の逆算の手順、TSL と GLSL の ACES の係数の違い、ACES が出せない緑と黄の扱い、オービスの加算の光、ブルームでの値、検証）。落とし穴 2 件を追加。段階 B のブルームの根拠の「信号のレンズ ~0.8」を訂正し、[空・光・ブルーム・レンズフレア](sky-light-and-bloom.md) の同じ記述も訂正（実際は LED の点で 0.63〜0.8、遠くの平均で 0.25〜0.31。逆算の後は LED の点で ~1.0〜1.8）。
- **Update**: [WebGPU への移行](webgpu-migration.md) に段階 B（空・霧・ブルーム・レンズフレア・水面を TSL に、街のパスの `prepare` とフレームの読み取り、ブラウザなしの WGSL / GLSL の検証、落とし穴 4 件）を追加。[空・光・ブルーム](sky-light-and-bloom.md) を「空・光・ブルーム・レンズフレア」にし、HDR のブルームの閾値の決め方とレンズフレアの設計を追加。[川・運河・海の水面](rivers-and-water.md) に webgpu ブランチの反射を追加し、スマホでノイズも 2 オクターブにするという記述を訂正（コードはうねりだけ 2 本、ノイズは 4 オクターブのまま）。[深度フォグ](atmosphere-and-replay-data.md) に `scene.fogNode` 版を追記。
- **Update**: [WebGPU への移行](webgpu-migration.md) に段階 C（外壁・地形の水面の切り抜き・濡れた路面と街灯の光を TSL の node material に）と、ブラウザなしで WGSL を作って naga で検証する方法、TSL の落とし穴（`select` は if 文、分岐の中で初めて組まれた共有の値）を追加。[建物外壁のシェーダー](building-facade-shader.md) と [道路照明と濡れた路面](street-lighting-and-wet-roads.md) に webgpu ブランチでの入れ先・画質の切り替え・検証を追記。
- **Update**: [WebGPU への移行](webgpu-migration.md) を main（案内標識・ミラーの飾り・交差点の曲がり方・空と光とブルーム・東京駅）との統合に合わせて更新（空の環境マップを three/webgpu へ移植、光の釣り合い・天気の移り変わり・濡れは main のまま、空のシェーダーの追加・ブルーム・霧のトーンマップは段階 B へ、モジュールごとの仮の実装の一覧）。
- **Creation**: [WebGPU への移行](webgpu-migration.md) を追加（段階 A: 描画方式の設定、逆転 float 深度、1 枚の HDR ターゲットでのフレームの組み立てと街のパスの差し込み口、TSL のブラーと雨のガラス、非同期の写真、段階 B・C の残りと接点、落とし穴）。
- **Update**: [ゲーム内 SNS「Y」](social-app.md) にポストの文言と選び方を追記（文言を socialTexts.ts に分け、訳は日本語の原文をキーにした表で足す構成。日常のポスト 28 → 320 テンプレートと 25 の人物像、区・時刻・曜日・季節・明るさ・天気・気温・ランドマーク・公園・川・案内標識・バス・渋滞・近くの出来事のスロットと条件、30 件以内に繰り返さない選び方、目撃ポストの書き出し 25 → 180 文（全 26 種）と文字だけ・写真・動画、返信 22 → 157・引用 6 → 46 と種類ごとの文、日常ポストの返信、運転をほめるポスト、時計 60 倍に合わせて実時間の秒で決めた速さ、13 種の新しい絵、落とし穴 6 件）。画面はブラウザで確かめていない。
- **Creation**: [ナビの案内パネル](nav-panel.md) を追加（どの状態でも同じ大きさの 5 段、直進案内の規則と実データ 240 経路での頻度、道路名・交差点名の出どころ、速度取締機・規制速度・通学路・一時停止の通知と読み上げの間引き、現在地表示、瀬田の環八が終日通行止めになっている問題、目で確かめる場所）。
- **Update**: [交通規制と信号機](traffic-regulations.md) に、ナビが `junction=yes` の交差点名も使うようになったことと、瀬田の環八の通行止めを追記。
- **Creation**: [多言語対応（日本語・English・中文）](i18n.md) を追加（言語の決め方と保存、t() の代替の連鎖、data-i18n と bindText、boot.ts を先に読む理由、タイトル画面の言語ピッカーと 設定 ボタン、キーの足し方、訳の方針、フェーズ 1 の 147 キーとフェーズ 2 の範囲。切符は様式を日本語のまま要約を訳すと決定）。tag `i18n` を tags.yml に追加。
- **Creation**: [交差点の曲がり方（ナビと自動運転の走行軌跡と道路交通法 第34条）](turn-paths.md) を追加（第34条第1・2・4項、第35条、第35条の2 の原文と「内側」の解釈、標示「右左折の方法」の意味、`drivePath.ts` の作り方、実データ 3 地点 858 経路と自動運転 427 走行の計測、落とし穴 8 件）。
- **Creation**: [東京駅丸の内駅舎を写真と公開図面から作る](tokyo-station-blender.md) を追加（近景 7.2 万三角形への作り直し、寸法の求め方、色の計測、agy へのテクスチャ依頼書）。
- **Update**: [ランドマークのモデリングとライトアップ](landmarks-blender.md) の東京駅の高さを訂正（最高 46.1 m はフィニアル込み・除くと 34.8 m・軒高 16.7 m、PLATEAU の 18.2 m は高欄の上端）。
- **Creation**: [ミラーの飾り（ぬいぐるみ・お守り）の物理と法令](mirror-charms.md) を追加。tag `physics` を tags.yml に追加。
- **Creation**: [空・光・ブルーム](sky-light-and-bloom.md) を追加。[深度フォグ](atmosphere-and-replay-data.md) の霧の色を放射輝度として扱うように変えた点もここに記録。
- **Update**: [区画線・道路標示・道路標識](road-markings-and-signs.md) に案内標識（方面及び方向 108 系）を追加し、「案内標識は描いていない」を訂正。OSM・PLATEAU frn の網羅状況、表示地名（国土交通省一覧）、英語表記の告示、文字の大きさと設置位置、交差点名が `junction=yes` にある落とし穴を記録。
- **Update**: [交通規制と信号機](traffic-regulations.md) に、大交差点の名前が信号 node ではなく `junction=yes` の node にあることを追記。
- **Creation**: [道路照明と濡れた路面](street-lighting-and-wet-roads.md) を追加（街灯の配置規則と配置数、配光と照度の計算値、濡れ・水たまり・波紋・乾き方、雨の夜の筋、画質「雨の路面」「街灯の光」との対応、計測できなかったフレーム時間、未確認の数値）。
- **Creation**: [ナビのテレビ（走行中映像制限と道路交通法 第71条第5号の5）](navi-tv.md) を追加（第71条第5号の5・第118条第1項第4号・第117条の4第1項第2号、警察庁の「2 秒」、自工会ガイドライン 3.0 の走行中映像禁止、架空の 3 チャンネル、車内スピーカーの位置と読み上げ。パーキングブレーキ信号線の仕組みは未確認）。
- **Creation**: [建物外壁のシェーダー](building-facade-shader.md) を追加（夜の窓の点灯割合・色温度・interior mapping・ガラス・接地・雨筋、画質「夜の窓」との対応、計測できなかった負荷）。
- **Update**: [Blender CLI での車内（運転席）モデリング](cockpit-blender.md) の寸法の根拠を訂正（目が席の 0.17 m 後ろ・ハンドルがペダルから 0.36 m で、人の寸法に合っていなかった）。SAM・UMTRI の実測重心・UN R125・AIST 1991-92 で席・ペダル・ハンドル・DriverEye を置き直し、5/50/95 パーセンタイルの人を座らせた結果を追記。[Blender CLI でのモデリング](car-model-blender.md) に実車の諸元との比較と、カウル・ドアミラー・ワイパー材質の修正を追記。中央の画面の下 15% がダッシュに隠れた誤りを訂正（z 0.585 → 0.495）。
- **Creation**: [川・運河・海の水面](rivers-and-water.md) を追加。tag `water` を tags.yml に追加。[データ・ソフトウェアの利用条件](licensing-decisions.md) に東京都水防災総合情報システム・気象庁潮位表と水文水質データベースを使わなかった理由、[地形・ジオイド・浮動原点](terrain-and-geoid.md) に水面での地形の扱い、[地理院ベクトルタイルの道路](gsi-vector-roads.md) に橋の判定とタイルの共有を追記。

- **Creation**: [交通切符の様式と実物デザイン再現](ticket-forms.md) を追加。
- **Creation**: [オービス（速度違反自動取締装置）と予告看板](orbis.md) を追加。
- **Creation**: [空間音響（音源の位置・車内の遮音・ドップラー効果）](spatial-audio.md) を追加。tag `audio` を tags.yml に追加。
- **Creation**: [アセット台帳（assets/manifest.yml）](asset-manifest.md) を追加。tag `assets` を tags.yml に追加。
- **Creation**: [深度フォグ（大気の減衰）と違反の再現データ](atmosphere-and-replay-data.md) を追加。
- **Creation**: [違反を撮影する通行人とスマートフォン](witness-phones.md) を追加。

## 2026-10-04

- **Creation**: [警察車両のモデリング](police-vehicles-blender.md) を追加。
- **Creation**: [大型車・二輪のモデリング](large-vehicles-blender.md) を追加。
- **Creation**: [Blender CLI での路上キャラクター](street-characters-blender.md) を追加。
- **Creation**: [Blender CLI での車内（運転席）モデリング](cockpit-blender.md) を追加。
- **Creation**: [ランドマークのモデリングとライトアップ](landmarks-blender.md) を追加。
- **Update**: [道路交通法の点数・反則金](road-traffic-law.md) に検挙のモデル（現認・オービス・事故、行政処分は後日の出頭、停止命令違反と第119条第1項第13号、ながら運転）を追記。
- **Update**: [交通規制と信号機](traffic-regulations.md) の通行禁止の読み方を訂正（コード 1 は歩行者用道路、通行止めはコード 4、首都高の自動車専用は捨てる）。
- **Update**: [交通規制と信号機](traffic-regulations.md) に進行方向別通行区分を追記（JARTIC 58 には車線ごとの方向が無い、OSM turn:lanes の件数、仮定のパターン）。
- **Update**: [交通規制と信号機](traffic-regulations.md) に、規制の時間・曜日・除外と通行禁止の取り込み漏れの訂正を追記。
- **Creation**: [歩道と歩道橋のデータ](sidewalks-and-footbridges.md) を追加。
- **Update**: [地理院ベクトルタイルの道路](gsi-vector-roads.md) の ftCode 2221 の誤り（道路縁 庭園路を道路構成線としていた）を訂正。
- **Update**: [区画線・道路標示・道路標識](road-markings-and-signs.md) に交差点内の標識・車線の落とし穴、[地形・ジオイド・浮動原点](terrain-and-geoid.md) に DEM の凸凹の計測とメディアン処理を追記。
- **Update**: [道路交通法の点数・反則金](road-traffic-law.md) に放置駐車の取り締まりと 4 種の違反、[交通規制と信号機](traffic-regulations.md) に区間規制の時間帯と違反判定を追記。
- **Creation**: [区画線・道路標示・道路標識](road-markings-and-signs.md) を追加。
- **Update**: [Blender CLI でのモデリング](car-model-blender.md) に標識・歩行者と 2 回目の agy 委譲、[PLATEAU 建物](plateau-buildings.md) に外壁テクスチャ、[地形・ジオイド・浮動原点](terrain-and-geoid.md) に降車中の車、[交通規制と信号機](traffic-regulations.md) に追加の種別を追記。
- **Creation**: [Blender CLI での車のモデリング](car-model-blender.md) を追加。
- **Creation**: [交通規制（JARTIC）と信号機（OSM）](traffic-regulations.md) を追加。
- **Update**: [地理院ベクトルタイルの道路](gsi-vector-roads.md) に JARTIC 取り込み済みの追記、[道路交通法の点数・反則金](road-traffic-law.md) に一時不停止・通行禁止違反、[データ・ソフトウェアの利用条件](licensing-decisions.md) に JARTIC・OSM を追加。
- **Creation**: 初版。開発初日の調査・実装で得た知見を 9 文書にまとめた。
