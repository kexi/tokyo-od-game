#include "StreetDemand.hpp"
#include "Canvas.hpp"
#include "Checks.hpp"
#include "Game.hpp"
#include "VolumeCredits.hpp"
#include <algorithm>

// The same values as tests/trafficVolume.test.ts, crowdVolume.test.ts and bicycleVolume.test.ts expect of
// the Web's functions.
using namespace tokyo;
using namespace tokyo::volume;
namespace {
constexpr double scales[] = {.5, 1, 1.4};
bool near(double a, double b, double by = 1e-10) {
    return std::abs(a - b) <= by;
}

void checkCars() {
    const std::span volumes(rule::HOURLY_VOLUME);
    require(volumes.size() == 24 && std::ranges::max_element(volumes) - volumes.begin() == 17 &&
                volumes[17] == 1 && std::ranges::min_element(volumes) - volumes.begin() == 3 &&
                volumes[3] == .26,
            "demand: the census's busiest hour is 17時台 and its quietest 3時台, 0.26 of it");
    for (int m = 0; m < 24 * 60; ++m) {
        const double v = volumeAtHour(m / 60.), heavy = heavyPctAt(m / 60.);
        require(v > 0 && v <= 1 && heavy > 0 && heavy < 100, "demand: a share stays one at every minute");
    }
    require(near(volumeAtHour(2.5), (volumes[2] + volumes[3]) / 2) &&
                near(volumeAtHour(14.25), volumes[14] * .75 + volumes[15] * .25) &&
                near(heavyPctAt(2.5), (rule::HOURLY_HEAVY_PCT[2] + rule::HOURLY_HEAVY_PCT[3]) / 2),
            "demand: an hour's value stands at h:00 and runs straight to the next");
    require(near(volumeAtHour(23.5), (volumes[23] + volumes[0]) / 2) && volumeAtHour(24) == volumes[0] &&
                near(volumeAtHour(24.5), volumeAtHour(.5)) && near(volumeAtHour(-.5), volumeAtHour(23.5)),
            "demand: 23時台 runs on to 0時台 across midnight");

    require(targetCars(22, volumeAtHour(17)) == 22 && targetCars(22, volumeAtHour(3)) == 6 &&
                targetCars(34, volumeAtHour(3)) == 9,
            "demand: the whole cap drives at 17:00 and about a quarter of it at 3:00");
    // What trafficVolume.ts gives at minutes whose product lies on a half or a last bit beside one.
    struct Edge {
        int minute, cap, cars;
    };
    for (const auto& [minute, cap, cars] : {Edge{18 * 60 + 44, 10, 8},
                                            {18 * 60 + 44, 30, 25},
                                            {60 + 40, 30, 9},
                                            {10 * 60 + 20, 75, 71},
                                            {18 * 60 + 22, 100, 91}})
        require(targetCars(cap, volumeAtHour(minute / 60.)) == cars,
                "demand: a target on the edge between two whole cars falls on the Web's side");
    require(targetCars(34, 1.4) == 34 && targetCars(34, -.2) == 0, "demand: no volume passes the cap or 0");
}

void checkKinds() {
    for (int m = 0; m < 24 * 60; m += 7) {
        const double hour = m / 60.;
        const auto mix = wideMixAt(hour);
        const double bus = hour < 6 ? 0 : 6;
        require(near(mix.bus + mix.truck10t + mix.truck8t, heavyPctAt(hour)),
                "demand: buses and trucks together are the hour's 大型車");
        require(near(mix.bus, bus) && near(mix.truck10t, mix.truck8t) && mix.motorbike == 8,
                "demand: 6 % buses from 6:00 on and none before, the trucks half the rest each");
    }
    const auto at4 = wideMixAt(4), at17 = wideMixAt(17);
    require(at4.truck10t + at4.truck8t == 36 && at17.bus + at17.truck10t + at17.truck8t == 11,
            "demand: trucks are 36 % at 4時台, 大型車 11 % at 17時台");

    const WideMix mix{6, 4, 4, 8};
    require(pickKind(0, true, mix) == Kind::Bus && pickKind(5.99, true, mix) == Kind::Bus &&
                pickKind(6, true, mix) == Kind::Truck10t && pickKind(10, true, mix) == Kind::Truck8t &&
                pickKind(14, true, mix) == Kind::Motorbike && pickKind(22, true, mix) == Kind::Car,
            "demand: a roll on a kind's edge draws the next kind");
    require(pickKind(21.99, false, mix) == Kind::Motorbike && pickKind(22, false, mix) == Kind::Car,
            "demand: a narrow road has 22 % motorbikes and cars");
    require(isHeavy(Kind::Bus) && isHeavy(Kind::Truck10t) && isHeavy(Kind::Truck8t) &&
                !isHeavy(Kind::Motorbike) && !isHeavy(Kind::Car),
            "demand: buses and trucks are the 大型車");
    require(kindRoll(0) == 0 && kindRoll(99u << 4) == 99 && near(kindRoll(37u << 16), 52.37) &&
                kindRoll(~0u) < 100,
            "demand: a roll is the serial's whole percent with hundredths from its higher bits");

    for (const int hour : {3, 8, 18}) {
        constexpr int draws = 200'000;
        int wide = 0, narrow = 0;
        // The Web's spawn serials, one after the other (traffic-ai.ts nextSpawnSerial).
        uint32_t serial = 1;
        for (int i = 0; i < draws; ++i) {
            serial = serial * 1664525u + 1013904223u;
            wide += isHeavy(pickKind(kindRoll(serial), true, wideMixAt(hour)));
            narrow += isHeavy(pickKind(kindRoll(serial), false, wideMixAt(hour)));
        }
        require(near(100. * wide / draws, rule::HOURLY_HEAVY_PCT[hour], .5) && !narrow,
                "demand: the draws follow the hour's 大型車 on the wide roads and give none to the narrow");
    }
}

const Town& townOf(const Catalog& catalog, const string& name) {
    const auto found = std::ranges::find(catalog.towns, name, &Town::name);
    require(found != catalog.towns.end(), "demand: the town is in areas.json");
    return *found;
}
int crowdOf(const Town& town, double hour, bool raining = false, double scale = 1) {
    return crowdAt({double(town.residents), double(town.daytime), hour, raining, scale});
}

void checkPeople(const Catalog& catalog) {
    const auto& office = townOf(catalog, "千代田区丸の内一丁目");
    const auto& homes = townOf(catalog, "杉並区高円寺南二丁目");
    require(office.residents == 26 && office.daytime == 201218,
            "demand: a town keeps those who live there apart from those there in the daytime");
    require(std::ranges::all_of(catalog.towns,
                                [](const Town& t) { return t.residents >= 0 && t.daytime >= 0; }) &&
                std::ranges::count_if(catalog.towns, [](const Town& t) { return t.daytime > 0; }) > 3000,
            "demand: the towns have their daytime people");

    require(densityScale(0) == 0 && densityScale(3000) == 0 && densityScale(150'000) == 1 &&
                densityScale(450'000) == 1 && near(crowdBase(3000), 14) && near(crowdBase(150'000), 50),
            "demand: the crowd grows from 3,000 people per km² to 150,000");
    require(dayWeight(3) == 0 && dayWeight(17) == 1 && near(blendedBase(26, 201218, 3), 14) &&
                near(blendedBase(26, 201218, 17), 50),
            "demand: the residents set the crowd at 3:00 and the daytime's people at 17:00");
    for (const double scale : scales) {
        for (const double hour : {10., 12., 15., 17.})
            require(crowdOf(office, hour, false, scale) > crowdOf(homes, hour, false, scale),
                    "demand: by day the offices are busier than the homes");
        for (const double hour : {21.5, 23., 0., 3.})
            require(crowdOf(homes, hour, false, scale) > crowdOf(office, hour, false, scale),
                    "demand: by night the homes are busier than the offices");
    }
    for (const auto* town : {&office, &homes})
        for (const double hour : {3., 8., 12., 21.5}) {
            const int dry = crowdOf(*town, hour), wet = crowdOf(*town, hour, true);
            const bool isCapped = dry == crowdCap(1);
            require(wet < dry && (isCapped || std::abs(wet - dry * .7) <= 1),
                    "demand: the rain leaves 0.7 of the crowd, to the nearest person");
        }
    require(crowdCap(.5) == 22 && crowdCap(1) == 44 && crowdCap(1.4) == 62,
            "demand: the crowd's cap for each step of 車と歩行者の数");
    for (const double scale : scales)
        for (const auto& town : catalog.towns)
            for (int half = 0; half < 48; ++half) {
                const int crowd = crowdOf(town, half / 2., false, scale);
                require(crowd >= 0 && crowd <= crowdCap(scale),
                        "demand: no town at any hour asks for more than the cap");
            }
    require(legacyCrowd(townOf(catalog, "中央区銀座四丁目").residents, 1.4) == 29 &&
                legacyCrowd(homes.residents, 1.4) == 62 && legacyCrowd(office.residents, 1) == 18,
            "demand: the crowd by residents alone is as it was measured on the Web");

    require(extraWitnesses(11) == 0 && extraWitnesses(12) == 1 && extraWitnesses(crowdOf(office, 12)) == 3,
            "demand: one more witness for every 12 of the crowd");
    // The 23 wards' towns alone, as the Web test counts them: areas.json holds 千葉市's too.
    vector<const Town*> wards;
    for (const auto& town : catalog.towns)
        if (!town.ward.starts_with("千葉市"))
            wards.push_back(&town);
    const auto without = [&](double hour, bool raining) {
        return std::ranges::count_if(
            wards, [&](const Town* town) { return extraWitnesses(crowdOf(*town, hour, raining)) == 0; });
    };
    require(wards.size() == 3149 && without(3, false) == 3148 && without(21.5, true) == 2305 &&
                without(21.5, false) == 274 && without(12, false) == 0,
            "demand: as many towns as on the Web have no one round the corner");
}

void checkBicycles() {
    constexpr double night[] = {.1, .05, .05, .05, .05, .1, .3};
    const auto checkShape = [&](const std::array<double, 24>& day, std::span<const double> counted) {
        require(std::ranges::equal(std::span(day).first(7), night) &&
                    std::ranges::equal(std::span(day).subspan(7, 12), counted),
                "demand: the counted hours stay as counted, the small hours as assumed");
        for (size_t h = 19; h < 24; ++h)
            require(near(day[h], day[18] + (.1 - day[18]) * (double(h) - 18) / 6),
                    "demand: the evening falls straight from 18時台 to 0時台's 0.10");
    };
    checkShape(ROADWAY_BICYCLE_HOURLY, rule::ROADWAY_BICYCLE_SHAPE);
    checkShape(ALL_BICYCLE_HOURLY, rule::ALL_BICYCLE_SHAPE);
    require(near(ROADWAY_BICYCLE_HOURLY[21], .52) && roadwayBicycleShapeAt(8) == 1 &&
                allBicycleShapeAt(8) == 1 && near(roadwayBicycleShapeAt(7.5), .82) &&
                near(roadwayBicycleShapeAt(23.5), (ROADWAY_BICYCLE_HOURLY[23] + .1) / 2),
            "demand: the bicycles' busiest hour is 8時台, read between the hours as the cars'");

    struct Step {
        int cars, dry, wet;
    };
    for (const auto& [cars, dry, wet] : {Step{10, 1, 1}, {22, 2, 1}, {34, 3, 2}})
        require(roadwayBicycleTarget(cars, 8, false) == dry && roadwayBicycleTarget(cars, 8, true) == wet &&
                    roadwayBicycleTarget(cars, 3, false) == 0,
                "demand: 1, 2 and 3 bicycles on the roadway at 8:00, fewer in the rain, none at 3:00");
    require(roadwayBicycleTarget(34, 8, false, 2) == 5, "demand: the scale multiplies before the rounding");

    require(near(pavementBicycleChance(8, false), .2) && near(pavementBicycleChance(8, true), .13) &&
                near(pavementBicycleChance(12, false), .2 * .64),
            "demand: a fifth of those on a pavement for bicycles ride one at 8:00");
    require(near(pavementBicycleShareOfCrowd(8, false), .2), "demand: and so do a fifth of those drawn");
    for (int hour = 0; hour < 24; ++hour)
        for (const bool raining : {false, true}) {
            // The crowd's own hour and rain times the chance.
            const double riders = volumeAtHour(hour) * (raining ? .7 : 1) *
                                  pavementBicycleShareOfCrowd(hour, raining) / volumeAtHour(8);
            require(near(riders, .2 * allBicycleShapeAt(hour) * (raining ? .65 : 1)),
                    "demand: the riders follow the bicycles' hour and rain, not the crowd's too");
        }
    // 5:45 gives a last bit less than half a bicycle to both.
    require(pavementBicycleCapAt(.5, 5.75) == 0 && roadwayBicycleTarget(25, 5.75, false) == 0,
            "demand: just under half a bicycle is none, as Math.round has it");
    const int peak[] = {2, 3, 4};
    for (size_t i = 0; i < 3; ++i)
        require(pavementBicycleCap(scales[i]) == peak[i] && pavementBicycleCapAt(scales[i], 8) == peak[i] &&
                    pavementBicycleCapAt(scales[i], 22) == 1 && pavementBicycleCapAt(scales[i], 3) == 0,
                "demand: at most 2, 3 and 4 bicycles on the pavements at 8:00, one at 22:00, none at 3:00");
}

// Every row on its line at the size 出典 draws it, not squeezed (Overlay.cpp credits).
void checkCredits(const Catalog& catalog) {
    const auto lines = creditLines(catalog);
    for (const auto* row : rules::volume::credits) {
        require(std::ranges::find(lines, row) != lines.end(), "demand: 出典 lists the row");
        require(Canvas::textWidth(row, credits::textSize, Font::Normal) <=
                    credits::panelWidth - 2 * credits::margin,
                "demand: the row fits its line");
    }
    string all;
    for (const auto* row : rules::volume::credits)
        all += row;
    for (const char* part :
         {"国勢調査 令和2年 小地域", "https://www.e-stat.go.jp/",
          "国土交通省「令和3年度 全国道路・街路交通情勢調査（道路交通センサス） 一般交通量調査",
          "https://www.mlit.go.jp/road/census/r3/index.html", "公共データ利用規約 第1.0版",
          "東京都総務局統計部「令和2年国勢調査による東京都の昼間人口",
          "https://catalog.data.metro.tokyo.lg.jp/dataset/t000003d0000000627", "警視庁「交通量統計表」",
          "https://www.keishicho.metro.tokyo.lg.jp/about_mpd/jokyo_tokei/tokei_jokyo/ryo.html", "CC BY 4.0",
          "を加工して作成", "この著作物を改変"})
        require(all.find(part) != string::npos, "demand: 出典 names each source, its page and its licence");
}
} // namespace

void checkStreetDemand(const Catalog& catalog) {
    checkCars();
    checkKinds();
    checkPeople(catalog);
    checkBicycles();
    checkCredits(catalog);
}
