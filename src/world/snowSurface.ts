import type { Node } from "../gpu";
import {
  abs,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  floor,
  fract,
  Fn,
  fwidth,
  length,
  materialColor,
  materialRoughness,
  max,
  min,
  mix,
  normalize,
  normalView,
  normalWorldGeometry,
  positionView,
  positionWorld,
  property,
  renderGroup,
  select,
  sign,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { valueNoise, hash12 } from "../render/shaderMath";
import { DATUM, ELEVATION_SPAN, trackMap, trackOrigin } from "./snowTracks";
import type { StreetBase, SurfaceKind } from "./streetLights";

export const snowCover = uniform(0).setGroup(renderGroup);
const materialState = property("vec4", "winterState");
const tracks = texture(trackMap);
type F = Node<"float">;

/** The projection comes from the driving graph. Area triangles, paint and ribbons must see the same ruts. */
function compression(kind: SurfaceKind, street: Node<"vec4"> | undefined, drift: F) {
  const p = positionWorld;
  const uv = p.xz.sub(trackOrigin.xy).mul(trackOrigin.z);
  const edge = max(abs(uv.x.sub(0.5)), abs(uv.y.sub(0.5)));
  const valid = smoothstep(0.42, 0.5, edge).oneMinus().mul(trackOrigin.w);
  const wheel = tracks.sample(uv).level(float(0));
  const level = wheel.a.div(max(0.01, wheel.b)).mul(ELEVATION_SPAN).sub(DATUM);
  const live = wheel.b.mul(smoothstep(1.4, 2.5, abs(p.y.sub(level))).oneMinus()).mul(valid);
  // Small steering corrections and splashes vary across a wheel path. Keep new tracks locked to the hubs.
  const warp = vec2(drift, valueNoise(p.xz.mul(0.235).add(47)))
    .sub(0.5)
    .mul(0.62);
  const rough = vec2(valueNoise(p.xz.mul(2.2)), valueNoise(p.xz.mul(1.95).add(17)))
    .sub(0.5)
    .mul(0.15);
  const laneMap = tracks.sample(uv.add(warp.add(rough).mul(trackOrigin.z))).level(float(0));
  const lane = kind === "porous" ? laneMap.g : laneMap.r;
  let distant = float(0);
  let shoulder = float(0);
  if (street) {
    const width = max(street.z, 1);
    const side = abs(fract(street.x.sub(street.w).div(width)).sub(0.5)).mul(width);
    const hasLanes = street.y.greaterThan(0.5);
    distant = select(
      hasLanes,
      smoothstep(0.06, 0.46, abs(side.sub(0.82)))
        .oneMinus()
        .mul(0.74),
      float(0),
    );
    shoulder = select(hasLanes, smoothstep(0.1, 1.15, street.y.sub(abs(street.x))).oneMinus(), float(0));
  }
  const road = kind === "asphalt" || kind === "paint" || kind === "porous";
  const worn = road ? mix(distant, lane, valid) : float(0);
  const imprint = max(worn.mul(valueNoise(p.xz.mul(0.11)).mul(0.77).add(0.51)), live);
  return { imprint, shoulder };
}

/** Surface gradient from the local height of the pack (metres), including displaced ridges at both tyres. */
function sculpt(n: Node<"vec3">, height: F) {
  const u = dFdx(positionView),
    v = dFdy(positionView);
  const r = cross(v, n),
    s = cross(n, u);
  const det = dot(u, r);
  const gradient = r
    .mul(dFdx(height))
    .add(s.mul(dFdy(height)))
    .mul(sign(det).div(max(abs(det), 0.000001)));
  return normalize(n.sub(gradient.div(max(1, length(gradient).mul(2.2)))));
}

export function snowNodes(
  kind: SurfaceKind,
  street: Node<"vec4"> | undefined,
  base: StreetBase,
  film: F,
  puddle: F,
) {
  const colorNode = Fn(() => {
    const p = positionWorld.xz;
    const texel = max(fwidth(p.x), fwidth(p.y));
    const near = smoothstep(0.02, 0.25, texel).oneMinus();
    const coarse = valueNoise(p.mul(0.29));
    const crust = valueNoise(p.mul(2.45).add(19));
    const chips = valueNoise(p.mul(13.7)).sub(0.5).mul(near);
    const grain = hash12(floor(p.mul(72)))
      .sub(0.5)
      .mul(smoothstep(0.008, 0.052, texel).oneMinus());
    const up = smoothstep(0.58, 0.94, normalWorldGeometry.y);
    const amount = snowCover.mul(up).mul(base.exposure ?? 1);
    const { imprint, shoulder } = compression(kind, street, coarse);
    const drift = coarse.sub(0.5).mul(0.46).add(crust.sub(0.5).mul(0.34)).add(chips.mul(0.32));
    const ridge = smoothstep(0.015, 0.18, imprint).mul(smoothstep(0.18, 0.39, imprint).oneMinus());
    const bank = shoulder.mul(0.57).add(ridge.mul(0.12));
    const road = kind === "asphalt" || kind === "paint" || kind === "porous";
    const bed = road ? 0.675 : 0.93;
    const depth = amount.mul(drift.add(bed).add(bank).sub(imprint.mul(0.95)));
    // Fresh snow has high diffuse return. Pressure exposes dark, smooth, waterlogged slush in the grooves.
    const snow = smoothstep(-0.24, 0.43, depth).mul(smoothstep(0, 0.26, amount));
    const slush = smoothstep(0.06, 0.61, imprint.sub(drift)).mul(amount);
    const moist = max(slush, snow.oneMinus().mul(amount).mul(0.63));
    const clean = smoothstep(0.22, 0.85, depth);
    const albedo = base.color ?? materialColor;
    const ice = mix(vec3(0.245, 0.261, 0.282), vec3(0.79, 0.851, 0.928), clean);
    const dust = crust.mul(0.11).add(coarse.mul(0.09)).add(chips.mul(0.1)).add(grain.mul(0.16)).add(0.86);
    const packed = ice.mul(dust).mul(vec3(1, 1, 1).sub(vec3(0.08, 0.115, 0.165).mul(ridge)));
    const substrate = albedo.rgb.mul(moist.mul(-0.53).add(1));
    const h = max(0, depth).mul(0.062).add(grain.mul(0.002)).mul(snow);
    const matte = mix(0.39, 0.9, clean);
    film.assign(moist);
    puddle.assign(smoothstep(0.66, 0.98, moist.mul(crust.mul(0.5).add(0.65))).mul(0.5));
    materialState.assign(vec4(snow, matte, h, moist));
    return vec4(mix(substrate, packed, snow), albedo.a);
  })();
  const raw = base.roughness ?? materialRoughness;
  const glaze = mix(raw, min(raw, 0.165), materialState.w);
  const roughnessNode = mix(glaze, materialState.y, materialState.x);
  const normalNode = Fn(() => {
    const n = normalize(
      mix(base.normal ?? normalView, normalView, max(materialState.x, materialState.w.mul(0.66))),
    );
    return sculpt(n, materialState.z);
  }, "vec3")();
  return { colorNode, roughnessNode, normalNode };
}

/** Snow on lots and planted ground meets the kerb, but keeps some of the substrate visible. */
export function groundSnow(colour: Node<"vec3">, soft: F) {
  const p = positionWorld.xz;
  const mottling = valueNoise(p.mul(0.42))
    .mul(0.17)
    .add(valueNoise(p.mul(3.1)).mul(0.09));
  const drift = vec3(0.68, 0.743, 0.81).mul(mottling.add(0.82));
  const flat = smoothstep(0.42, 0.96, normalWorldGeometry.y);
  const cover = clamp(snowCover.mul(flat).mul(soft.mul(0.11).add(0.81)), 0, 1);
  return mix(colour, drift, cover);
}
