#include "CabinRules.hpp"
#include "Entrance.hpp"
#include "EntranceRules.hpp"
#include "FacadeRules.hpp"
#include "Geometry.hpp"
#include "GuideArt.hpp"
#include "KerbsideRules.hpp"
#include "OrbisRules.hpp"
#include "PolePosters.hpp"
#include "PursuitScene.hpp"
#include "Rooftops.hpp"
#include "Signboards.hpp"
#include <chrono>
#include <functional>

namespace tokyo {
namespace {
struct Material {
    F4 color{1, 1, 1, 1};
    Surface kind = Matte;
    int tex = 0;
};
// A street tree's vertex (the model's second UV, TREE_MARKS) for Drive.metal: a leaf card keeps its
// turn to fall in w (leafFrom ... 1) and a grey of its shade, which the tree's season colours
// (objectsFor); wood is -1 and the fine twigs -2 in w, both in the bark's colour. Why a grey: the
// former green ground muddied the cherry's white and the ginkgo's yellow. The pit (TREE_MARKS.pit)
// is not imported. Why the grey and the gain in the encoded space: lit opens albedo by pow 2.2.
F4 treeMark(F2 marks) {
    namespace trees = rules::trees;
    const auto [order, shade] = std::pair{double(marks.x), double(marks.y)};
    const bool leaf = order >= trees::leafFrom / 2;
    if (leaf) {
        const float grey =
            float(std::pow((shade * trees::leafRange + trees::leafLeast) * trees::leafGain, 1 / 2.2));
        return {grey, grey, grey, float(order)};
    }
    const bool twig = order <= trees::twigMark / 2 && order > (trees::pitMark + trees::twigMark) / 2;
    return rgb(0x675244, twig ? -2.f : -1.f);
}
// The 検問's board's layer (GuideArt.cpp paintCheckpointSign), which checkpoint.glb's SignFace shows.
const string checkpointSign = "checkpoint-sign";
class Import {
    Assets& assets;
    string file;
    Bytes data;
    Glb model;
    std::map<int, Material> materials;
    // The colours a dress puts on materials by name (officer.ts dressColour), over the file's own, and the
    // material that takes the instance's tint instead (the 駐車監視員's skin, one each).
    std::map<string, F4> dye;
    string tinted;
    Material material(int index) {
        if (index < 0)
            return {};
        if (materials.contains(index))
            return materials[index];
        const auto& doc = model.doc;
        const auto& source = doc.at("materials").at(index);
        const auto& pbr = source.value("pbrMetallicRoughness", Json::object());
        const auto& values = arrayOf(pbr, "baseColorFactor");
        Material m;
        if (values.size() >= 3)
            for (int i = 0; i < 3; ++i)
                m.color[i] = std::pow(values[i].get<float>(), 1 / 2.2f);
        if (pbr.contains("baseColorTexture")) {
            const int slot = pbr.at("baseColorTexture").at("index");
            const int image = doc.at("textures").at(slot).at("source");
            const auto& info = doc.at("images").at(image);
            if (info.contains("bufferView"))
                m.tex =
                    assets.addImage(file + "#" + std::to_string(image), model.buffer(info.at("bufferView")));
        }
        const string name = source.value("name", "");
        const bool vehicle = file == "models/car.glb" || file == "models/truck10t.glb";
        // The officers keep their own cloth (officer.ts: the file's materials, recoloured by dress only).
        // Why not the pedestrians' names below: police.glb's Shirt, Pants and Skin are the uniform's, and
        // a Clothing shirt would take the instance's tint.
        const bool uniformed =
            file == "models/police.glb" || file == "models/police_rider.glb" || !dye.empty();
        if (uniformed) {
            if (dye.contains(name))
                m.color = dye.at(name);
            const bool byInstance = !tinted.empty() && name == tinted;
            if (byInstance)
                m.kind = Clothing;
            materials[index] = m;
            return m;
        }
        // The helicopter's and the 検問's lamps, lit by the instance's lights (Drive.metal propLamp) in their
        // emissive colour; the board's face shows its painted layer.
        const bool stage3 = file == "models/police_heli.glb" || file == "models/checkpoint.glb";
        const auto lamp = stage3 ? propLampOf(name) : std::nullopt;
        if (lamp) {
            m.kind = *lamp;
            const auto& glow = arrayOf(source, "emissiveFactor");
            if (glow.size() >= 3)
                for (int i = 0; i < 3; ++i)
                    m.color[i] = std::pow(glow[i].get<float>(), 1 / 2.2f);
            materials[index] = m;
            return m;
        }
        // The board's face lit as any painted part. Why not Sign, as the 予告看板 and the guide boards: their
        // sheeting glows a little at night (Drive.metal), and pursuitScene.ts gives the board a plain
        // material with the picture as its map and no emissive.
        if (stage3 && name == "SignFace") {
            m.kind = Matte;
            m.color = rgb(0xffffff);
            m.tex = assets.textures.find(checkpointSign);
            materials[index] = m;
            return m;
        }
        // The 予告看板's face prints like a guide board's: retroreflective sheeting with a little glow at
        // night (orbis.ts's emissiveIntensity 0.18, Drive.metal's Sign).
        if (name == "GuideFace" || (name == "SignFace" && file == "models/orbis.glb")) {
            m.kind = Sign;
            m.color = rgb(0xffffff);
        } else if (name == "Paint" && vehicle)
            m.kind = BodyPaint;
        else if (name == "HeadLamp" || name == "LampLowFront")
            m.kind = HeadLight;
        else if (name == "TailLamp" || name == "LampLowRear")
            m.kind = TailLight;
        else if (name == "IndicatorL")
            m.kind = BlinkerL;
        else if (name == "IndicatorR")
            m.kind = BlinkerR;
        // The police models' 赤色の警光灯 halves (vehicleModels.ts beacons: BeaconL… and BeaconR…).
        else if (name.starts_with("BeaconL"))
            m.kind = BeaconL;
        else if (name.starts_with("BeaconR"))
            m.kind = BeaconR;
        else if (name == "Reverse")
            m.kind = ReverseLight;
        else if (name == "StreetTree")
            m.kind = Foliage;
        else if (name == "Shirt")
            m.kind = Clothing;
        else if (name == "Pants")
            m.color = rgb(0x33374a);
        else if (name == "Hair")
            m.color = rgb(0x281f1c);
        else if (name == "Shoes")
            m.color = rgb(0x302722);
        else if (name == "Skin")
            m.color = rgb(0xd59e80);
        else if (name == "TaxiSign" || name == "Vacancy" || name == "Dest")
            m.kind = RoadLight;
        else if (name == "Lens" || name == "PedLens")
            m.color = rgb(0x132224);
        else if (name.find("Glass") != string::npos || name == "Mirror")
            m.kind = Glass;
        else if (name.find("Brick") != string::npos || name.find("Granite") != string::npos)
            m.kind = Brick;
        if (name == "Glass" || name == "GlassLow")
            m.color = rgb(0x213547);
        if (name == "Trim" && vehicle)
            m.color = rgb(0x34383c);
        if (name == "Chrome")
            m.kind = Glass;
        if (file == "models/kerbside.glb") {
            if (name == "VendingDisplay")
                m.kind = VendingDisplay;
            else if (name == "TintCar")
                m.kind = BodyPaint;
            else if (name.starts_with("Tint") || name == "StreetsideSigns")
                m.kind = StreetPaint;
        }
        // Every material of the rooftop parts takes its building's shade (rooftops.ts shadeOf), as the
        // Web's one vertex-coloured material does; the instance's tint carries it (Geometry.cpp rooftops).
        if (file == "models/rooftop_parts.glb")
            m.kind = StreetPaint;
        if (file == "models/cockpit.glb") {
            m.kind = Cabin;
            if (name.starts_with("Gauge_") || name == "Needle")
                m.kind = Instrument;
            else if (name.starts_with("MirrorSurface_"))
                m.kind = InteriorMirror;
            else if (name == "Lamp_HighBeam")
                m.kind = BeamLamp;
            else if (name == "Lamp_Parking")
                m.kind = ParkLamp;
            else if (name == "Lamp_TurnL")
                m.kind = TurnLeft;
            else if (name == "Lamp_TurnR")
                m.kind = TurnRight;
            if (name.starts_with("Lamp_") && source.contains("emissiveTexture")) {
                const int slot = source.at("emissiveTexture").at("index");
                const int image = doc.at("textures").at(slot).at("source");
                const auto& info = doc.at("images").at(image);
                m.tex =
                    assets.addImage(file + "#" + std::to_string(image), model.buffer(info.at("bufferView")));
                m.color = rgb(0xffffff);
            }
        }
        // Lit as the cockpit's own parts, which leave the windshield's drops out of them (Drive.metal's
        // coverage). Why not the Web's fur sheen and brocade normals: the cabin's shading has neither.
        if (file == "models/mirror_charms.glb")
            m.kind = Cabin;
        materials[index] = m;
        return m;
    }
    // pursuitScene.ts Heli.update and Checkpoint.update: which emissiveIntensity each lamp material takes.
    static std::optional<Surface> propLampOf(const string& name) {
        if (name == "AntiCollision" || name == "LampRed" || name == "BatonLight")
            return PropLampX;
        if (name == "Strobe")
            return PropLampY;
        if (name == "NavRed" || name == "NavGreen")
            return PropLampZ;
        if (name == "SearchLens")
            return PropLampW;
        return std::nullopt;
    }
    void add(Mesh& parentMesh, int index, Mat parent, bool taxi, int level) {
        if (level > 32)
            throw std::runtime_error("Recursive model");
        const auto& node = model.doc.at("nodes").at(index);
        const string name = node.value("name", "");
        if ((!taxi && (name == "Taxi" || name == "TaxiLow")) || (taxi && name == "Private"))
            return;
        Mat matrix = simd_mul(parent, model.matrix(node));
        const bool joint =
            file == "models/cockpit.glb" && (name == "SteeringWheel" || name.starts_with("WiperArm_") ||
                                             name.starts_with("Needle_") || name.starts_with("Stalk_"));
        Mesh& mesh = joint ? assets.models[name] : parentMesh;
        if (joint) {
            const auto& info = node.at("extras");
            float gain = 1;
            if (name == "SteeringWheel")
                gain = info.at("rotation_z_per_steer_rad");
            else if (name.starts_with("WiperArm_"))
                gain = info.at("sweep_deg").get<float>() * float(rad);
            else if (name.starts_with("Needle_"))
                gain = info.at("rad_per_unit");
            else
                gain = name == "Stalk_Wiper" ? -.15f : .2f;
            assets.textures.joints.push_back({name, matrix, gain});
            matrix = matrix_identity_float4x4;
        }
        for (int child : arrayOf(node, "children"))
            add(mesh, child, matrix, taxi, level + 1);
        if (!node.contains("mesh"))
            return;
        const auto& primitives = model.doc.at("meshes").at(node.at("mesh").get<int>()).at("primitives");
        for (const auto& prim : primitives) {
            const auto source = model.decode(prim);
            const auto m = material(source.material);
            if (name == "Windshield")
                continue;
            const auto base = uint32_t(mesh.vertices.size());
            for (const auto& vertex : source.vertices) {
                // A one-skin body bent into the pose being baked (body.ts), in its own space.
                const auto [local, normal] =
                    bending ? pursuit::bend(*bending, vertex.pos, vertex.normal, vertex.marks)
                            : std::pair{vertex.pos, vertex.normal};
                const F3 p = transform(matrix, local);
                F3 n = xyz(simd_mul(matrix, extend(normal, 0)));
                if (simd_length_squared(n) < 1e-6f)
                    n = F3{0, 1, 0};
                F4 color = m.color;
                if (m.kind == Foliage)
                    color = treeMark(vertex.marks);
                mesh.vertices.push_back({p, simd_normalize(n), color, vertex.uv, m.kind, uint32_t(m.tex)});
            }
            for (auto i : source.indices)
                mesh.indices.push_back(base + i);
        }
    }

  public:
    Import(Assets& store, const fs::path& root, string path)
        : assets(store), file(std::move(path)), data(readBytes(root / file)), model(data) {}
    // While set, the parts imported are bent into this pose (officer.ts BODIES).
    std::optional<pursuit::BodyRows> bending;
    // Recolours the materials named for the parts imported from now on.
    void dress(std::map<string, F4> colours, string byInstance = {}) {
        dye = std::move(colours);
        tinted = std::move(byInstance);
        materials.clear();
    }
    // The scene's extras (police.glb: its dresses and colours).
    const Json& extras() const {
        static const Json none = Json::object();
        const auto& scene = model.doc.at("scenes").at(model.doc.value("scene", 0));
        return scene.contains("extras") ? scene.at("extras") : none;
    }
    // A node as the Web clones and puts it (pursuitScene.ts put): without its own place and turn, which the
    // caller gives; that place is kept as the part's pivot (Materials::pivots).
    void bare(const string& out, const string& name) {
        const int index = model.find(name);
        const auto& node = model.doc.at("nodes").at(index);
        const Mat own = model.matrix(node);
        assets.textures.pivots[out] = xyz(own.columns[3]);
        auto& mesh = assets.models[out];
        add(mesh, index, simd_inverse(own), false, 0);
        if (mesh.empty())
            throw std::runtime_error("Model has no triangles " + name);
    }
    // `at`: where the part goes in the model it joins (what a hand holds), its own place without one.
    void part(const string& out, const string& name, bool taxi = false, Mat at = matrix_identity_float4x4) {
        auto& mesh = assets.models[out];
        add(mesh, model.find(name), at, taxi, 0);
        if (mesh.empty())
            throw std::runtime_error("Model has no triangles " + name);
    }
    void whole(const string& out) {
        int index = model.doc.value("scene", 0);
        for (int node : model.doc.at("scenes").at(index).at("nodes"))
            add(assets.models[out], node, matrix_identity_float4x4, false, 0);
    }
};
} // namespace

int Assets::addImage(const string& name, std::span<const uint8_t> data) {
    if (textures.ids.contains(name))
        return textures.ids.at(name);
    return addImage(name, decodeImage(data, 512));
}
int Assets::addImage(const string& name, Picture picture) {
    const int index = int(images.size());
    images.push_back(std::move(picture));
    textures.ids[name] = index;
    return index;
}
namespace {
// The stripes of an ETC gate's bar as a layer: the region over and over down a square. Why not stretched
// over the whole layer as the other pictures: a bar is 7 cm of 512 rows, and from 20 m the mipmap those
// ask for takes the stripes along it for one grey.
Picture stackedStripes(const Picture& sheet, const std::array<int, 4>& px) {
    const auto [x, y, w, h] = px;
    Picture stack{w, w, Bytes(size_t(w) * size_t(w) * 4)};
    const size_t row = size_t(w) * 4;
    for (int line = 0; line < w; ++line) {
        const auto from = size_t((y + line % h) * sheet.width + x) * 4;
        std::copy_n(sheet.rgba.begin() + ptrdiff_t(from), row,
                    stack.rgba.begin() + ptrdiff_t(size_t(line) * row));
    }
    return cropImage(stack, {0, 0, w, w}, 512);
}
// The bar 1 m long out along +x from its hinge, one row of the stripes on every side: entrance::barPose
// gives it its length. A sign's surface, so the stripes show at night (the Web lets them glow a little).
Mesh gateBar(uint32_t layer) {
    using namespace rules::entrance;
    constexpr float y = shape_barUp * .5f, z = shape_barAlong * .5f;
    constexpr auto region = sheetRegions[size_t(entrance::Art::BarStripes)].px;
    // The part of the stripes' length an end shows, as wide as the bar is there.
    constexpr float end = shape_barAlong / bar_maxLengthM;
    constexpr float inset = 1.f / 512, rows = float(region[3]) / float(region[2]);
    Mesh mesh;
    const auto face = [&](F3 topLeft, F3 topRight, F3 bottomRight, F3 bottomLeft, F3 normal, float span) {
        mesh.quad(topLeft, topRight, bottomRight, bottomLeft, rgb(0xffffff), Sign, normal, layer);
        const float left = inset, right = span - inset, top = inset, bottom = rows - inset;
        const std::array<F2, 4> uv{{{left, top}, {right, top}, {right, bottom}, {left, bottom}}};
        for (size_t i = 0; i < uv.size(); ++i)
            mesh.vertices[mesh.vertices.size() - uv.size() + i].uv = uv[i];
    };
    face(F3{0, y, z}, F3{1, y, z}, F3{1, -y, z}, F3{0, -y, z}, F3{0, 0, 1}, 1);
    face(F3{1, y, -z}, F3{0, y, -z}, F3{0, -y, -z}, F3{1, -y, -z}, F3{0, 0, -1}, 1);
    face(F3{0, y, -z}, F3{1, y, -z}, F3{1, y, z}, F3{0, y, z}, F3{0, 1, 0}, 1);
    face(F3{0, -y, z}, F3{1, -y, z}, F3{1, -y, -z}, F3{0, -y, -z}, F3{0, -1, 0}, 1);
    face(F3{1, y, z}, F3{1, y, -z}, F3{1, -y, -z}, F3{1, -y, z}, F3{1, 0, 0}, end);
    face(F3{0, y, -z}, F3{0, y, z}, F3{0, -y, z}, F3{0, -y, -z}, F3{-1, 0, 0}, end);
    return mesh;
}
// One piece of a charm's cord: a tube of mirrorCharm.ts's SIDES sides round, its ends open. The colour
// is the mesh's. Why not the instance's tint: the cabin's surfaces take none (the cockpit passes the
// car's paint in it), and inCabin uses it for the place.
Mesh cordPiece(unsigned colour) {
    Mesh mesh;
    for (int k = 0; k < charm::SIDES; ++k) {
        const float angle = float(k) / charm::SIDES * 2 * pi;
        const F3 out{std::cos(angle), 0, std::sin(angle)};
        for (const float y : {0.f, -1.f})
            mesh.vertices.push_back({out + F3{0, y, 0}, out, rgb(colour), {}, Cabin, 0});
        const auto top = uint32_t(k) * 2, next = uint32_t((k + 1) % charm::SIDES) * 2;
        for (const uint32_t i : {top, top + 1, next, next, top + 1, next + 1})
            mesh.indices.push_back(i);
    }
    return mesh;
}
} // namespace
namespace {
// An officer standing, model `model` (the rigid parts and the legs' body standing), its upper body waving the
// light in pursuit::wavePoses poses when `waves` (`<model>-upper-<pose>`, the 検問's), and when `stops` what
// the roadside stop draws (pursuitScene.ts StopOfficer): the rigid parts alone (`<model>-rigid`), the upper
// body standing (`<model>-upper-stand`), and both bodies in pursuit::walkPoses poses of the walk
// (`<model>-walk-<pose>`); with `writes` the upper body writing the ticket too (`<model>-upper-write`).
// `shown`: the parts officer.ts shownParts gives, the bodies bent (body.ts).
void bakeOfficer(Import& file, const string& model, const vector<string>& shown, bool waves, bool stops,
                 bool writes = true) {
    using namespace pursuit::rules;
    const auto isBody = [](const string& part) {
        return std::ranges::find(OFFICER_BODIES, part) != std::end(OFFICER_BODIES);
    };
    std::optional<string> upper, lower;
    for (const auto& part : shown) {
        const bool body = isBody(part);
        // The trunk that carries the arms waves; the legs' body stands.
        const bool arms = body && part.starts_with("Upper");
        if (arms) {
            upper = part;
            continue;
        }
        if (body)
            lower = part;
        file.bending = body ? std::optional(pursuit::rowsOf(pursuit::standing())) : std::nullopt;
        file.part(model, part);
        if (!body && stops)
            file.part(model + "-rigid", part);
    }
    if (!upper || !lower)
        throw std::runtime_error("The officer's model has no upper or no lower body for " + model);
    const auto bent = [&](const string& out, const string& part, const pursuit::BodyPose& pose) {
        file.bending = pursuit::rowsOf(pose);
        file.part(out, part);
    };
    if (waves)
        for (int pose = 0; pose < pursuit::wavePoses; ++pose)
            bent(model + "-upper-" + std::to_string(pose), *upper, pursuit::waving(pursuit::wavePhase(pose)));
    if (!stops) {
        file.bending.reset();
        return;
    }
    bent(model + "-upper-stand", *upper, pursuit::standing());
    if (writes)
        bent(model + "-upper-write", *upper, pursuit::writing());
    for (int pose = 0; pose < pursuit::walkPoses; ++pose) {
        const auto walk = pursuit::walking(pursuit::walkPhase(pose));
        const string out = model + "-walk-" + std::to_string(pose);
        bent(out, *lower, walk);
        bent(out, *upper, walk);
    }
    file.bending.reset();
}
// One of the officer's dresses (officer.ts createOfficer, model `officer-<dress>`): the parts police.glb's
// extras list for it, the cloth recoloured (dressColour). The 検問's dresses wave the light (`waves`), the
// roadside stop's walk up to the window (`stops`).
void loadOfficer(Import& police, pursuit::Dress dress, bool waves, bool stops) {
    using namespace pursuit::rules;
    const auto& extras = police.extras().at("police");
    const auto& colours = extras.at("colors");
    const auto colour = [&](const char* key) {
        return rgb(unsigned(std::stoul(colours.at(key).get<string>().substr(1), nullptr, 16)));
    };
    std::map<string, F4> dye;
    if (dress == pursuit::Dress::summer) {
        dye["Shirt"] = colour("summerShirt");
        dye["Pants"] = colour("summerTrousers");
    }
    if (dress != pursuit::Dress::traffic)
        dye["Hands"] = colour("skin");
    police.dress(std::move(dye));
    vector<string> shown(std::begin(OFFICER_BASE_FOOT), std::end(OFFICER_BASE_FOOT));
    for (const auto& part : extras.at("variants").at(pursuit::name(dress)).at("show"))
        shown.push_back(part.get<string>());
    bakeOfficer(police, string("officer-") + pursuit::name(dress), shown, waves, stops);
}
// The 駐車監視員 (parkingPatrol.ts spawn: human.ts createHuman's plain figure in their green,
// street_gear.glb's cap on the head and the terminal in the right hand), baked as an officer who walks and
// stands. One model for the two: the skin, all they differ by, is the instance's tint.
void loadWarden(Assets& assets, const fs::path& root) {
    using namespace pursuit::rules;
    const string model = "officer-warden";
    Import human(assets, root, "models/human.glb");
    human.dress({{"Shirt", rgb(WARDEN_uniform)},
                 {"Pants", rgb(WARDEN_trousers)},
                 {"Hair", rgb(WARDEN_hair)},
                 {"Shoes", rgb(WARDEN_shoes)}},
                "Skin");
    bakeOfficer(human, model, {std::begin(WARDEN_PARTS), std::end(WARDEN_PARTS)}, false, true, false);
    Import gear(assets, root, "models/street_gear.glb");
    gear.part(model, "WardenCap");
    gear.part(model + "-rigid", "WardenCap");
    const auto held = [&](const string& out, const pursuit::BodyPose& pose) {
        gear.part(out, "WardenTerminal", false,
                  pursuit::jointFrame(pursuit::rowsOf(pose), pursuit::forearmR));
    };
    held(model + "-upper-stand", pursuit::standing());
    for (int pose = 0; pose < pursuit::walkPoses; ++pose)
        held(model + "-walk-" + std::to_string(pose), pursuit::walking(pursuit::walkPhase(pose)));
}
// The camera's flash (parkingPatrol.ts flashBulb) and the 確認標章 (main.ts `ticket`), each a light of its
// own.
void addParkingProps(std::map<string, Mesh>& models) {
    using namespace pursuit::rules;
    auto& bulb = models["wardenFlash"];
    constexpr int around = 8, up = 6;
    for (int j = 0; j <= up; ++j)
        for (int i = 0; i <= around; ++i) {
            const float polar = pi * float(j) / up, turn = 2 * pi * float(i) / around;
            const F3 out{std::sin(polar) * std::cos(turn), std::cos(polar), std::sin(polar) * std::sin(turn)};
            bulb.vertices.push_back({out * WARDEN_FLASH_bulbM, out, F4{1, 1, 1, 1}, {}, Light, 0});
        }
    for (int j = 0; j < up; ++j)
        for (int i = 0; i < around; ++i) {
            const auto a = uint32_t(j * (around + 1) + i), b = a + around + 1;
            for (const uint32_t k : {a, a + 1, b, a + 1, b + 1, b})
                bulb.indices.push_back(k);
        }
    auto& sticker = models["parkingSticker"];
    constexpr float x = STICKER_width / 2, y = STICKER_height / 2;
    const F4 white{1, 1, 1, 1};
    sticker.quad(F3{-x, y, 0}, F3{x, y, 0}, F3{x, -y, 0}, F3{-x, -y, 0}, white, Light, F3{0, 0, 1});
    sticker.quad(F3{x, y, 0}, F3{-x, y, 0}, F3{-x, -y, 0}, F3{x, -y, 0}, white, Light, F3{0, 0, -1});
}
} // namespace
// 段階 3 (pursuitScene.ts loadPursuitModels): the helicopter's parts to turn apart, the 検問's pieces as the
// Web clones them, the board's face, the officer in the 交通整理 and 夏服 dresses with the light, and the
// roadside stop's officer in the 地域 dress and the 白バイ's rider (police_rider.glb, the 乗車服 as it is:
// officer.ts dresses the foot officer only). Before the guide boards' pages (firstGuide), which would write
// over the board's layer.
void Assets::loadStageThree(Assets& assets, const fs::path& root) {
    assets.addImage(checkpointSign, paintCheckpointSign());
    Import heli(assets, root, "models/police_heli.glb");
    for (const string part : {"Body", "MainRotor", "TailRotor", "Searchlight"})
        heli.bare("heli" + part, part);
    Import props(assets, root, "models/checkpoint.glb");
    for (const string part : {"Cone", "ConeBar", "Sign", "Lamp", "Baton"})
        props.bare("checkpoint" + part, part);
    Import police(assets, root, "models/police.glb");
    // dressFor gives the 検問 交通整理 or 夏服, the roadside stop 地域 or 夏服: the 夏服 serves both, and
    // each dress bakes only the poses of the scenes that wear it.
    loadOfficer(police, pursuit::Dress::traffic, true, false);
    loadOfficer(police, pursuit::Dress::summer, true, true);
    loadOfficer(police, pursuit::Dress::patrol, false, true);
    Import rider(assets, root, "models/police_rider.glb");
    using namespace pursuit::rules;
    bakeOfficer(rider, "officer-rider", {std::begin(OFFICER_BASE_RIDER), std::end(OFFICER_BASE_RIDER)}, false,
                true);
    loadWarden(assets, root);
    addParkingProps(assets.models);
}
Assets::Assets(const Catalog& catalog) {
    const auto& root = catalog.root;
    images.push_back({512, 512, Bytes(512 * 512 * 4, 255)});
    auto load = [&](const string& name, const string& path) {
        addImage(name, readBytes(root / "assets" / path));
    };
    load("asphalt", "road/textures/asphalt_albedo.jpg");
    load("grass", "ground/textures/ground_grass.jpg");
    load("paving", "ground/textures/ground_paving.jpg");
    load("wear", "road/textures/marking_wear.png");
    for (const string name : district::textures) {
        const string prefix = "buildings/textures/facade_" + name;
        load(name, prefix + ".jpg");
        // Facades are opaque. Packing the window mask in alpha makes a
        // single sample sufficient in the city, mirror and reflection passes.
        const auto mask = decodeImage(readBytes(root / "assets" / (prefix + "_mask.png")), 512);
        auto& color = images.at(textures.find(name)).rgba;
        if (mask.rgba.size() != color.size())
            throw std::runtime_error("Invalid window mask for " + name);
        for (size_t i = 0; i < color.size(); i += 4)
            color[i + 3] = mask.rgba[i];
    }
    for (const auto& [key, path] : catalog.street.faces)
        load(key, path);
    // The pictures at a 都市高速 entrance, a layer each. Why not the sheet as one layer, with the Web's
    // UVs: a layer is 512 px square, which would leave the board 「はいっちゃだめ」 284 px across and bring
    // its neighbours in over the 16 px between them, 4 px there.
    {
        using namespace rules::entrance;
        const auto sheet = decodeImage(readBytes(root / "assets/expressway/entrance/entrance.png"));
        if (sheet.width != sheet_width || sheet.height != sheet_height)
            throw std::runtime_error("The entrance sheet's size changed");
        const auto& stripes = sheetRegions[size_t(entrance::Art::BarStripes)];
        for (const auto& region : sheetRegions)
            addImage(region.name, &region == &stripes ? stackedStripes(sheet, region.px)
                                                      : cropImage(sheet, region.px, 512));
    }
    // The made-up chains' art, a page each in the chains' order (ChainSpots.hpp page), before the guide
    // signs' pages, which follow firstGuide.
    if (!catalog.chains.brands.empty()) {
        const auto sheet = decodeImage(readBytes(root / "assets/chainspots/textures/chainspots.png"));
        for (size_t row = 0; row < catalog.chains.brands.size(); ++row)
            addImage("chain:" + std::to_string(row), chain::page(sheet, catalog.chains.sheet, int(row)));
    }
    // The 袖看板's faces, a few to a page (Signboards.hpp page), before the guide signs' pages too. At full
    // size: a page takes the faces' own pixels, not the sheet squeezed to 512 px.
    if (!catalog.signShops.kinds.empty()) {
        const auto sheet = decodeImage(readBytes(root / "assets/signboards/textures/signboards.png"));
        for (int i = 0; i < signboard::pageCount(catalog.signShops); ++i)
            addImage(signboard::pageName(i), signboard::page(sheet, catalog.signShops, i));
    }
    textures.cabin = readCabin(root);
    Import car(*this, root, "models/car.glb");
    car.part("car", "CarHi");
    car.part("taxiHi", "CarHi", true);
    car.part("traffic", "CarLow");
    car.part("taxi", "CarLow", true);
    car.part("wheel", "Wheel");
    car.part("caliper", "Caliper");
    for (const auto& l : catalog.landmarks)
        Import(*this, root, l.model).part(l.model, l.node);
    Import trees(*this, root, "models/street_trees.glb");
    // Every crown at the near and the far level. Why not the Web's middle level too: the Mac picks a
    // level once, when the scene is built (Builder::trees), by the distance from the city's centre.
    for (size_t form = 0; form < std::size(rules::trees::formNames); ++form)
        for (const int level : {0, 2}) {
            const auto node = season::treeNode(season::Form(form), level);
            trees.part(node, node);
        }
    Import signals(*this, root, "models/signals.glb");
    signals.part("signal", "SignalHead");
    signals.part("lamp", "SignalLamp");
    signals.part("pole", "SignalPole");
    signals.part("pedSignal", "PedHead");
    signals.part("pedStop", "PedLamp");
    signals.part("pedGo", "PedLamp");
    auto lens = [&](const string& mesh, const string& image) {
        load(image, "signals/textures/" + image + ".png");
        for (auto& v : models.at(mesh).vertices) {
            v.kind = Light;
            v.texture = textures.find(image);
        }
    };
    lens("lamp", "lens_led");
    lens("pedStop", "ped_stop");
    lens("pedGo", "ped_go");
    textures.vehicle = catalog.street.vehicle;
    textures.walking = catalog.street.walking;
    // 電柱: the near parts by what every pole carries and what only some do, and the far one alone
    // (UtilityPoles.cpp, src/world/utilityPoles.ts). Why not "pole": the signal post holds that name.
    Import utility(*this, root, "models/utility_pole.glb");
    for (const string part : {"PoleBody", "PoleHardware", "PoleInsulators"})
        utility.part("utilityPole", part);
    utility.part("utilityPoleBand", "PoleBand");
    utility.part("utilityPoleTransformer", "PoleTransformer");
    utility.part("utilityPoleClosure", "PoleClosure");
    utility.part(poles::farModel, "PoleFar");
    // The 貼り紙 and はり札 (PolePosters.cpp): every face of the sheet a layer, before the guide boards'
    // pages, which overwrite the layers from firstGuide on. Why not two faces to a layer (the atlas is
    // 512 px square, a flyer 256 × 384): the atlas repeats and mipmaps, and a face would take its
    // neighbour's colours and see-through texels in along the edge they share. 24 layers, about 33 MB.
    {
        const auto sheet = decodeImage(readBytes(root / "assets/poles/textures/posters.png"));
        for (int i = 0; i < poles::paperFaces; ++i)
            addImage(poles::layerName(poles::PosterForm::Paper, i),
                     poles::posterFace(sheet, poles::PosterForm::Paper, i));
        for (int i = 0; i < poles::plateFaces; ++i)
            addImage(poles::layerName(poles::PosterForm::Plate, i),
                     poles::posterFace(sheet, poles::PosterForm::Plate, i));
    }
    Import human(*this, root, "models/human.glb");
    for (const string name : {"Head", "Torso", "HairShort"})
        human.part("human", name);
    for (const string side : {"L", "R"}) {
        for (const string name : {"UpperArm", "Forearm"})
            human.part("arm" + side, name + side);
        for (const string name : {"Thigh", "Shin"})
            human.part("leg" + side, name + side);
    }
    for (const string model : {"bus", "truck10t", "ambulance", "police_patrol", "police_unmarked",
                               "police_shirobai", "cockpit", "motorbike"})
        Import(*this, root, "models/" + model + ".glb").whole(model);
    Import charms(*this, root, "models/mirror_charms.glb");
    for (size_t kind = 0; kind < charmModels.size(); ++kind) {
        charms.part(charmModels[kind], charm::NODE[kind]);
        models[cordModels[kind]] = cordPiece(charm::CORD_COLOUR[kind]);
    }
    Import(*this, root, "models/bicycle.glb").part("bicycle", "CityBike");
    {
        // The 段階 3 bake (the officers' poses above all) timed alone: models_ready gives counts only.
        const auto began = std::chrono::steady_clock::now();
        const size_t before = models.size();
        loadStageThree(*this, root);
        log("pursuit_models_baked", {{"models", models.size() - before},
                                     {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                                        std::chrono::steady_clock::now() - began)
                                                        .count()}});
    }
    Import guide(*this, root, "models/guide_signs.glb");
    for (const string member : {"GuidePole", "GuideArm", "GuideFlange", "GuidePost", "GuideBoard"})
        guide.part(member, member);
    textures.panel = std::move(models.extract("GuideBoard").mapped());
    Import street(*this, root, "models/kerbside.glb");
    street.part("GoodsCovered", "GoodsCovered");
    for (const auto* part : kerbside::catalog) {
        if (part == &kerbside::sedan)
            continue;
        const string key = part->model;
        street.part(key, key);
        if (part == &kerbside::noboriA || part == &kerbside::noboriB)
            street.part(key, "NoboriPole");
        if (part == &kerbside::standBoard)
            street.part(key, "StandBoardFace");
    }
    textures.areaBoard = models.at(kerbside::mapBoard.model);
    // The printed face and the dark frame share a material and an atlas.
    // Keep the frame UVs and isolate the four corners using the Blender spec.
    for (auto& v : textures.areaBoard.vertices) {
        const float u = .5f + v.p.x / kerbside::map_width;
        const float q = 1.f - (v.p.y - kerbside::map_bottom) / kerbside::map_height;
        const auto corner = [](float t) { return std::min(std::abs(t), std::abs(1 - t)) < .001f; };
        const bool front = v.normal.z > .99f && corner(u) && corner(q);
        if (!front)
            continue;
        v.kind = Sign;
        v.uv = F2{saturate(u), saturate(q)};
        v.color = rgb(0xffffff);
    }
    for (const string face : {"VendingDisplayA", "VendingDisplayB"})
        street.part(face, face);
    Import roofs(*this, root, "models/rooftop_parts.glb");
    for (const auto& part : rooftop::PARTS)
        roofs.part(rooftop::modelOf(part), string(part.node));
    // オービス (Orbis.cpp lays them out): before firstGuide, as the 予告看板's face adds a layer.
    Import orbis(*this, root, "models/orbis.glb");
    const std::pair<orbis::Part, const char*> orbisParts[] = {
        {orbis::Part::Pole, "GantryPole"},   {orbis::Part::Beam, "GantryBeam"},
        {orbis::Part::Post, "GantryPost"},   {orbis::Part::Unit, "LaneUnit"},
        {orbis::Part::PolePost, "PolePost"}, {orbis::Part::Sign, "WarningSign"}};
    for (const auto& [part, node] : orbisParts)
        orbis.part(orbis::modelName(part), node);
    orbis.part(orbis::lensModel, "StrobeLens");
    // The 可搬式 unit (orbis.ts loadPortableModel): its tripod and case, and its window in the unit's frame.
    Import portableOrbis(*this, root, "models/portable_orbis.glb");
    portableOrbis.part(orbis::modelName(orbis::Part::Portable), "PortableUnit");
    portableOrbis.part(orbis::portableLensModel, "PortableLens");
    // The strobe window is a light with the instance's tint for its colour (objectsFor), as a signal's lens.
    for (const char* lens : {orbis::lensModel, orbis::portableLensModel})
        for (auto& v : models.at(lens).vertices) {
            v.kind = Light;
            v.texture = 0;
        }
    textures.firstGuide = uint32_t(images.size());
    auto& shadow = models["shadow"];
    shadow.quad(F3{-1, 0, 1}, F3{1, 0, 1}, F3{1, 0, -1}, F3{-1, 0, -1}, rgb(0x111822), Shadow);
    auto& arrow = models["arrow"];
    for (int side : {-1, 1}) {
        const auto color = rgb(0x56ffe3);
        const float x = .76f * side;
        arrow.quad(F3{0, 0, 0}, F3{x, 0, -.55f}, F3{x, 0, -.20f}, F3{0, 0, .35f}, color, Guide);
    }
    models["gateBar"] = gateBar(uint32_t(textures.find(entrance::layerName(entrance::Art::BarStripes))));
    log("models_ready", {{"textures", images.size()}, {"models", models.size()}});
}

bool cabinModel(const string& key, const Materials& materials) {
    const bool isCharm = key.starts_with("charm");
    return isCharm || key == "cockpit" ||
           std::ranges::any_of(materials.joints, [&](const Joint& part) { return key == part.name; });
}

namespace {
float reading(const string& name, const Frame& f) {
    if (name == "SteeringWheel")
        return f.car.steer;
    if (name == "Stalk_Indicator")
        return float(f.indicator);
    if (name == "Stalk_Wiper")
        return float(f.wipers);
    if (name == "Needle_Speed")
        return std::abs(f.speed) * 3.6f;
    if (name == "Needle_Tacho")
        return f.rpm;
    if (name == "Needle_Fuel")
        return f.fuel;
    if (name == "Needle_Temp")
        return f.temperature;
    if (name.starts_with("WiperArm_"))
        return f.sweep;
    throw std::logic_error("Unknown cockpit control " + name);
}
// How far over the ground a person and a bicycle lie once down: about half as thick as they are, so neither
// sinks into the street. The Web tips them about the feet and leaves them half in it.
constexpr float lyingM = .13f, lyingBikeM = .2f;
// Something small at `local` in the car's frame. The place in the world is rounded at the float's step
// (2 mm past 16 km from 東京駅, 4 mm in 千葉市), which would scatter the cord's 8 mm pieces and shake the
// charm against the mirror it hangs from; what the rounding lost goes in the tint, w −1 to say so, and
// Drive.metal's fromEye adds it back from the eye.
Object inCabin(const Mat& body, const Mat& local) {
    const Mat placed = simd_mul(body, local);
    const F3 origin = xyz(body.columns[3]), off = xyz(simd_mul(body, extend(xyz(local.columns[3]), 0)));
    Mat matrix = placed;
    matrix.columns[3] = extend(origin + off, 1);
    const F3 lost = off - (xyz(matrix.columns[3]) - origin);
    return {matrix, extend(lost, -1)};
}
// ミラーの飾り on the mirror's stay: each charm at its loop, and its cord a piece per sample of the curve.
// Why pieces and not the Web's one tube rewritten every frame: the Metal 4 renderer's models are laid in
// one buffer when it starts (GpuDriven.cpp), so what moves must move by its instances.
void addCharms(Instances& list, const Mat& body, const charm::CharmView& view) {
    for (int c = 0; c < view.count; ++c) {
        const auto& chain = view.chains[size_t(c)];
        const auto kind = size_t(chain.kind);
        list[charmModels[kind]].push_back(
            inCabin(body, simd_mul(translate(chain.position), simd_matrix4x4(chain.quaternion))));
        const auto radius = float(charm::cordRadius(charm::Kind(chain.kind), view.count > 1));
        const auto curve = charm::cordCurve(chain);
        auto& cord = list[cordModels[kind]];
        for (size_t i = 1; i < curve.count; ++i) {
            const F3 from = curve.at[i - 1], along = curve.at[i] - from;
            const float length = simd_length(along);
            if (length < 1e-6f)
                continue;
            const auto turn = simd_matrix4x4(simd_quaternion(F3{0, -1, 0}, along / length));
            cord.push_back(inCabin(
                body, resize(simd_mul(translate(from), turn), radius, length * charm::cordOverlap, radius)));
        }
    }
}
void addCar(Instances& list, const Pose& car, const Frame* interior = nullptr,
            std::span<const Joint> joints = {}) {
    auto body = car.body();
    const bool bus = car.model == "bus" || car.model == "truck10t" || car.model == "ambulance" ||
                     car.model == "police_patrol" || car.model == "police_unmarked" ||
                     car.model == "police_shirobai" || car.model == "motorbike";
    if (bus)
        body = simd_mul(pose(car.p, car.height, car.yaw), car.tilt());
    if (interior) {
        F4 lamps = car.lights;
        lamps.w = interior->handbrake ? 1 : 0;
        list["cockpit"].push_back({body, car.tint, lamps});
        for (const auto& joint : joints) {
            const float angle = reading(joint.name, *interior) * joint.gain;
            const auto local = simd_mul(joint.origin, rotate(angle, F3{0, 0, 1}));
            list[joint.name].push_back({simd_mul(body, local), car.tint, lamps});
        }
        addCharms(list, body, interior->charms);
        return;
    }
    list[car.model].push_back({body, car.tint, car.lights});
    if (car.model != "car" && car.model != "taxiHi")
        return;
    for (size_t i = 0; i < car.wheels.size(); ++i) {
        const auto& wheel = car.wheels[i];
        Mat hub = simd_mul(body, translate(car.hub(i)));
        const bool steered = wheel.steer != 0;
        if (steered)
            hub = simd_mul(hub, yaw(wheel.steer));
        const bool mirror = Wheel::hubs[i].x < 0;
        if (mirror)
            hub = resize(hub, -1, 1, 1);
        list["caliper"].push_back({hub});
        list["wheel"].push_back({simd_mul(hub, rotate(wheel.spin, F3{1, 0, 0}))});
    }
}
// The tint of a Light vertex that shows `colour` (0xRRGGBB) on the screen as the Web's untonemapped material
// shows it: Drive.metal's lit() emits tint² × LIGHT_EMISSION, so each channel is √(c^2.2 / LIGHT_EMISSION)
// (0x2a0909 rests at about 0.07 red). For the オービス's strobe windows, at rest and lit (04-3).
// Why not the colour itself, as a signal lens's: lit() would emit 0x2a0909 at 0.11 linear red, a glowing red
// at night where the Web's window is dark. Why not touch the shader: surroundings() (the mirror and the
// reflections' cube) adds tint × 3 instead, so there the window shows brighter (0.2 linear red), on a few
// pixels; the signal lamps' tints share both terms as they are.
F4 lightTint(const orbis::Linear& colour) {
    const auto channel = [](float c) { return std::sqrt(c / orbis::rules::LIGHT_EMISSION); };
    return {channel(colour[0]), channel(colour[1]), channel(colour[2]), 1};
}
} // namespace

F4 unlit(unsigned colour) {
    return lightTint(orbis::linear(colour));
}

const string& Placement::modelAt(float hour) const {
    const bool trading = hour >= district::retailOpens && hour < district::retailCloses;
    if (trading)
        return model;
    // Keeping the same footprint avoids an invisible collision after closing time.
    const bool stand = model == kerbside::goodsFruit.model || model == kerbside::goodsWagon.model;
    static const string covered = "GoodsCovered";
    return stand ? covered : model;
}

Object dressed(const Placement& tree, float day) {
    // For every tree when TreeDresses::refresh sees another scene or day (the renderers), else on each
    // call without dresses (the checks, inspect). Why not baked into the scene: a new date would build
    // the whole scene again; a tree's leaves are a dozen keys at most (knowledge/street-trees.md).
    const auto leaves = season::leavesOn(tree.tree->leaf, day, tree.look);
    const float own = season::ownShade(tree.look);
    // Drive.metal opens a colour by pow 2.2: the Web's linear colour goes in closed.
    const auto closed = [&](float v) { return std::pow(std::max(v * own, 0.f), 1 / 2.2f); };
    auto object = tree.object;
    object.tint = {closed(leaves.colour.x), closed(leaves.colour.y), closed(leaves.colour.z), leaves.share};
    // Drive.metal's folded(): lights.x hides the fine twigs among the leaves, as the Web's TWIGS_UNDER.
    object.lights.x = leaves.share >= float(rules::trees::twigsUnder) ? 1.f : 0.f;
    return object;
}

void TreeDresses::refresh(const Scene& next, float today) {
    const bool current = scene == next.serial && day == today;
    if (current)
        return;
    const TraceSpan span("tree_dresses");
    const auto started = std::chrono::steady_clock::now();
    scene = next.serial;
    day = today;
    dress.assign(next.props.size(), {});
    int trees = 0;
    for (size_t i = 0; i < next.props.size(); ++i) {
        if (!next.props[i].tree)
            continue;
        const auto object = dressed(next.props[i], today);
        dress[i] = {object.tint, object.lights};
        ++trees;
    }
    log("tree_dresses", {{"treesDressed", trees},
                         {"dayOfYear", int(today)},
                         {"durationUs", std::chrono::duration_cast<std::chrono::microseconds>(
                                            std::chrono::steady_clock::now() - started)
                                            .count()}});
}
Object TreeDresses::of(size_t prop, const Placement& tree) const {
    auto object = tree.object;
    std::tie(object.tint, object.lights) = dress.at(prop);
    return object;
}

void objectsFor(Instances& objects, const Scene& scene, const City& city, const Frame& frame,
                const Materials& materials, TreeDresses* dresses) {
    objects.clear();
    if (dresses)
        dresses->refresh(scene, frame.day);
    const auto eye = Point{frame.camera.eye.x, frame.camera.eye.z};
    // The group of the model the previous 電柱 or other non-tree prop drew. Props of one model come in
    // runs (Geometry.cpp lays the 電柱 out a model at a time), so most props reuse it. Why not look every
    // prop up in the map: with the far 電柱 that was 1,300 and more string-keyed searches a frame, most
    // of what the poles added to the CPU's frame (knowledge/utility-poles.md).
    const string* runModel = nullptr;
    std::pmr::vector<Object>* group = nullptr;
    for (size_t index = 0; index < scene.props.size(); ++index) {
        const auto& prop = scene.props[index];
        const float gap = squared(eye - prop.p);
        const bool outside = gap > prop.range * prop.range || gap < prop.from * prop.from;
        if (outside)
            continue;
        const bool tree = prop.tree.has_value();
        if (tree && frame.showCar && !frame.cockpit &&
            frame.camera.eye.y < prop.object.transform.columns[3].y + prop.radius + 3) {
            const auto line = nearest(prop.p, eye, frame.car.p);
            if (distance(prop.p, line) < clamp(prop.radius * .29f, 1.35f, 4.f))
                continue;
        }
        if (tree) {
            objects[prop.model].push_back(dresses ? dresses->of(index, prop) : dressed(prop, frame.day));
            continue;
        }
        const bool sameRun = runModel && prop.model == *runModel;
        if (!sameRun) {
            runModel = &prop.model;
            // Placement::modelAt depends on the model and the hour alone, both fixed for the run.
            group = &objects[prop.modelAt(frame.hour)];
        }
        group->push_back(prop.object);
    }
    // The rooftop parts within their reach (rooftops.ts ROOFTOP_LOD at the full setting): a cell's batch
    // passed over whole when it is out of reach and taken whole when it is in, each part's group looked
    // up once.
    std::array<std::pmr::vector<Object>*, rooftop::partCount> roofGroups{};
    for (const auto& batch : scene.rooftops) {
        const float gap = distance(eye, batch.center);
        if (gap > batch.reach + batch.radius)
            continue;
        auto*& group = roofGroups[size_t(batch.part)];
        if (!group)
            group = &objects[batch.model];
        const bool isWhole = gap + batch.radius < batch.reach;
        if (isWhole) {
            group->insert(group->end(), batch.objects.begin(), batch.objects.end());
            continue;
        }
        const float reach = batch.reach * batch.reach;
        for (const auto& object : batch.objects) {
            const Point at{object.transform.columns[3].x, object.transform.columns[3].z};
            if (squared(eye - at) < reach)
                group->push_back(object);
        }
    }
    if (frame.showCar)
        addCar(objects, frame.car, frame.cockpit ? &frame : nullptr, materials.joints);
    for (const auto& car : frame.traffic) {
        const float range = distance(car.p, eye);
        if (range >= 490)
            continue;
        const bool close = range < 37 && (car.model == "traffic" || car.model == "taxi");
        if (!close) {
            addCar(objects, car);
            continue;
        }
        auto detailed = car;
        detailed.model = car.model == "traffic" ? "car" : "taxiHi";
        addCar(objects, detailed);
    }
    for (const auto& person : frame.walkers) {
        if (distance(eye, person.p) > 175)
            continue;
        // An officer: the dress standing, its upper body in the baked pose of the wave and the light in the
        // hand of that same pose (pursuitScene.ts Checkpoint: the light rides the forearm).
        if (person.wave >= 0) {
            const auto m = pose(person.p, person.height, person.yaw);
            objects[person.model].push_back({m});
            objects[person.model + "-upper-" + std::to_string(person.wave)].push_back({m});
            const auto rows = pursuit::rowsOf(pursuit::waving(pursuit::wavePhase(person.wave)));
            objects["checkpointBaton"].push_back(
                {simd_mul(m, pursuit::batonFrame(rows)), person.tint, F4{person.glow, 0, 0, 0}});
            continue;
        }
        // The roadside stop's officer (pursuitScene.ts StopOfficer): walking, the rigid parts and both bodies
        // in the walk's baked pose; standing at the window, bent toward it (the body's rotation.x about the
        // feet), the upper body standing or writing the ticket. The 駐車監視員 the same way, in their tint.
        if (person.model.starts_with("officer-")) {
            const float s = person.scale;
            auto m = resize(pose(person.p, person.height, person.yaw), s, s, s);
            if (person.walk >= 0) {
                objects[person.model + "-rigid"].push_back({m, person.tint});
                objects[person.model + "-walk-" + std::to_string(person.walk)].push_back({m, person.tint});
                continue;
            }
            m = simd_mul(m, rotate(person.lean, F3{1, 0, 0}));
            objects[person.model].push_back({m, person.tint});
            objects[person.model + (person.writing ? "-upper-write" : "-upper-stand")].push_back(
                {m, person.tint});
            continue;
        }
        const float s = person.scale;
        auto m = resize(pose(person.p, person.height, person.yaw), s, s, s);
        const bool cyclist = person.model == "bicycle", down = person.fallen > 0;
        const bool riding = cyclist && !down;
        if (riding)
            objects["bicycle"].push_back({m});
        // Knocked down (pedestrians.ts step and leaveBike): tipped forward about the feet onto the ground,
        // the bicycle on its side beside them.
        if (down && cyclist)
            objects["bicycle"].push_back(
                {simd_mul(simd_mul(m, translate(F3{-pursuit::rules::BIKE_ASIDE_M, lyingBikeM, 0})),
                          rotate(pi / 2 * person.fallen, F3{0, 0, 1}))});
        if (down)
            m = simd_mul(simd_mul(m, translate(F3{0, lyingM * person.fallen, 0})),
                         rotate(pi / 2 * person.fallen, F3{1, 0, 0}));
        if (riding)
            m = simd_mul(m, translate(F3{0, .22, 0}));
        objects["human"].push_back({m, person.tint});
        for (const string side : {"R", "L"}) {
            const float swing = person.stride * (side == "L" ? 1 : -1);
            auto limb = [&](const string& name, float y, float angle) {
                auto matrix = simd_mul(translate(F3{0, y, 0}),
                                       simd_mul(rotate(angle, F3{1, 0, 0}), translate(F3{0, -y, 0})));
                objects[name + side].push_back({simd_mul(m, matrix), person.tint});
            };
            limb("arm", 1.4f, riding ? -.95f : -swing * walkArmShare);
            limb("leg", .86f, riding ? swing * .45f - .3f : swing);
        }
    }
    const auto& graph = city.graph;
    for (const auto& head : scene.signals) {
        if (squared(eye - head.base) > 420 * 420)
            continue;
        const auto& signal = graph.signals[head.controller];
        const auto& spec = head.pedestrian ? materials.walking : materials.vehicle;
        const char* model = "lamp";
        Lamp active = signal.lamp(head.dir, frame.clock);
        if (head.pedestrian) {
            const auto walk = signal.walk(head.dir, frame.clock);
            if (walk == WalkLight::Flash && std::fmod(frame.clock, .62f) > .31f)
                continue;
            active = walk == WalkLight::Stop ? Lamp::Red : Lamp::Green;
            model = active == Lamp::Red ? "pedStop" : "pedGo";
        }
        const auto& lens = spec.lenses[int(active)];
        objects[model].push_back(
            {simd_mul(head.transform, translate(F3{lens.x, lens.y, lens.z})), rgb(lens.color)});
    }
    for (const auto& prop : frame.props) {
        const Point at{prop.transform.columns[3].x, prop.transform.columns[3].z};
        // As far as the traffic's cars.
        const bool shown = squared(eye - at) < 490 * 490 && (!prop.onCar || frame.showCar);
        if (shown)
            objects[prop.model].push_back({prop.transform, prop.tint, prop.lights});
    }
    if (frame.heli) {
        // pursuitScene.ts Heli.update: the main rotor turns about its mast (y), the tail rotor about its hub
        // (x), and at night the searchlight is turned to the car (lookAt: its +Z toward the target).
        const auto& h = *frame.heli;
        const auto on = [&](const string& part, Mat turn) {
            const F3 at = materials.pivots.contains(part) ? materials.pivots.at(part) : F3{};
            objects[part].push_back(
                {simd_mul(h.body, simd_mul(translate(at), turn)), F4{1, 1, 1, 1}, h.lights});
        };
        objects["heliBody"].push_back({h.body, F4{1, 1, 1, 1}, h.lights});
        on("heliMainRotor", yaw(h.mainRotor));
        on("heliTailRotor", rotate(h.tailRotor, F3{1, 0, 0}));
        Mat aim = matrix_identity_float4x4;
        if (h.searchlight) {
            const F3 at =
                materials.pivots.contains("heliSearchlight") ? materials.pivots.at("heliSearchlight") : F3{};
            const F3 lamp = transform(h.body, at);
            const F3 to = simd_normalize(*h.searchlight - lamp);
            // The turn in the body's frame that takes the lamp's +Z onto the way to the car.
            const F3 local = simd_normalize(xyz(simd_mul(simd_inverse(h.body), extend(to, 0))));
            aim = simd_matrix4x4(simd_quaternion(F3{0, 0, 1}, local));
        }
        on("heliSearchlight", aim);
    }
    // The オービス's strobe windows at rest (orbis.ts LENS_REST), as far as a signal's lamp; a lit one in its
    // flash's colour (orbis.ts update). Found by the device's id and the lane, not the strobe's index, so a
    // City built again while one flashes lights the same window.
    const F4 restTint = lightTint(orbis::linear(orbis::rules::LENS_REST));
    for (const auto& strobe : city.orbis.layout.strobes) {
        if (squared(eye - strobe.p) > 420 * 420)
            continue;
        const auto* site = city.orbis.site(strobe.site);
        const auto id = site ? site->id : std::int64_t(0);
        const auto lit = std::ranges::find_if(frame.flashes, [&](const orbis::Flash& f) {
            return site && f.site == id && f.lane == strobe.lane;
        });
        const bool isLit = lit != frame.flashes.end();
        const F4 tint = isLit ? lightTint(orbis::strobeColour(lit->t)) : restTint;
        const char* lens = strobe.portable ? orbis::portableLensModel : orbis::lensModel;
        objects[lens].push_back({facingTraffic(strobe.p, strobe.y, strobe.travel), tint});
    }
    for (const auto& transform : frame.arrows)
        objects["arrow"].push_back({transform});
    for (const auto& transform : frame.gateBars) {
        const Point hinge{transform.columns[3].x, transform.columns[3].z};
        // As far as a signal's lamp.
        const bool near = squared(eye - hinge) <= 420 * 420;
        if (near)
            objects["gateBar"].push_back({transform});
    }
}
} // namespace tokyo
