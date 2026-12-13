---
type: Reference
title: 都営バスを時刻表とリアルタイムで走らせる（バス時計・台帳・リアルタイムの結合）
description: 都営バスの PR B〜G をまとめる文書（A〜G の最終状態は末尾の節）。2026-12-05 の fix/bus-stop-queue：扉を開けて止まっている間のバス（始発の最大 120 s の待ち・停車・終点の 20 s）を TrafficAI の後ろの車が「左端で止まった自転車」と同じく kerbPass で抜く（CarPilot.standingRider、扉を閉める・右合図の間は旗を下ろす、余地の無い片側 1 車線では今までどおり待つ。寄せが 2 m を超える抜き＝対面 7.5 m の中央越えと車線の中に止まったバスの横は抜かず待つ STANDING_PASS_MAX_SHIFT_M：抜いた車が停留所の先の列で look の帯 2.2 m の外に残り、バスと後ろの車が重なったレビューの指摘）、寄せきる前に止まったバスを後ろの車が通り抜けた不具合（laneSpot が言った寄せの分だけ戻し look の 2.2 m の外に置いた）を体の遅れ（shiftLag）を引いて直した、旗が下りた時に横にいた車がバスの前の角へ戻った不具合（この PR の中で掃引して見つけた）を抱えている車にだけバスを残して直した（ridersNow）、2 回目のレビューで 2 台目の都営バスが止まっているバスを抜きながら 24〜36 m 先の自分の停留所へ寄せて重なった不具合（−1.682 m）を、都営バスは旗の立ったバスを量らず main と同じく後ろで待つ形で直した（isBusBehindBus）、3 回目のレビューでバスを抜くために右へ出る車（決定の寄せ 1.04〜1.39 m）が右横・右後ろの自車に入った不具合（対面 14 m で −0.54〜−1.21 m）を、体が出きる前に右横（向きを問わない）と 25 m 後ろまでの来る車（交通の車・自車・ロボタクシー）を見て、出た先の車体 + 0.5 m の内にいれば後ろに付き、体のある所で寄せを止める形で直した（isRightClear、第26条の2第2項、自転車の isRearClear と同じ考え。自車がずっと横にいた車はバスの後ろで止まり、待ちの間は抜けない）、4 回目のレビューで、抜く先がふさがっていても抜き始めてバスの横で止まり、バスと列が動かなくなる不具合（300 s で 32 回中 24 回）と、寄せが体より先に戻って look の帯から止まっている自車が外れ重なる不具合（−0.06〜−0.60 m）を、止まっている車・自車・ロボタクシーがバスを抜けて止まる所まで（寄せた線から 2.2 m）とその 35 m 先（線の上の車体より右）にいれば後ろに付く（isWayOutBlocked）、横で掴んでいる車がいる間はバスが出ない（isCarBeside）、look の帯を体が姿勢より右に出ている分だけ右へ広げる形で直した（遅れて塞がれた車の這う間隔・後ろの判定の相対速度・列の車の体の出・曲がった道は記録だけ）、5 回目のレビューで、その広げが右折する大型車（弧の無い車道 7.5 m どうしで中心が曲がりの内側を通る）と自転車を抜いて戻る車を、止まっている対向の車の前で止めたままにする不具合（右折の大型 44 回中 24 回・自転車の後 2,730 回中 52 回、main 0）を、rider のために右へ出た車が体を戻すまで・曲がる弧の外・向かってくる相手を除いてだけ広げる形で直し（outForRider、角の探針 792 回は main と全行同じ）、90 s で見切った時は横の車が掴みを外してバスを前の車にする・横の車が全部止まっている間だけ 90 s を数える nit も直した、テストと掃引と外すと落ちる規則（2 回目のレビューで守られていなかった 3 つにテストを足した）、始発の列が残る対面の道幅の境、90 s の見切りの後の測った表と帰属と第三の案の訂正、左折の先の標柱の範囲を 6〜24 m に訂正し最小の直し（案 C）を記録。PR G（chore/transit-cleanup）は後片付け：都営の系統が載る街路に汎用の bus を湧かせない配線（src/transit/routeCover.ts、shape の辺を 50 m 格子に入れ街路の 1/4・1/2・3/4 点が 12 m 以内、Transit.carriesRoute を main.ts で TrafficAI.noGenericBus に、乱数の列は不変、銀座四丁目で街路 2,008 本中 322 本）、busstops.json と読み込みと出典の行（バス停情報）の削除、交通の車の方向指示器の発光を 0 に、左折の先 6〜24 m（2026-12-05 訂正）の標柱は試した直しで曲がった先の振れの中に止まったので戻して記録、始発の列（2026-12-05 に直した）と 90 s の見切りは直さない理由。PR B〜F は B（feat/transit-schedule）・E（feat/transit-buses）・F（feat/transit-bus-stops）の分。PR F は停留所での停車：左への寄せ（車道端から 0.35 m、0〜3 m、35〜12 m 手前で寄せ発進後 25 m で戻す、shiftAt）、寄せたバスを後続車が同じ線で待つ look() の直し（traffic-ai.ts laneSpot、寄せの大きさで分けない。2026-12-05 から扉を開けて止まっている間は余地があれば抜く）、扉（停車 0.5 s 後から 1.5 s で開く）と合図（左は寄せる 3 s 前から・右は発進の 3 s 前から 1.5 Hz、第53条第1項・施行令第21条）、早いときの時間調整（最大 60 s）、始発で扉を開けて待つ・終点で 20 s 停車・終点の列（前のバスの後ろで止まったら 10 s でその場で停車）、第31条の2 の発進の保護（右後方 30 m・3 s 以内の自車を待つ）、transit_bus_stop を発車時に出し欄を足したこと、条文と e-Gov の取得日。PR B は src/transit/ の純関数として、暦（calendar.ts）、時刻表から決まる位置（schedule.ts）、バス時計（busClock.ts）、ODPT リアルタイムの結合（live.ts）、台帳（ledger.ts、tripIndex.ts）。実時刻では恒等で 60 倍では 1 倍で進み時の切り替わりで跳ぶバス時計、跳びの見つけ方、1 対 1 の付け替えと 300 m の出現抑止、分が変わる停留所を節にする補間、速すぎる 2 区間では基準位置を出さないこと、結合の 3 段と標柱の対、実データ 2 回での結合率（98.3 %・97.4 %）、出所の切り替えと 4 つのログ。PR E は近くの便を TrafficAI の車（bus.glb）として道路で走らせる配線。transit.ts の書き直し、操縦役 BusPilot（照合器で道を選ぶ鎖、同じ鍵への再訪を見失いとする、グラフの差し替えで trackM から付け直す、ゴムひも、前扉を標柱に合わせる haltAhead の式）、出現と退場（外れたバスも数える上限、300 m の先読み、置き直し、レビューで直した同じ便の出し入れの直し。外れた便を 60 s 出さない・出す半径 450 m と見えないバスの退場 500 m（一度 350 m にして正面から来るバスが見えなくなった誤りの訂正つき）・道が終わったバスは止まってから外す）、速すぎる区間では基準なしで走ること、出所の切り替えでの付け替え、traffic=full でも出すこと、8 つのログ、テスト、ヘッドレスの検査（just check-transit-buses）と銀座四丁目の負荷。照合器そのものは transit-route-match.md。2026-12-05 訂正、左折の後の振れ（pre_existing）は fix/traffic-turn-arcs で直した（曲がる弧、src/world/trafficTurn.ts、作り物の 14 m の角でバス 3.69 → 0 m、詳しくは turn-paths.md「交通の車（TrafficAI）の曲がり方」）。2026-12-05 追記（feat/traffic-heavy-routes）、狭い道の左折に残る悪化の根（汎用のバス・トラックが幅員 2.5・4.3 m の道を選べたこと）を直した。汎用の大型車は街路では幅員 9 m 以上の出口から選び（先の道が無い切れ端は除いてから）、悪化 23 件のうち 22 件は汎用交通からは届かない（到達の探索で確かめた）。残るのは BusPilot の実の路線・先へ続く 9 m 以上の出口が無い所・10t の車道 7.5 m どうし 1 件（詳しくは turn-paths.md「大型車の道の選び方」）。
tags: [roads, opendata, testing, logging, traffic-law]
status: draft
stale_after: 2027-02-01T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-04T20:50:00Z }
verified:
  - { by: process:check-transit-buses, at: 2026-12-06T10:25:00Z }
  - { by: process:check-all, at: 2026-12-06T10:17:00Z }
  - { by: claude-opus-5-5/probe-bus-stop-queue-6, at: 2026-12-06T10:15:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-06T10:12:00Z }
  - { by: process:check-all, at: 2026-12-06T08:38:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-06T08:34:00Z }
  - { by: process:check-bicycles, at: 2026-12-06T08:27:00Z }
  - { by: process:check-transit-buses, at: 2026-12-06T08:17:00Z }
  - { by: process:check-all, at: 2026-12-06T07:59:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-06T07:56:00Z }
  - { by: claude-opus-5-5/probe-bus-stop-queue-5, at: 2026-12-06T07:53:00Z }
  - { by: process:tsc, at: 2026-12-06T08:00:00Z }
  - { by: claude/review-bus-stop-queue-4, at: 2026-12-06T06:40:00Z }
  - { by: process:vitest, at: 2026-12-06T06:08:00Z }
  - { by: process:check-all, at: 2026-12-06T06:03:00Z }
  - { by: process:check-bicycles, at: 2026-12-06T05:57:00Z }
  - { by: process:check-transit-buses, at: 2026-12-06T05:46:00Z }
  - { by: process:vitest, at: 2026-12-06T05:38:00Z }
  - { by: process:tsc, at: 2026-12-06T05:37:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-06T05:33:00Z }
  - { by: claude/review-bus-stop-queue-3, at: 2026-12-06T04:19:00Z }
  - { by: process:check-transit-buses, at: 2026-12-06T03:31:00Z }
  - { by: process:vitest, at: 2026-12-06T03:23:00Z }
  - { by: process:tsc, at: 2026-12-06T03:22:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-06T03:20:00Z }
  - { by: claude/review-bus-stop-queue-2, at: 2026-12-06T02:45:00Z }
  - { by: process:check-transit-buses, at: 2026-12-05T10:09:00Z }
  - { by: process:vitest, at: 2026-12-05T09:57:00Z }
  - { by: process:tsc, at: 2026-12-05T09:50:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-05T09:45:00Z }
  - { by: claude/review-bus-stop-queue, at: 2026-12-05T09:15:00Z }
  - { by: process:vitest, at: 2026-12-05T08:15:00Z }
  - { by: process:tsc, at: 2026-12-05T08:15:00Z }
  - { by: process:check-bicycles, at: 2026-12-05T08:20:00Z }
  - { by: process:check-transit-buses, at: 2026-12-05T06:49:00Z }
  - { by: claude-opus-5-5/mutation-bus-stop-queue, at: 2026-12-05T08:05:00Z }
  - { by: claude/triage-bus-stops, at: 2026-12-05T05:00:00Z }
  - { by: process:check-transit-buses, at: 2026-12-05T09:04:00Z }
  - { by: process:check-transit-buses, at: 2026-12-05T06:01:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T23:07:00Z }
  - { by: process:vitest, at: 2026-12-04T23:20:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T20:53:00Z }
  - { by: claude-fable/review-transit-cleanup, at: 2026-12-04T20:40:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T20:15:00Z }
  - { by: process:vitest, at: 2026-12-04T20:10:00Z }
  - { by: process:tsc, at: 2026-12-04T20:10:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T19:20:00Z }
  - { by: claude-fable/review-transit-bus-stops, at: 2026-12-04T19:00:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:41:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:30:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T18:21:00Z }
  - { by: process:vitest, at: 2026-12-04T18:15:00Z }
  - { by: process:tsc, at: 2026-12-04T18:15:00Z }
  - { by: process:curl, at: 2026-12-04T17:50:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T17:35:00Z }
  - { by: claude-fable/review-transit-buses, at: 2026-12-04T17:00:00Z }
  - { by: process:check-transit-buses, at: 2026-12-04T16:10:00Z }
  - { by: process:measure-perf, at: 2026-12-04T15:58:00Z }
  - { by: process:vitest, at: 2026-12-04T16:30:00Z }
  - { by: process:tsc, at: 2026-12-04T16:30:00Z }
  - { by: process:vitest, at: 2026-12-04T01:35:00Z }
  - { by: claude-fable, at: 2026-12-04T01:20:00Z }
  - { by: process:vitest, at: 2026-12-04T00:50:00Z }
  - { by: process:tsc, at: 2026-12-04T00:45:00Z }
  - { by: process:curl, at: 2026-12-04T00:49:00Z }
sources:
  - id: triage
    resource: triage の判定（.qa/realism-design/triage-verdicts.md の bus-stops・player-contact、リポジトリの外）と調査役・判定役の報告の全文（同じ所の triage-journal.jsonl）。判定役が origin/main 76fa9eb を scratchpad に写した複製で走らせた使い捨ての探針の記録（judge-bus-run*.log・judge-bus-*.diff、リポジトリに残していない）。数字はすべて判定役の再実行の値
    title: 停留所のバスと自車の接触の triage（2026-12-05）
    author: claude（triage の調査役・判定役）
  - id: code-q
    resource: src/world/traffic-ai.ts（CarPilot.standingRider・AiCar.shiftLag・lagOf・laneSpot・riderOf・ridersNow・isHeldBy・STAY_BEHIND・STANDING_PASS_MAX_SHIFT_M・riderSights の isBusBehindBus・weighRider の isMovingOut・isBlockedRight（寄せを体の所へ）と isRightClear・riderSights の掴んだまま這う車の isBlockedBeside と weighRider の読み）、src/world/trafficKerb.ts（OUT_TOLERANCE）、src/transit/pilot.ts（BusPilot.standingRider）、src/logEvents.ts（traffic_kerb_pass・traffic_kerb_follow の説明）
    title: fix/bus-stop-queue のコード
    author: claude-opus-5-5
  - id: tests-q
    resource: tests/transitBusStops.test.ts（停車中のバスの後ろの車 3 件、寄せきる前に止まったバス 3 件、始発で待つバス 4 + 5 件と列の最後尾 12 件、発車の時刻の掃引 183 件と 61 件と 2 台のバスの 16 件、2 台目のバス 1 件、右横・右後ろの車 31 件。ファイル全体で 341 件）と、1 つずつ規則を外して落ちることを確かめた回（2026-12-05 と 2026-12-06、scratchpad の mutate.py。2 回目のレビューの直しの後の 310 件で 16 の規則を全部やり直した。3 回目のレビューの直しの 18 の変異は足した 31 件で、1 つはファイル全体の 341 件で）
    title: fix/bus-stop-queue のテスト
    author: claude-opus-5-5
  - id: qa-q
    resource: scripts/qa/transit-buses.ts を 2026-12-05 15:42〜15:49 JST にこの作業木の開発サーバー（vite、port 5720）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: fix/bus-stop-queue のヘッドレス
    author: claude-opus-5-5
  - id: review-q
    resource: この PR のレビュー（2026-12-05、調整役経由）。判定はマージ不可で、重要な指摘 1 件（寄せが look の帯を超える抜きでの重なり、測った表と直しの案）と nit 6 件（shiftLag の形の遅れ、判定の (b) のテスト、乱数の言い過ぎ、余分な単位、車線の中に止まったバスの後ろの列、銀座四丁目のヘッドレスの列）。値はレビューが作業木を scratchpad に写した複製で走らせた使い捨ての探針（リポジトリに残していない）
    title: fix/bus-stop-queue のレビュー
    author: claude（レビュー役）
  - id: probe-q2
    resource: 使い捨ての探針（scratchpad、リポジトリに残していない）。レビューの探針（列の最後尾の 126 回・車 1〜2 台の 60 回・走っている便を標柱の手前に置く 60 回）を直した後のコードの複製で走らせ直したものと、始発で待つバスの 12 の道 × 3 種の車 × 列の最後尾なし・24・40 m の 108 回を STANDING_PASS_MAX_SHIFT_M の有無で走らせた比較（2026-12-05）
    title: 寄せの上限の直しの探針（2026-12-05）
    author: claude-opus-5-5
  - id: review-q2
    resource: この PR の 2 回目のレビュー（2026-12-06、調整役経由）。判定はマージ不可で、重要な指摘 1 件（2 台目の都営バスの重なり、273 回の探針と network.json の標柱の組の数え上げと直しの案）と nit 5 件（isHeldBy の latch・lagOf の isPlaced・上限 2 m の値を守るテストが無い、始発の列が残る道幅の境、コミットメッセージの言い過ぎ）。値はレビューが作業木を scratchpad に写した複製で走らせた使い捨ての探針（リポジトリに残していない）
    title: fix/bus-stop-queue の 2 回目のレビュー
    author: claude（レビュー役）
  - id: probe-q3
    resource: 使い捨ての探針（scratchpad、リポジトリに残していない、2026-12-06）。レビューの 2 台目のバスの 273 回をこの作業木で走らせ直したもの、対面の片側 2 車線の車道 10〜10.25 m で抜く寄せ（traffic_kerb_pass の shiftM）を上限 2・2.3・なしで測ったもの、止まったバス 2 台を対面 10.25 m・はみ出し禁止で同時に発車させる 324 回を isHeldBy の latch の有無で比べたもの
    title: 2 回目のレビューの直しの探針（2026-12-06）
    author: claude-opus-5-5
  - id: review-q3
    resource: この PR の 3 回目のレビュー（2026-12-06、調整役経由。.qa/realism-design/bus-stop-queue-journal.jsonl の review3、リポジトリの外）。判定はマージ不可で、重要な指摘 2 件（origin/main との knowledge の衝突、バスを抜くために右へ出る車が右横・右後ろの自車に入る。探針の値と直しの案）と nit（実プレイで止まっているバスを量った行が無い、止まったバスの近くの性能、main.ts の行番号、firstStopRun の placeCar の向き、logEvents の説明、2 本目のコミットの切り出し）。値はレビューが作業木を scratchpad に写した複製で走らせた使い捨ての探針（リポジトリに残していない）
    title: fix/bus-stop-queue の 3 回目のレビュー
    author: claude（レビュー役）
  - id: probe-q4
    resource: 使い捨ての探針（scratchpad の probe-before.jsonl・probe-after.jsonl・probe3*.jsonl・probe4.jsonl・probe5.jsonl、リポジトリに残していない、2026-12-06）。tests/transitBusStops.test.ts の sideRun で、自車を交通の線の 2.4・2.8・3.2・3.6 m 右・車の中心の 2〜4 m 後ろに保つ 36 回を直す前と後で、後ろから +3 m/s で来る自車 18 回を直す前と後で、1 台目が抜けた後に 2 台目が来る 144 回を直しの初めの版と各段の直しで、+3・5・7 m/s × 4・8・12 m 後ろ × バスの 44〜56 m 手前の 108 回と決定の寄せ（traffic_kerb_pass の shiftM）とひとりのときの体の軌跡を最後の版で走らせたもの
    title: 右横・右後ろの車の探針（2026-12-06）
    author: claude-opus-5-5
  - id: qa-q4
    resource: scripts/qa/transit-buses.ts と scripts/qa/bicycles.ts を 2026-12-06 13:53〜14:57 JST に 2 回ずつ（isRightClear の初めの版と最後の版）、rebase した作業木の開発サーバー（vite、port 5720）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json・.qa/bicycles と .qa/logs のセッション（リポジトリの外）。kerb の行は scratchpad の kerb-evidence.py で数えた
    title: fix/bus-stop-queue のヘッドレス（3 回目のレビューの直しと rebase の後）
    author: claude-opus-5-5
  - id: review-q4
    resource: この PR の 4 回目のレビュー（2026-12-06、調整役経由。.qa/realism-design/bus-stop-queue-journal.jsonl に続く 4 回目の結果、リポジトリの外）。判定はマージ不可で、重要な指摘 2 件（抜く先の道がふさがっていても抜き始めて車がバスの横で止まる、止まっている自車に look の帯の外から交通の車が入る。探針の値と直し方とテスト）と nit 6 件（40 m 後ろから来る自車の 2 行、後ろの判定の相対速度、遅れて塞がれた車の這う間隔、足したテストの配置、列の車の体の出、曲がった道）。レビュー役の探針は scratchpad の rv4/（head・base・prev の複製と zzR4.test.ts、出力 rv4/out/）
    title: fix/bus-stop-queue の 4 回目のレビュー
    author: claude（レビュー役）
  - id: review-q6
    resource: この PR の 6 回目のレビュー（2026-12-06、調整役経由。.qa/realism-design/bus-stop-queue-journal.jsonl の最後の行、リポジトリの外）。判定はマージ可、重要な指摘 0。nit は check-bicycles の昼の段の回数と 3 つの失敗の中身、止まっているバスを抜いた直後の左折の角の止まり（busCorner）、向かってくる相手の例外の払い（oncLate）、rebase と main.ts の行番号、ロボタクシーの向き、8 の 2 だけを効かせる配置が無いこと。レビュー役の探針は scratchpad の r7/（head・base の複製と zzR7a.test.ts、出力 r7/out/）
    title: fix/bus-stop-queue の 6 回目のレビュー
    author: claude-fable（レビュー役）
  - id: probe-q5
    resource: 使い捨ての探針（scratchpad の fx5/、リポジトリに残していない、2026-12-06）。レビュー役の zzR4.test.ts をそのまま（forever・after・after2・parked2・stream・depart2・ahead・close・fine）と、足した zzF5.test.ts（late：掴んだ後に止まる自車 288 回、past・past2：バスの先に止まる自車 210 回と流れつき 180 回、back：ひとりで抜いた車の体が線へ戻る所）を、直す前（fx5/pre）・直した後（fx5/work）・main（fx5/base）と、規則を 1 つずつ外した複製（fx5/mut-*、レビューの案の形の fx5/rev）で走らせた。出力は fx5/out/*.jsonl
    title: 止まっている自車とバスの探針（2026-12-06）
    author: claude-opus-5-5
  - id: qa-q5
    resource: scripts/qa/transit-buses.ts と scripts/qa/bicycles.ts を 2026-12-06 17:09〜17:27 JST に、この作業木の開発サーバー（vite、port 5722）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json・.qa/bicycles/result.json と .qa/logs のセッション（リポジトリの外。写しは scratchpad の fx5/qa/）。kerb の行は scratchpad の fx5/kerb_lines.py で数えた
    title: fix/bus-stop-queue のヘッドレス（4 回目のレビューの直しの後）
    author: claude-opus-5-5
  - id: qa-q3
    resource: scripts/qa/transit-buses.ts を 2026-12-06 12:24〜12:31 JST にこの作業木の開発サーバー（vite、port 5720）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json と .qa/logs の 3 セッション（リポジトリの外）
    title: fix/bus-stop-queue のヘッドレス（2 回目のレビューの直しの後）
    author: claude-opus-5-5
  - id: qa-q2
    resource: scripts/qa/transit-buses.ts を 2026-12-05 18:37〜19:09 JST にこの作業木の開発サーバー（vite、port 5720）で 3 回、直す前の複製（scratchpad、port 5721）で 1 回、ヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json と .qa/logs（リポジトリの外）、視界の判定を標本にした使い捨ての探針
    title: fix/bus-stop-queue のヘッドレス（レビューの直しの後）
    author: claude-opus-5-5
  - id: probe-q
    resource: 使い捨ての探針（scratchpad、リポジトリに残していない）。始発で待つバスに 6 s ごとに 1 台を後ろから来させ、発車の時刻を 30〜36 s で 0.1 s 刻み、一方通行の片側 2・3 車線と対面の 7.5・14・10.25（はみ出し禁止）・11.75（はみ出し禁止）・6 m の 7 つの道 × 交通のセダン・操縦役つきの乗用車（4.6 × 1.8 m）・大型（8 × 2.49 m）で、箱どうしの分離軸の離隔の最小を測った（ridersNow を入れる前と後）
    title: 停留所のバスの横を抜く車の掃引（2026-12-05）
    author: claude-opus-5-5
  - id: turn-arcs
    resource: fix/traffic-turn-arcs の src/world/trafficTurn.ts・src/world/traffic-ai.ts（planTurn・turnFrame・ahead・pose・cornerSpeed）・tests/trafficTurnArc.test.ts（19 件。直す前の traffic-ai.ts で 13 件が落ちる）と、銀座四丁目の周り 3×3 z16 タイルの実のグラフで両方向通行どうしの 75〜135° の左折 52 か所を直す前後で走らせた使い捨てのテスト（2026-12-05、リポジトリに残していない）
    title: 曲がる弧の直し（turn-paths.md「交通の車（TrafficAI）の曲がり方」）
    author: claude-opus-5-5
  - id: heavy-routes
    resource: feat/traffic-heavy-routes の src/world/traffic-ai.ts（upcoming）・src/world/trafficVolume.ts（isHeavyKind）・tests/trafficRoute.test.ts と、銀座四丁目の実のグラフでの道選びの歩き（turn-paths.md「大型車の道の選び方」の計測）
    title: 大型車の道の選び方（turn-paths.md「大型車の道の選び方（根の直し）」）
    author: claude-opus-5-5
  - id: design-g
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.3（汎用 bus の区間除外）・§3.7・§5 と、末尾の「PR F のレビューからの申し送り」（再レビューの左折の先の標柱・90 s の見切り）
    title: 設計書（PR G）
    author: claude-fable
  - id: code-g
    resource: src/transit/routeCover.ts（新）、src/world/transit.ts（carriesRoute・coverFor・rebuildCover、コンストラクタ）、src/main.ts（noGenericBus の 1 行と busstops.json の読み込みの削除）、src/game/vehicleModels.ts（方向指示器）、src/logEvents.ts の transit_route_cover、scripts/fetch-data.ts・src/data/schema.ts・src/game/credits.ts・src/i18n・README の削除、scripts/qa/transit-buses.ts
    title: PR G のコード
    author: claude-opus-5-5
  - id: tests-g
    resource: tests/transitRouteCover.test.ts（7 件）、tests/transitBusStops.test.ts の「a stop just before a left turn」（2 件）、tests/log.test.ts の見本。左折の先の標柱の直しは同じ作り物の角で試し、直しとそのテストは戻した（結果は本文）
    title: PR G のテスト
    author: claude-opus-5-5
  - id: perf-g
    resource: 使い捨てのスクリプト（scratchpad、リポジトリに残していない）で routeCover を同梱の 686 shape と銀座四丁目を中心にした 1.5 km 四方の碁盤の街路に 30 回・200 回掛けた計時（Node 24、M2 Max、ロードアベレージ 3 前後）
    title: 覆いの計時（Node）
    author: claude-opus-5-5
  - id: review-g
    resource: Fable の PR G のレビュー（2026-12-05、調整役経由）。作り物の 90° の角（車道 7.5・14・20.5 m、1 台ずつ）と銀座の実のグラフで左折の後の振れを測った結果、原因の読み（traffic-ai.ts drive の目標点、5b4b75e）、頻度の見積もり、73507-1 の輪
    title: PR G のレビュー
    author: claude-fable
  - id: qa-g
    resource: scripts/qa/transit-buses.ts を 2026-12-05 05:10〜JST にこの作業木の開発サーバー（vite、port 5291）とヘッドレス Chrome（M2 Max）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR G のヘッドレス
    author: claude-opus-5-5
  - id: design-f
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.5 停留所での停車・§3.6・§4、末尾の「PR D のレビューからの申し送り」「PR E のレビューからの申し送り」と、自転車の設計書（.qa/realism-design/bicycles-strollers.md）の §3.3 PR T1
    title: 設計書（PR F）
    author: claude-fable
  - id: code-f
    resource: src/transit/busStop.ts・busBody.ts（新）、src/transit/pilot.ts（停留所の段）、src/world/traffic-ai.ts の look() と laneSpot、src/world/transit.ts（扉と合図・自車・busAhead）、src/main.ts の transit.update の 1 行、src/logEvents.ts の transit_bus_stop、scripts/qa/transit-buses.ts
    title: PR F のコード
    author: claude-opus-5-5
  - id: tests-f
    resource: tests/transitBusStops.test.ts（23 件）、tests/trafficRearGap.test.ts（寄せ 2.1・2.3・3 m の 3 件）、tests/gameClock.test.ts の WORLD_FILES、tests/log.test.ts の見本
    title: PR F のテスト
    author: claude-opus-5-5
  - id: qa-f
    resource: scripts/qa/transit-buses.ts を 2026-12-05 JST に開発サーバー（vite、この作業木）とヘッドレス Chrome（M2 Max、ほかの担当の計測と同じ機械）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR F のヘッドレス
    author: claude-opus-5-5
  - id: egov
    resource: e-Gov 法令 API（https://laws.e-gov.go.jp/api/1/articles;lawNum=昭和三十五年法律第百五号;article=…）で 2026-12-05 に第31条の2・第53条を読んだ。第44条・第47条・施行令第21条は設計書の引用（e-Gov、2026-12-03）
    title: 道路交通法の条文
    author: e-Gov 法令検索（デジタル庁）
  - id: design-e
    resource: 設計書（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外）の §3.2 近くのバスの動かし方・§3.4 描画と負荷・§3.5 停留所での停車・§3.6、末尾の「利用者の決定」「PR A で分かった設計との差」「PR D のレビューからの申し送り」「PR B のレビューからの申し送り」「PR C のレビューを受けた決定」「PR C の再レビューからの申し送り」
    title: 設計書（PR E）
    author: claude-fable
  - id: code-e
    resource: src/world/transit.ts（書き直し）、src/transit/pilot.ts・fleet.ts（新）、src/main.ts の 4 か所、src/logEvents.ts の transit_* 8 件、scripts/qa/perf.mjs の --start と transitShown
    title: PR E のコード
    author: claude-opus-5-5
  - id: tests-e
    resource: tests/transitPilot.test.ts（23 件）・transitChurn.test.ts（2 件）・transitAhead.test.ts（2 件）、tests/gameClock.test.ts（WALL_READS から transit.ts を外し、pilot.ts・fleet.ts を WORLD_FILES に）、tests/log.test.ts の 8 件の見本
    title: PR E のテスト
    author: claude-opus-5-5
  - id: qa-e
    resource: scripts/qa/transit-buses.ts を 2026-12-05 00:40〜JST に開発サーバー（vite、この作業木）とヘッドレス Chrome（M2 Max、ほかの担当の計測と同じ機械）で走らせた結果 .qa/transit-buses/result.json（リポジトリの外）
    title: PR E のヘッドレス
    author: claude-opus-5-5
  - id: perf-e
    resource: just measure-perf を銀座四丁目（--start 35.6717,139.7650、?traffic=full、昼晴れ・夜雨 各 20 s × 3 回、暖機 30 s）で、origin/main d880257 の src と PR E の src それぞれに走らせた .qa/perf/*-ginza-*/report.json（リポジトリの外）
    title: 銀座四丁目の負荷
    author: claude-opus-5-5
  - id: design
    resource: 設計書「都営バスを実物に近づける（GTFS + ODPT リアルタイム）」（.qa/realism-design/toei-bus-gtfs.md、リポジトリの外、2026-12-03、設計担当 Fable）の §3.2 位置の決め方・§3.6 ログとテスト・§4 定数と、末尾の「利用者の決定」「PR A で分かった設計との差」「PR D のレビューからの申し送り」
    title: 設計書
    author: claude-fable
  - id: code
    resource: src/transit/calendar.ts・schedule.ts・busClock.ts・live.ts・ledger.ts・tripIndex.ts、src/transit/data.ts（TOO_FAST_KMH・isTooFast・SCHEDULED_MPS・haversineM・cumulativeM・tripId を scripts/toei-bus.ts から移した）、src/logEvents.ts の transit_* 4 件
    title: PR B のコード
    author: claude-opus-5-5
  - id: feed
    resource: https://api-public.odpt.org/api/v4/odpt:Bus?odpt:operator=odpt.Operator:Toei を 2026-12-04 09:29 JST（686 件、dc:date 09:28:31〜37）と 09:49 JST（652 件）に curl で取得し、使い捨てのスクリプト（scratchpad、リポジトリに残していない）で同梱の public/data/toei-bus（feed 20261204_030818）と joinLive で結合した
    title: ODPT リアルタイムの実データ 2 回
    author: 東京都交通局・公共交通オープンデータ協議会
  - id: bundled
    resource: 同梱の public/data/toei-bus（feed 20261204_030818、プロファイル 8,367・停留所間の区間 188,816）を buildTripIndex に通した集計（使い捨てのスクリプト）と tests/transitTimetable.test.ts の同梱データの 4 件
    title: 同梱データの集計
    author: claude-opus-5-5
  - id: tests
    resource: tests/transitTimetable.test.ts（23 件：暦 7、時刻表の位置 7、台帳の時刻表 5、同梱データ 4）、tests/transitClock.test.ts（14 件：バス時計 6（跳びの種類を含む）、付け替え 5（追っている便を出さないことを含む）、60 倍で 5 回の時の切り替わり 2、源の検査 1）、tests/transitLive.test.ts（16 件：ID 4、結合 8、出所 4）、tests/gameClock.test.ts の WORLD_FILES、tests/log.test.ts の 4 イベントの見本。TZ=UTC と TZ=America/Los_Angeles でも通した。同梱データの 4 件は作り直しで数が動くので、数ではなく形（ビルドと同じ区間に印が付く、長さのある区間は時間を取る、印の区間で基準位置が null、線の長さ）を見る
    title: テスト
    author: claude-opus-5-5
  - id: review
    resource: Fable のレビュー（2026-12-04、調整役経由）。マージ可・重要な指摘なしとしたうえでの修正依頼 7 件（isSpawnable が id を見ていない、付け替えの実測を書く、分秒の一周の跳びがログで区別できない、reason を enum に、haversine の重複、状態を持つ台帳の Why not、PR E への申し送り）と、同梱データの 60 倍での付け替えの実測（8 時 → 9 時に 818 台のうち保持 432・外れ 386・出現可 358、保持の誤差の中央 200〜280 m）
    title: レビュー
    author: claude-fable
  - id: hourturn
    resource: 同梱データ（feed 20261204_030818）で、2026-12-07（月）06〜21 時の各時の 10・30・50 分に基準位置のある便を全部出しているとし、1 時間 1 秒後の便へ reassign した結果（isSpawnable の id の直しの後、使い捨てのスクリプト）。バスの位置はその時刻の基準位置（追従は完全とした）
    title: 時の切り替わりでの付け替えの再現
    author: claude-opus-5-5
---

# 何をしたか

都営バスを GTFS の時刻表と ODPT のリアルタイムで走らせる一連の PR（設計書の B〜F）のうち、**PR B: 時刻と出所から「いま走っている便」と「各便の基準位置」を出す純関数**。[^design]

- 置き場所は `src/transit/`。どれも時計を読まない（`Date.now()`・`performance.now()`・引数なしの `new Date()` を使わない。時刻は引数で受け取る）。[^code]
- **配線はしていない。** main.ts・`src/world/transit.ts`・traffic-ai.ts は触っておらず、ゲームの動作は変わらない。読み込み・30 秒ごとの取得・近くのバスの操縦（`pilot.ts`）は PR E。
- この文書は PR B〜G をまとめる。経路の照合（PR C）は transit-route-match.md、TrafficAI での走らせ方は下の「PR E」、停留所での停車は「PR F」、後片付けは「PR G」の節。A〜G の最終状態は末尾の「都営バスの作業（PR A〜G）の最終状態」。

| ファイル            | 役目                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `calendar.ts`       | 運行日のサービス（calendar.txt + calendar_dates + 祝日 + 期限切れ）                                                                                                                                                                                                                                                                           |
| `schedule.ts`       | 便の各停留所の時刻と、時刻から決まる線上の位置。速すぎる区間の印                                                                                                                                                                                                                                                                              |
| `busClock.ts`       | バス時計（実時刻 / 60 倍）、日本時間の日付と時刻、跳びの判定                                                                                                                                                                                                                                                                                  |
| `live.ts`           | ODPT `odpt:Bus` の検査、ID の変換、3 段の結合、標柱の対、基準位置                                                                                                                                                                                                                                                                             |
| `tripIndex.ts`      | 同梱データを台帳向けに並べ直したもの（線の復号と距離、プロファイルの時刻、trip_id → 便、shape → パターン）                                                                                                                                                                                                                                    |
| `ledger.ts`         | 時刻表の便の一覧、出所の選択、付け替え、出現の可否、ログを書く `TransitLedger`                                                                                                                                                                                                                                                                |
| `data.ts`（移した） | `TOO_FAST_KMH`・`isTooFast`・`stretchKmh`・`SCHEDULED_MPS`・`cumulativeM`・`tripId`。ビルド（scripts/toei-bus.ts）と実行時で同じ定義を使う。`haversineM`・`EARTH_M` は `src/geo/ellipsoid.ts` の `haversineMeters`・`MEAN_EARTH_M`（同じ式・同じ半径 6,371,008.8 m）を名前を変えて出すだけにした（ゲームの他の距離・PR C の照合と同じ物差し） |

# 時計

設計書 §3.2 のとおり、時計は 3 つある。[^design]

| 時計             | 使う所                                         | 中身                                                                  |
| ---------------- | ---------------------------------------------- | --------------------------------------------------------------------- |
| バス時計         | 便の位置（台帳）                               | 下の表                                                                |
| 世界の時計 `now` | 動きの積分（PR E の操縦は TrafficAI の `dt`）  | main.ts の `now`（フレームの dt の和、[ゲームの時計](game-clock.md)） |
| 壁時計 `wall`    | 通信の間引き（30 s のポーリング、台帳の 1 Hz） | main.ts の `wall`（PR E）                                             |

バス時計（`busClockMs`）:

| モード                    | バス時計                                                                     |
| ------------------------- | ---------------------------------------------------------------------------- |
| リアル時刻                | `env.nowMs()` そのもの（このモードでは壁時計）                               |
| 朝・昼・夕方・夜（60 倍） | 「時」は `env.nowMs()` の日本時間の時、「分秒」は世界の時計の 3,600 s の剰余 |

- 60 倍で時刻表を追うと 740 km/h になる。30 分ごとに取り直すと台数が増える。間隔だけの乱数湧きは別の置き方が要る。だから 60 倍では分秒を 1 倍で進める。[^design]
- 結果として 60 倍のバス時計は 2 通りに跳ぶ: **ゲームの時が変わるたび（実時間 1 分ごと）に +1 時間**、**世界の時計の分秒が一周するたび（実時間 1 時間ごと）に −1 時間**。後者は設計書に書かれていなかったが、剰余の定義から必ず起きる。
- 日本時間は UTC+9 固定（夏時間なし）なので、日付と時刻は UTC の計算だけで出す（`jstOf`）。端末のタイムゾーンに依らない（テストを TZ=UTC と America/Los_Angeles でも通した）。[^tests]

跳びの判定（`isClockJump`）:

- モードが変わった、または「バス時計の進み − 世界の時計の進み」の絶対値が `CLOCK_JUMP_MS`（30 s）を超えたら跳び。
- これで時の切り替わり・分秒の一周・時刻プリセットの変更・翌朝（`startNextDay`）・バックグラウンドに長く置いたタブを同じ規則で拾う。
- 重いページ（1 フレーム 300 ms）では、リアル時刻のバス時計（壁時計）が 1 s 進む間に世界は 0.17 s しか進まない。1 Hz の台帳では差が 1 s 未満なので跳びにならない。30 s はその余裕と、跳びの 1 時間との間を取った仮定。

# 時刻表の位置（schedule.ts）

GTFS の stop_times は分単位で arrival = departure、同じ分の停留所が続く（[都営バス GTFS](toei-bus-gtfs.md) 落とし穴 3）。[^design]

- **分が変わる停留所を節**にし、その分の 0 秒に置く。節の間の停留所は線に沿った距離で時刻を割り振る（節の間は一定の速さ）。
- **最後の節より後の停留所**（最後の分を共有する終点側）は、節から `SCHEDULED_MPS`（3.4 m/s、表定速度の中央）で着く。同梱データで最後の区間が 0 分のプロファイルは 8,367 のうち 5、最長 294 m。始発側の 0 分は 1,945 あるが、節の間なので補間で済む。[^bundled]
- 位置は隣り合う停留所の間で線形。時刻も距離も減らないので、基準位置は戻らない。
- 便が台帳にいるのは始発の `BEFORE_START_S`（120 s）前から終点の `AFTER_END_S`（20 s）後まで。始発前は始発の位置で `waiting`、終点後は `arrived`。

## 時刻表に対して速すぎる 2 区間 — 基準位置を出さない

PR A が残した 2 区間（`toei_bus_too_fast`）は、shape と時刻表が食い違っている。[^design]

| パターン        | 区間                               | 線に沿った長さ | 標柱の直線距離 | 分  |
| --------------- | ---------------------------------- | -------------- | -------------- | --- |
| 04001-3（井96） | 2364-01 → 0004-01（13 番目の区間） | 4,467 m        | 355 m          | 2   |
| 01201-2（井98） | 0218-01 → 0217-01（最初の区間）    | 2,380 m        | 402 m          | 1   |

決めたこと:

1. **その区間では台帳の基準位置 `m` を `null` にする。** 次の停留所に着いたら基準位置が戻る。地図用の `lat`/`lon` は、その区間だけ 2 本の標柱を結ぶ直線を時刻の割合で補間する。
2. **節の時間を割り振るとき、速すぎる区間は標柱の直線距離で数える**（`stopSeconds` の `straightM`）。

なぜ:

- PR C・E のバスは shape に沿って走り（経路の照合は shape に付ける）、基準位置も shape 上の距離 m。線に沿って線形補間すると、基準位置が 4.4 km を 2 分前後で進み（線に沿って節の時間を割り振ると 89〜143 km/h）、近くのバスは追いつけない。標柱の間の直線は shape の上にないので m で表せない。
- `null` なら、近くのバスは追うべき基準位置が無いだけになる。設計書の「時の切り替わりで付け替えられなかったバス（基準なしで走り、見えなくなったら退場）」と同じ扱いで済み、新しい状態が要らない。基準位置が戻ったとき大きく離れていれば、§3.2 の「|e| > 250 かつ見えていない」で置き直される。見えている間は瞬間移動しない。
- 2 は 1 の副作用を消すため。04001-3 では 12 番目の区間（187 m）と 13 番目の区間（4,467 m）が同じ 2 分の節に入る。線に沿った距離で割り振ると 4,467 m が 120 s のうち 115 s を取り、187 m の区間が 5 s（140 km/h）になった。この区間は分で見ると速すぎないので印が付かず、基準位置が実際に 140 km/h で走っていた。直線距離（355 m）で数えると 187 m に 41 s。[^bundled]

採らなかった案:

- 区間を線形補間したまま使う: 上のとおり 89〜143 km/h。節の時間を直線距離で割り振った後は、この区間に残る時間が減って 89〜205 km/h になる（基準位置を出さないので問題にならない）。
- パターンごと使わない: 04001-3 は 40 便、01201-2 は 15 便。食い違いは 1 区間だけなので、残りの区間まで捨てる理由がない。
- 区間の時間を延ばす（4,467 m を 3.4 m/s で 22 分）: 後ろの停留所が全部 20 分遅れ、リアルタイムとも合わない。

同梱データ（feed 20261204_030818）を使い捨てのスクリプトで数えた結果:[^bundled]

- 印が付くのはこの 2 区間だけ（04001-3 は 4 プロファイルすべて、01201-2 は 2 プロファイルすべて）。
- 他の区間では、基準位置が 100 km/h を超えて進むことはない（188,816 区間のうち 60 km/h 超 210、80 km/h 超 10）。最速は 波01（04601-2・04801-2）のトンネルの 2,867 m と手前の 265 m が同じ 2 分の節に入る所で 94 km/h。分の切り捨てで節の 2 分は実際より短いことがあるので、本当は 57 km/h 程度（PR A の「分 + 1」の計算）と見ている。近くのバスは遅れ（e > 40）として制限速度で追う。

# 暦（calendar.ts）

- calendar.txt の行は、曜日の bit（日曜 0）と開始日〜終了日で当たる。calendar_dates はその日だけサービスを外し・足す。
- **calendar_dates の無い祝日は日曜のサービス**（`japaneseHolidays`、`src/time/ruleTime.ts` の `gameClock` 経由）。都営バスは祝日を日曜・休日ダイヤで走り、feed の calendar_dates は数週間先まで（feed 20261204 は 2027-02-01 まで）しかないため。calendar_dates のある祝日はそちらに従う（2027-01-11 成人の日は feed に 17 件の入れ替えがある）。
- **calendar の最後の終了日を過ぎたら**、日付の範囲を見ずに曜日だけで続け、`expired` を立てる。台帳が `transit_calendar_expired` を 1 回出す。最初の開始日より前（端末の時計が戻っているなど）も曜日だけで続けるが、警告は出さない。
- 24 時を過ぎる便（startMin が 1440 超）は前日の運行日のサービス。台帳は「今日の運行日の s 秒」と「昨日の運行日の s + 86,400 秒」の両方を引く。

# リアルタイム（live.ts）

## ID の対応 — 実データで確かめた

2026-12-04 の 2 回の取得で、設計書 §1 の対応が正しいことを確かめた（PR A の時点では未確認だった）。[^feed]

| ODPT                                              | GTFS                          | 規則                                                                                           |
| ------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `odpt.BusTimetable:Toei.To07.60101-1-65-170-0912` | trip_id `60101-1-65-170-0912` | 最後の `.` の後ろ。系統の記号（`T01`・`To07`・`Shiro61`・`Ou40Kou`）は様々なので位置で切らない |
| `odpt.BusroutePattern:Toei.To07.60101.1`          | shape_id `60101-1`            | 最後の 2 つ。前を 5 桁にゼロ埋め                                                               |
| `odpt.BusstopPole:Toei.Sakaigawa.565.4`           | stop_id `0565-04`             | 最後の 2 つ。4 桁・2 桁にゼロ埋め                                                              |

- trip_id は `-` を含む shape と service から成るので、分解せず文字列のまま `${shape}-${service}-${HHMM}` の表（`tripIndex.trips`、全サービス約 6 万便）で引く。
- レコードの項目は 18 種で、2 回とも全件にそろっていた。ただし `odpt:busTimetable` が `null` のレコードが 1 件あった（スキーマは `nullish` で受ける）。
- 終点に着いたバスは `from` と `to` が同じ標柱になる（1 件）。

## 結合の 3 段

1. `busTimetable` → 便。その便のパターンに標柱の対 `from → to` があれば採る（id = trip_id）。
2. だめなら `busroutePattern` → shape → その shape のパターン（`~2` も含む）のうち対を持つもの。プロファイルはそのパターンで便の最も多いもの（id = `bus:<owl:sameAs>`）。
3. それもだめなら捨てる。

実データの結果（同梱 feed 20261204_030818）:[^feed]

| 取得      | 件数 | 便で結合      | パターンで結合 | 捨てた      | 古い |
| --------- | ---- | ------------- | -------------- | ----------- | ---- |
| 09:29 JST | 686  | 674（98.3 %） | 1              | 11（1.6 %） | 0    |
| 09:49 JST | 652  | 635（97.4 %） | 2              | 15（2.3 %） | 0    |

- 便が引けたレコードは、2 回とも全件でそのパターンに標柱の対があった。
- 捨てたものは便も shape も同梱に無いもので、見えた 5 件はすべて梅70・梅76丙（多摩の系統。PR A が 23 区に掛からない shape として落とした）。`transit_feed_mismatch` の閾値 20 % よりずっと低い。
- 同じ時刻の時刻表の便は 705 と 660。リアルタイムの便のうち時刻表の一覧にもあったのは 641 と 585（残りは終点 + 20 s を過ぎるほど遅れている）。同じ便どうしの基準位置の差（リアルタイム − 時刻表）は中央 −290 m、p10 −1.2 km（遅れの分だけ後ろ）。

## 標柱の対と基準位置

- 同じ標柱を 2 回通るパターンがあるので（同梱で 29 便）、`from` と `to` が隣り合う所を探す（`stopsBetween`）。候補が複数あれば、便の始発からの時刻が `fromBusstopPoleTime` に最も近い所。`from = to`（終点）や `to` が無いときは `from` の所すべてが候補。パターンだけの結合では、対で 1 つに決まらなければ最初の所、`from = to` なら最後の所（終点に着いたバス）を取る。
- 基準位置は `from` から `(今 − from 時刻) ÷ 区間の予定時間` だけ進め、**`to` を越えない**（次のレコードが来るまで `to` で待つ）。区間の予定時間は schedule.ts の停留所の時刻の差（同じ分の区間も距離で割り振った時間を持つ）。差が 0 のときだけ 3.4 m/s で数える。
- `from` 時刻が `STALE_RECORD_MS`（900 s）より古いレコードは使わない（実測の最大 601 s より上）。2 回の取得では 0 件。
- 同じ trip_id のレコードが 2 件あれば、後の方を捨てる（捨てた数に入る）。

## 出所の選び方

`chooseSource`:

| 条件                                                        | 出所         | reason          |
| ----------------------------------------------------------- | ------------ | --------------- |
| リアル時刻でない                                            | 時刻表       | `preset_clock`  |
| 取得に成功した feed が無い                                  | 時刻表       | `no_feed`       |
| feed の最新の `dc:date` が `FEED_FRESH_MS`（120 s）より古い | 時刻表       | `feed_stale`    |
| 結合できたレコードが 0                                      | 時刻表       | `feed_unjoined` |
| それ以外                                                    | リアルタイム | `feed_fresh`    |

- リアルタイムの間は **feed に無い時刻表の便を出さない**（台帳の一覧はリアルタイムの分だけ）。
- 便で結合したレコードの id は時刻表の同じ便と同じ trip_id なので、feed が切れて時刻表に戻っても同じ id が続く（「同じ鍵の時刻表の便へ引き継ぐ」）。パターンだけで結合したバスと、時刻表に無い（遅れすぎた）便のバスは、PR E が付け替え（下）で引き継ぐか、基準なしで走らせる。
- 鮮度の判定はバス時計（リアル時刻では壁時計）と `dc:date` の差。端末の時計が数分ずれていると古いと判定される（未確認、下の「確かめていないこと」）。

# 時の切り替わりと付け替え（ledger.ts）

- `reassign(shown, entries)`: 出ているバスを新しい便へ 1 対 1 で付け替える。まず自分の便がまだ走っていて `REASSIGN_M`（600 m）以内ならそのまま。残りは同じパターンで 600 m 以内の便のうち近いものから（同じ距離は id 順なので、入力の順に依らない）。付け替えられなかったバスは `detached`（基準なしで走り、見えなくなったら退場。PR E）。
- `shown[].m` は**バス自身の位置**（線に沿った距離）で、前の基準位置ではない。
- `isSpawnable(entry, shown)`: 基準位置があり、終点に着いておらず、**その便を追うバスがまだ無く**、同じパターンの出ているバス（付け替えられなかったものも含む）から `SPAWN_GAP_M`（300 m）以内でなければ出してよい。
  - 最初の版は id を見ていなかった。バスが自分の便から 300〜600 m 離れていると、その便自体が出現可になり、同じ便のバスが 2 台出た（レビューの指摘）。[^review]
- テスト（`tests/transitClock.test.ts`）: 12 分間隔の便を 60 倍で 5 回時の切り替わりをまたがせ、毎回全車が新しい便に付け替わり、台数が時刻表の便の数のまま変わらないこと。付け替えをしないと 5 回で 6 倍になること（テストが区別できることの確認）。[^tests]
  - 最初の版のテストは台数が 6 → 7 に増えて落ちた。60 倍では時が変わるたびにバス時計の分も 1 分進むので、始発 120 s 前の便が一覧に入る時刻をまたいでいた。付け替えの誤りではなく時刻表の台数の変化だったので、またがない時刻（09:04:30 から）に変え、「出ているバスの数 = 時刻表の便の数」を見るようにした。
  - **「5 回で台数が増えない」が成り立つのは、毎時同じ形をくり返すこの作り物（12 分間隔、60 分で一周）だけ。** 実データでは成り立たない（下）。

## 実データでの付け替え — 毎時半分ほどが外れる

同梱データを 60 倍で回すと、時の切り替わりごとに出ているバスの 45〜60 % 前後が付け替えられず外れ、ほぼ同じ数の便が出現可になる。[^review][^hourturn]

- レビューの実測: 8 時 → 9 時に 818 台のうち保持 432・外れ 386・出現可 358。保持したバスの誤差（バスの位置と新しい便の基準位置の差）の中央は 200〜280 m。[^review]
- 再現（2026-12-07 月、基準位置のある便を全部出しているとし、1 時間 1 秒後へ付け替え）:[^hourturn]

| 切り替わり    | 出ている | 保持 | 外れ（割合） | 出現可 | 保持の誤差の中央 |
| ------------- | -------- | ---- | ------------ | ------ | ---------------- |
| 07:30 → 08 時 | 710      | 394  | 316（45 %）  | 430    | 199 m            |
| 08:10 → 09 時 | 828      | 409  | 419（51 %）  | 353    | 194 m            |
| 08:30 → 09 時 | 832      | 398  | 434（52 %）  | 322    | 219 m            |
| 12:30 → 13 時 | 496      | 184  | 312（63 %）  | 323    | 220 m            |
| 17:30 → 18 時 | 627      | 281  | 346（55 %）  | 305    | 205 m            |
| 21:30 → 22 時 | 274      | 20   | 254（93 %）  | 87     | 215 m            |

- 日中（7〜18 時）は外れ 45〜65 %、保持の誤差の中央 144〜333 m。夜は便が減るので外れが 70〜98 % に増える。06 時台は次の時の便が多く、出現可が出ている数を上回る（61 台に 610）。
- なぜ: 便の間隔は系統ごとにまちまちで 60 分の約数とは限らず、1 時間後の同じパターンの便が 600 m 以内に無いことが多い。時刻表の台数自体も時ごとに変わる。

PR E への含意:

- **外れたバスも同時台数の上限に数える。** 外れたバスは見えなくなるまで走り続けるので、出現可の便を上限まで足すと、外れた分だけ上限を超える。
- 出現の判定（§3.4: 60 m 以上離れて見えていない、または 600 m 以上）は従来どおり。上限に空きができるのは外れたバスが見えなくなって退場してから。

# ログ（src/logEvents.ts）

`TransitLedger` が書く 4 件。どれも時計を読まず、時刻は引数。

| イベント                           | いつ                                                                                  | 主な欄                                                                                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transit_source_changed`（info）   | 出所が変わったとき（最初の update も）                                                | `source`・`reason`（`SourceReason` の 5 値の enum）・`buses`・`joined`・`byPattern`・`dropped`・`stale`・`feedAgeS`（feed が無ければ null）・`clockH` |
| `transit_feed_mismatch`（warn）    | 新しい feed で、古いものを除いて 20 % を超えて結合できなかったとき。セッションで 1 回 | `buses`・`joined`・`byPattern`・`dropped`・`stale`・`share`                                                                                           |
| `transit_calendar_expired`（warn） | 運行日が calendar の最後の終了日を過ぎたとき。1 回                                    | `ymd`・`calendarEnd`                                                                                                                                  |
| `transit_clock_jump`（info）       | 跳びの後に `TransitLedger.reassign` を呼んだとき                                      | `kind`（`mode_change`・`hour_turn`・`minute_wrap`・`other`）・`fromH`・`toH`・`leapS`（バス時計が世界の時計より余分に進んだ秒）・`kept`・`detached`   |

`kind` を足したのは、分秒の一周（−1 時間）が `fromH = toH` で記録され、ログでは跳んでいないように見えたため（レビューの指摘）。[^review]

設計書 §3.6 の他のイベントは PR E で足した（下の「PR E: ログ」）。

```sh
# just serve-dev のページの行（.qa/logs/）から
jq -c 'select(.event | startswith("transit_"))' .qa/logs/*.jsonl
# 停留所での前扉と標柱の差
jq -c 'select(.event == "transit_bus_stop") | {busId, stopId, doorOffM, errM}' .qa/logs/*.jsonl
```

# PR E に渡すもの

```ts
// src/transit/tripIndex.ts
buildTripIndex(network, timetable): TripIndex       // 読み込み後に 1 回（同梱データで約 30 ms）

// src/transit/ledger.ts
class TransitLedger {
  constructor(index: TripIndex);
  /** 壁時計で約 1 Hz。feed は最後に取得に成功したもの（parseFeed の結果）か null。 */
  update(clock: { gameMs; worldMs; isRealTime }, feed: LiveFeed | null): LedgerFrame;
  /** frame.jump が null でないとき（と出所が変わったとき）に、出ているバスで呼ぶ。 */
  reassign(shown: ShownBus[], frame: LedgerFrame): { kept: { busId; entryId }[]; detached: string[] };
}
type LedgerFrame = { busMs; source: "timetable" | "live"; entries: LedgerEntry[];
                     jump: { kind: "mode_change" | "hour_turn" | "minute_wrap" | "other"; fromH; toH; leapS } | null;
                     counts: JoinCounts | null };
type LedgerEntry = { id; source; pattern; profile; m: number | null; stop; phase: "waiting" | "running" | "arrived";
                     lat; lon; note };
type ShownBus = { id; pattern; m: number | null /* バス自身の位置 */ };
isSpawnable(entry, shown): boolean;
pointAlong(index.patterns[i], m): [lat, lon];       // 線上の点（照合・描画用）

// src/transit/live.ts
parseFeed(json): LiveFeed                            // fetch の結果をそのまま
```

- `clock` は main.ts の `{ gameMs: env.nowMs(), worldMs: now, isRealTime: env.timeMode === "real" }`。
- `m === null` の便は追わない（速すぎる区間）。`isSpawnable` も偽を返す。**PR E で決めること**: 近くのバスがその区間に入ったら「基準なし」で走らせるか（この文書の案）、別の扱いにするか。台帳はこのままにした（レビューで PR E へ回すと決まった）。[^review]
- **`LedgerFrame` に出所が変わった印は無い。** 出所の切り替え（live ↔ timetable）でも付け替えを呼ぶなら、PR E が前の `frame.source` と比べる。印を足すかは PR E で決める（レビューで PR E へ回すと決まった）。[^review]
- 外れたバス（`detached`）も同時台数の上限に数える（上の「実データでの付け替え」）。
- `positionsNear`・`nearest().bus.note` は台帳の `lat`/`lon`/`note` から作れる。
- PR D の申し送り（`next()` の null は操縦役が覚える、`release()` を操縦役のコールバック内で呼ばない）は PR E 側の話で、台帳には関わらない。

性能: 時刻表の一覧は 1 回 2〜5 ms（同梱データ、平日 09 時台の 660〜705 便、Node）。[^feed]

# PR E: 近くのバスを道路で走らせる（feat/transit-buses）

台帳の便のうちプレイヤーの近くのものを、TrafficAI の車（bus.glb）として道路グラフの上で走らせる。[^design-e][^code-e]

| ファイル                           | 役目                                                                                                                                                                                                                                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/world/transit.ts`（書き直し） | `Transit`。データの読み込み、30 秒の取得（リアル時刻だけ）、1 秒ごとの台帳、跳び・出所の切り替えでの付け替え、出現・退場・置き直し、HUD・ミニマップ・投稿の値。公開面（`status`・`setFrame`・`count`・`positionsNear`・`nearest().bus.note`・`isBusCollider`）は保った |
| `src/transit/pilot.ts`（新）       | `BusPilot`（CarPilot）。照合器で道を選び、基準位置へのゴムひもで巡航を決め、停留所で前扉を標柱に合わせて止まる                                                                                                                                                         |
| `src/transit/fleet.ts`（新）       | 純関数: 上限、退場の理由、置き直しの条件、満員のときに退く車、付け替えに出さないバス                                                                                                                                                                                   |
| `src/main.ts`（4 か所）            | (1) `transit.snap` を消す (2) TrafficAI の直後に `transit.attach({ traffic, clock, isRealTime, graph, isSeen })` (3) `transit.update` を `setClock` の後・`traffic.update` の直前へ (4) 事故相手の判定で `isBusCollider` を `fromTraffic?.source` より先に             |
| `scripts/qa/transit-buses.ts`      | ヘッドレスの検査（`just check-transit-buses`）                                                                                                                                                                                                                         |

- `Transit` のコンストラクタの引数（scene・world・stops）は使わなくなったが、main.ts の呼び出しを変えないために残した（`_scene` など）。busstops.json とその読み込みは PR G で消す。→ PR G で引数を外し（`new Transit(dem, frame)`）、busstops.json と読み込みを消した。
- 遠くのバスは描かない（旧来の 2,500 m の箱はやめた）。ミニマップ・HUD・投稿は台帳の位置（出ているバスは車の位置）から。
- 時計は読まない（`Date.now()` の 2 か所を消し、tests/gameClock.test.ts の `WALL_READS` の許可を外した。`pilot.ts`・`fleet.ts` を `WORLD_FILES` に足した）。停車の時間は TrafficAI の `dt` で数える。

## 操縦役（pilot.ts）

照合器（`attach`・`chooseExit`・`trackM`・`RouteMemo`）そのものと合格線の計測は [都営バスの shape を街路網に照合する](transit-route-match.md)。

`CarPilot.next(graph, last, endNode, options)` は来た道（`last`）しかもらえず、しかも車の前方を先回りして聞かれる。そこで操縦役は、**自分が TrafficAI に渡した道の鎖**（今の道と、その後に返した道。各道の終わりの shape 上の距離 `endM` つき）を持つ。

- `next` は鎖の中から `last` を探し、その `endM` を交差点の `atM` として `chooseExit` を呼ぶ（`RouteMemo` に覚える）。鎖に無い `last` には null。`last` が鎖の途中なら TrafficAI の経路が切られたので、その先を捨てる。
- 橋渡し（`RouteLeg.steps` が複数）は 1 本ずつ返す。`RouteMemo.sync()` が true を返したら、まだ渡していない残りを捨てる（`dropBridge`）。TrafficAI の `c.route` に入った分はそのまま走り、そこから聞き直される。
- **同じ鍵（来た道・向き・atM）からもう一度鎖を伸ばそうとしたら見失いとする**（`transit_route_lost` の `loop: true`）。照合器には番人が無い（PR C の申し送り）。行き止まりで TrafficAI が 1 フレームに何度も同じ `last` を聞くのは鎖を伸ばさないので数えない。経路が切られて捨てた道の鍵は消す。
- 進まない答え（橋渡しでないのに `endM < atM − 1`）も見失いとする。
- **`next()` の null は操縦役が覚える**: 見失い・終点・グラフ端は `RouteMemo` に入り（終わりも覚える）、`lost`・`ended` に立つ。持ち主（Transit）が見えないうちに退場させる。
- 自分の shape 上の距離 `selfM` は、今の道の上で `s` から線形に補間する（道の始まりは前の道の `endM`、最初の道は取り付けた点）。shape 全体への最近点は使わない（04001-3 は同じ道を戻るので、別の通過を拾う）。同じグラフの上では戻らない。
- **新しいグラフ**（setGraph は全部の道を作り直す）は `graph` の同一性で見つけ、車が立っている道から `trackM` で鎖を付け直す。`haltAhead`・`next` のどちらで気付いても同じ。
- **`release()` は操縦役のコールバックの中では呼ばない**。退場・置き直しはすべて `Transit.update`（`traffic.update` の外）で行う。
- TrafficAI の乱数は引かない（テストで確かめた）。停車するか・停車時間は便の id と停留所の番号のハッシュ（FNV-1a）で決める。

ゴムひも（`cruiseFor`、設計書 §3.2）: 誤差 e = 基準位置 − selfM。e > 40 m で制限速度、e < −60 m で巡航の 0.75 倍、それ以外と基準なしは min(制限速度, 50 km/h) × 0.85。

## 出現と退場（transit.ts・fleet.ts）

- 上限 `max(3, round(maxAiCars × 0.3))`（3 / 7 / 10）。**外れたバス（detached）も数える**。60 倍では時の切り替わりごとに 45〜65 % が外れるので、数えないと毎分上限を超える。満員のときは、候補が「見えていない最も遠いバス」より 100 m 以上近ければそのバスを退かせる（`cap`）。
- 候補: `isSpawnable`（基準あり・終点前・同じ便のバスが無い・同じパターンの 300 m 以内に無い）で、基準位置がフォーカスから 450 m 以内（`SPAWN_MAX_M`。設計書の 600 m ではない。下の「同じ便の出し入れ」と「出す半径を 350 m にした誤り」）。近い順に 1 秒に 3 件まで置き場所を探し、置けなかった便は 5 s 試さない（最初の版は近い 3 件だけを毎秒試し、それが見える所・近すぎる所・先で見失う所だと、遠い便が永久に試されなかった。レビューの指摘）。満員のときは置き場所が見つかってから退かせる。
- 置く所: 基準位置、または 40・80 m 手前（始発で待つ便は 25・50・80 m 手前。基準位置そのものだと標柱を通り過ぎた所に置かれ、始発に止まらない）を `attach` し、フォーカスから 60〜450 m で見えていない所。
- **先読み**: 置く前に、その点から 300 m 先まで照合器で道を選んでおく（答えは `RouteMemo` に残り、操縦役がそのまま使う）。途中で見失う、または読み込んだ道の端（edge）で終わるなら置かない。見失いは決まった場所で起きる（PR C の申し送り）ので、見える所で立ち往生させない。終点（terminus）は最後の停留所なので通す。
- 退場（`leaveReason`、見えている間は `graph` と `far` だけ）: TrafficAI が新しいグラフで落とした（`graph`）、600 m 超（`far`）、500 m 超で見えていない（`out_of_sight`、`LEAVE_UNSEEN_M`）、終点に止まっている（`terminus`）、行く先で見失った（`route_lost`）、グラフ端・終点の手前で道が終わり**そこで止まった**（`route_end`）、便が無い（`detached`）。`terminus`・`route_lost`・`route_end`・`detached` は 60 m 以上離れているときだけ（後ろを見るキーがあるので、見えていなくても 15 m 先で消えると見える）。
- 置き直し: |e| > 250 m で、バスも基準位置も見えていず、基準位置が 450 m 以内のとき、退場させて基準位置に出し直す（`replaced`）。停車中は置き直さない。

### 同じ便の出し入れ（レビューの指摘で直した）

最初の版は、同じ便のバスを 1〜5 秒ごとに出しては外していた（Fable のレビュー）。

- 実測: preset で 20 回の出現が 10 便、live で 21 回が 9 便、最も多い便は 11 回。447 m で出て 453 m で `out_of_sight`。作り物の網（tests/transitChurn.test.ts の元になったレビューの実験）では、見えていないバスが終点の手前で `route_end` 23 回、グラフ端で 46 回（ほぼ毎秒）。
- 原因は 3 つ。(1) 出現は基準位置が 450 m 以内、退場はバスが 450 m 超で見えていないとき、で同じ線だった。(2) `ended` は先読みが最後の道に入った時点で立つので、まだ走っているバスが見えないうちに外され、次の秒に同じ便がまた出た。(3) 外れた便をもう一度出すのを止めるものが無かった。
- 直し:
  - ~~出す半径を 350 m（`SPAWN_MAX_M`）にした。~~ **この直しは誤りだった（下の「出す半径を 350 m にした誤り」、2026-12-05 追記）。** 当時の記述: 出す半径を 350 m（`SPAWN_MAX_M`）にした。ゲームの見える判定（main.ts の `isSeen`）は 400 m までなので、400〜450 m で視錐台の中に出ることがなくなり、退場の 450 m との間に 100 m の幅（ヒステリシス）ができる。置く点そのものも 350 m 以内。
  - 外れた便は 60 s（`REAPPEAR_HOLD_MS`、壁時計）出さない。`route_end`・`route_lost` で外れた便は同じグラフの間ずっと出さない（照合の答えは同じグラフでは同じなので、新しいバスも同じ所で終わる）。→ 再レビューの後、同じグラフでは 180 s（`REAPPEAR_ROUTE_HOLD_MS`）に改めた（下）。`replaced`・`cap` は止めない。60 s の理由: 出し入れは 1〜5 s ごとだった。60 s で基準位置は表定速度の中央 3.4 m/s で約 200 m 動き、外れた所から離れる。60 倍では 60 s ごとに時が変わって便が付け替わる。距離だけで決めないのは、始発で待つ便の基準位置が動かないため。
  - `route_end` は、道の終わりで止まってから（0.2 m/s 未満）外す。
  - 先読みで道の端（edge）に当たる所には置かない。
- テスト: tests/transitChurn.test.ts（Transit を丸ごと、fetch をスタブにした小さな網で 110 s）。終点の手前・グラフ端のどちらでも出現 1 回。直しを外すと 24 回・47 回で落ちることを確かめた。fleet.ts の 60 m・バーの規則・半径の関係は tests/transitPilot.test.ts。
- ヘッドレスに「1 つの便の出現が 3 回以下」（最初・置き直し・60 s 後）を足した（下の結果）。

### 出す半径を 350 m にした誤り（再レビューで直した、2026-12-05）

> **訂正**: 上の直しのうち「出す半径を 350 m にした」は誤りだった。この節は「ヒステリシスで出し入れを止める」という、もっともらしい直しがどう外れたかの記録として残す。

- 起きたこと: ゲームの見える判定（main.ts の `isSeen`）は 400 m まで見る。カメラの正面から近づいてくる便は 400 m より内側ではどこでも見えているので、置ける所が無い。Fable の作り物の試験（40 km/h の真っ直ぐなバス通り、対向・追従・立ち止まって通りを見る の 3 通り）では、バスが視界に入ったのは **16,200 フレーム中 0**。450 m に戻すと 35〜61 %、どの便も 1 回だけ出た。ヘッドレスは系統が交差する所で止まって見るので気付けず、live の画面上のバスは 9 台から 4 台に減っていた。
- 何を見誤ったか: 「400〜450 m で視錐台の中に出る」を不具合と見たが、そこは見える判定の外（400 m 超は見えない扱い）で、正面から来る便が置ける唯一の帯だった。出し入れを止めているのは出す半径ではなく、外れた便を出さない時間の方だった。
- 直し:
  - `SPAWN_MAX_M` = 450 m に戻した（400 m の外に 50 m の帯を残す）。
  - 見えていないバスの退場 `LEAVE_UNSEEN_M` を 500 m にした。帯の端に置いたバスが、置く点と基準位置の数 m の差やカメラの向きで次の秒に外れないため。外れた便は 60 s 出さないので、出し入れはそれで止まる。600 m にしないのは、450 m より先のバスはくっきり見えず、上限の枠は近い便に回したいため。
  - `route_end`・`route_lost` の便を同じグラフで止める時間を「グラフの間ずっと」から 180 s にした。プレイヤーが立ち止まっているとグラフは変わらず、基準位置が見失いの所を過ぎても便が二度と出なかった（再レビューの nit）。180 s で基準位置は 3.4 m/s で約 600 m 動き、450 m 以内のどこから見ても 300 m の先読みの外へ出る。まだ手前なら先読みが置かない。
- テスト: tests/transitAhead.test.ts（再レビューの作り物の試験を単体テストにしたもの）。正面から 40 km/h で近づく・立ち止まって通りを見る の 2 通りで、バスが見えるフレームが 49 %・68 %、どの便も 1 回だけ出る。`SPAWN_MAX_M` を 350 にすると 0 %・0 % で落ちることを確かめた。tests/transitChurn.test.ts（出現 1 回）とヘッドレスの「1 便 3 回以下」もそのまま通る。
- 付け替え: `frame.jump` があるとき、または出所が前回と変わったとき（`LedgerFrame` に印が無いので前回の出所を持つ）に `TransitLedger.reassign`。**自分の便がまだあって基準位置が null（速すぎる区間）のバスは付け替えに出さない**（`splitForReassign`）。reassign は基準位置どうしでしか組まないので、出すと便は変わっていないのに外れてしまう。
- 便が台帳から消えた（終点 + 20 s を過ぎた、リアルタイムの feed から消えた）バスは外れたバスになり、見えなくなったら退場。

### `entry.m` が null（速すぎる 2 区間）の扱い

近くのバスは**基準なしで走り続ける**（巡航は基準なしの値、置き直しもしない）。便は持ったまま。次の停留所に着いて基準位置が戻ったとき、|e| > 250 m かつ見えていなければ置き直される。

- なぜ: 台帳の扱い（区間の基準位置を出さない）とそろい、新しい状態が要らない。バスは shape に沿って 4.4 km（04001-3）・2.4 km（01201-2）を巡航で走るので、区間が終わると基準位置から数 km 遅れるが、見えている間は瞬間移動しないという約束を守れる。
- 採らなかった案: 区間に入ったら退場させる（見えている間に消せない。結局見えなくなるまで走らせることになる）、標柱の直線で補間した位置を追う（shape の上に無いので m で表せない）。

## 停留所で止まる（停車だけ）

- 止まる停留所: 次の停留所の標柱を、鎖の道（今の道と先 4 本）のうち shape 上の範囲にその停留所の距離を含む道（±30 m）へ射影し、25 m 以内なら止まる。射影できなければ通過（線から 50 m 以上離れた標柱 29 本の多くはここで通過する）。60 m 手前で止まるかを決める: 始発・終点は必ず、他は 0.85 の確率（ハッシュ）、かつ 2.5 m/s² で止まれること。
- **止まる位置**: TrafficAI の `follow` は停止線を `haltAhead + STOP_LINE_GAP`（4.5 m）として読み、`standstill`（4.75 m + 半長）より近くで速度 0 にする。だから車体中心は `haltAhead = 0.25 + 半長` で止まる。標柱が中心から d m 先なら `haltAhead = d − 4.425 + 0.25 + 半長` で、止まったとき前扉の中心（bus.glb の扉の開口 z 4.90〜3.95 の中央 4.425 m）が標柱に来る。10.5 m のバスでは `d + 1.075`。設計書 §3.5 の `d + 0.85` は同じ式で前扉が標柱の 0.2 m 手前に止まる値。部品から書いたのは、車体の長さが変わっても合ったままにするため。
- 止まった（0.2 m/s 未満かつ残り 1.5 m 未満）ら `transit_bus_stop` を出し、停車時間を数える: 8〜20 s（ハッシュ）、遅れている（e > 40 m）ときは 6 s。数え終わったら次の停留所へ。
- 始発: 便が `waiting` の間は始発の標柱で止まったまま（停車時間を数え終えても出ない）。`running` になってから出る。**shape が始発の標柱から始まるパターンが多い**（691 のうち 529 が `stopM[0]` < 5 m）ので、25・50・80 m 手前は 0 m に詰まり、バスは標柱の上か先に置かれる。前扉を標柱に合わせられないときは、置かれた所で止まって待つ（最初の版はその停留所を通り過ぎたとみなして待たずに出ていた。単体テストは標柱を 40 m 先に置いていたので見逃した。レビューの指摘で同梱データを数えて分かった）。
- 終点: 止まったら `finished` を立てて止まり続け、見えなくなったら退場（`terminus`）。設計書の「20 s 停車」は数えていない（→ PR F で 20 s を数えるようにした）。
- `doorOffM` は止まった瞬間の車の位置と向きから、標柱が前扉より何 m 先か（+ は扉が手前）。（PR F から: 止まって 3 s 後に測り直した値。）

この PR に無いもの（PR F）: 左への寄せ（`shiftAt` は 0）、扉の開閉、合図、途中の停留所での時間調整（早いときの待ち）、発進の保護（第31条の2）。`transit_bus_stop` の `holdS` は常に 0。→ すべて下の「PR F」の節で入れた。

## HUD と LED

- bus.glb の LED の `Dest` は架空の表示のまま（利用者の決定）。系統と行先は HUD に出す: `nearest().bus.note` を `都０１（Ｔ０１）→渋谷駅前` の形にした。main.ts の HUD は `note.split(" ")[0]` を表示するので、空白で区切らない（main.ts を 4 か所から増やさないため）。投稿の `busLine` も同じ文字列になる。
- `status` の台数は台帳の便の数（走っている便すべて）。データが読めなければ「取得失敗」。ODPT が取れなくても時刻表で走るので「取得失敗」にはしない。

## `?traffic=full` でも都営バスを出す

性能・メモリの計測は `?traffic=full`（満車）で走る。都営バスはそこでも出す。

- なぜ: 計測は「最も重い状態で悪化が無いか」を見るためのもの。バスは汎用の車の上限とは別に足される（TrafficAI の目標台数に数えない）ので、出さないと増えた分の負荷を測らないことになる。旧来の `Transit` も `traffic=full` で動いていた。
- `traffic=full` のプリセットは 60 倍なので、バスはその時の時刻表で出る。perf.mjs は計測の文脈に `transitShown`（出ていたバスの数）を書くようにした。

## PR E: ログ

| イベント                        | いつ                                        | 主な欄                                                                                                              |
| ------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `transit_data_loaded`（info）   | 同梱データを読んだ                          | `feedVersion`・`patterns`・`profiles`・`services`                                                                   |
| `transit_data_failed`（warn）   | 読めなかった                                | `error`                                                                                                             |
| `transit_bus_appeared`（info）  | バスを道路に置いた                          | `busId`・`tripId`・`patternId`・`source`・`phase`・`m`・`backM`・`distM`                                            |
| `transit_bus_left`（info）      | 道路から外した                              | `busId`・`tripId`・`reason`（上の 9 値）・`distM`・`stops`                                                          |
| `transit_bus_stop`（info）      | 停留所に止まった（PR F から: 発車したとき） | `busId`・`stopId`・`stopIndex`・`dwellS`・`holdS`（0）・`errM`・`doorOffM`。PR F で欄を足した（下の「PR F: ログ」） |
| `transit_route_lost`（warn）    | 照合器が見失った、または同じ鍵に戻った      | `busId`・`patternId`・`atM`・`segId`・`loop`。バスごとに 1 回                                                       |
| `transit_route_bridged`（info） | 橋渡しを使った                              | `busId`・`patternId`・`atM`・`landM`・`pathM`・`steps`。パターンごとに 1 回                                         |
| `transit_buses_checked`（info） | ヘッドレスの検査の結果                      | `phases`・`checks`・`failed`・`out`・`seconds`                                                                      |

`transit_bus_stop` は設計書 §5 では PR F だが、ヘッドレスの合格線（|doorOffM| ≤ 1.0 の停車）に要るのでここで足した。PR F は `holdS` を埋める。

## PR E: テスト

tests/transitPilot.test.ts（23 件。TrafficAI に BusPilot を載せた走行と、fleet.ts の純関数）と tests/transitChurn.test.ts（2 件、上の「同じ便の出し入れ」）・tests/transitAhead.test.ts（2 件、上の「出す半径を 350 m にした誤り」）:[^tests-e]

- 交差点で shape の曲がる道を選び、交通の乱数（湧かせ方・車自身）を引かない。
- 同じ交差点に同じ shape 距離で戻ったら見失いとする（記憶に悪い答えを入れた作り物の輪）。
- 終点で前扉が標柱 ±0.6 m に止まり、止まったまま `finished`。途中の停留所で 8〜20 s 止まり（前扉 ±0.6 m）、また走る。
- 始発で便が `waiting` の間は止まったまま、`running` で出る（標柱が先にある場合と、shape が標柱から始まりバスがその上に置かれた場合）。早いと遅く走る（0.75 倍）。巡航の式。
- 橋渡しの道を 1 本ずつ渡し、パターンの橋渡しを 1 回だけ記録する。`dropBridge` の後は残りを渡さず聞き直す（記憶に答えを入れた作り物）。
- 遅れていても赤信号では止まる。交通に消されない（見えず 700 m 離れても）。
- 新しいグラフ（同じ道を作り直したもの）に付け直しても、標柱に前扉を合わせて止まる。止まると決めた停留所の標柱が新しいグラフで鎖の道から外れたら、その停留所をやめて次で止まる（最初の版は決めたまま残り、二度と止まらなかった。レビューの指摘。直しを外すと落ちることを確かめた）。
- 上限 3 / 7 / 10、外れたバスも上限に数える、時の切り替わり 5 回で上限を超えない、退場の理由、置き直しの条件、速すぎる区間のバスを付け替えに出さない。
- `noGenericBus` の区間に汎用の bus が湧かないことは PR G の配線（PR D のテストはスタブの操縦役で確かめ済み）。→ PR G の tests/transitRouteCover.test.ts で Transit を丸ごと配線して確かめた。
- 源の検査: tests/gameClock.test.ts（`src/world/transit.ts`・`src/transit/pilot.ts`・`fleet.ts` が時計を読まない）。tests/log.test.ts に 8 イベントの見本。

## PR E: ヘッドレスと負荷

`just check-transit-buses`（scripts/qa/transit-buses.ts、開発サーバーが要る）。銀座四丁目（35.6717,139.7650）から。[^qa-e]

1. preset（`?time=day`、60 倍）: 出現 ≥ 1、|doorOffM| ≤ 1.0 の停車 ≥ 1、`uncaught_error` 0、見えている間に 1 フレームで「速さ × フレーム時間」を 3 m 超えて動かない（毎フレームのページ内の見張り。原点の付け直しの前後は比べない）。途中で道路グラフを作り直し（`debug.roads.rebuild()`、新しいグラフ）、各バスが自分の shape から 25 m 以内で向きが合う（cos ≥ 0.7）ことを見る。PR D の推測「広げた許容でバスが別の道に付く」の確かめ。
2. clock: 時刻プリセットを夕方・夜に変え、`transit_clock_jump` が出て、出ているバスが毎フレーム上限以下。
3. live: ページの時計を次の平日 08:30 JST にずらし（`Date` を差し替える preload）、ODPT の取得には同梱の時刻表から作った feed を返す（夜中は実の feed が空で、ずらした時計とも合わないため）。台帳がリアルタイムに乗ったら api-public.odpt.org を塞ぎ（`Network.setBlockedURLs`）、`feed_stale` で時刻表に戻ってバスが出続けるかを見る。

## PR E の結果

ヘッドレス（再レビューで出す半径を 450 m に戻した後、origin/main a654645 の上、2026-12-05 JST、`just check-transit-buses`、3 段で壁時計 412 s、14 の検査すべて合格）。出現は**便の数**で数える（最初の「出現 19」は同じ便の出し入れを数えた水増しで、レビューの再計測では 20 回が 10 便だった。350 m にしていた間の 1 回は preset 4 回・4 便、live 9 回・8 便で、live の画面上のバスは 4 台だった）:[^qa-e]

| 段     | 結果                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| preset | 出現 9 回・9 便（1 便あたり最多 1 回）、退場は out_of_sight 5・replaced 2（置き直しは置ける所が無く出し直さなかった）。停車 3（doorOffM −0.20・+0.38・−0.24 m、全部 ±1.0 以内）、`uncaught_error` 0・`log_schema_invalid` 0、見えているバスのフレーム 5,604 で速さを超えた動き最大 0.0002 m、時の切り替わり 2 回（kept 2・4、detached 0）、見失い 0・橋渡し 0。5 秒ごとの数は出ているバス 2〜4・上限 10・置けるはずの便 3 |
| 〃     | グラフの作り直しの後のバス 5 台は自分の shape から 0.2〜3.8 m、向きの cos 0.99〜1.00。別の道に付いたバスは無かった（PR D の推測は今回の場所では起きなかった）                                                                                                                                                                                                                                                             |
| clock  | 上限 10（ヘッドレスの画質は交通 many）。プリセットの跳び 2 回 + 時の切り替わり 2 回（夕方へ kept 4・detached 1、夜へ kept 4・detached 2、21→22 時 kept 2・detached 4）。出ているバスは最大 8、上限を超えたフレーム 0。退場は out_of_sight 3・detached 3・replaced 1                                                                                                                                                       |
| live   | ページの時計 2026-12-07（月）08:30 JST。作った feed 798 件が全部便で結合し live に乗り、出ていたバス 9。塞いでから 90 s で `feed_stale` で時刻表に戻り、その後もバス 8。出現 11 回・9 便（最多 2 回: 置き直し）、退場は out_of_sight 1・replaced 2                                                                                                                                                                        |

負荷（`just measure-perf ginza 35.6717,139.7650`、`?traffic=full`、昼晴れ・夜雨 各 20 s × 3 回）:[^perf-e]

| 木                  | 昼 最長          | 夜雨 最長        | 出ていた都営バス |
| ------------------- | ---------------- | ---------------- | ---------------- |
| origin/main d880257 | 50.0・50.1・50.0 | 33.5・50.0・49.9 | （旧来の箱）     |
| PR E（直しの前）    | 33.5・33.5・50.0 | 33.5・33.5・33.5 | 昼 2・夜 4       |
| PR E（直しの後）    | 50.0・33.5・50.1 | 33.4・33.5・33.5 | 昼 2・夜 5       |

- 線は perf-baseline.md の定義（基準の最大 + 25 ms）で 75.1 ms。PR E の最長 50.1 ms は線より下で、基準と同じ段。悪化なし。
- 負荷は出す半径 450 m で測った（今の値と同じ）。その後の直し（外れた便を出さない時間、退場 500 m、止まってから外す）は出し入れを減らす向きで、測り直してはいない。
- 基準は 1 本だけ（2 本目は計測中に開発サーバーが再起動して捨てた）。ほかの担当の計測と同じ機械で、走らせる前のロードアベレージは 6〜11。

## 設計から変えた所

- `Transit.attach` の `clock` は `env.now()`（Date）ではなく `env.nowMs()`（`ClockReading.gameMs` が ms のため）。`update` は `{ wall, now, lat, lon, focus }` だけ受け取る（設計書の `player`・`playerForward`・`playerSpeed` は使い道が無かった）。
- 止まる位置の式（上の「止まる位置」）。
- 出現の候補を 600 m ではなく 450 m 以内にし、見えていないバスの退場を 450 m ではなく 500 m にした（上の「出す半径を 350 m にした誤り」）。
- 始発で待つ便を 25・50・80 m 手前に置く。
- `transit_bus_stop` を PR F ではなくこの PR で足した（`holdS` は 0）。
- 終点では 20 s ではなく、見えなくなるまで止まる。
- `network.json`・`timetable.json` は実行時に zod を通さない（meta.json だけ通す）。スキーマは Node で約 50 ms、索引の約 35 ms に足すと、走り出してから読み終えるページでは 1 フレームに乗るため。中身はビルドの出力で tests/toeiBusData.test.ts が検査する。

## PR F に渡すもの

（PR F で全部扱った。どう扱ったかは下の「PR F: 停留所での停車」。）

- `BusPilot.shiftAt` は 0 を返す。左への寄せはここに書く（`ahead` m 先の寄せ）。寄せ 2.2 m 以上で look() の横幅から外れる問題（PR D の申し送り）は PR F で look() の中を直す。
- **始発の扉の手がかりが無い**: shape が始発の標柱から始まるパターン（691 のうち 529）では、待っている間 `stopHalt` が置かれた所で止める（`return rest`）だけで、`call` を作らないので `isCalling` も `noteCall` も働かない。扉を開けるならここに手がかりを足す。
- 時間調整: `BusPilot.hold` の `isDone`（停車時間を数え終えた）に「早い（e < −60）なら最大 60 s 待つ」を足し、`transit_bus_stop` の `holdS` を埋める。今は始発の `waiting` だけが止め続ける。
- 扉と合図: 止まった瞬間は `noteCall`（`calls` に積む）、停車中は `isCalling`。bus.glb の `DoorFrontA/B`（extras.openAngle）・`DoorMiddle`（openOffset）・`IndicatorL/R`。前扉の位置は `FRONT_DOOR_Z`。
- 発進の保護（第31条の2）、終点の 20 s。
- 停車中のバスの列で Y の渋滞（main.ts の `standing >= 6`）が誤って出ないかは目で見ていない。

# PR F: 停留所での停車（feat/transit-bus-stops）

設計書 §3.5 の停車を入れた。寄せ・扉・合図・時間調整・始発と終点・発進の保護と、寄せたバスを後続車が拾わなかった look() の直し。[^design-f][^code-f]

| ファイル                       | 役目                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/transit/busStop.ts`（新） | 純関数と定数: 寄せの量 `kerbShift`、寄せと戻しの形、扉の開き、合図の点滅、発進の保護 `mustYield`、前にバスがいるか `isAheadOnLine`、条文  |
| `src/transit/busBody.ts`（新） | 扉と方向指示器を bus.glb の部品に当てる `BusBody`                                                                                         |
| `src/transit/pilot.ts`         | 停留所の段（接近 → 停車 → 扉を閉める → 右合図 → 発進）、`shiftAt`、`look`（扉と合図）、`transit_bus_stop` を発車時に                      |
| `src/world/traffic-ai.ts`      | look() の他車の輪と `laneSpot` だけ（下）                                                                                                 |
| `src/world/transit.ts`         | 毎フレーム `BusBody.apply`、自車の位置を操縦役へ（`player`）、他の都営バスが前にいるか（`busAhead`）、終点で停車中は `route_end` にしない |
| `src/main.ts`                  | `transit.update` に `player`（自車の位置・向き・速さ）を渡す 1 行だけ（`updateStreetLife` には触れていない）                              |

## 条文（e-Gov）

設計書の引用（e-Gov、2026-12-03）のまま使い、第31条の2 と第53条第1項は 2026-12-05 に e-Gov 法令 API で読み直した（文言は設計書の要約と食い違わなかった）。[^egov]

- 第31条の2: 「停留所において乗客の乗降のため停車していた乗合自動車が発進するため進路を変更しようとして手又は方向指示器により合図をした場合においては、その後方にある車両は、その速度又は方向を急に変更しなければならないこととなる場合を除き、当該合図をした乗合自動車の進路の変更を妨げてはならない。」（罰則 第120条第1項第2号）
- 第53条第1項: 進路を変えるときは合図をし、「かつ、これらの行為が終わるまで当該合図を継続しなければならない。」合図の時期は施行令第21条で進路変更の 3 秒前（設計書の引用）。
- 第47条第1項: 乗降のため停車するときはできる限り道路の左側端に沿う（設計書の引用）。
- 第44条第1項第5号・第2項第1号: 停留所の標示柱から 10 m 以内は駐停車禁止、自系統の停留所で乗降・時間調整の乗合自動車は除く（設計書の引用）。判定（プレイヤーの違反）は作っていない（設計書で任意、利用者は未決定）。

## 左への寄せ（`shiftAt`）

- 量: `carriagewayWidth(seg) / 2 − 0.35 − 半幅（1.245）− laneCentreOffset(seg, 0, 1)` を 0〜3 m（`kerbShift`、標柱の載る道で）。左側面が車道端から 0.35 m。
  - 片側 1 車線の街路（車道 7.5 m）では 0.53 m しか寄らない。TrafficAI の線が車線の中央（中心線から 1.63 m）にあるため。片側 2 車線（車道 14 m）で 2.16 m、片側 3 車線で 3 m に頭打ち。
- 形: 停止点（車体の中心が止まる所）の 35 m 手前から 12 m 手前で寄せきる（smoothstep）。止まると車体の前後（±5.25 m）が全部寄せきった所に入る。
- **合図との兼ね合い**: 左合図の 3 s 前（施行令第21条）を守るため、寄せは左合図が 3 s 点いてから始める。止まる停留所を決める距離は設計書の 60 m（PR E の `APPROACH_M`）では足りない: 40 km/h の巡航 9.4 m/s では 3 s で 28 m 進み、寄せが 28 m 手前から 5 m 手前に詰まって、3 m 寄せたバスが 4.3° 斜めに止まった（テストで見つけた）。そこで決める距離を `max(60, 前扉 4.4 + 35 + 3 s × 速さ + 5)` m にした（9.4 m/s で 72 m、11.8 m/s で 80 m、`approachOf`）。それでも 3 s の間に 35 m より近くなったとき（遅れて置かれたバスなど）は、今いる所から 23 m の長さを保って寄せる（`pullInRamp`）。止まれるかの判断（2.5 m/s²）は今までどおり。
- **交差点をまたがない**: 寄せは標柱の載る道の始まりより前では始めない（`roadRoom`）。曲がってすぐの停留所で、曲がりながら縁石側へ切り込まないため。戻しも 25 m かその道の残りの短い方（8 m 以上）。
- 戻し: 発進した所から 25 m で 0 へ（`pullOutShare`）。テストで 25 m 進んだ所の車線からのずれが 0.3 m 未満。
- やめた停留所（新しいグラフで標柱が鎖から外れた、通り過ぎた）は、そのときの寄せから同じ 25 m で戻す。0 へ一度に戻すと目標の点が跳ぶ。
- 止まった所で寄せは固まる（`call.shift` をその時の量に）。速さ 0 では横へ動けないので、寄せきる前に止まったバスがそこから寄せ足そうとしないため。
- 始発で標柱の上か先に置かれたバス（691 パターン中 529）は最初のフレームから寄せきった量を返す。TrafficAI は新しい車を「寄せを足した車線の点」へ置くので、見えない所で縁石側に現れる（`prime`、shiftAt が haltAhead より先に聞かれるため）。

## 継ぎ目のすぐ先の標柱（PR E からの不具合、レビューで見つけて直した）

- 起きていたこと: `poleAhead` は鎖の道を手前から順に見て、標柱から 25 m 以内の最初の道に射影していた。標柱が道の継ぎ目の約 24 m 先までにあると、手前の道の**終わりの点**が「最近点」になり、そこに射影された。バスは継ぎ目に止まり（作り物の 2 本の道で標柱の 4.7〜19.7 m 手前）、本当の標柱は通り過ぎた。PR F では寄せの量と `roadRoom` も手前の道から決まるので、交差点の口で寄せて扉を開けた。PR E からあったが、PR F で目に見えるようになった。
- 直し: 射影の足が道の終わりに丸められ、かつ停留所の shape 上の距離がその道の `endM` より先なら、次の道を見る。次の道がまだ鎖に無ければ、その道がまっすぐ続くとして距離を出す（次の道が分かれば毎フレーム直す）。道の終わりが経路の終わり（`ended`、終点が最後の道の先）なら今までどおり終わりに止まる。
- 寄せの形は毎フレーム `roadRoom` から作り直す（標柱の道が鎖に入るのが後になることがあるため）。始まる位置は左合図が 3 s 点いた時の距離で固定。
- テスト: 標柱が継ぎ目の 10・15・22 m 先。直しの前は 3 つとも落ちる。
- （PR G で直しを試して戻した。原因・測った値・直し方は「PR G」の「左折の先 6〜24 m の標柱」。90 s の見切りの後も PR G で直さないと決めた。）
- 直したのは直進と右折の先の標柱だけ（レビューの probe で確認）。**左折の先 ~~6〜20 m~~ 6〜24 m の標柱は、射影の足が手前の道の内側に落ちて、曲がる前で停車する**（pre_existing、まだ。範囲は 2026-12-05 の triage で訂正）。`measure()`（src/transit/pilot.ts）は進行方向の差だけを見るので、この場合も doorOffM は 0.03〜0.28 m と出て、締めたヘッドレスの検査でも見えない。継ぎ目の先 20 m 未満では 5〜9.4° 斜めに止まる（テストの 3° は長い寄せだけを見る）。
- 止まった自車を 90 s で見切った後、バスは普通の速さで出る（ゆっくり出る処理は無い）。バスの look は中心より後ろに並ぶ車を拾わないので、~~寄せ 2.2 m では横の車と 0.01 m まで近づき擦りうる。接触したときの違反の帰属は確かめていない（レビューの読み、まだ）。~~ 横に止まった自車の側面に最大 0.2 m ほど重なる（測った値と帰属は「PR G」の「自車を 90 s で見切った後」の訂正、2026-12-05）。

## look() の幅の直し（traffic-ai.ts、PR D の申し送り）

PR D の実測どおり、寄せ 2.2 m 以上のバスは後続車の look の横 2.2 m から外れ、後続車が通り抜けていた（テストを先に書いて 2.3 m・3 m で落ちることを確かめた。2.1 m は通る）。

- 直し: 他車の輪で、操縦役のある車は**寄せを右へ戻した位置（自分の車線の上）**で `consider` に渡す（`laneSpot`、`o.pilot.shiftAt(o, 0)`）。後続車は寄せの大きさに関係なく同じ線で待つ（§3.5「後ろの TrafficAI 車は同じ線で待つ」）。
  - 2026-12-05 訂正（fix/bus-stop-queue）: 戻す量を「操縦役の寄せ」から「操縦役の寄せのうち、体が実際に寄っている分」にした（`shiftLag`）。短い距離で寄せたバスは体が寄せに 2.3 m 遅れて止まり、寄せの分だけ戻すと車線の右 2.3 m に置かれて look の 2.2 m から外れ、後ろの車が通り抜けた。詳しくは末尾の「fix/bus-stop-queue」。
  - 同じ PR で、扉を開けて止まっている間のバスは後ろの車にとって「左端で止まった自転車」と同じ扱いになり、余地のある道では横を抜かれる（`standingRider`）。同じ線で待つのは、扉を閉める・右合図・戻しの間と、余地の無い道だけ。
- Why not 幅を広げる: どの幅も「寄せの大きさのしきい値」になる。T1 の設計（自転車の設計書 §3.3）は「抜けるかは旗（`kerbRider`）と間隔で決め、寄せの大きさでは決めない」で、F はそれと揃える。
- Why not 間が空いていれば抜かせる: TrafficAI は 1 本の線を走り、よけない。「空いているか」も寄せの大きさのしきい値になる。
- CarPilot の型は変えていない。`shiftAt` は他車の look からも毎フレーム呼ばれるので、操縦役は haltAhead が残した値を読むだけにした。
- 結果: 寄せ 2.1・2.3・3 m のどれでもセダンはバスの後端から 1 m 以上後ろで止まる（tests/trafficRearGap.test.ts）。BusPilot の実際の停車でも同じ: 一方通行の片側 1・2・3 車線（寄せ 0.53・2.16・3 m）で、後ろから付いてきたセダンが停車・扉を閉める・右合図・戻しの間ずっと後端から 1 m 以上後ろにいて追い越さない（tests/transitBusStops.test.ts）。最初の版のこのテストは対面の道でセダンを置き、`placeCar` が対面では向きを通し番号の偶奇で選ぶため、セダンが南へ走ってバスから 88 m 離れて止まり、何も確かめていなかった（レビューの指摘、レビューの一方通行の試しでは停車から戻しまで後端から 2.42〜2.50 m）。直しを外すと 3 m の場合が落ちることを確かめた。
  - 2026-12-05 訂正（fix/bus-stop-queue）: 片側 3 車線（寄せ 3 m）の停車では、付いてきたセダンは停車中に車体の間 0.5 m 以上で横を抜くようになった（扉を開けて止まっている間の旗）。後ろで待つのは片側 1・2 車線と、扉を閉める・右合図・戻しの間。tests/trafficRearGap.test.ts のスタブの操縦役には旗が無いので、そちらは今も 1 m 以上後ろで止まる。
- 代わりに払うもの: 停車中ずっと後続車が待つ。始発で 120 s 扉を開けて待つバスの後ろも待つ。始発の多くはターミナル（グラフでは通りの端）だが、通りの途中の始発では 2 分の列ができる（下の「確かめていないこと」）。→ 2026-12-05 に fix/bus-stop-queue で直した（扉を開けて止まっている間は余地があれば抜く。寄せ 2 m 以内で抜ける道だけ。対面 7.5 m と車線の中に止まったバスの後ろは残る、末尾の「fix/bus-stop-queue」の 4）。

**T1 への申し送り**: 輪は `for (const o of this.cars) { if (o === c) continue; …; consider(this.laneSpot(o), …) }` の形にしてあり、`consider` の直前に「`o.kerbRider` で自分がそうでないなら kerbPass で判断し、free・pass なら `continue`」を足せる。そこでは本当の位置 `o.object.position`（寄せたまま）を使う。follow のときは `laneSpot(o)` のまま `consider` に渡せば「後ろで待つ」になる（自転車の操縦役も `shiftAt` で左端を走るなら、`laneSpot` はその寄せを戻した所＝車線の上）。`kerbRider` の無い操縦役つきの車（バス）はこの PR の振る舞いのまま。

## 扉と合図

- 段: 接近（左合図）→ 停車（0.2 m/s 未満かつ残り 1.5 m 未満。0.5 s 後から 1.5 s で扉が開く）→ 停車時間（下）→ 扉を閉める（1.5 s）→ 右合図を 3 s → 発進の保護（下）→ 発進。右合図は戻しが終わる（25 m）まで続く（第53条第1項の「行為が終わるまで」）。左合図は止まったら消す。
- 前扉 `DoorFrontA/B` は extras.openAngle（±1.4 rad）を Y 軸回り、中扉 `DoorMiddle` は extras.openOffset（z −1.12 m）だけ動かす。glb を読んで、ノード名・extras・扉の初期回転 0 を確かめた。
- 方向指示器 `IndicatorL/R` は createVehicle が 1 台ごとに複製した材質。点いているとき emissiveIntensity 2.5（自車と同じ）、消えているとき 0。bus.glb は方向指示器に強さ 1 の発光を持たせているので、汎用の bus は今も常に橙に光っている（触っていない）。都営バスだけ消して点滅が見えるようにした。→ PR G で createVehicle が全部の型の方向指示器を 0 にした。
- 点滅は 1.5 Hz（周期の前半だけ点く）。時計は操縦役が TrafficAI の dt で数える（`performance.now()` を読む carModel の点滅は写さなかった。tests/gameClock.test.ts）。
- 状態は BusPilot に（`look`）、模型に当てるのは Transit が毎フレーム（`BusBody.apply`、update の 1 秒の間引きより前）。テストの代わりの模型には扉の部品が無いので `BusBody.bind` は null を返す。

## 停車時間・時間調整・始発と終点

- 停車時間は 8〜20 s（便と停留所のハッシュ、遅れているとき 6 s）、止まる確率 0.85（始発・終点は必ず）。どちらも設計書の仮定のまま。停車時間は「止まってから扉を閉め始めるまで」で、**扉が開くまでの 2 s（0.5 s 待って 1.5 s）はその中に入る**。閉める 1.5 s と右合図 3 s はその外に足される。扉が開ききる（2 s）前には閉め始めない。
- 時間調整: 停車時間を数え終えた時点で早い（e < −60 m）なら、基準位置が追いつく（e ≥ 0）まで最大 60 s 待つ（`holdS`）。待つかは 1 回だけ決める。−60 m で抜けると数秒で終わるので、時刻表の時刻まで待つことにした。
- 始発: 便が `waiting` の間は扉を開けて止まったまま（`kind: "first"`）。標柱の手前に置かれたバスは標柱まで寄せて止まる。標柱の上か先に置かれたバス（PR E の申し送り、529 パターン）は**その場の停車**（`here`）を作り、扉・合図・発進の保護を同じ段で通す。`running` になると扉を閉め、右合図 3 s で出る。
- 終点: 止まってから 20 s 扉を開けて止まり、扉を閉めて `finished`。その後は見えなくなるまで止まる（PR E のまま）。20 s の間は `ended` があっても `route_end` で外さない（transit.ts、tests/transitChurn.test.ts が終点の前で外されたことで気付いた）。
- **列（終点と混む停留所）**: 停止点の 25 m 以内で止まったまま、前（3.5 m 以内の線上）に他の都営バスがいて 10 s たったら、その場で停車する（`queued`）。終点で前のバスが見えなくなるまで止まっていると、後ろのバスは標柱に届かず、`finished` にもならなかった。他の何か（路上駐車、信号待ちの列）で止まっているときは 90 s で同じにする（`STUCK_S`）。信号待ちで扉を開けないために前のバスで分けた。90 s はゲームの信号で最も長い赤（歩行者の全方向の現示がある 78 s の周期で車が待つ 60 s、src/signals/plan.ts）より長い（最初の版は 60 s で、その赤の始まりから待つと扉が開いた。レビューの指摘）。前のバスは同じ向き（向きの差 60° 以内）のものだけ数える（幅 6.8 m 未満の対面の道では対向車線の線が 3.5 m 以内に入り、すれ違う都営バスで `queued` になっていた。レビューの指摘）。縁石側の路上駐車に寄せが当たると、バスの look の帯（駐車車は横 0.9 m）が拾って止まるので、そのままでは行き詰まる。

## 発進の保護（第31条の2）

- 後ろの TrafficAI の車は look() の直し（上）で同じ線で待つので、バスの進路変更を妨げない。
  - 2026-12-05 追記（fix/bus-stop-queue）: 扉を開けて止まっている間は横を抜かれるが、扉を閉め始めた時から新しく抜き始める車は無い。そのとき横にいた車だけが抜き終える（末尾の「fix/bus-stop-queue」）。
- プレイヤーの車は違反にしない（設計書の決定）。代わりにバスが待つ（`mustYield`）: 右合図を 3 s 出した後、自車が右側（バスの車線の中心の半車線手前から 3.5 m 先まで）にいて同じ向き（進行方向の内積 0.5 超）で、並んでいるか、後端から 30 m 以内の後ろにいて 3 s 以内に並ぶなら待つ（`yieldS`）。
  - 寄せの小さいバス（片側 1 車線で 0.53 m）は真後ろの車の線へ出るので、真後ろの自車も数える。2 m 寄せたバスの真後ろは数えない。
  - 並んで止まっている自車は最大 90 s（`YIELD_STANDING_S`）待つ。動いている自車は来る限り待つ。なぜ上限を付けたか: 自車を降りた・止めたままにすると、バスとその後ろに同じ線で並んだ交通が永久に止まった（レビューの指摘）。なぜ「止まっている車は待たない」にしなかったか: 赤信号でバスの横の車線に止まっている車は、まさにバスが出ていく所にいて、出れば第31条の2 が避けたい接触になる。90 s は `STUCK_S` と同じで、どの赤より長いから、それでも止まっている車は信号待ちではないとみなす。上限の後はバスはゆっくり出て、横の車との関係は TrafficAI の look と質量の衝突に任せる（横に並んだ車は look の前方に入らないので、接触はありうる。未確認）。テストで、自車が去ると出ること、止まったままなら 89〜92 s で出ることを確かめた。
- 自動運転（AutoDriver）は変えていない。自動運転の自車がバスの横を抜けるか・待つかは未対応。
- 自車の位置は main.ts の `transit.update` に 1 行で足した（設計書 §3.4 にあった `player` の欄。PR E は使い道が無く外していた）。

## PR F: ログ

`transit_bus_stop` を**発車したとき**（終点は 20 s を終えて扉を閉めたとき）に出すようにした。止まった瞬間には時間調整と発進の保護の秒が分からないため。止まった瞬間の値（`doorOffM`・`kerbGapM`・`errM`）は `calls` に積んでおき、発車時に埋める。停車中に退場したバス（見えない所の `cap`・`replaced` 等）は書かれない。

| 欄                 | 中身                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kind`             | `first`・`stop`・`terminus`                                                                                                                         |
| `dwellS`           | 停車時間（扉と合図の秒は外）                                                                                                                        |
| `holdS`            | 時間調整の秒（最大 60）                                                                                                                             |
| `yieldS`           | 自車を待った秒（第31条の2）                                                                                                                         |
| `shiftM`           | 寄せた量（m、0〜3）                                                                                                                                 |
| `kerbGapM`         | 止まった時の左側面と車道端の間（m、中心の位置で）                                                                                                   |
| `queued`           | 前のバスや何かの後ろでその場で停車した                                                                                                              |
| `errM`・`doorOffM` | errM は止まった時、doorOffM と kerbGapM は止まって 3 s 後の値（止まった瞬間はまだ数 cm 進む: レビューの試しで 0.25〜0.31 m が 3 s 後 0.03〜0.08 m） |

```sh
jq -c 'select(.event == "transit_bus_stop") | {busId, kind, dwellS, holdS, yieldS, shiftM, kerbGapM, doorOffM, queued}' .qa/logs/*.jsonl
```

## PR F: テスト

tests/transitBusStops.test.ts（23 件）と tests/trafficRearGap.test.ts（3 件）。[^tests-f]

- 前扉が標柱 ±0.6 m、左側面が車道端から 0.2〜0.8 m（片側 2 車線、寄せ 2.16 m）。片側 3 車線（3 m で頭打ち）でも前扉 ±0.6 m、道に対して 3° 以内でまっすぐ、発進後 25 m で車線から 0.3 m 未満（決める距離を延ばす前は 4.3° で落ちた）。
- 左合図から寄せ始めまで 3 s 以上、止まってから扉が動き出すまで 0.5 s 以上・開ききるまで 2 s、閉め始めてから 1.5 s で右合図、右合図から 3 s 以上で発進、発進後 25 m で車線から 0.3 m 未満、点滅 1.5 Hz、右合図の間に左は点かない。
- 早いと待つ（基準位置が 200 m 後ろのまま: 60 s で打ち切り）、時刻どおりなら待たない、基準位置が追いつくと 60 s より前にやめる。
- 寄せて止まっている間に setGraph しても生き残り、縁石からの間と前扉が保たれ、発進して終点にも止まる。
- 停車中のバスの後ろのセダンが後端から 1 m 以上空けて止まり、戻しまで追い越さない（BusPilot、一方通行で寄せ 0.53・2.16・3 m。スタブの 2.1・2.3・3 m）。2.3・3 m は直しの前に落ちることを確かめた。
  - 2026-12-05 訂正（fix/bus-stop-queue）: BusPilot の 3 m（片側 3 車線）の場合は「停車中に車体の間 0.5 m 以上で抜く」に書き換えた。1・2 車線は今までどおり。詳しくは末尾の「fix/bus-stop-queue」の「テスト」。
- 継ぎ目のすぐ先の停留所（標柱が継ぎ目の 10・15・22 m 先）: 前扉が標柱 ±0.6 m で、標柱の道に止まり、継ぎ目より手前では寄せない。直しの前は継ぎ目で止まって落ちることを確かめた。短い寄せ（寄せの終わりが止まる点、`to` 0）では車体が寄せに遅れ、左側面は車道端から 1.05・0.89・0.71 m（寄せ 2.15 m のうち 1.1〜1.4 m しか寄らない）。縁石は越えない。
- 発進の保護: 止まった自車には 90 s で見切る。前のバスは同じ向きだけ（`isAheadOnLine`）。記録の `doorOffM` が止まって 3 s 後の値。
- 発進の保護の純関数（右後方で 3 s 以内・4 s・止まっている・30 m 超・真後ろ（寄せ 2 m と 0.5 m）・横に並ぶ・対向・片側 1 車線の対向車線で止まっている自車（待たない）と同じ所で同じ向き（待つ））と、TrafficAI の上で「近づく自車が通り過ぎるまで待つ」「横に止まっている自車がいる間は待つ」。
- 始発: 最初のフレームから縁石側、待つ間ずっと扉が開いている、`running` で 1.5 s 後に右合図・その 3 s 後に発進、ログの `kind` が `first`。
- 終点: 止まってから 20〜22 s で `finished`。後ろのバスは前のバスの後ろで 15 s 以内に `queued` で停車して `finished`（`busAhead` が無いと 60 s 待つので 90 s で落ちる）。
- 純関数: 寄せが車道端から 0.35 m（片側 1・2 車線）、片側 1 車線で 0.53 m、片側 3 車線で 3 m に頭打ち、寄せの形の始まり、`BusBody` が扉の部品と方向指示器に当たる。

## PR F: ヘッドレスと負荷

`just check-transit-buses` に足した検査（preset の段）: 扉が開いたバスが 1 台以上、左右の合図が見えた、寄せ（すべての停車で寄せていて左側面が車道端から 0.2 m 以上内側、3 m で頭打ちでない停車は 0.8 m 以下）、すべての時間調整が 60 s 以内。Y の渋滞（main.ts の `standing >= 6` と同じ数え方）を、自車の位置と、停留所にいる各都営バスの 80 m 以内（プレイヤーがそこにいたら）で数え、バスの後ろ 40 m に同じ線で止まっている車の数も数える（合否にはしない）。時間調整は 120 s では起きないことがあるので、起きたことは合否にせず、テストで確かめた。[^qa-f]

（結果は下の「PR F の結果」。）

## PR F の結果

**レビューの直しの後（今のコードと検査、`just check-transit-buses`、2026-12-05 JST、壁時計 416 s）: 3 段を 1 回通して 18 の検査すべて合格。** doorOffM の検査は「止まった全部（`queued` を除く）が 1.0 m 以内」に締めた。停車 3（doorOffM −0.13・+0.75・+0.04 m、止まって 3 s 後の値。+0.75 は実データの標柱の射影で、テストの ±0.6 m の線より外）、shiftM 3・3・3、kerbGapM 0.50・2.44・1.14 m、扉が開いたバス 3 台、左合図 818・右合図 1,616 フレーム、時間調整 1 回（errM −360 m、60 s で打ち切り）。Y の渋滞は、停留所にいたフレーム 2,482 のうちバスの 80 m 以内で `standing >= 6` が 634 フレーム（26 %、最大 7 台）で、前の回（4〜6 %、最大 6 台）より多い。バスの後ろの列は今回も最大 1 台なので、増えたのは周りの信号待ちと考えているが、確かめていない。

その前に 3 回走らせた（レビューの直しの前）。そのうち、決める距離を延ばした後の版で 3 段を 1 回通して 18 の検査すべて合格（03:34〜03:41、壁時計 413 s）: 出現 9 回・9 便、停車 3（doorOffM −0.29・+0.59・+0.26 m、shiftM 3・3・3、kerbGapM 0.50・2.40・1.15 m）、扉が開いたバス 3 台、左合図 705・右合図 1,265 フレーム、時間調整 1 回（b1、errM −355 m、holdS 60 = 打ち切り）、clock・live は下と同じ。preset の停車は 3 回とも `kind: "stop"`。**始発・終点・`yieldS > 0` は 1 回も起きていない**（テストでだけ確かめた）。~~`queued` も起きていない~~ **訂正**: `queued` は 03:37 の回（clock か live の段、結果の stops は preset だけを載せるので見落とした）とレビューの回に 1 件ずつあった。どちらも時間調整で待つバス（holdS 36 s など）の 13 m 後ろで、前の都営バスによる正しい `queued`（doorOffM 13.5 m は標柱の手前で止まったため）。[^qa-f]

その前の 2 回（決める距離を延ばす前のコード。1 回目は寄せの検査の最初の版で 18 のうち 17 合格、2 回目は検査を直して preset を 180 s、11 すべて合格）:

| 段                          | 結果                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| preset（120 s）             | 出現 8 回・8 便、停車 3（doorOffM +0.05・+0.75・+0.28 m）、扉が開いたバス 3 台、左合図 692 フレーム・右合図 1,419 フレーム、見えているバスの速さを超えた動き 0.0004 m、グラフの作り直しの後のバス 5 台が shape の上。**時間調整 1 回**（b1、errM −354 m、holdS 60 = 打ち切り）                                                                                                                                                                                    |
| 〃                          | 寄せ: 停車 3 回とも shiftM 3 m（頭打ち）で kerbGapM 0.89・2.44・1.33 m。銀座の通りは片側 2〜3 車線以上で、TrafficAI の線（車線群の中央）から 3 m 寄せても車道端に届かない。最初の検査「0.2〜0.8 m の停車が 1 回以上」はこれで落ちた。頭打ちの停車は 0.8 m を超えて当然なので、検査を「全停車で 0.2 m 以上（縁石を越えない）・頭打ちでない停車は 0.8 m 以下」に直した。**頭打ちでない停車（0.2〜0.8 m の本来の検査）は銀座四丁目では起きず、テストでだけ確かめた** |
| clock                       | 跳び 4 回、出ているバスは最大 8・上限 10 を超えたフレーム 0、`uncaught_error` 0                                                                                                                                                                                                                                                                                                                                                                                   |
| live                        | 作った feed で live に乗り出ているバス 9、塞いで 90 s で時刻表に戻りバス 8、1 便の出現は最多 2 回（置き直し）                                                                                                                                                                                                                                                                                                                                                     |
| preset（180 s、直した検査） | 出現 11 回・11 便、停車 3（kerbGapM 0.92・2.46・1.32、どれも頭打ち）、扉が開いたバス 4 台、時間調整 1 回（60 s）、ほかも合格                                                                                                                                                                                                                                                                                                                                      |

**Y の渋滞（main.ts の `standing >= 6`）**: 180 s の preset で、都営バスが停留所にいたフレーム 2,981 のうち、そのバスの 80 m 以内で `standing >= 6`（プレイヤーがそこにいたら Y の渋滞になる）は 120 フレーム（4 %）、最大 6 台。最終の版（120 s）でも 2,288 のうち 133（6 %）、最大 6 台。バスの後ろ 40 m 以内に同じ線で止まっていた車はどちらも最大 1 台。自車の位置（停留所から 80 m より遠い）でも 50 / 5,873・35 / 3,855 フレームで最大 6 台で、信号待ちの列と同じ程度。停車中のバスの列が Y の渋滞を押し上げているとは言えないが、バス 1 台とその後ろの 1 台が数に入るので、信号待ちの 4〜5 台と重なると 6 に届く。直していない（main.ts の数え方を変えるかは PR G か利用者の判断）。

負荷（`node scripts/qa/perf.mjs --label prf-ginza --start 35.6717,139.7650`、`just measure-perf` と同じ。この作業木の開発サーバー、`?traffic=full`、昼晴れ・夜雨 各 20 s × 3 回、2026-12-05 03:24 JST、走らせる前のロードアベレージ 4.4）: 最長は昼 33.5・33.5・33.4 ms、夜雨 33.5・33.5・33.5 ms、50 ms 超のフレーム 0、出ていた都営バス 2 台。perf-baseline.md の線（PR E が測った基準の最大 + 25 ms = 75.1 ms）より下で、PR E の結果（50.1 ms まで）と同じ段。悪化なし。基準は PR E の 1 本をそのまま使い、この PR では main を測り直していない。負荷は決める距離を延ばす前のコードで測った（延ばした後は測り直していない。変わるのは停留所を決める距離だけ）。

## PR F: 設計から変えた所

- 止まる停留所を決める距離: 60 m ではなく `max(60, 4.4 + 35 + 3 s × 速さ + 5)` m（左合図の 3 s と 35 m からの寄せを両立させるため。上の「合図との兼ね合い」）。それでも近いときは 35 m より近くから寄せる。標柱の道より前では寄せ始めない。
- 「止まる位置」の停止点は車体の中心が止まる所として 35〜12 m を測った（前扉を標柱に合わせる式は PR E のまま）。
- 時間調整は e < −60 m で始め、基準位置が追いつく（e ≥ 0）まで（設計書は「最大 60 s」だけ）。
- `transit_bus_stop` を止まった時ではなく発車した時に出し、`kind`・`yieldS`・`shiftM`・`kerbGapM`・`queued` を足した。
- 終点の列と路上駐車の行き詰まりに「その場で停車」（`queued`、同じ向きの前の都営バスで 10 s・ほかは 90 s）を足した。設計書には無い。
- 都営バスの方向指示器は消えているとき発光 0（bus.glb の既定は 1）。
- `poleAhead` の継ぎ目の不具合を直した（PR E から。上の「継ぎ目のすぐ先の標柱」）。
- 止まった自車には 90 s で見切る（設計書は「待つ」だけ）。前のバスは同じ向きだけ数える。
- 記録の `doorOffM`・`kerbGapM` は止まって 3 s 後の値。
- 発進の保護の「右後方」を、バスの車線の中心から半車線手前まで（寄せの小さいバスでは真後ろも）、同じ向きの車だけとした（片側 1 車線では対向車線の中心がその帯に入るため）。

## PR G・T1 に渡すもの

- （以下 3 項は PR G で扱った。扱い方は「PR G」の節。）
- PR G（`chore/transit-cleanup`）: 汎用 bus の区間除外（`noGenericBus`）の配線、busstops.json と読み込みと出典行の削除は手つかず。`Transit` のコンストラクタの `_stops` も G で外せる。LED の行先は架空のまま（利用者の決定）。
- PR G に回すもの: 汎用の bus（交通の乱数で出るもの）の方向指示器は bus.glb の発光で常に光っている（都営バスだけ消した）。始発で 120 s 扉を開けて待つバスの後ろに列ができる（寄せても後続車は待つため。退行ではない）。
- PR G（か利用者）に判断してほしいこと: 寄せたバスの後ろの車は寄せの大きさに関係なく待つので、通りの途中の始発で 120 s 待つバスの後ろと、終点で `finished` になって見えている間止まり続けるバスの後ろに列が続く（終点の方は PR E でも車線の上で塞いでいたので退行ではない）。ほかに見てほしいこと: 片側 1 車線の道（寄せ 0.53 m）でのバスと路上駐車、`queued` の 90 s が信号待ちで出ていないか（`jq 'select(.event=="transit_bus_stop" and .queued)'`）。
- T1（`feat/traffic-kerb-pass`）: 上の「T1 への申し送り」。look() の輪の `consider` の直前が kerbPass の判断を足す場所。`laneSpot` は操縦役の `shiftAt(o, 0)` を右へ戻すので、自転車の操縦役が `shiftAt` で左端を走ると、follow の自転車も車線の上で拾われる（後ろで待つ）。抜く（free・pass）ときは `consider` を呼ばない。
- T1 で気を付けること: 対面の道では `placeCar` の向きを選べない（通し番号の偶奇で決まる、traffic-ai.ts の spawn）。後ろの車を確かめるテストは一方通行で置くか、置いた車の `dir` を先に確かめる（PR F の最初のテストはこれで何も確かめていなかった）。`laneSpot` は共有の一時ベクトル（`tmpSpot`）を返すので、`consider` の中ですぐ使い、持ち越さない（2 台分を同時に持つなら写す）。

# PR G: 後片付け（chore/transit-cleanup）

設計書 §3.3 の汎用 bus の区間除外の配線、busstops.json の削除、PR F からの残り。[^design-g][^code-g]

| ファイル                          | 変えたこと                                                                                                                                                                                        |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/transit/routeCover.ts`（新） | 純関数 `routeCover`: グラフの街路のうち都営の系統が載るもの。`coverShape`（shape の箱を読み込み時に 1 回）                                                                                        |
| `src/world/transit.ts`            | `carriesRoute(seg)`、グラフが変わった最初の `update` で作り直す覆い（`coverFor`）、QA 用の `rebuildCover()`。コンストラクタから使っていない `scene`・`world`・`stops` を外した                    |
| `src/main.ts`                     | `transit.attach` の直後に `traffic.noGenericBus = (seg) => transit.carriesRoute(seg)` の 1 行。busstops.json の読み込み・`data_loaded.busStops`・`new Transit(dem, frame)`                        |
| `src/game/vehicleModels.ts`       | `createVehicle` で方向指示器（`Indicator*`）の発光を 0 にした（警光灯と同じ）                                                                                                                     |
| `src/logEvents.ts`                | `transit_route_cover` を足し、`busstops_written` と `data_loaded.busStops` を消した                                                                                                               |
| 削除                              | `public/data/busstops.json`、`scripts/fetch-data.ts` の `buildBusStops`、`src/data/schema.ts` の `BusStopFileSchema`、出典の「東京都交通局 バス停情報」（credits.ts・i18n 3 言語・README 3 言語） |
| `scripts/qa/transit-buses.ts`     | preset の段に汎用 bus の検査 3 つと覆いの計時                                                                                                                                                     |

traffic-ai.ts は触っていない（`noGenericBus` の欄と spawn での判定は PR D で入っていた）。

## 汎用 bus を都営の系統が載る道に湧かせない（`noGenericBus` の配線）

- 判定（設計書 §3.3 のまま）: グラフが変わるたびに、近くの shape の辺を 50 m の格子（`COVER_CELL_M`）へ入れ、街路の 1/4・1/2・3/4 の点がすべて shape から 12 m（`COVER_NEAR_M`）以内なら「載っている」。高速道路（`isExpressway`）は数えない（都市高速の床版の真下に系統があっても、床版の上の汎用 bus は消さない）。
- 「近くの shape」: shape ごとの緯度経度の箱を読み込み時に作り、グラフの箱（街路の点の範囲 + 12 m を緯度経度にし、さらに 50 m 足す）と重なる shape の、箱が重なる辺だけを局所座標にする。同梱の 686 本・約 34,000 点を全部変換しないため。shape の点の間は最大 1,974 m あるので、辺は 50 m 以下に刻んで格子に入れる（端の点だけで入れると、長い辺の途中の道を落とす）。同じ shape の 2 つのパターン（`~2`）は 1 本として数える。
- 作るのは `Transit.update` の中（main.ts でグラフの差し替えの後、`traffic.update` の直前に呼ばれる）。新しいグラフで最初の汎用 bus が湧く前に間に合う。データの読み込み前は覆いが無く `carriesRoute` は偽（汎用 bus はどこでも湧く）。読み込み前に作った空の覆いを残さないよう、読み込み後の最初の `update` で作る。
- 覆いの座標は Transit の今の `frame` で作る（`routeOf` と同じ前提: グラフと frame は main.ts の recenter で一緒に替わる）。RoadGraph は frame を持たない。
- TrafficAI の乱数は変わらない: 湧かせない所で引いた bus は、同じ引きのまま普通の車になる（PR D の spawn）。
- `transit_route_cover { streets, onRoute, shapes, edges }` をグラフごとに 1 回出す。

なぜ照合器（routeMatch.ts）の答えを使わないか: 照合器は道路に出ているバスのパターンだけを、交差点ごとに照合する。汎用 bus はグラフのどこにでも湧く。

なぜ 3 点か: 系統の道と交差点で接するだけの横の道は片方の端だけが近く、系統の道から分かれていく道は真ん中が離れる。3 点とも近い道だけが系統の走る道。12 m は shape と地理院の中心線の距離の p95 10.8 m（[都営バス GTFS](toei-bus-gtfs.md)）より上で、1 本隣の並行の道（30 m 以上）より下。

分かっている取りこぼし: 系統の道を横切る 16 m 未満の短い道（3 点が 12 m 以内に収まる）も「載っている」になる。汎用 bus が湧かなくなるだけで、害は小さいと見て残した。

### テスト

tests/transitRouteCover.test.ts（7 件）:[^tests-g]

- 純関数: 系統の道と 8 m ずれた道は載る、30 m 離れた並行の道は載らない、交差点で接する横の道・横切る道は載らない、両端がグラフの外にある 1,600 m の辺の下の道は載る、高速道路は shape の真上でも載らない、途中から離れていく道は載らない。
- Transit を丸ごと（fetch をスタブにした小さな網、main.ts と同じ 1 行で配線、都営バスの便が無い 03 時）: 9 本の広い道のうち系統が載る 1 本には 20 通りの湧き方のどれでも汎用 bus が湧かず、他の 8 本には湧く。配線しなければ系統の道にも湧く（テストが区別できることの確認）。乱数の列（最後の通し番号）と、湧いた車の順と種類は同じで、系統の道で引いた bus だけが普通の車になる。

### 負荷

- Node（M2 Max、ロードアベレージ 3 前後、使い捨てのスクリプト）: 同梱の 686 shape と、銀座四丁目を中心にした 1.5 km 四方の碁盤の街路（40 m 間隔 2,888 本・25 m 間隔 7,320 本）で、温まった後の中央 0.54 ms（2,888 本）・0.98 ms（7,320 本）、最初の 30 回の中央 1.0〜1.6 ms・最大 4〜7 ms。近くの shape は 64 本・辺約 700。[^perf-g]
- ブラウザ（ヘッドレスの preset、実の銀座四丁目のグラフ）: 下の「PR G の結果」。

## busstops.json を消した

- 使われ方を全部見た: busstops.json は main.ts で読み、`Transit` のコンストラクタ（PR E から使っていない引数）と `data_loaded` の数に渡すだけだった。ミニマップ・HUD・Y の投稿・目的地の検索・ナビは読んでいない（ミニマップと HUD は PR E から台帳の位置、標柱は `public/data/toei-bus` の network.json）。移すものは無かった。
- 消したもの: ファイル、`scripts/fetch-data.ts` の `buildBusStops` と `busstops` の分岐（ODPT の `odpt:BusstopPole` の取得）、`BusStopFileSchema`、ログの `busstops_written` と `data_loaded.busStops`、出典の「東京都交通局 バス停情報」のリンク（credits.ts と i18n 3 言語の `{stops}`、README 3 言語）。
- 出典に残るのは ODPT の「バスロケーション情報」（リアルタイムの取得）・「バス関連情報」（GTFS、`public/data/toei-bus`）・「駅情報」（pois.json）。[データ・ソフトウェアの利用条件](licensing-decisions.md) の ODPT の行を直した。
- アセット台帳: `public/data` は台帳の外なので行は無い（`just check-assets` は変わらず合格）。

## PR F から回ってきたもの

| 項目                                                  | 決めたこと                                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 汎用の bus の方向指示器が常に光る                     | 直した（下）                                                                                                                                                              |
| 始発で 120 s 待つバスの後ろの列                       | 直さない（下）→ fix/bus-stop-queue で直した（2026-12-05、寄せ 2 m 以内で抜ける道だけ。対面 7.5 m と車線の中に止まったバスの後ろは残る、末尾の「fix/bus-stop-queue」の 4） |
| 左折の先 ~~6〜20 m~~ 6〜24 m の標柱で曲がる前に止まる | 直さない。原因と測った値を記録（範囲と最小の直しを 2026-12-05 に追記）                                                                                                    |
| 自車を 90 s で見切った後のバスが横の車を擦りうる      | 直さない（下）。測った値と帰属を 2026-12-05 に訂正                                                                                                                        |

### 方向指示器（直した）

- `createVehicle` が警光灯と同じく `Indicator*` の材質の発光を 0 にする。bus.glb・トラック・バイク・警察車両の glb は方向指示器に強さ 1 の発光を持たせていて、交通の車がみな橙に光っていた。点けるのは都営バスの `BusBody` だけ（2.5 / 0、PR F のまま）。自車は carModel.ts で別。
- 都営バスに限らず全部の型にした。なぜ: 交通の車は合図を出さないので、点いたままの方向指示器はどの型でも誤り。bus だけにすると同じ不具合をトラックに残す。
- T1（feat/traffic-kerb-pass）も vehicleModels.ts を触る。変えたのは `createVehicle` の警光灯の行の直後の 4 行だけ。
- ヘッドレスで、汎用 bus の方向指示器が点いたフレームを数えた（下の結果）。

### 始発で 120 s 待つバスの後ろの列（直さない → 2026-12-05 に一部直した）

**訂正（2026-12-05）**: fix/bus-stop-queue で直した（寄せ 2 m 以内で抜ける道だけ。対面 7.5 m と車線の中に止まったバスの後ろは残る、末尾の「fix/bus-stop-queue」の 4）。T1（kerbPass）が main に入ったので、下の (1) の「T1 の後にバスにも旗を立てる」をそのとおりにした。扉を開けて止まっている間だけ旗を立てる（`BusPilot.standingRider`）。通りの途中の始発は他の担当のログで出現 1,384 件のうち `waiting` の出現が 25 件（3 パターン、新橋の路上の標柱 0736-06・0737-05・0737-01）あった。詳しくは末尾の「fix/bus-stop-queue」。以下は PR G の時点の記録。

- 寄せたバスの後ろの車は寄せの大きさに関係なく同じ線で待つ（PR F の look() の直し、§3.5「同じ線で待つ」）。始発の 120 s 前から扉を開けて待つバスの後ろにも列ができる。
- 直さない理由: (1) 直すには、寄せて止まっているバスの横を後続車に抜かせることになる。それは T1 が作っている look() の kerbPass（旗と間隔で抜くかを決める）と同じ仕組みで、T1 の後にバスにも旗を立てるのが筋。G で look() を触ると T1 と重なる。(2) 退行ではない（PR E では車線の上で止まって塞いでいた）。(3) 始発の多くはターミナルでグラフでは通りの端だが、通りの途中の始発がどれだけあるかは数えていない。
- 代わりに考えたが採らなかった案: 始発で待つバスを出発の直前まで出さない。始発に止まっているバスが見えなくなり、時刻表どおりに出ていく姿が無くなる。

### 左折の先 6〜24 m の標柱（直さない）

（見出しは 2026-12-05 に「6〜20 m」から訂正。訂正の中身はこの節の末尾。）

- 原因（PR F の再レビューの読みのとおり）: 左折の先の標柱は角の内側、手前の道の終わりの横にある。`poleAhead` は鎖の道を手前から見て 25 m 以内の最初の道に射影するので、射影の足が手前の道の内側に落ち、曲がる前に止まる。`measure()` は進行方向の差だけなので doorOffM には出ない。
- 試した直し: 停留所の shape 上の距離がその道の `endM` より先で、標柱が次の道の方に近ければ次の道を採る（`poleAhead` の中だけ）。作り物の角（北へ 200 m → 西へ 200 m、車道 14 m）で、バスは確かに曲がった先の道に止まった。
- それでも採らなかった理由: 曲がった先で止まると、バスが車線に戻りきっていない。同じ作り物の角（2 本の道が折れ点で接するだけで、信号・交差点の形・曲がる経路を持たない。TrafficControl も null）で、停留所の無い所でも 10.5 m のバスは左折の後に中心線を越えて対向側へ最大 3.7 m 振れ、自分の車線に戻るのは曲がってから約 35〜40 m 先だった（標柱を 100 m 先に置いた回の、曲がった先の道の上での横の位置）。標柱 10・15・20 m 先で止めると、前扉と標柱の距離（地面の上）が 10.7・12.4・11.2 m、縁石からの間（kerbGapM）が 5.0・8.6・9.3 m で、中心線をまたいで斜めに止まった。直す前（曲がる前に止まる）は、同じ作り物で標柱 10・15・20 m 先のどれでも手前の道に、向きの差 1° で縁石から 0.32 m（寄せ 2.16 m）に止まり、前扉は標柱の足（角の手前、標柱から角を挟んで 10〜20 m）に来た（doorOffM 0.33〜0.52 m、直しを戻した後に測った）。悪い方を選ばないため、直しを戻した。
- 25 m より先の標柱は直す前から曲がった先の道に付くので、25・30 m でも同じ振れの中で止まる（同じ作り物で kerbGapM 5.5〜8 m）。左折の後の振れはこの PR の外（TrafficAI の大型車の曲がり方。下の「左折の後の振れ（pre_existing）」）。
- 直すなら: (1) 先に左折の後の大型車の振れを直すか（T1 の後の別の PR で直す予定、下）、(2) 標柱を次の道に付けたうえで、止まる点を「車体が曲がりきって車線に戻る所」（作り物では 40 m 先）より先へ延ばす（前扉は標柱を過ぎる）。
- テストに残したもの: 左折の手前 10・20 m の標柱は手前の道に止まり、前扉が標柱から地面の上で 4 m 以内（tests/transitBusStops.test.ts「a stop just before a left turn」）。次に直す人が、手前の標柱まで次の道へ渡さないための見張り。

#### 訂正と追記（fix/bus-stop-queue の triage、2026-12-05）

[^triage]

- 範囲は ~~6〜20 m~~ **6〜24 m**。origin/main 76fa9eb の複製で、同じ作り物の角の内側の縁石に標柱を置き、角から西へ 6・8・10・15・20・24 m のどれでも手前の道に止まった。前扉と標柱の地面の上の距離は 1.02・3.02・5.02・10.03・15.03・19.04 m、kerbGapM 0.71、向き 179.1°。25 m 以上は曲がった先に付く（25 m で kerbGapM 3.43、30 m で 2.44）。triage の判定役が測り直し、調査役の値と合った。曲がる弧（fix/traffic-turn-arcs）が入った後の値で、上の「直す前」の値（kerbGapM 0.32）とは版が違う。
- 頻度: network.json の shape を 12 m 窓で見て 60° 以上の左折を数えると、途中の停留所 10,706 のうち左折が標柱の 6〜24 m 手前にあるのは 16（標柱 10 本）、6〜20 m で 8（6 本）、4〜30 m で 44（21 本）。
- 害は崩せなかった: バスの先端は交差点の節の 7.95 m 手前で、信号の停止線（交差する道の幅の半分 + 6.5 m、この角では 18.5 m 手前、trafficControl.ts）より内側に入る。ただしテストが守っている「左折の 10 m 手前の標柱」でも先端は節の 9.15 m 手前で、同じく停止線の内側。角の先の標柱だけの害ではない。標柱は描かれておらず、バスは縁石に平行に止まる。
- 直すと決めたときの最小の直し（調査役の案 C。判定役が複製に入れて確かめ、この PR では入れていない）: src/transit/pilot.ts の `poleAhead` で、標柱が道の内側に射影され（along が道の長さ未満）、かつ `stopM > link.endM + 3` のとき roundCorner の印を付けて返す。`stopHalt` は、印があり、始発でも終点でもなく、まだその停留所に停車を決めていないとき `skip(k)` して次の停留所へ進む。約 12 行。
  - 作り物の角で、左折の先 6〜24 m の標柱は曲がる前に止まらず通過して終点まで走った。左折の手前 10・20 m の標柱と、先 25・30・40 m の標柱は直す前と同じ。transitBusStops・transitPilot・transitChurn・transitAhead の 52 件は合格。
  - 終点には効かない（終点は必ず止まる）。直しは複製から外してあり、出力のログも残っていないので、やるときはこの説明から書き直す。
  - 停車しない停留所が増える（`transit_bus_stop` が出ない）のが代わりに払うもの。
- 見落としていたこと（推測、走らせていない）: 終点が左折の 6〜24 m 先にあるパターンが shape の上で 691 中 50（6〜20 m で 40）。終点は必ず止まり、`finished` の後は見えている間そこに止まり続けるので、角の口で既知の 2 つの振る舞いが重なりうる。

### 左折の後の振れ（pre_existing、レビューの調べ、2026-12-05）

PR G のレビュー（Fable）が、上の 3.7 m の振れを車種と道幅を変えて調べた。[^review-g]

作り物の 90° の角（車道 14 m、1 台ずつ）で、中心線を越えた量:

| 車                                   | 中心線を越えた量                                    |
| ------------------------------------ | --------------------------------------------------- |
| BusPilot のバス                      | 3.69 m（車体の角 6.96 m、車線に戻るのは約 41 m 先） |
| 汎用の bus                           | 3.71 m                                              |
| 10t トラック                         | 4.20 m                                              |
| 汎用の乗用車                         | 1.02 m                                              |
| ホイールベースだけ 2.67 m にしたバス | 1.11 m                                              |

- ホイールベースで決まる。寄せ・BusPilot・速さには依らない。
- 車道 7.5 m で 2.65 m、20.5 m で 0.75 m。60° 以下の曲がりでは中心線を越えない。
- 実のグラフ（銀座）: 左折の交差点 2 か所でバスが 5.9 m（車体が対向側の縁石に届く）と 2.5 m 越えた。

原因:

- traffic-ai.ts の `drive`: pure pursuit の目標点が、手前の車線に沿ってノードまで進み、そこから次の車線の始まりへ跳ぶ。曲がる弧が無い。
- バスは次の車線の約 2 m 手前で初めて左へ切り始め、最小回転半径約 9 m で外へ膨らむ。
- コードは 5b4b75e（2026-10-05）から。
- 頻度の見積もり（推測）: shape に沿って 75° 以上の左折は約 4.4 km に 1 回。
- 第34条（左折はできる限り道路の左側端に沿って）に反する。
- ~~**T1 の後の別の PR で直す**: `aheadPose` に曲がる弧を入れる。~~ → 直した（下の訂正）。

#### 訂正: 曲がる弧で直した（fix/traffic-turn-arcs、2026-12-05）

[^turn-arcs]

- 上の原因の読みは正しかった。ただし直す場所は `aheadPose` ではなかった。`aheadPose` は cornerSpeed・bendSpeed が車線そのものの向きを読むのに使うので、そのままにした。
- 直したのは pure pursuit の目標点（`ahead`）と、車の居場所の基準（`pose`）。どちらも、曲がる道の上では src/world/trafficTurn.ts の弧の上の点を使う。
- 弧の作り方・速さ・確かめ方は [交差点の曲がり方](turn-paths.md) の「交通の車（TrafficAI）の曲がり方」に書いた。

作り物の角（1 台ずつ、信号なし）で中心線を越えた量（右折は交差点の外で数える）:

| 場所                  | 車     | 直す前  | 直した後 |
| --------------------- | ------ | ------- | -------- |
| 左折 90°・車道 14 m   | バス   | 3.69 m  | 0        |
| 左折 90°・車道 14 m   | 10t    | 4.22 m  | 0        |
| 左折 90°・車道 14 m   | 乗用車 | 1.02 m  | 0        |
| 左折 90°・車道 7.5 m  | バス   | 2.64 m  | 0        |
| 左折 90°・車道 7.5 m  | 10t    | 3.08 m  | 0        |
| 左折 90°・車道 20.5 m | バス   | 0.72 m  | 0        |
| 左折 90°・車道 20.5 m | 10t    | 1.37 m  | 0        |
| 左折 119°・車道 14 m  | バス   | 13.21 m | 0        |
| 左折 119°・車道 14 m  | 10t    | 14.18 m | 0        |

- 車道 7.5 m では、バスと 10t の車体が鋭い縁石の角を 0.79・1.27 m 削る（直す前は 2.13・2.91 m）。中心線を守る方を先にした。
- 交差点に入る速さ（中心が節点に最も近づいた時）: バス 4.86 → 4.17 m/s（15 km/h）。
- 実のグラフ（銀座四丁目の周りの 52 か所）の数は turn-paths.md にある。
  - 両方の道が 14 m 以上の 6 か所: バスは最大 2.48 → 0.04 m（初めの版は 0.18 m。レビュー後の直しの値）。
  - 7.5 m 以下の道が絡む所: まだ越える（下の「残っていること」）。
    - 2026-12-05 追記: 汎用の大型車は、幅員 2.5・4.3 m の道へは、先へ続く幅員 9 m 以上の出口が他に無いときしか入らなくなった（feat/traffic-heavy-routes）。BusPilot の都営バスは路線どおりに走るので、路線が狭い道を通る所では残る。[^heavy-routes]
- レビューの 5.9 m・2.5 m の 2 か所は、場所が記録に無いので特定できていない。52 か所の中に入っているかは分からない。
- 左折の先 6〜24 m の標柱（上）は、まだ見直していない（範囲と最小の直しの記録は上の「訂正と追記」）。

### 自車を 90 s で見切った後（直さない）

- 止まった自車を 90 s 待った後、バスは普通の速さで出る。バスの look は中心より後ろに並ぶ車を拾わないので、~~寄せ 2.2 m では横の車と 0.01 m まで近づく（PR F のレビューの読み）~~ 横の自車に重なりうる（下の訂正の表）。
- 直さない理由: ゆっくり出しても横へ出る道筋は変わらず、擦るかどうかは変わらない。~~直すなら「横に重なる車がいる間は出ない」だが、~~ それ（横に重なる車がいる間は出ない）は 90 s の上限（置いたままの自車でバスと後ろの列が永久に止まる、PR F のレビューの指摘）を取り消すことになる。横の車を拾う look の幅は T1 が触る所。~~接触したときの違反の帰属は確かめていない。~~（直す案と帰属は下の訂正）

#### 訂正（fix/bus-stop-queue の triage、2026-12-05）

[^triage]

コードは変えず、文書だけ直す（判定: 直さない。利用者が当たる条件が狭く、当たっても違反も事故も付かない）。

1. 測った値（origin/main 76fa9eb、箱どうしの分離軸の離隔、自車の箱 1.8 × 4.6 m。判定役の再現）。バスは 90.4 s で出る。幅 24 m・片側 2 車線・隙間 0・自車の中心がバスの中心の 0.5 m 後ろで −0.135 m（負は重なり）、幅 30 m・片側 3 車線で −0.189 m。
   - 重なるのは、自車の中心がバスの中心より 0〜4 m 後ろのときだけ（6 m 後ろで 0）。
   - 横へ詰まる量は停留所の先に残る道の長さで決まる（`pullOutLength` が戻しを 8 m まで縮めるため）。自車とバスの横の隙間が下の表の値より小さいと重なる。PR F のレビューと調査役の「隙間 0.25 m 未満に限る」は 600 m の一本道だけで測った値で、一定の数ではなかった。

     | 停留所の先に残る道 | 片側 2 車線（寄せ 2.16 m） | 片側 3 車線（寄せ 3.0 m） |
     | ------------------ | -------------------------- | ------------------------- |
     | 25 m 以上          | 0.14 m                     | 0.19 m                    |
     | 19.4 m             | 0.19 m                     | 0.26 m                    |
     | 16.4 m             | 0.23 m                     | 0.33 m                    |
     | 12.4 m             | 0.31 m                     | 0.44 m                    |
     | 8.4 m              | 0.39 m                     | 0.55 m                    |

   - 隣の車線の中央に止めた自車（隙間 1.64 m と 0.855 m）は、残る道 8.4 m でも当たらない（最小の離隔 1.24 m と 0.31 m）。
   - 隙間 0 の 2 車線は交通の線の真上（車線の中心から −0.01 m）で、交通の車の列に並べばそこに止まる。稀なのは横の位置ではなく、90 s 止まり続けること（ゲームの赤は最長 60 s）と、中心がバスの中心の 0〜4 m 後ろにあること。
2. 違反の帰属はコードの読みで確かめた: 自車は止まっているので `judgeVehicleBlow` の `isAccident` は false（src/game/vehicleBlow.ts:36-40、STANDING_KMH 1）。`noteTrafficContact`（src/main.ts:3000。#173 の後の origin/main 055c8b9 の行、2026-12-06 に 2994 から 2996、2996 から 3000 と直した。中身は同じ）は `traffic_contact` を `isAccident: false` で書くだけ。接触は自車の違反にも事故にもならない。
   - 触れた後の動きは走らせていない（探針に自車の物理の体が無い）。読みでは、触れるとバスが `shoved` になり（massContacts.ts:346）、止まって 2 s 以上待ってから走り直す（traffic-ai.ts の shove と hold）。横に近づく速さは約 0.07 m/s で 0.3 m/s 未満なので、当たりの記録（blow）は付かない（massContacts.ts:347）。何度か触れ直すかは見ていない。
3. 直す案は「横に重なる車がいる間は出ない」だけではなかった。第三の案（横の戻しを遅らせて、寄せたまままっすぐ出る）を調査役が試作し、判定役が測り直した。
   - 効き: 重なりは −0.19 → −0.04 m に減る。
   - 害: 継ぎ目まで 19.4 m の停留所で、寄せを 2.02 m（片側 3 車線は 2.82 m）残したまま継ぎ目を越える（今は 0.32 m と 0.45 m）。`pullOutLength` の「交差点をまたがない」を破る。
   - 道が短い所ほど重なりは大きいのに、まっすぐ出る道が無いのでこの案は効かない。採らない。
   - 試作の検証の「隙間 0.4 m 以上はバイト一致」は成り立たなかった（右の帯の全部に掛かり、隙間 0.4 m で最小の離隔が 0.264 → 0.368 m に、3.0 m でも道筋が変わる）。
4. 別件: 自車の中心がバスの中心より前（0〜3 m、隙間 0〜1.5 m）だと、見切りの後も 130 s 動かない（130 s まで見た。「永久に」は look の読みからの推測）。`stage` は null で操縦役は発車済み、止めているのは TrafficAI の look。交通一般の「前に止まった車を待つ」と同じ。

- それでも後でコードを直すなら（試作のままでは出さない）: 助走を残る道に収める（`runM` は max(0, 残る道 − 8) まで、`len` は `pullOutLength(残る道 − runM)`）。掛ける相手を横の隙間が小さい車に絞る（それにはバスの半幅を `YieldBus` に足す）。テストは片側 3 車線の配置（直す前 −0.04 m で符号が変わる）と、継ぎ目の近くで寄せを残さないことの 2 件。触るのは src/transit/pilot.ts・busStop.ts・tests/transitBusStops.test.ts。

## PR G の結果

ヘッドレス（`just check-transit-buses http://localhost:5291/tokyo-od-game/`、この作業木の開発サーバー、2026-12-05 05:08〜05:15 JST、壁時計 412 s、ロードアベレージ 3 前後）: 3 段を 1 回通して **21 の検査すべて合格**（PR F の 18 に PR G の 3 を足した）。[^qa-g]

| 項目                             | 結果                                                                                                                                                                                                                                              |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 覆い（銀座四丁目の実のグラフ）   | 街路 2,008 本のうち都営の系統が載る 322 本（16 %）。近くの shape 67 本・辺 709。プレイ中に出会ったグラフ 2 つ（作り直しの前後）とも同じ数                                                                                                         |
| 覆いを作る時間（ページで 20 回） | 中央 0.7 ms、20 回の最初と最大 2.8 ms（覆いができた後の作り直し。下の訂正）                                                                                                                                                                       |
| 汎用 bus                         | 湧いた所で見た汎用 bus 4 台、そのうち都営の道に湧いたもの 0。方向指示器が点いたフレーム 0                                                                                                                                                         |
| PR E・F の検査                   | 出現 8 回・8 便、停車 3（doorOffM ±1.0 以内、shiftM 3・3・3、kerbGapM 0.50・2.44・1.14 m）、時間調整 1 回（60 s 打ち切り）、clock の上限超え 0、live で 9 台 → ODPT を塞いで 85 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0 |
| Y の渋滞（参考）                 | 停留所にいたフレーム 2,581 のうちバスの 80 m 以内で `standing >= 6` が 144（6 %、最大 6 台）。バスの後ろの列は最大 1 台                                                                                                                           |

- **最終のコード（レビューの nit を直した後）でもう一度**（2026-12-05 05:46〜05:53 JST、壁時計 411 s）: 3 段を通して 21 の検査すべて合格。出現 9 回、停車 3、汎用 bus 4 台（都営の道 0・方向指示器が点いたフレーム 0）、覆いの作り直しは中央 0.7 ms・最初と最大 2.7 ms、都営バスの走った 1,765 m のうち覆いの上 100 %、live で 9 台 → ODPT を塞いで 90 s で時刻表に戻り 8 台。
- 覆いが実の都営の道を覆えているか（汎用 bus の検査とは別の数え方）: preset だけをもう 1 回走らせ（05:19〜05:25 JST、14 の検査すべて合格、覆いの時間は中央 0.7 ms・最初 2.6 ms）、都営バスが走った距離のうち覆いが「載っている」とした街路の上だった割合を数えた。1,700 m のうち 100 %（`toeiOnRouteShare` 1.00、合否にはしていない）。銀座四丁目の 120 s・8 便の分だけで、上下分離の大通りや shape が 12 m を超えて外れる所（品川埠頭など）では見ていない。
- 4 台は少ない。銀座四丁目の周りの広い道（汎用 bus が湧く幅 9 m 以上）はほとんどが都営の道で、汎用 bus は横の道にしか湧かない。「都営の道に湧かない」が 4 台で合格したことは、配線が効いていることの弱い証拠にとどまる。湧かないことの強い証拠は単体テスト（配線しなければ同じ乱数で都営の道に湧く）。
- 覆いの時間は、設計書の見積もり（1 ms 未満）に中央では収まり、20 回の最初は 2.8 ms だった。作るのはグラフが替わるとき（約 300 m ごと）の 1 回だけで、そのフレームは道路網の差し替えで元々重いので、それでよいと判断した。
- **訂正（レビューの指摘、2026-12-05）**: 当初「最初の 1 回が 2.8 ms（2 回目の走らせ方で 2.6 ms）」を冷えた状態の値のように書いたが、ページで計ったのはプレイ中に覆いが 2 回作られた後の作り直しで、冷えた最初の 1 回ではない。冷えた最初の 1 回は測っておらず、Node の最初の 30 回の最大 4〜7 ms に近いと見るのが妥当。グラフごとに 1 回なので扱いは変えない。
- 負荷（`just measure-perf`）は測り直していない。足したのはグラフごとに 1 回の覆いと、湧く bus 1 台ごとの Set の引き 1 回だけ。

## PR G: 設計から変えた所

- `noGenericBus` の配線は設計書どおり main.ts の 1 行。覆いは Transit が持つ（設計書は置き場所を決めていない）。
- 高速道路の区間は覆いに入れない（設計書に無い）。
- 方向指示器は bus だけでなく createVehicle の全部の型で消した。
- 左折の先の標柱は直さず記録した（上）。

# fix/bus-stop-queue: 停留所のバスの後ろの列と、寄せきる前に止まったバスの通り抜け（2026-12-05）

triage（調査役と判定役、origin/main 76fa9eb）が「直す」とした 2 件と、その直しを対面の道で掃引して見つけた 3 件目、レビューで見つけた 4 件目（寄せが look の帯を超える抜きでの重なり）、2 回目のレビューで見つけた 5 件目（2 台目の都営バスの重なり）、3 回目のレビューで見つけた 6 件目（バスを抜くために右へ出る車が右横・右後ろの自車に入る）を直した。3 回目のレビューの後に origin/main（#169〜#172）へ rebase した。[^triage][^code-q][^tests-q][^review-q][^review-q2][^review-q3]

| ファイル                        | 変えたこと                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/world/traffic-ai.ts`       | `AiCar.shiftLag` と `lagOf`（体が寄せに遅れている量）、`laneSpot` はその分を引いて戻す。`CarPilot.standingRider`（任意）、`riderOf`、`ridersNow`・`isHeldBy`・`STAY_BEHIND`（旗が下りたバスを、まだそれへの決定を持っている車だけに残す）、`STANDING_PASS_MAX_SHIFT_M`（止まっているバスは 2 m より大きく寄って抜かない）、`riderSights` の `isBusBehindBus`（都営バスは旗の立ったバスを量らない）、`isRightClear`（止まっているバスを抜くために右へ出る前に、右横・右後ろの車を見る） |
| `src/transit/pilot.ts`          | `BusPilot.standingRider`: 扉を開けて止まっている間（`stage` が `standing`）だけ「左端で止まった自転車」と同じ旗を返す                                                                                                                                                                                                                                                                                                                                                                  |
| `src/world/trafficKerb.ts`      | `OUT_TOLERANCE` を export（`weighRider` が「まだ出きっていない」を同じ値で読む）                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/logEvents.ts`              | `traffic_kerb_pass`・`traffic_kerb_follow` の説明に、相手が止まっている都営バスのこともあること（riderId の見分け方）と、バスの `noRoom` の意味を足した                                                                                                                                                                                                                                                                                                                                |
| `tests/transitBusStops.test.ts` | 下の「テスト」                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

## 1. 寄せきる前に止まったバスを後ろの車が通り抜けた（`shiftLag`）

- 起きていたこと（判定役が 76fa9eb の複製で再現）: 一方通行の片側 3 車線（寄せの上限 3 m）で、Transit の置き方どおりに置いたバスの車体を、後ろのセダンが 10 m/s で通り抜けた。
  - 待っている便を始発の標柱の 8 m 手前に速さ 0 で置く: 中心間の最小 0.88 m、セダンは一度も止まらない。
  - 走っている便を停まる標柱の 15・20・25 m 手前に 6 m/s で置く: 0.88・0.92・1.03 m。8 m/s で 20・30 m 手前: 0.885・0.974 m。
  - 12 m 以下と 30 m 以上、片側 2 車線（寄せ 2.15 m）では起きない。
- 原因: `laneSpot` は操縦役の言う寄せの分だけバスを右へ戻して車線の上に置く。短い距離で寄せると体は寄せに追いつかない（例: 寄せ 2.64 m と言い、体は車線から 0.21 m）。戻した点は車線の右 2.43 m で、look の幅 2.2 m の外に出て、後ろの車の `lookGap` が null になる。止まると寄せが固まるので、停車中ずっと見えない。言った寄せと体の差が 2.2 m を超えると起きる（測った差 2.30〜2.55 m）。
- 直し: 毎フレーム、車が走る前に `pose()` の点（車線に寄せを足した点）から体が右に残っている量を測り（`shiftLag`、操縦役のある車だけ）、`laneSpot` は `max(0, 寄せ − shiftLag)` だけ戻す。体が実際に車線より左にいる分しか戻さないので、戻した点は車線の上に来る。寄せより多くは戻さない（体が寄せより左にいるときは今までどおり）。
- Why not `laneSpot` の中で `lanePoint` を呼ぶ: 自転車も操縦役つきで、見る車と見られる車の組の数だけ毎フレーム Vector3 を 2 つ作る。`pose()` は車ごとに毎フレーム作っている（判定役は両方の形を試し、結果は同じだった）。
- `shiftLag` は車を作る時に全車 0 で持たせる（2 か所の作り方の `pilot` の隣）。初めの版は任意の欄で操縦役つきの車にだけ後から足していたので車の形が 2 種類になり、tests/bicycles.test.ts の「riders spawned on a grid of 9 m and 4.3 m streets」が main より約 23 % 遅かった（レビューが main と交互に 5 回ずつ: 1.60〜1.82 s と 1.24〜1.37 s。look などの呼び出し回数は同じで、動きの差ではない）。直した後の計測は下の「テスト」。
- 測った値（このテスト）: 始発の標柱の 8 m 手前に速さ 0 で置いた便は、体が車線から 0.16 m・言った寄せ 2.46 m で止まる。扉を閉め始めた時に 35 m 後ろに置いたセダンは、バスの後端の 2.6 m 後ろで止まり（0.08 m/s まで落ちて這う）、バスが車線に戻るまで待つ。
- 走っている便（判定の (b)、レビューの指摘で足したテスト）: 停まる標柱の 20 m 手前に 6 m/s で置いた便は、体が言った寄せに 2.55 m 遅れて止まる。35 m 後ろに 10 m/s で置いたセダンは後端の 2.47 m 後ろで止まり（車体の間の最小 2.39 m）、バスが車線に戻るまで待つ。レビューの探針（片側 2・3 車線 × 手前 12〜30 m × 6・8 m/s × 後ろ 25〜50 m の 60 組）を直した後のコードで走らせ直した値は下の 4。
- 直していないこと: 体が届かなかった寄せから発車するので、戻しの始めにバスが左へ振れる（8 m 手前に置いた回で 0.16 m から 0.97 m、判定役の値）。今もある振る舞い。

## 2. 扉を開けて止まっているバスの横を抜く（`standingRider`）

- 起きていたこと（判定役の再現）: 一方通行で、始発の標柱の上に置かれて待つバスの後ろに 6 s ごとに 1 台来ると、片側 1・2・3 車線のどれでも 54 s で 8 台が止まって並んだ。待ちは最大 120 s（schedule.ts `BEFORE_START_S`）。
- 直し: `CarPilot` に任意の `standingRider(car)` を足し、`BusPilot` は `call.stage` が `standing` の間だけ `{ halfWidth: 車幅の半分, isYielding: () => true }`（1 つを使い回す）を返す。TrafficAI は「相手の車」を読む 3 か所（`kerbRiders` の絞り込み・`riderSights` の rider・`weighRider` の `isRiderYielding`）を `riderOf(o) = o.kerbRider ?? o.pilot?.standingRider?.(o) ?? null` にした。「自分」を読む 4 か所（`tickFollowed`・`planTurn` の `isKerbRider`・look の `isPasser`・`kerbLook` の `isWeighing`）は `kerbRider` のまま（走るバスは今までどおり自転車を抜く側）。ただし都営バスは旗の立ったバスを量らない（2 回目のレビューの指摘、下の 5）。
  - 抜くかどうか・どれだけ寄るか・速さは T1 の kerbPass のまま（間隔と道の余地で決まり、寄せの大きさでは決めない）。止まっているバスは「端に寄って止まった自転車」（第27条第2項）と同じ扱いで、0.5 m 取れず中央を越えられない所では 0.2 m 空けて 10 km/h で這って抜く（`YIELD_PASS`）。
  - Why not 扉を閉める間と右合図の間も旗を立てる: 判定役が試し、右合図を出したバスの横を抜き始める車が出た（第31条の2、設計 §3.5）。
  - Why not `AdoptSpec.kerbRider` をバスに渡す: 固定の値なので、走っているバスも「左端の自転車」になり、発進して戻るバスの横を後ろの車が抜く。走るバスが自転車を抜く側の判定（`kerbLook` の `isWeighing`）も止まる。
- 結果（このテスト、始発で待つバスの 100 m 後ろに 6 s ごとに 7 台）: 一方通行の片側 2・3 車線、対面の車道 ~~7.5 m（中央を越えて抜く）・~~14 m（自分の側の中で抜く）で 7 台とも待っている間に抜け、後ろに止まる車は 0。車体の間は 0.5 m 以上。対面の 10.25 m・はみ出し禁止では 0.34 m 空けて 10 km/h 以下で這って抜ける。一方通行の片側 1 車線（車道 4.25 m、寄せ 0.53 m）は余地が無く、今までどおり 3 台以上が後ろで待つ。
  - **訂正（レビューの指摘、2026-12-05）**: 対面の車道 7.5 m（寄せ 0.53 m のバスを中央を越えて 2.7〜3.0 m 寄って抜く）と、標柱の手前で車線の中に止まったバス（片側 2・3 車線、2.5〜3.4 m 寄って抜く）では、抜いた車が停留所の先の列で look の帯の外に残り、重なった。寄せが 2 m を超える抜きは「後ろに付く」にしたので、この 2 つの場面では main と同じく全車が後ろで待つ（下の 4）。
- 付いてきた車: 片側 3 車線（寄せ 3 m）では、付いてきて後ろで止まりかけた車も、停車中に車体の間 0.5 m 以上で抜く。片側 2 車線（寄せ 2.15 m）と片側 1 車線は、すぐ後ろで止まった車に横へ出る余地が無く（止まっていると横へ動けない）、今までどおり後端から 1 m 以上後ろで待つ（テストは 1・2 車線のまま）。
- ~~乱数は引かない。~~ 湧きの乱数は引かない。近くの車の道選びは早まる（レビューの指摘で 2026-12-05 に訂正。コードの読みで、測っていない）: 止まったバスの近くでは `riderSights` が `lanePath` を 42 m 先まで引き（look は約 25 m）、操縦役のない車の `upcoming` が `c.serial` を早く進める。巡航の速さは `c.serial % 5` で決まるので、その車の巡航の速さが変わる時点が早まる。湧きの乱数列（`this.serial`）は変わらない。`kerbRider` を traffic-ai.ts の外で読むのは scripts/qa/bicycles.ts だけで、欄は変えていない。自動運転（AutoDriver.kerbRiders）は別の経路で、バスを抜く相手にしない（変えていない）。

## 3. 旗が下りた時に横にいた車が、バスの前の角へ戻った（`ridersNow`・`isHeldBy`・`STAY_BEHIND`）

2 の直しを、判定役が測った一方通行に加えて対面の道で掃引して見つけた（この PR の中の不具合で、main には無い）。[^probe-q]

- 起きていたこと: 扉を閉め始めた（旗が下りた）フレームで、バスが `kerbRiders` から外れ、その車の `sights` から消える。trafficKerb の「横に並んでいる間は左へ戻らない」（`stepKerb`）は `sights` にいる相手にしか効かないので、横にいた車は掛け金を失って 0.8 m/s で自分の線へ戻り、バスの前の角に入った。
  - 掃引（始発で待つバス、6 s ごとに 1 台、発車の時刻を 30〜36 s で 0.1 s 刻み、21 の組）の最小の車体の間: 対面 10.25 m・はみ出し禁止の乗用車 −0.161 m（重なり）、11.75 m・はみ出し禁止の乗用車 −0.027 m・8 m × 2.49 m の大型 −0.067 m、10.25 m の交通のセダン 0.012 m、一方通行の片側 2 車線の乗用車 0.211 m・大型 0.273 m、対面 7.5 m の大型 0.151 m（抜いた直後にバスの鼻先 0.15 m に戻った）。
- 直し: 毎フレームの `kerbRiders` に、旗が下りていても、どれかの車の記憶がまだ指しているバスを残す（`ridersNow`）。記憶は 3 つ: 横で掴んでいる決定（`kerb.latch`）、抜くと決めて出ている・出ている途中（`kerb.last`）、間に合わず下がっている（`kerb.dropping`）（`isHeldBy`）。`riderSights` はそれをその車にだけ見せ、量り直しには kerbPass ではなく「後ろに付く」（`STAY_BEHIND`）を返す。横にいる車は掴んでいた決定のまま、後端がバスの前端を 3 m 過ぎるまで寄せを保って抜ける。まだ横に来ていない車は後ろに付き、穏やかに止まれなければ寄せを保って下がる（T1 の規則のまま）。新しく抜き始める車は無い。
  - 3 つとも要る（対面 11.75 m・はみ出し禁止、4.6 m の乗用車を 6 s ごと、発車を 30〜36 s で 0.1 s 刻み）: 掴んでいる車だけに残すと、抜こうと出ていた車が旗の下りたバスを見失って線へ戻り、31.9 s で −0.027 m（重なり）。`last` だけ外しても −0.027 m、`dropping` だけ外すと −0.019 m。3 つとも残すと最小 0.541 m。
  - `STAY_BEHIND` が要る理由: 見せたバスを kerbPass で量り直すと、出ていた車がそのまま抜き続け、61 件のうち 31 件で扉を閉め始めた後に横に来ていなかった車がバスの出る前に抜いた。
  - Why "noRoom": kerbPass の follow の理由はログ（`traffic_kerb_pass`・`traffic_kerb_follow`）の enum でもあり、「発車する」を表すものが無い。バスがこれから出ていく所が、車が抜ける余地だったので最も近い。enum を足すと kerbPass.ts と logEvents.ts と自動運転にまで広がる。
  - 掃引の後（同じ 21 の組）: 最小 0.344 m（10.25 m の這う抜き。這う抜きの間隔そのもの）、這わない組は 0.54 m 以上（11.75 m・はみ出し禁止の乗用車）。
- テストの掃引は 2 つ。(1) 2 s ごとに 1 台（次の車が、前の車がまだ横にいる間に来る）、発車の時刻を最初の車の鼻がバスの後端に来た時から 0.2 s 刻み（這う抜きは 14 s まで、それ以外は 8 s まで）。最小は一方通行の片側 2 車線の大型 0.894 m、~~対面 7.5 m の大型 0.847 m、~~10.25 m・はみ出し禁止のセダン 0.342 m、11.75 m・はみ出し禁止の大型 0.454 m。(2) 上の 11.75 m・はみ出し禁止の乗用車の 61 件。最小 0.541 m。
  - 対面 7.5 m の大型の 41 件は、4 の直しの後に掃引から外した。車が後ろで待つので、最初の車の鼻がバスの後端に来ず、発車の時刻が決まらない。

## 4. 寄せが look の帯を超える抜きで、停留所の先の列に重なった（`STANDING_PASS_MAX_SHIFT_M`）

この PR のレビューが 2 の直しの上で見つけた（この PR の中の不具合で、main には無い）。[^review-q]

- 起きていたこと: 旗の立ったバスを 2.5〜3.4 m 寄って抜く道で、停留所の先に止まった列（赤信号の列の最後尾）があると、抜いた車は線へ戻りきる前に止まり、線から 2.4〜3.1 m 右に斜めに残った。look は自分の位置と車線の線から 2.2 m 以内しか拾わないので、発車したバスも後ろの車もその車を見ずに進んだ。対面の車道 7.5 m では、待ちの間ずっと 7 台中 4 台以上が対向車線の中に並んで止まった。
  - 道は 2 つ。対面の車道 7.5 m（寄せ 0.53 m のバスを中央を越えて抜く。寄せ 2.7〜3.0 m）と、一方通行の片側 2・3 車線で始発の標柱の 8 m 手前に置かれ、車線の中に止まったバス（寄せ 2.5〜3.4 m）。
  - レビューの値（バスの 20〜50 m 先に止まった車を 1 台置き、6 s ごとに 7 台、箱どうしの分離軸の離隔、負は重なり）:

    | 道                        | 後ろの車                   | 重なった回 | バスと車の最小 | 車どうしの最小   | main                                                           |
    | ------------------------- | -------------------------- | ---------- | -------------- | ---------------- | -------------------------------------------------------------- |
    | 対面 7.5 m                | 大型 8 m                   | 14/14      | −1.261 m       | −1.673 m         | 0 回（2.47 / 2.5 m）                                           |
    | 対面 7.5 m                | 乗用車 4.6 m               | 13/14      | −0.412 m       | −0.937 m         | 0 回                                                           |
    | 対面 7.5 m                | 交通のセダン（`placeCar`） | 14/14      | −0.438 m       | −1.093 m         | 0 回                                                           |
    | 一方通行 2 車線・8 m 手前 | 乗用車・セダン             | 12/14      | 0.29 m         | −0.868・−0.978 m | 0 回（2.36 / 2.5 m）                                           |
    | 一方通行 3 車線・8 m 手前 | 3 種とも                   | 14/14      | 0.04〜0.68 m   | −0.896〜−1.455 m | 車どうしは 0 回（バスの通り抜け −2.2〜−2.6 m は 1 で直した分） |

  - 車 1 台でも出た: 対面 7.5 m で大型 1 台と 28・32 m 先の列の最後尾で −0.386・−0.85 m、乗用車 1 台と 24 m 先で −0.157 m。同じ寄せで、隣の車線に止まった自車にも 0.11〜0.44 m 重なった（一方通行 2・3 車線・8 m 手前、自車がバスの中心の 6〜14 m 後ろ）。標柱の上に寄せきったバスでは 0.57 m 以上空いた。
  - 自分の側の中で抜く道（一方通行 2・3 車線の寄せきったバス、対面 14 m、10.25 m・11.75 m のはみ出し禁止）は同じ探針で重ならなかった（バスと車 0.342 m 以上、車どうし 2.37 m 以上）。
- 原因: kerbPass は抜いた先に線へ戻る余地を見ない（T1 の規則で、自転車の相手でも同じ。自転車では寄せが帯の内に収まるためか、重なりは測っていない）。
- 直し: `weighRider` の最後で、相手が操縦役の旗（`kerbRider` が null、つまり扉を開けて止まっているバス）で、決定が pass かつ寄せが `STANDING_PASS_MAX_SHIFT_M`（2 m、look の帯 2.2 m の 0.2 m 内。レビューの探針と同じ値）を超えるなら「後ろに付く」（follow、`noRoom`）を返す。2 m 以内で抜いて列で止まった車は、後ろの車とバスの look の帯に入る。
  - Why not `mayTryCross` に「相手が自転車のときだけ」を足す（バスの横では中央を越えない）だけ: 対面 7.5 m は直るが、車線の中に止まったバスの分（上の表の下 2 行）が残った（レビューが複製で確かめた）。
  - Why not 自転車にも掛ける: 寄せが帯の内に収まり、この PR では T1 の規則を変えない。
  - Why not kerbPass に抜いた先の余地を見させる: kerbPass は自動運転（AutoDriver）と共有する純関数で、先の車の並びを入力に持たない。直しが kerbPass.ts と自動運転にまで広がる。
- 効き（直した後のコードで、レビューの探針を走らせ直した。値はレビューの複製の同じ直しと同じ）:[^probe-q2]
  - 表の探針（126 回: 一方通行 2・3 車線の 8 m 手前と対面 7.5 m × 大型・乗用車・セダン × 列の最後尾 20〜50 m × 列が止まったまま・68 s に動く）: 重なり 0。バスと車の最小 0.68 m、車どうし 2.445 m。直す前は 107 回が重なった。
  - 車 1〜2 台（60 回、対面 7.5 m）: バスと車 2.47 m 以上、車どうし 2.5 m（直す前は最小 −0.85 m と −1.304 m）。
  - 走っている便を標柱の 12〜30 m 手前に置く判定の (b)（60 回）: 車体の間の最小 0.835 m（寄せきって止まったバスの横を抜く回）。寄せに 2.2 m より大きく遅れて止まった 18 回は、後ろで待って 2.32 m 以上。
- 代わりに払うもの（2 の直しの範囲が狭まった）: 対面の車道 7.5 m と、車線の中に止まったバス（標柱の 8 m 手前、一方通行の片側 2・3 車線の乗用車とセダン）の後ろでは、main と同じく全車が後ろで待つ（始発の 120 s の列が残る）。始発で待つバスの後ろに 6 s ごとに 7 台（列の最後尾なし）で、この直しの前は 7 台とも抜けていた（車体の間 0.31〜0.98 m）のが、7 台とも後ろに並ぶ（後端から 2.44 m 以上）。ほかの道（一方通行の片側 1〜3 車線の寄せきったバス、対面 14 m・10.25 m・11.75 m の寄せきったバスと 8 m 手前のバス）の 81 回（3 種の車 × 列の最後尾なし・24 m・40 m）は、直す前と値まで同じだった（直す前から待っていた組を含む。10.25 m・はみ出し禁止の大型は直す前から待つ）。

## 5. 2 台目の都営バスが、扉を開けて止まっているバスに重なった（`isBusBehindBus`）

この PR の 2 回目のレビューが 2 の直しの上で見つけた（この PR の中の不具合で、main には無い）。[^review-q2]

- 起きていたこと: 扉を開けて止まっているバス A の後ろから来た都営バス B が、A の旗を kerbPass で量って横を抜き始める。B の停留所が A の標柱の 24〜36 m 先にあると、B は A の横にいる間に自分の停留所へ左に寄せ始め、A の車体に入った。`shifted` は「操縦役の寄せ − kerb.shift」を足し合わせて走る線を決めるが、kerbPass は B が自分の線の上を走る前提で間隔を量り、B 自身の寄せを見ない。
  - レビューの値（BusPilot 2 台と TrafficAI、`busAhead` の配線は src/world/transit.ts と同じ、7 つの道 × 標柱の差 13 通り × A の発車 3 通り = 273 回、箱どうしの分離軸の離隔）: 27 回で重なり、最小 −1.682 m（一方通行 3 車線・標柱 24 m 先、B は 3.8 m/s で A の真横）。一方通行 2 車線と対面 14 m は 30・32 m 先で −0.257〜−0.061 m、3 車線は 24〜36 m 先で −1.682〜−0.001 m。main は 273 回とも重なり 0、最小 2.394 m（B は A の後ろで待ち、列として扱われる）。
  - 利用者が当たるか（レビューの数え上げ、幾何だけ）: network.json で、同じ縁石の上で 24〜36 m 離れ、手前の標柱に止まらない系統が先の標柱に止まる組が 29 組（系統 × 停留所で 81、手前が始発の組が 11。品川駅・王子駅・渋谷・新宿・浅草など 23 区内）。20〜40 m に広げると 45 組。実際にそこで重なった所は見ていない。レビューのヘッドレス（銀座四丁目）では、id から読むかぎりバスがバスに pass の決定を出した行が 9 セッション中 5 つにあった（重なりそのものではなく、決定が実プレイで出ることの裏付け）。
- 直し: `riderSights` の輪で、相手が操縦役の旗（`kerbRider` が null。旗が立っている、または下りた後に抱えられている）で、自分の操縦役が `standingRider` を持つ（停留所に止まる操縦役、つまり都営バス）なら量らない（`isBusBehindBus`）。A は `laneSpot` で look に入り、B は main と同じく A の後ろで待つ。レビューが複製で確かめた形のまま。
  - Why not 操縦役のある車をすべて外す（`c.pilot !== null`）: 自分の寄せを持たない操縦役の車（テストの `onward` の大型車）は普通の車と同じく抜く。ゲームの操縦役は BusPilot と自転車の BicyclePilot だけで、自転車は自分が旗なので量らない。
  - Why not kerbPass に自分の寄せを見させる: kerbPass は自動運転と共有する純関数で、自分の先の寄せを入力に持たない（4 の Why not と同じ）。
- 効き:[^probe-q3]
  - このテストの配置（一方通行 3 車線、B の標柱は A の 24 m 先、B を 5 s に 100 m 後ろから 8 m/s で、A は 30 s に発車）: 直す前は A が止まっている間に B が A の前へ抜け、車体の間 −1.682 m。直した後は A の後ろで待って車体の間の最小 2.56 m、A が出た後に自分の標柱に止まった（doorOffM 0.28 m、`queued` でない）。
  - レビューの 273 回の探針をこの作業木（直した後）で走らせ直した: 重なり 0、最小 2.394 m。バスどうしの最小の離隔は 273 行とも main の値と同じ（差 0.000 m。レビューの直しの複製とも同じ）。
- 代わりに払うもの: 扉を開けて止まっている都営バス（始発の 120 s の待ちを含む）の後ろに来た都営バスは、main と同じく後ろで待つ。2 の直しが効くのは都営バス以外の車だけ。

## 6. バスを抜くために右へ出る車が、右横・右後ろの自車に入った（`isRightClear`）

この PR の 3 回目のレビューが 2 の直しの上で見つけた（この PR の中の不具合で、main には無い）。[^review-q3]

- 起きていたこと: 対面の片側 2 車線・車道 14 m で、扉を開けて止まっているバス（寄せ 2.16 m）の手前 40 m あたりから、後ろの車が kerbPass の決定で右へ出る（決定の寄せはセダン 1.06 m・4.6 m の乗用車 1.04 m・大型 1.39 m。体は余り `TRAFFIC_GAP_MARGIN` の分だけ広く狙うので 1.08〜1.46 m まで出る。`traffic_kerb_pass` の shiftM と体の位置で測った）。`weighRider` が自車を見るのは中央を越える時の対向の判定（`isClearToCross`）だけで、右横・右後ろは見ていなかった。look は車の中心より前しか拾わないので、車の中心より後ろで右横にいる自車へそのまま入った（自車が中心より前にいれば、寄り始めて look の帯に入った時点で止まる）。main はバスの後ろで待つので寄せは 0。
  - レビューの値（自車の箱 1.8 × 4.6 m、自車を交通の線の 2.4 m 右、車の中心の 2〜4 m 後ろ）: 乗用車 −0.45〜−0.48 m（main 0.60 m）、セダン −0.39〜−0.52 m（main 0.58 m）、大型 −1.19 m（main 0.255 m）。2.8 m 右でも乗用車 −0.08 m、大型 −0.79 m。+3 m/s で追い抜く自車でも同じ。実の道でもこの寄せは出ている（この作業木の前の版の銀座四丁目のログで、止まっているバスへの pass 28 行のうち 10 行が shiftM 1.0〜1.35 m）。
  - この PR の再現（tests/transitBusStops.test.ts の `sideRun`、自車は `CAR_HALF` の 1.84 × 4.3 m、自車を車の速さで中心の 2・3・4 m 後ろに保つ）: 2.4 m 右でセダン −0.54 m、4.6 m の乗用車 −0.50 m、大型 −1.21 m。2.8 m 右でセダン −0.14 m・乗用車 −0.10 m・大型 −0.81 m。3.2 m 右の大型 −0.41 m、3.6 m 右の大型 −0.005 m。15・20 m 後ろから +3 m/s で来る自車でも乗用車 −0.47〜−0.50 m、大型 −1.16〜−1.22 m。[^probe-q4]
  - 帰属（レビューのコードの読み）: 動いている自車との接触は自車の事故になる（src/game/vehicleBlow.ts の `judgeVehicleBlow` と main.ts の `onAccident`）。
- 直し: 第26条の2第2項（後方から来る車の速度・方向を急に変えさせる進路変更をしない）を、自転車が右へ出る前の `isRearClear` と同じ形で当てた。4 つの部分からなる。
  1. `weighRider`: 相手が止まっているバス（操縦役の旗）で決定が pass のとき、体がまだ出きっていなければ（車線の線から右への体の位置が決定の寄せより trafficKerb の `OUT_TOLERANCE` 0.1 m を超えて足りない）`isRightClear` を見て、塞がっていれば「後ろに付く」（follow、`noRoom`）を返す。
  2. そのとき寄せ（`kerb.shift`）を体のある所まで下げる。stepKerb は間に合わない follow で命じた寄せを保って下がるので、体の遅れの分だけ右へ出続けた。
  3. バスの横で掴んだまま這って抜いている車（trafficKerb の掴み。kerbPass はもう聞かれない）も、体が出きっていなければ `riderSights` で `isRightClear` を見て、塞がっていれば掴んだ決定の寄せと寄せを体のある所にする。速さの上限は掴んだ時の体の間隔の這う速さのまま。
  4. `isRightClear` が数えるもの:
     - 横方向: 車が自分の線の上にいるとしたときの車体の右側面より右に左側面があり、出た先の車体の右側面 + `SLOW_LEAST_GAP`（0.5 m）より内に左側面が来るもの。
     - 前後: 横に並ぶもの（相手の後端が車の前端の 1 m 先まで、相手の前端が車の後端の 1 m 手前まで）は向き・速さを問わず数える。車の中心より後ろ `ROADWAY_REAR_CHECK_M`（25 m、自転車と同じ値）までは、同じ向き（60° 以内）で 1 m/s 以上で来るものだけ数える（止まっているものはもう来ない、`isRearClear` と同じ）。
     - 相手: 交通の車すべて（自分と相手のバスを除く、幅はモデルの幅、モデルが無ければ 1.84 m）、自車（`CAR_HALF`）、TrafficAI の外の車（`extraObstacles`、ロボタクシー。向きも速さも分からないので来るものとして数える）。同じ高さ（3 m 以内）だけ。
  - Why not look に頼る: look は車の中心より前しか拾わない。右横・右後ろの自車は見えない（上の値）。
  - Why not `isRearClear` をそのまま使う: 自転車の右 4.5 m・左 1.5 m の帯は、同じ線で後ろに付いている車も拾う。進路を変えてもその車の前に割り込むことにはならず、後ろに 1 台いるだけで車が抜けなくなる。「線の上の車体より右」の条件を外すと、始発で待つバスの掃引など 341 件のうち 199 件が落ちた（後ろに付く車に止められる）。
  - Why 線の上の車体から測り、今の体から測らない: 途中まで出た車の体の右側面が、出ていく先の車の左側面を越えると、その車を「後ろに付いている車」と取り違え、体がそのまま出続けた（今の体から測ると、テストの 2 台目が来ている間に体が 0.35〜0.41 m 出た。初めの版の探針では 0.58 → 1.12 m）。
  - Why 体で見て、`kerb.shift` で見ない: 寄せは車の速さに関わらず `SHIFT_RATE`（0.8 m/s）で 1.3 s で出きり、体は車が進む分しか付いてこない。遅い車は寄せが出きった時に体が 0.3〜0.9 m しか出ておらず、その後に 20 m 後ろから来た車へ体が出続けた（`kerb.shift` で見ると、テストの 2 台目が来ている間に体が 0.17〜0.45 m 出た。初めの版の探針では最大 1.04 m。調整役の指摘で見つけた）。寄せを体の所へ下げないと 0.40 m、掴んだまま這う車を見ないと大型が 0.34 m 出た（同じテスト）。
  - Why not 出きった後も見る: 出きって線を保っている車は、後から右に来た車の進路を変えさせない。follow に変えると、寄せを保って下がるか、バスの後端の横で線へ戻ろうとする。後から来た側が気をつける。外すと「出た後に自車が右から来ても、ひとりのときと同じ時刻に抜ける」2 件が落ちた。
  - Why 横は向きを問わない: そこにある車体は、どちらを向いていても進路の邪魔になる（道を斜めにふさいだ車、後退する車）。後ろは、こちらへ来るものだけが近づく。
  - Why `SLOW_LEAST_GAP`: kerbPass が動いているものの横に残す最小の間隔。この値で、対面の片側 3 車線（バスの寄せは上限の 3 m）のバスの横を少しだけ出る車（決定の寄せはセダン 0.22 m・乗用車 0.20 m・大型 0.54 m）は、隣の車線の中央（3.25 m 右）の自車がいても抜ける（テストで、セダンと大型が抜けて自車との間 0.5 m 以上）。大型は出た先の右側面 + 0.5 m が自車の左側面の 0.045 m 内側（寄せ 0.54 m からの計算）で、値を 0.545 m より大きくすると待つ（1 m にするとこのテストが落ちる）。
  - Why not trafficKerb（stepKerb）の中で寄せを止める: 自転車（T1）の決定と共有する純関数で、自転車はそこで寄せを保つ理由を持つ。この PR では T1 の規則を変えない。
  - Why not 自転車にも掛ける: 同じ。main では、自車が横に並べる広い道の自転車の寄せは 0 で、対面 10.25 m の大型だけ 0.28 m 寄る（レビューの読み）。下の「まだのこと」。
  - 理由の enum は増やさない（`noRoom`）: 3 の Why "noRoom" と同じ。ログでは `traffic_kerb_pass` の follow・`noRoom` として出る（src/logEvents.ts の説明に、止まっているバスの `noRoom` の意味を足した）。
- 効き（同じ配置、直した後）:[^probe-q4]
  - 2.4 m 右の自車を中心の 2〜4 m 後ろに保つ回で、セダン 0.56 m・乗用車 0.58 m・大型 0.235 m（自分の線の上のまま。main の値）。車は右へ出ない（体の右への出は 0.00 m）。
  - 見る幅の端（決定の寄せからの計算）: 出た先の右側面 + 0.5 m はセダン 2.48 m・乗用車 2.44 m・大型 3.14 m 右。3.6 m 右の自車ではセダン・乗用車は抜け（自車との間 0.66・0.70 m）、大型は待つ。
  - 後ろから速く来る自車（2.4 m 右、4・8・12 m 後ろ、バスの 44〜56 m 手前から、+3・5・7 m/s の 108 回）: 自車がいる間に車が右へ出た量は 0.035 m まで。自車との間の最小はセダン 0.42 m・乗用車 0.55 m・大型 0.21 m で、重なりは 0（線の上の値より狭い分は、自車を急に置く前に車が寄り始めていた分）。
  - 1 台目が抜けた後、車が出始めてから 2 台目が 20 m 後ろに来る回（`arrivingAfter`）: 体はその後 0.04〜0.13 m（大型がバスの横で這っていた回は 0.15 m）しか出ない。バスとの間は 31 件のどれでも 0.77 m 以上。直しの初めの版（`kerb.shift` で見る・今の体から測る・寄せを保つ）では 0.3〜0.9 m から 1.05〜1.46 m まで出た。2 台目は車のために遅くならないので、すでに途中まで出た車に触れる回はある（来る側が気をつける場面）。
    - 来る側が気をつける場面の値（4 回目のレビューの nit で足した）: 止まった車は、横へ動けないので体を 0.2〜1.9 m 出したまま残る。3 回目のレビューの探針（168 行）を 4 回目の直しの後に走らせ直すと 168 行とも直す前の版と同じ値で、main より狭い行は、main でも重なる 2.1 m 右の大型 5 行、片側 3 車線の 3.25 m 右の行（0.53 m 以上）と、次の 2 行: 対面 14 m・大型・自車が 40 m 後ろから +3 m/s で、2.4 m 右 −0.625 m（main 0.255 m）、2.8 m 右 −0.227 m（main 0.655 m）。大型は自車が 29 m 後ろ（25 m の外）の時に出始め、自車が 25 m に入ると体を 0.53 m 出したままバスの後端の 2.56 m 手前で止まり、待ちの間そこにいる。探針の自車は避けないので 4.7 s 後に当たる（レビューの読み）。+3〜16 m/s × 26〜100 m 後ろの 120 回でも、重なる回は自車が 25 m の外にいる時に出始めたものだけ（7 回、最小 −1.023 m。直す前の版と同じ）。25 m の内の自車には出ない。発車の 30 s 後を見るレビューの探針（660 回）でも、自車と車の重なり 36 回はすべて 25.6 m 後ろから +3 m/s で来る自車（直す前の版と同じ 36 回。直す前はほかに止まっている自車・横に保つ自車の 120 回が重なり、直した後は 0）。[^probe-q5]
- 代わりに払うもの: 自車がバスの手前までずっと右横・右後ろにいると、車はバスの後ろで止まる。止まった車は横へ動けず、14 m の道では線の上の車とバスの横の間が 0 m 前後で、kerbPass の這う抜き（`creepCap`、0.2 m 以上）も効かない。自車が去った後も、そのバスの待ちの間は後ろで待つ（main と同じ）。後ろから速く来る自車の上の 108 回で、待ちの間（40 s のうち）に抜けたのはセダン 11/12・12/12・12/12、乗用車 6/12・12/12・12/12、大型 0/12・4/12・9/12（+3・5・7 m/s）。

## 7. 止まっている自車がバスの横・先・戻る道にいる時（`isWayOutBlocked`・`isCarBeside`・look の右の幅）

この PR の 4 回目のレビューが 6 の直しの上で見つけた 2 件（この PR の中の不具合で、main には無い）。[^review-q4]

- 起きていたこと:
  1. 抜く先の道がふさがっていても抜き始め、車がバスの横で止まった。`weighRider` は pass を決める時、寄せた線の上・バスの先に止まっているものを見ていなかった。
     - (a) 自車を隣の車線（交通の線の 2.4〜3.2 m 右）に、中心がバスの中心の 10〜14 m 先に止めておくと、後ろの車が右へ出てバスの横まで来て自車の後ろで止まり、2〜3 台がバスの真横に並んだ。バスは出られず、300 s の 32 回のうち 24 回で 300 s 後もバスが 0 m・車 4〜5 台が止まったまま（レビューの探針の出力を数えた値。レビューの本文は 28 回。直す前の版で走らせ直しても同じ出力。main は 0 回）。
     - (b) 自車がバスの横にいて便が走り出した後に去ると、横で止まっていた車がバスと一緒に走り出し、車線へ戻るバスの前の角に入った（乗用車 −0.69〜−1.98 m・大型 −0.59〜−2.18 m、レビューの値。main は 270 回とも 2.5 m）。
  2. 止まっている自車に交通の車が入った。look の帯は `kerb.shift` で寄せた点から 2.2 m（`shifted`）。寄せが体より先に戻る（`STAY_BEHIND`、抜き終えた後、6 の「体の所へ下げる」の後の follow）と、体はまだ 0.3〜1.4 m 右に出ているのに帯は線へ戻り、線から 2.2 m より右で体の進路にいる自車が帯から外れた（旗が下りた後に大型 −0.58〜−0.60 m（2.4 m 右、main 0.235 m）、抜き終えて戻る時に大型 −0.06〜−0.48 m・対面 10.25 m のセダンと乗用車 −0.41 m、レビューの値）。
- 直し（3 つ）:
  1. `isWayOutBlocked`（`weighRider`、止まっているバスへの pass）: 車の中心より前で、寄せた線（線から決定の寄せだけ右）から 2.2 m（look と同じ幅）の内に、1 m/s 未満の交通の車・1 m/s 未満の自車・TrafficAI の外の車（ロボタクシー、速さが分からないので止まっているものとして）がいて、その後端が「車の後端がバスの前端の `LATCH_PAST_M`（3 m）先に出た所で、その後ろに止まる所」（車の前端 + 2.5 m。look の止まる間隔 4.75 m + 自分の半分から、セダンの半分 2.25 m を引いた値、`WAY_OUT_STANDSTILL_M`）より手前なら、後ろに付く（follow、`noRoom`）。相手のバス自身は除く（ほかの旗の立った相手も、止まっていて帯の内なら数える。左端にいるので寄せた線の帯にはまず入らず、除く形と数える形でテストの結果は同じだった）。そこから `WAY_BACK_M`（35 m）先までは、自分の線の上の車体より右にいるもの（線の上にいるものは除く）も数える。
  2. `isCarBeside`（`follow`）: 止まっているバス（操縦役が `standingRider` を持ち、`kerbRider` が null の車）は、横で掴んでいる車（その車の `kerb.latch` がこのバス）がいる間は出ない（間隔 0 として止まる）。掴みは車の後端がバスの前端の 3 m 先に出ると解けるので、その車が抜け終えると出る。横の車が止まったまま 90 s たつと（`BESIDE_AT_REST_S`、バスの操縦役が止まっている自車を待つ `YIELD_STANDING_S` と同じ値。第31条の2 の「置かれた車は列ではない」と同じ考え）、待つのをやめて出る。
  3. look の右の幅（`look`）: 街路で（高速道路と左端の旗の車自身は除く）、体が姿勢（look の帯の中心。寄せた線）より右に出ている分（`OUT_TOLERANCE` 0.1 m を超える時だけ）だけ、帯の右の幅を広げる。左と線（`lanePath`）は今までどおり。**訂正（5 回目のレビューの直し、2026-12-06）**: 街路の車すべての体の出で広げると、右折で中心が曲がりの内側を通る 10t トラックとバス、自転車を抜いて戻る車が、止まっている対向の車の前で止まり続けた（8）。いまは rider のために右へ出た車（`kerb.shift` > 0 になった車、`outForRider`）が体を戻し終えるまで、曲がる弧の上でない時に、向かってくる相手（向きの内積 < −0.5）でない物にだけ広げる。
- Why 車の中心からバスの先まで（1）: レビューの直し方のとおり。バスの手前で右に止まっている自車も、出た先で前に来る（6 の後も、自車がバスの 18〜28 m 手前に止まっている回で大型が −0.01〜−0.29 m、レビューの値。1 と 3 を入れた後は、止まった自車の掃引 756 回で重なり 0）。
- Why not 動いているものも数える（1）: look が前の車として付いていく。掴んだ後に止まったものは 2 と 3 の受け持ち。
- Why `WAY_BACK_M`（1）: 3 を入れると、抜き終えて戻る車が、体を出したまま先に止まっている自車を帯に入れて後ろで止まり、自車がいる間ずっと止まった（自車をバスの 20〜40 m 先・2.4 と 2.8 m 右に止め、5 s ごとに車を出す 180 回のうち 103 回で、止まった車が自車の手前に残った。3 の前は同じ所を 0.41 m まで重なって抜けた）。体は車が進む分しか戻らない。ひとりで抜いた車の中心がバスの中心の 21〜51 m 先に来るまで、体は線から 0.1 m 以内に戻らなかった（セダン 0.22〜2.05 m 出・大型 0.56〜1.44 m 出。51 m は対面 10.25 m で 2.05 m 出たセダン、11 m/s）。止まる所はもうバスの中心の 16〜19 m 先なので、その 35 m 先まで見る。入れた後は 180 回とも止まり残る車 0。[^probe-q5]
- Why not 戻る道の範囲で線の上のものも数える（1）: 線の上で止まっているもの（赤信号の列の最後尾）は、線へ戻った車の前の車で、main と同じく後ろに付けばよい。数えると、標柱の 24・40 m 先に列の最後尾がある「抜ける組」で 1 台も抜けなくなる（外すと落ちる規則の表）。
- Why 2（バスが待つ）: 1 は掴んだ後に来たものを見ない。遅れて塞がれる配置（自車を、1 台目の鼻がバスの後端の 2 m 手前〜4 m 先に来た時に 2〜2.4 m 右・その車の中心の 7〜10 m 先に出し、40 s まで止める。便は 25 s に走り出す。4 つの道 × 3 種 × 288 回）で、横で止まっていた車が、自車を待っていたバスと一緒に走り出した。直す前の版では 77 回で重なった（最小 −1.947 m）。1 と 3 だけでも 15 回（どれも対面 10.25 m・はみ出し禁止の這う道、最小 −0.561 m）が残り、2 を入れると 0 回（最小 0.343 m、這う抜きの間隔）。バスは 288 回とも出た（自車が去った後、最も遅くて 56 s）。[^probe-q5]
- Why not レビューの案（掴んで横にいる車が、`gapBody` が `SLOW_LEAST_GAP` を割ったら止まる）: 試すと効いた。同じ 288 回で重なり 0（最小 0.287 m、2 は 0.343 m）、いまの「掴んだ後に止まる自車」の 6 件も通り、去らない自車の 300 s の 18 回でも止まるバスは 2 の形（打ち切りあり）と同じ 4 回だった。どちらでもよいが、横に車がいる間はバスが待つ方がバスの運転手のすることに近い（第31条の2 は発進するバスを守る条文で、横の車へ寄せることを許すものではない）ので 2 にした。
- Why 3: 寄せは `SHIFT_RATE`（0.8 m/s）で戻り、体は車が進む分しか戻らない。帯を寄せの点に置いたままでは、体の進路にいるものが帯から外れる（上の値）。
- Why not kerbLook が一歩を返す間だけ広げる（3）: kerbLook は寄せが 0 に戻り相手が後ろへ外れると止まる（null）。そのとき体はまだ出ている（対面 10.25 m の乗用車が 1.33 m 出たまま、20 m 先に止まっている自車に 0.41 m 重なった。この形の版の探針）。
- 寄せていくバス（3）: 体が操縦役の寄せに遅れて右に残る分（`laneSpot` の `shiftLag` と同じ遅れ）も帯を広げる。広げた分で新しく前に取るのは、遅れた体の進路の上（寄せた点から右へ 2.2 m + 遅れの内）にいるものだけで、体は線と寄せた点の間にあるので、線の 2.2 m より右のものは広げても帯の外（計算。例: 寄せ 2.64 m・遅れ 2.43 m なら線の 0.44 m 左〜1.99 m 右が新しく入る）。寄せの分を引いて寄せていくバスには広げない形も試したが、外しても落ちるテストは無く、引くと遅れた体の前の線の上の車も帯の外に残るので、引かない。**訂正（5 回目のレビューの直し）**: 寄せていくバスには広げなくなった（操縦役の寄せでは `kerb.shift` は 0 のままで、`outForRider` に入らない。main と同じ帯）。遅れた体の前の線の上の車は、帯の外でも線（`lanePath`、寄せを入れずに引く）の方で取る（main と同じ）。
- Why not 線（`lanePath`）も広げる（3）: 線は今までも `kerb.shift` を入れずに引いている。曲がった道は測っていない（下の「まだのこと」）。**追記（5 回目のレビューの直しの後）**: 交差点の中（作り物の角、8 の表）は測り、main と全行同じだった。カーブの道は今も測っていない。
- Why not 高速道路と左端の旗の車自身（3）: 高速道路の車線変更と自転車自身の道は T1 の規則の外で、この PR では変えない。
- 効き（直した後。自車は毎フレーム置き直す点で、物理の体は無い）:[^probe-q5]
  - (a) の配置（300 s の 32 回、レビューの探針をそのまま）: バスは 32 回とも出て、300 s でバスの位置は 355〜386 m 先。止まり残る車は道の終わりの 5 台だけ（main と同じ）。車と自車の間は線の上の値（セダン 0.56 m・大型 0.235 m など、main と同じ）。
  - (b) の配置（自車がバスの横にいて後で去る 270 回）: バスと車の間 2.5 m（main と同じ、直す前は 72 回が 0.2 m 未満・最小 −2.176 m）。
  - 自車がバスの横（1.8〜2.4 m 右）にいて 50 s に去る 144 回（3 種、便は 20 s に走り出す）: 車と自車の間は main と同じ（最小 0.235 m、2.4 m 右の大型）、バスと車の間 2.5 m（main と同じ）。直す前は自車と 17 回が重なり最小 −0.599 m、バスと 49 回が 0.2 m 未満で最小 −1.275 m。
  - 止まった自車の掃引（756 回、自車がバスの 4〜44 m 手前、2.2〜3.2 m 右）: 重なり 0（最小 0.061 m）。直す前は 12 回・最小 −0.289 m。
  - バスの先に止まった自車（210 回、バスの 16〜40 m 先）: 重なり 0。直す前は 27 回・最小 −0.414 m。
  - 交通だけの流れ（48 回）: 台数・間隔とも直す前の版と同じ（違いは車どうしの間隔の 2 行が 0.01〜0.07 m、バスが出た時刻の 3 行が 0.2 s 以内）。
  - 発車の 30 s 後（660 回、レビューの探針をそのまま）: 止まっている車 0・kerb の記憶は空・`traffic_car_put_back` 0。
- 代わりに払うもの:
  - 止まっている自車（ほかの止まっている車も）が停留所のバスの先およそ 50 m までの右（寄せた線から 2.2 m の内）にいると、後ろの車はバスの後ろで待つ（main と同じ）。
  - バスは横で掴んでいる車が抜け終えるまで（その車が止まったままなら 90 s まで）出ない。90 s の後は、止まっている横の車の横を抜けて出る（0.34 m、10.25 m・はみ出し禁止）。横の車がバスの前半分にいると、バスの look がその車を前に取るので出られない（下の「まだのこと」のいちばん大きい残り）。**追記（5 回目のレビューの直し、2026-12-06）**: 90 s で見切って出る時（旗が下りている）は、横の車が掴み・`last`・`dropping` を外し、以後バスを前の車として扱う。外さないと、自車が見切りの約 4 s 後に去った時、横の車がバス向けの寄せ 1.29〜1.31 m のまま這う 10 km/h で進み、26〜28 m 先の車線の中で止まったバスに入った（243 回中 9 回、最小 −0.97 m）。横の車が 2 台以上なら、全部が止まっている間だけ 90 s を数える（8 の nit）。
  - 戻る途中で、掴んだ後に止まったもの（自車など）が体の進路にいると、車はその後ろで止まり、それが去るまで止まり続ける（重なるかわりに）。

## 8. look の右の幅が、曲がる大型車と自転車を抜いて戻る車を止めたままにした（`outForRider`・向かってくる相手）

この PR の 5 回目のレビューが 7 の 3 の上で見つけた 1 件（この PR の中の不具合で、main には無い）と nit。[^review-q5]

- 起きていたこと:
  - 7 の 3 で、街路の車すべてが体の出の分だけ帯を右へ広げていた。右折する 10t トラック（11.98 m）とバス（10.5 m）は、弧の無い車道 7.5 m どうしの角（`LARGE_RIGHT_MIN_CARRIAGEWAY`）では中心が曲がりの内側を通り、姿勢より 1.05 m 超右に出る。帯が 3.25 m 右の対向の線まで届き、入る道の停止線（node の 4〜20 m 手前）に止まっている対向の車を前の車に取って止まった。対向の車の look（2.2 m、向きを見ない）も出ている体を取るので、放しても動かない。体は進まないと戻らないので、帯は広がったまま。
  - 作り物の角（レビューの探針 corner: 対面どうし・信号なし、対向の乗用車を 30 s 止めて放す、80 s）で、車道 7.5 m どうしの 90°・119° の右折の大型 44 回のうち 24 回が止まり続けた（main 0。main は 1.1〜4.6 m 離れて抜ける）。792 回全体では直す前だけ止まるのが 97 回、main だけ止まるのは 0 回。信号のある交差点で、赤で待つ車のいる道へ大型が右折する場面に当たる。
  - 同じ根で、自転車を抜いて戻る車も止まった: 車道 5.5〜6 m の対面で、戻る先に対向の車が止まっていると 2,730 回中 52 回（体の出 0.10〜0.60 m、`kerb.shift` は 0 に戻っている。後ろの自転車も止まる）。車道 7.5 m で端から 1.8 m を走る自転車（路上駐車を避ける位置）を大型が抜いた後は 3,312 回中 6 回。main はどちらも 0 回。
- 直し（レビューが試した形 mutC の 3 つの条件を、記録の場所と計算の量を変えて入れた）:
  1. 広げるのは、rider のために右へ出た車（`kerb.shift` > 0 になった車）が、体を戻し終える（姿勢から `OUT_TOLERANCE` 0.1 m の内）まで。印は `outForRider`（`WeakSet`）で、`follow` が `kerbLook` の後・`look` の前に付け外しする（`noteOutForRider`）。`look` は印を読むだけで、何も記録しない約束のまま。
  2. 曲がる弧の上（`turnFrame` の `at` が 0〜弧の長さ）では印を外す。`turnFrame` は、印が付いているか `kerb.shift` > 0 で、体が 0.1 m を超えて出ている車にだけ呼ぶ。
  3. 向かってくる相手（その向きと車の進む向きの内積 < −0.5、120° より向かい合う）には広げない。交通の車は `yaw`、自車は `pf` で見る。TrafficAI の外の車（ロボタクシー）は向きが分からないので広げる。
- Why not mutC のまま: `turnFrame` を look のたびに全車で呼び、ベンチのバス無しで +8 %（435 → 469 ms、レビューの値）。`look` の中で `WeakSet` を書いていた（look は何も記録しない約束で、QA の道具も呼ぶ）。
- 計算の量（直した後）: レビューのベンチ（車 40 台・1500 フレーム、7 回の値）を main・直す前・直した後の順に 3 巡（ロードアベレージ 7〜15、ほかの担当と同じ機械）: バス無しの最小 416・435・428 ms（中央値 440・449・466 ms）、扉を開けたバス 3 台の最小 496・630・631 ms（中央値 519・666・677 ms）。巡ごとの揺れが中央値で ±50 ms あり、直す前と直した後の差は読み取れない。tests/bicycles.test.ts の格子の街路は、直す前 1.32〜1.34 s・直した後 1.33〜1.37 s（交互に 5 回）。向きの判定を look のたびに作る関数にした形は 1.35〜1.38 s だったので、相手ごとに式を書いた。`just measure-perf` は走らせていない。
- Why 3 つとも: 角の探針は、3 つのどれか 1 つだけを外しても 792 行とも main と同じだった（右折の大型は rider を抜いていないので 1 で、対向の車は向かってくるので 3 で外れる）。1 つだけで落ちるテストがあるのは 3 だけ（下の外すと落ちる規則）。1 は、広げる理由（寄せが体より先に戻る）のある車だけに広げ、main と違う振る舞いを rider の後に限る形。2 は rider を抜いた直後に曲がる車の分で、それだけを測った配置は無い。
- Why not 自車だけは向きを問わず広げる（向かい合って止まっている自車、レビューの (d)）: 測ると要らなかった。4 回目の parked2・past・past2 の配置で自車を反対向きにした 756・210・180 回は、直す前と全行同じ（自車との重なり 0、最小 0.061・0.091・0.101 m）。止まっている自車は `isWayOutBlocked` が向きを見ずに取る。
- 効き（直した後。作業木と同じ src の複製で、レビューの zzR5a・zzR5b・zzR5c、4 回目の zzR4、4 回目の直しの zzF5 をそのまま走らせた）:[^probe-q6]
  - 角（corner 792 回）: main と全行同じ（下の表）。
  - 自転車を抜いて戻る車（onc2 2,730 回・edge 3,312 回）: main と全行同じ（止まり続け 0）。
  - 4 回目の値: parked2 756・after 144・past 210・past2 180 は直す前と全行同じ（自車との最小 0.061・0.235・0.091・0.101 m、重なり 0）。after2 270・depart2 660・stream 48 も全行同じ。forever 32 は 28 行が同じで、4 行は 300 s の終わりに道の端で止まっている 2 台の kerb の記憶だけが違う（直す前は寄せ 0.471 m と掴みを抱えたまま、直した後は空。位置と速さは同じ。下の nit 1 の効きで、nit 1 を外した版は直す前と全行同じ）。
  - 表（corner。各 132 回＝幅の組 4 × 6 つの角度 × 11 の止まる位置。「止まり続け」は 80 s の間に対向の車を抜けなかった回）:

    | 車種         | 曲がる向き | main | 直す前 | 直した後 |
    | ------------ | ---------- | ---- | ------ | -------- |
    | バス         | 左         | 45   | 53     | 45       |
    | バス         | 右         | 25   | 57     | 25       |
    | 10t トラック | 左         | 45   | 51     | 45       |
    | 10t トラック | 右         | 26   | 69     | 26       |
    | 乗用車       | 左         | 49   | 57     | 49       |
    | 乗用車       | 右         | 33   | 33     | 33       |

    幅の組ごと（各 198 回）: 車道 7.5 m どうし（地理院の幅員 9 m と 22 m からの 2 組）は main 25・直す前 54・直した後 25、4.3 m から 7.5 m へは 37・71・37、7.5 m から 4.3 m へは 136・141・136。main で止まり続ける 223 回は、幅員 4.3 m の道への出入りと左折 60° が主（main からある、下の「まだのこと」）。
- nit（5 回目のレビュー）:
  1. 90 s の見切りの後: 見切って出る時（`BESIDE_AT_REST_S` に届き、旗が下りている）、横の車の掴み・`last`・`dropping` を外し、以後バスを前の車として扱わせる（`isHeldBeside`、レビューの mutE の形）。掴んだ後に 2.4 m 右へ止まる自車が 108〜134 s に去る 243 回（lateCap）で、直す前はバスと車が 9 回重なった（最小 −0.97 m、対面 10.25 m・はみ出し禁止、自車が見切りの約 4 s 後に去る時だけ）。直した後は 0 回（最小 0.34 m）、レビューの mutE と全行同じ。late 288 回と lateForever 54 回も mutE と全行同じ。Why not 時計を 0 に戻さないだけ（mutD）: 27/243・−0.561 m に悪くなった（レビューの値）。
  2. 横の車が 2 台以上: 全部が止まっている間だけ 90 s を数える（前は最初に見つけた 1 台だけを見ていた）。止まっている時間（`besideAtRest`）を書くのは、止まっているバスになりうる車だけ（前は全車が毎フレーム書いた）。2 台が同時に横にいる配置は測っておらず、外して落ちるテストも探針も無い。7 の 2 の `isCarBeside` の計算は、この回にメソッド `isHeldBeside` へ移した（`follow` の中の名前は `isCarBeside` のまま）。
  3. 文書: この節と 7 の訂正・追記（3・寄せていくバス・線・90 s の後・まだのこと）。
- 外すと落ちる規則（1 つずつ外し、ほかは入れたまま。tests/transitBusStops・trafficKerbPass・trafficTurnArc・bicycles の 491 件と探針。2026-12-06）:

  | 外した規則                                          | 落ちたテスト                                                      | 探針                                    |
  | --------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------- |
  | 1: rider のために出た車だけ（全車の体の出で広げる） | 0 件                                                              | corner は main と全行同じ               |
  | 2: 曲がる弧の上では広げない                         | 0 件                                                              | corner は main と全行同じ               |
  | 3: 向かってくる相手には広げない                     | 1 件: 自転車を抜いて戻る車（10 の配置すべて）                     | onc2 で 52 回止まり続け（直す前と同じ） |
  | nit 1: 見切った時に横の車が掴みを外す               | 8 件: 見切りの後に去る自車（下のテスト、セダン・乗用車 × 4 時刻） | lateCap で 9 回重なり・最小 −0.97 m     |
  | nit 2: 横の車が全部止まっている時だけ 90 s を数える | 0 件                                                              | lateCap・forever は直した版と全行同じ   |
  | look の右の幅そのもの（広げない）                   | 2 件: 戻る道に後から止まる自車（4 回目の表と同じ 2 件）           | 走らせていない                          |

  （この 5 つの変異では、bicycles の「riders spawned on a grid of 9 m and 4.3 m streets」が 5 s の打ち切りで落ちた。5 つを並べ、探針も走らせていたロードアベレージ 20〜30 の中で、どれも 8.8〜9.1 s。規則とは関わらない）

- 代わりに払うもの:
  - rider のために出た車の帯は、向かってくる相手には広がらない。戻る道で向かい合って止まっているものに、体の出の分だけ近づきうる（測った配置では重なり 0。自転車を抜いて戻る車道 5.5 m の 8 m の大型は、main と同じく対向の車に最大 0.146 m 入る、下の「まだのこと」）。
  - 弧の無い右折の大型と寄せていくバスの帯は main と同じ（体の出ている側の止まっているものを帯では取らない。線の上のものは線で取る）。

## テスト

5 回目のレビューの直しで足したテスト（どれも直す前の版で落ち、直した版で通ることを確かめた）:

- tests/trafficTurnArc.test.ts「an oncoming car standing at the stop line of the road turned into」（2 件）: 車道 7.5 m どうしの角で、90°・119° に右折するバスと 10t トラックが、入る道の停止線（node の 8・10 m 手前）に 30 s 止まっている対向の乗用車を、それが止まっている間に抜け、車体の間が 0.5 m を超える（直した後は 15.0〜15.9 s に抜け、1.16〜4.58 m）。直す前の版では 8 回とも止まったまま。
- tests/trafficKerbPass.test.ts「moving back in after a rider with an oncoming car standing ahead」（1 件）: 車道 5.5 m の対面で、止まって譲る自転車（対向の車の前端が自転車の 33〜38 m 先）か 8 km/h の自転車（55〜58 m 先）を抜いて戻る乗用車が、自分の線の先に 40 s 止まっている対向の乗用車を、それが動く前に抜け、重ならない（直した後は 10.7〜13.1 s、横の間 0.40〜0.44 m）。直す前の版では 10 回とも止まったまま。8 の 3（向かってくる相手）を外すと落ちる。
- tests/transitBusStops.test.ts「keeps a … it gave up on beside it clear of it」（8 件）: 掴んだ後に止まって去らない自車のテストと同じ配置で、自車が 124〜127 s に去る（バスが横の車を見切って出た約 4 s 後）。セダン・乗用車とバスの間 0.2 m 以上、バスは出る。直す前の版では 8 件とも重なった（最小 −0.27〜−0.97 m）。8 の nit 1 を外すと落ちる。

tests/transitBusStops.test.ts（ファイル全体で 384 件。5 回目のレビューの直しで上の 8 件を足した。その前の 376 件は 4 回目のレビューの直しで 35 件を足したもの。その前の 341 件は 3 回目のレビューの直しで 31 件を足したもの。その前の 310 件は 2 回目のレビューの直しで 19 件を足したもの。その前の 291 件は、1 回目のレビューの直しの前の 317 件から対面 7.5 m の 42 件を「待つ」へ書き換え・掃引から外し、16 件を足したもの）:

- 停車中のバスの後ろの車: 一方通行の片側 1・2 車線は今までどおり後端から 1 m 以上後ろで待つ。片側 3 車線は付いてくる間は 1 m 以上後ろ、停車中に車体の間 0.5 m 以上で抜く（旗を立てると片側 3 車線の元のテストは落ちる、判定役の指摘どおり）。
- 寄せきる前に止まったバス（3 件）: (a) 始発の標柱の 8 m 手前に置いた便（体と言った寄せの差 2.2 m 超を前提として確かめる）で、扉を閉め始めた時に来たセダンが後端から 1 m 以上後ろで止まり、バスが車線に戻るまで抜かず、触れない。(b) 走っている便を停まる標柱の 20 m 手前に 6 m/s で置き（同じく差 2.2 m 超を確かめる）、付いてきたセダンが後端から 1 m 以上後ろで待ち、触れない（レビューの指摘で足した）。 (c) 始発の標柱の上に寄せて置いた便は、最初のフレームから他の車の look で車線の上（0.3 m 以内）に取られる。最初のフレームの遅れは置かれる前（体は原点）に測るので、`lagOf` はそれを 0 にする（2 回目のレビューの nit で足した。外すと遅れが原点からの距離になり、look の点が体のまま 2.2 m の外に出る）。
- 始発で待つバス: 「抜ける」4 つの道（一方通行の片側 2・3 車線、対面 14 m で 7 台とも抜けて後ろに止まる車 0・車体の間 0.5 m 以上、10.25 m・はみ出し禁止で 0.2 m 以上・10 km/h 以下）。「待つ」5 つの道（一方通行の片側 1 車線、対面 7.5 m、標柱の 8 m 手前で車線の中に止まったバスの片側 2・3 車線、対面の片側 2 車線・車道 10 m）で 1 台も抜けず、3 台以上が後端から 1 m 以上後ろで待つ。
- 列の最後尾（12 件、レビューの指摘で足した）: 標柱の 24・40 m 先に車を 1 台止めておき、6 s ごとに 1 台、60 s で発車して 30 s 先まで。6 つの組（対面 7.5 m の大型と乗用車、8 m 手前の片側 2・3 車線のセダン、標柱の上の片側 2 車線のセダン、10.25 m・はみ出し禁止のセダン）で、バスと車 0.2 m 以上・車どうし 1 m 以上。抜ける 2 つの組では 1 台以上抜け（抜く所が残っていることの見張り）、ほかの組では 1 台も抜けない。直す前の値は 4 の表、テストの組の直した後の最小はバスと車 0.343 m・車どうし 2.41 m。
- 発車の時刻の掃引（183 件、2 s ごとに 1 台）: 車体の間 0.2 m 以上、扉を閉め始めた時にまだ横に来ていなかった車はバスが出るまでに抜かない。
- 抜こうと出ていた車の掃引（61 件、対面 11.75 m・はみ出し禁止、4.6 m の乗用車を 6 s ごと、発車を 30〜36 s で 0.1 s 刻み）: 車体の間 0.2 m 以上。
- 対面の片側 2 車線・車道 10 m の「待つ」（上の 5 つ目、2 回目のレビューの nit で足した）: 抜く寄せはセダン 2.06 m で、look の帯 2.2 m の内だが上限 2 m を超える。上限の値を守る見張りで、上限を 2.3 m にすると 7 台とも抜けた。車道 10.25 m ではセダンが 2.00 m で抜ける。
- 止まったバス 2 台の同時の発車（16 件、2 回目のレビューの nit で足した）: 始発の標柱の 14 m 先にもう 1 台が始発で待ち、対面 10.25 m・はみ出し禁止で 4.6 m の乗用車を 20 s から 2 s ごと、2 台を同時に 37.5〜41.25 s で 0.25 s 刻みに発車させる。車が後ろのバスの横を這って抜いていること（待つ間に横で動いた車がいる）と、後ろのバスと車の車体の間 0.2 m 以上。横の車が前のバスを量ると `kerb.last` が前のバスへの決定に替わり、後ろのバスを残すのは横の掴み（`kerb.latch`）だけになる。latch を外すと、探針の 324 回（乗用車・セダン × 標柱の差 14・20 m × 発車 32〜52 s の 0.25 s 刻み）のうち 92 回で 0.2 m を割り、最小 −0.212 m（車が後ろのバスの前の角の横で線へ戻った）。外さない版は 324 回とも 0.342 m 以上（這う抜きの間隔）。[^probe-q3]
- 2 台目の都営バス（1 件、2 回目のレビューの重要な指摘で足した）: 一方通行 3 車線、2 台目の標柱を 24 m 先に置き、止まっている間は抜かずに後ろで待ち、車体の間 1 m 以上、自分の標柱に止まる（前扉と標柱 0.6 m 以内、`queued` でない）。上の 5 の値。
- 右横・右後ろの車（31 件、3 回目のレビューの重要な指摘で足した。`sideRun`: 対面 14 m で始発で待つバス、100 m 後ろから 8 m/s の車 1 台、自車を毎フレーム置き直す。自車の向きと速さも渡す）。6 の値。
  - 自車が交通の線の 2.4・2.8 m 右で車の中心の 3 m 後ろにずっといる（セダン・乗用車・大型の 6 件）: 25 s の間（20 s 以上横にいることを見張る）車は右へ 0.05 m より出ず、抜かず、自車との間は線の上のままの値（−0.01 m まで）。
  - 見る幅の端（4 件）: 3.2 m 右（出た先の右側面 + 0.5 m の 0.16〜0.20 m 内側。決定の寄せからの計算）では待ち、3.5 m 右（0.10〜0.14 m 外側）では 1 m 以上出て抜き、自車との間 0.5 m 以上。
  - 後ろから速く来る自車（3 件）: バスの 52 m 手前で 8 m（大型は 4 m）後ろに置いた自車が +5 m/s（大型 +7 m/s）で抜くまで、車は線の上で待ち、その後にバスを抜く。
  - 20 m 後ろから +3 m/s で来る自車（2 件、`ROADWAY_REAR_CHECK_M` 25 m の値の見張り）: 車は線の上で待つ。15 m にすると落ちる。
  - 自車の中心が車の中心の 1 m 前にいる（1 件）と、反対を向いて止まった自車が横にいる（1 件、ひとりのときに車が出た所の 5.45 m 以内に置く）: どちらも横にいる間は出ない。後者は過ぎてから出て抜く。
  - 抜く方（3 件）: 60 m 手前に止まっている自車（車が出始める時に 16〜18 m 後ろ）、後ろで反対へ走り去る自車、6 m 上の床版の自車の横では抜ける。
  - 出きった後に右から来る自車（2 件、3.2 m 右・20 m 後ろから +6 m/s、バスの 15 m 手前から）: ひとりのときと同じ時刻（+0.05 s まで）に抜け、自車との間 0.2 m 以上。体が決定の寄せの 0.1 m 内に入るのはセダンでバスの約 25 m 手前、乗用車で約 21 m 手前なので、15 m 手前から（初めの版のテストは 25 m 手前からで、体で見る形にして変えた）。
  - 1 台目が抜けた後、車が出始めてから 2 台目が 20 m 後ろに来る（5 件、`arrivingAfter`）: セダン・乗用車 × 1 台目が抜けて 2・3 s 後に、2 台目が来ている間に体が右へ出た量が 0.15 m 以下（測った最大 0.13 m）。バスの横で這っている大型（1 件）は 0.2 m 以下（0.15 m）。体の所で止めた車は抜くと決めた所よりバスに近いので、バスとの間 0.2 m 以上も確かめる（後ろから速く来る自車の 3 件も。31 件で測った最小は 0.77 m）。
  - 交通の車（1 件）: 2.4 m 右を走る操縦役の 4.6 m の車を、バスの 60 m 手前で 12 m 後ろに置き 30 m 手前で外す。いる間は線の上で待ち、外れた後に抜く。ロボタクシー（1 件、`extraObstacles`）が中心の 3 m 後ろにいる間も出ない。
  - 対面の片側 3 車線（2 件）: 自車が隣の車線の中央（3.25 m 右）にいても、セダンと大型は抜ける（自車との間 0.5 m 以上）。
- 止まっている自車（35 件、4 回目のレビューの重要な指摘で足した。`firstStopRun` に自車を置く `player` と、それをロボタクシー・交通の車として置く `standAs` を足した。自車は向きをバスの向きに、バスの操縦役にも見える。7 の値）。
  - バスの先に止まっている自車（19 件）: 対面 14 m・一方通行の片側 2・3 車線 × セダン・大型 × 自車の中心がバスの中心の 12 m 先（2.4・3.2 m 右）と 30 m 先（2.4 m 右）、と対面 10.25 m のセダンで 45 m 先（2.4 m 右、線へ戻るのが最も遅い車。`WAY_BACK_M` を 15 m にすると落ちる）。5 s ごとに車、便は 25 s に走り出す。便が走り出して 60 s 以内にバスが 30 m 進み、車と自車の間・車とバスの間が 0.2 m 以上。片側 3 車線の 3.2 m 右だけは、0.2〜0.56 m 出る抜きに掛からないので車は抜ける（自車との間 0.48 m）。
  - ロボタクシー（`extraObstacles`）と止まっている交通の車（4.6 m、操縦役で 2.4 m 右）を同じ所（12 m 先）に置く 2 件: バスが 60 s 以内に 30 m 進む。
  - バスの真横に止まっている自車（2 件、レビューの直し方のテスト）: 対面 14 m・大型・自車の中心をバスの中心に、2.4・2.8 m 右。バスが自車を待つ 90 s（`YIELD_STANDING_S`）とその後も、大型と自車の間が線の上の値（0.235・0.635 m）を 0.02 m より割らず、バスは出る。
  - バスの横にいて便が走り出した後に去る自車（2 件、レビューの (b) の配置）: 2 m 右・バスの中心の 3 m 先、35 s まで。乗用車・大型とバスの間 0.2 m 以上、バスは出る。
  - 掴んだ後に止まる自車（6 件）: 1 台目の鼻がバスの後端を 1 m 越えた時に、その車の中心の 7・10 m 先・2 m 右に自車を出し 40 s まで止める。便は 25 s。対面 10.25 m・はみ出し禁止のセダン・乗用車 × 7・10 m（4 件、`isCarBeside` を外すと落ちる）と、対面 14 m の乗用車・片側 2 車線の大型（2 件）。車とバスの間 0.2 m 以上、バスは出る。
  - 掴んだ後に止まって去らない自車（2 件）: 対面 10.25 m・はみ出し禁止のセダン・乗用車、自車を 1 台目の車の 10 m 先・2.4 m 右に出して去らせない。便が走り出して 150 s 以内にバスが 30 m 進み、車とバスの間 0.2 m 以上（横の車を待つのを 90 s で打ち切る `BESIDE_AT_REST_S` を外すと、バスは出ない）。
  - 戻る道に後から止まる自車（2 件）: 1 台目の鼻がバスの後端を 1 m 越えた時に、自車をバスの中心の 28 m 先（対面 14 m の大型）・20 m 先（対面 10.25 m のセダン）、2.4 m 右に出し 40 s まで止める。抜いた車と自車の間 0.2 m 以上（look の右の幅を外すと重なる）。
- `firstStopRun` の繰り返しの上限を 120 s から 180 s にした（バスが自車を 90 s 待つテストのため。ほかのテストは発車の後の秒数で先に終わる）。
- `firstStopRun` のセダンを置く所（3 回目のレビューの nit）: `placeCar` の `s` は道を引いた向きで数えるので、対面（北から南に引いた道）では `seg.length − putAt` を渡すようにした。既定の 100 m 後ろは 1000 m の道の真ん中（500 m）で、どちらで数えても同じだったので、今のテストの合否は変わらない。
- 外すと落ちることを確かめた規則（1 つずつ外し、他は入れたまま。2 回目のレビューの直しの後の 310 件で 16 の規則を全部やり直した。2026-12-06）:

  | 外した規則                                                                 | 落ちたテスト（310 件のうち）                                                                                                                                                                                      |
  | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `laneSpot` が体の遅れ（`shiftLag`）を引く                                  | 5 件: 寄せきる前に止まったバスの (a)(b)、8 m 手前の片側 3 車線の「待つ」1 件と列の最後尾 2 件                                                                                                                     |
  | `lagOf` が置かれる前の車の遅れを 0 にする（`isPlaced`）                    | 1 件: 寄せきる前に止まったバスの (c)                                                                                                                                                                              |
  | 寄せが 2 m を超える抜きは後ろに付く（`STANDING_PASS_MAX_SHIFT_M`）         | 12 件: 「待つ」の 4 件（対面 7.5 m、8 m 手前の片側 2・3 車線、対面の片側 2 車線・車道 10 m）、列の最後尾の 8 件（対面 7.5 m の 4 件、8 m 手前の 4 件）                                                            |
  | 上限を 2 m → 2.3 m（値そのもの）                                           | 1 件: 対面の片側 2 車線・車道 10 m の「待つ」                                                                                                                                                                     |
  | `kerbRiders` の絞り込みを `riderOf` で（`kerbRider` だけに戻す）           | 208 件: 片側 3 車線で付いてきた車が抜く 1 件、「抜ける」4 件、列の最後尾の抜ける組 4 件、掃引 (1) の全部 183 件（車が後ろで止まり、鼻が後端に来ないので発車しない）、2 台のバスの全部 16 件（横を抜く車がいない） |
  | `riderSights` の rider を `riderOf` で                                     | 同じ 208 件                                                                                                                                                                                                       |
  | `weighRider` の `isRiderYielding` を `riderOf` で                          | 161 件: 10.25 m・はみ出し禁止の「抜ける」1 件と列の最後尾 2 件、這う抜きの 2 つの道の掃引 142 件、2 台のバスの全部 16 件                                                                                          |
  | `BusPilot.standingRider` の `isYielding: () => true`                       | 同じ 161 件                                                                                                                                                                                                       |
  | 旗が下りたバスを、それへの決定を持っている車に残す（`ridersNow` の held）  | 20 件: 掃引 (1) の 13 件と (2) の 1 件（0.2 m を割る）、2 台のバスの 6 件                                                                                                                                         |
  | `isHeldBy` の `kerb.latch`（横で掴んでいる車）                             | 2 台のバスの 6 件（0.2 m を割る。最小は探針で −0.212 m）                                                                                                                                                          |
  | `isHeldBy` の `kerb.last`（抜くと決めて出ている・出ている途中の車）        | 掃引 (2) の 1 件（0.2 m を割る）                                                                                                                                                                                  |
  | `isHeldBy` の `kerb.dropping`（間に合わず下がっている車）                  | 掃引 (2) の 1 件（0.2 m を割る）                                                                                                                                                                                  |
  | 量り直しを「後ろに付く」に（`STAY_BEHIND`。外すと kerbPass で量り直す）    | 33 件: 掃引 (1) の片側 2 車線（扉を閉め始めた時にまだ横に来ていなかった車が、出る前に抜いた）                                                                                                                     |
  | 残したバスをその車だけに見せる（`riderSights` の `isHeldHere` の絞り）     | 2 件: 掃引 (1) の 1 件（10.25 m・はみ出し禁止）、2 台のバスの 1 件                                                                                                                                                |
  | 旗は `standing` の間だけ（外すと扉を閉める・右合図の間も立てる）           | 掃引 (1) の片側 2 車線の 33 件（扉を閉め始めた時にまだ横に来ていなかった車が、出る前に抜いた）                                                                                                                    |
  | 都営バスは旗の立ったバスを量らない（`riderSights` の `isBusBehindBus`、5） | 1 件: 2 台目の都営バス（−1.682 m、止まっている間に前へ抜けた）                                                                                                                                                    |

  3 回目のレビューの直し（6、`isRightClear`）の規則は、足した 31 件に対して 1 つずつ外した・変えた（2026-12-06、scratchpad の mutate.py。「線の上の車体より右」だけはファイル全体の 341 件で）。上の 16 の規則は 341 件でやり直していない（足した 31 件は右横の車を見る規則のためのもの）。

  | 外した・変えた規則                                                        | 落ちたテスト                                                                                                                                   |
  | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
  | 右へ出る前に `isRightClear` を見る（全体）                                | 31 件のうち 22 件: 待つ側すべて（ずっと横 6・端の内側 2・速く来る 3・20 m 後ろ 2・1 m 前 1・反対向き 1・2 台目 5・交通の車 1・ロボタクシー 1） |
  | 体がまだ出きっていない時だけ見る（外すと出きった後も見る）                | 2 件: 出きった後に右から来る自車                                                                                                               |
  | 体ではなく `kerb.shift` で「まだ出きっていない」を見る                    | 3 件: 2 台目                                                                                                                                   |
  | 塞がった時に寄せを体のある所まで下げる（`weighRider`）                    | 1 件: 2 台目                                                                                                                                   |
  | バスの横で掴んだまま這う車も見て止める（`riderSights`）                   | 2 件: 2 台目 1 件、バスの横で這う大型                                                                                                          |
  | 線の上の車体から測る（今の体から測る）                                    | 3 件: 2 台目 2 件、バスの横で這う大型                                                                                                          |
  | 余り `SLOW_LEAST_GAP` を 0 に                                             | 2 件: 端の内側（3.2 m 右）                                                                                                                     |
  | 余りを 1 m（`ENOUGH_GAP`）に                                              | 3 件: 端の外側（3.5 m 右）2 件、片側 3 車線の大型                                                                                              |
  | 止まっている後ろの車は数えない                                            | 1 件: 60 m 手前に止まっている自車                                                                                                              |
  | 交通の車を数える                                                          | 1 件: 交通の車                                                                                                                                 |
  | 自車を数える                                                              | 20 件                                                                                                                                          |
  | ロボタクシー（`extraObstacles`）を数える                                  | 1 件                                                                                                                                           |
  | 線の上の車体より右のものだけ（同じ線で後ろに付く車を数えない）            | 341 件のうち 199 件: 始発で待つバスの「抜ける」・掃引など（後ろに付く車に止められて抜かない）                                                  |
  | 横に並ぶものを数える（外すと後ろから来るものだけ）                        | 19 件                                                                                                                                          |
  | 横は向きを問わない（同じ向きだけにする）                                  | 1 件: 反対を向いて止まった自車                                                                                                                 |
  | 横の範囲の前半分（相手の後端が車の前端の 1 m 先まで。後ろ半分だけにする） | 11 件                                                                                                                                          |
  | 後ろ 25 m（`ROADWAY_REAR_CHECK_M`）を 15 m に                             | 8 件: 20 m 後ろから来る自車 2 件、2 台目 5 件、交通の車                                                                                        |
  | 後ろは同じ向きだけ（向きを問わない）                                      | 1 件: 反対へ走り去る自車                                                                                                                       |
  | 同じ高さだけ（3 m）                                                       | 1 件: 床版の自車                                                                                                                               |
  - 1 回目のレビューの直しの後の表（291 件）からの違いは、足したテストの分だけ（`riderOf` の 3 つと `isYielding`・held・`isHeldHere`・上限で 16・16・16・16・6・1・1 件増えた）。それまでの行の落ちる件数は変わらなかった。2 回目のレビューが「外しても 291 件が全部通る」とした 3 つ（`kerb.latch`・`lagOf` の `isPlaced`・上限の値 2 → 2.3）は、どれも落ちるテストを持つようになった。
  - 直す前の表（317 件）からの違い: `STAY_BEHIND` を外した時の「寄せきる前に止まったバスの 1 件」は落ちなくなった（来た車の抜きは寄せが 2 m を超え、`STANDING_PASS_MAX_SHIFT_M` でも後ろに付く）。`STAY_BEHIND`・旗の段・held で落ちる数が減った分（17・17・1 件。新旧の表の差から数えたもので、対面 7.5 m の掃引を外した分と見ている。直す前の版の 7.5 m の掃引だけを数え直してはいない）は、掃引から外したので数に入らない。

  4 回目のレビューの直し（7）の規則は、ファイル全体の 374 件に対して 1 つずつ外した・変えた（2026-12-06、scratchpad の fx5/mutate.py）。その後に足した 90 s の打ち切りと 2 件（376 件）は、打ち切りと `isCarBeside` だけを掴んだ後に止まる自車の 8 件でやり直した。上の 2 つの表の規則は 374・376 件でやり直していない（足した 35 件は 7 の規則のためのもの）。

  | 外した・変えた規則                                                       | 落ちたテスト（374 件のうち）                                                                                                   |
  | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
  | 抜く先に止まっているものがあれば後ろに付く（`isWayOutBlocked`、全体）    | 21 件: バスの先の自車 17 件（片側 3 車線の 3.2 m 右の 2 件を除く）、ロボタクシーと交通の車の 2 件、バスの真横の自車の大型 2 件 |
  | 戻る道の範囲（`WAY_BACK_M` を 0 に）                                     | 7 件: バスの先の自車の 30 m 先 6 件と 45 m 先 1 件                                                                             |
  | `WAY_BACK_M` 35 → 15 m                                                   | 1 件: 45 m 先                                                                                                                  |
  | 戻る道の範囲は線の上の車体より右だけ（外すと線の上のものも数える）       | 4 件: 列の最後尾の抜ける組（標柱の上の片側 2 車線と 10.25 m・はみ出し禁止 × 24・40 m 先）                                      |
  | 止まっているもの（1 m/s 未満）だけ（外すと動いているものも数える）       | 3 件: 「抜ける」の片側 2 車線・対面 14 m・10.25 m・はみ出し禁止（前の車が抜いている間、後ろの車が待った）                      |
  | 自車を数える                                                             | 19 件: バスの先の自車 17 件、バスの真横の自車の大型 2 件                                                                       |
  | ロボタクシー（`extraObstacles`）を数える                                 | 1 件: ロボタクシー                                                                                                             |
  | 交通の車を数える                                                         | 1 件: 交通の車                                                                                                                 |
  | ほかの旗の立った相手も数える（左端の旗を除く形にする）                   | 0 件（除く形と数える形で結果が同じ。旗の相手は左端にいて、寄せた線の帯にはまず入らない）                                       |
  | 横で掴んでいる車がいる間バスは出ない（`isCarBeside`）                    | 4 件: 掴んだ後に止まる自車の 10.25 m・はみ出し禁止の 4 件                                                                      |
  | 横の車が止まって 90 s たったらバスは待つのをやめる（`BESIDE_AT_REST_S`） | 2 件: 掴んだ後に止まって去らない自車（バスが出ない）                                                                           |
  | look の右の幅（体が姿勢より右に出ている分）                              | 2 件: 戻る道に後から止まる自車                                                                                                 |
  | look の右の幅を kerbLook が一歩を返す間だけにする                        | 同じ 2 件                                                                                                                      |

- `shiftLag` の形（レビューの nit）: tests/bicycles.test.ts の「riders spawned on a grid of 9 m and 4.3 m streets」を、main の traffic-ai.ts・pilot.ts、直す前（任意の欄を後から足す）、直した後の 3 つで交互に 5 回ずつ（ロードアベレージ 9〜11）: main 1.24〜1.40 s、直す前 1.54〜1.62 s、直した後 1.25〜1.29 s。main と同じに戻った。`just measure-perf` のフレーム時間は測っていない。

## ヘッドレス

**5 回目のレビューの直しの後**（`just check-transit-buses http://localhost:5722/tokyo-od-game/`、この作業木の開発サーバー、2026-12-06 19:18〜19:25 JST、413 s、ほかの担当の計測と同じ機械でロードアベレージ 12〜30）: 3 段を通して 21 の検査すべて合格。[^qa-q6]

- 出現 9 回・9 便、停車 4（前扉と標柱の差 −0.06・+0.30・+0.09 m、shiftM 3、kerbGapM 1.26・1.23・1.12 m。もう 1 回は、同じ標柱 0448-07 に止まっていた b5 の後ろに来た b6 が標柱の 13.52 m 手前で `queued` の停車。2 回目のレビューの直しの後の回と同じ場面）、`seenBusFrames` 8,325、時間調整 1 回（8.6 s）、汎用 bus 4 台（都営の道 0・方向指示器が点いたフレーム 0）、live で 9 台 → ODPT を塞いで 85 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。
- 交通の車が止まっているバスを量った行（riderId が `bicycle_spawned.carId` に無い `traffic_kerb_pass`、4 セッション）: 15 行。pass 9 行（shiftM 0.17〜1.10 m、そのうち 2 行は横に並んで掴んだ `beside: true`）、follow 4 行（`leftTurn` 2・`noRoom` 2）、free 2 行。止まっているバスを相手にした `traffic_kerb_follow` は 0 行。
- `just check-bicycles http://localhost:5722/tokyo-od-game/`（同じ開発サーバー、19:25〜19:34 JST）: 30 の検査のうち 28 合格。交通の車の検査（車道の自転車の横の交通の車の最小 1.03 m・43.9 km/h、重なり 0、1 台の自転車の後ろに 30 s 以上の `traffic_kerb_follow` 0、自転車との事故 0）と `uncaught_error` 0・`log_schema_invalid` 0 は合格。落ちた 2 つは自車の自動運転（AutoDriver、この PR は触っていない）の検査: 「the autopilot never alongside under 1 m above 30 km/h」（横にいた 94 フレームのうち 11 フレーム、最小 0.99 m・45.6 km/h）と「no sidePassing booked」（1 件）。ログ（セッション 9b4909d5）では、自動運転が自転車に寄せ 0.55 m の pass を決めて近づいていた所で、10:30:03.7 Z に道路グラフが作り直され（`pavements_built`・`transit_route_cover`・`route_lane_blocked` の再探索）、0.4 s 後に横で pass を決め直し（`beside: true`）、その 0.5 s 後に寄せ 0 のまま 0.99 m・44.5 km/h で横を抜けた（`side_pass_crossed` の offence）。
- 落ちたのでもう 1 回（同じ木・同じ開発サーバーを立て直して、19:36〜19:46 JST）: 30 の検査のうち 29 合格。自動運転の 2 つは合格（横にいた 14 フレームの最小 1.10 m、sidePassing 0 件）。落ちたのは別の 1 つ「no traffic car behind one rider 30 s or more」で、車道 4.3 m の街路 881 で交通の車 85 が自転車 49 の後ろに 70.1 s 付いた（`traffic_kerb_follow` の reason は 3 行とも `crosswalk`、kerbPass の gapM 0.18 m。横断歩道のすぐ手前の自転車は抜かない T1 の規則で、自転車は視界の外にいた。「視界で 60 s 以上止まっている自転車」の検査は 0 で合格）。交通の車と自転車の最小はこの回 0.09 m・21.7 km/h（重なり 0、1 m 未満で 30 km/h 超のフレーム 0 なので合格。1 回目は 1.03 m）。どの車かはログからは分からない。
- main（origin/main b76e26c の src の複製、開発サーバー 5723、19:52〜20:02 JST）で 1 回: 30 の検査すべて合格（交通の車と自転車の最小 1.06 m、自動運転 1.05 m、30 s 以上の follow 0）。この版は 2 回とも落ち、落ちた検査は回ごとに違った。どちらもこの回の差分が触れない所（自動運転の pass、横断歩道の手前の自転車への follow）というのはコードの読みで（`outForRider` は rider のために右へ出た車の右の帯だけを変え、自転車自身と自動運転には掛からない。`isHeldBeside` は止まっているバスだけ）、自動運転の寄せが 0 になった因果もログの順序からの読み。決定的な探針では、自転車を抜いて戻る車の配置（onc2 2,730・edge 3,312・乗用車の重さの 546・狭い道の 16）が main と全行同じ。帰属は確かめていない（6 回目のレビューが足した回数と 3 つの失敗の中身はまだのこと）。

**4 回目のレビューの直しの後**（`scripts/qa/transit-buses.ts --base http://localhost:5722/tokyo-od-game/`、この作業木の開発サーバー、2026-12-06 17:09〜17:17 JST、437 s、ほかの担当のヘッドレスと同じ機械）: 3 段を通して 21 の検査すべて合格。[^qa-q5]

- 出現 10 回・10 便、停車 4（前扉と標柱の差 +0.30・+0.04・+0.24・+0.09 m、shiftM 3、kerbGapM 1.22・1.14・1.10・1.12 m、`queued` 0。3 回目の直しの後の回とほぼ同じ値）、`seenBusFrames` 7,757、汎用 bus 3 台（都営の道 0・方向指示器が点いたフレーム 0）、live で 9 台 → ODPT を塞いで 75 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。look の右の幅を寄せていくバスにも掛けた後も、停車の位置と寄せは変わらなかった。
- 交通の車が止まっているバスを量った行（riderId が `bicycle_spawned.carId` に無い `traffic_kerb_pass`、3 セッション）: 14 行。pass 9 行（shiftM 0.21〜1.11 m、そのうち 3 行は横に並んで掴んだ `beside: true`）、follow 5 行（`leftTurn` 3・`noRoom` 2。`noRoom` が寄せの上限・`isRightClear`・`isWayOutBlocked` のどれかはログからは分からない）。`traffic_kerb_follow` は 2 行（どちらも `leftTurn`）。実の道でも抜く行は出ている。
- `scripts/qa/bicycles.ts`（同じ開発サーバー、17:17〜17:27 JST）: 30 の検査すべて合格（車道の自転車の横の交通の車の最小 1.05 m・24.3 km/h、重なり 0、1 台の自転車の後ろに 30 s 以上の `traffic_kerb_follow` 0、自車の自動運転の最小 1.11 m、自転車との事故 0、`uncaught_error` 0・`log_schema_invalid` 0。3 回目の直しの後の回と同じ最小 1.05 m）。昼の段のセッションにも止まっているバスを量った行が 10 行（pass 5・follow 5（`leftTurn` 1・`noRoom` 4））と、バスの後ろの `traffic_kerb_follow` 5 行（自転車の検査は数えない）。
- この 2 つのヘッドレスは、7 の 2 の待ちを 90 s で打ち切る（`BESIDE_AT_REST_S`）前の版で走らせた。打ち切りは横の車が 90 s 止まった後だけ効く。
- 1 回目（16:59〜）は、バスの検査の live の段の途中でこの作業木の traffic-ai.ts のコメントを直したため、開発サーバーがページを読み込み直し（vite の page reload、17:04:59）、その段が進まなくなったので止めて走らせ直した（preset・clock の段の 16 の検査はその回も合格）。

**3 回目のレビューの直しの後、origin/main b76e26c（#169〜#172）へ rebase した木**（`just check-transit-buses http://localhost:5720/tokyo-od-game/`、この作業木の開発サーバー、2026-12-06 14:39〜14:46 JST、448 s、ロードアベレージ 6〜15）: 3 段を通して 21 の検査すべて合格。[^qa-q4]

- 出現 9 回・9 便、停車 4（前扉と標柱の差 +0.30・+0.04・+0.24・+0.09 m、shiftM 3、kerbGapM 1.23・1.14・1.10・1.12 m、`queued` 0）、`seenBusFrames` 9,213、時間調整 0 回、汎用 bus 3 台（都営の道 0・方向指示器が点いたフレーム 0）、live で 9 台 → ODPT を塞いで 75 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。バスの後ろの列は最大 1 台。
- 交通の車が止まっているバスを量った行（3 回目のレビューの nit。riderId が `bicycle_spawned.carId` に無い `traffic_kerb_pass`。どれも 0448-07 の手前の街路 1628 と隣の 1635）: 3 セッションのどれにもあり、合わせて 12 行。pass 9 行（shiftM 0.21〜1.11 m、そのうち 3 行は横に並んで掴んだ `beside: true`）、follow 3 行（どれも `leftTurn`）。`noRoom` の follow（寄せの上限、`isRightClear`）と、止まっているバスを相手にした `traffic_kerb_follow` は 0 行。2 の直しが実プレイで働いていることの裏付け（前の回の 3 セッションは 0 行だった）。抜き終えた車とバスの離隔はこのヘッドレスでは測っていない。
- `just check-bicycles http://localhost:5720/tokyo-od-game/`（同じ開発サーバー、2026-12-06 14:47〜14:57 JST）: 30 の検査すべて合格（車道の自転車の横の交通の車の最小 1.05 m・重なり 0、1 台の自転車の後ろに 30 s 以上の `traffic_kerb_follow` 0、自転車との事故 0、`uncaught_error` 0）。この回の昼の段のセッションにも止まっているバスを量った行が 10 行（街路 1628 ほか、pass 6 行で shiftM 0.10〜0.78 m、follow 4 行: `leftTurn` 2、`noRoom` 2）と、バスの後ろの `traffic_kerb_follow` 1 行（10 s、`noRoom`、車道 20.5 m）があった。`noRoom` の 2 行はどちらも gapM −1.17 m（抜くには 2.17 m 出る、寄せの上限）。自転車の検査はバスの行を数えない（scripts/qa/bicycles.ts）。
- 同じ木で `isRightClear` の初めの版（`kerb.shift` で見る・今の体から測る・寄せを保つ、2026-12-06 13:53〜14:00 JST、435 s）も 21 すべて合格し、止まっているバスを量った行が 10 行（pass 8・`leftTurn` 2）、バスの後ろの列は最大 2 台（`queued` の b5 が b4 の後ろで 13.52 m 手前に停車）だった。
  **2 回目のレビューの直しの後**（`just check-transit-buses http://localhost:5720/tokyo-od-game/`、この作業木の開発サーバー、2026-12-06 12:24〜12:31 JST、壁時計 413 s、ロードアベレージ 26 → 8、ほかの担当の計測と同じ機械）: 3 段を通して 21 の検査すべて合格。[^qa-q3]

- 出現 9 回・9 便、停車 4（3 回は前扉と標柱の差 −0.03・+0.30・+0.09 m、shiftM 3、kerbGapM 1.25・1.23・1.11 m）、`seenBusFrames` 8,599、時間調整 1 回（8.7 s）、汎用 bus 4 台（都営の道 0・方向指示器が点いたフレーム 0）、live で 9 台 → ODPT を塞いで 85 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。
- 停車の 4 回目は、同じ標柱 0448-07 に止まっていたバス b5 の後ろに来た b6 が後ろで待ち、標柱の 13.52 m 手前で停車した（`queued`、b5 の発車の 9 s 後に発車）。バスの後ろのバスは列として扱われた。Y の渋滞（参考）は停留所にいたフレーム 1,795 のうち 66（4 %、最大 6 台）、バスの後ろの列は最大 1 台（この b6）。
- 同じ場面は 2 回目のレビューの回（直す前の版、9 セッション）にもあった: 0448-07 の手前の街路 1628 で、後ろのバスが標柱の 13.51〜13.52 m 手前で `queued` の停車をした 3 セッションのどれでも、その前後 1 分以内に、止まっているバスへの kerbPass の決定をバスが出していた（例: 5b0ebc33 の 44 → 27 で pass・寄せ 0.63 m の 1 s 後に follow。バスの id は、自転車の交通の車でないのに相手（riderId）になった id から読んだ）。直す前の版の 9 セッションの数（`traffic_kerb_pass` と `traffic_kerb_follow` を合わせて数える）: 止まっているバスを相手にした行が pass 34・follow 19、そのうちバスが出した行が pass 10・follow 6。この回の 3 セッション: `traffic_kerb_pass` 17 行・`traffic_kerb_follow` 0 行で、止まっているバスを相手にした行は 0、バスがバスに出した行も 0。同じ場面で決定の行が出なかったことは直しと合うが、この回は止まっているバスを量る行がほかの車にも 1 行も無かったので、弱い証拠にとどまる。
- `just check-bicycles` は走らせ直していない（5 の直しは相手の `kerbRider` が null のとき、つまり相手が都営バスのときだけ効き、自転車の相手は変えない）。

**レビューの直しの後**（`just check-transit-buses http://localhost:5720/tokyo-od-game/`、この作業木の開発サーバー、2026-12-05 19:02〜19:09 JST、壁時計 414 s、ロードアベレージ 7 前後）: 3 段を通して 21 の検査すべて合格。[^qa-q2]

- 出現 9 回・9 便、停車 3（doorOffM −0.13・+0.59・+0.04 m、shiftM 3・3・3、kerbGapM 0.48・2.41・1.14 m）、時間調整 1 回（60 s 打ち切り）、汎用 bus 4 台（都営の道 0・方向指示器が点いたフレーム 0）、live で 9 台 → ODPT を塞いで 85 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。
- Y の渋滞（参考）: 停留所にいたフレーム 2,293 のうちバスの 80 m 以内で `standing >= 6` が 380（17 %、最大 6 台）。バスの後ろ 40 m に同じ線で止まっていた車は最大 0 台。
- その前の 2 回（18:37〜18:45 と 18:49〜18:56、同じ規則のコード。2 回目はコメント 1 行だけ違う）は、21 のうち 2 つが落ちた。
  - 「見えているバスが 1 フレームに 3 m より跳ばない」: バスが視界に入ったフレームが 0（`seenBusFrames` 0）で不合格。120 s の間、どのバスもカメラの視界に入らなかったことになる。
  - 「寄せ」: 停留所 0448-08 で、出たばかりのバスが寄せきる前に止まった（shiftM 2.32・2.66・2.7、kerbGapM 3.9〜4.0 m）。出現は視界の外に限るので、視界の判定が効かない回では停留所のすぐ手前にもバスが出る。0448-08 には、ほかの作業木のログも含めて 61 回の停車があり、どれも shiftM 3 だった。
  - 2 回目と同じ時刻に、直す前の複製（scratchpad、vite 5721）は 21 すべて合格した。視界の判定（`TrafficAI.isSeen`）を 5720 と 5721 で同時に 48 s 標本にした探針では、どちらも同じに見えた（最初のバスが 16〜20 s から見える）。3 回目（上）は、ほかのヘッドレスと並べずに走らせて合格した。その後、開発サーバーを立て直して preset の段だけを 2 回（19:15〜19:20 JST）走らせ、14 の検査が 2 回とも合格（`seenBusFrames` 5,099・4,867、停車 4・3 回、kerbGapM はどれも shiftM 3 で 0.47〜2.44 m）。この版で 3 回続けて合格、2 回落ちた。
  - 原因は突き止めていない。負荷とは言い切れない（2 回目と同じ時刻の直す前の複製は合格し、直す前の版の回はロードアベレージ 35〜60 でも合格している）。この PR の変更は交通の車の判断だけで、出現や視界には触れていない。

以下は直す前の版（レビューの指摘の前）の記録。

`just check-transit-buses http://localhost:5720/tokyo-od-game/`（この作業木の開発サーバー、2026-12-05 15:42〜15:49 JST、壁時計 418 s、ほかの担当の計測でロードアベレージ 35〜60）: 3 段を通して 21 の検査すべて合格。[^qa-q]

- 出現 9 回・9 便、停車 3（doorOffM −0.23・+0.62・+0.04 m、shiftM 3・3・3、kerbGapM 0.49・2.45・1.15 m）、時間調整 1 回（60 s 打ち切り）、汎用 bus 4 台（都営の道 0）、live で 9 台 → ODPT を塞いで 90 s で時刻表に戻り 8 台、`uncaught_error` 0・`log_schema_invalid` 0。
- Y の渋滞（参考、合否にしない）: 停留所にいたフレーム 1,840 のうちバスの 80 m 以内で `standing >= 6` が 299（16 %、最大 6 台）。バスの後ろ 40 m に同じ線で止まっていた車は最大 1 台（前の回と同じ）。16 % は PR G の回（6 %）より多く PR F の最後の回（26 %）より少ない。周りの信号待ちで動く数で、この PR の効きは読み取れない。
- `just check-bicycles`（同じ開発サーバーを立て直して、2026-12-05 17:12〜17:20 JST）: 30 の検査すべて合格（車道の自転車の横の交通の車の最小 3.4 m・重なり 0、`traffic_kerb_follow` の 30 s 以上 0 など）。scripts/qa/bicycles.ts の「1 台の自転車の後ろに 30 s 以上」の検査は、自転車の交通の車の id（`bicycle_spawned.carId`）の `traffic_kerb_follow` だけを数えるようにした。止まっているバスも左端の旗を持つので、ドウェルの間バスの後ろで待つ車がその行を書きうるため。
- 停車 3 回とも `kind: "stop"`（途中の停留所）。**始発で待つバスは銀座四丁目の 120 s では出ていない**ので、始発の列が消えたことはテストでだけ確かめた。

## まだのこと

- **いちばん大きい残り（4 回目のレビューの直しの後）**: 車がバスの横で掴んだ後に、その先に止まったもの（自車など）が居続けると、横の車は止まったまま残り、それがバスの前半分の横ならバスの look がその車を前に取ってバスも出ない。掴んだ後に自車を 1 台目の車の 10 m 先に出して去らせない 300 s の 18 回（対面 14 m・片側 2 車線・10.25 m はみ出し禁止 × 3 種 × バスが自車を見る・見ない）で、自車が線の 2.4・2.8 m 右なら 4 回（対面 14 m と片側 2 車線のセダン）がバス 0 m のまま。直す前の版とレビューの案の形でも同じ 4 回。main では車がバスの横へ出ないので起きない。7 の 2 の待ちを 90 s で打ち切る前は、10.25 m・はみ出し禁止のセダンと乗用車の 4 回も加わっていた（打ち切ると、バスは止まっている横の車の 0.34 m 横を抜けて出る）。自車が線の 2.0 m 右だと 16 回で止まるが、これはバス自身の線の look の 2.2 m の内に自車がいるためで、main でも止まる（4 回目のレビューの pre_existing）。自車が去れば解ける（掴んだ後に止まる自車の 288 回では、去った後にバスは 288 回とも出た）。[^probe-q5]
- 向かい合って止まった 2 台が動かなくなるのは main からある（5 回目のレビューの pre_existing）: look の帯は幅 2.2 m で相手の向きを見ないので、車道 4.3 m・5 m の対面（対向の線の間 1.65・2.0 m）では、止まっている対向の車の前で止まり、放しても両方動かない（探針 narrow、main・直した後とも 4/4 回。幅員 4.3 m は地理院のタイル 1001 枚の道の長さの 49 %、レビューの値）。信号なしの作り物の角でも、main で 792 回中 223 回、曲がる車が対向の車の前で止まったままになる（8 の表、左折 60° と幅員 4.3 m の道への出入りが主）。この PR では変えていない。
- 車道 5.5 m の対面で自転車を抜いて戻る 8 m の大型は、戻る先に止まっている対向の車に最大 0.146 m 入る（探針 onc2、main と全行同じ値。直す前の版はそこで止まり続けた）。main からある。
- 横の車が 2 台以上の時の 90 s の数え方（8 の nit 2）は、その配置を測っていない（コードの読みだけ）。
- 5 回目のレビューの直しの後の `just check-bicycles` は 2 回とも落ちた（28/30・29/30、自動運転の 1 m 未満の横と sidePassing、横断歩道の手前の自転車の後ろの 70 s の follow。ヘッドレスの節）。main の 1 回と 4 回目の直しの後の 2 回は合格。6 回目のレビューが回数を足した: 昼の段は head 8 回中 3 回失敗、base 7 回中 0 回（レビューが head と base を同時に並べた `--phases day` の 6 組では head 5/6・base 6/6 合格）。落ちた検査は 3 回とも別で、どれもこの差分が変える所ではない。(a) 自動運転の 30 km/h 超で 1 m 未満の横（0.99 m）と sidePassing。道路グラフの作り直しの後で、AutoDriver はこの差分が触らない。(b) 車 85 が自転車 49 の後ろに 70.1 s（`crosswalk`、車道 4.3 m の街路）。同じ「1 台の自転車の後ろに 30 s 以上」は、この差分の無い版のログにもある（origin/main 76fa9eb で 40 s、#173 の枝で 70.1 s）。(c) 1 回、自動運転の追いかけが何も測らなかった（3 回の追いかけが、赤信号で止まり、抜き始めた所で自転車が退場し、列で止まった都営バスの後ろの車の後ろで待った。最後のものは main でも待つ形）。flaky とは判断していない。[^review-q6]
- 止まっているバスを抜いた直後に左折する車が、角で止まったままになる（6 回目のレビュー、記録して直さない）: 左折の手前では抜かない 30 m（`isTurningLeftWithin`、`LEFT_TURN_NO_PASS_M`）を車の今の位置から測るので、左折の 30 m より手前で抜くと決めた車は、バスの先 12 m の左折でも抜く。抜いた後の角で、入る道の停止線に止まっている対向の車の前で止まり、車・対向の車・後ろのバスが 200 s まで動かない（対向の車を 25 s・40 s で放しても同じ）。探針 busCorner（node の 12〜50 m 手前に扉を開けたバス、代役の操縦役で本物の BusPilot ではない、信号なしの作り物の角、入る道の停止線に対向の車が 60 s 止まる）で、乗用車は対面 10.25 m（寄せ約 1.9 m で中央を越える）から 7.5 m への 60° の左折で 8/25（はみ出し禁止は 1/25）、119° で 1/25、90° は 0/50。車道 14 m の道からは 0/300。main はバスの後ろで待つので 0/75。look の広げを外した版でも同じ 8/25 で、8 の広げとは関係ない。実の道（銀座四丁目のこの版の 14 セッション、バスを抜く 80 行）の寄せは中央値 0.64 m・最大 1.13 m で、中央を越えた回は 0。同じ止まり方は main が自転車を抜いた後にもある（車道 7.5 m どうしの 60° の左折で乗用車 4/25、10t・バス 20/25）。直しの案（試していない）: 止まっているバスでは、左折までの距離を抜き終える所（バスの前端 + `LATCH_PAST_M`）から測って follow にする。[^review-q6]
- 向かってくる相手には広げない例外（8 の 3）は、4 回目の直しの勝ちを、対向の内側の車線に向いて止まる自車の分だけ返す（6 回目のレビュー、記録して直さない）: 対面 10.25・12 m で中央を越えてバスの横に出ている車の 10〜30 m 先に、対向の内側の車線（線の 3.3 m 右）の自車が後から止まる。車は寄せがある間は自車の前で止まるが、バスの旗が下りて寄せが 0 に戻ると帯から自車が外れ、体が 1.3〜1.9 m 出たまま進んで自車の角に入る。探針 oncLate 288 回（自車は瞬間に現れる置き方）で、重なりは head 66 回、8 の 3 を外した版 62 回。差の 4 回（−0.005〜−0.195 m、1.5〜2.7 m/s）が 8 の 3 の払い（残り 62 回は急に現れた自車に止まりきれない探針の作りで、両方同じ）。初めから止まっている向かい合う自車は `isWayOutBlocked` が取る（重なり 0 のまま）。自車には向きを問わず広げる形はこの 4 回を 0 にするが、角の手前で自転車を抜いた車が出口の停止線の自車の前で止まり続ける回を 600 回中 101 回増やした（bikeCornerPlayer）ので、入れていない。main では車がバスの横へ出ないので起きない。直しの案（試していない）: 自車への広げを、look の届く先に曲がる弧が無い時だけにする。[^review-q6]
- 終点で `finished` になって見えている間止まり続けるバスには旗を立てていない（扉を閉めた後なので）。その後ろの列は残る。
- バスに付いてきてすぐ後ろで止まった車（片側 2 車線の一方通行など）は、止まった所から横へ出る余地が無く、今までどおり待つ。
- 対面の車道 7.5 m（中央を越えて抜く）では、寄せが 2 m を超えるので全車が後ろで待つ（4、main と同じ）。始発の 120 s の列は 7.5 m の道では残る。
- 始発の列が残る対面の道は 7.5 m より広い（2 回目のレビューの探針、寄せきったバス、列の最後尾なし・あり）: 片側 1 車線の対面は幅員 6〜14 m のどれでも全車が待つ（車道は 6〜7.5 m）。片側 2 車線の対面でも車道 8〜10 m は全車が待つ（10 m で抜く寄せはセダン 2.06 m・乗用車 2.04 m・大型 2.39 m で、どれも 2 m を超える。この PR の探針）。抜けるのはセダンと乗用車が車道 10.25 m 以上（寄せ 2.00・1.98 m）、8 m の大型が 11.75 m 以上。[^review-q2][^probe-q3]
- 扉を開けて止まっている都営バスの後ろに来た都営バスは、main と同じく後ろで待つ（5）。始発で待つバスの後ろのバスも同じ。
- 車線の中に止まったバス（始発の標柱の 8 m 手前に置かれた便）の後ろでは、どの道でも全車が待ちの間ずっと並ぶ（main と同じ）。対面 14 m・10.25 m・11.75 m（はみ出し禁止）は寄せが届かず抜く余地が無いため（レビューの探針で最長 51 s）、一方通行の片側 2・3 車線は抜くと 2.5〜3.4 m 寄るため（4）。体が寄せに追いつくまで標柱の手前から寄せ直す直しは試していない。
- kerbPass は抜いた先に線へ戻る余地を見ない（T1 からの規則、pre_existing）。止まっているバスは寄せ 2 m の上限で帯の内に収めたが、規則そのものは自転車の相手でも同じ。自転車での重なりは測っていない（寄せが帯の内に収まる）。
- 実の道でも列は残る: レビューのヘッドレス（銀座四丁目）で、幅 20.5 m の道で止まったバスの後ろに車 2 台が 40 s 以上付いた（`traffic_kerb_follow`、reason は `noRoom` と `moving`）。上の「付いてきてすぐ後ろで止まった車は待つ」のとおり。
- ~~発車の時、TrafficAI の車が横にいてもバスは待たない（`mustYield` は自車だけ）。~~ **訂正（4 回目のレビューの直し、2026-12-06）**: 横で掴んでいる車（`kerb.latch` がそのバス）がいる間は、バスは出ない（7 の `isCarBeside`）。`mustYield` は今も自車だけで、掴んでいない車（後ろから来る車など）は待たない。横にいる車は寄せを保って抜け終える。テストの掃引の最小は 0.342 m（10.25 m・はみ出し禁止の這う抜き、這う抜きの間隔そのもの）。
- 鼻がバスの後端の少し手前にある時に扉が閉まり始め、穏やかには止まれない車（trafficKerb の committed）は、寄せを保って下がりきれずにそのまま横を抜けることがある（第31条の2 の「その速度又は方向を急に変更しなければならないこととなる場合を除き」に当たると見た）。乗用車の掃引で 61 件中 1 件（32.2 s、車体の間 1.09 m）。そのため乗用車の掃引では「抜かない」を確かめていない。
- 左折の先の標柱と 90 s の見切りの後は直していない（上の PR G の節の訂正）。
- 自車がバスの手前までずっと右横・右後ろにいた車は、バスの後ろで止まり、自車が去ってもそのバスの待ちの間は抜けない（6 の「代わりに払うもの」、main と同じ）。止まった所から横へ出る余地が無いため（付いてきてすぐ後ろで止まった車と同じ）。
- T1 の kerbPass は、自転車を抜く時も右横・右後ろの自車を見ない（同じ仕組み、pre_existing）。6 は止まっているバスの決定にだけ掛けた。main では、自車が横に並べる広い道の自転車の寄せは 0 で、対面 10.25 m の大型だけ 0.28 m 寄る（3 回目のレビューの読み）。自転車での接触は測っていない。
- `isRightClear` はブラウザでは再現していない（テストと使い捨ての探針だけ。自車に物理の体は無く、毎フレーム置き直した点）。対向車がいる中で中央を越えて抜く場面も見ていない。
- `isRightClear` の後ろの判定（4 回目のレビューの nit）は 1 m/s 以上なら車より遅い自車も数える。追い越された 6 m/s の自車が 25 m の内外を行き来すると、車は出始めては止められ、0.59 m 出てバスの後ろで止まり、走り続ける自車がその横に 0.15 m 入る（レビューの探針。止まっている車に動いている自車が入る形）。近づく速さ（自車の速さ − 車がバスの横を行く速さ（車の速さと抜きの上限の小さい方））で数える形を試したが、レビューの 90 回（自車が前を 0・3・6 m/s で行く）で重なりの最小が −0.15 → −0.582 m に悪くなった（車が早く出て、後から自車が横に来る）。1 m/s のままにした。[^probe-q5]
- 遅れて塞がれた車がバスの横を 0.2 m 未満で這う（4 回目のレビューの nit、直さない）: 出ている途中で後ろから自車が来て follow になった車は、寄せが 0 へ戻る間ほとんど止まり、体は 1.8 m 出たまま少しずつ線へ戻る。自車が過ぎると抜きを量り直し、寄せは 0 から出始めるが、体はまだ線の方へ動いていて、10 km/h の這う上限（量り直した時の間隔 0.29 m から）で掴んだ後もバスの方へ寄った（対面 10.25 m のセダン、量り直した時 0.29 m、掴んだ時 0.007 m、その後 −0.02 m。この PR の探針の 0.1 s ごとの値）。範囲: 自車が 25 m に入る時を 1 m 刻みで振った 3,654 回（対面 10.25・12・14 m × 3 種 × 2 つの出し方 × +1〜12 m/s）で、バスと車の最小 −0.021 m（10.25 m のセダン、負は 3 回）、0.2 m 未満は 55 回（10.25 m 27・12 m 23・14 m 5）。この PR の直しの前後で同じ値。レビューの案（下げた寄せの間隔が `YIELD_PASS` の 0.2 m を割る時は横に入らない）の所は、この形では通らない（掴んだ決定の寄せは下がっていない）ので入れていない。[^probe-q5]
- バスに付いてきて後ろで止まった列の車は、`kerb.shift` 1.01 m を言ったまま体が 0.08〜0.66 m 右に出て止まる（対面 14 m、2 つ目の停留所の停車中。4 回目のレビューの nit、直さない）。隣を通る自車の余地はその分狭い（2.4 m 右で −0.1 m になりうる、レビューの読み）。止まっている車に自車が入る形で、来る側が気をつける場面。3 回目の版から同じと見られる（レビューの値）。
- 曲がった道は測っていない（4 回目のレビューの nit）。`isRightClear`・`isWayOutBlocked`・look の右の幅は、どれも車の所の車線の接線（`c.s` の向き）から横を測る。右カーブでは同じ線の後続が「右後ろ」に数えられて抜けなくなり、左カーブでは右後ろの自車を見落としうる（レビューのコードの読み、未計測）。**追記（5 回目のレビューの直しの後）**: look の右の幅は、いまは rider のために右へ出た車が体を戻すまで、曲がる弧の外で、向かってくる相手を除いてだけ広げる（8）。交差点の中は 8 の角の表で main と全行同じ。カーブの道は今も測っていない。
- 片側 2 車線の道で交通の線は自分の側の真ん中を走るので、内側の車線の中央（線の 1.625 m 右）の自車は、main でも交通の車と 0.2 m 重なる位置になる（3 回目のレビューのテストの道の幾何からの読み、pre_existing）。`isRightClear` はそういう自車を「線の上の車体より右」ではないとして数えない（重なりはこの PR の前からある）。

# 都営バスの作業（PR A〜G）の最終状態（2026-12-05）

設計書 §5 の 7 本はすべて入った（G はこの作業木、未コミット）。

| PR  | 中身                                                                             | 文書                                               |
| --- | -------------------------------------------------------------------------------- | -------------------------------------------------- |
| A   | GTFS から `public/data/toei-bus` を焼くビルド、スキーマ、出典                    | [都営バス GTFS](toei-bus-gtfs.md)                  |
| B   | 暦・時刻表の位置・バス時計・リアルタイムの結合・台帳（src/transit/ の純関数）    | この文書の前半                                     |
| C   | shape を街路網に照合する照合器と合格線（橋渡し込み 96.0 %）                      | [経路の照合](transit-route-match.md)               |
| D   | TrafficAI の操縦役フック（CarPilot・adopt・release・`noGenericBus`）と後部の間隔 | [時刻による交通量](traffic-volume-by-hour.md) ほか |
| E   | 近くの便を TrafficAI の車として走らせる配線、出現と退場、停留所で止まる          | 「PR E」の節                                       |
| F   | 停留所での停車（寄せ・扉・合図・時間調整・始発と終点・第31条の2）                | 「PR F」の節                                       |
| G   | 汎用 bus の区間除外の配線、busstops.json の削除、方向指示器                      | 「PR G」の節                                       |

いまの振る舞い:

- 時刻表（同梱 feed 20261204_030818）とリアル時刻での ODPT のリアルタイムで、約 800 便の位置を 1 秒ごとに出す。プレイヤーの近く（450 m 以内、画質で 3 / 7 / 10 台）の便だけが道路を走る。遠くの便はミニマップと HUD にだけ出る。
- 都営の系統が載る街路には汎用の bus が湧かない。都営の網の無い所（世田谷・目黒・大田の大部分）では汎用の bus がこれまでどおり湧く。

残っていること（どれも未対応として記録済み）:

- ~~左折の後の大型車の振れ（中心線を越えて 2.5〜5.9 m、第34条に反する、pre_existing）。T1 の後の別の PR で `aheadPose` に曲がる弧を入れて直す。~~
  - 2026-12-05 訂正: fix/traffic-turn-arcs で曲がる弧を入れた（上の「訂正: 曲がる弧で直した」）。
  - 残るのは 7.5 m 以下の道が絡む左折。実のグラフでバスの中央値 2.48 → 0.59 m、最大 12.16 → 10.46 m（頭打ちの無い数え方、2026-12-05 訂正）。大型車の右折は、14 m 未満の道では弧を作らず今までどおり。
  - 2026-12-05 追記（feat/traffic-heavy-routes）: その根（汎用の大型車が幅員 2.5・4.3 m の道を選べたこと）を直した。弧の後の 0.3 m を超える悪化のうち大型車の 23 件中 22 件（2.5 m が絡む 14・4.3 m が絡む 8）は、汎用交通の道選びからは届かない。[^heavy-routes]
    - 残るもの: BusPilot の実の路線（操縦役が道を選ぶ）、先へ続く幅員 9 m 以上の出口が無い所で大型車が 9 m 未満へ入る分（銀座の歩きで本の 6.7 %。9 m 以上の出口が先の道の無い切れ端だけの所を含む）、10t の車道 7.5 m どうしの左折 1 件（0 → 0.63 m）、乗用車の 7 件（右折で越えた量 最大 2.92 m、弧を止めると車道から出た量が戻る交換なので直さない）、場所の分からないレビューの 5.9 m・2.5 m の 2 か所。
  - 左折の先 6〜24 m の標柱で曲がる前に止まる件（上の「左折の先 6〜24 m の標柱」）は、まだ直していない。最小の直し（案 C、通過する）は記録した。
- ~~始発で 120 s 待つバス・終点で止まり続けるバスの後ろの列（T1 の kerbPass の後にバスへ旗を立てるのが筋）。~~
  - 2026-12-05: 扉を開けて止まっている間（始発の待ち・停車・終点の 20 s）は fix/bus-stop-queue で直した（寄せ 2 m 以内で抜ける道だけ。対面 7.5 m と車線の中に止まったバスの後ろは残る、末尾の「fix/bus-stop-queue」の 4）。
  - 残るのは、終点で `finished` になって見えている間止まり続けるバスの後ろの列（旗を立てるのは扉を開けて止まっている間だけ）、バスに付いてきてすぐ後ろで止まった車（片側 2 車線の一方通行などでは、止まった所から横へ出る余地が無い）、対面の車道 7.5 m と車線の中に止まったバスの後ろ（抜くと 2 m より大きく寄るので全車が待つ、レビューの指摘で 2026-12-05 に変えた。対面の片側 2 車線でも車道 10 m 以下は同じ）、止まっている都営バスの後ろの都営バス（2026-12-06、2 回目のレビューの指摘で main と同じく待つ形にした）。右横・右後ろに自車などがいる間は右へ出ず（2026-12-06、3 回目のレビューの指摘、末尾の「fix/bus-stop-queue」の 6）、自車がバスの手前までずっと横にいた車はバスの後ろで止まって待ちの間は抜けない。
- 自車を 90 s で見切った後の横の車との接触（look の幅は T1 の範囲）。直さない。測った値と帰属は「PR G」の「自車を 90 s で見切った後」の訂正（2026-12-05）。
- LED の行先は架空のまま（利用者の決定）。停留所の標識柱のモデル、プレイヤーの発進妨害・第44条の駐停車の判定は任意で未着手。
- 実の ODPT feed での走り、銀座四丁目以外の場所、上限まで出た状態の負荷は見ていない（下の「確かめていないこと」）。

# 確かめていないこと

- ブラウザでの台帳の負荷（Node で 1 回 2〜5 ms を測っただけ）。
- 端末の時計がずれているときの鮮度の判定（リアル時刻のバス時計は端末の時計、`dc:date` は ODPT の時計）。数分ずれると `feed_stale` で時刻表に落ちる。PR E のヘッドレスはページの時計をずらし、feed もその時計で作ったので、ずれの影響は見ていない。
- `CLOCK_JUMP_MS` 30 s、`REASSIGN_M` 600 m、`SPAWN_GAP_M` 300 m は設計書の仮定のまま（30 s はこの PR の仮定）。
- 祝日の規則が当たらない日（calendar_dates があるが一部の系統だけを変える祝日）の扱い。今の feed では祝日の calendar_dates は全面の入れ替えだけ。
- 波01 のトンネルで基準位置が 94 km/h になる所を、PR E の操縦がどう追うか。 PR E では見ていない（銀座四丁目に波01 は通らない）。遅れとして制限速度で追うはず。
- calendar_dates が切れた後（feed 20261204 では 2027-02-01 より後）の年末年始。今の feed では 12/29〜1/3 に 16〜17 件の入れ替えがあり、calendar_dates が無くなると元日（祝日なので日曜）以外の 12/29〜1/3 は平日・土曜のダイヤになる。feed を作り直せば calendar_dates が先へ延びる。
- ~~`src/world/transit.ts` は `Date.now()` を 2 か所読む~~（PR E で消し、`WALL_READS` の許可を外した）。
- PR E: 実の ODPT feed でバスを走らせたこと（夜中に作業したので、実の feed は空。ヘッドレスは時刻表から作った feed）。
- PR E: 見失い・橋渡しを道路の上で通ったこと（銀座四丁目の 120 s では 0 回）。出現の 300 m の先読みで候補がどれだけ落ちるかも数えていない。
- PR E: 銀座四丁目以外（渋谷・王子など台数の多い所、shape の外れの多い品川埠頭）での走り。setGraph の広げた許容で別の道に付くかは、グラフを 1 回作り直した 1 か所でしか見ていない。
- ~~PR E: 停車中のバスの後ろに並んだ車で Y の渋滞（main.ts の `standing >= 6`）が誤って出ないか（目で見ていない）。~~ PR F のヘッドレスで数えた（「PR F の結果」: 停車中のバスの 80 m 以内で 4 % のフレーム、最大 6 台）。目では見ていない。
- PR F: 頭打ちでない寄せ（片側 1〜2 車線の道）を道路の上で見ていない。銀座四丁目の停車は 3 回とも 3 m で頭打ちだった。左側面 0.2〜0.8 m はテスト（作り物の道）だけ。
- PR F: 発進の保護を、実際に自車を走らせて見ていない（テストの自車は作り物の点）。自動運転の自車は変えていない。
- ~~PR F: 通りの途中の始発で 120 s 扉を開けて待つバスの後ろにできる列。ターミナル以外の始発がどれだけあるかは数えていない。~~ fix/bus-stop-queue で直した（寄せ 2 m 以内で抜ける道だけ。対面 7.5 m と車線の中に止まったバスの後ろは残る、末尾の「fix/bus-stop-queue」の 4）。新橋の 3 本の標柱の道で抜く寄せが 2 m 以内に収まるか（直しが効くか）は確かめていない。triage が他の担当の作業木のログ（`.qa/logs`）を数えると、`transit_bus_appeared` 1,384 件のうち `phase` が `waiting` の出現が 25 件（72512-1 が 19、08601-2 が 4、00106-1 が 2）。始発の標柱は新橋の路上の 0736-06・0737-05・0737-01 で、どれも標柱の上に置かれていた。その後ろに実際に列ができたかはログからは分からない。
- PR F: `queued` の 90 s（前に都営バスがいないとき）が信号待ちで出ないか（ゲームの信号の最長の赤 60 s より長くしたが、道路の上では見ていない）。片側 1 車線の道でバスの look の帯が縁石側の路上駐車を拾って止まる件も、道路の上では見ていない。
- PR F: 停車中に退場したバス（見えない所の `cap`・`replaced`・`out_of_sight`）は `transit_bus_stop` を書かない。何件あるかは数えていない。
- ~~PR F: 汎用の bus（交通の乱数で出るもの）の方向指示器は今も常に光っている。~~（PR G で直した。ヘッドレスで汎用 bus 4 台の点いたフレーム 0）
- PR G: 汎用 bus が都営の道に湧かないことを道路の上で見たのは銀座四丁目の preset の 120 s だけ（汎用 bus 4 台）。都営の網の無い所（世田谷など）で汎用 bus が今までどおり湧くことはテストの作り物の網でだけ確かめた。
- PR G のレビュー: 73507-1 が銀座で幅 2.5〜4.3 m・長さ 5〜15 m の区間で折り返し、道から約 20 m 外れた輪を描いた（未確認、原因は調べていない）。
- pre_existing: リプレイでは都営バスの合図と扉を再生しない。
- fix/bus-stop-queue の 2 回目のレビュー: 走っている都営バスが車道の自転車（`kerbRider`）を kerbPass で抜きながら、自分の停留所へ寄せる場面。fix/bus-stop-queue の 5 と同じ足し合わせ（操縦役の寄せ − kerb.shift）で main からある形だが、測っていない。
- PR E: 負荷の基準が 1 本だけ。出ていた都営バスは 2〜5 台で、上限（交通 many で 10）まで出た状態の負荷は測っていない。

[^design]: 設計書

[^code]: PR B のコード

[^feed]: ODPT リアルタイムの実データ 2 回

[^bundled]: 同梱データの集計

[^tests]: テスト

[^design-e]: 設計書（PR E）

[^code-e]: PR E のコード

[^tests-e]: PR E のテスト

[^qa-e]: PR E のヘッドレス

[^perf-e]: 銀座四丁目の負荷

[^design-f]: 設計書（PR F）

[^code-f]: PR F のコード

[^tests-f]: PR F のテスト

[^qa-f]: PR F のヘッドレス

[^egov]: 道路交通法の条文

[^design-g]: 設計書（PR G）

[^code-g]: PR G のコード

[^tests-g]: PR G のテスト

[^perf-g]: 覆いの計時（Node）

[^qa-g]: PR G のヘッドレス

[^review-g]: PR G のレビュー

[^heavy-routes]: 大型車の道の選び方（turn-paths.md「大型車の道の選び方（根の直し）」）

[^triage]: 停留所のバスと自車の接触の triage（2026-12-05）

[^code-q]: fix/bus-stop-queue のコード

[^tests-q]: fix/bus-stop-queue のテスト

[^probe-q]: 停留所のバスの横を抜く車の掃引（2026-12-05）

[^qa-q]: fix/bus-stop-queue のヘッドレス

[^review-q]: fix/bus-stop-queue のレビュー

[^probe-q2]: 寄せの上限の直しの探針（2026-12-05）

[^qa-q2]: fix/bus-stop-queue のヘッドレス（レビューの直しの後）

[^review-q2]: fix/bus-stop-queue の 2 回目のレビュー

[^probe-q3]: 2 回目のレビューの直しの探針（2026-12-06）

[^qa-q3]: fix/bus-stop-queue のヘッドレス（2 回目のレビューの直しの後）

[^review-q3]: fix/bus-stop-queue の 3 回目のレビュー

[^probe-q4]: 右横・右後ろの車の探針（2026-12-06）

[^qa-q4]: fix/bus-stop-queue のヘッドレス（3 回目のレビューの直しと rebase の後）

[^review-q4]: fix/bus-stop-queue の 4 回目のレビュー

[^probe-q5]: 止まっている自車とバスの探針（2026-12-06）

[^qa-q5]: fix/bus-stop-queue のヘッドレス（4 回目のレビューの直しの後）

[^review-q5]: fix/bus-stop-queue の 5 回目のレビュー

[^probe-q6]: look の右の幅の条件と 90 s の見切りの後の探針（2026-12-06）

[^qa-q6]: fix/bus-stop-queue のヘッドレス（5 回目のレビューの直しの後）

[^review-q6]: fix/bus-stop-queue の 6 回目のレビュー
