import { type BufferGeometry, CylinderGeometry, mergeGeometries } from "../gpu";
import { Fittings } from "./streetFittings";
import type { KerbKind } from "./kerbsidePlan";
import { KERBSIDE_SPEC as spec } from "./kerbsideSpec";

/**
 * Fittings in the frame of kerbside.glb (metres, +Z faces the street). Dimensions of the small parts
 * are artistic estimates. The existing instances also carry them, including leaning, tint and shadows.
 * Sample centres in the two 2048 × 1024 sheets, from scripts/textures/streetside_cells.py. Unlike the
 * modelling coordinates, the UVs in the loaded glTF run down from the top of the picture.
 */
type Samples = Record<string, [number, number]>;
const PARTS = {
  steel: [1792, 192],
  dark: [1280, 640],
  rubber: [1792, 448],
  ivory: [1280, 256],
  wood: [768, 944],
  red: [256, 872],
  amber: [2000, 992],
  lens: [1904, 928],
} satisfies Samples;
const SIGNS = {
  steel: [606, 950],
  dark: [790, 950],
  white: [656, 802],
  yellow: [1887, 975],
  wood: [1808, 788],
} satisfies Samples;

type Point = [number, number, number];
const SIDES = [-1, 1];

type Parts = Fittings<keyof typeof PARTS>;
type Signs = Fittings<keyof typeof SIGNS>;
type Recipes<T> = Partial<Record<KerbKind, (m: T) => void>>;

function vending(m: Parts) {
  // Match both lit pictures in vending_textures.py: a 10% header, three shelves, prices below the bottles.
  const { display, depth } = spec.vending;
  const front = depth / 2 - 0.045;
  const row = display.height * 0.3;
  for (const [i, count] of [10, 10, 8].entries()) {
    const y = display.y + display.height * 0.4 - row * (i + 0.74) + 0.009;
    const pitch = display.width / count;
    m.box("dark", [0, y, front + 0.013], [display.width, 0.021, 0.012]);
    for (let j = 0; j < count; j++) {
      const x = (j - (count - 1) / 2) * pitch;
      m.box("lens", [x, y, front + 0.021], [pitch * 0.57, 0.014, 0.01], 0.18);
    }
  }
  // Card reader on the payment plate and the turned lip on the delivery flap.
  m.box("dark", [0.258, 0.527, front + 0.022], [0.054, 0.074, 0.019]);
  m.box("lens", [0.258, 0.533, front + 0.032], [0.042, 0.044, 0.005]);
  m.box("steel", [-0.03, 0.368, front + 0.026], [0.695, 0.014, 0.025], 0.18);
  for (const s of SIDES) m.box("rubber", [s * 0.422, 0.015, 0.223], [0.11, 0.021, 0.104]);
}

function aircon(m: Parts) {
  // Condenser behind the fan, wrapping around the left cheek. Leave the pipe chase at the back right.
  const z = spec.aircon.depth / 2 - 0.012;
  m.box("dark", [-0.087, 0.34, z - 0.259], [0.566, 0.44, 0.012]);
  m.box("dark", [-0.392, 0.34, 0.013], [0.008, 0.44, 0.188]);
  for (let i = 0; i < 13; i++) {
    const y = 0.139 + i * 0.033;
    m.box("steel", [-0.087, y, z - 0.268], [0.558, 0.006, 0.013], -0.26);
    m.box("steel", [-0.396, y, 0.013], [0.006, 0.007, 0.18]);
  }
  m.box("steel", [0.152, 0.344, z], [0.005, 0.53, 0.006]);
  for (const x of [-0.359, 0.175, 0.36])
    for (const y of [0.117, 0.562]) m.rod("steel", [x, y, z - 0.001], [x, y, z + 0.007], 0.008);
}

function nobori(m: Parts) {
  // Cloth ties around the mast, with a folded end along the printed edge.
  const { bottom, height } = spec.nobori.flag;
  for (let i = 0; i < 5; i++) {
    const y = bottom + 0.08 + ((height - 0.16) * i) / 4;
    m.rod("ivory", [-0.2, y - 0.019, 0], [-0.2, y + 0.019, 0], 0.017, 8);
    m.box("ivory", [-0.177, y, 0], [0.044, 0.038, 0.006]);
  }
}

function kei(m: Parts) {
  // Follow the 18-sided tyres in kerbside_parts.py. Two open frustums form the raised band,
  // leaving the existing vent slots and steel face visible through their centre.
  const [u, v] = PARTS.rubber;
  for (const side of SIDES) {
    for (const z of [1.08, -1.14]) {
      for (const [radius, x] of [
        [0.232, 0.673],
        [0.212, 0.675],
      ]) {
        const band = new CylinderGeometry(0.222, radius, 0.683 - x, 18, 1, true, Math.PI / 2);
        const inner = radius < 0.222;
        if (inner) {
          band.index!.array.reverse();
          const n = band.getAttribute("normal");
          for (let j = 0; j < n.count; j++) n.setXYZ(j, -n.getX(j), -n.getY(j), -n.getZ(j));
        }
        const uv = band.getAttribute("uv");
        for (let j = 0; j < uv.count; j++)
          uv.setXY(j, (u + (uv.getX(j) - 0.5) * 400) / 2048, (v + (uv.getY(j) - 0.5) * 6) / 1024);
        band.rotateZ((-side * Math.PI) / 2);
        m.pieces.push(band.translate(side * ((x + 0.683) / 2), 0.28, z));
      }
      for (const y of SIDES)
        for (const offset of SIDES)
          m.box(
            "dark",
            [side * 0.679, 0.28 + y * 0.037, z + offset * 0.037],
            [0.014, 0.027, 0.027],
            Math.PI / 4,
          );
    }
    m.box("rubber", [side * 0.602, 0.159, -1.467], [0.167, 0.162, 0.014], 0.093);
  }
}

const onParts: Recipes<Parts> = {
  vending,
  aircon,
  kei,
  noboriA: nobori,
  noboriB: nobori,
  bin(m) {
    // Latches cross the lid joint. Ribs follow the taper below the handles.
    for (const s of SIDES) {
      m.box("dark", [s * 0.193, 0.756, 0], [0.012, 0.072, 0.058]);
      for (const x of [-0.124, -0.062, 0, 0.062, 0.124])
        m.box("rubber", [x, 0.241, s * 0.198], [0.012, 0.345, 0.012], s * 0.041);
    }
  },
  bike(m) {
    // Basket stays down to the front axle and amber pedal reflectors on both faces.
    const axle = spec.bicycle.length / 2 - 0.357;
    for (const s of SIDES) {
      m.rod("steel", [s * 0.05, 0.33, axle], [s * 0.125, 0.7, axle + 0.07], 0.004);
      for (const face of SIDES)
        m.box("amber", [s * 0.135, 0.28 - s * 0.055, -0.06 + s * 0.15 + face * 0.033], [0.056, 0.012, 0.004]);
    }
  },
  pot(m) {
    // Drainage saucer and a cane among the stems.
    m.rod("dark", [0, 0, 0], [0, 0.022, 0], 0.145, 16);
    m.rod("wood", [0.07, 0.248, 0.035], [0.043, 0.691, 0.035], 0.006);
  },
  planter(m) {
    for (const s of SIDES) {
      m.box("rubber", [s * 0.196, 0.009, 0], [0.062, 0.018, 0.196]);
      m.box("ivory", [s * 0.238, 0.247, 0.05], [0.038, 0.122, 0.006], 0.27);
    }
  },
  garbageNet(m) {
    // Short tie-down loops round the two weights at the street edge.
    for (const x of [-0.48, 0.49]) {
      for (const s of SIDES)
        m.rod("rubber", [x + s * 0.026, 0.045, 0.21], [x + s * 0.026, 0.083, 0.217], 0.005);
      m.rod("rubber", [x - 0.026, 0.083, 0.217], [x + 0.026, 0.083, 0.217], 0.005);
    }
  },
  garbageBox(m) {
    for (const x of [-0.505, -0.105, 0.105, 0.505]) {
      m.rod("steel", [x - 0.036, 0.916, -0.333], [x + 0.036, 0.916, -0.333], 0.016);
      m.box("dark", [x, 0.895, -0.339], [0.05, 0.054, 0.014]);
    }
    // The two leaves hang at different heights.
    for (const [x, y] of [
      [-0.29, 0.896],
      [0.29, 0.92],
    ])
      m.box("rubber", [x, y + 0.022, 0.336], [0.082, 0.015, 0.016]);
  },
  standBoard(m) {
    for (const s of SIDES) {
      for (const z of [-0.225, 0.225]) m.box("rubber", [s * 0.221, 0.027, z], [0.045, 0.054, 0.044]);
      m.rod("steel", [s * 0.101, 0.94, 0], [s * 0.159, 0.94, 0], 0.009);
    }
  },
  postbox(m) {
    const z = spec.postbox.depth / 2 - 0.032;
    for (const x of [-0.095, 0.095]) {
      m.box("red", [x, 1.057, z + 0.011], [0.166, 0.012, 0.031], 0.18);
      m.rod("steel", [x - 0.066, 1.044, z + 0.006], [x + 0.066, 1.044, z + 0.006], 0.005);
    }
    m.box("dark", [0.13, 0.7, z + 0.013], [0.004, 0.012, 0.005]);
    for (const x of [-0.116, 0.116])
      for (const y of [0.866, 0.963]) m.rod("steel", [x, y, z], [x, y, z + 0.008], 0.005);
  },
  mirrorPole(m) {
    for (const y of [1.3, 1.62]) {
      m.box("steel", [0, y, -0.042], [0.032, 0.022, 0.013]);
      m.rod("dark", [-0.02, y, -0.043], [0.02, y, -0.043], 0.006);
    }
  },
  mirrorFace(m) {
    // Stiffening ribs on the dish. The glass and its normals remain on the separate reflective mesh.
    const { bottom, diameter, out } = spec.mirrorFace.mirror;
    const y = bottom + diameter / 2 + 0.03;
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * i) / 4;
      const point = (r: number, z: number): Point => [r * Math.cos(a), y + r * Math.sin(a), out + z];
      m.rod("steel", point(0.065, -0.091), point(0.302, -0.084), 0.006, 4);
    }
  },
};

function awning(m: Signs) {
  // Telescoping braces beneath the cloth, reaching the bar behind the valance.
  const { width, depth, height, bottom } = spec.awning;
  for (const s of SIDES) {
    const x = s * (width / 2 - 0.35);
    const z = depth / 2;
    m.rod("steel", [x, height - 0.227, -z + 0.015], [x, bottom + 0.178, z - 0.05], 0.012);
    m.box("dark", [x, bottom + 0.178, z - 0.05], [0.055, 0.05, 0.046]);
  }
}

// These thin fittings also share the single shadow-casting batch of a whole row. Keep them inexpensive.
const onSigns: Recipes<Signs> = {
  awningRed: awning,
  awningGreen: awning,
  awningPlain: awning,
  shutter(m) {
    const x = spec.shutter.width / 2 - 0.035;
    for (const y of [0.997, 1.02, 1.043]) m.box("white", [x, y, 0.019], [0.021, 0.013, 0.01]);
    for (const s of SIDES) m.box("dark", [s * x, 0.069, 0.005], [0.07, 0.13, 0.022]);
  },
  goodsFruit(m) {
    for (const x of [-0.295, 0, 0.295])
      for (const z of [-0.28, 0.28]) m.box("wood", [x, z < 0 ? 0.592 : 0.462, z], [0.112, 0.021, 0.019]);
  },
  goodsWagon(m) {
    for (const s of SIDES) {
      for (const x of [-0.354, 0.354]) m.box("steel", [x, 0.575, s * 0.287], [0.023, 0.065, 0.024]);
      m.box("dark", [0, 0.577, s * 0.294], [0.725, 0.022, 0.011]);
    }
  },
  fence(m) {
    const x = (spec.fence.width / 2 - 0.022) * 0.72;
    for (const s of SIDES) {
      m.box("dark", [s * x, 0.642, 0.018], [0.04, 0.108, 0.025]);
      m.box("yellow", [s * x, 0.642, 0.031], [0.032, 0.093, 0.007]);
    }
  },
  roadworks(m) {
    // The frame leans back five degrees from its foot at the approaching end.
    const angle = Math.PI / 36;
    for (const y of [0.304, 0.978]) {
      const z = -spec.roadworks.length / 2 + 0.06 + (y - 0.03) * Math.tan(angle);
      m.box("steel", [0, y, z + 0.02], [0.549, 0.031, 0.022], angle);
      for (const s of SIDES) m.box("yellow", [s * 0.261, y, z - 0.003], [0.026, 0.081, 0.012], angle);
    }
  },
  bikeRack(m) {
    const { turn, pitch, bikes } = spec.bikeRack;
    const offset = spec.bicycle.length / 2 - 0.357 + 0.1;
    for (let i = 0; i < bikes; i++) {
      const x = (i - (bikes - 1) / 2) * pitch + Math.sin(turn) * offset;
      m.box("dark", [x, 0.43, -Math.cos(turn) * offset], [0.105, 0.024, 0.097]);
    }
  },
  taxiSign(m) {
    const bottom = spec.taxiSign.height - 0.03 - spec.taxiSign.board;
    for (const s of SIDES) {
      m.box("steel", [s * 0.082, bottom - 0.015, 0], [0.118, 0.038, 0.036]);
      m.box("dark", [s * 0.135, bottom - 0.01, 0], [0.024, 0.028, 0.047]);
    }
  },
  mapBoard(m) {
    const { face } = spec.mapBoard;
    for (const y of [face.bottom + 0.085, face.bottom + face.height - 0.085])
      m.box("steel", [0, y, -0.035], [1.79, 0.04, 0.018]);
    for (const s of SIDES) {
      m.box("steel", [s * 0.91, 0.117, 0], [0.08, 0.206, 0.089]);
      m.box("dark", [s * 0.91, 0.215, 0], [0.08, 0.02, 0.095]);
    }
  },
};

function build<K extends string>(samples: Record<K, [number, number]>, draw?: (p: Fittings<K>) => void) {
  if (!draw) return null;
  const fittings = new Fittings(samples);
  draw(fittings);
  return mergeGeometries(fittings.pieces);
}

/** Only the part already wearing this picture gets the fittings. Lights, prints and glass stay separate. */
export function kerbsideDetail(kind: KerbKind, material: string): BufferGeometry | null {
  const isStreetPart = material === "StreetParts";
  if (isStreetPart) return build(PARTS, onParts[kind]);
  const isPrinted = material === "StreetsideSigns";
  return isPrinted ? build(SIGNS, onSigns[kind]) : null;
}
