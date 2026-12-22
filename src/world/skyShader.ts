import {
  BackSide,
  BoxGeometry,
  Color,
  Mesh,
  Vector3,
  Vector4,
  NodeMaterial,
  type Node,
  type UniformNode,
} from "../gpu";
import {
  atan,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  If,
  Fn,
  length,
  max,
  min,
  mix,
  modelViewProjection,
  normalize,
  positionWorld,
  pow,
  select,
  smoothstep,
  step,
  time,
  uniform,
  vec2,
  vec3,
  vec4,
} from "../gpu/shader";
import { FOG_UNIFORMS, hazeTint } from "./atmosphere";
import { SkyView } from "./skyView";

/**
 * Tokyo's sky: the clear air's own light from the sky-view table (skyView.ts, physically based
 * scattering), with the sun's disc and the clouds adapted from SkyMesh (see
 * scripts/notices/sky-mit.txt), and what is specific to Tokyo:
 * - Night: the city's light scattered back by the air (light pollution), brightest at the horizon;
 *   under a cloud deck the whole sky glows and the cloud base is lit from below.
 * - A few stars, on clear nights only and well above the horizon's glow (above ~15°).
 * - Rain: an overcast deck (brighter overhead than at the horizon, as the CIE overcast sky, though
 *   only 2.2× where the CIE sky has 3×: the rain's haze fills the low sky) mottled by the sky's own
 *   cloud noise.
 * - The haze in front of what the table has not: the night's glow and the rain deck fade into the
 *   colour of the far city (atmosphere.ts), as the clear sky does by itself.
 * - For the environment map only: the ground and a ragged skyline (lit windows at night) below
 *   and just above the horizon, so car paint and glass reflect a city, not a sky all round.
 *
 * The blue hour and the afterglow are the table's: a sun below the horizon still lights the air
 * above Earth's shadow, and ozone takes the orange out of it.
 *
 * Stars and city glow belong behind the clouds. Compositing them in the sky
 * shader avoids a separate dome, and daytime branches skip the night effects.
 */
export type SkyLook = {
  /** The sun's disc (radiance), reddened by the air in front of it. */
  uSunDisc: UniformNode<"vec3", Vector3>;
  /** Sunlight on the clouds (what falls on a surface facing the sun up there). */
  uSunOnCloud: UniformNode<"vec3", Vector3>;
  /** City glow at the horizon (linear radiance; 0 by day). */
  uGlow: UniformNode<"color", Color>;
  uStars: UniformNode<"float", number>;
  /** rgb: the rain deck's zenith radiance; w: how overcast, 0–1. */
  uDeck: UniformNode<"vec4", Vector4>;
  /**
   * rgb: the ground's and the blocks' albedo-like tint (times the horizon's brightness); w: 1 draws
   * them (the environment map's sky only).
   */
  uGround: UniformNode<"vec4", Vector4>;
  /** What the sun lights of them, on top of the horizon's share (radiance). */
  uSunlit: UniformNode<"vec3", Vector3>;
  /** Strength of the haze before the night's glow and the rain deck, 0 in the environment map. */
  uHaze: UniformNode<"float", number>;
};

type F = Node<"float">;
type V2 = Node<"vec2">;
type V3 = Node<"vec3">;
type V4 = Node<"vec4">;

/** The brightest a sky pixel may be: the sun's disc (~6·10⁴) stays inside half float (65504). */
export const SKY_MAX = 60000;
/** A thick cloud's albedo over π: its radiance per unit of light falling on it. */
const CLOUD_WHITE = 0.22;

export function createSkyLook(): SkyLook {
  return {
    uSunDisc: uniform(new Vector3()),
    uSunOnCloud: uniform(new Vector3()),
    uGlow: uniform(new Color(0, 0, 0)),
    uStars: uniform(0),
    uDeck: uniform(new Vector4(0, 0, 0, 0)),
    uGround: uniform(new Vector4(0, 0, 0, 0)),
    uSunlit: uniform(new Vector3()),
    uHaze: uniform(0),
  };
}

// Sinless 3D hash (as the clouds' gradient()), for the stars and the skyline.
function skyHash3(q: V3): V3 {
  // Plain expressions, no toVar()/addAssign: these are also called while a material is built,
  // outside any Fn(), where an assignment has no stack to go to.
  const p0 = fract(q.mul(vec3(0.1031, 0.103, 0.0973)));
  const p = p0.add(dot(p0, p0.yxz.add(33.33)));
  return fract(p.xxy.add(p.yxx).mul(p.zyx));
}

// Gradient at a lattice corner; sinless hash so every GPU produces the same clouds (SkyMesh).
function gradient(i: V2): V2 {
  // Plain expressions, no toVar()/addAssign: these are also called while a material is built,
  // outside any Fn(), where an assignment has no stack to go to.
  const p0 = fract(vec3(i.x, i.y, i.x).mul(vec3(0.1031, 0.103, 0.0973)));
  const p = p0.add(dot(p0, p0.yzx.add(33.33)));
  return fract(p.xx.add(p.yz).mul(p.zy)).mul(2).sub(1);
}

// 2D gradient noise: isotropic lobes like Perlin at value-noise cost (SkyMesh), ~[−1, 1].
function noise(p: V2): F {
  const i = floor(p).toVar();
  const f = fract(p).toVar();
  const u = f
    .mul(f)
    .mul(f)
    .mul(f.mul(f.mul(6).sub(15)).add(10));
  const a = dot(gradient(i), f);
  const b = dot(gradient(i.add(vec2(1, 0))), f.sub(vec2(1, 0)));
  const c = dot(gradient(i.add(vec2(0, 1))), f.sub(vec2(0, 1)));
  const d = dot(gradient(i.add(vec2(1, 1))), f.sub(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y).mul(1.6);
}

// fbm; per-octave drift makes clouds billow instead of scrolling as a rigid stamp (SkyMesh). How:
// the four octaves unrolled at build time.
function fbm(position: V2, drift: F): F {
  let p: V2 = position;
  let result: F = float(0);
  let amplitude = 1;
  for (let o = 0; o < 4; o++) {
    result = result.add(noise(p).mul(amplitude));
    amplitude *= 0.5;
    p = p.mul(2).add(drift);
  }
  return result;
}

/**
 * The sky dome (a box around the camera; Environment moves it with the camera). The clouds' uniforms
 * have SkyMesh's names; `look` holds the rest (Environment.update sets them from skyLight.ts and
 * airModel.ts every frame). The clear sky and the sun's place are the `view`'s, which the game's sky
 * and the environment map's share.
 */
export class TokyoSky extends Mesh<BoxGeometry, NodeMaterial> {
  readonly cloudScale = uniform(0.0002);
  readonly cloudSpeed = uniform(0.00002);
  readonly cloudCoverage = uniform(0.4);
  readonly cloudDensity = uniform(0.4);
  readonly cloudElevation = uniform(0.5);
  readonly showSunDisc = uniform(1);
  readonly look = createSkyLook();

  constructor(readonly view = new SkyView()) {
    super(new BoxGeometry(1, 1, 1), new NodeMaterial());
    const material = this.material;
    material.name = "tokyo-sky";
    material.side = BackSide;
    material.depthWrite = false;
    // The sky's haze is its own (it has no depth for the fog to integrate).
    material.fog = false;
    // The far plane in reversed Z is zero.
    const clip = modelViewProjection as unknown as V4;
    material.vertexNode = vec4(clip.x, clip.y, 0, clip.w);
    material.colorNode = this.buildColour();
  }

  private buildColour(): V4 {
    const look = this.look;
    return Fn(() => {
      const direction = normalize(positionWorld.sub(cameraPosition)).toVar();
      const air = this.view.at(direction).toVar();
      const zenith = this.view.at(vec3(0, 1, 0)).rgb;
      const cosTheta = dot(direction, this.view.sun).toVar();
      const sundisc = clamp(cosTheta.sub(0.9999566769464484).mul(50000), 0, 1).mul(this.showSunDisc);
      const sundiscColor = look.uSunDisc.mul(sundisc).toVar();
      const texColor = air.rgb.add(sundiscColor).toVar();

      // Behind the clouds (they composite over what is added here).
      const skyUp = max(direction.y, 0).toVar();
      texColor.addAssign(look.uGlow.mul(exp(skyUp.mul(-6)).mul(0.78).add(0.22)));
      If(look.uStars.greaterThan(0), () => {
        // A hash on a 240-cell grid over the sphere: about one cell in 3,300 holds a star.
        const starCell = floor(direction.mul(240));
        const starRnd = skyHash3(starCell);
        const starAt = normalize(starCell.add(0.25).add(starRnd.yzx.mul(0.5)).div(240));
        const starD = length(direction.sub(starAt)).mul(240);
        const star = smoothstep(0, 0.55, starD).oneMinus().mul(starRnd.y.mul(starRnd.y).mul(0.75).add(0.25));
        const isStar = step(0.9997, starRnd.x).mul(step(0.25, direction.y));
        const high = smoothstep(0.25, 0.5, direction.y);
        texColor.addAssign(vec3(0.95, 0.97, 1).mul(star.mul(isStar).mul(look.uStars).mul(0.14).mul(high)));
      });

      // Clouds (SkyMesh), the cloud base lit by the city.
      If(direction.y.greaterThan(0).and(this.cloudCoverage.greaterThan(0)), () => {
        // Project to the cloud plane (higher elevation = clouds appear lower/closer).
        const elevation = mix(1, 0.1, this.cloudElevation);
        const cloudUV = direction.xz
          .div(direction.y.mul(elevation))
          .mul(this.cloudScale)
          .add(time.mul(this.cloudSpeed))
          .toVar();
        const evolve = time.mul(this.cloudSpeed).mul(300);
        const cloudNoise = clamp(fbm(cloudUV.mul(1000), evolve).mul(0.7).add(0.5), 0, 1).toVar();
        // Large-scale coverage variation: clear gaps next to dense banks.
        const region = noise(cloudUV.mul(300)).mul(0.37).add(0.5);
        const cov = clamp(this.cloudCoverage.add(region.sub(0.5).mul(0.6)), 0, 1);
        const threshold = cov.oneMinus().toVar();
        const cloudMask = smoothstep(threshold, threshold.add(0.3), cloudNoise).toVar();
        const horizonFade = smoothstep(0, this.cloudElevation.mul(0.06).add(0.03), direction.y);
        cloudMask.mulAssign(horizonFade);
        // Lit by the sun at the clouds' own height, and by the sky above them.
        const sunColor = look.uSunOnCloud.mul(CLOUD_WHITE).toVar();
        // Beer-powder self-shadow from the sampled density.
        const depth = max(0, cloudNoise.sub(threshold)).toVar();
        const beer = exp(depth.mul(-4)).toVar();
        const powder = beer.mul(beer).oneMinus();
        const shade = mix(0.45, 1, clamp(beer.mul(powder).mul(2.6), 0, 1)).toVar();
        // Henyey-Greenstein forward lobe (g = 0.7): silver lining on rims toward the sun.
        const silver = clamp(float(0.51).div(pow(float(1.49).sub(cosTheta.mul(1.4)), 1.5)), 0, 3);
        const edge = cloudMask.mul(cloudMask.oneMinus()).mul(4);
        const cloudColor = zenith.add(sunColor.mul(shade)).toVar();
        cloudColor.addAssign(sunColor.mul(silver).mul(edge).mul(0.6));
        // The cloud base reflects the city's light down.
        cloudColor.addAssign(look.uGlow.mul(shade).mul(0.9));
        // Opacity by Beer's law; the sun's disc and glow hide behind opaque cloud.
        const alpha = exp(depth.mul(this.cloudDensity).mul(-12)).oneMinus().mul(horizonFade).toVar();
        texColor.subAssign(sundiscColor.mul(alpha));
        // Composite through the atmosphere so distant clouds dissolve into haze.
        const cloudAerial = mix(texColor, cloudColor, air.w);
        texColor.assign(mix(texColor, cloudAerial, alpha));
      });

      // In front of the clouds: the rain deck.
      If(look.uDeck.w.greaterThan(0), () => {
        const deckUV = direction.xz
          .div(skyUp.add(0.12))
          .mul(this.cloudScale.mul(500))
          .add(time.mul(this.cloudSpeed).mul(30));
        const deckNoise = clamp(fbm(deckUV, time.mul(this.cloudSpeed).mul(60)).mul(0.5).add(0.5), 0, 1);
        const deck = look.uDeck.xyz
          .mul(skyUp.mul(1.2).add(1))
          .div(2.2)
          .mul(mix(0.78, 1.12, deckNoise))
          .add(look.uGlow.mul(0.75).mul(mix(0.85, 1.15, deckNoise)));
        texColor.assign(mix(texColor, deck, look.uDeck.w));
      });

      // The environment map's ground and skyline.
      If(look.uGround.w.greaterThan(0.5), () => {
        // Held below 16: the glow around the (hidden) sun would be smeared into fireflies by the
        // rough mips; the sun's highlight is the DirectionalLight's.
        texColor.assign(min(texColor, vec3(16)));
        const skyLuma = dot(texColor, vec3(0.2126, 0.7152, 0.0722)).toVar();
        // The city under and just above the horizon, lit as the horizon is (texColor below it is
        // the horizon's): the ground, and blocks of 3–8° all round (sin of elevation), windows lit
        // at night.
        const skyAz = atan(direction.z, direction.x);
        const blockRnd = skyHash3(vec3(floor(skyAz.mul(18)), 7, 3));
        const skyline = blockRnd.x.mul(0.09).add(0.05);
        const windowRnd = skyHash3(vec3(floor(skyAz.mul(260)), floor(direction.y.mul(260)), 11));
        const ground = look.uGround.xyz.mul(skyLuma).add(look.uSunlit);
        const facade = ground
          .mul(mix(1.3, 2, blockRnd.y))
          .add(look.uGlow.mul(6).mul(step(0.82, windowRnd.x)));
        const city = mix(facade, texColor, skyUp.mul(0.35).div(skyline).add(0.25));
        const below = mix(ground, texColor, exp(direction.y.mul(30)).mul(0.4));
        const above = mix(texColor, city, step(direction.y, skyline));
        texColor.assign(select(direction.y.lessThan(0), below, above));
      });

      // The haze in front of the glow and the deck: the optical depth of σ₀·exp(−h/H) up a ray at this
      // elevation, σ₀·H / sin(elevation), and the fog's colour (atmosphere.ts).
      If(look.uHaze.greaterThan(0), () => {
        const { haze, atmo } = FOG_UNIFORMS;
        const tau = haze.y.mul(atmo.y).div(max(direction.y, 0.02)).mul(look.uHaze);
        texColor.assign(mix(texColor, hazeTint(direction), exp(tau.negate()).oneMinus()));
      });
      return vec4(clamp(texColor, 0, SKY_MAX), 1);
    })();
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
