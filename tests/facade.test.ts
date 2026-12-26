import { describe, expect, it } from "vitest";
import { GRAPHICS } from "../src/device";
import { BufferAttribute, BufferGeometry, Mesh } from "../src/gpu";
import { program } from "../src/gpu/program";
import { UniformLayout } from "../src/gpu/shader";
import {
  FLOOR_CORRELATION,
  SHOP_ENTRY,
  facadeHash,
  facadeMaterial,
  farFacadeMaterial,
  litShare,
  windowPick,
  type WindowUse,
} from "../src/world/facade";
import { hash, packFacade, S } from "../src/world/facadeData";
import { detailSashes, FINISH_DRAWS, PANEL_BAYS } from "../src/world/facadeFinish";

const USES: WindowUse[] = ["office", "home", "mixed", "shop", "works"];

const finish = (seed: number, shops: boolean) => {
  const packed = Math.fround(packFacade(S.office_glass, 0, shops, hash(seed, 0x7171)));
  return FINISH_DRAWS.map((factor) => Math.fround((packed % 1) * factor) % 1);
};

describe("building-specific curtain wall and panel finishes", () => {
  it("separates adjacent blinds with an opaque sash, preserving both panes and the surrounding siding", () => {
    const width = 1024,
      height = 1120;
    const rgb = new Uint8ClampedArray(width * height * 4).fill(212);
    const mask = new Uint8ClampedArray(rgb.length);
    const at = (x: number, y: number) => 4 * (width * (y * 2) + x * 2);
    for (let bay = 0; bay < 4; bay++)
      for (let floor = 0; floor < 4; floor++) {
        for (let y = 33; y < 95; y++) {
          const i = at(128 * bay + 19, 140 * floor + y);
          mask.fill(255, i, i + 100 * 4);
          mask.fill(255, i + width * 4, i + (width + 100) * 4);
        }
      }
    const open = at(31, 82);
    rgb.fill(44, open, open + 3);
    detailSashes(rgb, mask, width, height);
    expect(rgb[open]).toBeGreaterThan(44);
    expect(rgb[at(31, 60)]).not.toBe(rgb[at(32, 60)]);
    for (let bay = 0; bay < 4; bay++)
      for (let floor = 0; floor < 4; floor++) {
        const x = bay * 128,
          y = floor * 140 + 57;
        expect([40, 44, 48].map((u) => mask[at(x + u, y)])).toEqual([255, 0, 255]);
        expect(rgb[at(x + 95, y)]).toBe(212);
        expect(rgb[at(x + 44, y - 30)]).toBe(212);
      }
  });
  it("distinguishes towers with the same material and usage while preserving the whole bay grid", () => {
    // Two office tower feature seeds from PLATEAU 千代田区 LOD1 around Tokyo Station.
    const a = finish(425014155, true);
    const b = finish(4047072915, true);
    expect(Math.abs(a[1] - b[1])).toBeGreaterThan(0.6);
    expect(Math.abs(a[3] - b[3])).toBeGreaterThan(0.8);
    const shifts = new Set<string>();
    for (let id = 1; id <= 500; id++) {
      const [x, y] = finish(id, id % 2 === 0);
      shifts.add([Math.floor(x * 4), Math.floor(y * 4)].join(","));
    }
    expect(shifts.size).toBe(16);
    for (const count of PANEL_BAYS) {
      expect(4 % count).toBe(0);
      expect(Number.isInteger((576 * count) / 3.2)).toBe(true);
    }
  });

  it("derives the same palette before interpolation near and far, without another sampler or attribute", () => {
    const geometry = new BufferGeometry();
    for (const [name, n] of [
      ["position", 3],
      ["normal", 3],
      ["facade", 2],
    ] as const)
      geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * n), n));
    const near = facadeMaterial();
    try {
      const far = farFacadeMaterial();
      for (const m of [near, far]) {
        const { code, inputs, names } = program(
          new Mesh(geometry, m),
          m,
          "mesh",
          null,
          false,
          new UniformLayout(),
        );
        const [vertices, pixels] = code.split("@fragment fn fs");
        const draws = "vec4f(" + FINISH_DRAWS.map((k) => k + "f").join(",") + ")";
        expect(vertices).toContain(draws);
        expect(pixels).not.toContain(draws);
        expect(names).toEqual(["position", "normal", "facade"]);
        expect(inputs.textures.length).toBe(m === far ? 1 : 3);
        expect(pixels.includes("facadeFinish =")).toBe(m === near);
      }
    } finally {
      near.dispose();
    }
  });
});

describe("street-level façade detail", () => {
  it("keeps both pulls inside the narrowest door, clear of the centre rail, kick plate and head", () => {
    const { pull, leaf, frame, centre, kick, transom, fade } = SHOP_ENTRY;
    expect(pull.x - pull.diameter / 2).toBeGreaterThan(centre / 2);
    expect(pull.x + pull.diameter / 2).toBeLessThan(leaf[0] - frame / 2);
    expect(pull.bottom).toBeGreaterThan(kick);
    expect(pull.top).toBeGreaterThan(pull.bottom);
    expect(pull.top).toBeLessThan(transom - frame / 2);
    expect(fade[0]).toBeLessThan(frame);
    expect(fade[1]).toBeGreaterThan(frame);
  });

  it.each(["flat", "lit", "rooms"] as const)(
    "uses the existing colour and window mask in %s and leaves opaque shadows depth-only",
    (mode) => {
      const original = GRAPHICS.settings;
      const material = facadeMaterial();
      try {
        GRAPHICS.set({ ...original, windows: mode });
        const geometry = new BufferGeometry();
        for (const [name, size] of [
          ["position", 3],
          ["normal", 3],
          ["facade", 2],
        ] as const)
          geometry.setAttribute(name, new BufferAttribute(new Float32Array(3 * size), size));
        const mesh = new Mesh(geometry, material);
        const draw = (kind: "mesh" | "shadow") =>
          program(mesh, material, kind, null, false, new UniformLayout());
        const { code, inputs, names } = draw("mesh");
        expect(names).toEqual(["position", "normal", "facade"]);
        expect(inputs.textures).toHaveLength(3);
        expect(code.match(/textureSample\(/g)).toHaveLength(3);
        expect(code).toContain("facadeTrim =");
        expect(code).toContain("facadeRelief =");
        expect(code.indexOf("facadeRelief =")).toBeLessThan(code.indexOf("if(albedo.a<"));
        const shadow = draw("shadow");
        expect(shadow.inputs.textures).toHaveLength(0);
        expect(shadow.names).toEqual(["position"]);
        expect(shadow.code).not.toContain("facadeRelief");
      } finally {
        material.dispose();
        GRAPHICS.set(original);
      }
    },
  );
});

/** Every window of `buildings` towers 45 bays wide (one PERIOD) and 40 storeys tall. */
function* windows(buildings: number) {
  for (let b = 0; b < buildings; b++) {
    const tint = 0.05 + ((0.9 * (b * 0.618034)) % 0.9);
    const layer = b % 8;
    const face = 1 + (b % 4);
    for (let x = 0; x < 180; x++) for (let y = 0; y < 40; y++) yield { x, y, face, tint, layer };
  }
}

/** How often two neighbouring windows on one floor are both lit or both dark at a 40 % share. */
function agreement(correlation: number): number {
  let same = 0;
  let n = 0;
  for (const w of windows(24)) {
    const isNeighbourOnFloor = w.x % 2 === 0;
    if (!isNeighbourOnFloor) continue;
    const a = windowPick(w.x, w.y, w.face, w.tint, w.layer, correlation) <= 0.4;
    const b = windowPick(w.x + 1, w.y, w.face, w.tint, w.layer, correlation) <= 0.4;
    if (a === b) same++;
    n++;
  }
  return same / n;
}

describe("lit share by hour and use", () => {
  it("keeps every share between 0 and 1 at every quarter hour", () => {
    for (const use of USES)
      for (let h = 0; h < 24; h += 0.25) {
        expect(litShare(use, h)).toBeGreaterThanOrEqual(0);
        expect(litShare(use, h)).toBeLessThanOrEqual(1);
      }
  });

  it("empties offices through the evening: many lit at 19 h, few after 23 h", () => {
    expect(litShare("office", 19)).toBeGreaterThan(0.45);
    expect(litShare("office", 21)).toBeGreaterThan(litShare("office", 23));
    expect(litShare("office", 23.5)).toBeLessThan(0.12);
    expect(litShare("office", 3)).toBeLessThan(0.06);
  });

  it("lights homes in the evening and few after midnight", () => {
    expect(litShare("home", 20)).toBeGreaterThan(0.65);
    expect(litShare("home", 20)).toBeGreaterThan(litShare("home", 14));
    expect(litShare("home", 2)).toBeLessThan(0.1);
  });

  it("closes street-level shops at night but keeps the all-night ones lit", () => {
    expect(litShare("shop", 19)).toBeGreaterThan(0.85);
    expect(litShare("shop", 23)).toBeLessThan(0.3);
    expect(litShare("shop", 3)).toBeGreaterThan(0.05);
  });

  it("keeps 雑居ビル busier than offices late in the evening", () => {
    expect(litShare("mixed", 23)).toBeGreaterThan(litShare("office", 23));
  });

  it("darkens offices on days off but not homes or shops", () => {
    expect(litShare("office", 21, true)).toBeLessThan(litShare("office", 21) * 0.5);
    expect(litShare("home", 21, true)).toBe(litShare("home", 21));
    expect(litShare("shop", 21, true)).toBe(litShare("shop", 21));
  });

  it("is continuous across midnight and wraps the hour", () => {
    for (const use of USES) {
      expect(litShare(use, 23.999)).toBeCloseTo(litShare(use, 0), 2);
      expect(litShare(use, 25)).toBeCloseTo(litShare(use, 1), 10);
      expect(litShare(use, -1)).toBeCloseTo(litShare(use, 23), 10);
    }
  });
});

describe("window hash", () => {
  it("spreads the windows of a city block evenly over [0, 1)", () => {
    const buckets = Array.from({ length: 10 }, () => 0);
    let minimum = Infinity;
    let maximum = -Infinity;
    let n = 0;
    for (const w of windows(24)) {
      const h = facadeHash(w.x + w.face * 211, w.y + w.tint * 977 + w.layer * 17);
      minimum = Math.min(minimum, h);
      maximum = Math.max(maximum, h);
      buckets[Math.floor(h * 10)]++;
      n++;
    }
    expect(minimum).toBeGreaterThanOrEqual(0);
    expect(maximum).toBeLessThan(1);
    // 172 800 samples: each tenth within 5 % of its expected count.
    for (const count of buckets) expect(Math.abs(count / (n / 10) - 1)).toBeLessThan(0.05);
  });

  it("lights the asked-for share of windows, window by window or floor by floor", () => {
    for (const use of ["home", "office"] as const)
      for (const share of [0.1, 0.3, 0.7]) {
        let lit = 0;
        let n = 0;
        for (const w of windows(48)) {
          const isLit = windowPick(w.x, w.y, w.face, w.tint, w.layer, FLOOR_CORRELATION[use]) <= share;
          if (isLit) lit++;
          n++;
        }
        expect(Math.abs(lit / n - share)).toBeLessThan(0.03);
      }
  });

  it("makes office windows on one floor agree more often than flats", () => {
    // Independent windows at a 40 % share agree 52 % of the time (0.4² + 0.6²); with 65 % of them
    // following their floor, 0.65² + (1 − 0.65²) × 0.52 ≈ 72 %.
    expect(agreement(FLOOR_CORRELATION.home)).toBeCloseTo(0.52, 1);
    expect(agreement(FLOOR_CORRELATION.office)).toBeGreaterThan(0.66);
  });

  it("gives a window the same lights after the floating origin moves by a whole period", () => {
    for (const x of [-181, -1, 0, 7, 179, 365])
      expect(windowPick(x + 180, 3, 2, 0.4, 5, 0)).toBe(windowPick(x, 3, 2, 0.4, 5, 0));
  });
});
