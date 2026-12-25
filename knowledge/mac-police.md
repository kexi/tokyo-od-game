---
type: Reference
title: Mac 版の警察（追跡・路肩の停止・物語・行政処分の規則の移植）
description: Web 版の警察（パトロール・停止の呼びかけ・逃走の 3 段階・路肩の停止と窓口の会話・逮捕と後日の物語・行政処分）を Mac 版に移す記録（項目 ③）。B1 では、閾値・表・台詞を Web の 8 つの TS と ja.ts から native/PursuitRules.cmake でビルド時に読み、純粋なロジック（native/src/Pursuit.cpp）と単体テストだけを入れた。ゲームからはまだ呼ばない。B2 では検挙の台帳（未検挙・検挙・後日通知、吸収、刑事への切り替え）を Game に入れ、記録の時点で検挙する今の挙動を保った。B3 では巡回するパトカー・覆面・白バイ（出現・巡回・離脱・赤色灯）を交通の入れ物に同居させ、API の police 操作を足した。B4 では違反を現認で検挙する形に切り替え、呼びかけ・追跡（段階 1）・終わり方・逃げ切りの後日通知と 1 日の終わりの郵便・追跡中の加算・取締り中の操作の制限・仮の路肩の停止を入れた。B5 では段階 2 の緊急配備（応援 2 台）・警察無線・パトカーのサイレン・逃げ切った後の特定（120 秒）を入れた。B6 では段階 3 の警察ヘリ（飛来・定位置・見通し・夜のサーチライトの光だまり・ローター音）と検問（chain をたどる置き場所・資材・「検問中」の看板・誘導灯を振る警察官・車線をふさぐパトカー・区域・公務執行妨害）を入れた。B7 では路肩の停止の場面（止まる手順の案内・パトカーのカット・運転席のドアから窓まで歩く警察官・窓のカット・窓口の会話と答え・違反の瞬間のリプレイ・切符を受け取って検挙・見送り）を入れ、仮の停止を置き換えた。B8 では物語パネル（赤切符・任意同行・逮捕・後日の訪問・後日の逮捕の 15 種の絵と説明、次へ・スキップ）と、ひき逃げの逮捕画面を入れ、逮捕と後日の逮捕は 1 日の終わりへつないだ。B9 では事故対応を非モーダルにし（道路の画面のまま 119・110 に通報し、救急車とパトカーが道をたどって来る）、60 秒・80 m のひき逃げを、道を走る実物のパトカーの追跡と逮捕につないだ。B10 では駐車監視員の姿を描き（記録は mac-parking-law.md）、119 の前に一日を終えたひき逃げを記録するようにした。末尾に全バッチの検証と Web との違いのまとめがある。どの TS から何を読むか、名前の無かった数を TS で名前付きにした一覧、文言の読み方、Web と違う所とその理由、確かめたこと。
tags: [traffic-law, i18n, testing, logging, audio, rendering, assets]
status: draft
stale_after: 2027-06-23T00:00:00Z
generated: { by: claude-opus-5-5, at: 2026-12-23T00:00:00Z }
verified:
  - { by: "process:drive-tests checkPursuit（ctest drive-tests）", at: 2026-12-23T00:00:00Z }
  - { by: "process:vitest 全件（just run-tests）・tsc --noEmit", at: 2026-12-23T00:00:00Z }
  - {
      by: "process:drive-tests checkLedger・checkImpactTickets、api-test（drive.jsonl の台帳の検査と再生の一致）、記録画面の撮影",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:drive-tests checkUnitCars・checkPatrols、ctest police-api・pilot-ginza-police・pilot-police-trace、Metal の撮影（昼・夜・左右の灯の入れ替わり）",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:just check-mac-police-routes（保存済みタイル）、動けない巡回車の再現（450 回の step と state）、drive-tests の stuck・planTo・cityChanged の検査",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:動けない巡回車の再現 6 条件（保存済みタイル）と一時停止の手前で塞がれた車の再現、drive-tests の赤・青・一時停止・自車の近く・resetTraffic の検査",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:追突された巡回車の再現（同梱道路と保存済みタイル）、drive-tests checkPatrolsInTraffic（game.update だけで回す追突・列・届かない目的地）、ctest police-api の流れの止まった後の検査、出発地 3 の経路の計画の計測",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:drive-tests checkChase（直線の検査道路）、ctest police-chase-api（police-stop.jsonl・police-flee.jsonl のログの順と再生の一致）、Metal の撮影（追跡チップ・覆面の灯・記録画面・1 日の終わりの郵便）",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:drive-tests checkSiren・checkManhunt（同梱道路）、ctest police-chase-api（police-flee.jsonl の 2 回目の走行）、Metal の撮影（無線の欄・応援の灯）",
      at: 2026-12-23T00:00:00Z,
    }
  - {
      by: "process:drive-tests checkStageThree・checkStageThreeModels、ctest police-chase-api（police-chase.jsonl）、Metal の撮影（検問の昼と夜・看板・警察官・ヘリ・夜の光だまり）",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B6 のレビュー対応。drive-tests --check-stage-three（2+1 車線・分離帯・一方通行の検問の幅、frame と objectsFor の資材・警察官・光だまり、灯の材質、ローター）と、検査の対象を 1 つずつ壊すと落ちること、body.ts を書き換えた cmake -P、Metal の撮影（ヘリの近く・夜の光だまりの有り無し・看板）",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7。drive-tests checkStopSite・checkStopScene と B4 の検査の書き直し、ctest police-chase-api（police-stop.jsonl・police-chase.jsonl のログの順・スキーマ・再生の一致）、just check-mac-police-routes、Metal の撮影（案内・3 カット・会話・青切符と赤切符・白バイ隊員・夏服）",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7 のレビュー対応。drive-tests checkStopScene（床版の上の停止、描かれる警察官、停止中は録らないこと、説明の段の写真、一時停止中の choose、clear の後の案内）と、録画の条件・警察官の描画・床版の高さを 1 つずつ壊すと落ちること、保存済みタイルの都心環状線での停止の撮影、--serve --window での説明の段の写真の撮影",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7 の 2 回目のレビュー対応。drive-tests checkStopScene（街路の真上の 8 m の床版と真下 6 m のアンダーパスの停止でパトカーと警察官が自車の道に居ること、見送りのカットの終わり、白バイ隊員の姿と話者）と、beginStop の層の引き方・officerHeight の条件をそれぞれ戻すと落ちること、police-stop.jsonl の案内のハザードの項目、保存済みタイルの都心環状線（expressway.jsonl）と芝公園のアンダーパス（underpass.jsonl）での停止の撮影",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7 の 4 回目のレビュー対応。drive-tests checkStopScene（床版とアンダーパスで停止を答えた後に走って違反し、ハンドブレーキで止めると同じ巡回車で次の停止が始まり、寄る間も自車の道に居ること。床版が自車の 12 m 先で終わる道でも巡回車が leaving で残ること）と、直す前のコードでこの検査が落ちること、保存済みタイルの都心環状線（behindM 14・30）と芝公園のアンダーパスの台本、just check-mac-police-routes、Metal の撮影",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7 の 5 回目のレビュー対応。drive-tests checkStopScene（一方通行の床版の 7 m 横・7 m 上に反対向きの床版、下に街路を足した道で、自車の 24 m 前の巡回車が現認しても置いた所から平面 3 m・高さ 0.5 m 以上動かずに停止に入ること）と、chaseTo の向きと道の条件を両方外すとこの検査が落ちること、保存済みタイルの都心環状線で自車の前に置いた巡回車がその場に立って停止に入ること、床版の上の自車を追う地上の応援 2 台の police_route の durationUs を直した版と 4 回目の版で交互に 2 回ずつ流して比べたこと、同じタイルの 2 回目の停止の台本（都心環状線 behindM 14・30、芝公園のアンダーパス behindM 30）と覆面（behindM 30）",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B7 の 3 回目のレビュー対応。drive-tests checkStopScene（床版とアンダーパスの停止を最後まで答えた 1 秒後も巡回車が leaving で残り、police_off_duty が無く、自車の高さのまま自分の道を経路に持つこと）と、保存済みタイルの都心環状線（expressway.jsonl）と芝公園のアンダーパス（underpass.jsonl）で停止を最後まで流した台本のログ・inspect",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B8。drive-tests checkStoryFlow・checkStoryArt と B4・B5・B7 の検査の書き直し、ctest police-story-api（police-story.jsonl から撮影を除いて）と police-chase-api（police-flee.jsonl・police-chase.jsonl の物語の後）、police-story.jsonl の Metal の撮影 15 枚と逮捕画面を目で見た",
      at: 2026-12-24T00:00:00Z,
    }
  - {
      by: "process:B8 のレビュー対応。drive-tests checkStoryFlow（取締りの残る 1 日の終わりから翌日へで抜けること 3 通り、物語の間の覆面の尾行、API の story と追跡、HUD を隠したパネル）と checkStoryArt の書き直し、直した所を 1 つずつ外すと落ちること、1 枚を描く時間の計測、ctest police-story-api、Metal の撮影の見直し",
      at: 2026-12-25T00:00:00Z,
    }
  - {
      by: "process:B9 のレビュー対応。drive-tests checkArrestAfterHome（追跡中に自宅に着いた後、時間で終わる逮捕の物語）・checkStoryFlow（時間で終わる物語）・checkFleeing（途中の判定 OFF と warp）・checkScene（判定 OFF の事故、地図の印）・checkRescue（来る車線の左右）と、直した所を外すと落ちること、ctest hit-and-run-api、just capture-mac-hit-and-run。尾行の比べは Web と Mac のコードの読み比べ",
      at: 2026-12-25T07:00:00Z,
    }
  - {
      by: "process:B9。drive-tests checkHitAndRun（--check-hit-and-run）、ctest hit-and-run-api（hit-and-run.jsonl のログの順・スキーマ・再生の一致）、just capture-mac-hit-and-run の Metal の撮影 8 枚を目で見た。耳では確かめていない",
      at: 2026-12-25T00:00:00Z,
    }
sources:
  - { resource: src/game/emergency.ts }
  - { resource: src/game/minimap.ts }
  - { resource: native/src/Emergency.cpp }
  - { resource: native/tests/HitAndRun.cpp }
  - { resource: native/tests/hit-and-run.jsonl }
  - { resource: native/src/PoliceStop.cpp }
  - { resource: native/src/PoliceStory.cpp }
  - { resource: native/src/StoryArt.cpp }
  - { resource: src/game/storyArt.ts }
  - { resource: native/tests/police-story.jsonl }
  - { resource: native/tests/police-chase.jsonl }
  - { resource: src/style.css }
  - { resource: src/game/pursuitEscalation.ts }
  - { resource: src/game/pursuitLaw.ts }
  - { resource: src/game/trafficStop.ts }
  - { resource: src/game/policePatrol.ts }
  - { resource: src/game/pursuitDirector.ts }
  - { resource: src/game/pursuitScene.ts }
  - { resource: src/game/arrestStory.ts }
  - { resource: src/game/sanctions.ts }
  - { resource: src/i18n/ja.ts }
  - { resource: tests/pursuit.test.ts }
  - { resource: native/PursuitRules.cmake }
  - { resource: native/src/Pursuit.hpp }
  - { resource: native/src/Pursuit.cpp }
  - { resource: native/tests/Pursuit.cpp }
  - { resource: src/game/traffic.ts }
  - { resource: src/game/violationReview.ts }
  - { resource: native/src/Driving.cpp }
  - { resource: src/main.ts }
  - { resource: src/game/autoDriver.ts }
  - { resource: src/game/vehicleModels.ts }
  - { resource: src/world/officer.ts }
  - { resource: src/world/body.ts }
  - { resource: src/world/human.ts }
  - { resource: native/src/PursuitScene.cpp }
  - { resource: native/src/PoliceScene.cpp }
  - { resource: src/physics/masses.ts }
  - { resource: native/src/Police.hpp }
  - { resource: native/src/Police.cpp }
  - { resource: native/src/Navigation.cpp }
  - { resource: native/src/Traffic.cpp }
  - { resource: native/src/PoliceChase.cpp }
  - { resource: native/tests/police-stop.jsonl }
  - { resource: native/tests/police-flee.jsonl }
  - { resource: src/game/spatialAudio.ts }
  - { resource: src/game/spatialMath.ts }
  - { resource: native/src/Sound.cpp }
---

# Mac 版の警察

項目 ③ の移植の記録。Web の仕組みと法令の当てはめは [追跡とその後](pursuit-and-aftermath.md) にある。ここは Mac 版に何をどう移したかと、Web との違いだけを書く。バッチは B1（規則と純粋ロジック）→ B2（検挙の台帳）→ B3（巡回車両）→ … → B9（ひき逃げ）の順に積む。

## B1: 規則を TS から読み、純粋ロジックを移す（挙動は変えない）

native/src/Pursuit.hpp・Pursuit.cpp は Core.hpp と生成ヘッダ（LawRules.hpp・PursuitRules.hpp・PoliceTexts.hpp）だけに依存し、Game を知らない。B1 ではゲームから呼ばないので、ログ・API・画面は変わらない。

### どの TS から何を読むか（native/PursuitRules.cmake → `tokyo::pursuit::rules`）

| TS                        | 読むもの                                                                                                                                                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| game/pursuitEscalation.ts | GRACE_S・FLEE_KMH・STILL_MOVING_KMH・STILL_MOVING_GRACES・PULL_AWAY_M・STOP_GAP_M・STOP_HOLD_S・STOPPED_KMH・LOST_M・CRASH_RECENT_S・BOXED_THROTTLE・BOXED_RANGE_M、表 STAGE_AT（STAGE_AT_2・_3）と ESCAPE_HOLD_S（_1〜_3）                                |
| game/pursuitLaw.ts        | DANGEROUS_SPEED_SPLIT_KMH・DANGEROUS_OVER_LOW_KMH・DANGEROUS_OVER_HIGH_KMH・SERIOUS_DANGER_KMH・RED_LINK_MS・RECKLESS_SECONDS・RECKLESS_OVER_KMH・RECKLESS_KINDS、表 RAM（7 個）と AT_OFFICER（3 個）、DANGEROUS_KINDS と ARREST_KINDS（law::Kind の配列） |
| game/trafficStop.ts       | PROMPT_S・KERB_GAP_M・SHOT_PATROL_S・OFFICER_WALK_SPEED・WALK_M・WALK_SETTLE_S・FAREWELL_S。SHOT_WALK_S は TS と同じ式で作り、TS の式が変わったら止まる                                                                                                    |
| game/policePatrol.ts      | UNMARKED_TAIL_MS・SIGHT・SIGHT_NEAR・FIELD_DEG・LOST・STOPPED・CALLOUT_EVERY                                                                                                                                                                               |
| game/pursuitDirector.ts   | RADIO_GAP_S・SPOT_CLEAR_M・FAREWELL_WAIT_S、表 IDENTIFY_S・CHECKPOINT_AHEAD、BEHIND_M（配列）、DOOR の 2 つの Vector3                                                                                                                                      |
| game/pursuitScene.ts      | 表 HELI（alt・ahead・sway・swayRate・speed・from・arrive・approach・ease）、ROTOR_HZ・SPOT_RADIUS・STILL_HEADING_SQ                                                                                                                                        |
| game/arrestStory.ts       | PANEL_MS・LONG_MS                                                                                                                                                                                                                                          |
| game/sanctions.ts         | SUSPENSION（前歴 4 段 × 3 段階と取消の点数）、SHORTENED、REVOCATION_YEARS                                                                                                                                                                                  |

ms の値は ms のまま出す（RED_LINK_MS・UNMARKED_TAIL_MS・CALLOUT_EVERY・PANEL_MS）。秒にする割り算は使う側で書く。

表の読み方は [街路樹の季節](mac-street-tree-seasons.md) の「cmake で表を読むときの落とし穴」に従った。表は閉じる行まで切り出し、コメントを先に除き、読んだ `key: 数` を消した残りがカンマと空白だけでなければ FATAL_ERROR にする（Web が表に足したキーや別の書き方のキーを黙って落とさない）。SUSPENSION は `[` `]` を `{` `}` に替えてから読む（cmake のリストは閉じていない `[` があると次の `;` で区切らない）。種類の集合は law::Kind に変えて出すので、LawRules.cmake が読んでいない種類を Web が足すとコンパイルで落ちる。DOOR の 6 個の数は 1 つの正規表現で読むが、cmake の CMAKE_MATCH は 9 番までしか無いので、数 1 つにつき括弧 1 つで書く（最初に小数部を別の括弧にしたら DOOR_BIKE の z が空になった）。

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

統括の決め（式の中の数を cmake の正規表現で読むより、TS で名前を付けて export する方を優先する）に従い、計画が「文脈つきの正規表現で読む」とした数を TS で名前付きにした。vitest の全件（just run-tests、371 ファイル・5573 件）と tsc が通ることを確かめた。

- pursuitEscalation.ts isFleeing の `GRACE_S * 2` と `> 5` → STILL_MOVING_GRACES・STILL_MOVING_KMH
- pursuitLaw.ts dangerousSpeedOver の 60/50/60 → DANGEROUS_SPEED_SPLIT_KMH・DANGEROUS_OVER_LOW_KMH・DANGEROUS_OVER_HIGH_KMH
- pursuitLaw.ts isDeliberateRam の 10/30/20/0.5/45/10/0.3 → RAM
- pursuitLaw.ts isDrivingAtOfficer の 25/0.9/3 → AT_OFFICER
- trafficStop.ts SHOT_WALK_S の `+ 0.6` → WALK_SETTLE_S
- policePatrol.ts FIELD の 75 度 → FIELD_DEG
- pursuitScene.ts stepHeli の 0.6 と 1.5 → HELI.approach・HELI.ease
- sanctions.ts decideSanction の `1 + Math.min(prior, 2)` → REVOCATION_YEARS、`Math.min(prior, 3)` → `SUSPENSION.length - 1`（cmake は両方の式が残っていることも確かめる）
- pursuitScene.ts heliStation の `1e-6`（向きの無い車の判定）→ STILL_HEADING_SQ

### 文言（i18n/ja.ts → PoliceTexts.hpp、`tokyo::pursuit::text`）

`police.*`・`radio.*`・`stop.*`・`story.*`・`procedure.*`・`incident.*`・`violationDetail.*`・`notify.seenBy.*`・`notify.escaped.*`・`arrest.hitAndRun*` の全キーと、notify.uncaught・manhunt・heli・checkpoint・fledProcedure・article67・identified、toast.rammed・hitAndRun・enforcingBusy、hud.pursuit、ticket.intro・noteRed・noteBlue を、キーの「.」を「_」にした文字列定数にした（201 キー。B2 で記録画面の review.caught・review.notice・review.uncaught・`review.by.*` を足して 211 キー）。violationDetail は LawRules.hpp も一部を別の名前で持つが、どちらも生成した定数で、C++ に値を写してはいない。読み方は AtlasRules.cmake の atlas_text（引用符ごと照合、次の行に続く値も読む、`\` と `;` を拒む、先頭の絵文字と空白は落とす、それ以外の絵文字があれば止まる）。radio.title と hud.pursuit は先頭の絵文字が落ちる。police.said（「🚓「{line}」」）は文の中の絵文字なので読まない（呼ぶ側が鉤括弧で囲む）。

純粋関数は文そのものでなく `text::Key` を返す（Web が MessageKey を返すのと同じ）。2 つのキーが同じ文になっても区別でき、テストはキーで比べる。`text::of(Key)` が文を返す。差し込み（{place} など）は `text::fill(文, {{名前, 値}})` で、Web の interpolate と同じく `\{(\w+)\}` だけを埋め、値の無い差し込みは書かれたまま残し、埋めた値はもう一度埋めない。

### 純粋ロジック（Pursuit.hpp）

- 段階: Escalation（update・holdStop）、isFleeing、stageAt、stopKind、isCaught、calloutKey、isEnforcing
- 法令: dangerousSpeedOver、chaseInjuryCharge、ChaseConduct、isDeliberateRam、isDrivingAtOfficer、decideDisposal、laterDisposal、fledRecords
- 停止: judgePullOver、pullOverRemark、politeAtWindow、guideSteps、arrivalPhase、dialogueSteps、afterChoice、toneOf
- 物語: storyPanels、StoryPlayer、stampOf（pursuitDirector.ts の stampOf）。decideSanction と Sanction は ② 02-2 の Licence.hpp のものを使う（B1 にも同じ移植があったが、両方が見える検査で呼び出しがあいまいになり、写しが 2 つあるとずれるので 02-2 を main に入れる時に 1 つにした。tests/Pursuit.cpp は PursuitRules.cmake が読んだ表と Licence の結果を照らし合わせる）
- その他: sees（policePatrol.ts）、heliStation・stepHeli（pursuitScene.ts）

### Web と違う所と理由

| 所                      | Web                            | Mac                                                    | 理由                                                                                                                                                                                                                                                                                                     |
| ----------------------- | ------------------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 記録の種類              | ViolationKind（文字列）        | law::Kind（LawRules.cmake の列挙）                     | 計画は mac-law の未マージを理由に文字列にしていたが、law::Kind と表が main に入った。種類の綴りの違いがコンパイルで分かる                                                                                                                                                                                |
| 反則金 null             | `fine: null`（非反則行為）     | `criminal: true`・`fine: 0`（native の Ticket と同じ） | `fine !== 0` は `criminal \|\| fine > 0`、`fine === null` は `criminal` と読み替える                                                                                                                                                                                                                     |
| 台帳の印（absorbed）    | ViolationRecord の absorbedBy  | Ticket::absorbedBy（B2）。CaseRecord には持たせない    | 吸収（危険運転致傷が安全運転義務違反を含む）は台帳の操作で、B2 で台帳と一緒に入れた。Web の decideDisposal 等は absorbedBy を読まず、吸収で付く fine: null だけを見るので、CaseRecord は criminal で足りる                                                                                               |
| judgePullOver の assist | 引数にあるが読まない           | 引数から外した                                         | 読まない値を持たない                                                                                                                                                                                                                                                                                     |
| guideSteps の 簡単操作  | assist === "easy"              | GuideFacts::easy（ゲームは常に false を渡す）          | Mac に簡単操作の設定が無い。関数は Web と同じ形で移し、テストで両方を確かめる                                                                                                                                                                                                                            |
| 時間の型                | number（倍精度）               | 段階・安全運転・物語の時計は double、閾値は float      | テストは 0.1 秒を足して >= の境に乗る。float で足すと 1 歩ずれる                                                                                                                                                                                                                                         |
| ヘリの座標              | three.js の Vector3（x・y・z） | 水平は Core.hpp の Point（x・z）、高さは Air::y        | 向きの約束が Web と同じ（Core.hpp の heading(yaw) = (sin yaw, cos yaw) は policePatrol.ts の sees の前方と同じ式）なので、式と横揺れの符号（x に `f.z * side`、z に `-f.x * side`。Mac の left(f) * side と同じ）を変えずに移した。街の座標の軸が Web と同じ向きかは B6 でヘリを描くときに画面で確かめる |
| 切符の窓口の映像        | hasClip                        | 引数は残す                                             | ③ の窓口のリプレイ（統括の決めで ③ に含める）を入れるバッチで true を渡す                                                                                                                                                                                                                                |

### 確かめたこと

- native/tests/Pursuit.cpp の checkPursuit（drive-tests から呼ぶ）。tests/pursuit.test.ts の止め方の判定・段階の時刻・処理（台帳を触る 2 件を除く）・物語・会話・isEnforcing を同じ順に移した。閾値の近くの数は生成した定数から組む（例: 逃げ切りの保持は ESCAPE_HOLD_S_2 − 1 秒では終わらず、+2 秒で終わる）。足した検査: holdStop の間は停止を判定しない、ヘリは止まった車と 50 km/h の車の station へ 30 秒以内に着く、向きの無い車では +z 側に置く、sees の前方・近く・後ろ・切符中、fill の差し込み・値を埋め直さない・`{{n}}`、行政処分の段と取消と前歴の上限、stampOf の差し込み。
- 移さなかった vitest: 翻訳（Mac は日本語だけ）と Y（⑯ が口を用意する）。台帳を触る 2 件（逃走で反則金が外れる toCriminal、危険運転致傷が事故の点数を吸収する absorb）は B2 の checkLedger に移した。
- 既存の native/tests/*.jsonl は変えていない（B1 はゲームから呼ばない）。

## B2: 検挙の台帳（未検挙・検挙・後日通知）

Web の TrafficLaw（traffic.ts の commit・cite・notice・toCriminal・absorb）を Game に移した。違反は記録しただけでは数えず（未検挙）、検挙されたときに点数と反則金が record に加わる。撮影された違反は後日の通知（Notice）を待ち、点数は通知が届くまで数えない。

- Game::commit: 今の enter から加点を除いたもの。規則が OFF・タクシー・同じ種類の冷却中なら 0、それ以外は 1 からの連番の id を返し、ログ `violation` に `ticketId` と `ticketStatus`（記録した時点の uncaught）を足す。
- Game::cite（2 度目は何もしない、ログ `violation_cited`、`via` は今は常に spot）・noticeTicket（未検挙からだけ、ログ `violation_noticed`）・toCriminal・absorb。Game::notice は字幕の文の名前なので、通知は noticeTicket にした。
- 記録は vector の tickets に入り、新しい日で history（② 02-3 の違反の記録）へ移るので、id で引く（Game::ticket）。連番は新しい日でも戻さない（ログの ticketId が 1 つの記録だけを指すように）。ただし API の `reset` は Game を作り直すので、同じトレースの `reset` の後は 1 に戻る（トレースの中で ticketId を突き合わせるときは `reset` で区切る）。
- book と enter は commit の直後に cite する形で残した。つまり B2 の後も違反した瞬間に点数が付く。現認（見ていた巡回車が検挙する）に切り替えるのは B4 で、途中の main で誰にも検挙されない状態を作らないため。統括の決め（③ B2 で「検挙で数える」へ切り替える）は、加点の経路を cite に移すことと読んだ。
- 検挙した者（Ticket::Detector）: 接触の安全運転義務違反と人身事故が Accident、放置駐車（出頭も放置違反金も）が Parking、それ以外が Spot。
- 翌日へ（Game::nextDay）は今日の記録を history へ移し、tickets を空にする（② 02-3 との合流で、全部消す形から変わった）。Game::ticket は tickets しか探さないので、Notice や Uncaught のまま翌日へ行った記録は後から cite も noticeTicket もできず、その状態のまま violations.json に保存される。今は Notice・Uncaught を作る経路が無い（book・enter が計上の直後に cite する）ので起きないが、B4（現認）と ④（オービスの通知と deliverNotices）はこれを前提に、翌日へ行く前に届けるか、history も探すようにする必要がある。

### Web と違う所と理由

| 所                             | Web                                                                                                       | Mac                                                                             | 理由                                                                                                                                                                                                                                                                |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 検挙した者 spot                | patrol・officer・orbis・orbisPortable・accident・parking・sns                                             | none・spot・patrol・accident・parking                                           | Web は巡回車が見ていなければ未検挙のままにする。Mac は B4 まで巡回車が無く、B4 の後も警察を切った API セッションでは記録と同時に検挙する（既存の走行の点数を変えない）。その検挙者を Web の名前に寄せず spot と分けた。officer・orbis・sns は使う項目（④・⑯）が足す |
| spot の画面の文言              | review.by.* に無い                                                                                        | 「現認」（C++ の直書き）                                                        | traffic.ts の Detector のコメントが、見ていた巡回車がその場で切符を切ることを「現認」と呼んでいる。検挙（{by}）の型は ja.ts の review.caught を使う                                                                                                                 |
| id                             | 「<時刻 ms>-<連番>」の文字列                                                                              | 1 からの整数                                                                    | 台帳はログの ticketId で 1 回の走行の中の記録を指せれば足りる。起動をまたぐのは ② 02-3 の違反の記録で、violations.json に保存して読み戻し、Web の形の文字列を別の項目 key（保存では id）に持つ（[違反の記録](mac-violation-records.md)）                            |
| absorb の後の反則金            | fine: null                                                                                                | fine 0・criminal true                                                           | B1 の読み替え（null は criminal）。decideDisposal は null を刑事として数えるので、criminal を立てないと吸収された記録が反則行為に戻る                                                                                                                               |
| toCriminal                     | fine: null と procedure                                                                                   | fine 0・criminal true と procedure（procedure.* の文）                          | 同じ読み替え                                                                                                                                                                                                                                                        |
| 一日の終わりの郵便             | deliverNotices（通知を検挙に変え、via: post）                                                             | 無い。nextDay は今日の記録を tickets から history へ移す（台帳からは外れる）    | 通知を出すもの（オービス ④）がまだ無く、翌日への点数の持ち越しは ② の範囲。届ける処理はそれと一緒に入れる                                                                                                                                                           |
| 放置違反金                     | chargeOwner は cite を通らず violation_cited を出さない                                                   | enter（commit と cite）を通り、by parking・points 0 の violation_cited を出す   | 放置違反金は記録画面と合計に今までどおり載る必要があり、enter の外に別の加算を作らない。点数 0 の行なので点数の集計は変わらない                                                                                                                                     |
| ログの kind                    | violation_cited の kind は VIOLATIONS のキー                                                              | kind は違反名、キーは law（Mac の `violation` と同じ組）                        | Mac の `violation` が kind に違反名、law にキーを入れているので、同じ名前の項目の意味を変えない                                                                                                                                                                     |
| ログ violation の ticketStatus | violation_booked は検挙の判定（law.cite）の後に出すので、事故なら caught                                  | commit が cite の前に出すので常に uncaught。検挙は次の行 violation_cited で読む | commit と cite を Web の traffic.ts と同じ 2 つの操作に分けたので、記録の行は記録した時点の状態を書く。検挙で絞るときは violation_cited を使う（ticketId で violation と突き合わせる）                                                                              |
| 放置駐車の出頭                 | #parking-appear は book を通り、事故の種類でなく巡回車も見ていなければ未検挙（notify.uncaught）になりうる | Parking で必ず検挙済み                                                          | 出頭は自分から警察に出向く行為で、見逃される余地が無い。B4 で現認に切り替えた後も未検挙にしないため、検挙者を Parking に固定した（計画の指定）                                                                                                                      |
| 記録画面の状態の色             | class sub の 1 色                                                                                         | 検挙は赤、後日の通知は黄、未検挙は薄い色                                        | Mac の記録画面は違反名の下の小さな 1 行に出すので、文を読まずに状態が分かるよう色を分けた。文言は Web と同じ                                                                                                                                                        |

### 記録画面

違反名の下に、Web の違反の振り返り（violationReview.ts の statusText）と同じ文を小さく出す（検挙は赤、後日の通知は黄、未検挙は薄い色）。行の幅に列を足す余りが無いため、名前を 5 px 上げて 2 行にした。免許停止・取消の一言は検挙済みの点数（record.points）のまま。

### 確かめたこと

- native/tests/Pursuit.cpp の checkLedger: commit だけでは数えない、cite は 1 回だけ数える、通知は未検挙からだけ移り点数は pendingPoints に出る、toCriminal は反則金のある記録だけを刑事にして検挙済みの反則金を引く（座席ベルトは変えない）、規則が OFF なら記録しない、absorb は点数と反則金を合計から引いて absorbedBy を入れ、2 度目は何も引かない（pursuit.test.ts の 2 件の移植。点数は生成した表から組む）。statusText の 3 つの文。ログは LogCapture で数える: commit で violation が 1 行（ticketId・uncaught）、cite で violation_cited が 1 行（by・via・points・totalPoints・law）で 2 度目は増えない、通知で violation_noticed が 1 行で検挙済みへの通知では増えない。absorb は吸収先が 0 や無い id なら何も引かない。
- native/tests/Collisions.cpp の checkImpactTickets: 接触の記録は Accident で検挙済み。
- native/tests/drive.jsonl: 座席ベルトの違反の後に `/lastTicket/status` caught・`/lastTicket/by` spot・`/lastTicket/id` 1・`/points` 1・`/uncaught` 0・`/pendingPoints` 0。再生との一致と、記録と再生の両方のログで `violation_cited` がちょうど 1 行（by spot・ticketId 1・totalPoints 1）であることは CheckApi.cmake（api-test）が数える。
- native/tests/Signals.cpp の放置駐車: 出頭も放置違反金も、記録は検挙済みで検挙者は Parking。
- 記録画面の撮影（座席ベルトの違反の後に action stats）: 「座席ベルト装着義務違反」の下に「検挙（現認）」が赤で出て、速度・点数・反則金の列と重ならない。未検挙と後日の通知の行はゲームの中で作れない（B4・④ が作る）ので撮っていない。

## B3: 巡回するパトカー・覆面・白バイ

Web の PolicePatrol（policePatrol.ts の spawn・cruise・update の巡回の部分）と main.ts updatePolice（出現の間隔、離脱）を、新しい native/src/Police.hpp・Police.cpp に移した。Game が `police` を持ち、Game::tick の 30 Hz の交通の更新の直前に Police::update を呼ぶ。追跡・停止（pursuing・ticketing）は状態の名前と赤色灯・徐行の口だけを用意し、B4 から使う。

### 車体は交通の入れ物に同居させる

警察の車は Traffic::Driver に `official` を立てて Traffic::cars に入れた（計画の既定、統括の決め）。接触（Contact::index）・車間（safeSpeed）・追越しの判定（OvertakeLaw）が cars を見るので、手を入れずに警察の車にも効く。Traffic 側の変更は次のとおり。

- Traffic::reset（街の差し替えのたび）は official の車を残し、経路を空にする（新しい測量で道路の番号が変わる）。残した車の id より後から一般車に番号を振る（Police::Unit は車を id で指す）。一般車の台数の上限（carsAtReset・carsKept）は official を数えない（Web の巡回車は交通の台数の外にある）。
- Traffic::tick に `ambient` を足した。「車・歩行者」が OFF のときは false で、歩行者を動かさず、車も歩行者も補充しない。Game::tick はこの tick を `prefs.traffic || police.enabled || 警察の車がある` のときに回す。frame の描画も同じ条件。
- 補充の経路の継ぎ足し（graph.follow）と、455 m と経路の終わりでの間引きは official を飛ばす（間引きは経路が空の official を 50 m の外で消してしまう）。
- 「車・歩行者」の切り替えと記録の読み込みの全消去 2 か所は clearAmbient（official を残す）にした。
- Guidance::speedFor に `emergency` を足した。赤（と止まれる黄）で止まる 2 か所（停止線の手前と、鼻先が線を越えている場合）で、止まる代わりに autoDriver.ts の徐行（EMERGENCY_CREEP_KMH）までに抑え、先の線も読み続ける。一時停止は今までどおり止まる。Web の creep は毎フレーム立て直すので、止まれと言う灯が前にある間だけ効く。Mac も同じにした。
- `held` は目標 0（制動灯）、`beacons` は Traffic::render が BEACON_FLASH_MS ごとに左右の灯を交互に点ける（Web の setBeacons）。
- 車体: 白バイは policePatrol.ts の BIKE_BODY（半幅 0.42・半長 1.1）。パトカーと覆面は一般車と同じ車体（Web も既定の物理の車体のまま）。出力と質量は masses.ts の patrol・unmarked・shirobai（白バイの curbKg は「266 + 25」の 2 数を足す）に、乗員（パトカーは警察官 2 人、白バイは隊員 1 人。OFFICER_KG・RIDER_KG の式ごと読む）を足す。
- 接地影は白バイだけ BIKE_BODY の大きさ。

### 出現・巡回・離脱（Police.cpp）

- 出現: 有効になってから PATROL_FIRST_MS 後、以後 PATROL_EVERY_MS ごとに、MAX_PATROLS 台まで。種別は patrolKind の順（PATROL_KIND_AT）。自車から中点が SPAWN.nearM〜farM の、SPAWN.lengthM 以上・幅員 SPAWN.widthM 以上・地上・通行止めでない道の左車線の中ほどに置く。向きは一方通行ならその向き、でなければ乱数の 1 ビット。SPAWN_CLEAR_M 以内に車・自車・駐車中の自車があるか壁に当たる所は避け、1 回の更新で SPAWN_TRIES か所まで試す（main.ts spawnPatrol も 1 フレームで試す）。経路が引けない所には出さない（police_spawn も police_route も出さない）。出現を試した更新では、走っている車の経路は引かない。
- 巡回: 自分から CRUISE.nearM〜farM で自車から CRUISE.reachM 以内の道の中点（Unit::cruiseTarget。Web の cruiseTarget）へ Guidance::planDrive で向かう。残りが CRUISE_ARRIVED_M を切ったら次を選ぶ。planDrive は同期なので、走っている車の経路を引くのは 1 回の交通の更新で 1 台まで。次の 2 つは引けなかったと数える（Police::planTo）。
  - 経路の終わりが目的地から Route::arrivalRadius より遠い。graph.plan は届かない目的地にも途中までの経路を返し、planDrive はそれを残すが、Web の AutoDriver.plan は届かなければ失敗を返す。以前はこれを引けたと数え、同梱道路では行き止まりへ向かう車を出して数秒後に no_route で消していた（no_route 15 件中 6 件）。
  - どの迂回も塞がれていて、planDrive が最初の経路を残した（blockedAt）。一般車も塞がれた経路には出さない。
- 動けない車: BLOCKED_GIVE_UP 秒（autoDriver.ts）止まり続けた車は、その場から別の道へ引き直し、その位置を Unit::stuckAt に残す（Web の whenBlocked と rerouted）。引き直した所から自分の車長（2 × halfLength）も離れないうちにもう一度同じだけ止まったら、stuck で去る。車長より先へ進んでから止まったら、そこからもう一度引き直す。到着で次の道を選んだら stuckAt を消す。「一度でも動いたか」（Traffic の wait が 0 に戻ったか）で見なかったのは、少しだけ進んで同じ壁に当たる車が 30 秒ごとに引き直し続けるため。巡回車は 70 秒の間引きから外してあるので、これが無いと 1100 m 離れるまで 3 台の枠の 1 つを塞ぎ、30 秒ごとに同期の planDrive を払い続ける。保存済みタイルの既定の出発地で、壁（Traffic の sweep.walls）に当たって 828 秒立ち続けたパトカーがあった。今は約 80 秒で去る。
  - 数えるのは、青でない信号が止めていない間の停止だけ（Unit::blockedFor。Web の blockedFor は「追い越せない前の車」だけを数え、赤信号を数えない）。Guidance::stoppingFor が信号のある停止線を指し、その灯が青でない間の Traffic の wait の伸びは足さない。車が動けば（wait が 0 に戻れば）、または経路を引けば 0 から数え直す。
  - 以前は「stoppingFor が立っていれば数えない」としていた。stoppingFor は 65 m 以内の未通過の一時停止にも、前を塞ぐものに関係なく立ち続ける。そのため一時停止の手前で塞がれた車は、引き直しも退出もせず立ち続けた（レビューの再現: 一時停止の線の 6 m 手前で自車に塞がれたパトカーが、190 秒以上 police_route も police_off_duty も出さずに立っていた）。一時停止の線は車を 30 秒も止めないので、今は数える。
  - 「最後の赤から後の wait」で数えなかったのは、wait が動くまで伸び続けるため。赤の間の wait を差し引く形を一度試したら、65 m 以内に信号のある所で壁に当たった車（保存済みタイルの unit 134）が、青が BLOCKED_GIVE_UP より短いので一度も数えに届かず、826 秒立ち続けた。今は青の間の停止を足し合わせるので、84 秒で去る。
  - 赤の列は、停止線の 65 m 以内なら 2 台目より後ろも赤の間は数えない（speedFor は前の車に関係なく 65 m 以内の線を読む）。65 m より後ろの列は赤の間も数える。青で列が車長ほども進めば 0 に戻るが、スクランブルの 55 秒の赤と列の出足が重なると、一度引き直し、まれに stuck で去りうる。
  - 自車の視界に入る近さ（LINGER.nearM 以内で自車の後ろでない）か、自車に止められている（constraint が player）間は、stuck で去らずに引き直す。main.ts は居残りの車も見えなくなってから去らせ、Web の巡回車は自車の近くで消えない。自車はいずれ動く。
  - その引き直しが引けなかったときも、同じ間は no_route で去らない。元の経路と目的地（cruiseTarget）を戻し、Unit::retryAt（BLOCKED_GIVE_UP 秒後）まで次を引かない。planDrive は引けなかった経路を車に残し、cruise は別の道を引いているので、どちらも戻す。以前はここで消えていた（レビューの再現: 同梱道路で自車の 6 m 後ろのパトカーが約 98 秒で no_route）。到着の後の車や駐車扱いの車は wait が伸びないので、retryAt が無いと毎回の更新で planDrive を払う。視界の外へ出てから引けなければ、今までどおり no_route で去る。
- 追突された車: Traffic は、衝突の後の滑り（hold）が明けた時点で経路から 5 m より離れているか向きが 60° より外れた車を駐車扱い（parked）にし、tick はそれを飛ばす（TrafficContacts.cpp moveAfterImpact）。wait が伸びないので、上の数えでは stuck にも到着にもならない。以前は自車が 1100 m 離れるまで、何も記録せずに 3 台の枠の 1 つを塞いだ（レビューの再現: 同梱道路で自車に 74 km/h で追突されたパトカーが 400 秒立ち続けた）。
  - 今は滑りが明けた後の最初の更新で駐車扱いを解き、その場から cruiseTarget へ引き直す（cruiseTarget が無い API の車は別の道を引く）。autoDriver.ts も経路から外れたら自分の target へ引き直す（isOffRoute → replan）。
  - 引けなければ上と同じく、視界の中では駐車扱いのまま残って BLOCKED_GIVE_UP 秒ごとに引き直し、外では去る。
  - 滑っている間（hold > 0）は引かない。滑りの終わりで経路に戻るか駐車扱いになるかが決まるため。
    police_off_duty には車の x・z と constraint（Traffic::Driver::constraint）を付けた。壁か列か自車かを記録から見分けるため。
- 巡回の道: roadClass.ts isOnGround と同じく、レベル 0 で地面に載る道（橋の床版・トンネル・切り通しでない。Mac の盛土は Web では ground なので含める）だけ。
- 離脱: 自車から OFF_DUTY_M 超（far）、経路が引けない（no_route。到着で次の道を 1 回引けなかった場合も。自車の視界の中と自車に止められている間は去らない）、引き直しても動けない（stuck）、停止の後に解放された車が LINGER の時間を過ぎても近くに居る（lingering。解放は B7 から）。
- 街の差し替え: Game::changeCity の最初（移動の着地で早く戻る前）に Police::cityChanged が全車の経路を空にする。次の更新から 1 台ずつ、同じ cruiseTarget へ引き直す（autoDriver.ts の needsGraphPlan が自分の target へ引き直すのと同じ）。新しい測量で届かなくなったときだけ、次の更新で別の道を選ぶ。以前は差し替えのたびに行き先ごと選び直していた。Game::resetTraffic（「車・歩行者」の切り替え、画質の台数、R、記録の読み込み）も Traffic::reset で巡回車の経路を空にするので、その前に cityChanged を呼び、同じ目的地へ引き直す。車と検問はワールド座標で持つので、差し替えで位置は変わらない。
- ログ: police_route の `planned` は、その経路を採ったかどうか。出現の候補で出なかった車の経路は記録しない。候補が SPAWN_TRIES か所とも外れた更新は police_spawn_missed（試した数 `tries`、候補の道の数 `streets`、`durationUs`）を出す。外れた候補の planDrive も、その更新の時間に入るため。
- 新しい日で全車を消す。Game::reset・resetOnRoad（R・事故の後）では残す。
- 既定: Game は無効（Game を直接作るテストの交通を変えない）。デスクトップの起動で有効、API は `configure police=true`。

### Web と違う所と理由

| 所                         | Web                                                                                                          | Mac                                                                                                                                                                            | 理由                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 乱数                       | Math.random                                                                                                  | Police だけの連番を hash32 に通す                                                                                                                                              | 既存の収録（Traffic::sequence の並び）を変えず、同じ操作で同じ所に出す（police-api が 2 回の実行で確かめる）                                                                                                                                                                                                                                                                                                                                                                                    |
| 道の単位                   | Segment（交差点から交差点）                                                                                  | Graph::chainSpans（同じ単位）の中点。Road は使わない                                                                                                                           | Mac の Road は 1 本の道を短く切った片で、最初は SPAWN.lengthM（40 m）を超える Road が同梱の道路に 1 本も無く、巡回車が出なかった                                                                                                                                                                                                                                                                                                                                                                |
| 道の候補の順               | graph.segments の順                                                                                          | chainSpans の順（測量の順）                                                                                                                                                    | 候補の順が乱数の当たり先を決める。格子の探索の順に頼らない                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 経路                       | AutoDriver（経路の作業スレッド）と Rapier の物理の車                                                         | Guidance::planDrive（同期）と交通の車の動き                                                                                                                                    | 交通の車と同じ動きにすると接触・車間をそのまま共用できる。planDrive は同梱道路の自動運転 2 往復で中央値 0.66 ms・90% 2.8 ms・最大 4.4 ms（73 回）、保存済みタイルで中央値 1.4 ms・90% 3.1 ms・最大 9.5 ms（65 回）。保存済みタイルの出発地 3 では 1300 m 台の経路で約 19 ms かかり、60 Hz の 1 フレームも超える。30 Hz の交通の更新に 1 台だけなので B3 では許したが、追跡で 2 秒おきに引き直す B4 の前に、1 回の更新で払う上限（作業スレッドへ出すか、予算を超えたら次の更新へ回すか）を決める |
| 動けない巡回車             | whenBlocked で 1 回引き直し、だめなら gaveUp で止まったまま（巡回車は gaveUp を見ず、1100 m 離れるまで残る） | 1 回引き直し、車長も進まないうちにもう一度 BLOCKED_GIVE_UP 秒止まったら stuck で去る（自車の視界か自車に止められている間は去らず引き直す。引けなかった回も元の経路のまま残る） | Mac では交通の車の壁の判定（sweep.walls）に当たって動けなくなる所があり、planDrive は自車の車体で調べるのでそれを見つけない。止まったまま残すと 3 台の枠を塞ぎ、引き直しの planDrive を払い続ける                                                                                                                                                                                                                                                                                               |
| 到着で次の道を引けない     | 古い経路が残るので routeUnavailable を立てず、次のフレームでまた別の道を引く（去るのは経路がまだ無い車だけ） | 自車の視界の外では no_route で去る。視界の中と自車に止められている間は古い経路のまま残り、BLOCKED_GIVE_UP 秒後に引き直す                                                       | planDrive は同期で、Web のように毎フレーム引き直すと 30 Hz の更新ごとに数 ms を払う。回数の上限を足すと Web に無い数が要る。同梱道路の no_route 12 件はすべてこの形で、去った枠に次の巡回車が出る（pilot-police-trace の MIN_POLICE_SPAWNS 8 はこれに支えられている）。保存済みタイルの 900 秒の実走 6 本では 1 本に 1 件ほど                                                                                                                                                                   |
| 追突の後に経路から外れた車 | AutoDriver は経路から外れたら引き直し（isOffRoute → replan）、要れば切り返して経路に戻る                     | 交通が駐車扱いにした車を、滑りが明けた後の最初の更新で解いて、その場から引き直す。切り返しは無い                                                                               | 交通の車は後退も切り返しもしない。向きが大きく変わった車は、向いている方へしか経路を引けない。同梱道路の再現では、交差点に押し出されたパトカーの向きの先が行き止まりで、4 回とも引けなかった（逆向きなら 867〜1885 m 引けた）                                                                                                                                                                                                                                                                   |
| 居残りの「見えていない」   | 画面の視錐台に入っていない（isSeen）                                                                         | 自車の向きに対して後ろ                                                                                                                                                         | 警察の更新は描画より前に走り、API のセッションは描画しない。後ろはルームミラー以外のどの視点にも入らない                                                                                                                                                                                                                                                                                                                                                                                        |
| 車輪                       | 走った距離だけ回す                                                                                           | 回さない（モデルを 1 つの塊で描く）                                                                                                                                            | Assets.cpp の一括読み込み（whole）は部品を分けない。B3 の撮影の距離では見分けにくい                                                                                                                                                                                                                                                                                                                                                                                                             |
| 経路を合わせる車体         | AutoDriver が車ごとの車体で引く                                                                              | planDrive は 3 種とも自車の車体（playerBody）で車線と壁の余裕を合わせる                                                                                                        | planDrive が車体を取らない。白バイは実際より広い車として経路を引くので、狭い道を避けることがある（安全側）                                                                                                                                                                                                                                                                                                                                                                                      |
| 覆面の色                   | 1 台ごとに塗装の色を変える（unmarkedCars）                                                                   | モデルの色のまま                                                                                                                                                               | Mac の一括読み込み（Assets.cpp whole）は材質ごとの色替えを持たない。BodyPaint の材質名は car.glb と truck10t.glb だけに当てている                                                                                                                                                                                                                                                                                                                                                               |
| 警光灯の明るさ             | emissiveIntensity 2.5                                                                                        | 発光 (3.8, 0.03, 0.012)（制動灯と同じ強さ）                                                                                                                                    | 方向指示器の 5 で同じ色相にすると昼の撮影でサーモン色に見えた                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 警光灯の位相の渡し方       | 材質ごとの emissive                                                                                          | Object.lights.w に 4（左）か 8（右）を足す。シェーダーは 4 の倍数を灯、余りを後退灯に読む                                                                                      | Object は 96 バイトで tint・lights の 4 成分とも使用済み。後退中の警察の車は無い                                                                                                                                                                                                                                                                                                                                                                                                                |
| Surface の並び             | なし                                                                                                         | BeaconL・BeaconR を InteriorMirror の後に足し、車内の判定を Cabin〜InteriorMirror に絞った                                                                                     | 末尾に足すと `k>=Cabin` の車内の扱い（アルファ 0）に入ってしまう                                                                                                                                                                                                                                                                                                                                                                                                                                |
| API の police 操作         | なし（開発用の spawnUnit は pursuitDirector から呼ぶだけ）                                                   | 自車の車線の前後に置く・灯を点ける・全部消す                                                                                                                                   | 検査と撮影のため。置いた車は自車の向きに graph.follow の経路で走り、終わると巡回に移る                                                                                                                                                                                                                                                                                                                                                                                                          |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- main.ts updatePolice の MAX_PATROLS と 15000・12000・0.5/0.8・1100・8000/60/20000 → policePatrol.ts の MAX_PATROLS・PATROL_FIRST_MS・PATROL_EVERY_MS・PATROL_KIND_AT（と patrolKind）・OFF_DUTY_M・LINGER へ移して export
- policePatrol.ts spawn の 5.5・40・250・450 → SPAWN、cruise の 300・900・900 → CRUISE、到着の 20 → CRUISE_ARRIVED_M、release の 20000 → LEAVE_MS、白バイの 0.42・1.1 → BIKE_BODY
- autoDriver.ts の `15 / 3.6` → EMERGENCY_CREEP_KMH、vehicleModels.ts setBeacons の 160 → BEACON_FLASH_MS
- main.ts spawnPatrol の 4 回と isSpotClear の 8 → policePatrol.ts の SPAWN_TRIES・SPAWN_CLEAR_M、PolicePatrol の車の色 0xf4f4f2 → PATROL_PAINT（16 進のまま cmake が読む）。pursuitDirector.ts に別の値の SPOT_CLEAR_M（4.5）があるので、SPAWN_ の名前にした
- cmake は patrolKind の分岐の順（patrol → shirobai → unmarked）が変わったら止まる。vitest の全件（371 ファイル・5573 件）と tsc が通ることを確かめた

### 確かめたこと

- native/tests/Pursuit.cpp の checkUnitCars: reset は official を残して経路を空にし、一般車はその後の番号になる。clearAmbient は一般車と歩行者だけを消す。455 m より遠い official は間引かれない。ambient なしの tick は補充も乱数も進めない。白バイの車体は BIKE_BODY で車より小さく、パトカーの質量は車両重量と警察官 2 人。信号のある交差点で、赤の停止線の 1 m 手前の車は止まりに行き、emergency の車は止まらず徐行の速さになり、40 m 手前からも徐行を超えない。赤色灯は BEACON_FLASH_MS の偶数の区間で lights.w に 4、奇数で 8 を足し、灯なしの車は変わらない。kindFor の境界（PATROL_KIND_AT の 2 値の前後）。held の車は tick の後に目標 0 で constraint が held。
- checkPatrols（同梱道路）: 無効なら 60 秒で何も出ない。有効にすると PATROL_FIRST_MS 後に 1 台、Traffic::sequence を進めない、SPAWN の距離（車線の分の ±30 m）、経路を持って出る、地上の開いた道に立つ、同じ乱数で同じ所に出る、次は PATROL_EVERY_MS 後、MAX_PATROLS を超えない、経路の終わりで次の道を引く、赤の信号で待つ車は何秒でも引き直さない、待ち終えた赤の分は青になっても数えない、一時停止の手前で BLOCKED_GIVE_UP 秒止まるとその位置を覚えて引き直す、車長より先へ進んで信号の近くで止まれば、赤の間を除いた 2 回の青の停止の合計で引き直す、自車に止められているか自車の 30 m 前（LINGER.nearM 以内の視界）なら去らずに引き直す、車長より手前でもう一度止まると stuck で去る、届かない目的地は経路にしない、changeCity で経路が空になり 1 台ずつ同じ目的地へ引き直して走り続ける、Game::resetTraffic の後も乱数を引かずに同じ目的地へ引き直す、OFF_DUTY_M 超で車ごと去り far で記録される、police_route は出現した車のものだけ、clear で全部消える。
- ctest police-api（police.jsonl を 2 回）: 「車・歩行者」OFF でも 30 m 後ろのパトカーが 5 km/h を超える、覆面と白バイ（灯つき）が加わって 3 台、action reset の後も 3 台、clear で 0 台。police_spawn・police_off_duty が 4 件ずつ（流れの止まった後に置く 1 台を含む）、応答とログがスキーマどおり、2 回の実行で units が一致。
- ctest pilot-ginza-police・pilot-police-trace: 東京駅⇄銀座四丁目の自動運転を巡回つきで走り、接触・違反なしに 2 回着く。各往復の終わりに警察が有効のままであること、巡回車が 8 台以上出たこと（CheckRoute.cmake の MIN_POLICE_SPAWNS）も確かめる。届かない経路を数えなくした後は、巡回車が 20 台出て 14 台が去った（far 2・no_route 12）。着いた時刻は 498.6 s・455.85 s で、帰りは巡回なし（455.375 s）より 0.48 秒遅い。巡回車が自動運転に出会っている。
- 警察は既定で無効なので、警察なしの経路の回帰は変わらない作りにした（official の車が無ければ Traffic の分岐はどれも通らず、Traffic::sequence も進まない）。measure-offline-routes（MIN_ARRIVALS 16）と check-mac（Metal の読み戻し、BeaconL・BeaconR を足した後も既存の絵の検査が通る）が通ることを確かめた。
- 保存済みタイル（.qa/mac/tiles）で ginza-police.jsonl を走らせる `just check-mac-police-routes`（デスクトップと同じ測量の道。巡回車 6 台以上）: 2 回とも接触・違反なしに着き（361.2 s・294.2 s）、巡回車は 13 台出て far 6・stuck 1 で去り、no_route は 0。経路の計画は 65 回で中央値 1.4 ms・90% 3.1 ms・最大 9.5 ms。修正の前は 9 台・53 回・最大 10.6 ms で、銀座行きは巡回なしより 0.32 秒早く着いた（巡回車が自動運転の前の列に入った）。
- 動けない巡回車の再現（保存済みタイル、既定の出発地、`configure police=true traffic=true time=day` のあと 2 秒の step と state を 450 回）: 修正の前は unit 134 が (416.6, 400.0) で 72 秒目から終わりまで 828 秒立ち、30 秒ごとに 27 回引き直していた。修正の後は同じ車が同じ所で 70 秒止まり、1 回引き直したあと stuck で去った。代わりに次の巡回車が出た。ほかの車の最長の停止は 26 秒で、stuck はこの 1 件だけ。保存済みタイルの ginza-police.jsonl を 2 秒ごとの state にして走らせると、stuck は unit 334 の 1 件で、(402.3, 1115.2) に 60 秒立っていた（赤の最長 55 秒より長い。constraint は traffic）。ほかの車の最長の停止は 28 秒。
- レビュー対応 2 回目の再現（保存済みタイル、2 秒の step と state を 450 回）:
  - 既定の出発地・車と歩行者 ON: unit 134 は (416.6, 400.0) で 84 秒止まって stuck（constraint traffic）で去り、次の巡回車が出た。ほかの車が 15 m 以内に留まった最長は 30 秒。
  - 出発地 1・2・3 の ON と、出発地 0・2 の OFF: stuck は 0 件。15 m 以内に留まった最長は 32 秒。去ったのは no_route が 1 本に 1 件以下。police_spawn の durationUs は最大 10.6 ms、police_route は最大 10.4 ms。
  - 一時停止の線（id 106）の 6 m 手前に自車を止め、25 m 後ろにパトカーを置いた: 自車に止められている（constraint player）ので去らず、約 30 秒ごとに引き直した（200 秒で police_route 6 件）。以前は police_spawn の 1 件だけで立ち続けた。同じ所でパトカーを 12 m 後ろ（自車に止められる）、覆面を 25 m 後ろ（パトカーに止められる、constraint traffic）に置くと、覆面は 1 回引き直したあと stuck で去り、パトカーは残って引き直し続けた。
  - check-mac-police-routes は前回と同じ（2 回着き 361.2 s・294.2 s、13 台、far 6・stuck 1、planDrive 65 回で中央値 1.3 ms・最大 8.8 ms）。同梱道路の pilot-ginza-police も同じ（20 台、far 2・no_route 12）。police_spawn_missed は同梱道路で 6 回出て、どれも 4 か所を試し 5.7〜8.8 ms だった。候補の道が 1 本も無いときは `tries` 0 で PATROL_EVERY_MS ごとに出る。
- レビュー対応 3 回目:
  - 追突（`configure police=true traffic=false`、`belt`、アクセル全開で 5 秒、`police spawn=patrol aheadM=14`、0.5 秒後からブレーキ）: 5.47 s に 20.6 m/s で接触し、パトカーは滑りの後に駐車扱いになる。修正の前は同梱道路でも保存済みタイルでも、その場（同梱道路は (70.9, 41.1)）に 0 km/h のまま立ち、police_route も police_off_duty も出さなかった。修正の後、保存済みタイルでは約 23 秒目に 1157 m の経路を引いて走り去った（120 秒で 500 m 先）。同梱道路では交差点の中で向きの先が行き止まりのため引けず（長さ 0・0・4.1・13.8 m）、自車の 11 m 前で 30 秒ごとに引き直しを記録しながら残った（自車がブレーキを踏み続けたため）。
  - drive-tests checkPatrolsInTraffic（同梱道路。Driver::wait も constraint も手で書かず、game.update で Traffic::tick を回す）: 追突されて駐車扱いになった車は 1 秒以内に police_route を出し、その後 10 秒で 2 件を超えない（毎回の更新で引き直さない）。自車の視界の中では消えず、自車が向きを変えると BLOCKED_GIVE_UP + 3 秒以内に走り去るか no_route・stuck で去る。自車の 12 m 後ろのパトカーと 25 m 後ろの覆面は、120 秒の間に覆面だけが去り、パトカーは残って 2 回以上引き直す。届かない目的地への引き直しが失敗すると、自車の 10 m 前では元の経路と目的地を保ち BLOCKED_GIVE_UP の間は引かず、自車の後ろになると目的地を手放す。修正を外すとそれぞれの検査が落ちることも確かめた（列の検査は、この出発地ではパトカーの引き直しがどれも引けるので、引けなかった回の検査は届かない目的地の方が受け持つ）。
  - 自車に止められた車の引き直しの失敗（同梱道路、`configure police=false traffic=false`、パトカーを 12 m 後ろ・覆面を 25 m 後ろに置き 2 秒の step を 75 回）: 覆面（自車の後ろで視界の外、constraint traffic）は約 40 秒で引けずに no_route で去った。パトカー（自車の 6.35 m 後ろ、自車に止められる）は約 98 秒と 128 秒に引けなかった（planned false）が去らず、150 秒の終わりまで残った。修正の前は約 98 秒で no_route で消えていた。
  - 流れの止まった後: 交通も警察も無い間は Game::tick の flowTime を 0 に保つ。以前は溜まり続け、その後に置いた車の最初の交通の更新がその秒数を 1 回で取った（レビューの再現: 置いた直後の車が 1 回の更新で約 12 m 進んで角を曲がった。60 秒の後に置いた車の waitSeconds が 60）。police.jsonl に、`configure police=false` から 5 秒の後に 40 m 前へ置き、0.05 秒後に動いていないことと inspect の waitSeconds が 1 秒未満であることの検査を足した（修正を外すと 5.04 秒で落ちる）。デスクトップは police.enabled が常に true なので起きない。
  - 出発地 3 の経路の計画（保存済みタイル、`warp start=3`、`configure police=false traffic=false`、パトカーを 12 m 後ろ・覆面を 14 m 前に置き 2 秒の step を 300 回。load average 約 4、12 コア、Release）: police_route は 24 回で中央値 4.6〜4.8 ms。上位は 3 回とも同じ要求で 18.7〜19.9 ms が 3 件（planned true の 1374 m と 1379 m、planned false の 1205 m）、続いて 10.8〜11.9 ms。レビューの計測（load average 約 5.9 で 18.7〜19.5 ms）と合う。上の「レビュー対応 2 回目」の最大 10.4 ms は出発地 0〜2 の値で、上限ではなかった。
  - pilot-ginza-police（同梱道路）は修正の後も 20 台・far 2・no_route 12・到着 498.6 s と 455.85 s で、前と同じ。
- 撮影（Metal、hud なしの近景）: パトカー・覆面・白バイの昼と夜。20 tick（1/6 秒）後に左右の灯が入れ替わる。白バイに隊員が乗っている。覆面はグリルの灯が光る（屋根の反転灯は Web も動かさない）。

## B4: 現認で検挙し、追跡（段階 1）と終わり方を入れる

Web の pursuitDirector.ts の追跡の部分（begin・callout・witness・onViolation・updateChase・finish・escaped・onInjury・onUnitHit・debugAdvance・debugEnd）と、main.ts の book・startPursuit・updatePatrol の事件（覆面の灯・呼びかけ）を、新しい native/src/PoliceChase.cpp に Police のメンバー関数として移した。Police は Game を前方宣言だけで知り、Game は `friend class Police` で台帳と book を渡す（Web の PursuitHost が pursuitDirector に book を渡すのと同じ）。Police::direct を Game::tick の交通の更新（30 Hz）の直後に呼び、段階の時計はその更新の秒数で進む。Screen::Road でしか tick されないので、一時停止とリプレイの間は追跡も止まる。

### 現認（Police::booked、main.ts book）

- 警察が有効なとき、Game::enter は記録（commit）の後に Police::booked へ渡し、自分では検挙しない。放置駐車（Detector::Parking）だけは今までどおりその場で検挙する（監視員が見つけたもので、Web の chargeOwner と出頭は巡回車を通らない）。警察が無効なとき（API の既定、Game を直接作るテスト）は B2 のまま記録と同時に検挙する。
- booked の順は main.ts book と同じ。
  1. 追跡中なら onViolation（信号無視と速度超過の時刻、ChaseConduct の違反の種類）。
  2. 接触の事故（安全運転義務違反と人身事故、Detector::Accident）は事故として検挙し、追跡か停止の最中なら事件にも加える。
  3. 停止の最中、または追跡中で警察が見ている（450 m 以内）なら事件に加える（未検挙のまま、停止で検挙）。字幕は点数と反則金の行。
  4. 見ている巡回車があれば、その車の seen に加えて追跡を始める（覆面は灯を上げるまで待つ）。見ている車は、取り締まり中の車、なければ最寄りの車が見ていればその車、それ以外は最初に見ていた車（main.ts の `police` と同じ選び方）。字幕は notify.seenBy.*。自動運転を解除したときは toast.autopilotOff を同じ行に続ける（Mac の字幕は 1 行）。
  5. 誰も見ていなければ notify.uncaught の字幕だけ。点数は付かない。
- Game::book は記録の id を返すようにした（危険運転致傷の吸収と API の witness が id を使う）。

### 追跡

- 始まり（main.ts startPursuit と pursuitDirector.begin）: 拡声器の police.callStop、自動運転の解除、追跡チップ、ログ `pursuit_begin` と `patrol_pursuit`。追跡の span（`pursuit-<n>`）は Trace を値で持ち、以後の追跡のログは TraceResume でその下に出す（移動の WarpSpan と同じ形）。停止の span（`stop-<n>`）はその子。Web と同じく pursuit_begin が patrol_pursuit より先に出る。patrol_pursuit は、追跡中に別の車が加わったときと停止の最中も（Web の startPursuit と同じく毎回）出し、そのときの span は追跡か停止のもの（Web は違反の span だが、Mac の台帳は記録ごとの span を持たない）。
- 巡回車の事件（policePatrol.ts update）: pursuing の車は、灯が点いてから CALLOUT_EVERY ごとに呼びかける。先頭車なら calloutKey の文、覆面は灯を上げた時点で追跡が始まる（それまでは追跡が無く、停止も判定しない）。
- 経路（Police::update の追跡の分岐）: 目標は追跡の lastSeen（追跡が始まる前の覆面は自車）。引き直すのは次の 2 つのときで、1 回の交通の更新で引くのは 1 台まで（巡回車の経路と合わせて）。Police::chaseTo は届かない目標にも途中までの経路を採る（AutoDriver.plan で車を追う Web と同じく、追跡はあきらめない）。
  - CHASE_REPLAN.everyMs が過ぎていて、目標が前回の計画から 0.5 m（Police::chaseGoalStillM、Mac 独自）より動いたか、接触で巡回車が parked になったとき。経路が空でも計画が失敗しても、この間隔より詰めては引かない。
  - 経路の残りが closingM を切り、経路の終わりが目標から離れ、かつ前回の経路が目標に届いていた（Unit::chaseShort が false）とき。
- 道路から離れて止まった車（updateChase）: 前回の計画の経路の終わりが目標から STOP_GAP_M より遠く（chaseShort）、その計画の後に目標が動いておらず、巡回車がその経路の終わりに着いて（残り CRUISE_ARRIVED_M 未満か経路が空）止まり（STOPPED_KMH 未満）、車が LOST_M（450 m、追跡が車を見ていると扱う範囲）未満にいる。このとき、その巡回車は STOP_GAP_M 以内にいると数えて Escalation に渡す。止まった車の判定（STOP_HOLD_S・stopKind）は Web のまま。
- 毎更新（updateChase）: 居なくなった車を外し、先頭が居なくなれば次へ、誰も居なければ escaped。最寄りの距離と BOXED_RANGE_M 以内の台数を Escalation に渡し、450 m 以内なら lastSeen を更新して全車の目標にする。周囲 OTHERS_NEAR_M の車（警察の車を除く）と歩行者を ChaseConduct に渡し、条件を満たせば安全運転義務違反（violationDetail.chaseReckless）を 1 回記録する。段階 2・3 の event は `pursuit_stage` を出すだけ（応援・ヘリ・検問は B5・B6）。
- 逃走: notify.fledProcedure、`pursuit_fleeing`。第67条の停止（事件に unlicensed）なら停止命令違反を 1 回記録する（Mac に免許停止中の運転が無いので、API の witness でしか通らない）。
- 終わり（finish）: `pursuit_end`。逃げていれば反則金のある記録を toCriminal（procedure.fled、`pursuit_criminal`）。Game::toCriminal が反則金のある記録だけを変えるので、fledRecords の絞り込みと同じ結果になる。
  - escaped: 全記録を後日通知（Detector::Patrol）、車両は巡回へ（giveUp）、notify.escaped.*。
  - それ以外: 仮の路肩の停止へ。
- 追跡中の人身事故（Game::reportContact）: 安全運転義務違反と人身事故を記録した後、Police::injured が過失運転致傷か危険運転致傷（chaseInjuryCharge）を記録し、事故対応は始めない（B9 で Screen::Report は無くなった）。危険運転致傷は traffic.ts の DANGEROUS_POINTS と dangerousInjuryViolation の名前と条文の型を cmake で読んで作り、事故の記録と MEANS_WINDOW_MS 以内の信号無視（第10号）か速度超過（第4号）を absorb し、procedure.absorbed を付ける（`pursuit_dangerous_injury`）。事故はすべて Police::crashed に時刻を渡す（逃走中に CRASH_RECENT_S 以内に止まれば crashed）。
- 体当たり（Game::contacts）: 相手が official の車なら、ぶつかる前の自車の速さ・相手の進行方向成分・相手への角度・アクセルを Police::unitHit に渡す（車ごとに CONTACT_COOLDOWN_MS は 1 回）。isDeliberateRam なら公務執行妨害と器物損壊を記録して toast.rammed（`pursuit_unit_hit`）。判定は ON/OFF（prefs.rules、Mac のゴッドモード）が OFF なら呼ばない（Web はゴッドモードで呼ばない）。

### 仮の路肩の停止（B7 で置き換えた）

- 最寄りの車を自車の後ろ BEHIND_M のうち、半径 SPOT_CLEAR_M に他の車（自車・駐車中の自車を含む）が無い最初の位置へ、自車の向きで置く。無ければその場で hold。他の車も hold（ticketing、灯を点けて止まる）。
- 停止の場所を測る（main.ts stopSite）: 交差点・横断歩道・駐停車禁止は放置駐車の判定（ParkingLaw.cpp）から noStoppingAt として切り出して使い、縁石までは車道の半分 − 中心からの横ずれ − 自車の半幅、右の車線は片側 2 車線以上で左端の車線でないこと。左の合図は Game::indicatorSeen が SIGNALLED_WITHIN_MS 以内。judgePullOver と decideDisposal を決めて `stop_begin` に出す。拡声器の police.callStay（逃げた後は callStayFled）。
- 停止の間は自車を動かさない（Game::tick が movement の代わりに halt する。事故の待ちと同じ形）。
- SHOT_PATROL_S 後に、dialogueSteps の処理の段の文（逃げた後の赤切符は stop.line.redFled、{list}・{place}・{charges} は lineParams と同じ）を警察官の名前つきで字幕と読み上げに出し、全記録を検挙（Detector::Patrol、停止の span の下で `violation_cited`）、`stop_ticket`、`stop_end`。関わった車（managed と停止の車）を leaving（LEAVE_MS）にし、ハザードを消す。任意同行と逮捕も、このバッチでは検挙して解放するだけ（物語は B8）。

### 1 日の終わりの郵便（traffic.ts deliverNotices）

B4 で初めて、未検挙と後日通知のまま残る記録がゲームの中で生まれる（逃げ切り・誰も見ていない違反）。B2 の申し送りどおり、今日の運転を終える（Game::endDay）で後日通知を検挙に変え（`violation_cited` の `via: post`）、点数と反則金を加えてから行政処分を決める。1 日の終わりの「ポスト」に出頭通知書（ナンバーから特定）の行を出し、今日の記録の違反の行は検挙と未検挙を数え、反則金は検挙された分だけを足す（main.ts endDay）。`day_end` の `caught` と `notices` も実数にした。未検挙のまま翌日へ行った記録は、Web と同じく未検挙のまま違反の記録に残る。

### 取締り中の操作（pursuitEscalation.ts isEnforcing）

Police::enforcing（取り締まり中の車があるか、追跡か停止がある）の間、Game::action は復帰・ドア・移動・ここへ移動・ここから出発・タイトルへ・今日の運転を終える・自宅へ・タクシー・自動運転・判定・車と歩行者を受け付けず、toast.enforcingBusy（移動の 3 つは toast.warpBusy）を言う。リンク（tokyo-open-drive://）の移動も同じく断る。一時停止は効き、tick が止まるので追跡も止まる。地図の上の操作（ここへ移動・ここから出発）は mapAction が先に受けるので、その前で断る。Game::warpTo も main.ts warpTo と同じ位置で断る（action を通らない入口が増えても車を運ばない）。追跡・停止の最中に自宅に着いたときは、走行記録を開かずに Game::dayEndDue を立て、取締りが終わった次の状態の更新（0.155 秒ごと）で開く（main.ts dayEndDue）。

### 読み上げの列（Game::speech）

Game::spoken（1 件で上書き）を Speech の列（文・音量・速さ・高さ・案内かどうか）に替え、Sound.cpp が溜まった分を順に AVSpeechUtterance にする（合成器が順に話す）。拡声器の音量は spatialAudio.ts loudnessAt の式（PLACE.loudspeaker の ref・rolloff・range と SPEECH_FALLBACK.boost）、速さと高さは SPEECH_FALLBACK（main.ts officerSay の speechSynthesis の代わり）。AVSpeechUtterance の速さは 0.5 が既定なので 0.5 × rate を渡す。列は speechKept 件で古い方から捨てる（音を切っている間と API では誰も取り出さない）。案内を止めると案内の文だけを列から消す（以前の spoken.clear と同じ）。

### Web と違う所と理由

| 所                       | Web                                                                                                | Mac                                                                                          | 理由                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 停止の場面               | 窓口まで歩く警察官・3 カット・会話・切符                                                           | SHOT_PATROL_S 後に処分の一言を字幕で言って検挙                                               | B7 の範囲。ログの形（stop_begin・stop_ticket・stop_end）は B7 で変えない                                                                                                                                                                                                                                                                                                                      |
| 追跡中の人身事故         | 事故対応も始まる（emergency.start は追跡を見ない）                                                 | 事故対応を始めず、追跡を crashed で終わらせる。負傷者は倒れたまま残り、200 m 離れると消える  | 警察がその場に居るので通報の札を出さない（計画の決め）。B4 では事故の画面が tick を止めるための扱いだったが、B9 で非モーダルにした後も残した                                                                                                                                                                                                                                                  |
| 近づいた後の経路         | 経路の残り 15 m 未満なら毎フレーム引き直す                                                         | 経路の終わりが目標から離れ、かつ前回の経路が目標に届いていたときだけ                         | 止まった車の後ろでは経路はもう車で終わっていて、30 Hz で引き直すと更新の時間とログ（police_route）が増えるだけ。届かない場所では新しい経路も同じ所で終わり、着いた後は毎更新 6 ms の空振りになっていた（下の計測）                                                                                                                                                                            |
| 2 秒ごとの経路           | 目標が動いていなくても作業スレッドに頼む                                                           | 目標が 0.5 m より動いたとき（接触で parked になったときは動かなくても）だけ                  | Mac の planDrive は同期で更新の時間を払う。道路網は変わらないので、同じ目標なら今の経路と同じ答えになる                                                                                                                                                                                                                                                                                       |
| 道路から離れて止まった車 | 巡回車が 22 m 以内に来ない限り停止にならない（未確認。Chrome を開かないので Web では試していない） | 経路の終わりに着いて止まった巡回車から LOST_M 未満なら、STOP_GAP_M 以内と数える              | 高架下などで止まると追跡が終わらず、段階が上がり、取締り中の制限（復帰・降車・移動）が掛かり続けた。交通の車は経路に沿って走るので、道路の外へ寄せる案は採らなかった。SIGHT（70 m）で切ると、それより奥に止めた車でまた終わらなくなる。LOST_M を超えれば escaped で終わるので穴が残らない。pursuit::sees の前方の視野で縛らないのは、着いた巡回車の横に車が来ることが多く、視野から外れるため |
| 停止の一言の {place}     | 最初の記録の context.place（区・町名。交差点の括弧は切る）                                         | 最初の記録の Ticket::place（無ければ今の住所）                                               | Mac の記録の場所は町名に通りの名前を続ける（recordPlace）ので、通りの名前まで入る。B4 の処分の一言は {place} を使わず、使うのは B7 の stop.line.offence                                                                                                                                                                                                                                       |
| 取締り中の操作           | 自動運転は ON にできる                                                                             | 自動運転・タクシー・自宅へ・車と歩行者も断る                                                 | どれも停止から車を離すか、運転者を降ろすか、追跡中の車の交通を消す                                                                                                                                                                                                                                                                                                                            |
| 体当たりの速さ           | 接触の物理ステップの後の速さ（afterKmh）                                                           | ぶつかる前の速さ（Game::contacts の entering）                                               | Mac の接触は collide で速さを変えるので、その前を読む                                                                                                                                                                                                                                                                                                                                         |
| 拡声器の音量             | 車内なら遮音（cabinAcoustics）を掛ける                                                             | 掛けない                                                                                     | Mac に車内の遮音が無い                                                                                                                                                                                                                                                                                                                                                                        |
| 追跡チップの位置         | 上から 140 px                                                                                      | 字幕の下（51 px 下）                                                                         | Mac の字幕がその高さにあり、呼びかけの字幕がチップを隠す。色と点滅の周期は style.css から読む                                                                                                                                                                                                                                                                                                 |
| 停止の場所の縁石         | PLATEAU の歩道と車道の端の近い方                                                                   | 車道の端（Road::laneSpan の半分）                                                            | Mac の停止の場所には PLATEAU の歩道の判定を渡していない。B7 で窓口の判定と合わせて見直す                                                                                                                                                                                                                                                                                                      |
| 読み込み中の停止         | 街は走る車の下に流れ込む                                                                           | 読み込みで止められている間と街の差し替えの後 Police::reloadHoldS（2 秒）は止まったと数えない | Mac は 1100 m で車を止めて読み込む（Driving.cpp movement）。止められただけの車を「止まった」と数えない                                                                                                                                                                                                                                                                                        |
| 字幕                     | notify のログと toast が別                                                                         | 1 行の字幕に続けて書く（体当たりの toast.rammed は、同じ更新の事故の行の後ろに続ける）       | Mac の HUD の字幕は 1 行                                                                                                                                                                                                                                                                                                                                                                      |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- policePatrol.ts update の `now % 2000` と `remaining < 15` → CHASE_REPLAN（everyMs・closingM）
- pursuitDirector.ts の `debug flee()` の DEBUG_HOLD_S を export、othersNear の 30 → OTHERS_NEAR_M、危険運転致傷の 20000 → MEANS_WINDOW_MS、体当たりの 60000 → HITS_WINDOW_MS、停止の合図の 12000 → SIGNALLED_WITHIN_MS
- main.ts の接触の冷却 `now + 3000`（2 か所）→ pursuitLaw.ts の CONTACT_COOLDOWN_MS（main.ts が import）
- main.ts officerSay の `u.rate = 0.95`・`u.pitch = 0.8` と spatialAudio.ts loudnessAt の `* 1.6` → spatialAudio.ts の SPEECH_FALLBACK（rate・pitch・boost）
- traffic.ts の DANGEROUS_POINTS を export（cmake は dangerousInjuryViolation の名前と条文の型も読み、形が変われば止まる）
- pursuitDirector.ts lineParams の `slice(0, 4)`・`slice(0, 3)`・区切り（「、」「・」と英語の「; 」「, 」）・`"—"` → STOP_LINE_MAX（offences・charges）・STOP_LINE_JOIN（ja・en）・STOP_LINE_NONE。Mac は ja の区切りを読む
- main.ts stopSite の `nearest(p, 15, …)` → STOP_SITE_REACH_M
- tsc --noEmit と vitest（pursuit・policePatrol・spatialAudio・traffic の関係するテスト）が通ることを確かめた。

### 確かめたこと

- native/tests/Pursuit.cpp の checkChase（直線の検査道路、巡回車は置いたものだけ）: 警察が無効なら即検挙。見ている車が無ければ未検挙で点数なし・追跡なし・notify.uncaught。30 m 後ろのパトカーが見れば追跡が始まり、記録は seen に入って未検挙、ログは 1 回ずつ。自動運転は解除され、字幕に toast.autopilotOff が続く（覆面が灯を上げたときも解除して言う）。取締り中は復帰・ドア・自動運転・移動が効かず toast.warpBusy。止まると pulledOver で 7.5 m 後ろに付き（すぐ止まったので prompt。PROMPT_S を過ぎて這ってから止まると prompt にならない）、停止の間はアクセルでも動かず、SHOT_PATROL_S 後に検挙（patrol）・点数・leaving・stop の 3 つのログ。終わればドアが効く。覆面は UNMARKED_TAIL_MS まで灯を点けず追跡も出ず、その後に始まる。GRACE_S を過ぎて FLEE_KMH を超えて走ると逃走、escaped で信号無視だけが刑事（procedure.fled）・座席ベルトはそのまま、どちらも後日通知・点数 0、1 日の終わりの郵便で検挙されて点数が加わる。段階 1 で 450 m 離れるとすぐ escaped。16 m 前の止まったパトカーへ全開で当たると公務執行妨害と器物損壊が 1 件ずつ、6 m を 0.15 で当たると付かない。追跡中に人に当たると過失運転致傷が加わり、事故の札（119・110）は出ない。逃走中に信号無視の後で人に当たると危険運転致傷（第10号）が信号無視の点数を吸収し、止まると crashed。読み込み中は 6 秒止まっていても終わらず、読み込みが終われば pulledOver。7.5 m の位置の近くに車が居れば 10 m に付く。
- ctest police-chase-api（tests/CheckPoliceChase.cmake）: police-stop.jsonl のログが pursuit_begin → patrol_pursuit → pursuit_end（pulledOver）→ stop_begin → violation_cited（patrol・spot）→ stop_ticket → stop_end の順、police-flee.jsonl が pursuit_begin → patrol_pursuit → pursuit_fleeing → pursuit_end（escaped）→ pursuit_criminal（procedure.fled・[2]）→ violation_noticed × 2 → violation_cited（post）× 2 の順。応答とログがスキーマどおり、両方の再生（police 操作の spawn・witness・advance・end を含む）で全要求の state が一致する。
- 計画の police-stop.jsonl は `action belt` の後に座席ベルトの違反を待っていたが、law b3 から運転はベルトなしで始まり belt は締める操作なので、ベルトを締めずに走って違反させる形にした。
- 既存の drive.jsonl などは警察が無効なので変えていない。measure-offline-routes は警察なしで回す（統括の決め）。
- 道路から離れて止まった車（保存済みタイル、`out/drive --script --tiles .qa/mac/tiles`。configure police=true traffic=false rules=true、police spawn=patrol behindM=30、step 1 s throttle 0.8、step 30 s throttle 0.5、step 15 s handbrake を 12 回）: 車は丸の内一丁目の高架下（x 229, z 138）で止まる。
  - 直す前（レビューの計測）: 巡回車 129 は 32.4 m 手前で動かなくなり、追跡は 211 秒まで終わらず段階 3 まで上がった。police_route は 3878 行で、うち 3785 行が planned=false・長さ 0。durationUs は中央値 6.2 ms・最大 17.3 ms。
  - 直した後: 76〜91 秒の間に gaveUp で終わり、stop_begin（red、notAtKerb）→ stop_ticket → stop_end。追跡中の巡回車 129 の police_route は 13 行（追跡を始めた直後の近い間の 6 行と、2 秒ごとの 7 行）。durationUs は中央値 1.3 ms・最大 5.7 ms。解放後、巡回車は lingering で離脱し、action reset が通って、その後のアクセルで車は走った。測ったときの load average は 12 前後（他の worktree のビルド）。
- checkChase に足した検査:
  - 直線の検査道路から 35 m と SIGHT + 30 m（100 m）離れて止まった車: どちらも巡回車が経路の終わりで止まった後に pulledOver で終わり、停止で検挙される。巡回車の police_route は「経過秒 ÷ CHASE_REPLAN.everyMs + 1」回以下。
  - 追跡中に自宅に着くと、走行記録は開かず dayEndDue が立ち、取締りが終わってから開く（main.ts dayEndDue）。
  - 拡声器: 始まりの police.callStop（SPEECH_FALLBACK の速さ）、すぐ 1 回目の呼びかけ（policePatrol.ts の lastCallout が -Infinity で始まるのと同じ）、以後 CALLOUT_EVERY ごとに 1 件。LOUDSPEAKER の range の外では音量 0。
  - 読み上げの列: speechKept 件で古い方から捨て、案内を止めると案内の文だけが消える。
  - 体当たりの後、字幕は toast.rammed で終わる（同じ更新の事故の行に続く）。
- Escalation（pursuitEscalation.ts の写し）は変えていない。道路から離れた場合の扱いは、渡す最寄りの距離（PoliceChase.cpp updateChase）で行う。
- 撮影（Metal、後方視点）: 追跡チップ（赤と青の縁の点滅）と後ろから来るパトカー、6 秒後に灯を上げた覆面（グリルの赤色灯）、記録画面の「後日、出頭の通知が届きます」の 2 行と「罰金（刑事手続）」、1 日の終わりのポストの「出頭通知書（ナンバーから特定）」2 行と「2 件（検挙 2 件・未検挙 0 件）」。記録画面と 1 日の終わりは、違反のスタンプが消えてから（`until /stamp/live eq 0`）撮った（スタンプが重なると状態の行が読めないため）。

## B5: 緊急配備（応援 2 台）・警察無線・サイレン・段階ごとの逃げ切り・逃げ切った後の特定

Web の pursuitDirector.ts の onStage（段階 2）・updateRadio・finish と escaped の無線・updateIdentify・debugIdentifyNow、policePatrol.ts の join、spatialAudio.ts の siren（パトカーの「ウー」）と spatialMath.ts の dopplerFactor を移した。ヘリと検問（段階 3）は B6、特定の後の物語は B8。

### 緊急配備（Police::onStage、段階 2）

- 逃走中で追跡開始から STAGE_AT.2（30 秒）に達した更新で、BACKUP_KINDS の先頭 MANHUNT_UNITS 種（白バイ・パトカー）を B3 の spawnPatrol で出す。場所は巡回車と同じ（自車から SPAWN.nearM〜farM＝250〜450 m の道の中点、SPAWN_TRIES＝4 回まで選び直す）。計画は「200〜450 m」と書いていたが、Web の spawnUnit は policePatrol.ts spawn（SPAWN の 250〜450 m）を使うので、それに合わせた。MAX_PATROLS の枠は見ない（main.ts spawnUnit が見ないのと同じ）。ふだんの巡回の出現は今までどおり units の数で MAX_PATROLS を見るので、応援がいる間は新しい巡回車が出にくい（Web も同じ）。
- 出た車は先頭車の seen を写して join する: pursuing・managed・灯と呼びかけの時刻を今に、spawnPatrol が引いた巡回の経路と目的地を捨て（driver.cancelPlanning に当たる）、追跡の分岐が次の番で lastSeen への経路を引く。灯は同じ更新から点ける（Web の lightsOn は状態から読む値で、Mac の update は次の更新で点けるため）。応援の police_spawn・police_route は追跡の span の下に出る。応援には patrol_pursuit を出さない（Web の join は出さない）。
- 無線の列に radio.dispatch（{place} は Game::address）と radio.ack（{n} は RADIO_ACK_UNITS の 12・7）を積み、字幕 notify.manhunt、ログ `pursuit_stage` に `backupUnits`（出た台数。場所が無ければ 0〜1）を足した（Mac 独自のキー）。段階 3 はログだけ（B6）。
- 応援の車が lastSeen に着くまでは長い。保存されていない同梱道路の丸の内二丁目では、250〜450 m 先に出た 2 台への経路が 1100〜1500 m（一方通行と中央分離帯の回り道）で、赤信号の 65 m 手前から EMERGENCY_CREEP_KMH（15 km/h）で徐行する（B3 の speedFor、autoDriver.ts と同じ）ので、75 秒で 160 m まで寄った（API で 5 秒ごとに state を読んだ）。

### 警察無線（Police::updateRadio・showRadio）

- 追跡の列から RADIO_GAP_S（4.5 秒）に 1 件ずつ取り出し、画面左の欄（pursuitScene.ts radio）に足して読み上げの列に入れる。欄は最新の RADIO_LINES（3）行を残す。読み上げは main.ts radioVoice の speechSynthesis の側（RADIO_FALLBACK の rate 1.1・volume 0.6）。Web の voice.enabled の側（PCM の声を自車の位置から）は Mac に無い。
- 追跡の終わりに、停止なら列を捨てて radio.caught（RADIO_CLEAR_MS.caught＝6 秒で欄を消す）、逃げ切りなら radio.lost（RADIO_CLEAR_MS.lost＝8 秒）。Web の消去は setTimeout（実時間）だが、Mac はゲーム秒で数える（一時停止で追跡も止まるので、欄も一緒に止める）。Web と同じく、消す予定は後から来た行で取り消さない。
- 欄（Overlay.cpp radioPanel）: 見出し radio.title（先頭の 📻 は atlas_text が落とす）・「演出」を含む、文は CoreText で折り返す。下端は #police-radio の bottom（250 px）、幅 380 px、文字 12 px、左の縁の青と太さは style.css から読む。左は Web の 12 px でなく Mac の HUD の余白（28 px）にした（地図と地名の札がその余白に立ち、欄がそれとそろう）。下端 250 px は Mac の地図（下から 28 px・高さ 211 px）のすぐ上に来る。

### 段階ごとの逃げ切り

Escalation（B1、pursuitEscalation.ts）の逃げ切りの保持（ESCAPE_HOLD_S＝段階 1 は即時、2 は 25 秒、3 は 40 秒）はそのまま。B4 から updateChase は追跡の全車（unitIds）の最寄りの距離を渡しているので、応援を unitIds に足せば応援の距離も数える。1 台でも LOST_M（450 m）以内に戻ると lostFor が 0 に戻る。

### 逃げ切った後の特定（Police::updateIdentify）

- escaped で Identify（残り IDENTIFY_S.plain＝120 秒、事件の記録、段階、追跡の span）を作る。Y が無いので posted の 60 秒（IDENTIFY_S.posted）にはならない。
- 追跡か停止がある間は数えない（pursuitDirector.ts updateIdentify）。0 になった更新で字幕 notify.identified、ログ `pursuit_identified`（`laterKind`・`ticketIds`、追跡の span の下）。laterDisposal が laterArrest（ARREST_KINDS か無免許を含む）なら全記録を Patrol で cite する。物語（後日の訪問・後日の逮捕）と、後日の逮捕の後の一日の終わりは B8。notify.identified の文は「Y の動画から」を含むが、Web も posted に関わらず同じ文を出すので、そのまま使った。
- 逃げ切った更新の中で updateIdentify も走る（Web も updateChase の後に updateIdentify を呼ぶ）ので、作った直後の残りは 120 − その更新の秒数になる。API の police 操作の直後（更新なし）は 120 ちょうど。
- 特定の待ちの間も enforcing（Web の busy）。ただし B4 で足した Mac 独自の拒否（自動運転・タクシー・自宅へ・車と歩行者）は、巡回車か追跡か停止が車に関わっている間（Police::dealing）だけにした。特定の待ちには離れる停止が無く、それらを 120 秒止める理由が無いため。Web が止める移動・復帰・ドア・タイトルへ・今日の運転を終える・判定は特定の待ちでも止める。

### サイレン（Pursuit.hpp の sirenHz・sirenGain・doppler・SirenVoice、Police::sirens、Sound.cpp）

- 鳴らすのは pursuing で灯が点いている車だけ（main.ts updatePolice の `p.state === "pursuing" && p.lightsOn`）。停止の ticketing と覆面の静かな尾行（灯を上げる前）は鳴らさない。Game::sirens が聞く位置（自車か歩行中の自分）と視点の向き（Game::viewAngle）と自車の速度を Police::sirens に渡し、近い順に返す。
- 音程: POLICE_SIREN（450 Hz から riseS＝1.5 秒で 1200 Hz、cycleS＝2.6 秒で 450 Hz に戻る）。Police::sirens（API の audio.hz）は各車の周期を灯が点いた時刻から数える。Sound.cpp の 2 つの声は「近い順の 1 台目・2 台目」の枠に付き、枠ごとに自分の周期の時計で回る（車ごとの位相ではない。順位が入れ替わると、その枠の声は別の車のドップラーと左右で鳴り続ける）。ドップラーは spatialMath.ts dopplerFactor の式（SPEED_OF_SOUND・DOPPLER_MIN・MAX・DOPPLER_ON_TOP_M・DOPPLER_FLOOR）を地面の平面で移した（Web は高さも含む 3 次元。車どうしの高さの差は小さい）。
- 音量: LEVEL.siren（0.14）× inverseGain（PLACE.siren の ref 20 m・rolloff 0.8）、range（900 m）より遠いと 0（Emitter.update の isHeard）。PannerNode の maxDistance は range の 4 倍なので届かない。計画は「900 m より先は増えも減りもしない」と書いていたが、Web は 0 にするので 0 にした（増えも減りもしないのは同じ）。
- 音: 矩形波を SIREN_CUTOFF_HZ.tone（2400 Hz）の低域通過（Audio EQ Cookbook の 2 次、Q は WebAudio の既定の 1 dB）に通す SirenVoice を、Sound.cpp の音声スレッドが近い 2 台ぶん鳴らす（等パワーのパン。Web は HRTF の PannerNode）。音量は音量設定の 1/10 を掛け、走行音の音量（道路の外で 0）とは別にする（スタンプの音と同じ）。一時停止・消音・道路の画面の外（game.playing() が偽）では 0。2 台に絞った理由は Sound.cpp のコメント。
- Web の車内の遮音・空気の吸収（air フィルタ）・HRTF は移していない（Mac に車内の音響が無い。拡声器と同じ扱い）。

### API

- `police` 操作に `identify`（true で特定の待ちを 0 にし、次の更新で特定する。待ちが無ければ `police_no_identify`）。
- `state.police.radio` = { lines（欄の文、隠れているときは空）, queued（追跡の列に残る数）}、`state.police.identify` = { leftS } か null、`state.police.audio` = { sirens（鳴っている台数）, nearestM, hz（最寄りの音程 × ドップラー）}。音は撮れないので、鳴っている数と音程を状態で見る。
- `enforcing` は特定の待ちも含む。

### Web と違う所と理由

| 所                   | Web                                                  | Mac                                                              | 理由                                                                                     |
| -------------------- | ---------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 無線の欄を消す時刻   | setTimeout（実時間 6 秒・8 秒）                      | ゲーム秒                                                         | 一時停止で追跡が止まるので、欄も止める                                                   |
| 無線の声             | PCM の声（voice.enabled）か speechSynthesis          | AVSpeechUtterance に RADIO_FALLBACK の rate・volume              | Mac に PCM の声が無い                                                                    |
| 特定の時間           | Y に投稿されていれば 60 秒、それ以外 120 秒          | 常に 120 秒                                                      | Mac に Y が無い（⑯ が口を用意してから結線）                                              |
| 特定の後             | 物語（後日の訪問・後日の逮捕）、逮捕なら一日の終わり | 字幕とログ、laterArrest の検挙まで                               | 物語は B8                                                                                |
| 特定の待ちの間の操作 | isEnforcing の一覧                                   | 同じ。B4 の Mac 独自の拒否は Police::dealing の間だけ            | 特定の待ちには離れる停止が無い                                                           |
| サイレンの空間化     | HRTF の PannerNode、車内の遮音、空気の吸収           | 等パワーのパン、近い 2 台                                        | Mac の音声は自前の合成（AudioQueue）。3 台目は逆数則で 2 台の下に隠れる                  |
| ドップラー           | 3 次元                                               | 地面の平面                                                       | Mac の車の位置は Point（x・z）。高さの差は小さい                                         |
| サイレンの波形       | OscillatorNode の帯域制限された矩形波                | 素朴な矩形波（折り返し雑音が残る）を同じ低域通過に通す           | 自前の合成。2400 Hz の低域通過が高い倍音の大半を落とす                                   |
| 声と車の対応         | 車ごとの emitter（周期・位置）                       | 近い順の 2 枠。左右の振り分けはバッファ（16 ms）ごとに切り替わる | 音声スレッドの声を固定数にした。枠の順位が入れ替わると左右が跳ぶ（ならしは入れていない） |
| 無線の欄の左端       | 12 px                                                | HUD の余白 28 px                                                 | 地図と地名の札にそろえる                                                                 |
| pursuit_stage        | { stage }                                            | { pursuitStage, backupUnits }                                    | 出た応援の台数を同梱道路の検査で数える（0 でも失敗にしない）                             |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- pursuitDirector.ts onStage の `BACKUP_KINDS.slice(0, 2)` → MANHUNT_UNITS、radio.ack の `n: 12`・`n: 7` → RADIO_ACK_UNITS、finish・escaped の setTimeout の 6000・8000 → RADIO_CLEAR_MS（caught・lost）
- pursuitScene.ts radio の `> 3` → RADIO_LINES
- spatialAudio.ts scheduleSiren の 450・1200・1.5・2.6 → POLICE_SIREN（lowHz・highHz・riseS・cycleS）、siren の低域通過の 260・2400 → SIREN_CUTOFF_HZ（rotor・tone）
- spatialMath.ts dopplerFactor の 0.5・0.25 → DOPPLER_ON_TOP_M・DOPPLER_FLOOR
- main.ts radioVoice の `u.rate = 1.1`・`u.volume = 0.6` → RADIO_FALLBACK
- PursuitRules.cmake は PLACE.siren・LEVEL.siren・BACKUP_KINDS も読み、式の形（`BACKUP_KINDS.slice(0, MANHUNT_UNITS)`、isHeard、dopplerFactor の分母、radioVoice の RADIO_FALLBACK）が変われば止まる。#police-radio の bottom・max-width・font-size・border-left も style.css から読む。
- tsc --noEmit と vitest（spatialAudio・pursuit・pursuitDirector）が通ることを確かめた。

### 確かめたこと

- native/tests/Pursuit.cpp の checkSiren: sirenHz は 0 秒で 450、riseS で 1200、cycleS で 450、途中は直線、周期で繰り返す。sirenGain は ref 以内で LEVEL.siren（最大）、遠いほど小さく、range までは 0 でなく、その先は 0 のまま。doppler は近づくと 1 より上、離れると下、真上で 1、音速近くで DOPPLER_MAX。SirenVoice を 48 kHz で描き、零交差から始めの約 450 Hz（±6%）と頂点の約 1200 Hz（±4%）、振幅がほぼ全幅、ドップラーが周期の時計を変えないこと。
- checkEscalation に、段階 2 で一度 450 m 以内に戻ると保持が数え直されることを足した。
- checkManhunt（同梱道路）: 止まろうとしている車（逃走でない）は 32 秒たっても段階 2 にならず応援も無線も無い。逃走で段階 2 になると pursuit_stage が 1 回、応援が MANHUNT_UNITS 台（BACKUP_KINDS の順）、各車が先頭の記録を持ち pursuing・managed・追跡の unitIds にあり灯が点く。字幕 notify.manhunt、無線は dispatch を即時、ack は列に残り、読み上げは RADIO_FALLBACK。全車のサイレンが近い順に鳴り、音程は各車の周期 × ドップラー。全車を 480 m 外に置くと、2 秒の後に 1 台を 350 m に戻してからの 24 秒では逃げ切らず、さらに 2 秒で escaped。そのとき無線は最新 3 行、radio.lost、特定の待ちは IDENTIFY_S.plain からその更新の秒数を引いた値、enforcing で dealing でない、サイレン無し。待ちは遊んだ秒数だけ減り、8 秒後に欄が消え、復帰は toast.enforcingBusy で断られる。identifyNow の次の更新で pursuit_identified（laterVisit）が 1 回だけ出て、信号無視は後日通知のまま。公務執行妨害を含む事件は、新しい追跡と停止の間は待ちが減らず、特定で laterArrest、記録が Patrol で検挙される。停止なら radio.caught が出て 6 秒で消え、停止中の車と覆面の尾行は鳴らない。視点の左の車は左（pan −1）、右の車は右（+1）から鳴る。
- checkChase の逃げ切りの検査を、特定の待ちの間は enforcing（dealing ではない）、特定の後に翌日へ、の形に直した。
- ctest police-chase-api（police-flee.jsonl）: 1 回目の逃げ切りの後に enforcing・identify.leftS 120・無線の列 0、police identify で特定（laterVisit）して翌日の郵便。続けて reset した 2 回目で advance 13・18 の後に段階 2、無線の列 2、サイレン 1 台以上、逃げ切りで identify.leftS 115〜120・サイレン 0、特定で enforcing が false。ログの順に pursuit_stage:2 と pursuit_identified:laterVisit が入り、pursuit_stage の backupUnits と追跡の span の下の police_spawn の数が一致する（同梱道路で 2 台）。再生で全要求の state が一致する。
- 撮影（Metal）: 後方視点と運転席で無線の欄（見出し「警察無線（演出）」、折り返した dispatch と ack 2 行）が地図の上に地図とそろって出る。段階 2 の約 75 秒後に、応援のパトカーと白バイがそれぞれ灯を点けて道を走っているのを上から撮った（応援は 160〜180 m 先で、自車と同じ画に入らない）。
- サイレンを耳では確かめていない（この担当は音を聞けない）。音程と音量の式と、音声スレッドの SirenVoice の音程は drive-tests で確かめた。Sound.cpp の混ぜ方（2 枠への割り当て・左右・音量のならし）を通す検査は無い（音声装置が要る）。just run-mac で逃走し、近づくと大きく高くなり、停止すると止むことを耳で確かめるのは残っている。

## B6: 段階 3 の警察ヘリと検問（資材・看板・誘導灯の警察官・車線をふさぐパトカー）

Web の pursuitDirector.ts の onStage（段階 3）・setCheckpoint・checkOfficer・updateChase のヘリの見通し、pursuitScene.ts の Heli・Checkpoint、world/officer.ts と body.ts（警察官の服装と体の曲げ方）、spatialAudio.ts のローター音を移した。純粋な部分は native/src/PursuitScene.cpp、ゲームに置く部分は native/src/PoliceScene.cpp。

### ヘリ（pursuit::Heli、Police::updateHeli）

- 状態は off・in・orbit・out（Heli.state）。段階 3 で enter: 定位置（heliStation: 車の進行方向 HELI.ahead 先・HELI.alt 上・左右に HELI.sway）の HELI.from 先、HELI_FLIGHT.enterClimb 上から飛んで来る（飛び去り中なら引き返す）。stepHeli で寄り、HELI.arrive 以内で orbit。追跡の終わり（finish）で leave、HELI_FLIGHT.goneM 離れたら off。追跡が無い間も Police::direct が毎回進める（飛び去るため）。
- 機首は HELI_FLIGHT.noseMps より速いと進行方向、定位置では車へ。前傾は速さ / pitchMps（最大 pitchMax）。主ローターは毎秒 ROTOR_HZ 回転、尾部は TAIL_ROTOR_RATIO 倍。灯は heliLamps（HELI_LAMPS: 衝突防止灯・ストロボの二度光り・航法灯・サーチライトのレンズ）。
- 見通し（Police::heliSight）: HELI_SIGHT_MS ごとに、機体（+ EYE_HEIGHT）から車（+ SIGHT_LINE.target）まで SIGHT_LINE.short 手前までを 2 m おきに City::blocked（半径 1 m）で調べ、車の上に屋根（tunnelRoof、車の上の高架）があれば見えない。見えている間は inSight で lastSeen を更新し、Escalation の heliSees で逃げ切りにならない。Web は物理の固定コライダーへ 1 本の光線を飛ばすが、Mac には物理の世界が無いので、壁の線分に 2 m おきの点が 1 m 以内に来るかで見る（線が横切る壁は必ず拾う）。City::blocked は建物の壁だけでなく、電柱（UtilityPoles）・オービスの柱（Orbis）・路肩の物（Kerbside）・橋脚（Expressway）の壁も返し、半径 1 m で太らせるので、Web より遮られやすい（細い柱 1 本が線に掛かっても見えない）。逆に、車の真上以外の高架の床版と地形は見ない（Web の固定コライダーには地形が入る）。逃げ切りは 40 秒続けて見えないことが条件なので、柱の一瞬の遮りは遊びにほとんど響かない。
- 夜（Police::night: daylightAt(時刻).night > PURSUIT_NIGHT_FACTOR）に orbit なら、サーチライトのレンズを点け、車の位置の SPOT_RADIUS 上に 1 灯（Frame::spotlight、gatherLights の先頭）を置いて路面に光だまりを出す。Drive.metal の灯は高さぶんの範囲をほぼ一様に照らすので、高さを SPOT_RADIUS にすると Web の半径 7 m の円盤に近い広さになる。光の円錐と加算合成の円盤は描かない（Render.cpp・GpuDriven.cpp に加算のパスが無い、計画どおり）。
- 丸の内二丁目の同梱道路の出発地では、定位置が左右に振れる間はヘリが丸の内の高い建物の陰になり、sees は false のまま（Web の HELI のコメントの「高い建物がときどき隠す」と同じ）。左右の振れが 0 に戻る頃（約 26 秒）に追従カメラの上端近くに小さく映る。

### 検問（Police::setCheckpoint、pursuit::CheckpointSite）

- 自車が地上に無ければ置かない（Web は nearestOnSurface で車の乗っている面を探し、それが isOnGround でなければ置かない）。Mac は車の下の道の形（Game::form が Street か Embankment）、game.deck・streetBridge・driver.layer で同じことを見る（高架・橋・切り通し・トンネルでは置かない）。
- 道は Graph の chain（交差点から交差点、Web の Segment）でたどる。車の道の chain の残りを travelled にし、交差点ごとに出口（高架でない・幅員（envelope、Web の line.width）CHECKPOINT_ROUTE.minWidth 以上・通行止めでない・一方通行なら入れる向き（roads.ts exits）、同じ chain は除く）のうち入る向きと最もまっすぐなものを選ぶ。travelled + その chain の長さが CHECKPOINT_AHEAD.min 以上になった chain に、min − travelled + past（endMargin〜長さ − endMargin）の所で置く。足りなければ travelled を足し、max を超えたら置かない。手数は CHECKPOINT_ROUTE.steps まで。行き止まりでは置かない: Web の exits は行き止まりで来た道を返すので、Web は引き返して車の後ろに置いてしまう（Mac の違い）。Mac の Road は曲がり角ごとに切れているので、Road ではなく chain で数えないと 30 手で 420 m に届かない。
- 中心と幅は、置く所の道で車が走る向きの車線そのもの（travelHalf: その向きの車線数 × その向きの車線幅）から決める。中心はその車線の内側の端（対面通行なら中心線、中央分離帯があれば分離帯の縁、一方通行なら車道の右端）、幅は左の縁石まで（最小 CHECKPOINT_ROUTE.minHalf）を halfWidth とする。Web は Segment が両方向で同じ車線数で分離帯も無いので、軸を中心に車道の半分を取る。Mac の道は前後で車線数が違う（OSM の車線ヒント、2+1 など）ことと分離帯があることがあり、Web と同じ半分を取ると、1 車線側では看板・赤色灯・最初のコーンが車道の端より 1.2〜1.5 m 外（歩道）に、2 車線側では看板と赤色灯が左車線の中（縁石から約 2.3 m）に立っていた（レビューの指摘。式で確かめ、drive-tests の 2+1 車線の道で落ちることも確かめた）。資材の位置は CheckpointSite::pieces（CHECKPOINT_LAYOUT: コーン 5 本のテーパー、コーン 2 本とバー、看板、赤色灯 2 基）、警察官（officer）、パトカー（carSpot・carYaw）、区域（contains）。高さは置いたときに 1 回だけ Game::footHeight で読む。
- 車線をふさぐパトカーは、SPOT_CLEAR_M 以内に他の車・自車・駐車中の自車が無ければ、B3 の addCar で置く本物の巡回車（Kind::patrol、ticketing で held、managed、追跡の unitIds）。当たれば B4 の体当たりの判定が掛かり、追跡の最寄りの距離にも入る（Web と同じ）。終わり方は Web と違う: Web は release・giveUp から cruise で走り出すが、Mac の横向きに置いた車は経路を引けない。逃げ切り（end=escaped）でも停止の終わり（stop_end の約 0.2 秒後）でも、自車の視界の外なら `police_off_duty reason=no_route`（置いた位置のまま）を出して消え、視界の内なら Police.cpp の規則どおり横向きのまま残り、BLOCKED_GIVE_UP の後に引き直す（目の前では消えない）。レビューで同梱道路の段階 3 から観測した（unitId 160、x=112.4・z=−118.5）。police-chase.jsonl でも、停止の終わり（stop-over）に検問のパトカー（unitId 155）が置いた位置（x=112.4・z=−118.5）で `police_off_duty reason=no_route` を出した。走り去らせるには、手放す前に車を車線の向きへ直してから経路を引く必要がある（未対応）。
- 区域で止まると Escalation の atCheckpoint で checkpoint で終わる。警察官へ向かって AT_OFFICER の速さ・向き・距離で走ると公務執行妨害を 1 回（checkOfficer、追跡ごと）。
- 片付け: 逃げ切り（finish の escaped）、停止の終わり（endStop）、Police::clear。ワールド座標で持つので changeCity をまたいで残る。
- 無線 radio.heli と radio.checkpoint、字幕 notify.heli と notify.checkpoint（Mac の字幕は 1 行なので 2 つを「　」でつなぐ）、ログ `pursuit_checkpoint`（`aheadM`・`durationUs`、置けたパトカーの `unitId`）を `pursuit_stage:3` の前に出す。TV の速報と Y の投稿は無い（Mac に無い）。

### 見た目（Frame の props・heli・spotlight、Assets.cpp、Drive.metal）

- Frame に `props`（検問のコーン・バー・看板・赤色灯: model・matrix・tint・lights）、`heli`（機体の行列・ローターの角度・サーチライトの向き先・灯）、`spotlight` を足した。リプレイの輪は Frame を写すので、ヘリと検問もリプレイに映る。
- モデルは Import::bare でノードを自分の位置・回転なしに読み（Web の put はクローンの position と rotation を置き換える）、ノードの位置は Materials::pivots に残す（ローターとサーチライトはそこを軸に回す）。検問の看板の面（SignFace）は GuideArt.cpp の paintCheckpointSign（CoreText、HiraginoSans-W9 で「検問中」を縦に 1 字ずつ、白地と赤の枠）を 512 px の層にして貼る。案内標識の頁（firstGuide）より前に足す。面の種類は Matte（自分では光らない）。最初は案内標識と同じ Sign にしていて、夜に反射材のように光ってにじんでいた。Web の看板は map と roughness だけの MeshStandardMaterial で emissive を持たない。
- 灯は Surface に PropLampX・Y・Z・W を足し（Drive.metal の enum の末尾、既存の番号は変えない）、頂点の色を glb の emissiveFactor にして、インスタンスの lights の x〜w で光らせる（ヘリは衝突防止灯 x・ストロボ y・航法灯 z・サーチライトのレンズ w、検問は赤色灯と誘導灯が x）。Web は材質ごとに emissiveIntensity を変えるが、Mac の 1 体の 4 種の灯を別々に光らせるには Object の lights の 4 成分を使うしかない。
- 警察官（police.glb）は一枚皮の体（Upper・UpperSummer・Lower）を第 2 UV の関節と割合で曲げる（body.ts）。計画は「UpperArm・Forearm などのノードを回す」としていたが、今の police.glb にその部品は無い。Object は 96 バイトで関節の行を載せられないので、読み込み時に CPU で body.ts と同じ式（関節ごとの上と自分の回転を割合で混ぜて回す）で曲げ、立ち姿（STANDING）と誘導灯の振り（BATON_WAVE）の wavePoses（32）通りを焼いておき、毎フレームは振りの位相に近い 1 つを描く。誘導灯は同じ位相の前腕の枠に BATON_GRIP で持たせるので、手から離れない。服装は police.glb の scene extras の variants（BASE_FOOT と各服装の表示ノード）と colors（夏服のシャツとズボン、交通整理以外の素手）で、服装ごとに色を焼いたモデルを作る（officer-traffic・officer-summer）。地域の服装と白バイ隊員は B7 で足す。Import の人の材質名の上書き（Shirt を Clothing にするなど）は police.glb と police_rider.glb には掛けない。
- 服装は dressFor(月, 交通整理)。月は Game::moment() の日付から取る。計画は「API は 4 月に固定し police の month で変える」としていたが、API の日付はもともと固定（2026-06-15、夏服）で configure の date で変えられるので、別の値は足さなかった（police-chase.jsonl は date を 4 月にして交通整理を確かめる）。

### ローター音（Game::rotor、Sound.cpp）

- SirenVoice に rotor（ROTOR_TONE_HZ の一定の矩形波を SIREN_CUTOFF_HZ.rotor の低域通過）を足し、Sound.cpp が 1 声鳴らす。音量は PLACE.siren・LEVEL.siren（Web は同じ声の仕組みを使う）、距離は 3 次元、ドップラーとパンはサイレンと同じ。耳では確かめていない。

### API

- `state.police.heli` = { state, at（x・z・lat・lon か null）, toStationM, heightM, sees }、`state.police.checkpoint` = { x, z, views（capture の view にそのまま渡せる approach と board）, aheadM, halfWidthM, pieces, unitId, officer { x, z, dress }, inside } か null、`state.police.audio.rotorM`。

### Web と違う所と理由

| 所                       | Web                                                           | Mac                                                                                                                     | 理由                                       |
| ------------------------ | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| ヘリの見通し             | 物理の固定コライダーへの光線 1 本（地形・建物・ランドマーク） | 壁の線分に 2 m おきの点（半径 1 m）、屋根と上の高架。電柱・柱・路肩の物・橋脚も遮り、車の真上以外の床版と地形は遮らない | Mac に物理の世界が無い                     |
| 検問の幅                 | 軸を中心に車道の半分                                          | 走る向きの車線そのもの（中心線・分離帯の縁から左の縁石まで）                                                            | Mac の道は前後で車線数が違い、分離帯もある |
| 横向きのパトカーの終わり | release・giveUp から走り出す                                  | 経路が引けず、視界の外で no_route で離脱する                                                                            | 横向きの車から経路を引けない（未対応）     |
| サーチライト             | 加算合成の円錐と路面の円盤                                    | 車の SPOT_RADIUS 上の 1 灯（光だまりだけ）                                                                              | 加算のパスが無い                           |
| 行き止まり               | 来た道を引き返して車の後ろに置く                              | 置かない                                                                                                                | 検問が車の後ろに立つのは意図に合わない     |
| 道のたどり方             | Segment                                                       | Graph の chain（同じ意味）                                                                                              | Road は曲がり角で切れている                |
| 警察官の体               | シェーダーで関節ごとに曲げる                                  | 読み込み時に 32 通りを焼く（約 16 コマ/秒）                                                                             | Object に関節の行が載らない                |
| 服装の月                 | 実際の日付（tokyoDate）                                       | Game::moment()（デスクトップは起動日、API は固定日）                                                                    | Mac のゲームの日付がそれ                   |
| 字幕                     | notify.heli と notify.checkpoint を別々に                     | 1 行につなぐ                                                                                                            | Mac の字幕は 1 行                          |
| TV の速報・Y             | 出す                                                          | 出さない                                                                                                                | Mac に無い（⑤ ⑯ が口を用意してから結線）   |
| 灯の光らせ方             | 材質ごとの emissiveIntensity                                  | PropLampX〜W とインスタンスの lights                                                                                    | 1 体の 4 種の灯を別々に光らせる            |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- pursuitScene.ts: Heli の 40・400・30・800・8・250・0.18 → HELI_FLIGHT、尾部の × 5 → TAIL_ROTOR_RATIO、灯の 1000・120・3・1300・60・180・240・4・1.5・6 → HELI_LAMPS、Checkpoint の配置と区域と点滅の数 → CHECKPOINT_LAYOUT、誘導灯の振り → BATON_WAVE、手の位置 → BATON_GRIP、看板の絵 → SIGN_ART・SIGN_INK・SIGN_WORDS
- pursuitDirector.ts: 見通しの 500 → HELI_SIGHT_MS、setCheckpoint の 15・40・4・30・20・8・2.5 → CHECKPOINT_ROUTE
- officer.ts: 夏服の 6〜9 月 → SUMMER_MONTHS、human.ts の立ち姿の 0.03・−0.03・−0.12 → STANDING、spatialAudio.ts のローターの 23 → ROTOR_TONE_HZ、main.ts の night の 0.35 → PURSUIT_NIGHT_FACTOR、lineOfSight の 0.6・3・2.5 → SIGHT_LINE
- PursuitRules.cmake は human.ts の PIVOTS・officer.ts の BASE_FOOT と BODIES も読み、`baton.rotation.set(Math.PI, 0, 0)` と `f.setValueAtTime(ROTOR_TONE_HZ, t)` の形が変われば止まる。
- body.ts の JOINTS と PARENT も読み（BODY_JOINTS・BODY_PARENT）、PursuitScene の関節の数と親子はそこから取る（Joint の名前の数と、肘は肩・膝は腰・足首は膝からという並びは static_assert で突き合わせる）。BodyPose の関節の並び（`[...arms, ...forearms, ...legs, ...shins, ...feet]`）、頂点の回し方（`normalize(mix(上, 自分, 割合))`）、曲げる中心（作った位置から今の位置へ）の形が変われば止まる。並びを入れ替えた・mix の順を入れ替えた・PARENT を 1 つ減らした body.ts で止まり、改行を入れただけでは止まらないことを cmake -P で確かめた。
- tsc --noEmit と vitest（pursuit・pursuitDirector・officer・spatialAudio）が通ることを確かめた。

### 確かめたこと

- native/tests/PursuitScene.cpp（drive-tests）: Heli は止まった車でも 50 km/h でも 30 秒以内に orbit、leave で out になり消える、呼ばれなければ off のまま。灯の点滅。CheckpointSite の資材の数と向き、区域の端、赤色灯の点滅、dressFor（4 月は交通整理、7 月は夏服）。body の曲げ（元の姿勢では動かない、前腕の頂点は前腕の枠に乗る、誘導灯は BATON_GRIP、振ると手が上がる、wavePose が 1 周期で回る）。十字路の街で検問が 220〜420 m 先のまっすぐな道に置かれ、パトカーは追跡の unitIds の ticketing の車、`pursuit_checkpoint` は 1 回、ヘリは in、無線に 2 件。行き止まり・高架の上では置かない、まっすぐが通行止めなら曲がる道に、幅 4 m 未満の道と逆向きの一方通行は選ばない、パトカーの場所に車があれば置かない、服装は日付の月。区域で止まると checkpoint、ヘリは out、停止の後に検問が片付く。警察官に速く近く向かうと公務執行妨害が 1 件だけ、遅いか離れていれば無し。ゲームの中でヘリが 30 秒以内に orbit、遮るものが無ければ見える、追従カメラから 15 度以下、frame に入る、逃げ切りでヘリは out・検問は片付き、やがて消える。全車が LOST_M の外で止まっていても、ヘリが見ていれば ESCAPE_HOLD_S[3] を過ぎても逃げ切りにならず、壁があると見えずに escaped になる。モデル（ヘリ 4 部品・検問 5 部品・軸・服装 2 種と振り 32 通り）。
- レビュー対応で足した検査（drive-tests。`drive-tests <Resources> --check-stage-three` で段階 3 だけ回せる）: 2+1 車線の道を 2 車線側・1 車線側（道を逆向きに描いた場合も）、中央分離帯のある道、一方通行で、看板・赤色灯・最初のコーンが走る側の左の縁石から CHECKPOINT_LAYOUT の距離に立ち、どの資材も警察官もパトカーも走る側の車道（Road::laneOffset ± 車線の半分）の内にある。段階 3 の frame に資材がコーン 7・バー 1・看板 1・赤色灯 2 だけ出て赤色灯の lights.x が checkpointLamp、警察官が officer-<服装> で wave 0〜31・glow が batonLight、objectsFor が警察官と振りの上半身・誘導灯（光る）・資材・ヘリの 4 部品を出す。夜の orbit だけでサーチライトのレンズと向き先と光だまり（lastSeen の SPOT_RADIUS 上）が立ち、昼と in では立たない。ヘリと検問の灯の材質が PropLampX〜W、看板の面が層の絵を持ち光らない。ローターは約 23 Hz の一定の音（2 秒の零交差）で、ドップラーで上がる。Police::rotor は段階 3 の前と飛び去った後は無く、居る間は 3 次元の距離と sirenGain。終わった後は何も描かず鳴らさない。資材の push_back・光だまり・propLampOf・rotor・SirenVoice の rotor・誘導灯の glow・幅の式を 1 つずつ壊すと、それぞれの検査が落ちることを確かめた。
- ctest police-chase-api に police-chase.jsonl を足した: 夜・4 月で段階 3、ヘリ in、検問 aheadM 220〜440・交通整理、無線の列 2 以上、until で orbit（約 12 秒）、heightM 70〜90、rotorM、end=checkpoint で lastEnd checkpoint・ヘリ out・停止の pursuitEnd checkpoint、停止の後に検問が null。ログの順（pursuit_stage:2 → pursuit_checkpoint → pursuit_stage:3 → pursuit_end:checkpoint → 停止）と再生で全要求の state が一致する。
- 撮影（Metal、丸の内二丁目の同梱道路、昼と夜）: 検問のコーンのテーパー・バー・看板（「検問中」が正しい向き）・赤色灯・夏服の警察官が誘導灯を右手で振る・横向きのパトカー（灯が点く）。夜は赤色灯と誘導灯が赤く光る。ヘリは機体・ローター・灯が描かれ（上空からの視点）、追従カメラの上端近くに小さく映る。夜は車の位置の路面に光だまり。画像に実在の標章・組織名は無い（パトカーの「PATROL」はモデル自身の文字）。
- レビュー対応の撮影（Metal、同梱道路、4 月、out/drive --api で state.police.heli.at の南東 40 m・12 m 上から）: 昼も夜も機体・5 枚の主ローター・尾部ローター・前傾が描かれる。夜の orbit で車の 18 m 南・30 m 上から撮ると車のまわりに光だまりがあり、end=escaped の 1 秒後の同じ視点では消える（車のまわりの 600 × 300 px の平均輝度 0.368 → 0.306）。夜の看板（checkpoint.views.board）は白地が周りの路面と同じように暗く、Sign のときのにじみは無い。

## B7: 路肩の停止（案内・止め方の判定・歩いて来る警察官と 3 カット・窓口の会話・切符）

Web の pursuitDirector.ts の updateGuide・updateStop・showStep・lineParams・choose・resume・dispose・doorOf・leaveStop・endStop と、pursuitScene.ts の StopOfficer・placeCamera・showGuide・showDialogue・choosePrimary を、新しい native/src/PoliceStop.cpp に Police のメンバー関数として移した。停止の始まり（beginStop）は PoliceChase.cpp のまま、B4 の仮の処理（3.2 秒後に字幕で検挙）をこの場面に置き換えた。ログの stop_begin・stop_ticket・stop_end の形は変えていない。

### 場面の進み方（Police::Stop）

- 始まり: B4 と同じく最寄りの車を後ろの空いた位置へ置き、他の車は hold。dialogueSteps（処分・映像の有無・無免許）を決め、カットは patrol。
- 0〜SHOT_PATROL_S: パトカーのカット。その後、警察官（白バイなら隊員）が DOOR（車は右 1.3 m・前 0.3 m、白バイは右 0.9 m）から WINDOW_AT（自車の右 1.55 m・前 0.35 m）まで OFFICER_WALK_SPEED で歩き、カットは walk。着いたら（WALK_THERE_M）窓を向いて立ち（Web の p.yaw + π/2）、カットは window にして会話を始める。巡回車の officerOut を立て、質量（TrafficContacts.cpp）を車は 1 人、白バイは 0 人にする（policePatrol.ts setOfficerOut）。
- 会話: showStep が今の段の文（knock は逃げた後 stop.line.knockFled、licence は pullOverRemark を前に付ける、dispose の赤切符は逃げた後 stop.line.redFled、farewell は丁寧なら stop.line.farewellKind）を読み上げの列に入れ、Stop の speaker・line に置く。lineParams の {list}・{place}・{charges} は B4 と同じ。choose は afterChoice で進め、「納得できません」は異議の段を 1 回だけ挟む。
- 処分: 青切符と赤切符は Game::issueTicket（② の交通切符、受け取るまで閉じない、検挙者 patrol）を開き、Game::closeTicket が停止の span の下で全記録を cite してから Police::ticketTaken を呼ぶ（Web の openTicket の onAccept）。そこで stop_ticket。青切符は見送りへ、赤切符は停止を終える。任意同行と逮捕はその場で cite して stop_ticket、停止を終える（物語は B8）。
- 見送り: 見送りの文から FAREWELL_WAIT_S 答えが無ければ進む。警察官はドアへ歩いて戻り、着くか FAREWELL_GIVE_UP_S を過ぎたら終わる。FAREWELL_SHOT_S でカットを外す。終わりに警察官（Stop の中に持つので停止と一緒に消える）・関わった車の leaving・ハザード・検問を片付ける。
- 追跡と停止は同時に持たない。重なったら追跡を捨てて `pursuit_overlap`（warn、`stop`）を出す（Web と同じ守り。finish が追跡を消してから停止を始め、停止中の startPursuit は加わるだけなので、ふつうは起きない）。停止中の新しい違反は事件に加わり、追跡は始まらない（B4 から）。
- 止まった場所の計測（main.ts stopSite）は Police::stopSite として公開し、案内・判定・API・検査が同じものを使う。

### 案内（Police::guide、pursuitDirector.ts updateGuide）

- 違反のスタンプ（斜めの赤い印）は案内のパネルの上に重なることがある（現認の直後の数秒）。style.css を読んだ限り、Web も #stamps（position: fixed、z-index 40、画面の中央）が #stop-guide（HUD の中の .panel。z-index の指定は無い）の上に重なり得る（Web の画面では確かめていない）。Web と同じ重ね順のまま。
- 警察を消したとき（Police::clear: API の configure police=false と police clear、日の替わり）も案内を消す（Web は追跡を捨てる所で showGuide(null)）。切符の画面が開いていればそれは残り、受け取ると巡回車の検挙になる（渡された後なので）。
- 追跡の毎更新で guideSteps を作る: 左ウインカーが GUIDE_SIGNALLING_MS 以内（Game::indicatorSeen）、縁石まで KERB_GAP_M 以内、交差点・横断歩道・駐停車禁止でない、GUIDE_STOPPED_KMH 未満、ハザード。簡単操作が無いので easy は常に false で、ウインカーとハザードの項目にキー（keyCap）を添える（stop.guide.key）。finish で消す。
- 画面は #stop-guide の幅・文字の大きさ・済んだ項目の緑を style.css から、✓ と ○ を showGuide から読む。置く高さは Web の top（190 px）と、Mac の通知と追跡チップの下の大きい方（B6 でチップを通知の下へ動かしたため）。

### カット（Police::shotCamera、pursuitScene.ts placeCamera）

- Web の local(x, y, z) は車体の quaternion と位置（地面から CAR_RIDE_HEIGHT 上）なので、Mac は Pose::body()（rideHeight と傾き込み）に同じ x・y・z を掛ける（Web と Mac のモデルの +X は同じく車の左）。パトカーのカットは巡回車の体の位置（地面 + rideHeight）+ aimUp、歩きと窓は警察官の足元（Police::officerHeight）+ aimUp・headUp を見る。数は SHOT_PATROL・SHOT_WALK・SHOT_WINDOW。
- 警察官の足元（Police::officerHeight、描画と同じ関数）: 地上の街路と街路の橋では Game::footHeight（地形・歩道・街路の橋）。自車が地形と別の高さの道（床版の Game::deck、アンダーパスの Game::underpass、形が切り通し・トンネルの道）に居るなら、自車の層（Driver::layer）と高さで引いた道（City::supportingRoad）の舗装の上、その道から外れた所なら自車の高さ。Web の groundAt（main.ts の groundY を nearY なしで呼ぶ）は地形と街路の橋しか見ないので、高架の上で止めると警察官が床版の約 9 m 下に立ち、歩きと窓のカットが路面だけを写した（B7 のレビューが保存済みタイルの麻布付近の都心環状線で再現した。窓のカットの注視点が床版より 3.3 m 下）。2 回目のレビューで、床版だけを見ていた直し方では、アンダーパス（芝公園、underpass.jsonl の地点）で警察官が自車の路面より約 4.5 m 上（掘割の上の地表）に浮き、窓のカットが空を写すことが分かったので、掘割とトンネルにも広げた。Web には掘割の構造物が無く、車も警察官も同じ描画の地面に乗るので、掘割の崩れは Mac だけのもの。
- 停止の後ろに付くパトカー（Police::beginStop、pursuitDirector.ts placeAt）も、自車の層と高さで引いた道（Graph::locate の preferGround なし、Game::environmentUpdate と同じ引き方）に置く。地上を先に選ぶ引き方のままだと、街路の上を走る都市高速では 10 m 以内の下の街路が選ばれ、パトカーが床版の下に置かれてパトカーのカット（最初の 3.2 秒）が路面だけを写した（2 回目のレビューが同じ地点で再現した。注視点が自車より約 8.6 m 下）。Web の placeAt も groundAt（地形）なので、コードの上では同じ崩れに見える（ブラウザでは未確認）。API の `police` の `spawn`（Police::placeNear）も同じく自車の層の道に置き、巡回の経路（Graph::follow）もその道の層から始める。
- 停止の後に放した巡回車（Police::endStop → release、leaving）: 次の更新で巡回先の道（地上の街路だけ）へ経路を引く。床版の上からは届かないことがある（都心環状線では出口が CRUISE.farM の外や読み込んだ道の外）。そのとき、車の居る道の層（Police::layerUnder、高さの近い道を引く）が 0 でなければ、その道を followM（450 m）先まで走る経路を入れる（Police::driveAlong、placeNear と同じ Graph::follow。通り抜けの道が無い端では向きの合う道へ）。ログは planned false の police_route の後に、`followed: true` の police_route。それも引けない（道の端）ときは、leaving の間は消えずにその場に残り、LINGER か OFF_DUTY_M で視界の外から去る。以前は経路が無いまま mayGo（自車の後ろ）になり、stop_end の次の更新で police_off_duty の no_route で自車の 7.5 m 後ろから消えていた（3 回目のレビューが保存済みタイルの都心環状線で再現）。4 回目のレビューの後は planTo も車の居る道の層（layerUnder）から引く（地上の車は 0 のまま）が、届かないのは地上の目的地の方なので、この分岐は残る。
- 追跡する巡回車の経路（Police::chaseTo）は、車の居る道の層から、自車の道の層（追跡の lastSeen と一緒に覚えた Driver::layer、Unit::targetLayer。覆面の静かな尾行の間は目標がまだ無いので Traffic::Player::layer）の目的地へ引く（RouteGoal::onLevel。1 なら onDeck）。以前は層 0・onDeck なしの地上の目的地へ引いていた。Graph::plan は目的地と層の違う道に 30 m を足すので（offLevel）、床版の上の車は床版のどの道も目的地へ近づかないとみなし、自車から約 31 m 以内では経路が空になった。経路の空いた車は交通が動かさない（Traffic::tick は経路の無い車を飛ばす）のに speed は直前の値のまま残り、updateChase の standing が偽のままなので「道の届く限り近い」の救済（asNearAsRoadsGo）も効かなかった。4 回目のレビューが保存済みタイルの都心環状線で再現した: 停止を答え終えて放した巡回車が付いて来る中で信号無視を現認させ、22 m より先（25.2 m）で止まると、巡回車は 29.6 km/h のまま固まり、180 秒たっても追跡が終わらず、復帰とタイトルへが断られた（抜けるには走り出すしかなく、逃走で赤切符）。以前ここに書いた「長さ 0 になることがあるが停止には差し支えなかった」は誤りだった。直し方は 3 つ。(1) 目的地の層を渡す。Graph::plan の offLevel は onDeck でなければ「道の層 ≠ 目的地の layer」で見る（layer の既定は 0 なので、ほかの呼び出しは前と同じ）。アンダーパスも層 0 の目的地では掘割の道すべてに 30 m が足されて同じことになるので、onDeck だけでなく layer を持たせた。層を渡すのは、巡回車が自車と同じ層に居るとき（床版の車 → 床版、アンダーパスの車 → アンダーパス）だけにした。層の違う車は前と同じ地上の目的地（RouteGoal(goal)）で引く。5 回目のレビューで、床版の上の自車を追う地上の応援は、どの道も目的地の層に無い（どれも near にならない）ので Graph::plan の探索が早く終わらず、読み込んだ道を全部たどって 1 回 18〜69 ms かかっていた（引く経路は地上の、自車に平面で近い所までで、前と同じ長さ）ことが分かったため。地上の応援はランプで床版へ上がらず、B7 より前と同じく床版の下の地上へ寄る。(2) それでも経路が空で、車が地上でない道（layerUnder ≠ 0）に居て、自車が巡回車の進行方向の前に居るときは、自分の道を自車の方へ走る（driveAlong の向きは自車への向き）。引いた道の最初の道が巡回車の下の道（同じ層・高さ 1.6 m 以内・幅の中。Police::startsUnder）でなければ走らず (3) へ進む。5 回目のレビューで、この 2 つの条件が無いと、自車が後ろに居る一方通行の床版では自分の道が向きの合う候補から外れ、follow（routeStart）が 45 m 以内の向きの合う別の道（都心環状線では反対向きの床版、6〜7 m 横で約 7 m 上）を取って、巡回車がその場で向きを変えて宙に浮き、上の床版へ上がっていたことが分かった（保存済みタイルで自車の 24 m 前に置いて現認させた。police_route は followed の 12.4 m）。edge の一致で見なかったのは、道の継ぎ目で locate と follow が隣の片を取ることがあり、誤って「道が無い」とすると遠くで止まったままになるため。自車がその道の横 Route::arrivalRadius 以内に居るときだけ、自車の手前 STOP_GAP_M / 2 で終わる長さに引き直す（450 m のままだと別の車線で止まった自車を追い越して STOP_GAP_M の外へ走り去る）。その長さが 0 より長ければ走る。最初の版は CRUISE_ARRIVED_M より長いときだけ走らせていたので、自車の 22〜31 m 後ろの車は走らず、(3) の救済でしか停止に入らなかった（下の「確かめたこと」の壊す検査で分かった）。ログは police_route の `followed: true`。(3) 経路が無いままなら speed を 0 にする（動きで standing を見る形は採らなかった。speed はサイレン・灯・API の speedKmh も読み、動かない車は走っていない）。
- 画角は Mac のカメラの既定（Core.hpp の cameraFov、56°）のまま。Web は追従カメラの 62°（camera.ts、止まった車で落ち着く値）のままカットを撮るので、Web より縦に約 11% 狭い。Mac の追従カメラ自体が 56° で速度による広がりも無く（遠景の街並みの選び方もこの画角で決めている）、カットだけ 62° にすると停止の前後で画角が跳ぶため。
- Game::view の視点の分岐の前で差し替え、cockpit を切り、自車を外から描き、yawRate を 0 にする（カットごとに切り替わり、パトカーのカットのゆっくりした後退だけで回らないので、ぶれを掛けない）。交通切符を開いている間も同じカット。
- パトカーのカットの後退は停止の t（ゲームの秒）で進める。Web は performance.now() だが、Mac は一時停止で止まり、再生（--replay）でも同じ絵になる。

### 窓口の会話の画面と操作

- #stop-dialogue の下端・幅・画面の端からの余白（calc(100vw - 32px)）と kind・stern の枠の色、.stop-speaker の文字の大きさ、.stop-line の上下の余白と行の高さ、.stop-shot の幅・角・下の余白、.stop-choices の間隔を style.css から読み、話者・文（折り返し）・違反の説明の段の写真・答えのボタンを描く。パネルの内側の余白（上下 8・左右 12）と角（12）は案内と同じく .panel から読む（3 回目のレビューまでは Mac の 14 と 12 の直書きだった）。文の大きさ（16）とボタンの高さ（38）は Mac の値（Web は本文の文字とボタン一般の規則で決まり、追跡の規則に値が無い）。
- 違反の説明の段（offence）では、事件の記録のうち写真（Ticket::snapshot、② の記録の写真）のある最初の 1 件を文と答えの間に .stop-shot の幅で描く（Police::offenceShot、Web の showStep の snapshot）。写真の形は写真のまま。API とスモークテストは写真を撮らない（snapshot は常に false）ので、API の停止では出ない。先頭のボタンに showDialogue の「（Enter）」を付ける（PursuitRules.cmake が TS から読む）。ボタンは Action::Choose（引数は答えの番号）。Enter（Accept）は Screen::Road で歩いていなければ Police::primary（choosePrimary）。
- API: `action` の `choose`（`index`）。会話が出ていなければ（道路の画面でない間も。一時停止中は会話が待つ）`no_dialogue`、無い番号は `unknown_choice`。デスクトップでもボタンは道路の画面にしか出ず、一時停止中の Enter は戻るになるので、Game::action の Choose も道路の画面でだけ受ける。state.police.pursuit.guide と state.police.stop の phase・shot・step・speaker・line・choices・tone・waiting・verdict・officer を足した。計画の `end` と `t` は、既存の `pursuitEnd` と `elapsedS`（今の検査と再生の比較が読む）のまま残した。

### 窓口のリプレイ（統括の決め: ③ に含める）

- 停止を始めたとき、事件の記録のどれかの瞬間が録画の輪（24 秒）に残っていれば dialogueSteps の hasClip を立て、違反の説明の段に「そのときの映像を見る」を出す。選ぶとその記録の瞬間から Screen::Replay を開き（Game::showReplayOf。違反の記録の「リプレイで見る」と同じ）、戻る（Back）で道路へ戻った次の更新で次の段へ進む（Web の resume）。開くときに瞬間が輪から外れていれば、すぐ次の段へ。
- 停止の間は録画を止める（Game::tick）。Mac の輪は 24 秒しか持たず、停止の場面（パトカーのカットと歩きだけで約 9 秒）を録るとその瞬間が押し出されるため。Web は 5 分の録画と違反ごとのクリップを持つ。停止の場面そのものはリプレイに残らない。

### 警察官の姿（Assets.cpp、PursuitScene.cpp）

- 地域の服装（officer-patrol）と白バイ隊員（police_rider.glb の BASE_RIDER、officer-rider、officer.ts と同じく服装の色替えをしない）を足した。夏服は検問と共用。服装は dressFor(月, false)。
- 停止の警察官のために、停止で着る服装（地域・夏服・白バイ隊員）だけ、固い部品だけ（`-rigid`）、上半身の立ち姿と切符を書く姿（`-upper-stand`・`-upper-write`、AT_WINDOW の腕）、歩きの 16 通り（`-walk-<n>`、上下の体を同じ姿勢で焼く）を読み込み時に焼く（交通整理の服は検問だけが着るので焼かない）。所要時間はログ `pursuit_models_baked`（段階 3 で足したモデルの数 `models` と `durationUs`）に出す（models_ready は件数だけを出す）。2 回の撮影の走行（M2 Max、ほかの worktree のビルドと同時）で 134 個に 210 ms と 324 ms だった（検問の資材とヘリの部品を含む段階 3 全体）。窓では体ごと AT_WINDOW.lean だけ前へ傾ける（Web の body.rotation.x、足元を軸）。切符を書く姿は処分の段の間。
- 歩きの姿勢は Mac の歩行者と同じ振り（脚の振りの角 walkSwing、1 m あたりの位相 walkPhasePerMetre、腕は脚の walkArmShare 倍で逆向き。Geometry.hpp に名前を付け、TrafficContacts.cpp と Assets.cpp の歩行者もそれを使う）。Web は animateHuman の歩容（gait.ts: 足が地面に着いたまま腰と膝が付いて行く IK）。Mac の歩行者はまだその歩容を持たず、警察官だけ別の歩き方にすると並んだときに目立つため。歩容を移すときは歩行者と一緒に変える。

### Web と違う所と理由

| 所                             | Web                                                                            | Mac                                                                                                                                                                                                                             | 理由                                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 歩く姿                         | animateHuman と gait.ts の歩容                                                 | 歩行者と同じ振りを 16 通り焼く                                                                                                                                                                                                  | Mac の歩行者に歩容が無い。警察官だけ変えない                                                                                                                |
| 停止の間の録画                 | 5 分を録り続け、違反ごとのクリップ                                             | 停止の間は録らない                                                                                                                                                                                                              | 24 秒の輪から違反の瞬間が押し出され、窓口の映像が見られなくなる                                                                                             |
| カットの時計                   | performance.now()                                                              | 停止の t（ゲームの秒）                                                                                                                                                                                                          | 一時停止で止まり、再生で同じになる                                                                                                                          |
| 警察官の声                     | 警察官の位置から聞こえる声                                                     | 読み上げの列に音量 1 で                                                                                                                                                                                                         | Mac の読み上げに位置が無い（拡声器は B4 の距離の減衰のまま）                                                                                                |
| 白バイの乗車姿                 | 隊員が降りてもバイクのモデルに乗ったまま                                       | 同じ（降りた隊員と 2 人に見える）                                                                                                                                                                                               | Web と同じにした（下の「確かめたこと」）。直すなら police_shirobai.glb の Rider を外す別の作業                                                              |
| 高架の上の警察官の高さ         | 地形と街路の橋だけを見る（コードを読んだ限り）                                 | 自車が床版・掘割・トンネルなら、自車の層の道の舗装の上                                                                                                                                                                          | 床版の下に立ち、掘割では地表に浮いて、カットが路面や空しか写さない（上の「カット」）                                                                        |
| 停止のパトカーの置き場所       | placeAt は地形の高さ（コードを読んだ限り）                                     | 自車の層と高さで引いた道の上                                                                                                                                                                                                    | 街路の上の都市高速では下の街路に置かれ、パトカーのカットに写らない（上の「カット」）                                                                        |
| 窓口の「そのときの映像を見る」 | 記録の CLIP_BEFORE_MS（5 秒）前から、記録 + CLIP_AFTER_MS で自動で閉じて会話へ | 違反の記録の「リプレイで見る」と同じく REPLAY_LEAD_MS（6 秒）前から、輪の終わりで先頭へ戻り、戻る（Back）で会話へ                                                                                                               | Mac のリプレイの画面は ② の 1 つだけで、自動で閉じる口が無い。足すなら Game に状態を足さず Police::Stop に持たせる（Game は clang-tidy の詰め物の上限の際） |
| 通行人の投稿（stopPost）       | 停止の場面を通行人が Y に投稿する                                              | 結線していない                                                                                                                                                                                                                  | Mac に Y が無い（⑯ が口を用意してから ③ が結線する、統括の決め）                                                                                            |
| 放した巡回車（地上でない道）   | 巡回先の道へ cruise（Web の巡回車は地形の上に居る）                            | 巡回先の地上の道へ引けなければ、自分の道を 450 m 先まで走る（police_route の followed）                                                                                                                                         | 床版の上から地上の道へ届かず、no_route で自車のすぐ後ろから消えた（上の「カット」）                                                                         |
| 追跡車の経路の層               | AutoDriver.plan の target は高さを含む Vector3（自車の位置）                   | 車の居る道の層から、同じ層なら自車の道の層（Unit::targetLayer）の目的地へ、層が違えば前と同じ地上の目的地へ。引けなければ地上でない道では、自車が前に居て自分の道で始まるときだけ自分の道を自車の手前まで、それも無ければ止まる | 層 0 の地上の目的地へ引くと、床版とアンダーパスの上の車が自車の 31 m 以内で経路を引けず、古い速さのまま固まって追跡が終わらなかった（上の「カット」）       |
| 違反の説明の {place}           | 記録の場所を「（」で切った区と町                                               | 記録の場所（町名 + 道路名、② の recordPlace）をそのまま                                                                                                                                                                         | Mac の記録に町だけの欄が無い。空白で切ると、道路名の中の空白（「都市高速 都心環状線」）と町名の空白を区別できない                                           |
| 案内の行の高さ                 | ブラウザの normal                                                              | 文字の大きさの 1.5 倍                                                                                                                                                                                                           | CSS の規則に値が無い。余白・角・見出しの下は .panel と #stop-guide header から読む                                                                          |
| カットの画角                   | 追従カメラの 62°                                                               | Mac のカメラの既定の 56°                                                                                                                                                                                                        | Mac の追従カメラが 56° で、カットだけ変えると停止の前後で跳ぶ                                                                                               |
| 案内の置き場所                 | top 190 px                                                                     | 190 px と通知・追跡チップの下の大きい方                                                                                                                                                                                         | Mac は通知とチップがそこにある                                                                                                                              |
| 簡単操作                       | 自動のウインカー・ハザードと「（自動）」                                       | 無い（常にキーを示す）                                                                                                                                                                                                          | Mac に操作補助の設定が無い                                                                                                                                  |
| API の停止の状態               | （計画は end・t）                                                              | pursuitEnd・elapsedS のまま                                                                                                                                                                                                     | 既存の台本と再生の比較が読む                                                                                                                                |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- pursuitDirector.ts: 窓の位置の −1.55・0.35 → WINDOW_AT、見送りの 1.2・9 → FAREWELL_SHOT_S・FAREWELL_GIVE_UP_S、案内の 1500・1 → GUIDE_SIGNALLING_MS・GUIDE_STOPPED_KMH、案内の縁石の 1.2 → trafficStop.ts の KERB_GAP_M（同じ値）
- pursuitScene.ts: カットの数 → SHOT_PATROL・SHOT_WALK・SHOT_WINDOW、窓での傾きと切符を書く腕 → AT_WINDOW、歩き終わりの 0.01 → WALK_THERE_M、StopOfficer の 1.3 → trafficStop.ts の OFFICER_WALK_SPEED（同じ値）
- PursuitRules.cmake は pursuitDirector.ts の CHOICE_KEY が `<id>: "stop.choice.<id>"` の形で pursuit::Choice と同じ順に並ぶこと（Police::label の switch がそれに従う）、updateGuide の `site.kerbGap <= KERB_GAP_M`、StopOfficer の `dt * OFFICER_WALK_SPEED`、showDialogue の先頭の答えの「（Enter）」、showGuide の ✓・○、officer.ts の BASE_RIDER、style.css の #stop-guide と #stop-dialogue も読む。
- tsc --noEmit と vitest（pursuit・pursuitDirector・officer）が通ることを確かめた。

### 確かめたこと

- native/tests/Pursuit.cpp（drive-tests）の checkStopSite: 直線の縁石では何も立たず安全、車線の中ほどは縁石から遠い、片側 2 車線の内側は右の車線、T 字路の側端 + 5 m の内は交差点、横断歩道の手前と先は横断歩道、駐停車禁止の規制は駐停車禁止。
- checkStopScene（直線の検査道路）: SHOT_PATROL_S まではパトカーのカットで誰も降りず、その後に警察官が右のドアから歩き（officerOut）、窓（WINDOW_AT）に着くと window のカットとノック。3 つのカットの視点は自車の右（建物は見ない。Web の placeCamera も見ない）。パトカーのカットでは警察官を描かず、歩く間は歩きの姿勢で今の位置・自車の高さに、窓では立って AT_WINDOW.lean だけ傾け、切符を書く姿は処分の段だけ（frame().walkers のモデル名は服装か白バイ隊員から作る）。カットの間は運転席を描かない。先頭の答えだけで青切符は ノック → 免許証 → 説明 → 確認 → 処分 → 見送り の順、切符が開いている間は未検挙、受け取ると検挙で点数が付き、stop_ticket は 1 回。見送りに答えなければ FAREWELL_WAIT_S まで待ってから進み、FAREWELL_GIVE_UP_S 以内に終わり、巡回車は leaving、ハザードは消え、取締りは終わり、視点は運転者に戻る。「納得できません」で異議が 1 回、無い番号の答えは受けない。逃げた後は stop.line.knockFled・stop.remark.fled・stop.line.redFled で、赤切符を受け取ると見送りなしで終わる。停止中の違反は事件に加わり、追跡は始まらず、pursuit_overlap は出ない。B4 の検査（3.2 秒後に検挙を待っていたもの）は、answerStop（先頭の答えで最後まで答える）で同じことを確かめる形に直した。
- 誰も答えないノック: 3 分のあいだ停止は続き、巡回車は ticketing のまま後ろに居て、police_off_duty も police_route も出ず、逃げ切りの特定の待ちも進まない（drive-tests）。録画の最後の枠は停止の始まりより前で、3 分後でも説明の段の先頭は「そのときの映像を見る」、選ぶと Screen::Replay（録画を止める条件を外すとここで落ちることを確かめた）。写真のある記録は説明の段でだけ Police::offenceShot に出る。
- 床版（8 m の高さの直線の都市高速）の上の停止: 歩く警察官も窓の警察官も自車の高さ ±0.5 m に描かれ、歩きのカットはその警察官を狙う（officerHeight を footHeight に戻すと落ちることを確かめた）。保存済みタイルの麻布付近（expressway.jsonl の地点、y=15.3）で、歩きのカットの注視点 16.5、窓のカット 17.1（直す前は 11.95）、床版の上を歩く警察官と窓の横に立つ警察官が写ることを撮影で確かめた。
- 2 回目のレビューの後、検査の道を「同じ線の上に地上の街路と、8 m の床版または −6 m のアンダーパス」の 2 本にした（drive-tests）。どちらでも、停止の後ろのパトカーが自車の高さ ±0.5 m に置かれて 0.5 秒後もそこに居り、パトカーのカットの注視点がその体 + rideHeight + aimUp、歩く警察官と窓の警察官が自車の高さ ±0.5 m に描かれる。beginStop を地上を先に選ぶ引き方に戻すと床版の検査が、officerHeight を床版だけに戻すとアンダーパスの検査が落ちることを確かめた。保存済みタイルの都心環状線（y=15.3）でパトカーのカットの注視点は 16.9（直す前は 6.7）で、床版の上のパトカーが写る。芝公園のアンダーパス（y=5.9）で窓のカットの注視点は 7.7（直す前は 10.0）、歩きのカットは 6.9 で、掘割の底を歩く警察官と窓の横の警察官、後ろのパトカーが写る。
- 3 回目のレビューの後、同じ 2 本の検査の道で停止を最後まで答え（answerStop）、1 秒後（LINGER.afterMs より前）も巡回車が leaving で残り、police_off_duty が無く、自車の高さ ±0.5 m で自分の道を経路に持ち、最後の police_route が followed であることを床版とアンダーパスの両方で確かめた（drive-tests）。update の地上でない道の分岐を外して drive-tests だけを流すと、床版でもアンダーパスでも「停止の後も leaving で残る」の検査が落ちた（この検査の道では巡回先の候補が無く、自車の後ろなので次の更新で no_route になる）。follow の通り抜けだけでは道の端で経路が空になり、その間は leaving のまま残ることも、最初の版の検査が落ちたことで分かった。保存済みタイルで停止を最後まで流した台本: 都心環状線（expressway.jsonl の地点）では stop_end の後に police_route（planned false、453 m）→ police_route（followed、452 m）と出て no_route は出ず、自車を 3 秒前へ出すと巡回車は高さ 15.5 m（床版）のまま 11.7 km/h で付いて来て、約 8 秒後に lingering で去った。芝公園のアンダーパスでは従来どおり planned true（1016 m）で、同じく付いて来て lingering で去った（高さ 5.8 m）。
- 4 回目のレビューの後、同じ 2 本の検査の道で、停止を答え終えた後に自車を 4 秒走らせ（巡回車は leaving で 10 km/h 超で付いて来る）、信号無視を記録し、1 秒流してから 3 秒ブレーキ、ハンドブレーキで止めると、STOP_HOLD_S + 8 秒以内に同じ巡回車で次の停止が始まり（pursuit_end の pursuitEnd が pulledOver、停止の記録はその信号無視）、寄って来る間の巡回車の高さが自車の道 ±0.5 m を外れないことを床版とアンダーパスの両方で確かめた（drive-tests）。直す前のコードでは、床版の巡回車が 24.7 m 手前で 8.8 m/s のまま固まり、この検査が落ちた（ブレーキの前に 1.5 秒流す最初の版の検査では、アンダーパスが 30.4 m 手前・7.2 m/s で固まって落ち、床版は 31 m を超えた所で経路が引けて通っていたので、1 秒に縮めた）。chaseTo の 3 つの直し方を壊して確かめた（drive-tests --check-pursuit）: 目的地を前の RouteGoal(goal)（地上）に戻しても、自分の道を走る枝か speed を 0 にする枝のどちらか一方が残れば床版もアンダーパスも通り、両方を外すと床版でもアンダーパスでも（床版の呼び出しを外して流した）落ちる。直した後の police_route はどちらも planned true（7〜17 m、durationUs は 20 µs 以下）。床版を自車の 12 m 先で終わらせた道でも停止を答え終え、6 秒後に巡回車が leaving で残り police_off_duty が無いことを確かめた（この検査の道では巡回車が自車に止められているので、update の !mayGo の stay() でも残る。leaving の stay() の枝だけを外しても落ちないので、守っているのは結果の方）。一方通行の 8 m の床版だけの道で、自車の 24 m 前に置いて 8 m/s を与えた巡回車が現認すると、後ろの自車への経路も自分の道も無いので立ち止まり、STOP_HOLD_S + 8 秒以内に停止に入る（drive-tests。speed を 0 にする行を外すとこの検査が落ちる）。自分の道を走る枝は、検査の道でも保存済みタイルの台本でも (1) で経路が引けるので通らず、目的地を地上に戻して壊したときだけ通る（上）。保存済みタイルの都心環状線で覆面（behindM 30）に見られても、最初の police_route は 30.1 m の planned true で停止に入る。保存済みタイルの台本（--tiles .qa/mac/tiles）: 都心環状線（expressway.jsonl の地点、behindM 14）で停止を答え、ベルト・4 秒走って信号無視を現認させ、1.5 秒・3 秒ブレーキ・ハンドブレーキで止めると、ハンドブレーキの 1 秒のうちに pursuit_end pulledOver → stop_begin（巡回車 129、gapM 7.5）。追跡の police_route は 11.1 m・17.7 m・12.8 m の planned true。2 回目の停止も答え終え、reset は受け付けられた。同じ地点の behindM 30 は 30.1 m の planned true で寄って停止に入る。芝公園のアンダーパス（behindM 30）でも同じ流れで 2 回目の停止に入った。check-mac-police-routes は 2 行程とも到着、巡回車 14 台、応答 52 行・ログ 695 行（4 回目のレビューの計測と同じ数）。撮影: .qa/mac/b7-captures/stop-deck-chase-again.png（ブレーキの後、床版の上の自車と案内）と stop-deck-second-stop.png（2 回目の停止のパトカーのカット、床版の上のパトカー）。余白を変える前の stop-window-seat-rain.png と stop-offence-shot.png は消した。`drive-tests <Resources> --check-pursuit` で警察の検査だけを回せる。
- 5 回目のレビューの後: 一方通行の 8 m の床版の検査の道に、7 m 横・高さ 15 m の反対向きの床版と下の街路を足した（都心環状線の形）。自車の 24 m 前で 8 m/s を与えた巡回車が現認すると、停止が始まるまで置いた所から平面 3 m・高さ 0.5 m 以上動かず、STOP_HOLD_S + 8 秒以内に pulledOver で停止に入る（drive-tests）。chaseTo の向きの条件と道の条件を両方外すとこの検査が落ちる。どちらか一方だけ残せば通る（この道では、向きの条件で走らないか、反対向きの床版で始まる道を道の条件で捨てるか）。保存済みタイル（--tiles .qa/mac/tiles）の都心環状線（expressway.jsonl の地点）で自車の 24 m 前に置いて現認させると、police_route は planned false（78 µs）で followed は出ず、巡回車は (-2374.99, 2698.46) から動かず速さ 0 のまま、約 2 秒後に pursuit_end pulledOver → stop_begin になった（直す前は 12.4 m の followed で車線と逆向きに走り、上の床版へ上がった）。層の違う車の時間: 同じ地点で 40 秒待って巡回車を出し、behindM 30 の巡回車に信号無視を現認させ、2 秒走って police advance 40（段階 2、応援 2 台）、0.5 秒 × 40 走る台本（native/tests/police-deck-backup.jsonl。`out/drive --script native/tests/police-deck-backup.jsonl --tiles .qa/mac/tiles --logs <dir>` で流し、ログの unitId 138・139 の police_route を読む）を、直した版と「いつも自車の層を渡す」版（4 回目の直し）で交互に 2 回ずつ流した。自車が床版に居る間の応援 2 台（138・139）の police_route は、直した版が 0.65〜1.4 ms、4 回目の版が 8.8〜10.0 ms（どちらも 8 回、2 秒おき。負荷平均 80〜140 の中なので比で読む）。経路の長さは多くが同じか数 m の違い（648、440 と 443、618 と 641 m など）で、138 の 5 本目だけ直した版 569 m・4 回目の版 383 m と違った。同じ台本を、同じ土台で chaseTo だけを B7 より前（層 0 から RouteGoal(goal)、代わりの枝も speed 0 も無し）に戻した版でも交互に 2 回ずつ流すと、138・139 の police_route の長さと planned は直した版と 22 本すべて一致し、時間も 0.67〜1.9 ms で同じ程度だった（違うのは床版の上の 137 だけで、B7 より前の版は planned false の 0 m が混じる。これが直したかったこと）。自車が床版を離れた後はどちらも 0.5〜1.1 ms。2 回目の停止の台本（停止を答え終え、4 秒走って信号無視を現認させ、1 秒・3 秒ブレーキ・ハンドブレーキ）は、都心環状線の behindM 14 と 30、芝公園のアンダーパスの behindM 30 のどれも、追跡の police_route が 6.6〜18.3 m の planned true（13〜32 µs）で、同じ巡回車の pursuit_end pulledOver → stop_begin になった。覆面（behindM 30）も 29.8 m から 8.1 m まで planned true で引いて停止に入った。自分の道を走る枝（followed）は、2 つの条件を足したことで、同じ層の目的地で経路が引けず、自車が前に居て、自分の道で始まるときだけになった。検査の道でも保存済みタイルの台本でも、この枝を通るものは無い。撮影: .qa/mac/b7-captures/stop-deck-approach.png（behindM 14 の 2 回目の追跡で、ブレーキの途中に自車の前から後ろを見た view。床版の路面の上を寄って来るパトカー、左に上の床版）。4 回目の stop-deck-chase-again.png は前を向いた追従カメラで巡回車が写らず、直した挙動を写していないので消した。
- 見送りの FAREWELL_SHOT_S まではカットが続き、その後は停止が続いたまま追従カメラに戻る。白バイで止めると、窓に乗車服の白バイ隊員（officer-rider）が描かれ、話者は stop.speaker.rider（drive-tests）。police-stop.jsonl でハザードを点けると案内の 4 項目め（guide/3）が済む。
- 一時停止中の choose は受けず、会話は確認の段のまま。追跡中に Police::clear すると案内が消える（drive-tests）。写真のある記録で窓口の説明の段を `--serve --window` で撮り、文と答えの間に写真が出ることを確かめた。運転席の視点でもカットの間は運転席を描かない（drive-tests と、雨の運転席の視点での窓のカットの撮影: 計器・ガラスの雨粒・ミラーが出ず glassPasses は 0）。checkStageThreeModels: 地域・夏服・白バイ隊員の固い部品・立ち姿・書く姿・歩き 16 通りがあり、歩きの 1/4 周と 3/4 周で手足が逆に振れ、書く姿は腕が上がる。交通整理の服は歩きを焼かない。
- 白バイの乗車姿を Web と同じにした根拠: policePatrol.ts の setOfficerOut は Vehicle.setOccupants（physics/vehicle.ts）で乗員の質量と重心だけを変え、src/game と src/world に police_shirobai.glb の Rider ノードを getObjectByName などで隠す所は無い（grep で確かめた。Chrome を開かないので Web の画面では見ていない）。
- ctest police-chase-api: police-stop.jsonl を、4 月・昼に座席ベルトを見られ、左ウインカーで案内の 1 と 3 が済み、ハザードを点けて止まり（判定は合図あり・ハザードあり）、patrolShot → walk（地域の服）→ window・stand → ノック → 免許証 → 説明（映像を選ぶと replay、戻ると確認へ）→ 確認 → 処分（未検挙）→ 切符の画面 → 受け取ると検挙・1 点 → 見送り（丁寧な kind）→ 2400 tick 以内に停止が無くなり、取締りもハザードも終わる、の順に書き直した。続けて信号無視で止まり、「確認しました」・「納得できません」→ 異議 → 処分 → 切符 → 見送りに答えて終わる。police-chase.jsonl は検問での停止を逮捕として、厳しいノック・説明・処分まで答える。ログの stop_ は stop_begin・stop_ticket・stop_end の順（2 回）、両方の流れのスキーマ、再生で全要求の state が一致。just check-mac-police-routes（保存済みタイル）も通った（自動運転の 2 行程は止められず、巡回車は 13 台来た）。
- 撮影（Metal、丸の内二丁目の同梱道路、4 月と 7 月の昼）: 追跡中の案内（済んだ 3 項目が緑、ハザードのキー）、パトカーのカット（自車のすぐ後ろから灯の点いたパトカー）、歩きのカット（地域の服の警察官が自車の右を歩く）、窓のカット（窓の横で少し前へ傾いて立つ）、答えのボタン（丁寧なら緑の枠）、青切符と赤切符の画面（窓のカットの上）、白バイ隊員の歩き、夏服で切符を書く姿と逃げた後の赤い枠。画像に実在の標章・組織名は無い。

## B8: 物語パネル（赤切符・任意同行・逮捕・後日の訪問・後日の逮捕）と逮捕画面

Web の pursuitDirector.ts の storyFor・captionOf・updateStory・storyNext・storySkip・endStory・primary・skip・debugStory と、pursuitScene.ts の showStory・drawStory（#pursuit-story）、storyArt.ts の drawPanel と 15 の絵、main.ts の showArrest（ひき逃げ）を移した。進行は新しい native/src/PoliceStory.cpp（Police のメンバー関数）、絵は native/src/StoryArt.cpp、画面は Overlay.cpp の storyPanel・arrestScreen。

### 進み方（Police::Story）

- 物語は道路の画面の副状態（Screen を変えると tick と読み上げが止まるため）。Police::direct はヘリの後、物語があればそれだけを進めて返す（Web の update と同じ順）。パネルはゲームの秒（交通の更新の dt）で進むので、一時停止で止まる。
- 物語の間は holdCar（車は動かない）・enforcing（取締り中）・dealing、新しい違反は事件に加わったことにして追跡を始めない（witness）、startPursuit は加わらず、追跡と重なれば追跡を捨てて `pursuit_overlap`（`stop`・`story`）。
- 停止は物語の間も残り（処分の段のまま）、物語の終わりに endStop。始めに停止のカットと警察官を消す（setShot(null)・officer.clear()）。dialogue() は物語の間は null なので、Enter と choose が処分を二度しない。
- Enter（Accept）は Police::primary で物語の次へを先に見る。Esc（道路の画面の Back）は一時停止より先に Police::skip（main.ts の pursuitDirector.skip が先）。フォーカスを失った Pause は一時停止のまま（物語も止まる）。
- 点数: game.record.points（検挙済み）＋ 事件の記録のうち後日通知（Status::Notice）の点数。処分は decideSanction(点数, record.prior)（main.ts の host.decideSanction は prior を渡す）。説明文の {charges} は吸収されていない記録の「名前（条文）」を 3 件まで（stop.offenceItem と同じ形）、{place} は game.address（main.ts の place: 区と町）。
- 終わった後（Police::Then、Web の onDone）: 赤切符・任意同行は停止を終えて運転に戻る。逮捕は停止を終えて Game::endDay（1 日の終わり）。後日の逮捕は Game::endDay。事件にひき逃げがあれば Game::showArrest（その場なら taglineCaught、後日なら taglineLater）。API の story は何も続かない（debugStory と同じ。記録は今日の最後の DEBUG_STORY_RECORDS 件、段階は DEBUG_STORY_STAGE。どちらも main.ts・pursuitDirector.ts から読む）。
- 逮捕の物語で 1 日の終わりが開くとき、警察がまだ取締り中のことがある（別の事件の特定待ち、覆面の尾行）。1 日の終わりでは街が進まないので待っても終わらない。だから 1 日の終わりの上では取締り中の断りを掛けず、翌日へ（Game::nextDay が Police::clear を呼ぶ）で抜ける（Web の #day-next も isEnforcing を見ない）。最初の版はここで「いまはできません（取り締まり中）」と断り続け、画面から出られなかった。
- 覆面パトカーの尾行（UNMARKED_TAIL_MS）は物語の間は進まない（Police::direct が lightsAt を延ばす）。物語が終わると残りの尾行の後に追跡が始まる。API の story が追跡に重なったときは、追跡を捨てるのと一緒にその車両を巡回へ戻す（停止があれば endStop が放す）。どちらも、追跡の無いまま pursuing で残って取締り中が解けなくなるのを防ぐ。
- Police::clear（翌日・API の configure police=false・clear）は物語も消す（後に続くものも起きない）。
- 交通が流れていない（交通オフ・警察オフ・警察車両なし）でも物語があれば交通の更新を回す（Driving.cpp の flows）。API の story を警察オフで呼ぶと、そうしないと車が止まったままになる。

### 画面（Overlay.cpp storyPanel、#pursuit-story）

- HUD の代わりに全面に描く（Web の #pursuit-story は z-index 25 で HUD を覆い、下の HUD のボタンが押せない。Mac は下の HUD を描かないことで同じにした）。HUD を隠していても物語は出す（オービスの閃光と同じ全面のページの扱い）。Web に HUD を隠す操作は無く、Mac で一緒に隠すと、何も出ないまま車が止まり、逮捕なら突然 1 日の終わりへ飛ぶため。物語の間は `state.toolbar.visible` も false（ツールバーは描かない）。
- 余白・間隔・地の色、キャンバスの角と「100vh − 160px」の 160、説明の最大幅・文字の大きさ・行の高さ、バーの間隔を style.css から PursuitRules.cmake で読む。キャンバスは 16:9 で、幅 = min(画面 − 余白, (高さ − 160) × 16/9, 説明とバーを除いた行 × 16/9)、その行の中央。バーのボタンの高さ（38）と数字の大きさ（.sub の 12）は Mac の HUD のもの。
- 絵は ART_W × ART_H（storyArt.ts から読む）の大きさのオフスクリーンの絵に描いて保持し、キャンバスの枠へ縮めて貼る（理由は下の「描く手間」）。3.5% の寄りは貼るときの拡大（story::pushIn）で出す。ログ `story_panel`（`storyKind`・`art`・`index`・`durationUs`）はパネルごとに初めて描いたときの 1 回。

### 絵（StoryArt.cpp）

- storyArt.ts の sky・skyline（Lehmer 16807 の乱数を 64 bit 整数で）・figure・car・road・label・drawDocument と 15 の draw 関数を、同じ図形・色・寸法・順で書き写した。絵はコードで表ではないので cmake では読めない。どの関数を写したかはコードのコメントにある。
- Canvas に足した: 楕円（ellipse）、多角形のクリップ（clipPolygon、patrolSeat のフロントガラス）、2 色の線形グラデーション（gradient、空）、角の尖る線（buttCaps と roundJoins(false)、書類と判の枠）。放射グラデーションは既存の radial に Web の内側の半径を位置 r0 / r1 の止まりとして渡す（警察署の赤い灯・パトカーの灯・周辺減光）。
- 文字は ja.ts（story.art.*、tv.mark）から。ニュースの局番は tvRules.ts の CHANNELS の最初（架空の「げんしゅ」）。実在の標章・組織名・顔は描かない（Web と同じ）。
- yFeed は Y が無いので並びに入らない（posted は常に false）。描けるようにはしてあり、投稿の無いフィード（story.art.noPosts）を描く。

### 逮捕画面（Screen::Arrest、main.ts showArrest）

- ひき逃げの事件の物語の後に出る。見出し arrest.titleHitAndRun、tagline（その場 taglineCaught / 後日 taglineLater）、救護義務・罰則・点数（arrest.hitAndRunPoints に今の累積点数）・助言の 4 行。URL リンク（Game::openLink）も断る。ログ `arrest_shown`（`later`・`points`）。
- Web のボタンは「最初からやり直す」（law.reset: 点数・反則金・記録を消し、その場で出直す）。Mac は点数を翌日へ持ち越し（items-decisions の ②③④）、違反の記録をディスクに持つので、消す操作を持たない。代わりに「今日の運転を終える」（Action::NextDay、Enter も）で 1 日の終わりへ進み、そこで取消の処分が決まる。ほかの操作は受けない（警察の取締り中の断りより先に見るので、取り残されることはない）。
- Web の判子（「逮捕」「救護義務違反（ひき逃げ）」）も押す。文字は main.ts の直書きだったので、B9 で stamp.ts の STAMP_WORDS に移した。
- 計画（item-03.json）は「native に一日の終わりが無い」ので逮捕を全部この画面にする案だったが、② で Screen::DayEnd と Game::endDay が入ったので、Web と同じく逮捕と後日の逮捕は 1 日の終わり、ひき逃げだけ逮捕画面にした。

### 描く手間

- 1280 × 720 の絵 1 枚を描く時間（drive-tests の checkStoryArt に一時的に計時を入れて測った。他の worktree のビルドで負荷平均 40〜280 の中）は 21〜138 ms。空のグラデーションと周辺減光の放射グラデーションが絵の全面に掛かるため。HUD の 1080p に直接描いた最初の版も story_panel の durationUs で 35〜117 ms だった。
- そこで Web の <canvas> と同じく 1280 × 720 の絵として描いて保持し、最初の版ではパネルの時間の 1/60 ごと（4.5 秒のパネルで約 13 回/秒）にだけ描き直し、HUD の毎回はその絵を枠へ縮めて貼るだけにした。この形で `just capture-police-story` の story_panel の durationUs は、1 回目（負荷平均 16〜50）は 15 枚とも 22〜26 ms、2 回目（負荷平均 10〜35）は 5 枚が 23〜29 ms で 10 枚が 61・60・42・41・41・38・36・33・32・31 ms（パネルを初めて描いた 1 回の時間。HUD の地と説明の文字を含む）。
- レビューの後: 16 の絵のうち 11 は寄りのほかに何も変わらないので、寄りを貼るときの拡大に移し、パネルに 1 回だけ描く（story::framesOf が 1）。逮捕の灯は 18 回、警察署の灯は 10 回、防犯カメラの粒は 20 回と、変わる回数だけ描く。動き続けるパトカーの後部座席（灯の脈動）とニュース（車列）だけ 60 回。寄りを貼るときに出すので周辺減光も一緒に最大 3.5% 広がる（Web は減光だけ動かない）。物語が終わると絵を放す。描く時間を drive-tests に一時的な計時を入れて測り直すと（負荷平均 12〜15、各 10 回の平均）1 枚 7.5〜10.4 ms で、一番多いパトカーの後部座席でも毎秒 13 回 × 10.4 ms = 主スレッドの 14% ほど。上の 21〜138 ms は負荷平均 40〜280 の中の値。画面を出しての実際のフレーム時間は測っていない。

### 確かめたこと

- drive-tests checkStoryFlow（直線の検査道路）: 公務執行妨害の停止で処分の答え → 検挙・逮捕の物語（停止は処分の段のまま、カットも会話も無し、story_begin 1 回、choose は効かない）→ 次へでパネルごと → 最後の次へで停止の終わりと 1 日の終わり（day_end と stop_end が 1 回ずつ）。スキップした同じ事件は、読み終えたものと検挙・点数・画面が同じで、2 回目の Esc では何も起きない。逃げた信号無視の赤切符は切符の後に呼び出しの物語、無免許の任意同行はその物語（ニュースのパネル無し）、どちらも終わると運転に戻る。ひき逃げの逮捕は物語の後に逮捕画面（ニュースあり）、戻る・一時停止・ナビ・タイトル・移動・復帰・ドアは効かず、Enter で 1 日の終わり、翌日へでタイトルと警察の全消去。ひき逃げで逃げ切って特定されると、後日の逮捕の物語の後に後日の文の逮捕画面（まだ 1 日の終わりではない）。最後のパネルは検挙済み + 後日通知の点数で、処分の最初の段で停止の判、取消の点数で取消の判。API の story は段階 3 でニュースが入り、一時停止の間はパネルの時間が進まず、再開で進む。
- drive-tests checkStoryArt: 16 の絵（yFeed を含む）を進み具合 0 と 1 で 1280 × 720 のオフスクリーンに描き、全画素が埋まり 5 色以上あること。
- B4・B5・B7 の検査を物語に合わせて直した: 逃げ切りの後の特定は後日の訪問の物語（取締り中のまま）→ Esc で終わり、重い事件は後日の逮捕の物語 → 1 日の終わり。逃げた後の赤切符は切符の後に物語。answerStop は物語を次へで進める。
- ctest police-story-api: police-story.jsonl（撮影を除く）で 5 種の物語を API で流し（パネルの数と絵の順、Enter と Esc）、後日の逮捕で 1 日の終わり、ひき逃げの停止で逮捕画面と 1 日の終わり。story_begin の種類の並び、arrest_shown 1 回、day_end 2 回。police-chase-api: police-flee.jsonl の特定の後と police-chase.jsonl の逮捕の後に物語が入り、ログの順と再生の一致はそのまま。
- レビューの後（drive-tests checkStoryFlow）: 特定待ちが残ったままの停止の逮捕、同じくひき逃げの逮捕画面、覆面の尾行中の後日の逮捕のどれも、1 日の終わりが取締り中のまま開き、タイトルへは効かず、翌日へでタイトルに戻って警察が消える。逮捕画面では URL リンクも断る。覆面の尾行は後日の訪問の物語の間（尾行の時間 + 2 秒）灯もサイレンも追跡も始まらず、終わった後に追跡 → 停止 → 検挙で取締りが終わる。API の story を追跡に重ねると追跡が消え、物語の後は取締り中でない。物語のパネルは HUD を隠していても次へとスキップだけで描かれ、toolbarVisible は false。1 日の終わりの断り・尾行の延長・車両を巡回へ戻す所をそれぞれ外すと、どれでも `--check-pursuit` が落ちることを確かめた。police-story.jsonl にも特定待ちが残った逮捕 → 翌日へを足した（story_begin 7 回、day_end 3 回）。
- checkStoryArt は、不透明に埋まることのほか、隣の画素との段差（図形の縁。空と周辺減光だけなら無い）が 1000 を超えること、16 枚が互いに違うこと、事件の文字を渡す 5 枚（赤切符・逮捕状・免許・ニュース・防犯カメラ）だけが文字の有無で変わること、パネルの中で変わるのが framesOf が 2 以上の絵だけであることを見る形に直した。
- Metal の撮影（`just capture-police-story`、丸の内二丁目の同梱道路、4 月の昼）: 15 種の絵と逮捕画面を目で見た。実在の標章・組織名・顔は無い。ナンバーの伏せ字が板からはみ出していたので板の幅に収めた。違反の判子が物語の絵に重なっていたので、台本で判子が消えるまで待ってから流す。

### Web と違う所と理由

| 所                     | Web                                                                           | Mac                                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| 逮捕画面のボタン       | 最初からやり直す（law.reset）                                                 | 今日の運転を終える（1 日の終わりへ）                                                                               |
| Y のパネル・posted     | 通行人の投稿で出る                                                            | 出ない（Y が無い。⑯ が口を用意したら ③ が結線する）                                                                |
| 物語の画面の下の HUD   | #pursuit-story が覆う                                                         | 描かない                                                                                                           |
| 覆面の尾行と物語       | 物語の間は尾行を止める（2026-12-25 に直した）。停止の無い逮捕の後は巡回へ戻す | 尾行の止め方は同じ。逮捕の後の車両と特定待ちは「翌日へ」で消す（下の表と[追跡とその後](pursuit-and-aftermath.md)） |
| 走行中に始まる物語     | アクセル 0・ハンドブレーキで滑って止まる                                      | その場で止める。全面のパネルの下で、見えず操作もできない車が人や車にぶつかるのを避ける                             |
| 絵の寄り               | 周辺減光は動かない                                                            | 周辺減光も一緒に寄る（最大 3.5%。絵を描き直さないため）                                                            |
| 物語の時計             | フレームの dt                                                                 | 交通の更新の dt（ゲームの秒。一時停止と再生で同じ）                                                                |
| API の story の posted | true（Y のパネルが入る）                                                      | false                                                                                                              |

### 覆面の尾行が物語・停止と重なったとき（Web の #498 の後と読み比べた、2026-12-25）

コードを読み比べた結果。「物語の後の追跡」「逮捕の後は追跡なし」「停止の終わりで放す」は drive-tests checkStoryFlow・checkChase でも確かめている。行番号は 2026-12-25 の版。

| 尾行が続いているときに起きること           | Web                                                                                                                           | Mac                                                                                                   | 結果                                                                                                                                          |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 物語の間                                   | policePatrol.ts 369–372（時計の差だけ lightsAt を延ばす）                                                                     | PoliceChase.cpp 350–353（dt だけ延ばす。ゲームの秒は画面が開くと止まるので差は出ない）                | 同じ                                                                                                                                          |
| 後日の訪問の後                             | pursuitDirector.ts 1281–1285（訪問では standDown を呼ばない）                                                                 | PoliceStory.cpp 132（Then::nothing）                                                                  | 同じ。残りの尾行の後に追跡が始まる                                                                                                            |
| 後日の逮捕の後                             | 1282 の standDown で巡回へ戻してから 1 日の終わり                                                                             | PoliceStory.cpp 122 で 1 日の終わり。車両は pursuing のまま                                           | 追跡が始まらない結果は同じ、戻す時期が違う。Mac は 1 日の終わりの下で世界が止まり、「翌日へ」の Police::clear（Game.cpp 952）で車両ごと消える |
| ひき逃げの逮捕の後（停止なし）             | 1324 の standDown の後に逮捕画面                                                                                              | PoliceStory.cpp 126・129 で逮捕画面。車両は pursuing のまま                                           | 上と同じ                                                                                                                                      |
| ひき逃げの逮捕（停止の最中に追いつかれる） | 停止の間も 119 の時計とパトカーが進むので起きる（emergency.ts 272）。1296–1297 の standDown は何もせず、車両は endStop が放す | 起きない。停止の間は 119 の時計が止まり（Emergency.cpp 335–341）、ひき逃げの追跡も進まない（同 473）  | 違う（B9 の表の「警察に止められている間」）。どちらも尾行の車両は残らない                                                                     |
| ひき逃げの逮捕（停止が先）                 | beginStop が事件に加え（857）、物語の後の endStop が managed の車両を放して（1143）逮捕画面                                   | PoliceChase.cpp beginStop が事件に加え、PoliceStory.cpp 119・125、PoliceStop.cpp 494 で同じ           | 同じ                                                                                                                                          |
| 路肩の停止の間（物語の前）                 | 尾行は進み、明けても begin が断る（342）。endStop が放す                                                                      | 尾行は進み、明けても startPursuit が断る（PoliceChase.cpp 284）。endStop が放す（PoliceStop.cpp 494） | 同じ。見ていた違反は未検挙のまま                                                                                                              |

### 逮捕画面と走行記録（2026-12-25 訂正）

> **訂正**: 追跡中に自宅に着いて Game::dayEndDue が立ったまま、逮捕の物語が時間で終わると、逮捕画面を開いた同じ tick の後半（Driving.cpp の policeDone）が走行記録を上に開いた。走行記録の「戻る」で道路に出られ、逮捕も 1 日の終わりも飛ばせた。Web では起きない（enforcing() が #suspended を数え、main.ts の一日の終わりは待つ）。

- Game::showArrest が dayEndDue を下ろす（逮捕画面のボタンが 1 日を終えるので、自宅の分は要らない）。
- Game::tick は、その tick の中で警察が道路の画面を閉じたら、着いた場所の扱い（arrive と policeDone）を次に道路へ戻るまで見ない。
- 当たるのは、物語の終わる tick が 0.155 秒ごとの見直しと重なったときだけ（終わる時刻を 1/30 秒ずつずらした 20 通りのうち 1 通り。checkArrestAfterHome）。最初の検査は物語を Esc で終えていたので、tick の外で画面が変わり、見つからなかった。

## B9: 事故対応を非モーダルにし、ひき逃げを追跡と逮捕につなぐ

Web の src/game/emergency.ts（EmergencyResponse）と main.ts の結線（事故の札、toast、逮捕）、pursuitDirector.ts の hitAndRunArrest と beginStop の合流を移した。native/src/Emergency.hpp・Emergency.cpp（Incident・Responder・approachPath、Game と Police のメンバー関数）。人に当てると Screen::Report に切り替えて tick を止めていた前の作りでは、60 秒も 80 m も起こせなかった。Screen::Report は消した。

### 事故対応（Game::accident、Incident）

- 人に当てて負傷させると、画面は道路のまま、負傷者はその場に倒れる（Traffic::Pedestrian の hurt と awaited。FALL_S で前へ倒れ、自転車は横に寝かせる）。自車の当たりは倒れた人をもう拾わない（Web の dropBody と同じ）ので、二度記録しない。周囲の車は手前で止まる。awaited の人は、街の差し替え・車と歩行者の OFF・200 m の間引きでも消えない。
- 判定 OFF でも事故対応は始まる（Web はゴッドモードでも emergency.start を呼ぶ。記録だけが無い）。B9 の最初の版は OFF だと負傷者がそのまま立っていた。
- 札（Overlay の incidentCard、#incident）: 題・文・状態の 1 行・119 と 110 のボタン。運び終えた後も「救急車 到着」を残す（Web と同じ。最初の版は消していた）。文は incident.* から、置き場所と色は style.css から読む。Enter は未通報の 119、次に 110（物語と窓口の会話があればそちらが先）。HUD を隠していても札は出す（隠したまま時計だけが進むのを避ける）。
- 通報すると、救急車（260 m、11 m/s）とパトカー（320 m、12 m/s）が道をたどって来る（統括の決め: emergency.ts の到着も ③ に含める。計画の「12 秒の待ちと静止した車」は採らなかった）。着いて 5 秒で負傷者を運び、パトカーは 6 秒で処理を終える。通報せずに運ばれた後で 80 m 離れると、報告義務違反の文だけが出る。
- 飛び移り: 1 回の更新で JUMP_METRES（10 m）より動いて 80 m より遠くなったら、戻るまで距離も時計も数えない（followJumps）。計画の「reset や relocation の経路で印を付ける」ではなく Web と同じく動きを見る。印を付け忘れた経路が 1 つあると、その移動がひき逃げになるため。
- 地図の印（Overlay の accidentMarks、minimap.ts の INCIDENT_MARK・RESPONDER_MARK・INCIDENT_COLORS）: 現場の赤い三角と、来る途中の救急車（赤十字）・パトカー（2 本の帯）。
- 救急車のサイレンは AMBULANCE_SIREN（960 Hz と 770 Hz を 0.65 秒ずつ）。パトカーと同じ声（SirenVoice）で、近い 2 つだけ鳴る。

### ひき逃げ（Police::HitAndRun）

- 119 をしないまま 60 秒（overdue）か 80 m（left）で fled。目撃者の通報で救急車が向かい、パトカーが 1 台追う。`enforcing` と `dealing` に入るので、移動・復帰・乗り降り・タイトルへ・自動運転・タクシーは断られる。
- 8 m 以内に 1.5 秒で逮捕、90 秒で後日の逮捕。救護義務違反を記録して検挙（Patrol、35 点・刑事）し、物語 arrest か laterArrest の後に逮捕画面。ふつうの追跡の停止が先なら、その事件に加わる（処理は逮捕）。
- パトカーの出し方（Police::sendAfter）: 最初は巡回車の出現（spawnPatrol、250〜450 m、向きは乱数）を使ったが、丸の内の一方通行では直線 353 m に対して経路が 2.7 km になり、現場に立っている車に 90 秒で一度も近づけなかった。Web の出発の距離（東と南へ 70 m ずつ、99 m）から 250 m までの道の近い順に 6 通りの経路を引き、一番短いものから出す。同じ場面が 111 m・経路 137 m になり、18 秒で追いついた。1 回 2.1〜2.7 ms（police_spawn の durationUs）。場所が無ければ 3 秒おきに試し、90 秒は進む。
- 走って離れた後の出し直し（Police::sendChaser）: 追う車の残りの道が SPAWN.nearM（250 m）を超えたら、同じ探し方で、残りの半分より短い道の場所からもう 1 台を出し、前の車は巡回に戻す。自車から見えない所なら police_off_duty の relieved で消す。丸の内の同梱道路で当てて走り、現場から 240 m 先で止まる台本では、出し直す前は経路 1,151 → 1,091 m のまま 90 秒が過ぎて後日の逮捕、出し直すと 14 秒後に 101 m・経路 100 m から来て、ひき逃げから 30 秒以内にその場の逮捕になった。6 か所を一度に引くと 1 回で 13〜19 ms かかる場面があったので、出し直しは 1 回の更新に 1 か所だけ引く（同じ台本で最大 4.8 ms）。
- 追いついたと数える条件: 8 m 以内のほか、両方が止まっていて 22 m（STOP_GAP_M）以内、道の終わりで止まった（asNearAsRoadsGo）、ほかの車に 5 秒塞がれていて警察官から見える（sees）。最後のものは、事故で止まった車列の後ろ 26 m でパトカーが止まり、いつまでも追いつかなかったため。

### Web と違う所と理由

| 所                       | Web                                                                                            | Mac                                                                                                                                                                                                                                                                                                                                                                                                                                                          | 理由                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ひき逃げのパトカー       | 直線で、何でも通り抜けて追う                                                                   | 道を走る交通の車（official）                                                                                                                                                                                                                                                                                                                                                                                                                                 | 計画の決め。壁も車も通り抜けない                                                                                                                                                                                                                                                                                             |
| 通報で来る車             | 線分の終わりの向きへ道をたどり、現場の上に止まる                                               | 現場の側の車線を、入れる向きの道からたどり、負傷者の 5.5 m 手前に止まる。現場まで 40 m 未満で車列か自車に当たるなら、その後ろで着いたと数える                                                                                                                                                                                                                                                                                                                | Mac の負傷者は自車のすぐ前に倒れるので、現場の上に止めると自車と負傷者に重なる。途中の車は Web と同じく通り抜ける                                                                                                                                                                                                            |
| 2 人目の負傷者           | 倒れたまま残る                                                                                 | 一緒に運ばれる                                                                                                                                                                                                                                                                                                                                                                                                                                               | Web は最初の 1 人しか覚えない                                                                                                                                                                                                                                                                                                |
| 警察に止められている間   | 119 の時計が進む                                                                               | 止まる                                                                                                                                                                                                                                                                                                                                                                                                                                                       | 警察官の横でひき逃げの追跡が始まるのを避ける                                                                                                                                                                                                                                                                                 |
| 追跡中の現場             | 救護の後に離れていると閉じ、追うパトカーも消える                                               | 追跡が終わるまで閉じない                                                                                                                                                                                                                                                                                                                                                                                                                                     | Web の穴（見えないパトカーに逮捕される）                                                                                                                                                                                                                                                                                     |
| 逮捕に合わせた追跡の記録 | 未検挙のまま（罪名には並ぶ）                                                                   | 一緒に検挙する                                                                                                                                                                                                                                                                                                                                                                                                                                               | 逮捕の罪名に出た違反が未検挙のままになる                                                                                                                                                                                                                                                                                     |
| 特定待ちとの順           | 見ない                                                                                         | ひき逃げの追跡の間は特定を待つ                                                                                                                                                                                                                                                                                                                                                                                                                               | 物語が一日を終わらせ、ひき逃げが記録されないまま消える                                                                                                                                                                                                                                                                       |
| 判定 OFF                 | ゴッドモードの文                                                                               | 同じ文の「ゴッドモード」を「交通違反の判定 OFF」に置き換えた文                                                                                                                                                                                                                                                                                                                                                                                               | Mac にゴッドモードがまだ無い（⑳）                                                                                                                                                                                                                                                                                            |
| 警察 OFF（API の既定）   | 無い                                                                                           | 追跡せず、離れた時点で検挙（Spot）                                                                                                                                                                                                                                                                                                                                                                                                                           | B2 の「警察が居なければその場で検挙」と同じ                                                                                                                                                                                                                                                                                  |
| 追跡のチップ             | 出ない（toast だけ）                                                                           | 出る                                                                                                                                                                                                                                                                                                                                                                                                                                                         | 字幕が消えた後も追われていると分かるようにする                                                                                                                                                                                                                                                                               |
| 札の「スマホで」         | スマホ（P）で通報する                                                                          | 「ボタン（Enter）で」「未通報（ボタンで 119）」に置き換える                                                                                                                                                                                                                                                                                                                                                                                                  | Mac のスマホに電話が無く、札のボタンと Enter で通報する                                                                                                                                                                                                                                                                      |
| 行き止まりの先の現場     | 1 本の道をたどり、最後に現場を足す                                                             | 現場の側の車線を外へたどった道が 130 m（救急車）に届かなければ、反対の端からの方が長いときはそちらから来る。どちらも 20 m に届かなければ、道が無いときと同じ直線                                                                                                                                                                                                                                                                                             | 端の先で当てると経路が 1 点になり、2 台とも来ず、事故対応が終わらなかった                                                                                                                                                                                                                                                    |
| 翌日へ                   | 事故対応は翌日も続き、119 をしないままなら 60 秒でひき逃げの追跡になる（#day-next は閉じない） | Game::nextDay が閉じる。119 の前に自分で「今日の運転を終える」を選ぶと、現場を離れたひき逃げとして記録する（Game::leaveSceneForDay、hit_and_run の reason は day）。警察が有効なら、ナンバーから特定された出頭通知書がその日のポストに届いて 35 点が加わり、無効ならその場で検挙。移動や復帰で離れている間（時計が止まっている間）に終えても記録する。判定 OFF は記録しない。逮捕で一日が終わるときも記録しない（B9 の版は何も記録しなかった。B10 で直した） | 翌日はタイトルから自宅の前で始まり、現場に居続けられないので、事故を持ち越せない。追う街も無いので、逃げ切った後の特定と同じ形にした。時計を止めるのは現場に戻れるからで、翌日には戻る現場が無い（B10 の最初の版は移動中を除いていて、移動してから一日を終えると何も残らなかった）。一日の終わりの処分にその日のうちに数える |
| 目撃者の救急車           | 道路網を渡さず（dispatch(…, null)）、東の 130 m から直線で来る                                 | 通報したときと同じく道をたどって来る                                                                                                                                                                                                                                                                                                                                                                                                                         | 直線だと建物を通り抜けて見える。来る道の計算は同じで、分ける理由が無い                                                                                                                                                                                                                                                       |
| 札の警察の欄             | 離れた後も「警察 到着」と出る（追うパトカーに経路が無いため）                                  | ひき逃げになった後は出さない                                                                                                                                                                                                                                                                                                                                                                                                                                 | 追ってくるパトカーを「到着」と書かない                                                                                                                                                                                                                                                                                       |
| 地図の印                 | 円い小さな地図だけ。パトカーの印は実時間で点滅                                                 | 小さな地図と大きな地図（M）の両方。形と色は minimap.ts から読み、遠い印は四角い縁に寄せる。点滅はゲームの秒                                                                                                                                                                                                                                                                                                                                                  | 2 つの地図は同じ描き方で、撮影の結果を毎回同じにする                                                                                                                                                                                                                                                                         |
| 現場の印と自車の印       | 自車の矢印（小さく、下地の円が無い）が上                                                       | 現場の三角が自車の印の上。来る車の札は下                                                                                                                                                                                                                                                                                                                                                                                                                     | Mac の自車の印は下地の円と大きい矢印を持ち、現場のそばでは三角が隠れて見えなかった（B10 で直した）                                                                                                                                                                                                                           |
| ひき逃げで走って離れた後 | 自車より 6 m/s 速く、直線で寄る                                                                | 追う車の残りの道が 250 m を超えたら、残りの半分より短い道で来られる別のパトカーに替える（最短 5 秒おき）                                                                                                                                                                                                                                                                                                                                                     | 一方通行では回り込みが 1.1 km になり、現場から 240 m 先に止まっていても 90 秒で 188 m までしか近づけなかった                                                                                                                                                                                                                 |
| 警察を途中で外す（API）  | 無い                                                                                           | clear と configure police=false は、追跡中のひき逃げを記録してから警察を消す。警察 OFF なら検挙、clear だけなら未検挙                                                                                                                                                                                                                                                                                                                                        | 記録されないまま事故対応が閉じ、最初から警察 OFF のとき（検挙）と食い違っていた                                                                                                                                                                                                                                              |
| 判定を途中で切る（API）  | 取締り中はゴッドモードに切り替えられない（toast.godModeBusy）                                  | 画面の「判定」は Web と同じく断る。API の configure rules=false は通し、追跡中のひき逃げをやめて何も記録せず、救急車だけが来る（Police::waiveHitAndRun）                                                                                                                                                                                                                                                                                                     | 始めから OFF のときと同じにする。前は記録が 0 件のまま逮捕の物語と逮捕画面が出た                                                                                                                                                                                                                                             |
| API の warp              | 無い                                                                                           | 事故対応を閉じ、追跡中のひき逃げは未検挙で記録して追跡も終える（Police::leaveHitAndRun）                                                                                                                                                                                                                                                                                                                                                                     | 事故対応だけを閉じると、終わった事故のひき逃げで追われ続けた                                                                                                                                                                                                                                                                 |
| 倒れた人の高さ           | 足元を軸に倒し、半分が地面に沈む                                                               | 13 cm 上げる                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 見た目                                                                                                                                                                                                                                                                                                                       |

### 名前の無かった数（TS で名前を付けた。値と振る舞いは変えていない）

- minimap.ts: INCIDENT_MARK・RESPONDER_MARK・INCIDENT_COLORS（事故の印の寸法・色・点滅の 300 ms）
- emergency.ts: POLICE_SHORT_M・WAY_IN・RESCUE_AFTER_MS・POLICE_DONE_MS・CATCH_M・CATCH_S・CHASE_FROM_M・IDENTIFIED_AFTER_MS・EN_ROUTE（main.ts の札の距離と時間の書き方）・RESPONDER_BLINK_MS（来る車の赤色灯の 250 ms。巡回車の 160 ms とは別）
- spatialAudio.ts: AMBULANCE_SIREN。stamp.ts: STAMP_WORDS の arrest・hitAndRun・arrestSummons。pedestrians.ts: FALL_S・BIKE_ASIDE_M

### 確かめたこと

- drive-tests checkHitAndRun: 当てた後も道路の画面で走り出せて記録は 1 回、倒れた人は動かず、街の差し替えで消えない。札のボタンと Enter の順。通報した 2 台が車線を走ってサイレンと灯を出し、着いて、運び、終わる。119 だけなら 60 秒でも離れてもひき逃げにならず、離れると未報告。60 秒・80 m・飛び移り・判定 OFF・警察 OFF。90 秒の後日の逮捕と逮捕画面・判子。119 の前に一日を終えると、その日の記録に検挙で入り翌日に事故が残らない（通報済み・判定 OFF では記録なし。飛び移りで離れている間に終えても記録）。逮捕の物語の終わりが到着を見る tick と重なった回数を数え、重なった回が無ければ落ちる。現場のそばでも地図の三角が見える。停止が先・ひき逃げが先・停止の間の時計。同梱道路でパトカー 1 台が出て時間内に逮捕。走って離れて止まると、道の近い別のパトカーに替わってその場の逮捕。追う車だけが見た違反は未検挙のまま。特定待ちはひき逃げの追跡の間は進まない。追跡中に警察を外しても記録される。行き止まりの先の現場でも 2 台が来て終わる。同梱道路の道で来る経路が車道から出ないこと。救急車の 2 音。
- ctest hit-and-run-api: 丸の内二丁目の同梱道路で歩道の人に当て、通報して救護が終わるまでと、60 秒の後に逮捕画面と翌日まで、80 m 走って離れて止まった所での逮捕、追跡中の rules=false と warp。ログの順、スキーマ、再生の一致。
- 撮影（`just capture-mac-hit-and-run`、Metal）: 札と残り秒、倒れた負傷者、出動中の距離と秒、車列の後ろに着いた救急車、到着、追ってくるパトカー、逮捕画面と判子。負傷者が自車の先に倒れていて、追従の視点では自車と札に隠れることがある。
- 経路の計画: incident_called の durationUs は 7〜17 µs。
- `just measure-physics` の歩行者の横断は 11,488 件・重なり 0・時間切れ 0・急停止 158 で、[車の計測](vehicle-physics.md) に残る値と同じ。`just check-mac-routes`（9 経路）と `check-mac-police-routes` は違反・接触 0 で、web_roads_failed は 0。9 経路は Web の道に変わってから保存済みタイルが足りず、`just record-mac-routes` で録り足してから通した。

## 全バッチのまとめ（B1〜B10）

| バッチ | 走らせるもの                                                                             | 撮影                                           |
| ------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| B1・B2 | drive-tests checkPursuit・checkLedger、drive.jsonl                                       | 記録画面                                       |
| B3     | ctest police-api・pilot-ginza-police、just check-mac-police-routes                       | 巡回車の昼と夜                                 |
| B4・B5 | ctest police-chase-api（police-stop・police-flee）                                       | 追跡チップ・無線の欄・応援の灯                 |
| B6     | drive-tests checkStageThree、police-chase.jsonl                                          | 検問・ヘリ・夜の光だまり                       |
| B7     | drive-tests checkStopScene、police-stop.jsonl                                            | 案内・3 カット・会話・切符                     |
| B8     | ctest police-story-api、just capture-police-story                                        | 物語の 15 枚・逮捕画面                         |
| B9     | ctest hit-and-run-api、just capture-mac-hit-and-run                                      | 札・負傷者・救急車・追うパトカー               |
| B10    | drive-tests checkWardens、ctest wardens-api、just check-mac-wardens・capture-mac-wardens | 監視員（来る・確認・撮影・標章・去る、昼と夜） |

- 音（サイレン・ローター・無線・呼びかけ・救急車）は、波形の高さと大きさを drive-tests で確かめただけで、どのバッチでも耳では確かめていない。
- 駐車監視員 2 人の姿は B10 で入れた。記録は [Mac 版の放置駐車](mac-parking-law.md) の「監視員の姿」。
- 外したまま: Y の投稿とナビのテレビ速報（⑤ ⑯ が口を用意したら ③ が結線する）、免許停止中の運転の検出、サーチライトの光の円錐、昇降式ライトバーと覆面の反転灯の動き、英語と中国語（⑲）。
- Mac だけの仮の値: 追いつきの 5 秒（heldUpS）、出し直しの 3 秒（sendAgainS）、車を替える 5 秒と半分（takeOverS・takeOverPart）、経路 6 通り（sendProbes）、負傷者の手前 5.5 m と 40 m・1 m と、来る道の最短 20 m（Emergency.cpp）、倒れた人と自転車の高さ（Assets.cpp）。ほかは各バッチの表にある。
