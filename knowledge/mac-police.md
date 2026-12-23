---
type: Reference
title: Mac 版の警察（追跡・路肩の停止・物語・行政処分の規則の移植）
description: Web 版の警察（パトロール・停止の呼びかけ・逃走の 3 段階・路肩の停止と窓口の会話・逮捕と後日の物語・行政処分）を Mac 版に移す記録（項目 ③）。B1 では、閾値・表・台詞を Web の 8 つの TS と ja.ts から native/PursuitRules.cmake でビルド時に読み、純粋なロジック（native/src/Pursuit.cpp）と単体テストだけを入れた。ゲームからはまだ呼ばない。B2 では検挙の台帳（未検挙・検挙・後日通知、吸収、刑事への切り替え）を Game に入れ、記録の時点で検挙する今の挙動を保った。どの TS から何を読むか、名前の無かった数を TS で名前付きにした一覧、文言の読み方、Web と違う所とその理由、確かめたこと。
tags: [traffic-law, i18n, testing]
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
sources:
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
