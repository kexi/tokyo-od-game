import { BufferAttribute, type BufferGeometry } from "../gpu";
import { housingLayout, PUSH_BUTTON_BOX, SIGNAL_HEADS } from "../signals/heads";
import { MEMBER_SIZES } from "../signs/mountAssumptions";
import { CROSSING_GEAR } from "./levelCrossingAssumptions";
import { ROOFTOP_PARTS } from "./rooftopSpec";
import { Fittings } from "./streetFittings";
import { POLE_SPEC } from "./utilityPoleSpec";

// Sample centres in post_parts.jpg (scripts/textures/post_cells.py). Names also select the rust mask.
const CENTRES = {
  WornIron: [832, 1624],
  WornSteel: [1280, 256],
  WornBlack: [928, 728],
  WornPaint: [1792, 256],
} satisfies Record<string, [number, number]>;
type Metalwork = Fittings<keyof typeof CENTRES>;
const SIDES = [-1, 1];
const mount = MEMBER_SIZES.value;

/** Artistic estimates for the fittings in each model's local frame. The road-facing side is +Z. */
const shapes: Record<string, (m: Metalwork) => void> = {
  // These members stretch with the original sign. Leave the printed face at z = 0 unobstructed.
  SignRail(m) {
    for (const s of SIDES) m.rod("WornIron", [s * 0.36, 0, -0.014], [s * 0.36, 0, -0.021], 0.009);
  },
  SignBand(m) {
    for (const s of SIDES) m.rod("WornSteel", [s * 0.046, 0, -0.038], [s * 0.05, 0, -0.038], 0.011, 8);
  },
  SignalBand(m) {
    for (const s of SIDES) m.rod("WornSteel", [s * 0.156, 0, -0.191], [s * 0.156, 0, -0.2], 0.012);
  },
  SignPostUnit(m) {
    m.rod("WornIron", [0, 0, 0], [0, 0.015, 0], mount.postRadius + 0.005, 10);
  },
  SignPostCap(m) {
    m.rod("WornSteel", [0, 0, 0], [0, 0.006, 0], mount.postRadius + 0.0025, 10);
  },
  BarrierBracket(m) {
    m.rod("WornIron", [0, 0.128, 0], [0, 0.151, 0], mount.postRadius + 0.013, 10);
    for (const s of SIDES) m.rod("WornSteel", [s * 0.04, 0.14, 0], [s * 0.054, 0.14, 0], 0.009);
  },
  GirderHanger(m) {
    for (const y of [-0.34, 0.34]) {
      m.box("WornIron", [0, y, 0.044], [0.081, 0.027, 0.012]);
      m.box("WornSteel", [0, y, 0.052], [0.013, 0.013, 0.007]);
    }
  },
  GuideBoard(m) {
    // Folded edge and keeper straps over the two open channels. Leave the stand-off to the arm.
    for (const s of SIDES) {
      m.box("WornSteel", [s * 0.497, 0, -0.009], [0.005, 0.992, 0.014]);
      m.box("WornSteel", [0, s * 0.497, -0.009], [0.989, 0.005, 0.014]);
    }
    for (const x of [-0.25, 0.25])
      for (const y of [-0.155, 0.155]) {
        m.box("WornIron", [x, y, -0.034], [0.082, 0.031, 0.006]);
        for (const s of SIDES) m.box("WornSteel", [x + s * 0.027, y, -0.039], [0.009, 0.012, 0.007]);
      }
  },
  GuidePole(m) {
    // Frame and gasket around the inspection hatch whose front and screws are on the pole.
    const z = mount.guidePoleRadius;
    m.box("WornIron", [0, 0.75, z - 0.008], [0.118, 0.178, 0.017]);
    for (const s of SIDES) {
      m.box("WornSteel", [s * 0.058, 0.75, z], [0.009, 0.186, 0.014]);
      m.box("WornSteel", [0, 0.75 + s * 0.089, z], [0.11, 0.008, 0.014]);
    }
    m.rod("WornIron", [0, 0.032, 0], [0, 0.058, 0], z + 0.015, 14);
  },
  GuideArm(m) {
    for (const x of [0.107, 0.975])
      m.rod("WornSteel", [x, 0, 0], [x + 0.017, 0, 0], mount.guideArmRadius + 0.006, 12);
  },
  GuideFlange(m) {
    const r = mount.guidePoleRadius;
    for (const s of SIDES)
      for (const t of SIDES) {
        const y = s * 0.1,
          z = t * 0.09;
        m.rod("WornSteel", [r + 0.086, y, z], [r + 0.098, y, z], 0.021);
        const band = t * (r + 0.05);
        m.rod("WornIron", [-0.013, s * 0.065, band], [-0.024, s * 0.065, band], 0.018);
      }
  },
  GuidePost(m) {
    m.rod("WornIron", [0, 0, 0], [0, 0.015, 0], mount.guidePostRadius + 0.012, 12);
    m.rod("WornSteel", [0, 0.988, 0], [0, 0.998, 0], mount.guidePostRadius + 0.004, 10);
  },
  GantryLeg(m) {
    // The leg is a metre high before scaling. Keep the access plate clear of the foot ribs.
    const z = mount.gantryLegRadius;
    m.box("WornIron", [0, 0.128, z], [0.137, 0.036, 0.034]);
    m.box("WornSteel", [0, 0.128, z + 0.019], [0.119, 0.033, 0.007]);
    for (const y of [0.115, 0.141]) m.box("WornIron", [0, y, z + 0.024], [0.018, 0.003, 0.006]);
  },
  GantryFoot(m) {
    for (const x of [-0.27, 0.27])
      for (const z of [-0.27, 0.27]) m.rod("WornSteel", [x, 0.069, z], [x, 0.09, z], 0.027);
  },
  GantryTruss(m) {
    const axis = mount.trussDepth / 2 - 0.05715;
    for (const y of [-axis, axis])
      for (const z of [-axis, axis]) m.rod("WornIron", [0.073, y, z], [0.104, y, z], 0.067, 10);
  },
  // The roof parts' local frames are those of rooftop_parts.glb. Their Far meshes stay unaltered.
  [ROOFTOP_PARTS.stair.node](m) {
    for (const y of [0.3, 1.25, 2.22]) {
      m.rod("WornSteel", [0.72, y - 0.016, 1.61], [0.72, y + 0.016, 1.61], 0.044, 8);
      m.box("WornIron", [0.72, y, 1.574], [0.116, 0.044, 0.026]);
    }
    // A hood and louvres on the rear wall.
    m.box("WornBlack", [0, 1.9, -1.614], [0.51, 0.34, 0.012]);
    for (let k = 0; k < 4; k++)
      m.box("WornSteel", [0, 1.785 + k * 0.083, -1.641], [0.54, 0.013, 0.087], -0.52);
  },
  [ROOFTOP_PARTS.machine.node](m) {
    for (const y of [2.95, 3.86])
      for (const z of [-1.1, -0.7]) m.box("WornIron", [0.51, y, z], [0.097, 0.052, 0.052]);
    m.rod("WornSteel", [2.43, 0, 1.986], [2.43, 2.56, 1.986], 0.024);
    for (const y of [0.3, 0.95, 1.81, 2.42]) m.box("WornIron", [2.43, y, 1.981], [0.084, 0.025, 0.071]);
    m.box("WornSteel", [2.43, 1.53, 2.022], [0.37, 0.021, 0.159], 0.14);
    m.box("WornBlack", [2.53, 1.28, 2.063], [0.035, 0.093, 0.018]);
  },
  [ROOFTOP_PARTS.tank.node](m) {
    for (const z of [-0.67, 0.67])
      for (const s of SIDES) m.rod("WornIron", [0, 0.08, z], [s * 0.92, 0.54, z], 0.027, 4);
    for (const x of [-0.75, -0.35])
      for (const y of [0.64, 1.44, 2.23]) m.box("WornSteel", [x, y, 0.779], [0.064, 0.044, 0.105]);
  },
  [ROOFTOP_PARTS.cubicle.node](m) {
    // Recessed meter glass inside raised bezels on both service sides.
    for (const s of SIDES)
      for (const k of [-1.5, -0.5, 0.5, 1.5]) {
        const x = k * 0.77;
        m.box("WornSteel", [x, 1.66, s * 0.797], [0.188, 0.123, 0.021]);
        m.box("WornBlack", [x, 1.66, s * 0.808], [0.154, 0.089, 0.006]);
      }
  },
  [ROOFTOP_PARTS.acLarge.node](m) {
    for (const x of [-1.3, 0, 1.3]) {
      m.rod("WornSteel", [x, 1.786, 0], [x, 1.842, 0], 0.062, 8);
      for (const s of SIDES) m.box("WornIron", [x + s * 0.41, 0.33, s * 0.406], [0.053, 0.098, 0.018]);
    }
  },
  [ROOFTOP_PARTS.acSmall.node](m) {
    for (const x of [-0.525, 0.525]) {
      for (const y of [0.507, 1.133]) m.rod("WornSteel", [x - 0.08, y, 0.132], [x - 0.08, y, 0.19], 0.049);
      for (const y of [0.37, 0.82, 1.27]) m.box("WornSteel", [x, y, -0.201], [0.926, 0.024, 0.017]);
    }
  },
  [ROOFTOP_PARTS.cooling.node](m) {
    for (const s of SIDES)
      for (const z of [-0.52, 0.52]) m.box("WornSteel", [s * 1.472, 1.61, z], [0.029, 1.52, 0.052]);
    for (const x of [-1.08, -0.72])
      for (const y of [0.52, 1.55, 2.44]) m.box("WornIron", [x, y, 1.157], [0.06, 0.04, 0.072]);
  },
  [ROOFTOP_PARTS.billboard.node](m) {
    // Guard the back of the maintenance walk.
    for (const x of [-2.84, -1.475, 0, 1.475, 2.84])
      m.box("WornSteel", [x, 2.07, -0.328], [0.038, 0.95, 0.038]);
    for (const y of [2.03, 2.54]) m.box("WornIron", [0, y, -0.328], [5.72, 0.036, 0.036]);
  },
  [ROOFTOP_PARTS.rail.node](m) {
    m.box("WornSteel", [0, 0.045, 0], [0.079, 0.072, 0.074]);
  },
  [ROOFTOP_PARTS.parapet.node](m) {
    m.box("WornIron", [0, 0.4, 0], [0.998, 0.024, 0.17]);
  },
  // Only the close pole uses these nodes. PoleFar is a single unadorned mesh.
  PoleBody(m) {
    // Clips around the earthing conduit, behind the shaft and its posters.
    for (const y of [0.22, 1.22, 2.37]) {
      const { radiusGround, radiusTop, height } = POLE_SPEC;
      const radius = radiusGround + (radiusTop - radiusGround) * (y / height);
      m.box("WornSteel", [0, y, -radius - 0.013], [0.055, 0.024, 0.037]);
      m.box("WornIron", [0, y, -radius - 0.031], [0.014, 0.013, 0.008]);
    }
  },
  PoleBand(m) {
    const { radiusGround, radiusTop, height, band } = POLE_SPEC;
    for (const y of [band.from + 0.027, band.to - 0.027]) {
      const r = radiusGround + (radiusTop - radiusGround) * (y / height) + band.pad;
      m.box("WornIron", [r, y, 0], [0.009, 0.034, 0.056]);
      m.rod("WornSteel", [r, y, 0], [r + 0.009, y, 0], 0.008);
    }
  },
  PoleInsulators(m) {
    const { high, low } = POLE_SPEC;
    const seat = high.armY + 0.039;
    for (const z of high.z) m.rod("WornSteel", [0, seat, z], [0, seat + 0.017, z], 0.024);
    for (const y of low.y)
      m.rod("WornIron", [0, y - 0.009, low.z + 0.03], [0, y + 0.009, low.z + 0.03], 0.027, 8);
  },
  PoleHardware(m) {
    // Retaining nuts on the exposed ends of the cable clamps.
    for (const y of POLE_SPEC.comm.y)
      for (const s of SIDES)
        m.box("WornSteel", [s * 0.038, y - 0.03, POLE_SPEC.comm.z], [0.019, 0.015, 0.019]);
  },
  PoleTransformer(m) {
    const { y, z, radius, height } = POLE_SPEC.transformer;
    for (const s of SIDES) {
      const x = s * 0.07;
      m.rod("WornIron", [x, y - height / 3, -0.092], [x, y + 0.24, z + radius * 0.88], 0.011);
    }
  },
  PoleClosure(m) {
    const { x, y, size } = POLE_SPEC.closure;
    for (const s of SIDES)
      m.box("WornIron", [x + s * size[0] * 0.29, y - 0.026, POLE_SPEC.comm.z], [0.02, 0.082, 0.036]);
  },
  Lamp(m) {
    // The lamp has no distance split, so its fuse door gets only a hinge and a catch.
    m.box("WornIron", [-0.054, 0.854, 0.11], [0.011, 0.263, 0.009]);
    m.box("WornBlack", [0.034, 0.85, 0.112], [0.018, 0.044, 0.012]);
  },
  CrossingPost(m) {
    // Rain lip and latch on the junction box, cable saddles above and below.
    m.box("WornSteel", [0, 1.44, -0.14], [0.278, 0.016, 0.173], 0.1);
    m.box("WornBlack", [0.094, 1.24, -0.206], [0.026, 0.078, 0.018]);
    for (const y of [0.45, 0.88, 1.78, 2.18]) m.box("WornIron", [0.028, y, -0.083], [0.05, 0.023, 0.054]);
  },
  CrossingPostShort(m) {
    m.rod("WornIron", [0, 0.054, 0], [0, 0.117, 0], 0.072, 10);
    for (const s of SIDES) m.rod("WornSteel", [s * 0.09, 0.058, 0], [s * 0.09, 0.086, 0], 0.015);
  },
  CrossingTrack(m) {
    for (const s of SIDES)
      for (const q of SIDES) {
        const x = s * 0.5335 + q * 0.061;
        m.box("WornSteel", [x, 0.222, 0], [0.055, 0.013, 0.041]);
      }
  },
  CrossingBoard(m) {
    // Two channels stiffen the back. The striped faces stay uncovered.
    for (const y of [-0.064, 0.064]) m.box("WornSteel", [0, y, -0.006], [1.11, 0.016, 0.016]);
  },
  CrossingLamps(m) {
    for (const s of SIDES) {
      const x = (s * CROSSING_GEAR.value.lampSpacing) / 2;
      m.rod("WornIron", [x, 0, -0.093], [x, 0, -0.126], 0.045, 8);
      m.rod("WornBlack", [x, 0, -0.122], [s * 0.057, 0, -0.071], 0.009);
    }
  },
  CrossingGate(m) {
    const y = CROSSING_GEAR.value.armHeight;
    m.rod("WornIron", [0, y, 0.16], [0, y, 0.192], 0.094, 12);
    for (const x of [-0.061, 0.061])
      for (const dy of [-0.047, 0.047]) m.rod("WornSteel", [x, y + dy, 0.19], [x, y + dy, 0.202], 0.011);
  },
  CrossingArm(m) {
    // The ferrules are part of the stretched, moving mesh. Its hinge and tip stay at 0 and 1.
    for (const x of [0.037, 0.505, 0.983])
      m.rod("WornSteel", [x - 0.006, 0, 0], [x + 0.006, 0, 0], 0.046 - 0.02 * x, 8);
  },
  Hydrant(m) {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const x = Math.sin(a) * 0.126;
      const z = Math.cos(a) * 0.126;
      m.rod("WornSteel", [x, 0.645, z], [x, 0.664, z], 0.009);
    }
  },
  SignalPole(m) {
    // Unit height, stretched to either the pedestrian or the vehicle head's mount height.
    m.box("WornSteel", [0, 0.187, 0.121], [0.108, 0.087, 0.026]);
    m.box("WornBlack", [0.029, 0.18, 0.135], [0.018, 0.012, 0.011]);
  },
  SignalArm(m) {
    m.rod("WornIron", [0, 0.015, 0], [0, 0.041, 0], 0.085, 8);
  },
  [PUSH_BUTTON_BOX.node](m) {
    const { housing, waitLamp } = PUSH_BUTTON_BOX;
    m.box(
      "WornSteel",
      [0, waitLamp.y + waitLamp.hM / 2 + 0.009, 0.006],
      [housing.wM - 0.02, 0.006, 0.023],
      0.15,
    );
    for (const s of SIDES)
      m.box("WornIron", [s * (housing.wM / 2 - 0.002), 0, -housing.dM / 2], [0.012, 0.045, 0.021]);
  },
};

for (const head of Object.values(SIGNAL_HEADS)) {
  shapes[head.node] = (m) => {
    // Keep the arrow row on its own housing and all hardware behind the illuminated plane.
    for (const { x, y, wM, hM } of housingLayout(head)) {
      for (const side of SIDES) {
        const edge = x + side * (wM / 2 - 0.067);
        m.box("WornPaint", [edge, y, -head.housing.dM - 0.004], [0.028, hM - 0.12, 0.018]);
        m.box("WornIron", [edge, y - hM / 4, -head.housing.dM - 0.014], [0.034, 0.04, 0.014]);
      }
    }
  };
}

/** Additional solids for the one worn batch. Every vertex carries the same rust attribute as the source. */
export function postDetail(
  name: string,
  wear: { attribute: string; rustOf: (material: string) => number },
): BufferGeometry[] {
  const hasShape = Object.hasOwn(shapes, name);
  if (!hasShape) return [];
  const fittings = new Fittings(CENTRES, 2048, (cell, g) => {
    const rust = new Float32Array(g.getAttribute("position").count).fill(wear.rustOf(cell));
    g.setAttribute(wear.attribute, new BufferAttribute(rust, 1));
  });
  shapes[name](fittings);
  return fittings.pieces;
}
