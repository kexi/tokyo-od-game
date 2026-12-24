#include "WebRoads.hpp"
#include "Data.hpp"
#include <JavaScriptCore/JavaScript.h>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <mach/mach.h>
#include <pthread.h>
#include <pthread/qos.h>

namespace tokyo::web {
namespace {
std::atomic<bool> isOn{true};
bool flag(const char* name) {
    const auto* value = std::getenv(name);
    return value && string(value) == "1";
}
using Watch = std::chrono::steady_clock;
int64_t since(Watch::time_point start) {
    return std::chrono::duration_cast<std::chrono::microseconds>(Watch::now() - start).count();
}

// A tile's place counted in z16 tiles from the first one's corner, a double: a float of the world's 65,536
// tiles is off by a metre.
struct Place {
    double x, y;
};
Place placeOf(Point p, Tile middle) {
    const auto [lon, lat] = unproject(p);
    const double n = 1 << middle.zoom;
    return {(lon + 180) / 360 * n - (middle.x - 1),
            (1 - std::asinh(std::tan(lat * rad)) / std::numbers::pi) * n / 2 - (middle.y - 1)};
}
constexpr double areaSide = 3;
// The share of a → b that lies in the nine tiles.
std::optional<std::array<double, 2>> clipped(Place a, Place b) {
    double begin = 0, end = 1;
    const auto axis = [&](double from, double to) {
        const double step = to - from;
        if (step == 0)
            return from >= 0 && from < areaSide;
        const double u = -from / step, v = (areaSide - from) / step;
        begin = std::max(begin, std::min(u, v));
        end = std::min(end, std::max(u, v));
        return begin < end;
    };
    const bool isIn = axis(a.x, b.x) && axis(a.y, b.y);
    return isIn ? std::optional(std::array{begin, end}) : std::nullopt;
}

struct Stretch {
    float from, to;
    std::optional<Joint> start, finish;
};
// The parts of the street in the nine tiles, by GSI's line (as the native tiles are cut), each end a joint.
vector<Stretch> stretchesOf(const Street& s, Tile middle) {
    vector<Stretch> out;
    const float total = s.at.back();
    const auto n = s.source.size();
    bool continuing = false;
    for (size_t i = 1; i < n; ++i) {
        const auto a = s.source[i - 1], b = s.source[i];
        const auto part = clipped(placeOf(a, middle), placeOf(b, middle));
        if (!part) {
            continuing = false;
            continue;
        }
        const auto [begin, end] = *part;
        const bool isWhole = begin == 0 && i == 1, reachesEnd = end == 1 && i + 1 == n;
        if (!continuing || begin > 0) {
            const auto q = mix(a, b, float(begin));
            const float at = isWhole ? 0 : s.project(q);
            out.push_back({at, at, Joint{q, s.along(at)}, {}});
        }
        const auto q = mix(a, b, float(end));
        out.back().to = reachesEnd ? total : s.project(q);
        out.back().finish = Joint{q, s.along(out.back().to)};
        continuing = end == 1;
    }
    std::erase_if(out, [](const Stretch& e) { return e.to - e.from < .3f; });
    return out;
}
// How far a piece may lie off the curve, and how long it is: at least long enough that Graph::build does
// not take its two ends for one node (1.75 m), at most the native pieces' 18 m (the ground's profile).
constexpr float chordGapM = .05f, shortestPieceM = 2.5f, longestPieceM = 18;
// A turn between two of the web's pieces past which the point is a real corner (SHAPE_LIMITS.hardCornerDeg).
constexpr float cornerDegrees = 30;
} // namespace

bool enabled() {
    return isOn;
}
void enable(bool on) {
    isOn = on;
}
int takeOption(int argc, char** argv) {
    int kept = 0;
    const auto* set = std::getenv("TOKYO_WEB_ROADS");
    bool asked = !set || string(set) != "0";
    for (int i = 0; i < argc; ++i) {
        const string word = argv[i];
        const bool on = word == "--web-roads", off = word == "--no-web-roads";
        const bool own = i > 0 && (on || off);
        if (own)
            asked = on;
        else
            argv[kept++] = argv[i];
    }
    argv[kept] = nullptr;
    enable(asked);
    return kept;
}

Point Street::along(float s) const {
    const auto next = std::upper_bound(at.begin(), at.end(), s) - at.begin();
    const auto i = size_t(clamp<long>(next, 1, long(at.size()) - 1));
    const float span = std::max(at[i] - at[i - 1], 1e-6f);
    return mix(path[i - 1], path[i], saturate((s - at[i - 1]) / span));
}
float Street::project(Point p) const {
    float best = std::numeric_limits<float>::max(), found = 0;
    for (size_t i = 1; i < path.size(); ++i) {
        const float t = fraction(p, path[i - 1], path[i]);
        const float d = squared(p - mix(path[i - 1], path[i], t));
        if (d >= best)
            continue;
        best = d;
        found = mix(at[i - 1], at[i], t);
    }
    return found;
}
bool Network::covers(Tile tile) const {
    return std::find(tiles.begin(), tiles.end(), tile) != tiles.end();
}
vector<Tile> tilesRound(Tile middle) {
    vector<Tile> out;
    for (int y = -1; y <= 1; ++y)
        for (int x = -1; x <= 1; ++x)
            out.push_back(middle.offset(x, y));
    return out;
}

vector<Piece> piecesOf(const Street& street, Tile middle, int& vertices, vector<Joint>& joints) {
    vector<Piece> out;
    for (const auto& part : stretchesOf(street, middle)) {
        joints.push_back(*part.start);
        joints.push_back(*part.finish);
        // The stretch's own points, with the ones it is cut at.
        vector<float> at{part.from};
        for (const float s : street.at)
            if (s > part.from + .01f && s < part.to - .01f)
                at.push_back(s);
        at.push_back(part.to);
        Ring points;
        for (const float s : at)
            points.push_back(street.along(s));
        const auto isCorner = [&](size_t i) {
            const auto a = unit(points[i] - points[i - 1]), b = unit(points[i + 1] - points[i]);
            return dot(a, b) < std::cos(cornerDegrees * float(rad));
        };
        const auto fits = [&](size_t i, size_t j) {
            const float chord = distance(points[i], points[j]);
            if (chord < shortestPieceM)
                return true;
            if (chord > longestPieceM && j > i + 1)
                return false;
            for (size_t k = i + 1; k < j; ++k)
                if (distance(points[k], nearest(points[k], points[i], points[j])) > chordGapM)
                    return false;
            return true;
        };
        vector<size_t> stops{0};
        const size_t last = points.size() - 1;
        for (size_t i = 0; i < last;) {
            size_t j = i + 1;
            while (j < last && !isCorner(j) && fits(i, j + 1))
                ++j;
            stops.push_back(j);
            i = j;
        }
        // A short rest at the end goes to the piece before it, unless a corner parts them.
        const auto n = stops.size();
        const bool restIsShort =
            n > 2 && distance(points[stops[n - 2]], points[last]) < shortestPieceM && !isCorner(stops[n - 2]);
        if (restIsShort)
            stops.erase(stops.end() - 2);
        int before = -1;
        for (size_t k = 1; k < stops.size(); ++k) {
            const auto a = points[stops[k - 1]], b = points[stops[k]];
            const float from = at[stops[k - 1]], to = at[stops[k]];
            const int cuts = std::max(1, int(std::ceil(distance(a, b) / longestPieceM)));
            for (int c = 0; c < cuts; ++c) {
                const float u = float(c) / float(cuts), v = float(c + 1) / float(cuts);
                const bool isEnd = k + 1 == stops.size() && c + 1 == cuts;
                const int next = isEnd ? -1 : vertices++;
                out.push_back({mix(a, b, u), mix(a, b, v), mix(from, to, u), mix(from, to, v), before, next});
                before = next;
            }
        }
    }
    return out;
}

namespace {
// How near a native end must be to a joint's point on GSI's line to be the same place. Not nearer: a bank is
// matched to its street within a metre (StreetBridges.cpp), and a tile's border cuts each side for itself.
constexpr float samePlaceM = 1;
struct JointIndex {
    std::span<const Joint> joints;
    Grid grid{8};
    explicit JointIndex(std::span<const Joint> all) : joints(all) {
        for (size_t i = 0; i < joints.size(); ++i)
            grid.add(int(i), joints[i].surveyed, joints[i].surveyed);
    }
    const Joint* at(Point p) const {
        const Joint* best = nullptr;
        float range = samePlaceM;
        grid.visit(p, range, [&](int i) {
            const float d = distance(p, joints[size_t(i)].surveyed);
            if (d >= range)
                return;
            range = d;
            best = &joints[size_t(i)];
        });
        return best;
    }
};
} // namespace
vector<Shift> shiftsTo(std::span<const Road> roads, std::span<const Joint> joints) {
    const JointIndex index(joints);
    struct Place {
        Point p, move;
        bool fixed = false;
        vector<std::pair<int, float>> links;
        float rest = 0;
    };
    vector<Place> places;
    Grid near(4);
    const auto placeAt = [&](Point p) {
        int found = -1;
        near.visit(p, .4f, [&](int i) {
            if (distance(p, places[size_t(i)].p) < .4f)
                found = i;
        });
        if (found >= 0)
            return found;
        found = int(places.size());
        const auto* joint = index.at(p);
        places.push_back({p, joint ? joint->laid - p : Point{}, joint != nullptr, {}, 0});
        near.add(found, p, p);
        return found;
    };
    vector<std::array<int, 2>> ends;
    for (const auto& r : roads) {
        const int a = placeAt(r.a), b = placeAt(r.b);
        ends.push_back({a, b});
        if (a == b)
            continue;
        const float weight = 1 / std::max(.5f, r.length());
        places[size_t(a)].links.push_back({b, weight});
        places[size_t(b)].links.push_back({a, weight});
        // A street eases back to its own line over some 50 m. A bridge has only its banks to follow.
        const float rest = r.raisedStreet() ? 0.f : .02f;
        places[size_t(a)].rest = std::max(places[size_t(a)].rest, rest);
        places[size_t(b)].rest = std::max(places[size_t(b)].rest, rest);
    }
    for (int pass = 0; pass < 200; ++pass) {
        float largest = 0;
        for (auto& place : places) {
            if (place.fixed || place.links.empty())
                continue;
            Point sum{};
            float weight = place.rest;
            for (const auto& [other, w] : place.links) {
                sum += places[size_t(other)].move * w;
                weight += w;
            }
            const auto next = sum / weight;
            largest = std::max(largest, squared(next - place.move));
            place.move = next;
        }
        if (largest < 1e-8f)
            break;
    }
    vector<Shift> out;
    out.reserve(ends.size());
    for (const auto [a, b] : ends)
        out.push_back({places[size_t(a)].move, places[size_t(b)].move});
    return out;
}
void sink(vector<Road>& segments, std::span<const Road> sunk, const Network& network, int& vertices) {
    struct Cut {
        float from, to;
        const Road* road;
        bool turned;
    };
    vector<vector<Cut>> cuts(network.streets.size());
    Grid index(32);
    for (size_t i = 0; i < sunk.size(); ++i)
        if (sunk[i].underpass)
            index.add(int(i), sunk[i].a, sunk[i].b);
    for (size_t id = 0; id < network.streets.size(); ++id) {
        const auto& street = network.streets[id];
        const auto offLine = [&](Point p) {
            float gap = std::numeric_limits<float>::max();
            for (size_t i = 1; i < street.source.size(); ++i)
                gap = std::min(gap, distance(p, nearest(p, street.source[i - 1], street.source[i])));
            return gap;
        };
        std::set<int> near;
        for (size_t i = 1; i < street.source.size(); ++i) {
            const auto a = street.source[i - 1], b = street.source[i];
            const int parts = std::max(1, int(std::ceil(distance(a, b) / 24)));
            for (int k = 0; k <= parts; ++k)
                index.visit(mix(a, b, float(k) / float(parts)), 24, [&](int j) { near.insert(j); });
        }
        for (const int j : near) {
            const auto& road = sunk[size_t(j)];
            // Both are GSI's line as it came; the tunnel and the street over it lie half a metre apart.
            constexpr float sameLineM = .15f;
            const bool isOwn = road.tunnel == street.tunnel && offLine(road.a) < sameLineM &&
                               offLine(road.b) < sameLineM && offLine(mix(road.a, road.b, .5f)) < sameLineM;
            if (!isOwn)
                continue;
            const float a = street.project(road.a), b = street.project(road.b);
            if (std::abs(b - a) > .05f)
                cuts[id].push_back({std::min(a, b), std::max(a, b), &road, a > b});
        }
        std::ranges::sort(cuts[id], {}, &Cut::from);
    }
    vector<Road> out;
    out.reserve(segments.size());
    for (auto& r : segments) {
        const bool isSunk = r.web >= 0 && !cuts[size_t(r.web)].empty();
        if (!isSunk) {
            out.push_back(std::move(r));
            continue;
        }
        const auto& own = cuts[size_t(r.web)];
        // The piece ends where a native one does. An end nearer than this to the piece's own stands for it.
        constexpr float shortestM = 1.8f;
        vector<float> stops{r.webFrom, r.webTo};
        for (const auto& cut : own)
            for (const float at : {cut.from, cut.to}) {
                const bool isApart =
                    std::ranges::all_of(stops, [&](float s) { return std::abs(s - at) >= shortestM; });
                if (at > r.webFrom && at < r.webTo && isApart)
                    stops.push_back(at);
            }
        std::ranges::sort(stops);
        int before = r.vertexA;
        for (size_t i = 1; i < stops.size(); ++i) {
            const float span = std::max(r.webTo - r.webFrom, 1e-6f);
            const float u = (stops[i - 1] - r.webFrom) / span, v = (stops[i] - r.webFrom) / span;
            auto part = r;
            part.a = mix(r.a, r.b, u);
            part.b = mix(r.a, r.b, v);
            part.y0 = mix(r.y0, r.y1, u);
            part.y1 = mix(r.y0, r.y1, v);
            part.webFrom = stops[i - 1];
            part.webTo = stops[i];
            part.vertexA = before;
            part.vertexB = i + 1 == stops.size() ? r.vertexB : vertices++;
            before = part.vertexB;
            const float middle = (part.webFrom + part.webTo) * .5f;
            const auto cut =
                std::ranges::find_if(own, [&](const Cut& c) { return c.from <= middle && middle <= c.to; });
            if (cut != own.end()) {
                const auto& road = *cut->road;
                const auto at = [&](float s, float first, float last) {
                    const float t = saturate((s - cut->from) / (cut->to - cut->from));
                    return cut->turned ? mix(last, first, t) : mix(first, last, t);
                };
                part.underpass = true;
                part.underground = road.underground;
                part.y0 = at(part.webFrom, road.y0, road.y1);
                part.y1 = at(part.webTo, road.y0, road.y1);
                part.rim0 = at(part.webFrom, road.rim0, road.rim1);
                part.rim1 = at(part.webTo, road.rim0, road.rim1);
                part.width = road.width;
                part.layInCut();
            }
            out.push_back(std::move(part));
        }
    }
    segments.swap(out);
}
vector<Point> unjoined(std::span<const Road> roads, Tile middle, std::span<const Joint> joints) {
    const JointIndex index(joints);
    vector<Point> out;
    for (const auto& r : roads)
        for (const auto p : {r.a, r.b}) {
            const auto [x, y] = placeOf(p, middle);
            constexpr double edge = .0005; // a quarter of a metre
            const bool isAcross = x > -edge && x < areaSide + edge && y > -edge && y < areaSide + edge;
            const bool isOnBorder = isAcross && (std::abs(x) < edge || std::abs(x - areaSide) < edge ||
                                                 std::abs(y) < edge || std::abs(y - areaSide) < edge);
            if (isOnBorder && !index.at(p))
                out.push_back(p);
        }
    return out;
}

namespace {
task_vm_info_data_t memory() {
    task_vm_info_data_t info{};
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    const auto status = task_info(mach_task_self(), TASK_VM_INFO, task_info_t(&info), &count);
    return status == KERN_SUCCESS ? info : task_vm_info_data_t{};
}
} // namespace
uint64_t footprint() {
    return memory().phys_footprint;
}
uint64_t resident() {
    return memory().resident_size;
}

std::shared_future<std::shared_ptr<const Network>>
launch(std::function<std::shared_ptr<const Network>()> work) {
    using Work = std::packaged_task<std::shared_ptr<const Network>()>;
    auto task = std::make_unique<Work>(std::move(work));
    auto future = task->get_future().share();
    pthread_attr_t attributes;
    pthread_attr_init(&attributes);
    pthread_attr_setstacksize(&attributes, 8 << 20);
    pthread_attr_setdetachstate(&attributes, PTHREAD_CREATE_DETACHED);
    // The player waits for it when it was not begun early enough.
    pthread_attr_set_qos_class_np(&attributes, QOS_CLASS_USER_INITIATED, 0);
    pthread_t thread{};
    const auto body = [](void* data) -> void* {
        pthread_setname_np("web-roads");
        const std::unique_ptr<Work> owned(static_cast<Work*>(data));
        (*owned)();
        return nullptr;
    };
    const int status = pthread_create(&thread, &attributes, body, task.get());
    pthread_attr_destroy(&attributes);
    if (status != 0)
        throw std::runtime_error("web roads: no thread");
    (void)task.release();
    return future;
}

namespace {
string readText(const fs::path& file) {
    const auto bytes = readBytes(file);
    return {bytes.begin(), bytes.end()};
}
// A bare JavaScriptCore context with the bundle in it.
class Script {
    JSGlobalContextRef context = JSGlobalContextCreate(nullptr);

    static JSValueRef clock(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t, const JSValueRef[],
                            JSValueRef*) {
        static const auto start = Watch::now();
        return JSValueMakeNumber(ctx, double(since(start)) * 1e-3);
    }
    static JSValueRef collect(JSContextRef ctx, JSObjectRef, JSObjectRef, size_t, const JSValueRef[],
                              JSValueRef*) {
        JSGarbageCollect(ctx);
        return JSValueMakeUndefined(ctx);
    }
    void check(JSValueRef error) const {
        if (error)
            throw std::runtime_error("JavaScript: " + text(error));
    }

  public:
    explicit Script(const string& bundle) {
        auto* performance = JSObjectMake(context, nullptr, nullptr);
        set(performance, "now", JSObjectMakeFunctionWithCallback(context, nullptr, clock));
        set(JSContextGetGlobalObject(context), "performance", performance);
        run(bundle);
    }
    ~Script() {
        JSGarbageCollect(context);
        JSGlobalContextRelease(context);
    }
    Script(const Script&) = delete;
    Script& operator=(const Script&) = delete;

    string text(JSValueRef value) const {
        auto* copy = JSValueToStringCopy(context, value, nullptr);
        if (!copy)
            return "(no text)";
        string out(JSStringGetMaximumUTF8CStringSize(copy), '\0');
        out.resize(JSStringGetUTF8CString(copy, out.data(), out.size()) - 1);
        JSStringRelease(copy);
        return out;
    }
    JSValueRef run(const string& source) const {
        auto* code = JSStringCreateWithUTF8CString(source.c_str());
        JSValueRef error = nullptr;
        auto* result = JSEvaluateScript(context, code, nullptr, nullptr, 1, &error);
        JSStringRelease(code);
        check(error);
        return result;
    }
    JSValueRef call(const char* name, JSValueRef argument) const {
        auto* function = JSValueToObject(context, run(name), nullptr);
        JSValueRef error = nullptr;
        auto* result = JSObjectCallAsFunction(context, function, nullptr, 1, &argument, &error);
        check(error);
        return result;
    }
    JSObjectRef object() const { return JSObjectMake(context, nullptr, nullptr); }
    JSObjectRef array() const { return JSObjectMakeArray(context, 0, nullptr, nullptr); }
    JSObjectRef collector() const { return JSObjectMakeFunctionWithCallback(context, nullptr, collect); }
    void push(JSObjectRef array, unsigned index, JSValueRef value) const {
        JSObjectSetPropertyAtIndex(context, array, index, value, nullptr);
    }
    JSValueRef number(double v) const { return JSValueMakeNumber(context, v); }
    JSValueRef string_(const string& s) const {
        auto* copy = JSStringCreateWithUTF8CString(s.c_str());
        auto* value = JSValueMakeString(context, copy);
        JSStringRelease(copy);
        return value;
    }
    // The bytes themselves, not a copy: the caller holds them until the call is over.
    JSValueRef buffer(const Bytes& bytes) const {
        static uint8_t nothing = 0;
        auto* data = bytes.empty() ? &nothing : const_cast<uint8_t*>(bytes.data());
        return JSObjectMakeArrayBufferWithBytesNoCopy(
            context, data, bytes.size(), [](void*, void*) {}, nullptr, nullptr);
    }
    void set(JSObjectRef target, const char* name, JSValueRef value) const {
        auto* key = JSStringCreateWithUTF8CString(name);
        JSObjectSetProperty(context, target, key, value, kJSPropertyAttributeNone, nullptr);
        JSStringRelease(key);
    }
};

vector<Line> linesOf(const Json& rows) {
    vector<Line> out;
    out.reserve(rows.size());
    for (const auto& r : rows)
        out.push_back({r.at(1), r.at(2), r.at(3), r.at(5), r.at(6), r.at(7), r.at(4) == 1});
    return out;
}
Ring pointsOf(const Json& row) {
    Ring out;
    for (size_t i = 0; i + 1 < row.size(); i += 2)
        out.push_back(project(row[i], row[i + 1]));
    return out;
}
Street streetOf(const Json& row) {
    Street s;
    s.path = pointsOf(row.at("pts"));
    s.source = pointsOf(row.at("gsi"));
    s.at = row.at("cum").get<vector<float>>();
    const bool isWhole = s.path.size() >= 2 && s.path.size() == s.at.size() && s.source.size() >= 2;
    if (!isWhole)
        throw std::runtime_error("web roads: a street without a line");
    s.nodes = {row.at("nodes").at(0), row.at("nodes").at(1)};
    s.width = row.at("width");
    const auto& section = row.at("section");
    s.carriageway = section.at(0);
    s.shoulderL = section.at(1);
    s.shoulderR = section.at(2);
    s.median = section.at(3);
    s.lanes = std::max(1, row.at("lanes").get<int>());
    const int kind = row.at("kind");
    s.roadClass = kind == 0 || kind == 1 ? kind : 3;
    s.bridge = row.at("bridge");
    s.tunnel = row.at("tunnel");
    s.noOvertake = row.at("noOvertake");
    s.noLaneChange = row.at("noLaneChange");
    if (row.contains("oneway")) {
        s.oneWay = row.at("oneway");
        for (const int side : {0, 1})
            for (const auto& w : row.at("time").at(side))
                (side == 0 ? s.hours.on : s.hours.off).push_back({w.at(0), w.at(1), w.at(2)});
    }
    if (row.contains("shift")) {
        s.shift = row.at("shift");
        s.fitted = row.at("lod") == 2;
    }
    s.lines = linesOf(row.at("lines"));
    if (row.contains("linesBothWays"))
        s.linesBothWays = linesOf(row.at("linesBothWays"));
    for (const auto& g : row.at("gaps"))
        s.gaps.push_back({g.at(0), g.at(1)});
    return s;
}
} // namespace

struct Engine::Impl {
    const Catalog& catalog;
    fs::path data;
    string bundle;
    // Ward to its PLATEAU road tiles' folder, by LOD.
    std::array<std::map<string, string>, 3> folders;
    std::map<string, std::set<string>> listed;
    std::mutex running;
    // A context of its own for each run, released after it. Kept from run to run, or its garbage collected
    // between the steps, only to measure the memory (tools/WebRoads.cpp): one kept grew to 1.0-1.2 GB over
    // seven runs, where released ones fall back to some 0.1 GB within seconds, and collecting saved nothing.
    const bool keeps = flag("TOKYO_WEB_ROADS_KEEP"), collects = flag("TOKYO_WEB_ROADS_COLLECT");
    std::unique_ptr<Script> kept;

    explicit Impl(const Catalog& source) : catalog(source), data(source.root / "data") {
        // TOKYO_WEB_ROADS_BUNDLE: another build of the web's computation, to try a change of it.
        const auto* other = std::getenv("TOKYO_WEB_ROADS_BUNDLE");
        bundle = readText(other ? fs::path(other) : catalog.root / "web-roads.js");
        const auto wards = readJson(catalog.root / "web-roads.json");
        for (const int lod : {1, 2})
            folders[size_t(lod)] = wards.at("lod" + std::to_string(lod)).get<std::map<string, string>>();
        for (const string dir : {"regs", "signals", "junctions", "footbridges", "turnlanes", "roadlanes"}) {
            const auto tiles = readJson(data / dir / "meta.json").at("tiles").get<vector<string>>();
            listed[dir] = {tiles.begin(), tiles.end()};
        }
    }
    // RegulationTiles.around: the z14 tiles over the nine z16 ones.
    JSObjectRef regulations(const Script& script, Tile middle) const {
        std::set<string> keys;
        for (const auto t : tilesRound(middle))
            keys.insert(Tile{t.x / 4, t.y / 4, 14}.key());
        auto* out = script.array();
        unsigned count = 0;
        for (const auto& [dir, known] : listed)
            for (const auto& key : keys) {
                if (!known.contains(key))
                    continue;
                auto* row = script.object();
                script.push(out, count++, row);
                script.set(row, "dir", script.string_(dir));
                script.set(row, "text", script.string_(readText(data / dir / (key + ".json"))));
            }
        return out;
    }
    string compute(const Script& script, Tile middle, std::span<const Source> sources) const {
        auto* request = script.object();
        // Each value hangs on the request as soon as it is made, so the collector finds it.
        const auto held = [&](const char* name) {
            auto* list = script.array();
            script.set(request, name, list);
            return list;
        };
        script.set(request, "op", script.string_("streets"));
        script.set(request, "x", script.number(middle.x));
        script.set(request, "y", script.number(middle.y));
        auto *gsi = held("gsi"), *tran = held("tran");
        unsigned roads = 0, areas = 0;
        for (const auto& s : sources) {
            auto* row = script.object();
            const bool isRoad = s.lod == 0;
            script.push(isRoad ? gsi : tran, isRoad ? roads++ : areas++, row);
            script.set(row, "x", script.number(s.tile.x));
            script.set(row, "y", script.number(s.tile.y));
            script.set(row, "lod", script.number(s.lod));
            script.set(row, "bytes", script.buffer(*s.bytes));
        }
        script.set(request, "regs", regulations(script, middle));
        if (collects)
            script.set(request, "collect", script.collector());
        return script.text(script.call("sharedRoads", request));
    }
};
Engine::Engine(const Catalog& catalog) : impl(std::make_unique<Impl>(catalog)) {
}
Engine::~Engine() = default;

vector<Engine::Wanted> Engine::wanted(Tile middle) const {
    // main.ts asks for the wards within 1.1 km of the car. Here round the middle tile's centre, which holds
    // the nine tiles whole, so every place in the tile gets the same streets.
    constexpr double boxLon = .012, boxLat = .01;
    const auto [lon, lat] = unproject(middle.point(.5, .5));
    Box box;
    box.add(project(lon - boxLon, lat - boxLat));
    box.add(project(lon + boxLon, lat + boxLat));
    std::set<string> wards;
    for (const auto& town : impl->catalog.towns) {
        const bool isNear = town.box.hi.x >= box.lo.x && town.box.lo.x <= box.hi.x &&
                            town.box.hi.z >= box.lo.z && town.box.lo.z <= box.hi.z;
        if (isNear)
            wards.insert(town.ward);
    }
    vector<Wanted> out;
    for (const int lod : {2, 1})
        for (const auto& ward : wards) {
            const auto folder = impl->folders[size_t(lod)].find(ward);
            if (folder == impl->folders[size_t(lod)].end())
                continue;
            for (const auto tile : tilesRound(middle))
                out.push_back({tile, lod, folder->second + "/" + tile.url() + ".mvt"});
        }
    return out;
}
std::shared_ptr<const Network> Engine::run(Tile middle, std::span<const Source> sources) {
    const std::lock_guard one(impl->running);
    const auto began = Watch::now();
    const auto before = footprint();
    string text;
    {
        std::unique_ptr<Script> own;
        auto& script = impl->keeps ? impl->kept : own;
        if (!script)
            script = std::make_unique<Script>(impl->bundle);
        text = impl->compute(*script, middle, sources);
    }
    const auto line = text.find('\n');
    const auto marks = Json::parse(text.begin(), text.begin() + long(line));
    const auto rows = Json::parse(text.begin() + long(line) + 1, text.end());
    auto out = std::make_shared<Network>();
    out->middle = middle;
    for (const auto& s : sources) {
        const bool hasStreets = s.lod == 0 && !s.bytes->empty();
        if (hasStreets)
            out->tiles.push_back(s.tile);
    }
    for (const auto& row : rows.at("streets"))
        out->streets.push_back(streetOf(row));
    if (out->streets.empty())
        throw std::runtime_error("web roads: no streets");
    const auto us = [&](const char* name) { return int64_t(marks.at(name).get<double>() * 1000); };
    log("web_roads_computed", {{"tile", middle.url()},
                               {"streets", out->streets.size()},
                               {"tiles", sources.size()},
                               {"decodeUs", us("decodeMs")},
                               {"computeUs", us("computeMs")},
                               {"plansUs", us("plansMs")},
                               {"textBytes", text.size()},
                               {"footprintBefore", before},
                               {"footprintAfter", footprint()},
                               {"durationUs", since(began)}});
    return out;
}
} // namespace tokyo::web
