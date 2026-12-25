#include <metal_stdlib>
using namespace metal;

enum Surface : uint {
    Matte, Asphalt, PaintLine, Concrete, Wall, Glass, BodyPaint, HeadLight, TailLight, Water,
    Grass, Foliage, Sign, Light, Pavement, Mark, BlinkerL, BlinkerR, ReverseLight, RoadLight,
    Roof, Rail, Brick, Indicator, Clothing, Dashboard, Shadow, Guide,
    Kerbstone, TactileDots, TactileBars, StreetPaint, VendingDisplay, ShopWall, ResidentialWall, Terrain,
    Wire, LitSign, Cabin, Instrument, TurnLeft, TurnRight,
    BeamLamp, ParkLamp, InteriorMirror, BeaconL, BeaconR,
    PropLampX, PropLampY, PropLampZ, PropLampW
};
// A lamp of the police helicopter or the 検問 (Assets.cpp: its vertex colour the material's emissive colour):
// lit by the instance's lights, x for PropLampX to w for PropLampW, as the Web sets each material's
// emissiveIntensity (pursuitScene.ts Heli.update, Checkpoint.update). Why the lights and not a lamp each:
// the helicopter's four kinds of lamp flash apart on one body, and an Object's lights hold four. Why w is
// free here: lampW and beaconLit read it only for the reversing lamp and the beacons, no part of a prop.
inline float propLamp(uint kind,float4 lights) {
    return kind==PropLampX?lights.x:kind==PropLampY?lights.y:kind==PropLampZ?lights.z:kind==PropLampW?lights.w:0.;
}
// A police unit's 赤色の警光灯 (Traffic::render, vehicleModels.ts setBeacons): lights.w carries the lit half
// as its fours (4 left, 8 right) over the reversing lamp's 0 or 2. Why fours in w: Object is 96 bytes with
// every component of tint and lights in use, and no car reverses with its beacon flashing.
inline uint beaconLit(float4 lights) {
    return uint(floor(lights.w/4.+.01));
}
inline float lampW(float4 lights) {
    return lights.w-4.*float(beaconLit(lights));
}
inline bool beaconOn(uint kind,float4 lights) {
    return (kind==BeaconL&&beaconLit(lights)==1u)||(kind==BeaconR&&beaconLit(lights)==2u);
}
// The lit half's red (the Web's emissive 2.5 on the lens), as bright as a braking tail lamp here (TailLight's
// 3.8): the indicator's 5 with this hue came out salmon in the day captures.
constant float3 BEACON_RED=float3(3.8,.03,.012);
// A made-up chain's art and a canopy's lamps (ChainSpots.cpp): its vertex colour's w is its light at night
// as the Web's chainGlow times NIGHT_LIGHT, both read from chainSpots(Plan).ts at build time. Why this
// one factor here: the Web's emissive is in three.js's exposure; this is the Mac's, matched on the night
// captures so a white band's lettering does not drown (knowledge/chain-spots.md).
constant float LIT_SIGN_EXPOSURE=1.;
inline bool facadeSurface(uint kind) {
    return kind==Wall||kind==ShopWall||kind==ResidentialWall;
}
// The wires (utilityPoles.ts wireMaterial): drawn at least WIRE_PIXELS of a pixel wide, at the share
// of that width they cover times WIRE_GAIN. CMake stops the build when either differs from the Web's.
constant float WIRE_PIXELS=0.75;
constant float WIRE_GAIN=1.15;
// The main pass's samples a pixel (Render.cpp defines 1 on a GPU without 4×).
#ifndef WIRE_SAMPLES
#define WIRE_SAMPLES 4
#endif
inline float lampRangeSquared(float power) {
    return power<.5f ? 12.25f : 550.f;
}
struct Globals {
    float4 eye, forward, right, up, sun, sky, lightRight, lightUp, shadowCenter;
    float2 display;
    uchar2 windows[4]; // share and whole-floor correlation, in district::Use order
    float4 car, travel, controls, cityGrid;
    // The aerial photo's window (ground::Mapping, Render.cpp): groundU k0, k1, lon0, invDlon; groundV zc, a,
    // b, c; groundMix.x 1 with a photo drawn.
    float4 groundU, groundV, groundMix;
};
struct Vertex {
    float3 point, normal;
    float4 color;
    float2 uv;
    uint kind, tex;
};
struct Instance {
    float4x4 transform;
    float4 tint, lights;
};
struct Varying {
    float4 position [[position]];
    float3 point, normal;
    float4 color;
    float2 uv;
    uint kind [[flat]], tex [[flat]];
    float4 lights [[flat]];
};
struct Screen {
    float4 position [[position]];
    float2 uv;
};
constexpr sampler tileSampler(coord::normalized,address::repeat,filter::linear,mip_filter::linear,max_anisotropy(4));
constexpr sampler screenSampler(coord::normalized,address::clamp_to_edge,filter::linear);
constexpr sampler glossSampler(coord::normalized,address::clamp_to_edge,filter::linear,mip_filter::linear);
constexpr sampler compareSampler(coord::normalized,address::clamp_to_edge,filter::linear,compare_func::less_equal);
// The aerial photo over the city's ground (terrain.ts loadImagery, Ground.hpp): GROUND_SPAN × GROUND_SPAN
// chunks round the eye, one texture each, and GROUND_ANISOTROPY as the Web's photo. Render.cpp defines all
// three from Ground.hpp and GroundRules.hpp before the source. Why clamped: a chunk's edge texel meets the
// next chunk's own, and repeat would bleed the far edge across it.
constexpr sampler groundSampler(coord::normalized,address::clamp_to_edge,filter::linear,mip_filter::linear,
                                max_anisotropy(GROUND_ANISOTROPY));
#define GROUND_SLOTS (GROUND_SPAN*GROUND_SPAN)
// Where a world position falls on the window, in chunks from its north-west corner: ground::locate's own
// arithmetic (the world is project()'s, not Mercator, so x divides by the metres a degree at that z).
float2 groundCoord(float3 p,constant Globals& g) {
    const float dz=p.z-g.groundV.x;
    return float2((p.x/(g.groundU.x+g.groundU.y*dz)-g.groundU.z)*g.groundU.w,g.groundV.y+dz*(g.groundV.z+g.groundV.w*dz));
}
// The slot of a window coordinate, or GROUND_SLOTS outside the window or with no photo drawn.
uint groundSlot(float2 c,constant Globals& g) {
    const float2 cell=floor(c);
    const bool outside=g.groundMix.x<.5||any(cell<0.)||any(cell>=float(GROUND_SPAN));
    return outside?uint(GROUND_SLOTS):uint(cell.y)*uint(GROUND_SPAN)+uint(cell.x);
}
// The photo's colour (alpha 0 where none: an empty slot's 1 × 1 clear texture, the Web's WHITE_MAP) on the
// city's ground at window coordinate c. The gradients are the caller's, taken before any discard: c's own
// would jump by a chunk at a slot's edge, and the mip level with them.
#if GPU_DRIVEN
#define GROUND_PHOTOS tex.ground
#else
#define GROUND_PHOTOS photos
#endif
#define GROUND_PHOTO(c,cdx,cdy,g) (groundSlot(c,g)<uint(GROUND_SLOTS)? \
    GROUND_PHOTOS[groundSlot(c,g)].sample(groundSampler,(c)-floor(c),gradient2d(cdx,cdy)):float4(0))

float hash(float2 p) {
    float3 q=fract(p.xyx*float3(.1031,.103,.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
}
float noise(float2 p) {
    float2 i=floor(p),u=fract(p);
    u=u*u*(3-2*u);
    return mix(mix(hash(i),hash(i+float2(1,0)),u.x),mix(hash(i+float2(0,1)),hash(i+1),u.x),u.y);
}
float clouds(float2 uv) {
    return .52*noise(uv)+.28*noise(uv*2.05)+.13*noise(uv*4.17)+.07*noise(uv*8.3);
}
// The sun's disc in the sky: its colour (also the lens flare's), its radiance over the sky, and the
// cosines of the angle where it starts and where it is whole. OpticsRules.cmake reads sunDisc and
// sunDiscEdge for the flare's probe (the thresholds and the taps' reach follow this disc).
constant float3 sunTint=float3(1,.76,.52);
constant float sunDisc=16.;
constant float2 sunDiscEdge=float2(.99991,.99999);
// `disc`: 1 with the sun's disc, 0 without it, for the haze and the sea's gloss: the disc's radiance in the
// air before a tower would shine through its walls.
float3 skyWith(float disc,float3 ray,constant Globals& g) {
    float day=g.sun.w, dusk=g.sky.x, rain=g.up.w;
    float h=pow(saturate(ray.y),.6);
    float mu=saturate(dot(g.sun.xyz,ray));
    float3 horizon=mix(float3(.036,.048,.083),float3(.78,.9,1.08),day);
    horizon=mix(horizon,float3(1.7,.66,.24),dusk*(.4+.6*mu));
    const float3 zenith=mix(float3(.002,.006,.024),float3(.075,.275,.63),day);
    float3 col=mix(horizon,zenith,saturate(h*1.27));
    col+=sunTint*(.15*pow(mu,6.)+1.6*pow(mu,165.)+disc*sunDisc*smoothstep(sunDiscEdge.x,sunDiscEdge.y,mu))*day;
    return mix(col,mix(float3(.019,.027,.05),float3(.50,.58,.69),day)*(.95-.45*h),rain*.83);
}
float3 skyColor(float3 ray,constant Globals& g) {
    return skyWith(1.,ray,g);
}
vertex Screen fullscreen(uint id [[vertex_id]]) {
    float2 uv=float2((id<<1)&2,id&2);
    return {float4(uv*float2(2,-2)+float2(-1,1),0,1),uv};
}
fragment float4 atmosphere(Screen v [[stage_in]],constant Globals& g [[buffer(1)]]) {
    const float2 xy=v.uv*float2(2,-2)+float2(-1,1);
    float3 r=normalize(g.forward.xyz+g.right.xyz*(xy.x/g.right.w)+g.up.xyz*(xy.y/g.forward.w));
    float3 col=skyColor(r,g);
    float2 uv=r.xz/max(.03,r.y+.045)*.76+g.eye.w*float2(.003,.0008);
    const float n=clouds(uv);
    float cover=smoothstep(.54-g.up.w*.24,.82-g.up.w*.21,n)*smoothstep(-.015,.24,r.y);
    float3 cloud=mix(float3(.023,.033,.057),float3(1.13,1.13,1.09),g.sun.w)*(1.25-.3*n-.6*g.up.w);
    col=mix(col,cloud,cover);
    float stars=step(.9992,hash(floor(r.xy*1300.)))*(1-g.sun.w)*(1-g.up.w)*saturate(r.y);
    return float4(col+stars,1);
}
float4 lightPosition(float3 p,constant Globals& g) {
    float3 q=p-g.shadowCenter.xyz;
    return float4(dot(q,g.lightRight.xyz)/g.lightRight.w,dot(q,g.lightUp.xyz)/g.lightRight.w,
                  .56-dot(q,g.sun.xyz)/620.,1);
}
// A street tree's vertex colour w (Assets.cpp treeMark): a leaf card's turn to fall (> 0), -1 wood,
// -2 the fine twigs. A card whose turn has come (tint.a is the tree's share of leaves, objectsFor)
// and the twigs among full leaves (lights.x) fold into the tree's foot: three corners on one point
// fill nothing, in the colour and the shadow passes alike, as the Web's isFallen and isCovered.
bool folded(Vertex a,Instance model) {
    if(a.kind!=Foliage)return false;
    const bool fallen=a.color.w>0&&a.color.w>=model.tint.a;
    const bool covered=a.color.w<-1.5&&model.lights.x>.5;
    return fallen||covered;
}
float3 placed(Vertex a,Instance model) {
    return folded(a,model)?model.transform[3].xyz:(model.transform*float4(a.point,1)).xyz;
}
Varying prepare(Vertex a,Instance model) {
    Varying v;
    v.point=placed(a,model);
    v.normal=normalize((model.transform*float4(a.normal,0)).xyz);
    v.color=a.color;
    if(a.kind==BodyPaint||a.kind==Light||a.kind==Clothing)v.color=model.tint;
    if(a.kind==StreetPaint)v.color.rgb*=model.tint.rgb;
    if(a.kind==Foliage&&a.color.w>0)v.color.rgb*=model.tint.rgb;
    v.uv=a.uv;v.kind=a.kind;v.tex=a.tex;v.lights=model.lights;
    return v;
}
// The tidal water rides the tide (g.sky.z, metres over the mean it was built at) by its basin's share
// in the colour's w (Geometry.cpp waterways), as the Web's waterMaterial adds uTide * aTidal to y. In
// the vertex stages of the colour and the shadow passes alike, so the surface and its depth agree.
float tideLift(uint kind,float4 color,constant Globals& g) {
    return kind==Water ? color.w*g.sky.z : 0;
}
float3 tidal(uint kind,float4 color,float3 p,constant Globals& g) {
    p.y+=tideLift(kind,color,g);
    return p;
}
#if GPU_DRIVEN
// Static city vertices are already in world space. A zero instance ID is the
// reserved marker for this stream, including in shadow and reflection passes.
Varying cityVertex(Vertex a) {
    Varying v;
    v.point=a.point;v.normal=a.normal;v.color=a.color;
    if(a.kind==BodyPaint||a.kind==Light||a.kind==Clothing)v.color=float4(1);
    v.uv=a.uv;v.kind=a.kind;v.tex=a.tex;v.lights=0;
    return v;
}
#endif
// A model's vertex from the eye: the model's place less the eye first, then the turned vertex.
// Why not v.point-eye: v.point is rounded at the world's float step (2 mm past 16 km from the origin
// at 東京駅, 4 mm past 32 km, as in 千葉市中央区), and so is the eye, apart, every frame: the cabin
// round the driver's eye then shook by up to two steps (several pixels at 4 mm). Both places are
// near each other, so their difference is exact and only the eye's own rounding is left.
// A part hung in the cabin (ミラーの飾り, Assets.cpp inCabin) has a place of its own, rounded apart from the
// body's: its tint carries what the rounding lost (w −1), added here once the places are near each other.
float3 fromEye(Vertex a,Instance model,constant Globals& g) {
    const bool hung=a.kind==Cabin&&model.tint.w<0.;
    const float3 lost=hung?model.tint.xyz:float3(0);
    const float3 offset=model.transform[3].xyz-g.eye.xyz+lost;
    return folded(a,model)?offset:offset+(model.transform*float4(a.point,0)).xyz;
}
// A wire's pair of vertices lies on its centreline (Geometry.cpp Mesh::wire): normal = the tangent,
// uv.x = ± the radius. Pushed apart across the line of sight to the radius or WIRE_PIXELS of a pixel,
// whichever is wider, keeping in uv.y the share of that width the wire covers, and lit as from above
// (a wire is too thin for its own facing to show). Why not in cast(): the pair stays on one point
// there, so the wires throw no shadow, as the Web's (castShadow false). Returns the push, which the
// caller adds to the point from the eye as well. Why not that point re-derived from v.point after the
// push: both round at the world's float step far from 東京駅, a third of the push itself.
float3 stretchWire(thread Varying& v,constant Globals& g) {
    const float radius=abs(v.uv.x);
    const float3 toEye=g.eye.xyz-v.point;
    const float3 across=cross(v.normal,toEye);
    const float width=max(radius,length(toEye)*WIRE_PIXELS*2./(g.display.y*g.forward.w));
    const float3 push=across/max(length(across),1e-4)*(sign(v.uv.x)*width);
    v.point+=push;
    v.uv.y=min(radius/width*WIRE_GAIN,1.);
    v.normal=float3(0,1,0);
    return push;
}
vertex Varying geometry(uint id [[vertex_id]],uint instance [[instance_id]],
                        const device Vertex* mesh [[buffer(0)]],constant Globals& g [[buffer(1)]],
                        const device Instance* objects [[buffer(2)]]
#if GPU_DRIVEN
                    ,const device Vertex* models [[buffer(5)]]
#endif
                    ) {
#if GPU_DRIVEN
    Varying v=instance==0 ? cityVertex(mesh[id]) : prepare(models[id],objects[instance]);
    float3 q=instance==0 ? v.point-g.eye.xyz : fromEye(models[id],objects[instance],g);
#else
    Varying v=prepare(mesh[id],objects[instance]);
    float3 q=fromEye(mesh[id],objects[instance],g);
#endif
    // The wire is pushed out on q too: q comes from the vertex as built (fromEye), not from v.point.
    if(v.kind==Wire)q+=stretchWire(v,g);
    // The lift goes on q as well as v.point: q comes from the vertex as built (fromEye), not from v.point.
    const float lift=tideLift(v.kind,v.color,g);
    v.point.y+=lift;
    q.y+=lift;
    v.position=float4(dot(q,g.right.xyz)*g.right.w,dot(q,g.up.xyz)*g.forward.w,.082,dot(q,g.forward.xyz));
    return v;
}
struct ShadowVertex {
    float4 position [[position]];
    float2 uv;
    uint kind [[flat]], tex [[flat]];
};
vertex ShadowVertex cast(uint id [[vertex_id]],uint instance [[instance_id]],
                    const device Vertex* mesh [[buffer(0)]],constant Globals& g [[buffer(1)]],
                    const device Instance* objects [[buffer(2)]]
#if GPU_DRIVEN
                    ,const device Vertex* models [[buffer(5)]]
#endif
                    ) {
#if GPU_DRIVEN
    const Vertex a=instance==0 ? mesh[id] : models[id];
    const float3 p=instance==0 ? a.point : placed(a,objects[instance]);
#else
    const Vertex a=mesh[id];
    const float3 p=placed(a,objects[instance]);
#endif
    return {lightPosition(tidal(a.kind,a.color,p,g),g),a.uv,a.kind,a.tex};
}
#if GPU_DRIVEN
// The ICB inherits buffer arguments. All texture handles travel together in a
// tier 2 argument buffer referenced by its parent Metal 4 argument table.
struct CityTextures {
    texture2d_array<float> images;
    depth2d<float> shadowMap;
    texturecube<float> city;
    texture2d<float> rear,coverage;
    array<texture2d<float>,GROUND_SLOTS> ground;
};
fragment void mask(ShadowVertex v [[stage_in]],constant CityTextures& tex [[buffer(6)]]) {
    auto images=tex.images;
#else
fragment void mask(ShadowVertex v [[stage_in]],texture2d_array<float> images [[texture(0)]]) {
#endif
    if((v.kind==Foliage||v.kind==Sign)&&images.sample(tileSampler,v.uv,v.tex).a<.46)discard_fragment();
}
float shadowAt(float3 p,float3 n,constant Globals& g,depth2d<float> map){
    // 画質 › 影 off: no map was drawn this frame (lightUp.w, the map's texel, is 0).
    if(g.lightUp.w<=0.)return 1;
    float3 q=lightPosition(p+n*.04,g).xyz;
    float2 uv=float2(.5,-.5)*q.xy+.5;
    float edge=max(abs(q.x),abs(q.y));
    if(edge>=1)return 1;
    float d=q.z-.00014;
    float s=0;
    for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)
        s+=map.sample_compare(compareSampler,uv+float2(i,j)*g.lightUp.w*.92,d);
    return mix(s/9.,1.,smoothstep(.86,1.,edge));
}
// 画質's surface levels, each 0 (plainest) to 2 (fullest), from g.sky.w (Render.cpp surfaceCode): x 空の映り込み
// (off, low, high), y 夜の窓 (flat, lit, rooms), z 雨の路面 (off, simple, full).
uint3 surfaceLevels(constant Globals& g) {
    const uint code=uint(g.sky.w+.5);
    return uint3(code%3u,code/3u%3u,code/9u);
}
// 空の映り込み なし: the Web's studio where the city's cube would be (the cube is then never drawn, so
// nothing may read it): a grey room lit from above (gpu/program.ts STUDIO), dimmed by the hour, the cloud
// and a low sun as environment.ts sets the studio's intensity (STUDIO_LIGHT) and cut in a tunnel as there
// (SHELTER_SKY_CUT). Why not the room at the Web's fixed brightness: the Web's renderer (gpu/device.ts)
// drops that intensity for the studio, so its cars glow at night and in tunnels as by day. Why not the
// sky's colour (skyWith): its horizon is the sky's brightest, and level or downward rays, which meet
// streets and walls in the cube, turned shop glass white by day (knowledge/metal-desktop.md). No gain of
// the Mac's own: at the Web's values the clear day's shop glass comes within a few per cent of 高's.
float3 studio(float3 ray,constant Globals& g) {
    const float day=g.sun.w,golden=g.sky.x,cloud=saturate(g.up.w);
    const float daylight=mix(STUDIO_LIGHT_clearDay*DAYLIGHT_BALANCE_sky,STUDIO_LIGHT_overcastDay,cloud);
    const float intensity=mix(STUDIO_LIGHT_night,daylight,day)+golden*STUDIO_LIGHT_golden;
    const bool sheltered=g.shadowCenter.w>.5;
    const float open=sheltered?1.-SHELTER_SKY_CUT:1.;
    return mix(float3(STUDIO_floor),STUDIO_ceiling,ray.y*.5+.5)*intensity*open;
}
// Reuse the city's six faces for wet streets, windows and water. Broaden
// the reflected image with distance instead of drawing a synthetic skyline.
float3 cityReflection(texturecube<float> city,float3 ray,float roughness,float dist,constant Globals& g) {
    if(surfaceLevels(g).x==0u)return studio(ray,g);
    const float lod=clamp(roughness+2.15*smoothstep(15.,122.,dist),1.,5.8);
    return city.sample(glossSampler,ray,level(lod)).rgb;
}
float2 windowRate(constant Globals& g,Varying v) {
    return float2(g.windows[min(uint(v.color.w),3u)])*(1./255.);
}
// A lit pane's lamp: warm to cool by its tone over its use's span (from, span; homes the warmer), a blind
// let down over up to `blindReach` of it passing `blindPass`, and its own draw's level (least, spread).
constant float3 PANE_warm=float3(1,.51,.21),PANE_cool=float3(.78,.91,1);
constant float2 PANE_homeTone=float2(0.,.61),PANE_otherTone=float2(.24,.76),PANE_level=float2(.12,.61);
constant float PANE_blindReach=.66,PANE_blindPass=.4;
float2 paneTone(bool home) {
    return home?PANE_homeTone:PANE_otherTone;
}
// windowLight's lit pane on average, its tone, blind and draw each even over 0 to 1: the colour, linear in
// the tone, times the blind's 1 - (1 - pass) * reach * tone, integrated; times the draw's mean level.
float3 paneMean(bool home) {
    const float2 span=paneTone(home);
    const float shade=(1.-PANE_blindPass)*PANE_blindReach;
    const float3 colour=mix(PANE_warm,PANE_cool,span.x)*(1.-shade*.5)+(PANE_cool-PANE_warm)*span.y*(.5-shade/3.);
    return colour*(PANE_level.x+PANE_level.y*.5);
}
// A building's own draw for its windows' share (facade.ts `building`: busier and quieter buildings round
// the hour's share, by FAR_WINDOWS spread and most), of its wall tone floored as the city's pane seeds are:
// the city's walls and the far skyline's take the same one, so a tower is as lit near as far. Why not of
// the tone itself: the city's tone comes interpolated, a ulp off here and there along a wall, and the
// hash wraps; a ulp moved 0.06 % of the draws by more than 0.1 (knowledge/far-skyline.md), each such
// building's panes then lit pixel by pixel by one share or the other.
float buildingDraw(float3 tone) {
    return hash(floor(tone.rg*float2(241.,521.)));
}
float buildingShare(float3 tone,float hourShare) {
    return clamp(hourShare*(buildingDraw(tone)+WINDOWS_spread),0.,WINDOWS_most);
}
// How far a façade's windows have gone over to their average, at a texel of it (uv, its image's units):
// x, the window mask's level of detail through PANE_glassLod, for the glass; y, the windows (a quarter of
// the image across) or storeys to a pixel through NEAR_WINDOWS (facade.ts fFar), for the panes' choice
// and lamp.
// Why not the panes' fade alone for the glass, as the Web's: the mask's mip levels blur each opening into
// the wall, and smoothstep(.42,.87) of them drops the glass to nothing over the 5th and 6th levels (a
// window 4 pixels wide to 2), where the fade is not yet half way; the walls 1 to 1.6 km off went dark
// under the far skyline's towers, which take their style's whole mean (knowledge/far-skyline.md).
constant float2 PANE_glassLod=float2(2.,4.);
float2 windowReach(texture2d_array<float> images,float2 uv) {
    const float2 fw=fwidth(uv*4.);
    return float2(smoothstep(PANE_glassLod.x,PANE_glassLod.y,images.calculate_clamped_lod(tileSampler,uv)),
                  smoothstep(NEAR_WINDOWS_fadeFrom,NEAR_WINDOWS_fadeTo,max(fw.x,fw.y)));
}
// 夜の窓 flat: every lit pane one colour, facade.ts FLAT_WINDOWS' hue at a luminance. flatHue is the hue at a
// luminance of 1; flatPane the use's mean pane (paneMean, homes or not) in it, so a flat wall adds the light
// the far skyline adds for the same use. Why not the Web's gain: it is for the Web's lamps (USE_POWER), not
// the Mac's PANE_level. Why not the offices' mean for homes too: their panes are some 13 % dimmer.
constant float3 LUMA=float3(.2126,.7152,.0722);
float3 flatHue(float luminance) {
    return FLAT_WINDOWS_colour*(luminance/dot(FLAT_WINDOWS_colour,LUMA));
}
float3 flatPane(bool home) {
    return flatHue(dot(paneMean(home),LUMA));
}
// A façade's windows at a texel: pane by pane (its lamp's tone, blind and draw; lit by the building's share
// of the hour and the floor's), the glass where the mask is open; going over to their average as `reach` grows: the
// mask's own level for the glass (its mean in the end, as the far skyline's), the share and paneMean for
// the panes, so a wall adds the same light per pixel near and far. `windows`, 夜の窓's level: flat (0) lights
// the same panes in flatPane's one colour, without tone, blind or draw.
// Why not the Web's fixed 40 % for flat: the far skyline keeps the hour's share, and a near wall lit
// otherwise would change brightness where the two meet (knowledge/metal-desktop.md).
float3 windowLight(Varying v,float mask,float2 reach,float2 rate,float day,float dusk,uint windows) {
    const float2 cell=floor(v.uv*4.);
    const float seed=floor(v.color.r*241.)+floor(v.color.g*521.);
    const float2 pane=cell+seed;
    const float floorSeed=hash(float2(cell.y,seed));
    const float variation=hash(pane.yx+6.27);
    const float choice=variation<rate.y?floorSeed:hash(pane);
    const float share=buildingShare(v.color.rgb,rate.x);
    const float on=mix(smoothstep(choice-.014,choice+.014,share),share,reach.y);
    const float glass=mix(smoothstep(.42,.87,mask),mask,reach.x);
    const bool home=uint(v.color.w)==1;
    const float2 span=paneTone(home);
    const float tone=hash(pane+12.47);
    const float3 temperature=mix(PANE_warm,PANE_cool,span.x+tone*span.y);
    const float blind=mix(1.,PANE_blindPass,smoothstep(0.,.014,tone*PANE_blindReach-fract(v.uv.y*4.)));
    const float3 lamp=windows==0u?flatPane(home):
        mix(temperature*blind*(PANE_level.x+variation*PANE_level.y),paneMean(home),reach.y);
    return lamp*on*glass*(1.-day+dusk*.32);
}
float band(float x,float mid,float halfSpan,float aa) {
    return 1.-smoothstep(halfSpan-aa,halfSpan+aa,abs(x-mid));
}
float repeatBand(float x,float pitch,float radius,float aa) {
    const float d=abs(fract(x/pitch+.5)-.5)*pitch;
    return band(d,0.,radius,aa)*(1.-smoothstep(.16,.45,aa/pitch));
}
// Intersect the ray behind the glass with a room in metres. Its back wall
// recedes with the observer, while handles and safety stripes stay on the pane.
float3 interior(float2 entry,float2 slope,float span,float seed,float pixel,bool shop) {
    const float2 size=float2(span,3.12);
    const float2 edge=select(entry,size-entry,slope>0.);
    const float2 hit=max(edge,0.)/max(abs(slope),.0001);
    const float depth=3.75+seed*1.85;
    const float travel=min(depth,min(hit.x,hit.y));
    const float2 pt=entry+travel*slope;
    const float aa=min(.14,pixel*(.87+.34*travel));
    const float2 lampCoord=float2(pt.x,travel);
    const float2 row=fract(lampCoord*float2(1./1.85,1./1.7))-.5;
    const float cone=saturate(1.-dot(row,row)*2.);
    const bool horizontal=hit.y<min(depth,hit.x);
    if(horizontal) {
        const bool ceiling=slope.y>0.;
        if(ceiling) {
            const float lamp=band(row.y,0.,.062,aa)*band(row.x,0.,.29,aa);
            const float joint=max(repeatBand(pt.x,.925,.009,aa),repeatBand(travel,.85,.009,aa));
            const float light=.35+.27*cone+lamp*6.6-.12*joint;
            return light*float3(1.,.99,.94);
        }
        const float joint=max(repeatBand(pt.x,.64,.009,aa),repeatBand(travel,.64,.009,aa));
        const float shine=band(row.x,0.,.2,.22)*band(row.y,0.,.15,.28);
        return float3(.53,.53,.55)*(.65+.87*shine-.18*joint)*(.45+.55*smoothstep(0.,.65,travel));
    }
    const bool side=hit.x<depth;
    const float u=side?travel:pt.x;
    const float wallLight=.54+.45*pow(.5+.5*cos((u-.9)*3.4),2.)*smoothstep(.15,2.8,pt.y);
    const float kick=1.-.72*band(pt.y,.08,.08,aa);
    const float seam=repeatBand(u,1.2,.016,aa);
    float3 wall=float3(.79,.74,.66)*(wallLight-.17*seam)*kick;
    if(shop) {
        const float shelf=band(pt.y,1.17,.89,aa);
        const float2 stock=float2(u*6.7,(pt.y-.3)/.347);
        const float2 cell=floor(stock);
        const float2 uv=fract(stock);
        const float label=hash(cell+floor(seed*87.));
        const float top=.44+.48*hash(cell+2.64);
        const float soft=min(.33,aa*3.4);
        const float carton=band(uv.x,.5,.415,soft)*band(uv.y,.5*top,.5*top,soft);
        const float paper=band(uv.y,.37,.12,soft);
        const float3 pigment=mix(float3(.21,.37,.36),float3(.86,.24,.086),label);
        const float3 goods=mix(float3(.125,.108,.09),pigment+.23*paper,carton);
        const float lip=repeatBand(pt.y-.3,.347,.025,aa);
        const float post=repeatBand(u,1.34,.035,aa);
        const float3 rack=mix(goods+.65*lip,float3(.106,.084,.07),post);
        wall=mix(wall,rack,shelf*(1.-smoothstep(.025,.12,pixel)));
        wall+=float3(.86,.79,.63)*band(pt.y,2.095,.027,aa);
    } else {
        const float partition=band(u,2.25,1.05,aa)*band(pt.y,1.25,1.2,aa);
        const float seam=repeatBand(u-.22,1.04,.021,aa);
        wall=mix(wall,float3(.085,.145,.18)+.084*seam,partition);
        const float wood=band(u,4.56,.83,aa)*band(pt.y,1.57,1.53,aa);
        wall=mix(wall,float3(.47,.265,.14)*(.66+.27*repeatBand(u,.14,.028,aa)),wood);
    }
    const float3 room=wall*(side?.71:1.);
    // A counter in front of the shelves adds a second depth discontinuity.
    const float counterZ=2.+.48*seed;
    const float2 counter=entry+slope*counterZ;
    const float desk=band(counter.y,.53,.53,aa)*band(counter.x,.67*span,span*.25,aa);
    const float lightEdge=band(counter.y,.99,.022,aa);
    return mix(room,float3(.265,.17,.105)+.96*lightEdge,desk*step(counterZ,travel));
}

// `windows`: 夜の窓's level. rooms (2) is the only one that draws the room behind the glass (interior);
// lit (1) and flat (0) show a flat light: where rooms draws the room at the room's mean (.3 of the ambient),
// beyond 82 m the .45 rooms fades to, and at every distance with the shop's lamps lowered by day to
// SHOP_DAY_SHOWN, as facade.ts lowers every shop's glow wherever it is. Why not rooms' far light as it is:
// it is brighter than the room and does not dim by day, so the near shop fronts were a bright panel
// against 高's rooms (their luma 1.2 to 1.3 times 高's by day and night; .3 brings the night within 1.05),
// and dimming only the near ones made the far shops some 4 times brighter by day than the near.
// Why not lower 高's rooms too (the Web does): 高 keeps the picture it drew before the rows were wired.
// flat lights the shop fronts at night in flatHue at their tint's luminance, as facade.ts's flat lights
// the shop band in FLAT_WINDOWS' one colour (fLit = fShopOpen), and by day in their own tint: the Web's
// flat lights nothing by day, so its hue there would only tint the glass. Why not dark by day as the
// Web's flat, nor drop the tint's luminance: the bays' brightness is the shops' share of the hour and the
// day, which flat keeps for the upper floors as well (it lights them by the hour's share, not the Web's
// fixed four tenths), so flat's shops by day are lit's.
void groundFloor(Varying v,float3 view,float3 reflected,float height,float dist,float facing,
                 float pixel,float day,float dusk,float share,uint windows,thread float3& albedo,thread float3& env,
                 thread float3& emission) {
    const bool rooms=windows==2u;
    const float near=1.-smoothstep(47.,82.,dist);
    const float seed=hash(floor(v.color.rg*151.));
    const bool shop=v.kind==ShopWall;
    const float span=shop?5.9:7.5;
    const float x=v.uv.x*12.8+seed*2.;
    const float bay=floor(x/span);
    const float body=x-bay*span;
    const float tone=hash(float2(bay,seed));
    const float open=smoothstep(-.018,.018,share-hash(float2(bay+3.7,seed)));
    const float3 tone3=mix(float3(1.,.62,.33),float3(.77,.89,1.),tone*.72+(shop?0.:.24));
    const float3 tint=windows==0u?mix(tone3,flatHue(dot(tone3,LUMA)),1.-day):tone3;
    const float lamps=(.22+.09*dusk)*open;
    const float3 ambient=tint*(.025+.06*day+lamps);
    const float y=height-.19;
    const float aa=clamp(.58*pixel,.001,.12);
    const float column=repeatBand(x,span,.16,aa);
    const float stud=repeatBand(x,span*.25,.033,aa);
    const float rail=repeatBand(y-2.52,3.12,.034,aa);
    const float pane=band(y,1.56,1.56,aa)*(1.-max(column,max(rail,stud)));
    const float kick=band(y,.10,.09,aa);
    float3 inside=ambient*.45;
    if(rooms && near>0. && pane>0.) {
        const float2 axis=normalize(float2(v.normal.z,-v.normal.x));
        const float floorScale=.35/fract(v.color.w);
        const float2 slope=-float2(dot(view.xz,axis),view.y*floorScale)/max(facing,.075);
        const float3 lit=interior(float2(body,y),slope,span,tone,pixel,shop);
        inside=mix(inside,lit*ambient,near);
    }
    if(!rooms) {
        const float night=1.-day;
        const float shown=night+(1.-night)*SHOP_DAY_SHOWN;
        inside=tint*(.025+.06*day+lamps*shown)*mix(.45,.3,near);
    }
    const float handle=band(abs(body-span*.5),.12,.017,aa)*band(y,1.20,.41,aa);
    const float frost=band(y,1.08,.027,aa)*(.57+.43*repeatBand(x,.255,.078,aa));
    const float trim=max(handle,max(frost*.54,kick));
    const float glass=pane*(1.-trim);
    const float3 metal=mix(float3(.148,.169,.175),float3(.44,.44,.42),max(column,kick));
    const float3 frame=mix(metal,float3(.78,.78,.76),max(handle,frost));
    const float coverage=1.-smoothstep(3.34,3.44,height);
    const float f=1.-facing;
    const float fresnel=.105+.59*f*f*f*f;
    albedo=mix(albedo,mix(frame,float3(.074,.105,.14),glass),coverage);
    env=mix(env,reflected*(fresnel*glass+.032+.34*handle),coverage);
    emission=mix(emission,inside*glass*(1.-fresnel)+.06*frost*pane,coverage);
}

fragment float4 surroundings(Varying v [[stage_in]],constant Globals& g [[buffer(1)]],
#if GPU_DRIVEN
                              constant CityTextures& tex [[buffer(6)]]) {
    auto images=tex.images;
#else
                              texture2d_array<float> images [[texture(0)]],
                              array<texture2d<float>,GROUND_SLOTS> photos [[texture(5)]]) {
#endif
    // The reflections and the mirrors: a wire pushed out to a pixel of their small views would show
    // thick, and nothing thins it here (no sample mask on one sample).
    if(v.kind==Wire)discard_fragment();
    // The photo on the ground, as the main pass lays it, so the cube's and the mirror's ground agree with
    // the street seen through the windscreen.
    const bool terrain=v.kind==Terrain;
    const float2 groundAt=groundCoord(v.point,g);
    const float2 groundDx=dfdx(groundAt),groundDy=dfdy(groundAt);
    float3 albedo=v.color.rgb;
    float mask=0.;
    float2 reach=0.;
    if(v.tex>0){
        float4 sample=images.sample(tileSampler,v.uv,v.tex);
        // Façades only (a surface's kind is flat, so its quads agree), before the discard while the quad's
        // derivatives are whole: the ground and the leaves need no level of detail.
        if(facadeSurface(v.kind))reach=windowReach(images,v.uv);
        if(sample.a<.46&&!facadeSurface(v.kind))discard_fragment();
        mask=sample.a;
        albedo*=sample.rgb;
    }
    if(terrain){
        const float4 photo=GROUND_PHOTO(groundAt,groundDx,groundDy,g);
        albedo=mix(albedo,photo.rgb,photo.a);
    }
    float3 light=float3(.036,.053,.09)+float3(.57,.64,.73)*g.sun.w;
    if(v.color.w<-1.&&(v.kind==Asphalt||v.kind==PaintLine||v.kind==Concrete))
        light=float3(.44,.38,.31);
    float3 col=pow(max(albedo,.001),2.2)*light;
    if(facadeSurface(v.kind)) {
        const float2 rate=windowRate(g,v);
        col+=windowLight(v,mask,reach,rate,g.sun.w,g.sky.x,surfaceLevels(g).y);
        col+=float3(.04,.046,.06)*mask;
        if(v.kind!=ResidentialWall && -v.uv.y*14.<3.4) {
            const float strip=smoothstep(.022,.055,abs(fract(v.uv.x*2.14)-.5));
            const float share=v.kind==ShopWall?g.controls.x:rate.x;
            col=mix(float3(.016,.025,.034),float3(.18,.138,.099),strip*share);
        }
    }
    if(v.kind==Light)col+=albedo*3.;
    if(v.kind==VendingDisplay)col+=albedo*albedo*(1.2+1.3*(1.-g.sun.w));
    if(v.kind==LitSign)col+=albedo*albedo*v.color.w*(1.-g.sun.w)*LIT_SIGN_EXPOSURE;
    if(v.kind==HeadLight)col+=float3(1.,.96,.79)*(.07+v.lights.x*5.);
    if(v.kind==TailLight)col+=float3(1.,.014,.004)*(.3+v.lights.y*3.8);
    if(beaconOn(v.kind,v.lights))col+=BEACON_RED;
    col+=albedo*albedo*propLamp(v.kind,v.lights);
    if(v.kind==RoadLight)col+=float3(1.5,1.2,.9)*(v.color.w<-1.?3.:1.-g.sun.w);
    return float4(col,1);
}
#if GPU_DRIVEN
// A world-space grid avoids a depth prepass and also works on slopes and in a
// rear-facing camera. Every bit is a conservative candidate, not a light sample.
constant uint lightGridSide=32;
constant float lightCell=8.f;
struct Neighborhood {uint3 lamps,actors;};
uint lightCellAt(float2 p,float2 eye) {
    const int2 c=int2(floor((p-eye)/lightCell))+int(lightGridSide/2);
    const uint2 clamped=uint2(clamp(c,0,int(lightGridSide)-1));
    return clamped.y*lightGridSide+clamped.x;
}
bool nextBit(thread uint3& bits,thread uint& result){
    if(!any(bits!=0u))return false;
    const uint word=bits.x!=0u?0u:(bits.y!=0u?1u:2u);
    const uint present=bits[word];
    result=(word<<5u)+ctz(present);
    bits[word]=present&(present-1u);
    return true;
}
#endif
// atmosphere.ts opticalDepth: the air's extinction along a ray from an eye at that height, thinning with
// height. haze: extinction, scale height, ground height.
float opticalDepth(float3 ray,float eyeHeight,float3 haze) {
    const float k=ray.y/haze.y;
    const float rise=abs(k)>LEVEL_RISE?(1.-exp(-k))/k:1.-k*.5;
    const float base=exp(-max(eyeHeight-haze.z,0.)/haze.y);
    return haze.x*length(ray)*base*rise;
}
// The air over the far ground, or the old thick fog without it (far::airIndex, far::shaderPrefix).
bool clearAir(constant Globals& g) {
    return g.controls.w>.5;
}
// The haze's colour along a ray: the sky's own there, at the horizon for a ray below it, without the sun's
// disc. Why not hazeTint's Mie lobes: the Mac's sky has its own round the sun, and what fades into the
// haze must meet that sky without an edge. A downward ray is left short rather than made a unit again, so
// the sun's lobe goes out under the eye instead of turning over it.
float3 airlight(float3 toward,constant Globals& g) {
    return skyWith(0.,float3(toward.x,max(toward.y,0.),toward.z),g);
}
// atmosphere.ts atmosphereFog: the surface under the haze. A light far brighter than the haze keeps
// LIGHT_FLOOR of itself through any depth, and at the far ground's end all is haze (the linear floor).
float3 hazed(float3 col,float3 ray,float3 air,constant Globals& g) {
    const float4 haze=g.controls.w>1.5?AIR_RAIN:AIR_CLEAR;
    const float through=smoothstep(PIERCE_FROM,PIERCE_FULL,dot(col,LUMA)/max(dot(air,LUMA),1e-4));
    const float veil=(1.-exp(-opticalDepth(ray,g.eye.y,haze.xyz)))*(1.-LIGHT_FLOOR*through);
    const float floor=saturate((length(ray)-FLOOR_FROM*haze.w)/((1.-FLOOR_FROM)*haze.w));
    return mix(col,air,max(veil,floor));
}
// The day's light on open ground, shared by the city and the far ground so the two meet in one tone.
float3 sunColor(float dusk) {
    return mix(float3(1.18,1.10,.96),float3(1.45,.64,.29),dusk);
}
float3 skylight(float up,float day,float rain) {
    const float3 ambient=mix(float3(.095,.14,.24),float3(.46,.56,.71),day)*(.7+.3*saturate(up+.1));
    return mix(ambient,float3(.44,.51,.58)*(.3+.7*day),rain*.6);
}
// The main pass writes the coverage of a wire thinner than a pixel as the samples it fills, so a far
// wire fades instead of flickering (the Web's opacity). Why not blending: the main pass has none, and
// Metal 4 draws it as one pipeline's indirect commands; the HDR alpha is a mask (0 cabin, 0.5 bore).
struct Lit {
    float4 color [[color(0)]];
    uint mask [[sample_mask]];
};
constant uint allSamples=0xffffffffu;
// The wire keeps its share (uv.y) of the samples its ribbon already covers in the pixel, by a 4×4
// ordered dither between two counts, starting at a sample that turns from pixel to pixel. Why not a
// share of all the pixel's samples: a ribbon 1.5 px wide covers some samples of each pixel only, and
// the kept ones then fell outside it in some pixels, dotting a near wire with gaps.
// The 4×4 Bayer rank comes from the bits of x^y and y (0 8 2 10 / 12 4 14 6 / 3 11 1 9 / 15 7 13 5).
// Why not a table: Metal's shader validation reports every read of a program-scope constant array
// here as an invalid constant load and aborts the frame, though the index stays in 0…15.
uint bayerRank(uint2 px) {
    const uint mixed=px.x^px.y;
    return ((mixed&1u)<<3)|((px.y&1u)<<2)|(mixed&2u)|((px.y>>1)&1u);
}
uint wireSamples(Varying v,uint covered) {
    const uint2 px=uint2(v.position.xy)&3u;
    const float dither=(float(bayerRank(px))+.5)/16.;
    const uint inside=popcount(covered&((1u<<uint(WIRE_SAMPLES))-1u));
    uint left=min(uint(v.uv.y*float(inside)+dither),inside);
    uint kept=0u;
    const uint turn=(px.x+px.y*2u)%uint(WIRE_SAMPLES);
    for(uint k=0u;k<uint(WIRE_SAMPLES)&&left>0u;++k){
        const uint bit=1u<<((k+turn)%uint(WIRE_SAMPLES));
        if((covered&bit)==0u)continue;
        kept|=bit;
        --left;
    }
    return kept;
}
fragment Lit lit(Varying v [[stage_in]],constant Globals& g [[buffer(1)]],
#if GPU_DRIVEN
                    constant CityTextures& tex [[buffer(6)]],
                    const device Neighborhood* cells [[buffer(7)]],
#else
                    texture2d_array<float> images [[texture(0)]],depth2d<float> shadowMap [[texture(1)]],
                    texturecube<float> city [[texture(2)]],texture2d<float> rear [[texture(3)]],texture2d<float> coverage [[texture(4)]],
                    array<texture2d<float>,GROUND_SLOTS> photos [[texture(5)]],
#endif
                    constant float4* lamps [[buffer(3)]],
                    constant float4* contacts [[buffer(4)]],uint covered [[sample_mask]]) {
#if GPU_DRIVEN
    auto images=tex.images;
    auto shadowMap=tex.shadowMap;
    auto city=tex.city;
    auto rear=tex.rear;
    auto coverage=tex.coverage;
#endif
    const float3 p=v.point;
    const float3 delta=g.eye.xyz-p;
    const float dist=max(length(delta),.001);
    const float3 view=delta/dist;
    float3 n=normalize(v.normal);
    // A wire keeps its normal up from below too, lit as from above as the Web's.
    if(dot(n,view)<0&&v.kind!=Wire)n=-n;
    float3 albedo=v.color.rgb;
    float day=g.sun.w,dusk=g.sky.x,night=1-day,rain=g.up.w;
    float3 emission=0;
    float gloss=.04;
    float3 env=0;
    float ao=1;
    float3 r=reflect(-view,n);
    float facing=saturate(dot(n,view));
    const float f2=(1.-facing)*(1.-facing);
    float grazing=f2*f2;
    // The city's ground is paving as before (its noise, the coverage's shade, the car's shadow, the wet),
    // with the aerial photo over it (terrain.ts). Its place and derivatives before the paint's discard.
    const bool terrain=v.kind==Terrain;
    const uint k=terrain?uint(Pavement):v.kind;
    const float2 groundAt=groundCoord(p,g);
    const float2 groundDx=dfdx(groundAt),groundDy=dfdy(groundAt);
    const bool bore=v.color.w<-1.&&(k==Asphalt||k==PaintLine||k==Concrete||k==RoadLight);
    if(bore)rain=0.;
    const bool tactile=k==TactileDots||k==TactileBars;
    const bool pavement=k==Asphalt||k==PaintLine||k==Pavement||tactile||k==Kerbstone;
    const uint3 levels=surfaceLevels(g);
    // 雨の路面 なし: the paving stays dry in the rain (darkening, gloss, the reflection, the lamps' streaks);
    // the sky, the fog and the falling rain keep `rain`. 簡易 keeps the wet colour and gloss without the
    // puddles and their rings (streetLights.ts wetMode).
    const float wet=levels.z==0u?0.:rain;
    float mask=0.;
    float2 reach=0.;
    if(v.tex!=0) {
        float4 paint=images.sample(tileSampler,v.uv,v.tex);
        // Façades only (a surface's kind is flat, so its quads agree), before the discard while the quad's
        // derivatives are whole: the ground and the leaves need no level of detail.
        if(facadeSurface(k))reach=windowReach(images,v.uv);
        if(paint.a<.46&&!facadeSurface(k))discard_fragment();
        mask=paint.a;
        albedo*=paint.rgb;
    }
    // The resolved HDR alpha is a coverage mask. Rain and windshield refraction stay outside the cabin.
    // Cabin to InteriorMirror: the beacons came after them in the enum and are no part of the cabin.
    if(k>=Cabin&&k<=InteriorMirror){
        if(k==InteriorMirror){
            float3 back=-g.travel.xyz;
            float3 side=cross(back,float3(0.,1.,0.));
            float2 projected=float2(dot(side,r),-r.y*2.46)/max(.1,dot(back,r));
            return {float4(rear.sample(screenSampler,projected*.5+.5).rgb*float3(.78,.86,.91),0.),allSamples};
        }
        float3 base=pow(max(albedo,.001),2.2);
        if(k==Instrument)return {float4(base*(.76+.08*night),0.),allSamples};
        if(k!=Cabin){
            const bool active=k==TurnLeft?(v.lights.z<-.5||v.lights.z>1.5):
                    k==TurnRight?v.lights.z>.5:k==BeamLamp?v.lights.x>1.5:lampW(v.lights)>.5;
            return {float4(base*(active?1.36:.012),0.),allSamples};
        }
        const float3 fill=mix(float3(.054,.086,.14),float3(.44,.50,.59),day);
        const float rim=(.015+.022*grazing)*(.26+.74*day)*(.4+.6*abs(n.y));
        return {float4(base*fill*(.45+.55*saturate(n.y+.4))+rim*float3(.62,.71,.91),0.),allSamples};
    }
    if(facadeSurface(k)) {
        const float height=max(0.,-v.uv.y*14.);
        float2 cell=floor(v.uv*4.);
        float chance=hash(cell+floor(v.color.r*100));
        float open=smoothstep(.45,.85,mask);
        float reflectionRate=(.07+.75*grazing)*mask+.095*open;
        r.y+=.024*(chance-.5);
        const float3 skyline=cityReflection(city,r,2.35,dist,g);
        env=skyline*reflectionRate;
        albedo*=1.-.22*open;
        const float2 rate=windowRate(g,v);
        emission+=windowLight(v,mask,reach,rate,day,dusk,levels.y);
        ao=.58+.42*smoothstep(0.,8.,height);
        if(k==ResidentialWall){
            const float plinth=1.-smoothstep(.23,.29,height);
            albedo=mix(albedo,float3(.46,.45,.43),plinth);
            env*=1.-plinth;
            emission*=1.-plinth;
        } else if(height<3.44) {
            const float pixel=2.*dist/(g.display.y*g.forward.w*max(facing,.2));
            groundFloor(v,view,skyline,height,dist,facing,pixel,day,dusk,k==ShopWall?g.controls.x:rate.x,
                        levels.y,albedo,env,emission);
        }
    }
    if(k==Asphalt){
        float patch=noise(p.xz*.09)*.19+noise(p.xz*.39)*.10;
        float grain=hash(floor(p.xz*76));
        albedo=albedo*1.36+float3(.058,.061,.065)+patch*.22;
        albedo*=mix(.9+grain*.17,1.,smoothstep(4.,24.,dist));
        albedo*=1.-wet*.31;
        gloss=.04+wet*.51;
    }
    if(k==PaintLine) {
        float wear=noise(p.xz*9);
        albedo*=.9+wear*.13;
        gloss=.11+wet*.56;
    }
    if(k==Concrete||k==Pavement||k==Roof){
        albedo*=.86+.18*noise(p.xz*.37+p.y*.3);
        if(k==Pavement)albedo*=1.18;
        if(k==Concrete&&abs(v.color.w+.5)<.01){
            // The formwork follows the slope of the cut, including the seams
            // between consecutive road segments.
            const float2 panel=v.uv*float2(.25,.65);
            const float2 w=max(fwidth(panel),.0001);
            const float2 line=abs(fract(panel+.5)-.5);
            const float2 gap=(1.-smoothstep(0.,.006+w*.4,line))*(1.-smoothstep(.03,.32,w));
            const float2 anchor=fract(panel*float2(4.,2.))-.5;
            const float radius=length(anchor*float2(1.,.769));
            const float holes=(1.-smoothstep(.019,.03+length(w),radius))*(1.-smoothstep(.015,.04,length(w)));
            albedo*=.91+.065*hash(floor(panel))-.28*max(gap.x,gap.y)-.42*holes;
            ao=.56+.44*smoothstep(.05,1.27,v.uv.y);
        }
    }
    if(terrain){
        const float4 photo=GROUND_PHOTO(groundAt,groundDx,groundDy,g);
        albedo=mix(albedo,photo.rgb,photo.a);
    }
    if(k==Kerbstone) {
        const float du=max(.0005,fwidth(v.uv.x));
        const float edge=abs(fract(v.uv.x+.5)-.5);
        const float joint=1.-smoothstep(.003,.01+du*.46,edge);
        const float bevel=1.-smoothstep(.01,.026+du,v.uv.y);
        const float face=1.-abs(n.y);
        float shade=.95+.10*noise(p.xz*3.5+p.y);
        shade*=1.-.31*face*smoothstep(.03,.50,v.uv.y);
        shade+=(.10*bevel-.40*joint)*(1.-smoothstep(.025,.16,du));
        albedo*=shade;
        gloss=.025+.16*wet;
    }
    if(tactile) {
        const float2 uv=v.uv;
        const float pixel=max(.0001,length(fwidth(uv)));
        const float2 edge=.5-abs(uv-.5);
        const float joint=1.-smoothstep(.003,.016+.45*pixel,min(edge.x,edge.y));
        const bool warning=k==TactileDots;
        const float2 stud=fract(uv*(warning?5.:4.))-.5;
        const float d=warning?length(stud):max(abs(stud.x),.35-4.*edge.y);
        const float bias=warning?dot(stud,float2(-.86,.5)):-stud.x;
        const float ring=1.-smoothstep(.13,.21+pixel*2.,d);
        const float ridge=ring*(.045+1.18*bias);
        const float detail=1.-smoothstep(.045,.145,pixel);
        albedo*=.94+.075*noise(p.xz*4.)+detail*(ridge-.42*joint);
        gloss=.08+wet*.25;
    }
    if(k==Foliage) {
        // The leaves' gain is in their grey (treeMark), as the Web's LEAF_LIGHT; 1.25 is the Mac's
        // own exposure of the crowns, as bright on 15 June as the former green ground was.
        albedo*=v.color.a<0?1.04:1.25;
        ao=.62+.37*saturate(n.y+.45);
    }
    if(k==Water){
        float t=g.eye.w;
        const float2 drift=float2(.27,-.13)*t;
        const float near=1.-smoothstep(12.,58.,dist);
        const float2 breeze=float2(noise(p.xz*1.1+drift),noise(p.zx*1.8-drift*1.31))-.5;
        const float2 ripples=float2(noise(p.xz*5.+drift*2.),noise(p.zx*7.-drift*1.8))-.5;
        const float2 slope=breeze*.095+near*ripples*(.042+.08*rain);
        n=normalize(float3(slope.x,1,slope.y));
        r=reflect(-view,n);
        float edge=1.-saturate(dot(n,view));
        edge*=edge;
        env=cityReflection(city,r,1.92,dist,g)*(.085+.86*edge*edge);
        albedo*=float3(.45,.53,.55);gloss=.43;
    }
    if(k==BodyPaint||k==Glass){
        bool glass=k==Glass;
        gloss=glass?.68:.48;
        // Filter footprint and clear-coat roughness both widen the specular lobe.
        const float footprint=max(length(dfdx(r)),length(dfdy(r)))*float(city.get_width());
        const float roughness=glass?1.64:2.53;
        const float lod=clamp(max(roughness,log2(max(footprint,1.))+.42),1.,5.65);
        const float3 reflected=levels.x==0u?studio(r,g):city.sample(glossSampler,r,level(lod)).rgb;
        const float fresnel=glass?.18+.27*grazing:.059+.32*grazing;
        env=reflected*fresnel;
        albedo*=glass?.48:.93;
        ao=.58+.42*smoothstep(.08,1.35,p.y-g.car.y+.98);
    }
    if(k==HeadLight)emission=float3(1.,.96,.79)*(.07+v.lights.x*5.);
    if(k==TailLight)emission=float3(1.,.014,.004)*(.17+.45*night+v.lights.y*3.8);
    if(k==ReverseLight&&lampW(v.lights)>1.5)emission=float3(1.4);
    if(beaconOn(k,v.lights))emission=BEACON_RED;
    if((k==BlinkerL&&(v.lights.z<-.5||v.lights.z>1.5))||(k==BlinkerR&&v.lights.z>.5))emission=float3(5.,1.25,.02);
    if(k==Light)emission=albedo*albedo*4.;
    emission+=albedo*albedo*propLamp(k,v.lights);
    if(k==VendingDisplay)emission=albedo*albedo*(.52+.22*night);
    if(k==LitSign)emission=albedo*albedo*v.color.w*night*LIT_SIGN_EXPOSURE;
    if(k==RoadLight)emission=albedo*(bore?7.:night*5.+dusk);
    if(k==Guide)emission=albedo*1.4;
    float3 base=pow(max(albedo,float3(.001)),float3(2.2));
    const float3 sun=g.sun.xyz;
    float direct=saturate(dot(n,sun));
    float sh=day>.01?shadowAt(p,n,g,shadowMap):1.;
    if(k==Foliage)direct=.33+direct*.67;
    float3 directColor=sunColor(dusk);
    float3 ambient=skylight(n.y,day,rain);
    if(pavement||k==Concrete||k==Foliage||k==Grass){
        const float2 cell=(p.xz-g.cityGrid.xy)*g.cityGrid.z;
        float blocked=coverage.sample(screenSampler,cell+.5).r;
        blocked*=1.-smoothstep(.43,.496,max(abs(cell.x),abs(cell.y)));
        ambient*=1.-float3(.72,.66,.54)*blocked;
    }
    float highlight=pow(saturate(dot(r,sun)),k==Asphalt?42.:174.);
    float3 sunlight=directColor*day*sh*(1.-rain*.94);
    if(g.shadowCenter.w>.5&&(k==Glass||k==BodyPaint||k==Matte||k==BeaconL||k==BeaconR)&&dist<13.){
        sunlight=0.;
        ambient=float3(.42,.37,.31)*(.65+.35*n.y);
    }
    float3 col=base*(ambient*ao+sunlight*direct)+env+emission+gloss*highlight*sunlight*2.2;
    if(bore){
        // The two lamp rows share a station coordinate across the whole run.
        const float phase=abs(fract(.5-v.color.w)-.5);
        const float pool=1.-smoothstep(0.,.54,phase);
        const float3 tint=float3(1.,.845,.645);
        float falloff=.48+.074*pool;
        if(k==Concrete){
            const float y=v.uv.y;
            const float vertical=1.-abs(n.y);
            float2 panel=v.uv*float2(.83,1.67);
            float2 w=max(fwidth(panel),.0001);
            float2 gap=abs(fract(panel+.5)-.5);
            float2 grid=(1.-smoothstep(0.,.009+.44*w,gap))*(1.-smoothstep(.04,.48,w));
            float joints=1.-.22*max(grid.x,grid.y)*vertical;
            float trim=1.-.55*step(.97,y)*step(y,1.12);
            float lamp=smoothstep(2.,5.45,y);
            float strength=mix(.32,.48,smoothstep(.24,1.45,y)) + pool*(.04+.67*lamp*lamp);
            falloff=mix(.36,strength,vertical)*trim*joints;
        }
        col=base*(float3(.035,.044,.062)+tint*falloff)+emission;
    }
    if(k==Sign)col+=base*(.18+night*.48);
    if(pavement){
        float2 fromCar=p.xz-g.car.xz;
        float2 lateral=float2(g.travel.z,-g.travel.x);
        float2 carSpace=float2(dot(fromCar,lateral),dot(fromCar,g.travel.xz));
        float shadow=smoothstep(.7,1.55,length(carSpace/float2(1.04,2.22)));
        if(g.cityGrid.w>.5&&abs(p.y-g.car.y+1.)<.55)col*=.28+.72*shadow;
        if(dist<80){
#if GPU_DRIVEN
            uint3 bits=cells[lightCellAt(p.xz,g.eye.xz)].actors;
            uint actorIndex;
            while(nextBit(bits,actorIndex)){
                const uint i=actorIndex*2u;
#else
            for(uint i=0;i<uint(g.controls.z);i+=2){
#endif
                const float4 actor=contacts[i],facing=contacts[i+1];
                const float3 delta=p-actor.xyz;
                if(abs(delta.y)>.58||dot(delta.xz,delta.xz)>72.)continue;
                const float lateralDistance=dot(delta.xz,float2(facing.y,-facing.x));
                const float longitudinal=dot(delta.xz,facing.xy);
                float2 point=float2(lateralDistance,longitudinal);
                const float edge=length(max(abs(point)-float2(actor.w,facing.z)*.72,0.));
                const float occlusion=1.-smoothstep(.02,actor.w*.85,edge);
                col*=1.-occlusion*(actor.w<.6?.56:.84);
                if(actor.w>.6&&longitudinal<0){
                    float2 halo=float2(abs(lateralDistance)-.69,(longitudinal+facing.z)*.6);
                    col+=float3(.13,.002,.001)*exp(-dot(halo,halo)*1.6)*(night*.4+facing.w)*(.09*night+wet);
                }
            }
        }
        if(wet>.0){
            // 簡易: the film's reflection alone, at the rough end and without the rings' tilt.
            const bool full=levels.z==2u;
            const float ripples=full?noise(p.xz*float2(3,5))*noise(p.xz*.84):0.;
            if(full)r.y+=.095*(ripples-.16);
            const float puddle=full?smoothstep(.36,.68,noise(p.xz*.29+2.7)):0.;
            const float3 film=cityReflection(city,r,mix(3.8,2.3,puddle),dist,g);
            col+=film*wet*(.052+.32*grazing)*(.50+ripples+.34*puddle);
        }
    }
    if(!bore&&dist<100&&(night+.65*dusk+rain*.5)>.01){
        float3 localLight=0;
#if GPU_DRIVEN
        uint3 lampsHere=cells[lightCellAt(p.xz,g.eye.xz)].lamps;
        uint i;
        while(nextBit(lampsHere,i)){
#else
        for(uint i=0;i<uint(g.controls.y);i++){
#endif
            const float4 lamp=lamps[i];
            const bool display=lamp.w<.5f;
            const float3 toLight=lamp.xyz-p;
            const float d2=max(dot(toLight,toLight),.001f);
            const float reach=lampRangeSquared(lamp.w);
            if(d2>reach||toLight.y<0.)continue;
            const float edge=saturate(1.-d2/reach);
            const float fall=edge*edge*(display ? 1.86f/(d2+1.f) : 54.f/(d2+20.f));
            const float3 l=toLight*rsqrt(d2);
            const float3 tint=display ? float3(.72,.86,1.) : float3(1.,.82,.57);
            float cone=smoothstep(.21,.72,l.y);
            localLight+=tint*fall*cone*(base*(.24+.76*saturate(dot(n,l)))+.1*gloss*pow(saturate(dot(l,r)),13.));
            if(pavement)localLight+=tint*wet*.86*fall*pow(saturate(dot(l,r)),12.);
        }
        col+=localLight*(night+.53*dusk+rain*.27)*(1-smoothstep(72.,100.,dist));
    }
    float3 fromCar=p-g.car.xyz;
    float forward=dot(fromCar,g.travel.xyz);
    if(g.car.w>0&&forward>1.8&&forward<75.){
        float side=dot(fromCar.xz,float2(g.travel.z,-g.travel.x));
        float blend=smoothstep(2.,5.,forward)*(1.-smoothstep(15.,g.travel.w>1.?75.:49.,forward));
        float cone=1.-smoothstep(.06,.33,(abs(side)-.68)/(forward+2.));
        cone*=1.-smoothstep(-.055,g.travel.w>1.?.11:.015,fromCar.y/forward);
        col+=base*float3(1.,.95,.89)*.88*cone*blend;
    }
    if(clearAir(g)){
        // A tunnel keeps its own air's colour, the lamps on its walls.
        const float3 air=bore?float3(.13,.118,.108):airlight(-view,g);
        return {float4(max(hazed(col,-delta,air,g),float3(0)),bore?.5:1.),k==Wire?wireSamples(v,covered):allSamples};
    }
    float fog=1.-exp(-dist*(.00060+rain*.0019+night*.00031)*exp(-max(0.,p.y)*.0035));
    float3 haze=skyColor(normalize(float3(-view.x,.065,-view.z)),g);
    if(bore)haze=float3(.13,.118,.108);
    col=mix(col,haze,fog);
    return {float4(max(col,float3(0)),bore?.5:1.),k==Wire?wireSamples(v,covered):allSamples};
}

// ---- The far traffic's lights at night: src/world/farLights.ts's vertex and fragment stages ----
// One place for a car on one lane (far::Layout.slots, whose order Optics.hpp asserts): the lane at its
// start, one and two slots on.
struct FarSlot {
    packed_float3 p0,p1,p2;
    float seed,slot,ends,kind;
};
// far::LightUniforms in FarLights.hpp, field for field: every value the Web's sources give.
struct FarLights {
    float4 phase;  // street phase, wraps; expressway phase, wraps
    float4 flow;   // fill of the streets and the expressways, lit, reach
    float4 near;   // the player's x and z, NEAR_FADE from and to
    float4 motion; // jitter, the fill's steepness, the facing's edge, where the far fade starts
    float4 glare;  // radius of the head and the tail lamps, their radiance
    float4 warm;   // the halogen's white, the dimmest car
    float4 cool;   // the LED's white, the brightest car
    float4 red;    // the tail lamps' red, the least share drawn
    float4 point;  // least radius in pixels, least dimming, pull towards the eye: share and least metres
    float4 haze;   // extinction, scale height, ground height, the lights' floor
    float4 curve;  // the Earth's: the drop a metre off, 0 without the far ground
    uint4 cars;    // CAR_CYCLE, EXPRESSWAY_KIND, ENDS.first, ENDS.last
    uint4 pcg;     // multiplier, increment, word, output shift
    uint4 shift;   // the state's shift and its base
};
struct FarVarying {
    float4 position [[position]];
    float2 corner;
    float3 radiance [[flat]];
};
// farLightsPlan.ts hash01 (three's TSL hash(): PCG).
float carHash(uint seed,constant FarLights& f) {
    const uint state=seed*f.pcg.x+f.pcg.y;
    const uint word=((state>>((state>>f.shift.x)+f.shift.y))^state)*f.pcg.z;
    return float((word>>f.pcg.w)^word)*0x1p-32f;
}
// atmosphere.ts lightThrough: the share of a light's radiance the haze lets through along the ray.
// Why not hazed(): it mixes the haze's own colour in, which an additive quad would lay over the picture
// again; nor the old fog, about six times as thick at night (knowledge/far-lights.md).
float lightThrough(float3 ray,float eyeHeight,constant FarLights& f) {
    const float veil=1.-exp(-opticalDepth(ray,eyeHeight,f.haze.xyz));
    return 1.-veil*(1.-f.haze.w);
}
// farLights.ts lights(): which car is in the slot now, where along the lane, whether the hour has it on
// the road, which end of it faces the eye, and the quad round its lamps. The Web's `raise` (the far
// ground lifted over the low city) is not here: the Mac has no far ground yet.
vertex FarVarying farLight(uint id [[vertex_id]],uint instance [[instance_id]],
                           const device FarSlot* slots [[buffer(0)]],constant Globals& g [[buffer(1)]],
                           constant FarLights& f [[buffer(2)]]) {
    const FarSlot a=slots[instance];
    const bool expressway=a.kind>float(f.cars.y)-.5;
    const uint ends=uint(a.ends+.5);
    const float2 flow=expressway?f.phase.zw:f.phase.xy;
    const float phase=flow.x,wraps=flow.y,fill=expressway?f.flow.y:f.flow.x;
    // Whole numbers kept apart from the hash's multiplications, which are in uint.
    const float cycle=float(f.cars.x);
    const float car=fmod(a.slot-wraps+cycle,cycle);
    const uint number=(uint(a.seed)*f.cars.x+uint(car+.5))*3u;
    const float jitter=carHash(number,f)*f.motion.x;
    const float here=saturate((fill-carHash(number+1u,f))*f.motion.y);
    const float look=carHash(number+2u,f);
    // Along the lane's two pieces from the slot's start.
    const float s=phase+jitter;
    const float3 from=s<1.?float3(a.p0):float3(a.p1),to=s<1.?float3(a.p1):float3(a.p2);
    float3 at=mix(from,to,fract(s));
    const float3 way=normalize(to-from);
    // Down with the far ground they stand on, by the Earth's curve.
    at.y-=distance_squared(at.xz,g.eye.xz)*f.curve.x;
    const float3 ray=at-g.eye.xyz;
    const float away=length(ray),fromPlayer=distance(at.xz,f.near.xy);
    // What it shows: the end towards the eye.
    const float facing=-dot(way,ray/max(away,1e-3));
    const float head=smoothstep(0.,f.motion.z,facing),tail=smoothstep(0.,f.motion.z,-facing);
    const float radius=facing>0.?f.glare.x:f.glare.y;
    const float3 shine=mix(f.warm.rgb,f.cool.rgb,look)*(head*f.glare.z)+f.red.rgb*(tail*f.glare.w);
    // How much: in at the near end (from the player, whose cars it takes over from, and from the eye of
    // a camera sent off), out at the reach and at the lanes' ends.
    const float nearFade=smoothstep(f.near.z,f.near.w,min(fromPlayer,away));
    const float farFade=1.-smoothstep(f.flow.w*f.motion.w,f.flow.w,fromPlayer);
    const float endFade=((ends&f.cars.z)?phase:1.)*((ends&f.cars.w)?1.-phase:1.);
    const float shown=here*nearFade*farFade*endFade*f.flow.z;
    // How big: never under a pixel or so, dimmed by what it was widened. Pulled towards the eye, clear
    // of the road under it.
    const float pulled=1.-max(f.point.w,away*f.point.z)/max(away,f.point.w*2.);
    const float3 q=ray*pulled;
    const float3 view=float3(dot(q,g.right.xyz),dot(q,g.up.xyz),dot(q,g.forward.xyz));
    const float perMetre=g.forward.w*g.display.y*.5/max(view.z,1e-3);
    const float px=radius*pulled*perMetre;
    const float drawnPx=max(px,f.point.x);
    const float dim=max(px/drawnPx,f.point.y);
    // Nothing to show: no size, so no pixel is shaded.
    const float size=shown*(head+tail)>f.red.w?drawnPx/perMetre:0.;
    const float2 corner=float2((id&1)?1.:-1.,(id&2)?1.:-1.);
    const float2 place=view.xy+corner*size;
    const float variety=mix(f.warm.w,f.cool.w,look);
    FarVarying v;
    v.position=float4(place.x*g.right.w,place.y*g.forward.w,.082,view.z);
    v.corner=corner;
    v.radiance=shine*(shown*dim*variety*lightThrough(ray,g.eye.y,f));
    return v;
}
// A soft disc, 1 at the middle and 0 at the rim, added onto the colour. The pipeline keeps the alpha:
// it is the frame's coverage mask, and a light seen past the cabin must not change it.
fragment float4 farGlow(FarVarying v [[stage_in]]) {
    const float disc=saturate(1.-dot(v.corner,v.corner));
    return float4(v.radiance*(disc*disc),0);
}

// ---- The ground to the horizon: src/world/farGround.ts's material ----
// far::GroundVertex in FarGround.hpp, field for field.
struct FarVertex {
    packed_float3 point;
    float sea;
    packed_float3 normal;
    packed_float2 uv;
};
// far::GroundUniforms in Optics.hpp, field for field.
struct FarPlace {
    float4 centre; // the city's centre x and z, where the carpet starts and is whole
    float4 own;    // the city's own ground: its cells and their reach; the Earth's curve
};
struct FarSurface {
    float4 position [[position]];
    float3 point, normal; // on the raised ground, without the curve
    float2 uv;
    float sea;
};
// The Mac's own scales on the far ground's photo by day and its glow at night: under the Web's values it
// came out white beside the near ground, and at night as bright as a desert at noon, where the Web's AgX
// and its exposure (0.8 at night, here 1.59) hold both down (knowledge/far-skyline.md).
constant float photoGain=.5,glowGain=.25;
constexpr sampler photoSampler(coord::normalized,address::clamp_to_edge,filter::linear,mip_filter::linear,max_anisotropy(8));
// The land goes up by CARPET where the city's buildings end: from afar the low blocks merge into a surface
// that hides the foot of what stands behind. FAR_DEPTH_PUSH along the ray leaves the picture as it is and
// gives the city whatever both draw.
vertex FarSurface farGround(uint id [[vertex_id]],const device FarVertex* mesh [[buffer(0)]],
                            constant Globals& g [[buffer(1)]],constant FarPlace& f [[buffer(2)]]) {
    const FarVertex a=mesh[id];
    FarSurface v;
    v.point=a.point;
    const float share=smoothstep(f.centre.z,f.centre.w,distance(v.point.xz,f.centre.xy));
    v.point.y+=CARPET*share*(1.-smoothstep(FAR_seaFrom,FAR_seaFull,a.sea));
    v.normal=a.normal;v.uv=a.uv;v.sea=a.sea;
    float3 q=v.point-g.eye.xyz;
    q.y-=dot(q.xz,q.xz)*f.own.z;
    q*=FAR_DEPTH_PUSH;
    v.position=float4(dot(q,g.right.xyz)*g.right.w,dot(q,g.up.xyz)*g.forward.w,.082,dot(q,g.forward.xyz));
    return v;
}
// NearGround::covers: the city's own ground is drawn here.
bool ownGround(float2 p,constant FarPlace& f) {
    const float2 corner=floor((p-f.centre.xy)/f.own.x)*f.own.x;
    return length(corner)<=f.own.y;
}
fragment float4 farLand(FarSurface v [[stage_in]],constant Globals& g [[buffer(1)]],
                        constant FarPlace& f [[buffer(2)]],texture2d<float> photo [[texture(0)]]) {
    const float3 land=photo.sample(photoSampler,v.uv).rgb;
    if(ownGround(v.point.xz,f))discard_fragment();
    const float day=g.sun.w,dusk=g.sky.x,rain=g.up.w;
    const float sea=smoothstep(FAR_seaFrom,FAR_seaFull,v.sea);
    const float3 base=mix(land*photoGain,FAR_water,sea);
    const float3 ray=v.point-g.eye.xyz;
    const float3 view=-normalize(ray);
    const float3 n=normalize(mix(normalize(v.normal),float3(0,1,0),sea));
    const float3 sunlight=sunColor(dusk)*day*(1.-rain*.94);
    float3 col=base*(skylight(n.y,day,rain)+sunlight*saturate(dot(n,g.sun.xyz)));
    // The sea's gloss: the sky it faces, by Schlick's water, a rough sea never quite a mirror at the edge.
    const float grazing=pow(1.-saturate(view.y),5.);
    const float3 mirrored=airlight(reflect(-view,float3(0,1,0)),g);
    col+=sea*mirrored*(.02+.98*grazing)*(1.-FAR_waterRoughness);
    // The city's own light at night, over built-up land: not where the photo is green (parks, the palace,
    // riverbanks), in patches of a few hundred metres, brighter over bright blocks.
    const float greenness=land.g-max(land.r,land.b);
    const float builtUp=(1.-smoothstep(0.,GLOW_greenest,greenness))*(1.-sea);
    const float patches=noise(v.point.xz/FAR_TILE_M*GLOW_patchesPerTile)*GLOW_patchVary+GLOW_patchLeast;
    const float gain=dot(land,float3(.2126,.7152,.0722))>GLOW_brightLuma?GLOW_brightGain:GLOW_darkGain;
    col+=GLOW_tint*CITY_GLOW*glowGain*patches*gain*builtUp*(1.-day);
    return float4(max(hazed(col,ray,airlight(-view,g),g),float3(0)),1.);
}

// ---- The far skyline: src/world/facade.ts's farFacadeMaterial ----
// far::SkylineVertex in FarSkyline.hpp, field for field.
struct FarFacadeVertex {
    packed_float3 point, normal, tone;
    float layer, storey, code;
};
struct FarFacade {
    float4 position [[position]];
    float3 point, normal; // the building's place, without the Earth's curve
    // Flat as the building's seed comes of it: a ulp's wobble across the wall would draw its storeys and
    // panes again pixel by pixel (the city's windows floor theirs, windowLight).
    float3 tone [[flat]];
    float storey;
    float layer [[flat]], code [[flat]];
};
// The Mac's far windows take the city's own lit pane on average (paneMean) over their style's window share
// (the façade image's last level), as the Web's take its near façade's lamp (lampColour by USE_K_MEAN,
// USE_POWER, through FAR_WINDOWS.glass): the far skyline is the near town seen from afar on both. The
// city's walls go over to the same mean as their panes and openings shrink (windowReach), so the two meet
// at one level per pixel where the town hands over. Why not the Web's lamps under one scale: the Mac's
// near panes have no USE_POWER, so no one scale met the near walls for every use (0.30 for offices to 0.44
// for homes), and the 0.5 once taken lit the towers 1.6 times as bright as the walls before them
// (knowledge/far-skyline.md).
// As the far ground: the Earth's curve from the eye and FAR_DEPTH_PUSH along the ray, so a tower stands
// on the ground it is drawn over, and the city's own copy of a building wins wherever both are drawn.
vertex FarFacade farSkyline(uint id [[vertex_id]],const device FarFacadeVertex* mesh [[buffer(0)]],
                            constant Globals& g [[buffer(1)]],constant FarPlace& f [[buffer(2)]]) {
    const FarFacadeVertex a=mesh[id];
    FarFacade v;
    v.point=a.point;v.normal=a.normal;v.tone=a.tone;
    v.layer=a.layer;v.storey=a.storey;v.code=a.code;
    float3 q=v.point-g.eye.xyz;
    q.y-=dot(q.xz,q.xz)*f.own.z;
    q*=FAR_DEPTH_PUSH;
    v.position=float4(dot(q,g.right.xyz)*g.right.w,dot(q,g.up.xyz)*g.forward.w,.082,dot(q,g.forward.xyz));
    return v;
}
// No window images, no rooms, no rain: a wall is its style's average colour and window share (the façade
// image's last level), lit at night pane by pane and storey by storey by the hour's share for its use, the
// share itself once a storey is under a pixel; then the same haze as everything else.
fragment float4 farFacade(FarFacade v [[stage_in]],constant Globals& g [[buffer(1)]],
                          texture2d_array<float> images [[texture(0)]]) {
    const float day=g.sun.w,dusk=g.sky.x,rain=g.up.w;
    const float3 ray=v.point-g.eye.xyz;
    const float3 view=-normalize(ray);
    float3 n=normalize(v.normal);
    const bool wall=v.code>=0.;
    const float4 mean=images.sample(tileSampler,float2(.5),uint(v.layer),level(16.));
    const float3 albedo=wall?v.tone*mean.rgb:v.tone;
    const float share=wall?mean.a:0.;
    const float3 base=pow(max(albedo,float3(.001)),float3(2.2));
    const float3 sunlight=sunColor(dusk)*day*(1.-rain*.94);
    float3 col=base*(skylight(n.y,day,rain)+sunlight*saturate(dot(n,g.sun.xyz)));
    // The sky in the glass, as the city's windows take the city's reflection.
    const float f2=(1.-saturate(dot(n,view)))*(1.-saturate(dot(n,view)));
    col+=airlight(reflect(-view,n),g)*share*(.07+.75*f2*f2+.095);
    if(wall){
        const uint use=min(uint(v.code),3u);
        // The hour's share and whole-floor correlation for the use (windowRate).
        const float2 rate=float2(g.windows[use])*(1./255.);
        const float seed=buildingDraw(v.tone);
        const float most=buildingShare(v.tone,rate.x);
        const float pick=hash(float2(floor(v.storey)+.5,seed*313.));
        // Pane by pane while a pane is over a pixel, as the city's windows choose theirs (windowLight): the
        // correlated share of them follows the storey's draw, the rest their own. The near façade's panes
        // are a quarter of its image's width (TILE_W), along the wall as its uv runs (Geometry.cpp coords).
        // Why not the Web's storey for all of it: lit storeys ran edge to edge as white bands, brighter
        // than any street the near town lights pane by pane, and the seam between the two showed.
        float2 side=float2(n.z,-n.x);
        side*=rsqrt(max(dot(side,side),1e-6));
        const float across=dot(v.point.xz,side)/(FACADE_TILE_W*.25);
        const float2 pane=float2(floor(across),floor(v.storey))+seed*float2(173.,311.);
        const float choice=hash(pane.yx+6.27)<rate.y?pick:hash(pane);
        // Under a pixel a pane is its storey's share: the correlated part lit with the storey, the rest at
        // the building's share. Both average to `most`, so the far towers' level is the Web's.
        const float row=mix(most,step(pick,most),rate.y);
        const float paneUnder=smoothstep(WINDOWS_fadeFrom,WINDOWS_fadeTo,fwidth(across));
        const float under=smoothstep(WINDOWS_fadeFrom,WINDOWS_fadeTo,fwidth(v.storey));
        float on=mix(mix(step(choice,most),row,paneUnder),most,under);
        // A shop front's first storey takes the shops' share of the hour (Globals.controls.x), as near.
        const bool shopStorey=fract(v.code)>.25&&v.storey>=0.&&v.storey<1.&&under<.5;
        if(shopStorey)on=g.controls.x;
        // The city's windows' fall from day to night (windowLight), for the Web's uNight.
        col+=paneMean(use==1u)*share*on*(1.-day+dusk*.32);
    }
    return float4(max(hazed(col,ray,airlight(-view,g),g),float3(0)),1.);
}

// The post-processing passes' parameters (OpticsUniforms in Optics.hpp, field for field).
struct Optics {
    float4 knee; // threshold, threshold - knee, 2*knee, 1/(4*knee)
    float strength, cap, halfMax, scale;
    float4 blur;   // focus u, v (screen uv, top left), radial, swing (screen uv)
    float4 motion; // aspect, taps (0: no blur), sharp within, full from
    // The lens flare (lensFlare.ts) and the lamps' ghosts (bloom.ts).
    float4 sun;       // the sun's u, v (screen uv, top left), the probe's ring of taps in uv x, y
    float4 flare;     // in view (0 / 1), cap, the lamps' ghosts, the ring's taps
    float4 halo;      // radius, width, split, gain
    float4 burst;     // spikes, phase, sharpness, gain
    float4 fine;      // the fine spikes, phase, sharpness, share
    float4 reach;     // the starburst's core and reach, the hexagon's cos 30° and sin 30°
    float4 burstTint;
    float4 shape;     // a ghost soft from, rim from, centre, gain of a ghost of gain 1
    float4 isolation; // texels to the neighbours, ratio from, ratio full, fade towards the edges
    float4 ghostPlace[7]; // at, radius, gain, hexagon
    float4 ghostTint[7];
    float4 lampTaps[4];   // scale, tint
    float4 settle;        // the share of the way to this frame's reading, the strength drawn from, the exposure's floor
};
// The resolved alpha is 0 in the cabin, 0.5 on a tunnel's bore and 1 outside.
float interior(float alpha,constant Globals& g) {
    return g.shadowCenter.w>.5?1.:1.-smoothstep(0.,.27,abs(alpha-.5));
}
// What the resolve multiplies the frame by before the film curve, without the vignette: the
// eye's adaptation (the Web's sceneExposure). The night outside a tunnel is exposed brighter.
float exposureAt(float alpha,constant Globals& g) {
    return g.sky.y*(.91+.68*(1.-g.sun.w)*(1.-interior(alpha,g)));
}
// The street, without the cabin: the bloom neither starts on the instruments nor covers them.
float street(float alpha) {
    return smoothstep(.1,.4,alpha);
}
float brightest(float3 c) {
    return max(c.x,max(c.y,c.z));
}
// bloom.ts buildPrefilter: four bilinear taps over a 4x4 box of the frame, each thresholded on what
// the eye sees (exposed radiance, held below the cap, soft knee) and Karis-averaged against fireflies.
// The light let through is scaled to the Web's lamps (o.scale, Optics.cpp) before the Karis weight,
// so the weights see what the Web's do. Why not scale the exposure the threshold sees: a lamp far
// above the threshold brings c·(1 − T/E) whatever E is, so only dim windows would drop out.
fragment float4 bloomPrefilter(Screen v [[stage_in]],constant Globals& g [[buffer(1)]],
                               constant Optics& o [[buffer(2)]],texture2d<float> hdr [[texture(0)]]) {
    const float2 texel=1./float2(hdr.get_width(),hdr.get_height());
    float3 sum=0;
    float weights=0;
    #pragma clang loop unroll(full)
    for(int i=0;i<4;++i){
        const float2 offset=float2((i&1)?1.:-1.,(i&2)?1.:-1.);
        const float4 s=hdr.sample(screenSampler,v.uv+texel*offset);
        const float3 c=max(s.rgb,float3(0));
        const float exposure=exposureAt(s.a,g);
        const float bright=brightest(c*exposure);
        const float held=min(bright,o.cap);
        const float soft=min(max(held-o.knee.y,0.),o.knee.z);
        const float curve=max(soft*soft*o.knee.w,held-o.knee.x);
        const float3 contribution=c*(curve/max(bright,1e-4))*o.scale*street(s.a);
        const float w=1./(brightest(contribution*exposure)+1.);
        sum+=contribution*w;
        weights+=w;
    }
    return float4(sum/max(weights,1e-4),1);
}
// bloom.ts buildDown: the dual filter's downsample (centre and four diagonal taps of the larger level).
fragment float4 bloomDown(Screen v [[stage_in]],texture2d<float> source [[texture(0)]]) {
    const float2 t=1./float2(source.get_width(),source.get_height());
    float3 s=source.sample(screenSampler,v.uv).rgb*4.;
    s+=source.sample(screenSampler,v.uv+t*float2(-1,-1)).rgb+source.sample(screenSampler,v.uv+t*float2(1,1)).rgb;
    s+=source.sample(screenSampler,v.uv+t*float2(1,-1)).rgb+source.sample(screenSampler,v.uv+t*float2(-1,1)).rgb;
    return float4(s*.125,1);
}
// bloom.ts buildUp: the dual filter's upsample (four edge and four corner taps of the smaller level),
// blended additively onto the next larger one.
fragment float4 bloomUp(Screen v [[stage_in]],texture2d<float> source [[texture(0)]]) {
    const float2 t=1./float2(source.get_width(),source.get_height());
    float3 edges=source.sample(screenSampler,v.uv+t*float2(-2,0)).rgb+source.sample(screenSampler,v.uv+t*float2(2,0)).rgb;
    edges+=source.sample(screenSampler,v.uv+t*float2(0,-2)).rgb+source.sample(screenSampler,v.uv+t*float2(0,2)).rgb;
    float3 corners=source.sample(screenSampler,v.uv+t*float2(1,1)).rgb+source.sample(screenSampler,v.uv+t*float2(-1,-1)).rgb;
    corners+=source.sample(screenSampler,v.uv+t*float2(1,-1)).rgb+source.sample(screenSampler,v.uv+t*float2(-1,1)).rgb;
    return float4((edges+corners*2.)/12.,1);
}
// bloom.ts buildIsolate: the ghost level kept only where a light is a point, brighter than each of its
// four neighbours a few texels away by the ratio (ghostIsolation). After the chain's up passes, as the
// Web reads it: the level then holds its own blur and the levels below.
fragment float4 bloomIsolate(Screen v [[stage_in]],constant Optics& o [[buffer(2)]],
                             texture2d<float> source [[texture(0)]]) {
    const float2 t=o.isolation.x/float2(source.get_width(),source.get_height());
    const float3 light=source.sample(screenSampler,v.uv).rgb;
    const float neighbour=max(max(brightest(source.sample(screenSampler,v.uv+t*float2(1,0)).rgb),
                                  brightest(source.sample(screenSampler,v.uv+t*float2(-1,0)).rgb)),
                              max(brightest(source.sample(screenSampler,v.uv+t*float2(0,1)).rgb),
                                  brightest(source.sample(screenSampler,v.uv+t*float2(0,-1)).rgb)));
    const float ratio=brightest(light)/(neighbour+1e-4);
    return float4(light*smoothstep(o.isolation.y,o.isolation.z,ratio),1);
}
// The frame radiance (brightest channel) from which the sun's disc counts as seen, and fully. The
// Mac's own: its disc is sunDisc over the sky (about 18 at its core), where the Web's 30 / 300 are
// for a disc of ~6·10⁴. Above a high-beam headlamp (10.07), so no lamp on the street reads as the sun.
constant float discDim=.7*sunDisc,discBright=.94*sunDisc;
// lensFlare.ts buildReader, in the same frame: the share of the sun's disc seen, at its centre and a
// ring of taps over it, on the frame before the bloom. Why the disc's own brightness and not the Web's
// probe in the alpha: the alpha is the cabin's mask here. Clouds and rain darken the disc in the sky
// shader, and anything in front of the sun covers it, so both show in the reading. Why not an
// occlusion query or a read-back: either is a frame late, and a capture draws one frame.
// Settled as the Web settles its read-back (SETTLE_S): the alpha is the share of the way from the
// last frames' reading, which the pipeline's blend keeps (src·α + dst·(1 − α)), so a pole crossing
// the sun for a frame dims the flare instead of taking it away. Out of view it settles towards 0, as
// the Web's measured = 0. Why not the blend's constant colour: both encoders would have to set it, and
// the alpha carries the share with the frame's other parameters (OpticsUniforms) to both paths alike.
fragment float4 sunProbe(Screen v [[stage_in]],constant Optics& o [[buffer(2)]],
                         texture2d<float> hdr [[texture(0)]]) {
    if(o.flare.x<.5)return float4(0,0,0,o.settle.x);
    const int count=int(o.flare.w);
    float seen=0;
    for(int i=0;i<=count;++i){
        const float a=float(i-1)/float(count)*2.*M_PI_F;
        const float2 offset=i==0?float2(0):float2(cos(a),sin(a));
        const float2 at=o.sun.xy+o.sun.zw*offset;
        const bool inside=all(at>=0.)&&all(at<=1.);
        if(!inside)continue;
        const float4 c=hdr.sample(screenSampler,at);
        seen+=street(c.a)*smoothstep(discDim,discBright,brightest(max(c.rgb,float3(0))));
    }
    return float4(seen/float(count+1),0,0,o.settle.x);
}
// Distance to a regular hexagon's edge, 1 on it (p in its radii; flat sides top and bottom).
float hexDistance(float2 p,constant Optics& o) {
    const float2 q=abs(p);
    return max(q.x*o.reach.z+q.y*o.reach.w,q.y)/o.reach.z;
}
float haloRing(float r,float radius,float width) {
    const float d=(r-radius)/width;
    return exp(-d*d);
}
// lensFlare.ts build: the ghosts along the line from the sun through the centre, the halo round the
// sun and the starburst, in exposed radiance for a flare of strength 1. Picture coordinates in heights.
float3 sunFlare(float2 uv,constant Optics& o) {
    const float2 aspect=float2(o.motion.x,1.);
    const float2 p=(uv-.5)*aspect,s=(o.sun.xy-.5)*aspect;
    float3 flare=0;
    for(int i=0;i<7;++i){
        const float4 ghost=o.ghostPlace[i];
        const float2 q=(p-s*ghost.x)/ghost.y;
        const float d=ghost.w>.5?hexDistance(q,o):length(q);
        // A soft disc with a brighter rim, as a defocused aperture image. Why not smoothstep(1, soft, d)
        // as the Web writes it: MSL leaves smoothstep undefined for falling edges.
        const float disc=(1.-smoothstep(o.shape.x,1.,d))*(smoothstep(o.shape.y,1.,d)*(1.-o.shape.z)+o.shape.z);
        flare+=o.ghostTint[i].rgb*disc*ghost.z*o.shape.w;
    }
    const float2 toSun=p-s;
    const float r=length(toSun);
    // The halo: a thin ring round the sun, its colours split (red outside, blue inside).
    const float radius=o.halo.x,width=o.halo.y,split=o.halo.z;
    flare+=float3(haloRing(r,radius*(1.+split),width),haloRing(r,radius,width),
                  haloRing(r,radius*(1.-split),width))*o.halo.w;
    // The starburst: six long spikes and fainter ones between, falling off with distance.
    const float angle=atan2(toSun.y,toSun.x);
    const float spikes=pow(abs(cos(angle*o.burst.x+o.burst.y)),o.burst.z)+
                       pow(abs(cos(angle*o.fine.x+o.fine.y)),o.fine.z)*o.fine.w;
    const float falloff=o.reach.x/(r+o.reach.x)*exp(-r/o.reach.y);
    return flare+o.burstTint.rgb*spikes*falloff*o.burst.w;
}
// bloom.ts lampGhosts: the point-like lights of the ghost level mirrored and scaled through the centre,
// fainter towards the picture's edges and tinted as a lens coating tints its reflections.
float3 lampGhosts(float2 uv,constant Optics& o,texture2d<float> points) {
    float3 sum=0;
    for(int i=0;i<4;++i){
        const float4 tap=o.lampTaps[i];
        const float2 at=(uv-.5)/tap.x+.5;
        const float fade=pow(max(1.-distance(at,float2(.5))/M_SQRT1_2_F,0.),o.isolation.w);
        sum+=points.sample(screenSampler,at).rgb*tap.yzw*fade;
    }
    return sum;
}
// bloom.ts build and lensFlare.ts build in one pass: the street with the blurred light, the lamps'
// ghosts and the sun's flare added (it brightens, never darkens), held within half float, and none of
// it on the cabin (the Web draws the interior after these passes). Always drawn, so the resolve reads
// one texture whatever the setting. A texture is only read when it was drawn this frame: a stale or
// never-written one may hold NaN, and NaN * 0 is NaN. The flare is divided by the exposure the resolve
// will multiply it by, so it looks the same however the eye is adapted (lensFlare.ts tint).
fragment float4 compose(Screen v [[stage_in]],constant Globals& g [[buffer(1)]],constant Optics& o [[buffer(2)]],
                        texture2d<float> hdr [[texture(0)]],texture2d<float> bloom [[texture(1)]],
                        texture2d<float> points [[texture(2)]],texture2d<float> probe [[texture(3)]]) {
    const float4 base=hdr.read(uint2(v.position.xy));
    const float outside=street(base.a);
    float3 lit=base.rgb;
    if(o.strength>0.)lit+=bloom.sample(screenSampler,v.uv).rgb*o.strength*outside;
    if(o.flare.z>0.)lit+=lampGhosts(v.uv,o,points)*o.flare.z*outside;
    if(o.flare.x>.5){
        const float strength=saturate(probe.read(uint2(0)).r)*o.flare.y;
        if(strength>o.settle.y)lit+=sunFlare(v.uv,o)*sunTint*(strength/max(exposureAt(base.a,g),o.settle.z))*outside;
    }
    return float4(min(lit,float3(o.halfMax)),base.a);
}

float3 film(float3 x) {
    return saturate((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14));
}
// The windshield and wipers in world directions (GlassUniforms in Cabin.hpp): the corner relative
// to the eye, the glass's u and v axes and outward normal, its size and the blades. size.z is 1 on
// the frames that draw the water (driver's seat, rainGlass on, glass wet), the same on every pixel.
struct Windshield {
    float4 origin, axisU, axisV, normal, size, pivots, spans, angles;
};

// motionBlur.ts build: the street averaged along the line to the vanishing point (more the farther
// from it) and sideways with the view's turn, nearer taps weighted more. The frame is linear HDR, so a
// street lamp smears into a bright streak. Taps that land in the cabin are dropped and the rest
// renormalised: the Web smears the street before it draws the interior, which the Mac has in the
// same frame (alpha 0). A pixel of the cabin itself stays sharp, so the instruments and pillars do.
// The taps read mip level `lod` (an explicit level, so the windshield's film may call it on some
// pixels only): 0 for the street, the film's own level where the film shows it. `centre` is the
// sample at coord from that level.
float3 smeared(float2 coord,float4 centre,float lod,constant Optics& o,texture2d<float> hdr) {
    const float taps=o.motion.y;
    if(taps<1.||street(centre.a)<=0.)return centre.rgb;
    const float2 toFocus=o.blur.xy-coord;
    const float far=smoothstep(o.motion.z,o.motion.w,length(toFocus*float2(o.motion.x,1.)));
    const float2 step=(toFocus*o.blur.z*far+float2(o.blur.w,0.))/taps;
    float3 sum=centre.rgb*street(centre.a);
    float weights=street(centre.a);
    for(int i=1;i<int(taps);++i){
        const float4 s=hdr.sample(glossSampler,coord+step*float(i),level(lod));
        const float w=(1.-float(i)/taps)*street(s.a);
        sum+=s.rgb*w;
        weights+=w;
    }
    return sum/weights;
}
// ---- The windshield's water: src/game/rainGlass.ts's optics (makePaneMaterial, dropMaterial) ----
// N_WATER, CONTACT_DEG, MICRO_CELL, GLASS_W and GLASS_H are #defined before this source from the
// TypeScript (CabinRules.cmake's glassShaderPrefix).

// One drop as RainSim's packDrops leaves it: centre (m), drawn radius (m), tail stretch (>= 1) and
// the direction it runs (zero at rest).
struct DropInstance {
    float x,y,radius,stretch,dx,dy;
};
struct DropVarying {
    float4 position [[position]];
    float2 local;
    float2 dir [[flat]];
    float stretch [[flat]];
};
// One quad per drop into the glass-space texture, from its tail (stretch radii behind the centre)
// to its round front. Glass v up is the target's row 0 down, so the resolve samples it with the
// glass coordinates as they are.
vertex DropVarying glassDrop(uint id [[vertex_id]],uint instance [[instance_id]],
                             const device DropInstance* drops [[buffer(0)]]) {
    const DropInstance d=drops[instance];
    const float2 corner=float2((id&1)?1.:-1.,(id&2)?1.:-1.);
    const float2 heading=float2(d.dx,d.dy);
    const bool running=dot(heading,heading)>.25;
    const float2 dir=running?heading:float2(0,-1);
    const float2 side=float2(-dir.y,dir.x);
    const float2 local=float2(corner.x<0.?-d.stretch:1.,corner.y)*1.04;
    const float2 p=float2(d.x,d.y)+(dir*local.x+side*local.y)*d.radius;
    const float2 ndc=p/float2(GLASS_W,GLASS_H)*2.-1.;
    return {float4(ndc.x,-ndc.y,0,1),local,dir,d.stretch};
}
// RG: where in its (round) cap the point lies, in contact radii along the glass axes; A: coverage.
// Premultiplied, so overlapping edges blend instead of cutting each other.
fragment float4 glassDropCap(DropVarying v [[stage_in]]) {
    const bool tail=v.local.x<0.;
    const float2 q=float2(tail?v.local.x/v.stretch:v.local.x,v.local.y);
    const float rho2=dot(q,q);
    if(rho2>=1.)discard_fragment();
    const float2 g=v.dir*q.x+float2(-v.dir.y,v.dir.x)*q.y;
    const float alpha=1.-smoothstep(.8,1.,sqrt(rho2));
    return float4(g*alpha,0,alpha);
}
// Dave Hoskins' hash (three outputs in [0, 1) from a 2D point).
float3 hash32(float2 p) {
    float3 p3=fract(float3(p.x,p.y,p.x)*float3(.1031,.103,.0973));
    p3+=dot(p3,p3.yxz+33.33);
    return fract((p3.xxy+p3.yzz)*p3.zyx);
}
float noise1(float x) {
    const float i=floor(x),f=fract(x);
    return mix(hash32(float2(i,7)).x,hash32(float2(i+1.,7)).x,f*f*(3.-2.*f));
}
// A fine droplet at cell coordinate cp where the field says the glass is this wet: its position in
// the cap (contact radii) and coverage, premultiplied, its edge blurred over `blur` cells.
float3 microDrop(float2 cp,float wetness,float blur) {
    const float2 cell=floor(cp);
    const float3 h=hash32(cell);
    const float r=mix(.12,.32,h.y*h.y);
    const float2 centre=r+(1.-2.*r)*hash32(cell+17.).xy;
    const float2 q=(cp-cell-centre)/r;
    const float soft=clamp(blur/r,.15,.9);
    const float edge=(1.-smoothstep(1.-soft,1.+soft*.5,length(q)))/(1.+soft);
    return float3(q,1.)*(h.x<wetness?edge:0.);
}
// The blade's rubber wipes unevenly along its length, so its film lies in arcs round the pivot.
float streaks(float r,float seed) {
    return noise1(r*700.+seed)*.55+noise1(r*2300.+seed*3.1)*.3+noise1(r*160.+seed)*.15;
}
float2 filmTilt(float2 pm,float2 pivot,float2 span,float seed) {
    const float2 rel=pm-pivot;
    const float r=length(rel);
    const float inSpan=step(span.x,r)*step(r,span.y);
    const float slope=(streaks(r+1e-4,seed)-streaks(r-1e-4,seed))/2e-4;
    return rel/max(r,1e-3)*slope*inSpan;
}
// The view ray through a sessile drop (a spherical cap of contact radius 1 at the contact angle):
// in through the flat base at q going `entering`, out through the curved surface or, past the
// critical angle, reflected inside to try again. Returns the direction in the air (glass axes) and
// the transmitted share; zero when the ray ends up back in the glass and so in the cabin. Three
// bounces as straight-line code (select, no break), as the Web unrolls them.
float4 throughCap(float2 q,float3 entering) {
    const float contact=CONTACT_DEG*M_PI_F/180.;
    const float sinC=sin(contact),cotC=cos(contact)/sinC,invSin2=1./(sinC*sinC);
    const float n=N_WATER;
    const float3 o=float3(q,cotC);
    const float b=dot(o,entering);
    float3 d=entering;
    float3 p=o+d*(-b+sqrt(max(b*b-dot(o,o)+invSin2,0.)));
    float4 out=0;
    bool done=false;
    for(int k=0;k<3;++k){
        const float3 normal=p*sinC;
        const float cosI=dot(d,normal);
        const float sin2T=n*n*(1.-cosI*cosI);
        const bool leaves=!done&&sin2T<1.;
        const float cosT=sqrt(max(1.-sin2T,0.));
        const float fresnel=.98*pow(1.-cosT,5.)+.02;
        out=leaves?float4(d*n+normal*(cosT-n*cosI),1.-fresnel):out;
        done=done||leaves;
        const float3 reflected=d-normal*(2.*cosI);
        const float3 next=p+reflected*(-2.*dot(p,reflected));
        done=done||next.z<cotC;
        d=done?d:reflected;
        p=done?p:next;
    }
    return out;
}
// The share of a frame sample that shows the street: the resolved alpha is 0 in the cabin, 0.5 on a
// tunnel's bore and 1 elsewhere outside, averaged by the mip levels. Why not alpha >= .99 as the rest
// of the resolve tests: in a tunnel the drops would vanish over the road.
float streetShare(float alpha) {
    return saturate(alpha*2.);
}
// Where on screen (uv, origin top left) the point p, relative to the eye, lands.
float2 toScreen(float3 p,constant Globals& g) {
    const float depth=max(dot(p,g.forward.xyz),1e-4);
    const float2 ndc=float2(dot(p,g.right.xyz)*g.right.w,dot(p,g.up.xyz)*g.forward.w)/depth;
    return float2(ndc.x*.5+.5,-ndc.y*.5+.5);
}
// The water on the windshield over this pixel of `frame` (the street, cabin and bloom, linear HDR,
// with mipmaps): makePaneMaterial's shade(), with the glass found by the view ray instead of drawn
// as a mesh. Everything with a derivative or an implicit level is evaluated for every pixel before
// the result is chosen (the Web's rule for WGSL holds for MSL's dfdx in divergent flow too).
float3 rainGlass(float2 uv,float4 primary,constant Globals& g,constant Windshield& pane,constant Optics& o,
                 texture2d<float> frame,texture2d<float> caps,texture2d<float> field) {
    const float3 origin=pane.origin.xyz,axisU=pane.axisU.xyz,axisV=pane.axisV.xyz,normal=pane.normal.xyz;
    const float2 glass=pane.size.xy;
    const float2 xy=uv*float2(2,-2)+float2(-1,1);
    const float3 ray=g.forward.xyz+g.right.xyz*xy.x/g.right.w+g.up.xyz*xy.y/g.forward.w;
    const float facing=dot(normal,ray);
    const float3 offset=ray*(dot(normal,origin)/max(facing,.04))-origin;
    const float2 pm=float2(dot(offset,axisU),dot(offset,axisV));
    const float2 vUv=pm/glass;
    const bool onGlass=facing>.04&&all(vUv>=0.)&&all(vUv<=1.)&&streetShare(primary.a)>.99;
    // A 2x2 quad with no pixel on the glass (the cabin, the pillars) leaves as a whole, so the
    // derivatives below are still taken across whole quads. Why not leave per pixel: a lone pixel
    // leaving its quad would leave dfdx undefined for its neighbours on the glass.
    if(!quad_any(onGlass))return primary.rgb;
    // Glass texels around this pixel can be far apart near the plane's horizon; the ring stays on
    // the glass's scale there, as it does on the Web's mesh.
    const float2 du=dfdx(vUv)*1.6,dv=dfdy(vUv)*1.6;
    // Defocus: the eye is focused on the road, so the water blurs by a few pixels. Six taps on a ring
    // 1.6 px across plus the centre.
    float4 drop=caps.sample(screenSampler,vUv)*.25;
    for(int k=0;k<6;++k){
        const float a=float(k)*1.0472+.3;
        drop+=caps.sample(screenSampler,vUv+du*cos(a)+dv*sin(a))*.125;
    }
    const float2 wetField=field.sample(screenSampler,vUv).rg;
    const float2 cp=pm/MICRO_CELL;
    const float2 fw=fwidth(cp);
    const float3 micro=microDrop(cp,wetField.x,max(fw.x,fw.y)*1.2);
    // Simulated drops over the fine ones (premultiplied "over").
    const float3 water3=float3(drop.xy,drop.w)+micro*(1.-drop.w);
    const float wet=saturate(water3.z);
    const float2 q=wet>1e-3?water3.xy/water3.z:float2(0);
    // The view ray in glass axes, then into the water through the flat glass (the tangential part
    // shrinks by 1/n).
    const float3 view=normalize(ray);
    const float3 vt=float3(dot(view,axisU),dot(view,axisV),dot(view,normal));
    const float2 tw=vt.xy/N_WATER;
    const float3 inWater=float3(tw,sqrt(max(1.-dot(tw,tw),0.)));
    const float4 cap=throughCap(q,inWater);
    const bool isCabin=cap.w<=0.;
    // The blade's film: streaky arcs that tilt the view a little while it thins out.
    const float film=wetField.y;
    const float2 tilt=(filmTilt(pm,pane.pivots.xy,pane.spans.xy,0.)+filmTilt(pm,pane.pivots.zw,pane.spans.zw,41.))*
                      film*2.5e-5*step(.003,film);
    const float3 bent=mix(vt,cap.xyz,step(1e-3,wet));
    const float3 outT=float3(bent.xy+tilt*(N_WATER-1.),bent.z);
    const float3 dir=normalize(axisU*outT.x+axisV*outT.y+normal*outT.z);
    // Where the frame shows what lies along dir: the street is far compared with the drop's distance
    // from the eye, so the direction alone picks the pixel. Directions the frame shows as cabin are
    // pulled back to the edge of the glass, the nearest place it shows the outside.
    const float reach=dot(origin,normal)/max(dot(dir,normal),1e-3);
    const float3 through=dir*reach-origin;
    const float2 edge=clamp(float2(dot(through,axisU),dot(through,axisV))/glass,.015,.985);
    const float2 window=toScreen(origin+axisU*(edge.x*glass.x)+axisV*(edge.y*glass.y),g);
    const float2 uvR=isCabin&&wet>1e-3?uv:window;
    // A drop shows a wide view squeezed into a few pixels: the mip level averages it, two levels
    // short of the full footprint (three at night) so that lights stay points in it.
    const float glow=1.-g.sun.w;
    const float2 size=float2(frame.get_width(),frame.get_height());
    const float2 px=uvR*size;
    const float footprint=max(length(dfdx(px)),length(dfdy(px)));
    const float lod=clamp(log2(max(footprint,1.))-(glow+2.)*wet+film*1.5,0.,6.);
    const float3 base=primary.rgb;
    // The Web's copy of the frame has no cabin in it; this one does (one pass draws both), so a
    // sample is pulled toward the dark cabin by the share of it that is not street.
    const float3 cabin=frame.sample(glossSampler,float2(.5,.9),level(7.)).rgb*.6;
    const float4 behind=frame.sample(glossSampler,uvR,level(lod));
    const float3 seen=mix(cabin,behind.rgb,streetShare(behind.a));
    const float3 sky=frame.sample(glossSampler,toScreen(origin+axisU*(.5*glass.x)+axisV*(.92*glass.y),g),level(5.)).rgb;
    float3 water=isCabin?cabin:mix(cabin,seen,cap.w);
    // At night the lights around also light the whole drop a little, squeezed back into the range
    // the tuning was made in (the frame holds the lights' full radiance).
    const float4 around=frame.sample(glossSampler,uv,level(6.));
    const float3 hdrHalo=max(around.rgb,0.)*streetShare(around.a);
    const float3 halo=hdrHalo/(hdrHalo+1.);
    water+=max(halo-.1,0.)*1.2*glow*wet;
    // The film also scatters a little light: a faint haze over the smear.
    const float3 hdrSky=max(sky,0.);
    const float smear=film*.9;
    const float total=max(wet,smear);
    if(!onGlass||total<.002)return base;
    // The film shows the street almost 1:1 (a level and a half down), so it shows the motion blur
    // too, which the drops' minified images do not: blurred around where the film bends the view,
    // as the Web blurs the street before the glass refracts it. The taps keep the film's level: the
    // Web reads its blurred frame through the film's lod, so both soften it. Why not level 0 as the
    // street's own smear: the film then lost its softening whenever the blur was on, and its bent
    // streaks stood out as steps (sharper than at a standstill). Past every derivative, with explicit
    // levels only, so the branch may differ per pixel. Pulled toward the cabin as `seen` is, so a blur
    // of no length gives `seen` back.
    float3 filmView=seen;
    const bool blurred=o.motion.y>=1.&&smear*(1.-wet)>.002;
    if(blurred)filmView=mix(cabin,smeared(uvR,behind,lod,o,frame),streetShare(behind.a));
    const float3 hazed=mix(filmView,hdrSky/(hdrSky+1.),.08);
    return mix(mix(base,hazed,smear*(1.-wet)),water,wet);
}
fragment float4 resolve(Screen v [[stage_in]],constant Globals& g [[buffer(1)]],constant Optics& o [[buffer(2)]],
                        constant Windshield& pane [[buffer(3)]],
                        texture2d<float> hdr [[texture(0)]],texture2d<float> hud [[texture(1)]],
                        texture2d<float> caps [[texture(2)]],texture2d<float> field [[texture(3)]]) {
    const float2 uv=v.uv;
    float t=g.eye.w,rain=g.up.w;
    const float4 primary=hdr.sample(screenSampler,uv);
    float outside=smoothstep(.55,.995,primary.a);
    // The street smeared by the motion blur, then the windshield's water over it, the Web's order
    // (it blurs the street, then the glass refracts it). The drops sample lit's mipmaps unblurred:
    // minified into a drop, the smear would not show. The alpha stays the centre's, which the
    // exposure and the rain below read. A uniform branch: the water is drawn on the whole frame
    // or not at all.
    float3 col=smeared(uv,primary,0.,o,hdr);
    if(pane.size.z>.5)col=rainGlass(uv,float4(col,primary.a),g,pane,o,hdr,caps,field);
    const float nearbyRain=rain*(1.-abs(g.shadowCenter.w));
    if(nearbyRain>0.){
        float drops=0;
        for(int layer=0;layer<2;++layer){
            float2 q=(uv+float2(uv.y*.082,-t*(1.35+.55*layer)))*float2(330-135*layer,23-9*layer);
            float seed=hash(floor(q));
            float2 f=fract(q);
            drops+=step(.93,seed)*(1.-smoothstep(.02,.12,abs(f.x-.5)))*smoothstep(0.,.75,f.y);
        }
        col+=drops*nearbyRain*.12*outside;
    }
    const float2 c=uv-.5;
    col*=exposureAt(primary.a,g)*(1.-dot(c,c)*.32);
    float3 rgb=pow(film(col),float3(1./2.2));
    rgb+=float3(.003,.006,.012)+.003*(hash(uv*g.display.xy)-.5);
    const float4 ink=hud.sample(screenSampler,uv);
    return float4(ink.rgb+(1.-ink.a)*rgb,1);
}
