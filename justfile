set positional-arguments

# 利用できるレシピ一覧を表示する
default:
    @just --list

# macOS 版を Apple の SDK と C++20 で構成する（初回だけ固定したソースを取得）
configure-mac:
    env -u SDKROOT -u DEVELOPER_DIR -u MACOSX_DEPLOYMENT_TARGET -u CFLAGS -u CXXFLAGS -u LDFLAGS cmake -S native -B .cache/mac/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=/usr/bin/clang -DCMAKE_CXX_COMPILER=/usr/bin/clang++ -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0

# Web 版の道路計算を、Mac 版のアプリが読む 1 ファイルにまとめる（Web 版の道路の計算が変わったときだけ作り直す）
build-web-roads:
    @test -f .cache/shared-roads/web-roads.js -a -f .cache/shared-roads/web-roads.json -a -z "$(find src scripts/sharedRoads -name '*.ts' -newer .cache/shared-roads/web-roads.json -print -quit 2>/dev/null)" || node --import tsx scripts/sharedRoads/build.ts .cache/shared-roads/web-roads.js

# Metal 版を out/Tokyo Open Drive.app にまとめ、ローカル署名する
build-mac: build-web-roads
    test -f .cache/mac/build/build.ninja || just configure-mac
    env -u SDKROOT -u DEVELOPER_DIR cmake --build .cache/mac/build --parallel 4 --target package-mac

# デスクトップ版を起動する
run-mac: build-mac
    open "out/Tokyo Open Drive.app"

# macOS 版の走行試験・計測に使う実行ファイルをビルドする
build-mac-tests: build-mac
    env -u SDKROOT -u DEVELOPER_DIR cmake --build .cache/mac/build --parallel 4 --target drive-tests

# macOS 版の道路・モデル・走行ロジックを GPU なしで検証する
test-mac: build-mac-tests
    ctest --test-dir .cache/mac/build --output-on-failure

# Web 版の現像（photoDevelop.ts）の結果を、Mac 版の単体検査が比べる控え tests/fixtures/photoDevelop.json に書き出す
make-photo-fixture:
    pnpm exec tsx scripts/photoFixture.ts

# 加減速・旋回・坂のすれ違い・衝突・合流・歩行者の横断を反復計測し、結果を JSON で出力する
measure-physics:
    @just build-mac-tests >&2
    @mkdir -p .qa/mac
    @.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --measure-physics 2>.qa/mac/physics.log || { tail -n 1 .qa/mac/physics.log >&2; exit 1; }

# 同梱の道路だけで全出発地間を走り、到着、停車後の操作返却、未完了を分けて記録する
measure-offline-routes:
    @just build-mac-tests >&2
    @mkdir -p .qa/mac
    @.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --measure-offline-routes 2>.qa/mac/offline-routes.log || { tail -n 1 .qa/mac/offline-routes.log >&2; exit 1; }
    @cmake -DAPP=out/drive -DLOG=.qa/mac/offline-routes.log -DMIN_ARRIVALS=16 -P native/tests/CheckRoute.cmake >&2

# 東京駅・銀座間の往復に必要な地図タイルを取得して走行を記録する
record-mac-route tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/ginza.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/survey-live >.qa/mac/survey-live.jsonl
    @out/drive --check-schema response .qa/mac/survey-live.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/survey-live/latest.jsonl -P native/tests/CheckRoute.cmake

# 保存済み地図で同じ往復を再生し、通信なしで到着・接触・違反を検査する
check-mac-route tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/ginza.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/survey-replay >.qa/mac/survey-replay.jsonl
    @out/drive --check-schema response .qa/mac/survey-replay.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/survey-replay/latest.jsonl -P native/tests/CheckRoute.cmake

# 東京駅・秋葉原・銀座・東京タワー・芝公園の8経路と日本橋浜町の専用通行帯の1経路（計9経路）を走り地図を記録する
record-mac-routes tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/city-routes.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/city-live >.qa/mac/city-live.jsonl
    @out/drive --check-schema response .qa/mac/city-live.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/city-live/latest.jsonl -DEXPECTED=9 -DBUS_HELD=ON -P native/tests/CheckRoute.cmake

# 保存済み地図の9経路で到着・停車位置・接触・違反と専用通行帯を避けた経路を検査する
check-mac-routes tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/city-routes.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/city-replay >.qa/mac/city-replay.jsonl
    @out/drive --check-schema response .qa/mac/city-replay.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/city-replay/latest.jsonl -DEXPECTED=9 -DBUS_HELD=ON -P native/tests/CheckRoute.cmake

# 保存済み地図で巡回車ありの東京駅・銀座の往復を走り、到着・接触・違反と巡回車の出現数を検査する
check-mac-police-routes tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/ginza-police.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/police-routes >.qa/mac/police-routes.jsonl
    @out/drive --check-schema response .qa/mac/police-routes.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/police-routes/latest.jsonl -DMIN_POLICE_SPAWNS=6 -P native/tests/CheckRoute.cmake

# 小雨・雨の各11経路（銀座往復と市内9経路）で一般車と歩行者を有効にし、到着・停車位置・接触・違反を検査する
check-mac-weather tiles=".qa/mac/tiles": build-mac
    @cmake -DAPP=out/drive -DTILES={{ quote(tiles) }} -P native/tests/CheckWeather.cmake

# 芝公園の地下道の地形を記録して両方向に走る（保存後は live を付けずに再生できる）
record-mac-underpass tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/underpass.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/underpass-live >.qa/mac/underpass-live.jsonl
    @out/drive --check-schema response .qa/mac/underpass-live.jsonl
    @out/drive --check-schema log .qa/mac/underpass-live/latest.jsonl

# 保存した地図だけで、地下道の進行方向・通り抜け・地上への復帰を両方向で検証する
check-mac-underpass tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/underpass.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/underpass >.qa/mac/underpass.jsonl
    @out/drive --check-schema response .qa/mac/underpass.jsonl
    @out/drive --check-schema log .qa/mac/underpass/latest.jsonl

# 銀座の橋を両方向に渡り、芝園橋も走って検査用の公開地図を保存する
record-mac-bridges tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/bridges.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/bridges-live >.qa/mac/bridges-live.jsonl
    @out/drive --check-schema response .qa/mac/bridges-live.jsonl
    @out/drive --check-schema log .qa/mac/bridges-live/latest.jsonl

# 保存済み地図で一般道の橋を通り抜け、桁上の高さと対岸への到達を検査する
check-mac-bridges tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/bridges.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/bridges >.qa/mac/bridges.jsonl
    @out/drive --check-schema response .qa/mac/bridges.jsonl
    @out/drive --check-schema log .qa/mac/bridges/latest.jsonl

# 麻布台の高架から掘割・トンネルを抜け、道路の階層・高さ・昼間の自動点灯を検査する
check-mac-expressway tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/expressway.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/expressway >.qa/mac/expressway.jsonl
    @out/drive --check-schema response .qa/mac/expressway.jsonl
    @out/drive --check-schema log .qa/mac/expressway/latest.jsonl

# 芝公園入口と汐留入口の手前の街路から本線まで自動運転で上がり、必要な地図を取得して保存する
record-mac-entrances tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/entrances.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/entrances-live >.qa/mac/entrances-live.jsonl
    @out/drive --check-schema response .qa/mac/entrances-live.jsonl
    @out/drive --check-schema log .qa/mac/entrances-live/latest.jsonl
    @cmake -DRESULTS=.qa/mac/entrances-live.jsonl -DLOG=.qa/mac/entrances-live/latest.jsonl -P native/tests/CheckEntranceBoards.cmake

# 保存した地図の2つの入口で、手前の街路の車線への着地と 103-A・104 の板（板だけは台場の入口も）、街路からランプを上がって本線に出るまでの違反・接触を検査する
check-mac-entrances tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/entrances.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/entrances >.qa/mac/entrances.jsonl
    @out/drive --check-schema response .qa/mac/entrances.jsonl
    @out/drive --check-schema log .qa/mac/entrances/latest.jsonl
    @cmake -DRESULTS=.qa/mac/entrances.jsonl -DLOG=.qa/mac/entrances/latest.jsonl -P native/tests/CheckEntranceBoards.cmake

# 柱と歩道の5地点の検査に必要な公開地図を取得し、配置結果を記録する
record-mac-streets tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/streets.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/streets-live >.qa/mac/streets-live.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/streets-live.jsonl -DLOG=.qa/mac/streets-live/latest.jsonl -P native/tests/CheckStreets.cmake

# 保存した地図の5地点で、柱と走行車線・渡り口・建物の重なりを描画せずに検査する
check-mac-streets tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/streets.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/streets >.qa/mac/streets.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/streets.jsonl -DLOG=.qa/mac/streets/latest.jsonl -P native/tests/CheckStreets.cmake

# 電柱の検査（高円寺・銀座・浅草・丸の内）に必要な公開地図（柱が読む 5×5 の PLATEAU 道路タイルを含む）を取得し、配置結果と撮影を記録する
record-mac-poles tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/poles.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/poles-live >.qa/mac/poles-live.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/poles-live.jsonl -DLOG=.qa/mac/poles-live/latest.jsonl -P native/tests/CheckPoles.cmake

# 保存した地図で電柱の本数・地区と幹線と歩く人の線・作り直し（時刻と中心）の不変を検査して撮影し、シェーダー検証付きで電線を両方の描画で描く
check-mac-poles tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/poles.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/poles >.qa/mac/poles.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/poles.jsonl -DLOG=.qa/mac/poles/latest.jsonl -P native/tests/CheckPoles.cmake
    @for renderer in direct metal4; do env TOKYO_RENDERER=$renderer MTL_DEBUG_LAYER=1 MTL_SHADER_VALIDATION=1 MTL_SHADER_VALIDATION_REPORT_TO_STDERR=1 MTL_SHADER_VALIDATION_ABORT_ON_FAULT=1 out/drive --script native/tests/poles-shaders.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/poles-shaders >.qa/mac/poles-shaders.jsonl 2>.qa/mac/poles-shaders.err || { grep -A3 'Invalid' .qa/mac/poles-shaders.err; tail -5 .qa/mac/poles-shaders.err; exit 1; }; out/drive --check-schema response .qa/mac/poles-shaders.jsonl || exit 1; grep -q '"event":"utility_poles_placed".*"spans":[1-9]' .qa/mac/poles-shaders/latest.jsonl || { echo "No wires hung for the shader check ($renderer)"; exit 1; }; echo "Shader validation drew the wires at 高円寺 ($renderer)"; done

# 架空のチェーンの店先・屋上の設備・袖看板の検査（銀座・秋葉原・芝公園・御徒町・西新宿・渋谷）に必要な公開地図を取得し、配置結果と撮影を記録する
record-mac-townscape tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/townscape.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/townscape-live >.qa/mac/townscape-live.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/townscape-live.jsonl -DLOG=.qa/mac/townscape-live/latest.jsonl -DCAPTURES=24 -P native/tests/CheckTownscape.cmake

# 保存した地図で架空のチェーンの店先・柱の看板・給油所の屋根が車道・渡り口・建物・柱に重ならないこと、屋上の設備が天面からはみ出さず重ならず床版に入らないこと、袖看板が低すぎず高すぎず出すぎず建物・柱・高架に当たらないことを検査して、袖看板を含む昼・夜・雨・深夜を撮影する
check-mac-townscape tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/townscape.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/townscape >.qa/mac/townscape.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/townscape.jsonl -DLOG=.qa/mac/townscape/latest.jsonl -DCAPTURES=24 -P native/tests/CheckTownscape.cmake

# 全出発地点で目的地なしの自動運転を始め、発進直後の接触と違反を検出する
check-mac-departures tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/departures.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/departures >.qa/mac/departures.jsonl
    @out/drive --check-schema response .qa/mac/departures.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/departures/latest.jsonl -DEXPECTED=0 -P native/tests/CheckRoute.cmake

# 千葉駅から千葉県庁まで自動運転し、千葉駅前大通りの規制を確かめて、使った地図を保存する（check-mac-departures の千葉駅もこの地図で走る）
record-mac-chiba tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/chiba.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/chiba-live >.qa/mac/chiba-live.jsonl
    @out/drive --check-schema response .qa/mac/chiba-live.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/chiba-live/latest.jsonl -DEXPECTED=1 -P native/tests/CheckRoute.cmake

# 保存した地図だけで千葉駅からの同じ走行を再生し、到着・接触・違反と千葉駅前大通りの規制を検査する
check-mac-chiba tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/chiba.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/chiba-replay >.qa/mac/chiba-replay.jsonl
    @out/drive --check-schema response .qa/mac/chiba-replay.jsonl
    @cmake -DAPP=out/drive -DLOG=.qa/mac/chiba-replay/latest.jsonl -DEXPECTED=1 -P native/tests/CheckRoute.cmake

# 保存済み地図の全出発地で無作為な行程を晴れと雨で自動運転し、合図不履行・進路変更禁止・信号無視・一時不停止・安全運転義務違反・街路の 6 規則（速度超過・逆走・通行止め・右側通行・徐行・通行帯違反）を自分で記録せず、条件（専用通行帯の左端に数えられる時間を含む）が閾値の 3/4 まで続かないことを検査する（交通を切って走るので優先通行帯は見ない。出発地ごとに first 番目から trips 番目まで。調整に使っていない行程は first で選ぶ。hour を渡すとその時刻の規制で走る。例: 7.7667 でバスの専用通行帯が有効な 7:46。既定は 13:00）
check-mac-trips tiles=".qa/mac/tiles" trips="80" first="1" hour="": build-mac-tests
    @mkdir -p .qa/mac
    @.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --check-pilot-trips {{ quote(tiles) }} {{ trips }} {{ first }} {{ quote(hour) }} >.qa/mac/pilot-trips.jsonl 2>.qa/mac/pilot-trips.log || { grep -Ev '"pilot_trips_start"|"pilot_trip_driven"' .qa/mac/pilot-trips.jsonl | tail -n 5 >&2; tail -n 1 .qa/mac/pilot-trips.log >&2; exit 1; }
    @tail -n 1 .qa/mac/pilot-trips.jsonl

# 保存済みの地図の全出発地で days 日分（2026-01-01 から）の可搬式オービスを置き、三脚が車線の中や車線から LANE_CLEAR（0.3 m）以内に立たないことを検査する（立った台は portable_lanes_unit の行に、どの道の車線かと共に出る）
check-mac-tripods tiles=".qa/mac/tiles" days="365": build-mac-tests
    @mkdir -p .qa/mac
    @.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --check-portable-lanes {{ quote(tiles) }} {{ days }} >.qa/mac/portable-lanes.jsonl 2>.qa/mac/portable-lanes.log || { grep '"portable_lanes_unit"' .qa/mac/portable-lanes.jsonl | head -n 5 >&2; tail -n 1 .qa/mac/portable-lanes.jsonl >&2; tail -n 1 .qa/mac/portable-lanes.log >&2; exit 1; }
    @tail -n 1 .qa/mac/portable-lanes.jsonl

# 保存済みの地図の全出発地で駐車・駐停車禁止の路上に車を置き、駐車監視員の道が壁・柱・建物・車に入らないこと、立つ所が車道でないこと、車道を渡るのが脇道の幅までなことを検査し、描ける割合と計画の時間を出す
check-mac-wardens tiles=".qa/mac/tiles": build-mac-tests
    @mkdir -p .qa/mac
    @.cache/mac/build/drive-tests "out/Tokyo Open Drive.app/Contents/Resources" --check-wardens {{ quote(tiles) }} >.qa/mac/wardens.jsonl 2>.qa/mac/wardens.log || { tail -n 5 .qa/mac/wardens.jsonl >&2; tail -n 1 .qa/mac/wardens.log >&2; exit 1; }
    @tail -n 1 .qa/mac/wardens.jsonl

# 出発地の地図と広域地図（地理院の標準地図・遊べる範囲・印・検索・範囲外の拒否）を撮り、使った地図タイルを保存する
record-mac-maps tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/maps.jsonl --live --tiles {{ quote(tiles) }} --out .qa/mac/maps-live --logs .qa/mac/maps-live >.qa/mac/maps-live.jsonl
    @out/drive --check-schema response .qa/mac/maps-live.jsonl
    @out/drive --check-schema log .qa/mac/maps-live/latest.jsonl

# 保存済みの地図タイルだけで出発地の地図と広域地図を撮り直し、見えるタイルに欠けが無いことを検査する
check-mac-maps tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/maps.jsonl --tiles {{ quote(tiles) }} --out .qa/mac/maps --logs .qa/mac/maps >.qa/mac/maps.jsonl
    @out/drive --check-schema response .qa/mac/maps.jsonl
    @out/drive --check-schema log .qa/mac/maps/latest.jsonl

# 同梱の地図の運転席で加速・制動・旋回を撮り、応答とログのスキーマと旋回中の画面の傾きを検査する
check-mac-cabin: build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/cabin.jsonl --logs .qa/mac/cabin >.qa/mac/cabin.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/cabin.jsonl -DLOG=.qa/mac/cabin/latest.jsonl -P native/tests/CheckCabin.cmake

# 同梱の地図で夜・運転席・昼のブルームと走行・旋回のブラーを撮り、明るさの増分・ブレーキ灯のにじみ・計器を覆わないこと・ブラーの流れと消失点の鮮明さを画素で検査する
check-mac-optics: build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/optics.jsonl --logs .qa/mac/optics >.qa/mac/optics.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/optics.jsonl -DLOG=.qa/mac/optics/latest.jsonl -DIMAGE=ON -P native/tests/CheckOptics.cmake

# 同梱の地図で街路樹を 6 日付撮り、1 月の落葉（影ごと畳む）・6 月の緑・11 月のいちょうの黄を画素で検査する
check-mac-seasons: build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/seasons-capture.jsonl --logs .qa/mac/seasons-logs >.qa/mac/seasons.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/seasons.jsonl -DLOG=.qa/mac/seasons-logs/latest.jsonl -P native/tests/CheckSeasonsCapture.cmake

# 通行人の写真の現像（photo.jsonl: 昼・ドラレコ・縦長のスマホ・夜）を保存済みの地図で撮り、JPEG の大きさ・自動露出の上下限と夜の持ち上げ・粒状・同じ要求で同じ写真になることを検査する
check-mac-photo tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @rm -rf .qa/mac/photo-shots
    @out/drive --script native/tests/photo.jsonl --tiles {{ quote(tiles) }} --out .qa/mac/photo-shots --logs .qa/mac/photo-logs >.qa/mac/photo.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/photo.jsonl -DLOG=.qa/mac/photo-logs/latest.jsonl -P native/tests/CheckPhoto.cmake

# 事故対応の札・倒れた負傷者・来る救急車・ひき逃げの追跡・逮捕画面を hit-and-run.jsonl で撮り、応答とログのスキーマと PNG が 8 枚あることを確かめる
capture-mac-hit-and-run: build-mac
    @mkdir -p .qa/mac
    @rm -rf .qa/mac/hit-and-run .qa/mac/hit-and-run-shots
    @out/drive --script native/tests/hit-and-run.jsonl --logs .qa/mac/hit-and-run --out .qa/mac/hit-and-run-shots >.qa/mac/hit-and-run.jsonl
    @out/drive --check-schema response .qa/mac/hit-and-run.jsonl
    @out/drive --check-schema log .qa/mac/hit-and-run/latest.jsonl
    @test "$(ls .qa/mac/hit-and-run-shots/*/*.png | wc -l)" -eq 8

# 駐車監視員が来る・車の横で確かめる・撮影する・標章を貼る・去るのを昼と夜に wardens.jsonl で撮り、応答とログのスキーマと PNG が 11 枚あることを確かめる
capture-mac-wardens: build-mac
    @mkdir -p .qa/mac
    @rm -rf .qa/mac/wardens-logs .qa/mac/wardens-shots
    @out/drive --script native/tests/wardens.jsonl --logs .qa/mac/wardens-logs --out .qa/mac/wardens-shots >.qa/mac/wardens-run.jsonl
    @out/drive --check-schema response .qa/mac/wardens-run.jsonl
    @out/drive --check-schema log .qa/mac/wardens-logs/latest.jsonl
    @test "$(ls .qa/mac/wardens-shots/*/*.png | wc -l)" -eq 11

# 警察の物語パネル 15 種と逮捕画面を police-story.jsonl で撮り、応答とログのスキーマと story-*.png が 15 枚以上あることを確かめる
capture-police-story: build-mac
    @mkdir -p .qa/mac
    @rm -rf .qa/mac/police-story .qa/mac/police-story-shots
    @out/drive --script native/tests/police-story.jsonl --logs .qa/mac/police-story --out .qa/mac/police-story-shots >.qa/mac/police-story.jsonl
    @out/drive --check-schema response .qa/mac/police-story.jsonl
    @out/drive --check-schema log .qa/mac/police-story/latest.jsonl
    @test "$(ls .qa/mac/police-story-shots/*/*-story-*.png | wc -l)" -ge 15

# 同梱の地図で第二京浜のオービスのストロボの窓を夜と昼に正面から撮り、休止色が Web の暗い赤（LENS_REST）で光らないことを画素で検査する
check-mac-orbis: build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/orbis-capture.jsonl --logs .qa/mac/orbis-capture-logs >.qa/mac/orbis-capture.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/orbis-capture.jsonl -DLOG=.qa/mac/orbis-capture-logs/latest.jsonl -P native/tests/CheckOrbisCapture.cmake

# 保存済みの地図の出発地の水で、API の潮位（平均・+0.9 m・−1.2 m）どおりに水面の高さが変わるかを検査し、芝の古川の水際を +0.9 m と −1.2 m で撮って水面が画面上で護岸を上下するかを画素で検査する
check-mac-tide tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @cmake -DAPP=out/drive -DSCRIPT=native/tests/tide.jsonl -DTILES={{ quote(tiles) }} -DREQUIRE_WATER=ON -DDIR=.qa/mac/tide -P native/tests/CheckTide.cmake
    @out/drive --script native/tests/tide-capture.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/tide-capture-logs >.qa/mac/tide-capture.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/tide-capture.jsonl -DLOG=.qa/mac/tide-capture-logs/latest.jsonl -P native/tests/CheckTideCapture.cmake

# 東京駅と日比谷公園を俯瞰・ボンネット・運転席（夜・雨）で撮り、地面の航空写真（地理院 全国最新写真・PLATEAU オルソ・模様・なし）に必要なタイルを取得して保存する
record-mac-ground tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/ground-views.jsonl --live --tiles {{ quote(tiles) }} --logs .qa/mac/ground-live >.qa/mac/ground-live.jsonl
    @out/drive --check-schema response .qa/mac/ground-live.jsonl
    @out/drive --check-schema log .qa/mac/ground-live/latest.jsonl

# 保存したタイルだけで同じ撮影を再生し、地面の航空写真のチャンク数・タイル数・欠けを検査する（撮影は .qa/mac/api に残る）
check-mac-ground tiles=".qa/mac/tiles": build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/ground-views.jsonl --tiles {{ quote(tiles) }} --logs .qa/mac/ground >.qa/mac/ground.jsonl
    @out/drive --check-schema response .qa/mac/ground.jsonl
    @out/drive --check-schema log .qa/mac/ground/latest.jsonl

# JSON Schema の定義・要求・応答・構造化ログ・録画再生を実行ファイルで検査する
lint-schema: build-mac
    ctest --test-dir .cache/mac/build --output-on-failure -R '^schema-'

# JSON または JSON Lines を検査する（kind は request・response・log・benchmark）
check-schema kind file:
    @just build-mac >&2
    out/drive --check-schema {{ quote(kind) }} {{ quote(file) }}

# 1 行 1 命令の JSON を標準入力から受け取る（標準出力は応答のみ）
run-mac-api:
    @just build-mac >&2
    @out/drive --api

# 同じユーザーから CLI で操作できるテスト用の別ウインドウを開く
start-mac-session name="demo": build-mac
    out/drive --serve {{ quote(name) }} --window

# シナリオの操作とアサーションを順に実行する
run-mac-scenario path="native/tests/drive.jsonl":
    @just build-mac >&2
    @out/drive --script {{ quote(path) }}

# スナップショットと同じ操作を構造化ログから再生する
replay-mac-log path=".qa/logs/latest.jsonl":
    @just build-mac >&2
    @out/drive --replay {{ quote(path) }}

# Apple Clang の PCH は LLVM と互換性が無いため、解析専用のコンパイルデータベースを作る
lint-mac:
    env -u SDKROOT -u DEVELOPER_DIR -u MACOSX_DEPLOYMENT_TARGET -u CFLAGS -u CXXFLAGS -u LDFLAGS cmake -S native -B .cache/mac/tidy -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=/usr/bin/clang -DCMAKE_CXX_COMPILER=/usr/bin/clang++ -DCMAKE_OSX_DEPLOYMENT_TARGET=14.0 -DCMAKE_DISABLE_PRECOMPILE_HEADERS=ON -DCMAKE_OSX_SYSROOT="$(env -u SDKROOT -u DEVELOPER_DIR /usr/bin/xcrun --sdk macosx --show-sdk-path)"
    printf '%s\0' native/src/*.cpp native/tests/*.cpp native/tools/*.cpp | xargs -0 -n 1 -P 3 env -u SDKROOT -u DEVELOPER_DIR "$(command -v clang-tidy-unwrapped || command -v clang-tidy)" -p .cache/mac/tidy --warnings-as-errors='*'

# C++ とテストを clang-format で整える
format-mac:
    clang-format -i native/src/*.cpp native/src/*.hpp native/tests/*.cpp native/tools/*.cpp

# Web 版の道路計算（computeRoadNetwork と planMarkings）を JavaScriptCore で動く 1 ファイルにまとめ、Mac 版と比べる開発用ツールをビルドする（アプリには入らない、knowledge/shared-road-computation.md）
build-shared-roads: build-mac
    pnpm exec tsx scripts/sharedRoads/build.ts .cache/shared-roads/roads.js
    env -u SDKROOT -u DEVELOPER_DIR cmake --build .cache/mac/build --parallel 4 --target shared-roads

# 1 か所の道路を Web 版と Mac 版の計算で作り、形・車線・白線の差と所要時間を .qa/shared-roads に書く（無い地図は tiles に取得する。flags に --expressway、--runs 10 など）
compare-shared-roads name="ginza" lat="35.67039" lon="139.76759" tiles=".qa/shared-roads/tiles" flags="": build-shared-roads
    @mkdir -p .qa/shared-roads
    .cache/mac/build/shared-roads-jit "out/Tokyo Open Drive.app/Contents/Resources" {{ quote(tiles) }} .cache/shared-roads/roads.js {{ lat }} {{ lon }} .qa/shared-roads/{{ name }}.json --fetch {{ flags }} 2>.qa/shared-roads/{{ name }}.log || { tail -n 2 .qa/shared-roads/{{ name }}.log >&2; exit 1; }
    uv run scripts/sharedRoads/compare.py .qa/shared-roads {{ name }}=.qa/shared-roads/{{ name }}.json

# Mac 版のアプリの中で動く Web 版の道路計算を 1 か所のまわりで繰り返し、時間とメモリ（実行前・最大・後）を JSON で出力する（保存済みの地図が要る）
measure-web-roads lat="35.6740" lon="139.7702" runs="7" tiles=".qa/mac/tiles": build-mac
    @env -u SDKROOT -u DEVELOPER_DIR cmake --build .cache/mac/build --parallel 4 --target web-roads >&2
    @.cache/mac/build/web-roads "out/Tokyo Open Drive.app/Contents/Resources" {{ quote(tiles) }} {{ lat }} {{ lon }} {{ runs }} 2>/dev/null

# Core ML の演算割り当て、天空遮蔽の CPU 版との誤差と速度を調べる
check-ane: build-mac
    out/drive --check-ane

# Metal 4 と直接描画を同じ視点・天候で比較し、画素差と描画命令を検査する
check-renderers: build-mac
    env MTL_DEBUG_LAYER=1 out/drive --compare-renderers --out .qa/mac/compare
    out/drive --check-schema log .qa/logs/latest.jsonl
    env MTL_DEBUG_LAYER=1 MTL_SHADER_VALIDATION=1 MTL_SHADER_VALIDATION_REPORT_TO_STDERR=1 MTL_SHADER_VALIDATION_ABORT_ON_FAULT=1 out/drive --compare-renderers --out .qa/mac/compare-shaders
    out/drive --check-schema log .qa/logs/latest.jsonl

# 描画を測定する（backend は auto・direct・metal4、mode は throughput・latency・stages）
measure-renderer backend="auto" preset="drive" mode="throughput" frames="600":
    @just build-mac >&2
    @out/drive --benchmark --renderer {{ quote(backend) }} --preset {{ quote(preset) }} --mode {{ quote(mode) }} --frames {{ quote(frames) }} --out .qa/mac/benchmark

# 遠くの車の光を夜・昼、遠・近・なしで撮り、描いた枠の数と地平の下の帯の明るさを検査する
check-mac-farlights: build-mac
    @mkdir -p .qa/mac
    @out/drive --script native/tests/farlights.jsonl --logs .qa/mac/farlights >.qa/mac/farlights.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/farlights.jsonl -DLOG=.qa/mac/farlights/latest.jsonl -P native/tests/CheckFarLights.cmake

# 画質の高・低・最高と影の大きさ、雨の夜の空の映り込み・夜の窓・雨の路面の切り替え、晴れの昼と保存の地図のアンダーパスの映り込みなし、晴れの昼と夜の夜の窓 lit・flat の店先を Metal 4 と直接描画で撮り、MSAA・影の解像度・ブルーム・雨粒・各面の段の実効値、作り直した影の地図と映り込みで同じ絵になること、明るさの増減、リプレイが今の画質で描くことを検査し、低の設定で 2 つの描画経路をシェーダー検証つきで比較する（撮影は通ったら消す）
check-mac-graphics tiles=".qa/mac/tiles": build-mac
    @rm -rf .qa/mac/graphics-shots
    @mkdir -p .qa/mac/graphics-shots
    @out/drive --script native/tests/graphics.jsonl --out .qa/mac/graphics-shots --logs .qa/mac/graphics >.qa/mac/graphics.jsonl
    @out/drive --script native/tests/studio-underpass.jsonl --tiles {{ quote(tiles) }} --out .qa/mac/graphics-shots --logs .qa/mac/studio-underpass >.qa/mac/studio-underpass.jsonl
    @rm -rf .qa/mac/reflections-high .qa/mac/reflections-low .qa/mac/reflections-off
    @for level in high low off; do out/drive --benchmark --renderer metal4 --preset drive --frames 600 --reflections $level --out .qa/mac/reflections-$level >/dev/null || exit 1; done
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/graphics.jsonl -DLOG=.qa/mac/graphics/latest.jsonl -DSHELTER=.qa/mac/studio-underpass.jsonl -DREFLECT_HIGH=.qa/mac/reflections-high/benchmark.json -DREFLECT_LOW=.qa/mac/reflections-low/benchmark.json -DREFLECT_OFF=.qa/mac/reflections-off/benchmark.json -P native/tests/CheckGraphics.cmake
    @env TOKYO_RENDERER=direct out/drive --script native/tests/graphics.jsonl --out .qa/mac/graphics-shots --logs .qa/mac/graphics-direct >.qa/mac/graphics-direct.jsonl
    @env TOKYO_RENDERER=direct out/drive --script native/tests/studio-underpass.jsonl --tiles {{ quote(tiles) }} --out .qa/mac/graphics-shots --logs .qa/mac/studio-underpass-direct >.qa/mac/studio-underpass-direct.jsonl
    @cmake -DAPP=out/drive -DRESULTS=.qa/mac/graphics-direct.jsonl -DLOG=.qa/mac/graphics-direct/latest.jsonl -DSHELTER=.qa/mac/studio-underpass-direct.jsonl -P native/tests/CheckGraphics.cmake
    @rm -rf .qa/mac/graphics-shots .qa/mac/reflections-high .qa/mac/reflections-low .qa/mac/reflections-off
    env MTL_DEBUG_LAYER=1 MTL_SHADER_VALIDATION=1 MTL_SHADER_VALIDATION_REPORT_TO_STDERR=1 MTL_SHADER_VALIDATION_ABORT_ON_FAULT=1 out/drive --compare-renderers --antialias off --shadows off --reflections off --windows flat --wet-roads simple --out .qa/mac/compare-low
    @rm -rf .qa/mac/compare-low
    out/drive --check-schema log .qa/logs/latest.jsonl

# C++ の検査・回帰テストに加えて実機 Metal の読み戻しを検証する
check-mac: test-mac lint-mac check-mac-optics check-mac-seasons check-mac-orbis check-mac-farlights
    out/drive --check
    out/drive --check-schema log .qa/logs/latest.jsonl

# 依存パッケージをインストールする（pnpm-workspace.yaml の minimumReleaseAge が効く）
install-deps:
    pnpm install --frozen-lockfile

# 開発サーバを起動する
serve-dev:
    node_modules/.bin/vite

# 開発サーバーと Chrome で WebGPU のシェーダー・画素・モデル表示を検証する
check-webgpu:
    node scripts/qa/webgpu.mjs

# 開発サーバーを自動で起動し、ホットリロードなしで WebGPU の実機テストを行う
verify-webgpu:
    node scripts/qa/verifyWebGPU.mjs

# 開発サーバを、data/expressway を計測のフォルダ dir（.cache/expressway-area/<label> など）から配って起動する（XW_DATA_DIR。道具も同じ変数で同じフォルダを読む。本番のビルドと serve-qa-bundle は public/data/expressway のまま）
serve-expressway-data dir port="5173":
    XW_DATA_DIR={{ dir }} pnpm exec vite --port {{ port }} --strictPort

# 本番ビルドを dist/ に出力する
build-app:
    node_modules/.bin/vite build

# ビルド成果物をローカルで配信して確認する
preview-app: build-app
    node_modules/.bin/vite preview

# QA の計測用に、DEV のまま（import.meta.env.DEV が真、window.__game あり）公開の版と同じ設定で束ねて dist-qa/ に出す（DEV のときだけの __game・viewHooks の動的 import のため、チャンクの分け方は公開の版と違う）
build-qa-bundle:
    NODE_ENV=development node_modules/.bin/vite build --mode development --outDir dist-qa --emptyOutDir

# build-qa-bundle の dist-qa/ を vite preview で配る（ページのログは .qa/logs へ）
serve-qa-bundle port="4174":
    node_modules/.bin/vite preview --outDir dist-qa --port {{ port }} --strictPort

# 東京都オープンデータ等を取得し public/data を再生成する（ライセンス検証込み）
fetch-data:
    pnpm exec tsx scripts/fetch-data.ts

# public/data/areas.json の各町丁に昼間人口密度 dd だけを足し直す（東京都 第11表 町丁・字等別昼間人口の CSV は .cache/tokyo-daytime-2020 に取得して SHA-256 を照合。DAYTIME_CSV=<path> で手元の写しを使う。境界は取り直さない）
add-daytime-density:
    pnpm exec tsx scripts/fetch-data.ts daytime

# JARTIC 交通規制情報と OSM の信号機・車線などを取得し public/data/regs・signals・roadlanes 等を再生成する
fetch-regs:
    pnpm exec tsx scripts/regulations.ts

# OSM の一般道の車線数・幅員・一方通行だけを public/data/roadlanes に再生成する（OSM_FILE=<pbf> で手元の抽出を使う）
fetch-road-lanes:
    pnpm exec tsx scripts/regulations.ts roadlanes

# 道路交通センサス（令和3年度・東京都）から 23 区の一般道の時間帯係数と大型車比率の表 src/world/trafficVolumeTable.ts を作り直す（CSV は .cache/census-r3 に取得して SHA-256 を照合。CENSUS_DIR=<dir> で手元の写しを使う）
make-traffic-volume:
    pnpm exec tsx scripts/traffic-volume.ts
    pnpm exec oxfmt src/world/trafficVolumeTable.ts

# 警視庁「交通量統計表」（令和6年調査）から 23 区の主要交差点の自転車（車道・歩道）と四輪の時間帯別の表 src/world/bicycleVolumeTable.ts を作り直す（zip は .cache/mpd-r6 に取得して SHA-256 を照合。版ごとに同じ名前で上書きされるので、MPD_DIR=<dir> で令和6年の写しを使う）
make-bicycle-volume:
    pnpm exec tsx scripts/bicycle-volume.ts
    pnpm exec oxfmt src/world/bicycleVolumeTable.ts

# 東京都建設局「都道の街路樹」（CC BY 4.0）の高木の位置・樹種・大きさを public/data/trees に書き出す（CSV は .cache/street-trees に 1 回だけ取得し、SHA-256 とカタログのライセンスを確かめる。TREES_CSV=<file> で手元のファイルを使う）
make-street-tree-data:
    pnpm exec tsx scripts/streetTrees.ts

# 都営バス GTFS の平日の便を数え、時台ごとの始発便数・走っている便数と始発・終着の時刻を 1 行の JSON ログに出す（交通の bus の運行時間の根拠。zip は .cache/gtfs に取得、GTFS_ZIP=<zip> で手元の写しを使う）
count-bus-hours:
    pnpm exec tsx scripts/bus-hours.ts

# 都営バス GTFS から系統パターン・標柱・時刻表の派生データ public/data/toei-bus/{meta,network,timetable}.json を作り直す（zip は count-bus-hours と同じ .cache/gtfs に取得、GTFS_ZIP=<zip> で手元の写しを使う）
make-toei-bus-data:
    pnpm exec tsx scripts/toei-bus.ts

# 都営バスの系統の shape を経路照合器（src/transit/routeMatch.ts）でゲームの街路網（地理院 z16 の 3×3 と規制、.cache/gsi-vector）に照合し、照合できた長さの割合と合否（95% 以上で合格、80〜95% は外れ区間を台帳のみ、80% 未満は設計の見直し、タイルが 1 枚も読めなければ unmeasured）・外れの分類・窓の外への歩みの終わり方・1 回の費用を 1 行の JSON ログと .qa/toei-bus-match/result.json に出す（「見直し」・unmeasured・つながらない道・進まない歩みで終了コード 1。flags は位置引数で、例 just check-toei-bus-match "--clock weekday-08 --fetch"：--clock off|weekday-08|weekday-14 で規制を判定する時刻（setClock、既定 off）、--fetch でキャッシュに無いタイルを地理院から 1 枚ずつ取る、--every <n> で n 枚に 1 枚の窓だけ、--only <パターン ID,…>）
check-toei-bus-match flags="":
    pnpm exec tsx scripts/qa/toei-bus-match.ts {{ flags }}

# 道路の形のルール（src/world/shapeRules/rules.ts の S1 中心線が急に折れない・S2 舗装の縁が折り返さない・S3 幅が急に跳ばない・S4 歩道が車線にかからない・S5 車線が PLATEAU の車道の外に出ない・S6 路面が縦に波打たない）を、tiles のフォルダ（gsi/16-x-y.pbf と plateau-<区>/16-x-y.mvt、既定 .qa/road-smooth/tiles）からゲームと同じに作った街路網（PLATEAU の車道に合わせる。flags に --no-fit で合わせない、--no-heights で S6 を外す。S6 は地理院の標高タイルを .cache/gsi-dem に取る）で数え、ルールごとの件数を 1 行の JSON ログに、違反の一覧（緯度経度つき）を .qa/road-shape/<label>.json に書く
check-road-shape label tiles="" flags="":
    pnpm exec tsx scripts/checkRoadShape.ts {{ label }} {{ tiles }} {{ flags }}

# 銀座四丁目で車道の自転車を走らせ、8 時に跳ばして出現・目標どおりの台数・交通の車と自動運転が横を抜くときの車体の間隔（最小・1 m 未満で 30 km/h 超のフレーム・重なり）・自転車との事故 0・uncaught_error 0、自動運転の通過で歩行者等側方安全通過義務違反が記録されないこと、自車で自転車の横を近く速く抜くと記録されること（close の段）、traffic=full と riders=off で 0 台、自車を自転車に当てた別のページで人身事故（accident の onBicycle）・ケガ人と倒れた自転車・救護の発生（hit の段）、細い道の多い高円寺南で day と同じ確かめと幅 5.5 m 未満の道を走った自転車（narrow の段、B3）、どの走りでも自転車が歩行者に触れないこと・対向の交通の車が横の自転車に重ならないことをヘッドレスで確かめ、.qa/bicycles/result.json に書く（開発サーバーが必要。失敗は終了コード 1。flags は位置引数で、例 just check-bicycles "--phases day --seconds 90"、DevTools の port を決めるなら "--cdp-port 5611"）
check-bicycles base="http://localhost:5173/tokyo-od-game/" flags="":
    pnpm exec tsx scripts/qa/bicycles.ts --base {{ base }} {{ flags }}

# HUD の緯度経度の行とアドレスバーの ?start= が自車（歩いていれば歩く人）に付いていくこと（タイトル中は書かない・20 m と 1 秒ごと・他のパラメータはそのまま・再読み込みも履歴も増やさない・HUD は秒に 4 回まで・クリックとタップでコピーと拒否の通知・移動の直後・書かれた URL の読み込み直しと開始画面の一覧・デスクトップとスマホと狭い窓の配置・幅 722〜1200 px の窓と 667×375〜932×430 のスマホと 960×600〜1180×820 のタブレットで数字が何にも覆われないこと（日本語・英語・中国語。日本語と中国語の窓は 1024 px 以上でバスの行を残す）・?start=here は移動で 1 km より離れるまで書かない・その回に決まった自宅へは読み込み直した後も翌日も書かない・印の無い旧い自宅は位置を持つタブで印が付き、開始画面で最後に「現在地」を選んだ人なら位置の無い日にも印が付いて自宅へ移動で書かない）をヘッドレスで確かめ、.qa/realism-design/hud-latlon/ に画像と report.json を書く（開発サーバーが必要。port は Chrome の DevTools。失敗は終了コード 1）
check-hud-latlon base="http://localhost:5173/tokyo-od-game/" port="9373":
    QA_URL={{ base }} QA_CDP_PORT={{ port }} node scripts/qa/hud-latlon.mjs

# 銀座四丁目で都営バスを走らせ、出現・前扉と標柱の差 1.0 m 以内の停車・uncaught_error 0・見えている間の 1 フレーム 3 m 以下の跳び・1 つの便の出現 3 回以下・道路グラフの作り直し後も shape の上・時刻プリセットで上限以下・ODPT を塞ぐと時刻表へ戻ることをヘッドレスで確かめ、.qa/transit-buses/result.json に書く（開発サーバーが必要。失敗は終了コード 1。flags は位置引数で、例 just check-transit-buses "--phases preset --seconds 60"）
check-transit-buses base="http://localhost:5173/tokyo-od-game/" flags="":
    pnpm exec tsx scripts/qa/transit-buses.ts --base {{ base }} {{ flags }}

# 車のテクスチャ（assets/car/textures）を手続き生成し直す（フォントはコミット固定の Noto Sans JP）
make-car-textures:
    uv run scripts/textures/car_textures.py

# 使い込んだ車の表面（塗装の汚れ・傷、ガラスのほこり、ホイールのブレーキ粉など、assets/car/textures）を手続き生成し直す（先に car-textures。preview に PNG のパスを渡すと一覧も書く）
make-vehicle-wear-textures preview="":
    uv run scripts/textures/vehicle_wear.py {{ preview }}

# 街の物に世界の位置で重ねる汚れと錆のタイル（assets/wear/textures/wear_tile.png）を手続き生成し直す
make-wear-tile:
    uv run scripts/textures/wear_tile.py

# 道路と地面に街の位置で重ねるひび・補修跡・油じみのタイル（assets/wear/textures/ground_wear.png）を手続き生成し直す
make-ground-wear:
    uv run scripts/textures/ground_wear.py

# 電柱・信号・標識・屋上の設備が使う、使い込んだ材料の見本（assets/posts/textures）を手続き生成し直す
make-post-wear:
    uv run scripts/textures/post_wear.py

# Blender CLI で車をモデリングし public/models/car.glb を書き出す（Blender は nix の別シェル）
make-car-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/car.py -- public/models/car.glb

# 道路標識の板・支柱を Blender CLI でモデリングし public/models/signs.glb を書き出す
make-sign-model: make-sign-registry
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/signs.py -- public/models/signs.glb

# 歩行者を Blender CLI でモデリングし public/models/human.glb を書き出す
make-human-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/human.py -- public/models/human.glb

# 23 区の OSM 信号ノードのタグ（押ボタン・音響・方向・単路の横断歩道など）を数えて 1 行の JSON ログに出す（OSM は just fetch-regs のキャッシュ）
count-signal-tags:
    pnpm exec tsx scripts/signal-tags.ts

# OSM の信号タイル（public/data/signals）を .cache/osm の抽出から作り直す（古いキャッシュもそのまま使い、中身の変わらない他の OSM 層は書き換えない）
rebuild-signal-tiles:
    REGS_USE_CACHE=1 pnpm exec tsx scripts/regulations.ts signals

# 信号灯器の型と灯の配置（src/signals）から Blender 用の assets/signals/heads.json を書き出す
make-signal-layout:
    pnpm exec tsx scripts/signals.ts
    pnpm exec oxfmt assets/signals/heads.json

# 信号機（車両用・歩行者用灯器、信号柱）を Blender CLI でモデリングし public/models/signals.glb を書き出す（preview を渡すと灯器ごとに多視点のレンダーも書く）
make-signal-model preview="": make-signal-layout
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/signals.py -- public/models/signals.glb {{ preview }}

# 高規格救急車を Blender CLI でモデリングし public/models/ambulance.glb を書き出す
make-ambulance-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/ambulance.py -- public/models/ambulance.glb

# ゲームのティザー動画 out/teaser.mp4 を撮影・編集する（開発サーバーか開発ビルドが必要）
make-teaser base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/teaser.mjs --base {{ base }} --out out/teaser.mp4

# 英語版の紹介動画 out/teaser.en.mp4（機能を 1 つずつ、2 分以内、曲にゲームの音を重ねる）を撮影・編集する（開発サーバーか開発ビルドが必要）
make-teaser-en base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/teaser.mjs --lang en --base {{ base }} --out out/teaser.en.mp4

# 日本語の紹介動画 out/teaser.city.mp4（遊びを 1 つずつ、都市高速も、約 100 秒、曲にゲームの音を重ねる）を撮影・編集する（開発サーバーか開発ビルドが必要）
make-teaser-city base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/teaser.mjs --lang city --base {{ base }} --out out/teaser.city.mp4

# 撮影済みのティザーの音だけを作り直す（曲にゲームの音を重ね、−16 LUFS で映像と合わせる。ja は out/teaser.sfx.mp4 に書く。開発サーバーか開発ビルドが必要）
mix-teaser-sound lang="en" base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/sound.mjs --lang {{ lang }} --base {{ base }}

# 自動運転で走らせて画面と状態を .qa/runs/ に記録する（road-qa スキルの判定用、開発サーバーが必要）
record-drive minutes="3" every="6" time="day":
    node scripts/qa/drive.mjs --minutes {{ minutes }} --every {{ every }} --time {{ time }}

# 東京駅周辺の PLATEAU 建物の外周と棟 ID を抽出する
make-tokyo-footprints:
    node --import tsx scripts/qa/tokyoFootprints.ts

# 東京駅の地上道路から見通せるビルと撮影角を決め、500 地点の確認表を作る
make-tokyo-views:
    node --import tsx scripts/qa/tokyoViews.ts

# Keychain の鍵で東京駅の Street View 撮影位置との差をメモリ内で集計する
check-tokyo-coverage:
    node --import tsx scripts/qa/tokyoCoverage.ts

# 実際に描かれたカメラの全地点の座標・方位・仰角・画角と読み込み完了を検証する
check-tokyo-cameras:
    node --import tsx scripts/qa/tokyoSurvey.ts

# 東京駅周辺の 500 画角と積雪の定点写真をローカルで見比べる
make-tokyo-album:
    node --import tsx scripts/qa/tokyoAlbum.ts

# 東京駅 500 地点の全周のカメラを再計算し、補足視点と冬景を含めて最新周の収束を確認する
check-tokyo-review: check-tokyo-cameras
    node --import tsx scripts/qa/tokyoAlbum.ts --require-converged

# 既存の地上視点から 60 度刻みの全方位レビュー表を .qa/panorama/ へ書き出す
make-panorama-views:
    node --import tsx scripts/qa/panoramaViews.ts

# macOS Keychain の鍵で全方位の代表地点の Street View 屋外撮影の有無だけを数える（手動、画像は取得しない）
check-streetview-coverage:
    node --import tsx scripts/qa/streetViewCoverage.ts

# 撮影の完了した周を地区と方位で選び、前後を比較できるローカルの一覧を作る
make-panorama-album:
    node --import tsx scripts/qa/panoramaAlbum.ts

# 全地区の最新画像・地点・方角・撮影条件とレビュー記録を再検証し、未収束なら失敗する
check-panorama-review:
    node --import tsx scripts/qa/panoramaAlbum.ts --require-converged

# 視点表 scripts/qa/views/<name>.json の全視点をヘッドレス Chrome で撮り .qa/views/<name>/round-NN/ に画像・JSON・コンタクトシート・run.json・レビューの雛形を書く（多視点レビュー、開発サーバーが必要。失敗したコマがあれば終了コード 1。port を空にすると空きポートを探す）
shoot-views name round="" base="http://localhost:5173/tokyo-od-game/" port="":
    node --import tsx scripts/qa/views.ts {{ quote(name) }} --base {{ quote(base) }} {{ if round != "" { "--round " + round } else { "" } }} {{ if port != "" { "--port " + port } else { "" } }}

# 公開地図を記録しつつ Metal で固定視点を撮り、初回レビュー用の画像と測定値を残す
record-mac-views tiles=".qa/mac/tiles": build-mac
    pnpm exec tsx scripts/qa/metalViews.ts {{ quote(tiles) }} --live

# 保存済み地図を使い Metal で同じ視点表を撮る（判定は just check-convergence metal。farGround のセッションは遠い地面のタイルを含む記録でないと失敗する）
shoot-mac-views tiles=".qa/mac/tiles": build-mac
    pnpm exec tsx scripts/qa/metalViews.ts {{ quote(tiles) }}

# 多視点レビューの .qa/reviews/<name>/round-NN.jsonl を各周の run.json と合わせて前の周と比べ、新規・消えた・持ち越しの指摘（diff-NN.json）と収束判定（verdict.json）を書く
check-convergence name:
    node --import tsx scripts/qa/check-convergence.ts {{ quote(name) }}

# 物の置き方のルール（X1〜X8: 標識・信号・街灯・電柱・街路樹・道端の物が、高速の床版・建物・横断歩道の渡り口・車道・鉄道の高架に入らない）を 9 地点の走るゲームで数え、.qa/sign-clash/<label>/ に地点ごとの違反（緯度経度つき）と summary.json を書く（just serve-dev が要る。only で地点を絞る: shibakoen,ginza4）
check-sign-clashes label only="" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/signClashes.ts --label {{ label }} --base {{ base }} {{ if only != "" { "--only " + only } else { "" } }}

# 案内標識を 5 地点と固定内容（高速道路名・10/15 cm の 108）で計画・描画して配置と面の画素を .qa/guide-boards/<label>/ に書き、against を渡せばその label と比べる（108 系が変われば終了コード 1）
compare-guide-boards label against="" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/guideBoards.ts --label {{ label }} --base {{ base }} {{ if against != "" { "--against " + against } else { "" } }}

# 標識の見本: 図柄のある全番号を signs.glb の板・支柱に貼って正面・30°・60° で描き .qa/signs/ に番号ごとの画像と角度ごとのシートを書く（Blender は nix の別シェル）
render-sign-review:
    pnpm exec tsx scripts/qa/signMounts.ts .qa/signs
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/signs.py --python scripts/blender/sign_review.py -- .qa/signs/signs.glb
    pnpm exec tsx scripts/qa/signSheet.ts .qa/signs

# アセット管理画面（3D モデルとテクスチャのプレビューとレビュー）を開発サーバーで開く
open-assets:
    node_modules/.bin/vite --open /tokyo-od-game/assets.html

# 最新のセッションのログを 1 行 1 イベントで末尾 n 行表示する（開発サーバーが .qa/logs に書いたもの）
show-logs n="40":
    pnpm exec tsx scripts/logs.ts tail {{ n }}

# 最新のセッションのログを追いかけて表示し続ける（再読み込みで新しいセッションに移る、Ctrl-C で終了）
follow-logs:
    pnpm exec tsx scripts/logs.ts tail 20 --follow

# セッションの warn・error だけを表示する（uncaught_error は発生箇所・span・状態・直前の行も、既定は最新）
show-errors session="":
    pnpm exec tsx scripts/logs.ts errors {{ session }}

# span とそこから起きた span の行を表示する（例: just trace-span vio-…、既定は最新のセッション）
trace-span span session="":
    pnpm exec tsx scripts/logs.ts trace {{ span }} {{ session }}

# 直近 minutes 分の全セッションの行を時刻順に表示する
show-logs-since minutes="10":
    pnpm exec tsx scripts/logs.ts since {{ minutes }}

# 2 つのセッションの warn・error の件数を比べる（既定は 1 つ前と最新、修正の確認用）
compare-logs before="" after="":
    pnpm exec tsx scripts/logs.ts compare {{ before }} {{ after }}

# セッションを同じ seed・出発地・時刻・天気で読み込み直す URL を表示する（既定は最新）
print-repro-url session="":
    pnpm exec tsx scripts/logs.ts repro {{ session }}

# ログのセッションを新しい順に件数と build 付きで一覧する
list-logs n="10":
    pnpm exec tsx scripts/logs.ts files {{ n }}

# アセット台帳（assets/manifest.yml）が全ファイル・生成スクリプト・レシピ・ライセンスと食い違っていないか検査する
check-assets:
    pnpm exec vitest run tests/assetManifest.test.ts

# 道路標識・歩行者・建物外壁・信号機・救急車・バス・トラック・バイク・警察官・ベビーカー・自転車・車内・ランドマーク・アスファルトと区画線の摩耗・警察車両・東京駅丸の内駅舎・東京タワー周辺の建物・主要な建物 4 棟・千葉ポートタワー・首都高の床版のテクスチャを手続き生成し直す
make-textures:
    uv run scripts/textures/ballast_textures.py
    uv run scripts/textures/post_wear.py
    uv run scripts/textures/sign_textures.py
    uv run scripts/textures/human_textures.py
    uv run scripts/textures/building_textures.py
    uv run scripts/textures/signal_textures.py
    uv run scripts/textures/ambulance_textures.py
    uv run scripts/textures/bus_textures.py
    uv run scripts/textures/truck_textures.py
    uv run scripts/textures/heavy_wear.py
    uv run scripts/textures/motorbike_textures.py
    uv run scripts/textures/police_textures.py
    uv run scripts/textures/stroller_textures.py
    uv run scripts/textures/bicycle_textures.py
    uv run scripts/textures/cockpit_textures.py
    uv run scripts/textures/landmark_textures.py
    uv run scripts/textures/asphalt_textures.py
    uv run scripts/textures/ground_textures.py
    uv run scripts/textures/police_vehicle_textures.py
    uv run scripts/textures/police_wear.py
    uv run scripts/textures/bike_wear.py
    uv run scripts/textures/wear_tile.py
    uv run scripts/textures/ground_wear.py
    uv run scripts/textures/tokyo_station_textures.py
    uv run scripts/textures/tower_area_textures.py
    uv run scripts/textures/major_building_textures.py
    uv run scripts/textures/port_tower_textures.py
    uv run scripts/textures/chiba_castle_textures.py
    just make-expressway-textures
    just make-entrance-textures
    just make-signboard-textures
    just make-pole-poster-textures

# 都市高速の入口の図柄（大型注意喚起看板・はいっちゃだめ看板・ETC専用板・路面の ETC・開閉バーの縞）を描き assets/expressway/entrance/entrance.png を書き出す
make-entrance-textures:
    uv run scripts/textures/entrance_textures.py

# 首都高の床版の排水性舗装と、壁高欄・床版の側面・箱桁・橋脚の型枠コンクリートのテクスチャを手続き生成し直す（sheet に PNG のパスを渡すと 2×2 の継ぎ目の確認用シートも書く）
make-expressway-textures sheet="":
    uv run scripts/textures/expressway_textures.py {{ sheet }}

# 道路標識の図柄を assets/signs/registry.json から作り直し、群ごとのコンタクトシートを書き出す
make-sign-textures sheet="${TMPDIR:-/tmp}/signs":
    uv run scripts/textures/sign_textures.py --sheet {{ sheet }}

# 文字や車線が変わる道路標識を 1 枚描く（例: just render-sign 327の7-A --lanes "left+through,through,right" -o out.png）
render-sign *args:
    uv run scripts/textures/sign_textures.py render {{ args }}

# 道路標識の定義（src/signs/defs）を検査し、assets/signs/registry.json・game.json・catalog.json に書き出す
make-sign-registry:
    pnpm exec tsx scripts/signs.ts

# fetch-regs の後に、道路標識のレジストリと図柄を作り直し、どの定義にも無い図柄を消す（車線の版は turn:lanes、補助標識の文言は規制時間から決まるため）
rebuild-sign-assets: make-sign-registry
    uv run scripts/textures/sign_textures.py --prune

# 道路標識の定義のうち、未描画の番号と、図柄はあるがゲームが配置していない番号を一覧する
show-sign-coverage:
    pnpm exec tsx scripts/signs.ts coverage

# PLATEAU の建物（東京都・神奈川県・埼玉県・千葉県）を 1 本にまとめる根のタイルセットを、src/config.ts の PLATEAU_SOURCES と、神奈川・埼玉・千葉の県の根から写した市の範囲（門）で public/data/plateau/tileset.json に書き出す（県の根を取得する。ビルドと CI は通信しない）
make-plateau-root:
    pnpm exec tsx scripts/plateauRoot.ts

# PLATEAU の 4 都県のタイルセットを取得し、200・CORS・範囲の箱・オープンデータ（_op_）・同梱の門と今の県の根の一致を確かめて市区町村コードをログに出す（違えば終了コード 1）
check-plateau-root:
    pnpm exec tsx scripts/plateauRoot.ts --check

# 標識令の別表第一（番号・種類・別表第二の図）を e-Gov 法令 API から assets/signs/law-table.json に書き出す（版は scripts/sign-law-table.ts に固定）
fetch-sign-law-table:
    pnpm exec tsx scripts/sign-law-table.ts

# 大型路線バス（ノンステップ）を Blender CLI でモデリングし public/models/bus.glb を書き出す
make-bus-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/bus.py -- public/models/bus.glb

# 懸垂式モノレールの車（千葉都市モノレール 0形の形、架空の塗装）を Blender CLI でモデリングし public/models/monorail_car.glb を書き出す（preview を渡すと見本のレンダーも書く）
make-monorail-car-model preview="":
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/monorail_car.py -- public/models/monorail_car.glb {{ preview }}

# 10t 級 3 軸ウイング車と 8t 増トン平ボディ車を Blender CLI でモデリングし public/models/truck10t.glb・truck8t.glb を書き出す
make-truck-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/truck.py -- 10t public/models/truck10t.glb
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/truck.py -- 8t public/models/truck8t.glb

# 250cc バイク（軽二輪）とライダーを Blender CLI でモデリングし public/models/motorbike.glb を書き出す
make-motorbike-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/motorbike.py -- public/models/motorbike.glb

# 制服警察官（活動服・夏服・交通整理の装備）を Blender CLI でモデリングし public/models/police.glb を書き出す
make-police-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police.py -- public/models/police.glb

# ベビーカー（A 形）を Blender CLI でモデリングし public/models/stroller.glb を書き出す
make-stroller-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/stroller.py -- public/models/stroller.glb

# 自転車（ママチャリ・クロスバイク）を Blender CLI でモデリングし public/models/bicycle.glb を書き出す
make-bicycle-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/bicycle.py -- public/models/bicycle.glb

# 違反を撮影する通行人のスマートフォン（ケース色違い・画面は別ノード）を Blender CLI でモデリングし public/models/smartphone.glb を書き出す
make-smartphone-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/smartphone.py -- public/models/smartphone.glb

# 白黒パトカーと覆面パトカーを Blender CLI でモデリングし public/models/police_{patrol,unmarked}.glb を書き出す
make-police-car-models:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police_car.py -- patrol public/models/police_patrol.glb
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police_car.py -- unmarked public/models/police_unmarked.glb

# 白バイ（隊員乗車）と立ち姿の白バイ隊員を Blender CLI でモデリングし public/models/police_{shirobai,rider}.glb を書き出す
make-police-bike-models:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police_bike.py -- shirobai public/models/police_shirobai.glb
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police_bike.py -- rider public/models/police_rider.glb

# 警察ヘリの使い込んだ塗装（assets/police_vehicles/textures/police_heli.jpg）を手続き生成し直す（このあと make-pursuit-models）
make-heli-wear:
    uv run scripts/textures/heli_wear.py

# 逃走車を追う警察ヘリ（汎用の中型双発機）と検問の資材（パイロン・コーンバー・誘導灯・立て看板・赤色灯）を Blender CLI でモデリングし public/models/police_heli.glb・checkpoint.glb を書き出す
make-pursuit-models:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/police_heli.py -- public/models/police_heli.glb
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/checkpoint.py -- public/models/checkpoint.glb

# 車内視点用のコックピット（右ハンドル）を Blender CLI でモデリングし public/models/cockpit.glb を書き出す（先に car-model）
make-cockpit-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/cockpit.py -- public/models/cockpit.glb

# ランドマーク 3 体をライトアップ用の発光マテリアル付きで Blender CLI でモデリングし public/models と landmarks.json を書き出す
make-landmark-models:
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- public/models/tokyo_tower.glb
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- public/models/tokyo_skytree.glb
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- public/models/tokyo_station.glb

# landmarks.py の BUILDERS に登録された全ランドマーク（LANDMARK_MODULES のモジュール分を含む）を登録順に作り直し、public/models と landmarks.json を書き出す
make-all-landmark-models:
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/landmarks.py -- --all

# 路肩の小物（自販機・回収箱・止めた自転車・軽ワゴン・鉢植え・室外機・ゴミ集積所・のぼり・立て看板・ポスト・日よけ・シャッター・店先の商品・歩行者用の柵・工事用コーン・駐輪ラック・タクシー乗り場の標識・案内図・カーブミラー）を Blender CLI でモデリングし public/models/kerbside.glb を書き出す（寸法 assets/kerbside/parts.json を src/world/kerbsideSpec.ts から、自販機の窓と、のぼり・看板・日よけなどの図柄 assets/kerbside/textures を描き直してから）
make-kerbside-models:
    pnpm exec tsx scripts/kerbsideSpec.ts
    pnpm exec oxfmt assets/kerbside/parts.json
    uv run scripts/textures/vending_textures.py
    uv run scripts/textures/streetside_textures.py
    uv run scripts/textures/street_wear.py
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/kerbside_parts.py -- public/models/kerbside.glb

# オービス（門型・柱型）と予告看板を Blender CLI でモデリングし public/models/orbis.glb を書き出す（看板の図柄 assets/orbis/textures も作り直す）
make-orbis-model:
    uv run scripts/textures/orbis_textures.py
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/orbis.py -- public/models/orbis.glb

# 電柱（配電柱・腕金・がいし・柱上変圧器・通信の接続箱・遠景の柱）を Blender CLI でモデリングし public/models/utility_pole.glb を書き出す（寸法 assets/poles/pole.json を src/world/utilityPoleSpec.ts から作り直してから）
make-utility-pole-model:
    pnpm exec tsx scripts/utilityPoleSpec.ts
    pnpm exec oxfmt assets/poles/pole.json
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/utility_pole.py -- public/models/utility_pole.glb

# 電柱の貼り紙・はり札の図柄（怪しいチラシ 16 面・板 8 面）を描き assets/poles/textures/posters.png を書き出す（文言 assets/poles/posters.json を src/world/polePosterArt.ts から作り直してから）
make-pole-poster-textures:
    pnpm exec tsx scripts/polePosterArt.ts
    pnpm exec oxfmt assets/poles/posters.json
    uv run scripts/textures/pole_poster_textures.py

# 架空のコンビニ・コインパーキング・ガソリンスタンドの部品を Blender CLI でモデリングし public/models/chain_parts.glb を書き出す
make-chain-parts-model:
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/chain_parts.py -- public/models/chain_parts.glb

# 街灯・踏切・消火栓・傘・駐車監視員の帽子と端末を Blender CLI でモデリングし public/models/street_gear.glb を書き出す
make-street-gear-model:
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/street_gear.py -- public/models/street_gear.glb

# 踏切の先の線路の砕石（assets/ground/textures/ground_ballast.jpg）を手続き生成し直す
make-ballast-textures:
    uv run scripts/textures/ballast_textures.py

# 架空のコンビニ・コインパーキング・ガソリンスタンドの図柄を描き assets/chainspots/textures/chainspots.png を書き出す（一覧 assets/chainspots/chains.json を src/world/chainSpotsData.ts から作り直してから）
make-chain-spot-textures:
    pnpm exec tsx scripts/chainSpotArt.ts
    pnpm exec oxfmt assets/chainspots/chains.json
    uv run scripts/textures/chain_spot_textures.py

# 袖看板の図柄（架空の店 48 軒、縦書き）を描き assets/signboards/textures/signboards.png を書き出す（店の一覧 assets/signboards/shops.json を src/world/signboardShops.ts から作り直してから）
make-signboard-textures:
    pnpm exec tsx scripts/signboardShops.ts
    pnpm exec oxfmt assets/signboards/shops.json
    uv run scripts/textures/signboard_textures.py

# 街の色調整の表（トーンマップの後に掛ける 17³ の 3D LUT）assets/grade/street.cube を src/render/gradeLook.ts から書き出す
make-grade-lut:
    pnpm exec tsx scripts/gradeLut.ts

# 街路樹（樹形 6 種 × 近・中・遠）を Blender CLI でモデリングし public/models/street_trees.glb を書き出す（寸法 assets/trees/forms.json を src/world/streetTreeSpec.ts から、葉の図柄 assets/trees/textures を描き直してから。preview を渡すと見本の画像も描く）
make-street-tree-model preview="":
    pnpm exec tsx scripts/streetTreeSpec.ts
    pnpm exec oxfmt assets/trees/forms.json
    uv run scripts/textures/tree_textures.py
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/street_trees.py -- public/models/street_trees.glb {{ preview }}

# 可搬式オービス（三脚の測定部・ストロボ・地面のケース）を Blender CLI でモデリングし public/models/portable_orbis.glb を書き出す
make-portable-orbis-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/portable_orbis.py -- public/models/portable_orbis.glb

# 屋上の設備（階段室・機械室・高置水槽・キュービクル・室外機・冷却塔・屋上広告の骨組み・手すり・パラペット）を Blender CLI でモデリングし public/models/rooftop_parts.glb を書き出す（寸法 assets/rooftops/parts.json を src/world/rooftopSpec.ts から作り直してから）
make-rooftop-models:
    pnpm exec tsx scripts/rooftopSpec.ts
    pnpm exec oxfmt assets/rooftops/parts.json
    nix develop .#blender -c blender --background --factory-startup --python-exit-code 1 --python scripts/blender/rooftop_parts.py -- public/models/rooftop_parts.glb

# ミラーの飾り（クマのぬいぐるみ・交通安全のお守り）を Blender CLI でモデリングし public/models/mirror_charms.glb を書き出す（錦と毛並みのテクスチャ assets/charms/textures も作り直す）
make-charm-models:
    uv run scripts/textures/charm_textures.py
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/mirror_charms.py -- public/models/mirror_charms.glb

# 案内標識（108 系）の国道・都道番号・通称名・OSM の行き先と表示地名を public/data/routes・guide-places.json に書き出す（OSM は just fetch-regs のキャッシュを使う）
make-guide-data:
    pnpm exec tsx scripts/guide-signs.ts

# 道路以外の地面の素材を選ぶ OSM の土地利用（公園・芝生・運動場・駐車場・墓地・鉄道用地など）を public/data/landuse に書き出す（just fetch-regs のキャッシュ .cache/osm/kanto-latest.osm.pbf を読むだけで取得しない。OSM_FILE=<pbf> で別の抽出）
make-landuse:
    pnpm exec tsx scripts/landuse.ts

# 建物の記録に用途地域の無い地域（千葉市）の用途地域を PLATEAU 都市計画決定情報（urf:UseDistrict のベクトルタイル）から public/data/zones に書き出す（地区ルール表が店・袖看板を決めるのに読む。約 40 枚を取得）
make-use-districts:
    pnpm exec tsx scripts/useDistricts.ts

# 林（OSM natural=wood・landuse=forest）とその中の園路を public/data/woods に書き出す（林に木を植える src/world/woodTrees.ts 用。just fetch-regs のキャッシュを読むだけで取得しない。OSM_FILE=<pbf> で別の抽出、--region <id> で 1 地域だけ）
make-woods *args:
    pnpm exec tsx scripts/woods.ts {{ args }}

# 駅前広場の面（OSM のバスターミナル・タクシー乗り場・広場・歩行者の面・駅の輪郭と、駅のバス停のまとまり）を public/data/station-plazas.json に書き出す（夜の駅前広場の光 src/world/stationLight.ts 用。駅は public/data/destinations.json。just fetch-regs のキャッシュを読むだけで取得しない。OSM_FILE=<pbf> で別の抽出、--region <id> で 1 地域だけ）
make-station-plazas *args:
    pnpm exec tsx scripts/station-plazas.ts {{ args }}

# 踏切（OSM の railway=level_crossing、通る線路の線と道路の線、遮断機・警報灯・警報音のタグ）を public/data/level-crossings.json に書き出す（踏切の描画と道路交通法第33条の判定 src/world/levelCrossings.ts・src/rules/street/railCrossing.ts 用。just fetch-regs のキャッシュを読むだけで取得しない。OSM_FILE=<pbf> で別の抽出、--region <id> で 1 地域だけ）
make-level-crossings *args:
    pnpm exec tsx scripts/level-crossings.ts {{ args }}

# 夜に遠くを流れる車の光の道路（国道・主要地方道・多車線の都道、車線の数と向き）を public/data/farlights/roads.json に書き出す（public/data/routes と roadlanes から作るだけで、何も取得しない）
make-far-roads:
    pnpm exec tsx scripts/far-roads.ts

# 遊べる範囲の 1 地域（例 chiba-chuo、src/geo/playArea.ts）だけの規制・信号・車線・土地利用・コンビニ・目的地・駅前広場・踏切・案内標識を作り、ほかの地域のタイルはそのまま残す（knowledge/play-area.md。JARTIC と OSM を取得・キャッシュ、終わったら git status で 23 区のタイルが変わっていないこと、字や車線の版が増えたら just make-guide-fonts と just rebuild-sign-assets）
make-region-data region:
    pnpm exec tsx scripts/regulations.ts --region {{ region }}
    pnpm exec tsx scripts/landuse.ts --region {{ region }}
    pnpm exec tsx scripts/chain-spots.ts --region {{ region }}
    pnpm exec tsx scripts/destinations.ts --region {{ region }}
    pnpm exec tsx scripts/station-plazas.ts --region {{ region }}
    pnpm exec tsx scripts/level-crossings.ts --region {{ region }}
    pnpm exec tsx scripts/guide-signs.ts --region {{ region }}
    pnpm exec tsx scripts/far-roads.ts

# 料金所（OSM の barrier=toll_booth・highway=toll_gantry、23 区の高速道路の上）を public/data/tollbooths に再生成する（data/expressway と同じ固定の抽出 .cache/osm/kanto-<時刻>.osm.pbf から。入口の ETC ゲートの位置に使う）
make-toll-booths:
    pnpm exec tsx scripts/expresswayTollBooths.ts

# OSM の高速道路（motorway・motorway_link）と構造物上書きの一般道（レインボーブリッジの下層）を道路構造令の平面・縦断線形にコンパイルし public/data/expressway を書き出す（range は hamazakibashi,rainbow,azabudai,azabudai_exit,shiodome のようにカンマ区切りか all、橋の床の高さは landmarks.json の deckLevels、OSM は just fetch-regs のキャッシュから写した固定の抽出 .cache/osm/kanto-<時刻>.osm.pbf、別の抽出で作るなら flags に --accept-extract、標高は .cache/gsi-dem）
make-expressway-data range="hamazakibashi,rainbow,azabudai,azabudai_exit,shiodome" flags="":
    pnpm exec tsx scripts/expressway.ts --range {{ range }} {{ flags }}

# 高速道路を計測用に生成し（.cache/expressway-area/<label>/、public/data/expressway は触らない）、スコアカードを .qa/expressway/<label>.report.json に書く（range は ship・all か名前付き範囲、below は pruned か all＝トンネル・掘割を見送らない計測専用、flags は --accept-extract や --baseline tests/fixtures/expresswayScorecard.ship.json、固定点 block の計測なら --partition blocks --quiet-factor 1.5、縦断の目的は既定 v2 で重みの掃引なら --grade-change 1 --reach 150、比較用の旧い目的なら --objective v1、決定の表を外すなら --decisions none・feet-only・structures-only（値は当てる表）など）
measure-expressway-area label range="ship" below="pruned" flags="":
    pnpm exec tsx scripts/expressway.ts --range {{ range }} --below {{ below }} --out .cache/expressway-area/{{ label }} --label {{ label }} --report .qa/expressway/{{ label }}.report.json {{ flags }}

# 高速道路のスコアカード 2 つの差分表を出す（a・b はラベルか .report.json のパス、時間の欄は差に数えない、flags に --check で時間以外が違えば終了コード 1）
compare-expressway-reports a b flags="":
    pnpm exec tsx scripts/compareExpresswayReports.ts {{ a }} {{ b }} {{ flags }}

# 高速道路の生成 2 つの高さを比べる（a・b はラベルか生成先のフォルダ、b の測点を a の路面と比べた |Δz| の分布・固定点の ±Q とそれ以外・大きく動いた run を 1 行の JSON ログに、flags に --report <b のスコアカード>）
compare-expressway-heights a b flags="":
    pnpm exec tsx scripts/compareExpresswayHeights.ts {{ a }} {{ b }} {{ flags }}

# 出荷範囲を計画だけで読む（解かない）: 他社の境・挟まれた印の無い way・範囲 v2 で増えるランプと規則 A で外れるランプ・ref の表の漏れを .qa/expressway/scope-probe-<below>-<borders>.json に（below は pruned か all、borders は keep か cut）
probe-expressway-scope below="pruned" borders="keep":
    pnpm exec tsx scripts/expresswayScopeProbe.ts --below {{ below }} --run-borders {{ borders }}

# 生成したフォルダで、先の無い端（ゲームが壁で閉じる端、src/world/expresswayEnds.ts）を数える（dir は生成先のフォルダ、flags に --districts central やスコアカードと突き合わせる --report <path>、違えば終了コード 1）
check-expressway-ends dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/expresswayEnds.ts {{ dir }} {{ flags }}

# 生成したフォルダで、端の壁を Node で組んで ray で確かめる（壁の隙間・先へ続く run の端の塞ぎ・口の壁高欄、scripts/expresswayEndWalls.ts。flags にスコアカードの --report <path>、外れがあれば終了コード 1）
check-expressway-end-walls dir="public/data/expressway" flags="":
    pnpm exec tsx --import ./scripts/assetUrlHooks.mjs scripts/expresswayEndWalls.ts {{ dir }} {{ flags }}

# 生成したフォルダのタイルを、地区の公開の段（central → + east → + yamate → + outside）ごとに詰め直して gzip の合計と 1 タイルの最大を測る（dir は生成先のフォルダ）
measure-district-sizes dir:
    pnpm exec tsx scripts/expresswayDistrictSizes.ts {{ dir }}

# 生成したフォルダの 23 区外の測点の下で、DEM5A が無く DEM10B に落ちる所と、PLATEAU の門の外の km を測る（dir は生成先のフォルダ）
measure-outside-ground dir:
    pnpm exec tsx scripts/expresswayOutsideGround.ts {{ dir }}

# 高速道路の計測ラベルの未許可の重なりを S6 の 5 区分（つながる / つながらない × 同一面から / 途中、1 段にあと少し）で種類ごとに数え、1 行の JSON ログに出す（base に基準のラベルを渡すと、基準の「つながる・同一面から」の組がまだ未許可かを追う）
count-overlap-shapes label base="":
    pnpm exec tsx scripts/expresswayOverlapShapes.ts {{ label }} {{ base }}

# 高速道路の許容の台帳 ledger.json をデータのフォルダから数え直して書き直す（dir は生成先のフォルダかラベル、新しい事例は new・無くなった事例は gone で追加しかしない、flags に --seed <別の台帳> で判断を key で引き継ぐ・--prune で gone を消す・--write-budget で budget を今の件数に書き換える）
update-expressway-ledger dir="public/data/expressway" flags="":
    pnpm exec tsx --import ./scripts/assetUrlHooks.mjs scripts/expresswayLedger.ts {{ dir }} {{ flags }}

# 高速道路の壁の無い落差（手放した組で車線が離れ床版が重なる所の、上の床版の車線から相手へのレイが壁に当たらない点、A1 のテスト 22）を数えて JSONL に書く（dir はデータのフォルダ、against に別の生成や main で書いた同じ形の一覧を渡すと新しい点・消えた点を 1 行の JSON ログに、新しい点があれば終了コード 1）
count-bare-drops dir="public/data/expressway" against="" out="":
    pnpm exec tsx --import ./scripts/assetUrlHooks.mjs scripts/expresswayBareDrops.ts {{ dir }} {{ if against != "" { "--against " + against } else { "" } }} {{ if out != "" { "--out " + out } else { "" } }}

# 高速道路の床版の上の車の点（全区間・全車線の中心を 2 m ごと、路面 + 0.86 m）でゲームの locate が別の run を答える所を、同じ run・同じ面（分合流）・別の面（取り違え）に分け、別の面を車が居られる点と居られない点に分けて数える（dir はラベルか生成先のフォルダ、タイルごとのフレーム、1 行の JSON ログ、flags に --out <file> で組の一覧・--forms で直しの候補の形ごとの残り・--points <file> で main の取り違えの点を 1 点ずつ（コライダーで確かめる用）・--dy <m> で車の点の高さをずらす、車が居られる点に取り違えがあれば終了コード 1）
check-expressway-locate dir="public/data/expressway" flags="":
    pnpm exec tsx --import ./scripts/assetUrlHooks.mjs scripts/expresswayLocateProbe.ts {{ dir }} {{ flags }}

# 高速道路の生成 2 つのチャンクをバイト単位で比べる（a・b はラベルか生成先のフォルダ、v5・v6 どちらのタイルも読む、違うチャンク・片方にしか無いチャンクの数と ID を 1 行の JSON ログに、違いがあれば終了コード 1）
compare-expressway-chunks a b:
    pnpm exec tsx scripts/compareExpresswayChunks.ts {{ a }} {{ b }}

# 高速道路の盛土・掘割・地平 run の車道の上に地形（ゲームと同じ地形の高さ、穴を反映）や一般道の路面が出る点を数える（dir はラベルか生成先のフォルダ、1 m × 0.5 m ごと、路面 − 2 cm より高い点の数と多いチャンクを 1 行の JSON ログに、1 点でもあれば終了コード 1、flags に --no-streets）
check-expressway-terrain dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/expresswayTerrainProbe.ts {{ dir }} {{ flags }}

# 盛土の床版の縁の内に車線の中心が入る、ゲームが残す一般道の車線を数える（ゲームと同じ切り方の道路網に public/data の規制（JARTIC・OSM の車線数・一方通行）を当てた車線、地理院タイルは .cache/gsi-vector のものだけ、台帳の lane-in-site、1 行の JSON ログ、件数が上限を超えれば終了コード 1、flags に --cases <file> で台帳の道具の --site-lanes に渡す一覧）
check-expressway-lanes dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/expresswayLanesProbe.ts {{ dir }} {{ flags }}

# 同じ道の規則（R1-2b M1、α）が外した線の切れ端が、帯の内で足もとでない所に残っていないかを確かめる（ゲームと同じ切り方の道路網、地理院タイルは .cache/gsi-vector のものだけ、1 行の JSON ログの leftInBandNotFoot が 0 でないか、キャッシュに無いタイルで飛ばした窓（skippedForMissingTiles）があれば終了コード 1）
check-same-road-pieces dir="public/data/expressway":
    pnpm exec tsx scripts/measureSameRoad.ts {{ dir }}

# 高速道路の掘割の敷地（擁壁の外面 + 1 m）に中心が掛かる一般道の車線を、ゲームと同じ道路網（地理院タイル、.cache/gsi-vector のものだけ。高速道路を結んで敷地で切り、public/data の規制を当てた車線）で run ごとに数える（台帳の street-lane-over-cut、1 行の JSON ログ、flags に --cases <file> で台帳の道具の --lanes に渡す一覧）
check-hole-lanes dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/expresswayHoleLanes.ts {{ dir }} {{ flags }}

# 高速道路の盛土・掘割が沿う一般道の区間を、ゲームと同じ道路網と規制（JARTIC・OSM）で数え、R1-2a の類（clear・A 中央帯・A' 部屋の上限・B1・B2・B3・C 当てない）、車線 0 の節点での跳びの前後、外側線が PLATEAU の歩道に乗る所、足・橋脚・2 本の節点を測る（P2.7 R1-2、地理院タイルは .cache/gsi-vector、PLATEAU は .cache/plateau-tran に写す、1 行の JSON ログ、flags に --out <file> で一覧、--moves <file> で R1-2b 手順 0b の表: 線を左右 2 本に分ける・片側へずらすときのずれ・幅員の外へ出る量・先の敷地・街路・PLATEAU の歩道・地理院の建物・JARTIC の上下分離、手順 0-A の形 E の欄、キャッシュに無いタイルで飛ばした敷地のチャンクがあれば終了コード 1）
measure-street-bands dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/measureStreetBands.ts {{ dir }} {{ flags }}

# 高速道路のランプの足（地表端）をゲームと同じに一般道へ結び、接続路が自分の床版の脇へ入る・最初の 5 m が足の向きに真っすぐでない足を数える（dir はラベルか生成先のフォルダ、地理院タイルは .cache/gsi-vector、1 行の JSON ログ、破る足が 1 本でもあれば終了コード 1、flags に --cache <dir>・--cache-only）
check-expressway-feet dir="public/data/expressway" flags="":
    pnpm exec tsx scripts/expresswayFeetProbe.ts {{ dir }} {{ flags }}

# 23 区内のコンビニ・コインパーキング・ガソリンスタンドの位置を OSM から public/data/chainspots.json に書き出す（架空のチェーンに振り分ける。OSM は just fetch-regs のキャッシュを使う）
make-chain-spots:
    pnpm exec tsx scripts/chain-spots.ts

# ナビの目的地の一覧（23 区内の駅・名所と注目の目的地）を OSM から public/data/destinations.json に書き出す（OSM は just fetch-regs のキャッシュを使う）
make-destinations:
    pnpm exec tsx scripts/destinations.ts

# 案内標識の板の文字に使う Noto Sans JP・M PLUS 1（都市高速の板）・Overpass のサブセット（woff2）を assets/signs/guide に書き出す
make-guide-fonts:
    uv run scripts/textures/guide_fonts.py

# 案内標識の支柱（片持式 F 形・路側式）・腕・標示板を Blender CLI でモデリングし public/models/guide_signs.glb を書き出す
make-guide-sign-model:
    nix develop .#blender -c blender --background --factory-startup --python scripts/blender/guide_signs.py -- public/models/guide_signs.glb

# SNS 共有カード public/og.png を作り直す（最高画質のゲーム画面で雨の夜の東京駅を車内から撮り、題字を重ねる。開発サーバーが必要）
make-og-image base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/og.mjs --base {{ base }} --out out/og
    uv run scripts/textures/og_image.py out/og/scene.png public/og.png

# GitHub Release の本文を release-notes/<version>.{ja,en}.md から出す（version を省くと package.json の版。gh release create の --notes-file に渡す）
release-notes version="":
    pnpm exec tsx scripts/releaseNotes.ts {{ version }}

# ブラウザのタブ・ホーム画面のアイコン（favicon.ico・icon-192.png・apple-touch-icon.png）を public に作り直す（赤い輪に青い「法」の丸い板）
make-favicon:
    uv run scripts/textures/favicon.py public

# 東京駅・スカイツリー・東京タワーの写真 6 枚と、Y の炎上・違反切符・法令遵守の 3 枚を out/photos に撮り、カバーと同じ体裁で英語の作品名・見出しを入れる（最高画質・雨の夜・車内から・PNG。lang はゲームの言語、開発サーバーが必要）
make-photos lang="en" base="http://localhost:5173/tokyo-od-game/":
    node scripts/teaser/photos.mjs --base {{ base }} --lang {{ lang }} --out out/photos
    node scripts/teaser/features.mjs --base {{ base }} --lang {{ lang }} --out out/photos
    uv run scripts/textures/photo_poster.py out/photos

# ゲームのカバー画像 out/cover.png（16:9・PNG・英語）を、make-photos の東京タワーの写真から作る
make-cover-image:
    uv run scripts/textures/cover_image.py out/photos/tokyo-tower-east-raw.png out/cover.png

# 公開・審査用の画像 9 枚と英語版の動画・YouTube の説明文を out/final に番号付きでまとめる（make-photos・make-cover-image・make-teaser-en の後）
collect-final-media:
    rm -rf out/final && mkdir -p out/final
    i=1; for n in cover y-viral police-chase police-window ticket violation-review law-abiding tokyo-station tokyo-skytree-close; do \
        src=out/photos/$n.png; [ "$n" = cover ] && src=out/cover.png; \
        cp "$src" "out/final/$(printf '%02d' $i)-$n.png"; i=$((i + 1)); \
    done
    cp out/teaser.en.mp4 out/final/teaser-en.mp4
    [ -f out/youtube-description.txt ] && cp out/youtube-description.txt out/final/ || true

# 実時間で昼晴れ・夜雨のフレーム時間と描画負荷を各3回計測する（開発サーバーが必要。start に lat,lon を渡すと開始地点を変える。既定は東京駅、例: just measure-perf ginza 35.6717,139.7650。flags は位置引数で、自転車ありで測るなら "--traffic clock"、その比べに "--traffic clock --riders off"）
measure-perf label="sample" start="" flags="":
    node scripts/qa/perf.mjs --label {{ label }} {{ if start == "" { "" } else { "--start " + start } }} {{ flags }}

# シーンを固定して従来・改善後の描画CPU時間を交互に各4回計測する（開発サーバーが必要）
measure-perf-fixed:
    node scripts/qa/perf-fixed-scene.mjs

# 23 区の中心・県境・区外の 6 地点で、PLATEAU の建物の負荷（昼のフレーム間隔、近景・遠景のタイル数、LRU、PLATEAU へのリクエストの数とバイト、ヒープ）を測って .qa/perf-buildings/<label>/ に書く（A/B は変更前を別の開発サーバーで配って base を替える。args に --view near|medium|far・--mobile・--points a,c）
measure-buildings-load label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/perf-buildings.ts --label {{ label }} --base {{ base }} {{ args }}

# PLATEAU の建物のメモリ（近景の LRU の持っている量・使っている量、遠景の LRU、強制 GC 後のヒープと配列の実体）を、ワープで道順をたどりながら（既定は東京駅→新宿→渋谷→池袋→上野を 300 m ずつ）またはタイトル画面で、時間を追って .qa/memory-buildings/<label>.json に書く（args に --route・--step・--every・--sample-every・--title・--view・--mobile・--heap-limit・--sample・--seconds）
measure-buildings-memory label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/memory-buildings.ts --label {{ label }} --base {{ base }} {{ args }}

# __game を使わずに（公開の版でも）東京駅から自動運転で走り、強制 GC 後のヒープと配列の実体を、速度計から積んだ走行距離とともに .qa/memory-plain/<label>.json に書く（args に --seconds・--every・--view・--still・--stuck）
measure-plain-memory label="run" base="http://localhost:4174/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/memory-plain.ts --label {{ label }} --base {{ base }} {{ args }}

# PLATEAU の建物の読み込みを時系列で測り（読み込み画面が閉じた時刻・settled・最後のタイル・それぞれの時点の残り・閉じた時点の 300 m 以内の表示の割合・残り 0 の谷）、.qa/timeline-buildings/<label>.json に書く（開発サーバーが必要。args に --start lat,lon・--view・--mobile・--warp lat,lon・--seconds）
measure-buildings-timeline label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/timeline-buildings.ts --label {{ label }} --base {{ base }} {{ args }}

# 画質 › シェーダーの事前作成を on / off にして 1 回読み込み、読み込み画面が閉じた時刻・precompile の時間・走り出しの長いフレームとパイプラインの数・初めて出る物（運転席・最初の違反・最初の雨）の前後 1 秒を .qa/shader-prebuild/<label>.json に書く（開発サーバーが必要。args に --prebuild on|off・--mobile・--seconds・--start lat,lon）
measure-shader-prebuild label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/shader-prebuild.ts --label {{ label }} --base {{ base }} {{ args }}

# 止まっている地点（既定は東京駅、視界 far）で、近景の建物のタイルが持つ配列を種類ごと（位置・法線・UV・索引・外壁の属性・テクスチャ・b3dm の表）に足し上げ、LRU の数字と GC 後のヒープ・配列の実体と並べて .qa/memory-tiles/<label>.json に書く（args に --start・--view、表と読み込みの結果を外して測り直す --drop-tables、持ち主を見る --probe-holders）
measure-tile-memory label="run" base="http://localhost:4174/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/memory-tiles.ts --label {{ label }} --base {{ base }} {{ args }}

# 夜雨の東京駅から、未読込の地域へのワープと移動中のワープの置き換えで CPU プロファイルを取り、50 ms を超えたフレームの中の時間を関数・ゲームのファイル・旧性能 PR の候補ごとに足し上げて .qa/frame-attribution/<label>/ に書く（開発サーバーが必要。args に --modes coldWarp,latestWarp・--interval（µs）・--over（ms））
measure-frame-attribution label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    pnpm exec tsx scripts/qa/frame-attribution.ts --label {{ label }} --base {{ base }} {{ args }}

# 時刻の preset で開いて交通の台数・目標・車種を 3 秒ごとに読み、jump を渡すとその時刻と 17 時に跳ばして続けて読む（.qa/traffic-hour/ に書く。開発サーバーが必要。例: just measure-traffic-hour day 45 3）
measure-traffic-hour time="day" seconds="45" jump="" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/traffic-hour.ts --time {{ time }} --seconds {{ seconds }} --base {{ base }} {{ if jump == "" { "" } else { "--jump " + jump } }}

# 開始地点と時刻の preset で開いて歩行者の目標人数・歩いている人数・町丁の昼夜の密度を 3 秒ごとに読み、jump を渡すとその時刻に跳ばして続けて読む（.qa/crowd-hour/ に書く。開発サーバーが必要。例: just measure-crowd-hour 35.6717,139.7650 ginza4 night 30 3）
measure-crowd-hour start="35.6717,139.7650" label="ginza4" time="day" seconds="30" jump="" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/crowd-hour.ts --start {{ start }} --label {{ label }} --time {{ time }} --seconds {{ seconds }} --base {{ base }} {{ if jump == "" { "" } else { "--jump " + jump } }}

# 首都高の床版の上に自車を置き、昼と雨の夜のフレーム間隔を 12 秒ずつ測って .qa/perf-deck-<label>.json に書く（A/B は変更前を別の開発サーバーで配って base を替える）
measure-perf-deck label="run" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/perf-deck.ts --label {{ label }} --base {{ base }}

# 床版の走行の経路表 scripts/qa/deckRoutes.ts の経路（省くと入口ランプから C1 内回り・汐留出口への一定速、all で全経路）を走らせ、建物との交差・停止・落下・|dy|・大きな減速・終点への到達（自動運転は到着と違反）を .qa/drive-deck-<label>[-<route>].json に書く（out を渡せばそのフォルダに <route>.json、throttle で CPU を N 倍遅くして走る、失敗は終了コード 1、invalid は 2）
check-deck-drive label="run" route="" base="http://localhost:5173/tokyo-od-game/" out="" throttle="1":
    pnpm exec tsx scripts/qa/drive-deck.ts --label {{ label }} --base {{ base }} {{ if route != "" { "--route " + route } else { "" } }} {{ if out != "" { "--out " + out } else { "" } }} --cpu-throttle {{ throttle }}

# 計測のフォルダ dir の地区 district の走行の表（本線の車線 0 を入口 → 本線 → 出口の鎖で、ランプの全車線、先の無い端の壁、自動運転 20 本、ランプの足の街路の場所）を作り、.qa/district-routes/<label>.json に書く（commit しない、同じデータからは同じ表、見積もりの実時間と 25 分の束の数つき）
make-district-routes dir district label="":
    pnpm exec tsx scripts/qa/make-district-routes.ts {{ dir }} {{ district }} {{ label }}

# 走行の表が計測のフォルダの地区をどれだけ走るか（長さ × 車線の割合、走らない run と理由）を 1 行の JSON に書く（理由の無い run があれば終了コード 1）
measure-route-coverage dir table:
    pnpm exec tsx scripts/qa/measure-route-coverage.ts {{ dir }} {{ table }}

# 生成した走行の表 table を、開発サーバーの 1 枚のページで経路から経路へ移しながら走らせ（10 本ごとと JS のヒープ 1.5 GB で開き直す）、.qa/drive-deck-<label>/<route>.json に書く（済んだ経路は飛ばす、見込み時間が budget 分を超える前に止めて次の経路を書く。データは XW_DATA_DIR で開発サーバーと揃える）
check-district-drive label table budget="20" base="http://localhost:5173/tokyo-od-game/":
    pnpm exec tsx scripts/qa/drive-deck.ts --label {{ label }} --base {{ base }} --routes {{ table }} --resume --budget-min {{ budget }}

# 街路の場所の表 scripts/qa/streetPlaces.ts（ids をカンマで渡せばその場所だけ）で、車をいちばん近い街路の車線へ 40 m 手前に置き、自動運転で 40 m 先まで走らせ、到着（10 m 以内）・地面からの高さ 0.4〜1.3 m・落下・建物・止まり・置き直しを .qa/street-drive-<label>/<id>.json に書く（事故・検挙の回は撮り直す、flags に --site-lanes <file>・--hole-lanes <file> で探りの事例の内の不合格を known に、--baseline <main の結果のフォルダ> で main の結果に在る種類だけの不合格を known-main に分ける、データは XW_DATA_DIR で開発サーバーと揃える、同じデータ・一覧・baseline の結果は飛ばす、終了コードは失敗 1・invalid 2・まだ結果の無い場所 5・known 3・known-main だけ 4・baseline を読めない 6）
check-street-drive label="run" ids="" base="http://localhost:5173/tokyo-od-game/" flags="":
    pnpm exec tsx scripts/qa/street-drive.ts --label {{ label }} --base {{ base }} {{ if ids != "" { "--only " + ids } else { "" } }} {{ flags }}

# 地面が 1 つか（groundY が描かれた地形のメッシュと同じか）をヘッドレスで確かめ、.qa/ground-consistency/result.json に書く: SPAWN と p0 の街路の中心線 2 m 刻みで |surfaceAt − groundY| ≤ 5 mm、p0・p1・p2 の 50 m 以内の街灯・信号柱・標識の柱・立ち止まった歩行者・歩道の頂点が描かれた地面 ±0.10 m（p0 で 1 つも見えなければ失敗）、p0 の止めた車（placeCar の印）の原点がアスファルトから模型の高さ ±0.10 m、p0 の 30 m 以内の歩道のコライダーと縁石の上端が groundY から 0.25 m 以内、そこに立つ人の足（groundY + KERB）と舗装の上面が ±0.10 m、東京駅と吾妻橋の groundY の時間が旧 1.1 倍以内、撮影は報告の構図（p1・p2 の high も）で、PR 2 の段として SPAWN と p0 の橋の床版の端 − 2 m 先の描かれた地面・高速道路の床版の terrainAt（前の式と 0.002 m 以内）・駒形・両国・日本橋・御茶ノ水・皇居の濠の水位を読み、PR 3 の段として街路の中心線の勾配（15 % 超の延長）と p1・p2 の横断の歩道の上面 − アスファルト（0.05 ± 0.10 m、歩道が無ければ n/a）を読み、--before に前の result.json を渡すと 2 地域と水位の 5 ページのそれぞれで床版の端の段の最大・街路が床版に出入りする段（節点も標本）の 0.3 m 超の数と最大が前以下か、terrainAt と水位が前と同じか、15 % 超の延長が前より短いかを見る。地面そのものを替える変更では flags に --ground-moves を足すと terrainAt は測るだけ（開発サーバーが必要。port は Chrome の DevTools の番号で空ならその場で選ぶ。失敗は終了コード 1。flags は位置引数で、例 just check-ground "" "" "--phases spots --shots .qa/realism-design/floating-after"、"--phases decks,water --before <前>/result.json --ground-moves"）
check-ground base="http://localhost:5173/tokyo-od-game/" port="" flags="":
    pnpm exec tsx scripts/qa/ground-consistency.ts --base {{ base }} {{ if port != "" { "--port " + port } else { "" } }} {{ flags }}

# 交通と雨が動く通常プレイで夜雨の従来・改善後を交互に各4回計測する
measure-perf-night:
    node scripts/qa/perf-fixed-scene.mjs --live --seconds 20

# 道路Workerと同期フォールバックの処理時間・フレーム停止を実データで比較する
measure-road-worker:
    node scripts/qa/perf-road-worker.mjs

# 道路の分割反映・原点変更・未読込地域への移動を夜雨で最後まで計測する
measure-road-streaming:
    node scripts/qa/perf-road-streaming.mjs

# 実道路の近傍検索を旧全探索と交互に計測し、結果の一致とCPU時間を確かめる（開発サーバーが必要。QA_URL・QA_PORT・QA_PARAMS）
measure-road-nearest:
    node scripts/qa/perf-road-nearest.mjs

# 移動とスタートから運転できるまでの時間と、その時点の街・道路作業・交通・その後のフレームを .qa/arrival/<label>.json に書く（開発サーバーが必要。比べる版は別の開発サーバーで配って base を替える。args に --rounds・--starts・--tail・--cdp・--out）
measure-arrival label="run" base="http://localhost:5173/tokyo-od-game/" *args:
    node scripts/qa/measure-arrival.mjs --label {{ label }} --base {{ base }} {{ args }}

# measure-arrival の 2 つの結果（変更前・変更後）を受け入れ条件の項目で比べる
compare-arrival before after:
    node scripts/qa/measure-arrival.mjs --compare {{ before }} {{ after }}

# 移動・スタートの読み込み画面の振る舞い（すぐ出る・不透明・キーとパッドで閉じない・一時停止中の移動・連続の移動・道路の読み込み中の近くへの移動・同じ場所への連続の移動・捨てた舗装の取得に待たされない・断られた移動・道路タイルが止まったときの 20 秒と「読み込みが続いています」・スタートと移動の後に放した車がばねの上に立ち（地面から 0.7 m 以上）、最初のアクセルで 0.1 m より跳ね上がらない）を確かめ、.qa/arrival/check.json と撮影を書く（開発サーバーが必要）
check-arrival base="http://localhost:5173/tokyo-od-game/" *args:
    node scripts/qa/check-arrival.mjs --base {{ base }} {{ args }}

# 実道路2地域で枝の元（main）の経路探索・自動運転計画と全出力を比べ、交互にCPUを測る（開発サーバーが必要。QA_URL・QA_CDP_PORT・QA_PARAMS・QA_REFERENCE）
measure-route-search:
    pnpm exec tsx scripts/qa/perf-route-search.mjs

# 信号の交差点照合を、枝の元（main）の TrafficControl と実地域（東京駅・吾妻橋）の道路網で交互に 30 回ずつ測り、出力の一致を確かめる（開発サーバーが必要）
measure-signal-network:
    node scripts/qa/perf-signal-network.mjs

# 実建物の座標・外壁属性を固定した旧処理とWorker・分割フォールバックで全値比較し、CPUを測る（開発サーバーが必要。QA_URL・QA_PORT）
measure-building-worker:
    pnpm exec tsx scripts/qa/perf-building-worker.mjs

# 実建物のランドマークの切り抜きを固定した旧処理（全三角形の走査）と全値比較し、交互に CPU を測る（開発サーバーが必要。QA_URL・QA_PORT）
measure-building-footprints:
    pnpm exec tsx scripts/qa/perf-building-footprints.mjs

# 描画だけを測る（街の代わりの箱 1,300 個・車 26 台の場面、車内視点 1 フレームの CPU 時間と WebGPU の呼び出しの数。QA_BASELINE に比べる版の開発サーバーを渡すと交互に 2 回ずつ測り、画素の一致も見る。街のデータは要らない。.qa/perf/ に書く。開発サーバーが必要。QA_URL・QA_FRAMES・QA_SIZE・QA_PORT・QA_PROFILE=1）
measure-web-renderer:
    node scripts/qa/perf-renderer.mjs

# 車内の行列更新を旧処理と交互比較し、昼晴れ・夜雨の画素と行列の一致を確認する
measure-scene-matrices:
    node scripts/qa/perf-scene-matrices.mjs

# 実地形の標高・頂点・法線・境界を、固定した旧同期処理とWorker・分割版・本番で全値比較し、メインCPUを測る（開発サーバーが必要。QA_URL で配る木、QA_PORT で DevTools の番号、QA_REFERENCE で比較元のコミットを替える）
measure-terrain-worker:
    pnpm exec tsx scripts/qa/perf-terrain-worker.mjs

# 実水域の水域マスクを、Worker・フレーム分割のフォールバックと旧処理（main の同期処理）で同じページで比べ、全画素の一致と停止時間を測る（開発サーバーが必要。QA_URL で配る木を替える）
measure-water-masks:
    pnpm exec tsx scripts/qa/perf-water-masks.mjs

# 実川岸2地域で水位・潮位・標高サンプルを旧処理（main の変更前）と同じページで照合し、川岸生成CPUを交互に計測する（開発サーバーが必要。QA_URL で配る木、QA_PORT で DevTools の番号、QA_REFERENCE で比較元のコミットを替える）
measure-water-samples:
    pnpm exec tsx scripts/qa/perf-water-samples.mjs

# 実Workerと移植前の main の同期版（QA_REFERENCE で替える）の運転経路を全比較し、メインCPUと返答待ち時間を別々に測る（開発サーバーが必要。QA_URL で配る木、QA_REGIONS・QA_PARAMS で地域と高架を替える）
measure-driver-worker:
    QA_WORKER=1 pnpm exec tsx scripts/qa/perf-driver-worker.mjs

# 型チェックを行う
check-types:
    node_modules/.bin/tsc --noEmit

# リンターを実行する（ファイル指定時はその差分だけ）
lint-code *files:
    node_modules/.bin/oxlint "$@"

# コードを整形する
format-code:
    node_modules/.bin/oxfmt
    just --fmt --unstable

# 整形済みかを検査する
check-format:
    node_modules/.bin/oxfmt --check

# コミット対象のファイルだけ整形済みかを検査する
check-staged-format +files:
    node_modules/.bin/oxfmt --check --no-error-on-unmatched-pattern "$@"

# ユニットテストを実行する
run-tests *files:
    node_modules/.bin/vitest run {{ files }}

# justfile の整形とレシピコメント必須を検査する
lint-justfile:
    bash bin/lint-justfile.sh

# GitHub Actions の SHA pin と構文を検査する
lint-actions:
    pinact run --check
    actionlint

# シークレットの混入を検査する
scan-secrets:
    gitleaks git --no-banner --redact

# knowledge/ の OKF 適合と tag 語彙を検査する
lint-knowledge:
    bash bin/lint-knowledge.sh

# CI と同じ検査を一括で実行する
check-all: check-types lint-code check-format run-tests lint-justfile lint-actions lint-knowledge

# 英語・中国語のsanoTTS資産を固定コミットとSHA-256で照合して配置する
fetch-sanotts:
    pnpm exec tsx scripts/fetch-sanotts.ts

# 新規Chromeプロファイルで3言語の音声初期化・合成・WebAudio再生を実測する
measure-tts:
    node scripts/qa/perf-tts.mjs

# 同じ範囲の PLATEAU LOD1・LOD2 末端 b3dm から高層部の段差を抽出する
build-building-tiers cache=".qa/tokyo-geometry":
    node --import tsx scripts/buildBuildingTiers.ts "{{ cache }}"

# PLATEAU の公開カタログで版を固定した高層部計測用の末端タイルを集める
fetch-building-tiers cache=".qa/tokyo-geometry":
    node --import tsx scripts/fetchBuildingTiers.ts "{{ cache }}"
