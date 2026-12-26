# AGENTS.md

このリポジトリで作業する AI エージェント（Claude Code / Codex / Antigravity など）への指示。

## 修正方針

- LLM や AI で修正する前に、ルールシステムで対応できるかどうかを必ず検討する。対応できる場合は、ルールシステムで修正する。
- 適用できるルールシステムがない場合は、必要に応じて新たに作成する。

## 画質の目標

- 遊べる**すべてのマップ**（東京 23 区・千葉市中央区など、これから増える範囲も含む）で、見本の「海沿いの踏切、西日」シーン（[artifact](https://claude.ai/artifact/FXbqoWB8B35kVjQSjeTLTW)、コードはプロジェクトの共有フォルダ `seaside-crossing/seaside-crossing.zip`）と同じ水準のフォトリアルな画質でドライブできることを目標にする（けいさん、2026-12-23）。
- 見本で効いているもの。描画を変えるときは、これらに近づくか遠ざかるかで判断する。
  - HDR の線形のまま描き、最後に 1 回だけトーンマップする。自動露出で白飛び・黒つぶれを避ける（太陽は除く）。
  - 間接光（照り返し・空の遮蔽）。日なたの路面や壁の暖かい照り返しが日陰に入り、通りの谷間は暗くなる。小さな隙間は AO。
  - 物理ベースの空と空気遠近。遠くの物ほど霞み、太陽の側は暖かく、反対側は青い。
  - 色温度の対比。日の当たる面は暖色、空の光だけの面は寒色。
  - 素材を均一にしない。錆・塩害の白化・アスファルトのひび/摩耗/補修・白線の剥がれ・雨だれ・苔などの使用感と経年変化を、場所に応じて変える。
  - ラフネスの差。乾いたアスファルト・コンクリート・砕石はマット、塗装・ガラス・磨かれたレール・濡れた面・水面は光る。
  - 実写のようなカメラとポストプロセス（手持ちの揺れ、ブルーム、ハレーション、レンズの歪み・色収差、控えめな被写界深度、粒子）。
- 特定の場所だけを手で作り込まない。場所による違いはデータとルール（「修正方針」）から決め、どのマップでも同じ仕組みで効くようにする。
- 確かめるときは 1 か所で終わらせず、複数のマップ・時刻・天気で撮り比べる（「多視点レビュー」の撮影を使う）。速さは Mac の実機で測り、重い場面は解像度の自動調整などで 60 fps 近くを保つ。

## モデリング

- Web 版の描画は **WebGPU のみ**。このリポジトリの `src/gpu/` を使う。Three.js と WebGL は使わず、フォールバックも追加しない。
- **Blender は一切使わない。** GUI・CLI・Python API（`bpy`）の利用や、`just` のレシピ・スクリプトを介した間接的な実行も禁止する。
- 建物や設備の立体形状は、寸法と配置のルールからコードで再現可能に生成する。既存の配布済みモデルはそのまま読み込める。
- 建物を一様な直方体で済ませない。用途・階数・外形に応じて、斜めから輪郭と陰影が変わる庇・床板・手すり・窓まわりなどを作り込む。近景の情報量は遠景の描画負荷と切り分け、全方位から確認する。
- ファイルとして出力するモデルは glb で `public/models/` に置き、`assets/manifest.yml` に名前と用途を登録する（`tests/assetManifest.test.ts` が検証する）。

## アセットの管理

詳細は [knowledge/asset-manifest.md](knowledge/asset-manifest.md)。

- `assets/` と `public/`（`public/data` のオープンデータを除く）に置くファイルは、すべて台帳 `assets/manifest.yml` に 1 件ずつ登録する。
  - 必須: `id`・`name`・`purpose`・`kind`・`files`・`made_by`・`source`・`license`・`used_by`。生成物は `generator`（スクリプトと justfile のレシピ）も書く。
  - 台帳に無いファイル、ファイルの無い台帳の行は `tests/assetManifest.test.ts`（`just check-assets`）で落ちる。
- アセットは生成スクリプトから作る（テクスチャは `scripts/textures/`）。再生成のレシピを justfile に置き、手作業の一点物を作らない。
- 外部から取り込むフォントなどは、取得元 URL を commit 固定にして SHA-256 を台帳の `remote` に記録する。
- 出典とライセンスは台帳に書き、ゲーム内の出典表示（`src/game/credits.ts`）にも載せる。
- 実在の団体・企業・人物のロゴ、紋章、名称、Google のストリートビュー・地図の画像は使わない。
  - 例外（都市高速、G6）: 出入口・JCT の名前、路線名（「都心環状線」「1号羽田線」）と路線記号（標識令 118の3 の枠の形。事業者独自の盾形は描かない）は実在のものを使う。事業者名は架空の「都市高速」（i18n キー `guide.operator`、ロゴなし）。
  - 都市高速の名前はすべて名称層 `src/game/roadNames.ts` を通す。実在の事業者名を綴ってよいのはこのファイルだけで、`tests/roadNames.test.ts` が src と `public/data` を検査する。`public/data/expressway` には事業者名を入れない。`public/data` の routes・junctions・police.json は OSM・警察のデータの実名を保持し、表示時に名称層の `displayPlace` で「都市高速」へ置き換える（テストの許可リストに理由つきで載せる）。
- 一覧は `just open-assets`（アセット管理画面 `assets.html`）で確認できる。

## 道路標識の追加

詳細は [knowledge/sign-system.md](knowledge/sign-system.md)。標識の定義は `src/signs/defs/*.ts` の 1 か所だけに書く（Python・ゲーム側に番号の一覧を書かない）。

1. 定義を 1 件足す（群のファイルへ。番号・名前は別表第一の表 `assets/signs/law-table.json` と一致させる）。図柄は `art: { by: "texture", file, paint }`。
   - 固定の図柄なら、描画関数を 1 つ `scripts/textures/signs/<群>.py` に足し、`paint: { fn: "<群>.<関数>", args }` で指す。数値や文言だけが違うなら既存の関数を引数で呼ぶ。
   - ゲームが配置するなら `game: { kind }`（必要なら `pick`・`gameValue`）を書く。
2. `just make-sign-registry`（registry.json・game.json・catalog.json を書き直す）。
3. `just make-sign-textures`（図柄を registry.json から描く。既存の PNG がバイト一致のまま変わらないことも `git status` で見る）。
4. `just run-tests tests/signRegistry.test.ts tests/signPlacement.test.ts` と `just check-assets`。

`just fetch-regs` で turn:lanes や通行禁止の規制時間（補助標識の文言）が変わったら `just rebuild-sign-assets`（レジストリ → 図柄 → どの定義にも無い図柄の削除）。

## スクリプト

- pnpm などの開発コマンドは直接実行せず、`just` 経由で実行する。再利用する操作は説明コメント付きのレシピにまとめる。
- `scripts/*.ts` は just レシピから tsx で実行する。`node scripts/<name>.ts`（Node の型除去）は enum・パラメータプロパティなど型除去で消せない構文や、拡張子なしの import で止まるため使わない。

## ログ

- ログは `src/log.ts` の `log()` / `warn()` / `error()` だけで書き、イベントは `src/logEvents.ts` に Zod スキーマを登録してから使う（`console.*` を直接呼ばない。テストが検査する）。詳細と jq での調べ方は [knowledge/logging.md](knowledge/logging.md)。
- 不具合を直すときは、ブラウザのコンソールではなく端末でログを読む：`just serve-dev` のページの行は `.qa/logs/` に溜まる。`just show-errors` で失敗の場所（TypeScript の行）と span を見つけ、`just trace-span <spanId>` で流れを読み、直したら `just print-repro-url` の URL で読み込み直して `just compare-logs` でその `uncaught_error` が `gone` になったことを確かめる（knowledge/logging.md「AI のデバッグループ」）。

## 多視点レビュー

詳細は [knowledge/review-loop.md](knowledge/review-loop.md)、手順は `.agents/skills/road-qa/SKILL.md`。

- 標識・信号・ランドマーク・高速道路・一般道の見た目は、視点表 `scripts/qa/views/<name>.json` で狙った物を毎周同じに撮って確かめる。`just serve-dev` を起動し、`just shoot-views signs`（名前は位置引数。base・port も位置引数で `just shoot-views signs "" http://localhost:5231/tokyo-od-game/`）で `.qa/views/<name>/round-NN/` に画像・各コマの JSON・コンタクトシート・run.json を書く。失敗したコマがあれば終了コード 1 で、その周は数えない（同じ番号で撮り直す）。
- 指摘は `.qa/reviews/<name>/round-NN.jsonl` に書く。毎周、観点と見たコマを書いた `review` 行が要る。指摘は Critical / Warning / Info で、id は周をまたいで同じものを使う。閉じるのは `fixed`、または理由を `fix` に書いた `wontfix` だけ。`just check-convergence signs` で判定する。完全に撮れた周で Critical / Warning の新規 0 が 2 周続き、open の Critical / Warning が無く、数値の探りが範囲内なら止める。6 周で収束しなければ設計へ差し戻す。
- 標識も WebGPU で描いたゲーム画面を視点表 `signs` で確かめる。
- カメラと対象の位置は開発ビルドの `window.__game.debug.camera` / `.targets` / `.signals` / `.settled`（`src/debug/viewHooks.ts`）で扱う。撮影スクリプトで private なフィールドを直接触らない。

- 建物と路上設備の 360° レビューでは `just make-panorama-views` で 7 表から地上の視点を集める。`just shoot-views panorama-central` のように各地区を撮り、`just check-convergence panorama-central` で上記と同じ基準で判定する。`just make-panorama-album` で撮影済みの全方位を `.qa/panorama.html` にまとめ、初回と最新を見比べる。`just verify-webgpu` で実機の描画を検証する。
- 信号機は `just shoot-views tokyo-junctions` で八重洲中央口前・大手町駅前・呉服橋を各 6 方向から撮り、`just check-convergence tokyo-junctions` で判定する。走行中の消失は静止画だけでは分からないため、道路の先読みをまたいで灯器と灯色が連続することも確かめる。
- 仕上げに `just check-panorama-review` で全地区の撮影座標・方角・時刻と目視記録を再照合する。画像の抜けや最新周の未判定を残したまま収束と扱わない。手順と写真の扱いは [WebGPU の全周確認](knowledge/webgpu-street-review.md) を参照。
- 東京駅周辺の比較は `just make-tokyo-footprints` → `just make-tokyo-views` でゲーム側の 500 地点を決め、同じ表のまま `tokyo-west`、`tokyo-east`、`tokyo-oblique`、`winter` を撮影・レビューする。`just make-tokyo-album` で初回と最新を比較し、最後に `just check-tokyo-review` で撮影位置と収束を確認する。
- Street View の確認は手動の `just check-tokyo-coverage` と `just check-streetview-coverage` に分ける。鍵は macOS Keychain から実行時だけ読み、ゲーム、コマンド引数、ログ、成果物には含めない。比較できる範囲は [東京駅の検証](knowledge/tokyo-camera-and-snow.md) を参照。

## 高速道路データ

- 高架の高速道路は `just make-expressway-data`（`scripts/expressway.ts`）で OSM から道路構造令の線形にコンパイルし、`public/data/expressway` に書く。法令値は `src/law/roadStandards.ts`（条文つき）、法令に無い仮定は `src/expressway/assumptions.ts`（未確認と明記）に分け、混ぜない。生成後は `just run-tests tests/expresswayData.test.ts` で T1〜T10 を確かめる。詳細は [knowledge/expressway-generation.md](knowledge/expressway-generation.md)。
- データのフォルダは配信形式 v6（P2.7-4）: `meta.json` はタイルの索引、タイルにチャンク・その run の要約・入口、`report.json` にビルドの記録（診断・閉鎖・run の詳しい要約・block の `dataHash`）、`ledger.json` に許容の台帳。ゲームは `report.json`・`ledger.json` を読まない。テストと道具は `scripts/expresswayFiles.ts` だけで読む（`XW_DATA_DIR` で別のフォルダ）。
- 作り直しの手順: `just make-expressway-data` → `just update-expressway-ledger`（データから事例を数え直し、台帳に追加しかしない）→ `just run-tests`。台帳に `new`（未判断）が出たら、その事例の `status`・`cap`（類型ごとの必須欄は `src/expressway/ledger.ts` の `CAP_FIELDS`）・`reason`・必要なら `qa` を `public/data/expressway/ledger.json` に書いて判断し、もう一度 `just update-expressway-ledger` を掛ける（`report.json` の診断の `allowed` を台帳から書き直す。作り直しは要らない）。許可の規則そのものは `src/expressway/allowlist.ts`（run の ID は書かない）。GSI の街路で数える 3 類型（foot-side-join・street-lane-over-cut・lane-in-site）は、作り直したら探りを掛けて一覧を渡す: `just check-expressway-feet public/data/expressway "--cases <a>"`・`just check-hole-lanes public/data/expressway "--cases <b>"`・`just check-expressway-lanes public/data/expressway "--cases <c>"` → `just update-expressway-ledger public/data/expressway "--feet <a> --lanes <b> --site-lanes <c>"`。一覧を渡さないと、run の block が変わった事例は `new` に戻る（探りを掛けていない印）。
  - `status` は `accepted`（受ける）・`wontfix`（理由つきで直さない）・`open`（直す予定の欠陥）。**`open` は継ぎ目の類型（`seam_step`・`seam_hole`・`merge_skipped`・`let_go`）だけに使う**: 診断から来る類型（重なり・`portal-open-cut`・`ramp-radius`・`layer-ambiguous`）を `open` にするとその診断が `allowed` にならず T10 が落ちる。
  - 件数が変わったら `budget` と見比べてから `just update-expressway-ledger public/data/expressway --write-budget` で締め直す。
- 全域・出荷範囲の計測は `just measure-expressway-area <label> [range] [below] [flags]`（既定 ship・pruned。`public/data` は触らず `.cache/expressway-area/<label>/` に生成し、スコアカードを `.qa/expressway/<label>.report.json` に書く）、前後の比較は `just compare-expressway-reports <a> <b>`。OSM の抽出は `src/expressway/extract.ts` の時刻・SHA-256 に固定し、`.cache/osm/kanto-<時刻>.osm.pbf` の写しを読む（`just fetch-regs` が更新する kanto-latest とは別。違えば flags に `--accept-extract`）。基準のスコアカード `tests/fixtures/expresswayScorecard.ship.json` は出荷範囲かコンパイラを変えたら `--baseline` で作り直す。
- 縦断の目的は既定で v2（P2.7-5、`compile.ts` の `OBJECTIVE_V2`）: DEM は凸凹なので路面を地表に追従させず、地表は床・天井と端点にだけ使い、目標は地表の上側包絡 + 標準桁下、勾配変化に L1。旧い目的 v1 は比較用で、`just measure-expressway-area <label> <range> pruned "--objective v1"` のように `--out` 付きでしか作れない（`public/data/expressway` には書けない）。前後の比較は `just compare-expressway-heights <a> <b>` と `just compare-expressway-reports <a> <b>`。
- 構造を高さから決める（P2.7-6 PR 1、`--structures height`、S6 PR 7c から既定。前の値 `--structures tags` は比較用で `--out` 必須、それだけで ground・touchdown・companions も前の値になり 7c の前の生成になる）: OSM で高架の run の区間を、解いた路面と測点の地表（中心線）から高架・盛土（`embankment`、橋脚なし・床版の縁から地表まで壁）・掘割（`cut`、P9 と同じ擁壁と地形の穴）に分け（`src/expressway/heightStructures.ts`、20 m 未満の出入りはならす）、境に `portals`、meta の `features` に `height-structures`。仮定の床（開けた地表の床・DEM に沈まない床）は最後の段（`assumedGive`）でだけ合否から外れる（それより前は今までどおり段を進める。高架でいられる所は高架のまま）。離隔が建築限界 + 桁高に 0.5 m 以内で足りない所は桁を薄くし（`GIRDER_MIN` 1.7 m、チャンクの `girder`、重なりの 1 段もその桁で判定）、盛土・掘割の下と地表端の近くで越えない道路は blocked。台帳の類型 `cut-stretch`・`embankment-stretch`・`thin-girder`（規則の上限は `assumptions.ts HEIGHT_STRUCTURES`）、検査 T13。例: `just measure-expressway-area <label> ship pruned`（7c の前と比べるなら `"--structures tags"`）。
- 地平 run（P2.7-6 PR 2、`--ground compile`、`--structures height` が前提、S6 PR 7c から既定。`--ground skip` は比較用で `--out` 必須）: 高架の run のある鎖の地平の区間も run にし（隣の高架・below run はそれを親とする seam）、中心線の地表の移動中央値 ±1.5 m の帯で解く（DEM は地表端だけ）。構造は区分（地表 + 0.3 m より低い所が掘割）、横切る道路は blocked。スコアカードの `ground` に本線の穴・出力されない below run・帯からの離れ・地平の追従、台帳は `ground-stretch`。地平 run と分合流でつながる below run は、その地平 run ごと S7 まで出力しない（PR 7c0、`compile.ts dropBelowJunctions`、スコアカードの `ground.belowJunctions`。seam だけでつながるものは出力する。`--below all` には掛からない）。例: `just measure-expressway-area <label> ship pruned`。
- 決定で高架にする区間（S6 PR 7c、`src/expressway/structureDecisions.ts` の `STRUCTURE_DECISIONS`）: 高さからは盛土だが、街路の車線が床版の下を通り main では高架だった区間（ユーザーの決定、数値つき）。盛土だけを高架にし、表の区間が盛土でなければビルドが止まる。盛土の床版の内に残る車線は `just check-expressway-lanes`（台帳の lane-in-site、上限つき）。
- 決定で出さない足（S6 PR 7c、`src/expressway/footDeferrals.ts` の `FOOT_DEFERRALS`）: 街路の中央帯を並走する地平 run の足で、ユーザーが視点つきで決めたものだけを表に 1 行ずつ書く（run・end・until・数値つきの reason・decidedBy・decidedAt・release）。規則ではない（並走の足を全部外す規則は本線を最大 1.89 m 動かすので R1）。表の行が並走でない足を指すとビルドが止まり、report.json の `ground.deferred` に出る。掘割の敷地に掛かる街路の車線は `just check-hole-lanes`（台帳の street-lane-over-cut）。
- 高さの組（P2.7-6 PR 3、S6 PR 7c から既定。`--touchdown mains`・`--companions off`・`--companion-weight` は比較用で `--out` 必須）: `--touchdown all` は同じ場所へ降りる組を全クラスで外し、地平 run への seam の端も降りる所に数える。`--companions on --companion-weight 1` は並走する本線（車線域の間 4 m 以内・200 m 以上・同じ layer）を 0.3 m 以内の軟らかい行で同じ高さに寄せる（スコアカードの `companions`、blocks とは併用しない）。台帳の merge_skipped は、レビューの判断が無く、同じ 2 本の重なりの事例が accepted で区間がその内なら従う（`by` に組の key）。
- 並走ランプの分離（P2.7-6 PR 4、計測専用で `--out` 必須・既定はデータ不変）: `--ramp-shift <m>`（既定の上限は `RAMP_SHIFT` の 3 m）は、成分全体を解いて、本線と分合流でつながるランプが車線域の上で未許可の高さ・一体化を手放す高さで離れる所を、ランプだけ本線から最大 m（ずらす側の空きで頭打ち）離して解き直し、悪化した鎖は戻す（compile.ts `solveWithRampShift`、3 回解く、run の要約に `rampShiftM`・`rampShiftCapM`、blocks とは併用しない）。`--nose-surface overlap` は分合流でつながる組を重なる間ずっと同一面にする。どちらも条件に届かず採っていない（knowledge「P2.7-6 PR 4」）。未許可の重なりの 5 区分は `just count-overlap-shapes <label> [基準]`。
- 分合流で本線が譲らない（P2.7-6 PR 6、計測専用で `--out` 必須・既定はデータ不変）: `--hold-mains on` は、ランプの取付き ±300 m で本線が自分だけで解いた線から 5 cm を超えて外れた分をランプの軟らかい外れに数え、ランプの段を先に進める（compile.ts `solveComponent`、`HOLD_MAINS`、blocks とは併用しない）。分合流の σ が下がらず採っていない（knowledge「P2.7-6 PR 6」）。
- 床版の走行の確認は経路表 `scripts/qa/deckRoutes.ts`（run と run 距離で書くので、作り直しでチャンク ID が変わっても壊れない）を `just check-deck-drive <label> <route>` で走らせる（`just serve-dev` が要る。route を省くと `shibakoen-shiodome`、`all` で全経路）。経路: `shibakoen-shiodome`（P3 の一定速）、`auto-shibakoen-shiodome`・`auto-shiodome-shibakoen`（P6 の自動運転）、`rainbow-upper-east`・`-west`・`rainbow-lower-east`・`-west`（P7）、`daiba-exit`（台場出口）、`azabudai-tunnel`（P9）、`haneda-up-seam`・`haneda-down-seam`・`shiodome-approach-in`・`shiodome-approach-out`（S6 PR 7c の地平 run の seam）。合否は `scripts/qa/deckDriveVerdict.ts`（落下・停止・建物との交差・目標速度から 15 km/h 超の落ち込み・終点・床版の上の max |dy| 0.15 m、自動運転は到着と違反 0）。事故・検挙で invalid の回は数えず 3 回まで撮り直す。
- 街路の走行の確認は場所の表 `scripts/qa/streetPlaces.ts`（run と run 距離、壁際は横の m、対照は緯度経度）を `just check-street-drive <label> [ids]` で走らせる（自動運転で 40 m 手前から 40 m 先まで、`.qa/street-drive-<label>/<id>.json`、同じデータ・事例の一覧・baseline の結果は飛ばす）。合否は `scripts/qa/streetDriveVerdict.ts`（到着 10 m・地面からの高さ 0.4〜1.3 m・respawn・建物・止まり、測った数 0 も不合格）。全部の不合格の全部の点が探りの事例の内なら `known`、`--baseline <main の結果>` で main のその場所の不合格の種類に収まる不合格は `known-main`。どちらも合格に数えない。終了コードは失敗 1・invalid 2・まだ結果の無い場所 5・known 3・known-main だけ 4・baseline を読めない 6。
  - S7-6 などデータを変える PR の線は「main の結果に無い不合格 0」。**main の結果は、main の checkout を main のデータで走らせた物**（main の worktree で `just check-street-drive main-<label>`、その `.qa/street-drive-main-<label>` を `--baseline` に渡す。道具は main の `summary.json` の回の結果だけを読む）。同じ新しいデータを main のコードで走らせた物ではない。
- 計測のフォルダで走らせる・撮るときは、`just serve-expressway-data <dir> [port]`（開発サーバーが `XW_DATA_DIR` のフォルダを `data/expressway/` として配る、`scripts/xwDataServe.ts`）と、同じ `XW_DATA_DIR` を付けた道具で。道具は走る前に、ページの meta.json と全部のタイルが自分の読むフォルダと同じかを確かめる（`scripts/qa/servedData.ts`、違えば止まる。別の worktree のサーバーで走らせるなら、道具にも `XW_DATA_DIR=<その worktree>/public/data/expressway`）。本番のビルドと `serve-qa-bundle` は `public/data/expressway` のまま。別の worktree の `public/data/expressway` へ写す方法は使わない。
- 事業者の実名（首都高など）は `public/data/expressway` とゲームの表示に入れない（ゲームでは架空名「都市高速」）。routes・junctions・police.json は実名を保持し表示時に置換する（`tests/roadNames.test.ts`）。
