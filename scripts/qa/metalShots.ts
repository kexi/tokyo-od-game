import { z } from "zod";
import { VIEW } from "../../src/device";
import { loadLook, loadsOf, shotKey, type View, type ViewTable } from "./viewTable";

/** The Mac's whole ring of far-ground tiles: 描画距離 中's, the one distance it draws. */
export const FAR_GROUND_TILES = (2 * VIEW.medium.farGroundRing + 1) ** 2;

type Shot = {
  view: Extract<View, { camera: "free" }>;
  look: ReturnType<typeof loadLook>;
  weekday: number;
  width: number;
  height: number;
  fov: number;
  /** The tiles of far ground the capture must draw: the whole ring, or any number when not asked. */
  farGround: boolean;
  /** Whether it must draw the far skyline too (any of its tiles). */
  farSkyline: boolean;
};

/** A native script is deterministic: one warp per site, no time between exposures. */
export function metalPlan(table: ViewTable) {
  const { width, height } = table.defaults;
  const frames = new Map<string, Shot>();
  const commands: Record<string, unknown>[] = [{ op: "start" }];
  let current: string | null = null;
  for (const load of loadsOf(table)) {
    const look = loadLook(table, load);
    const weekday = new Date(Date.parse(look.moment) + 9 * 3600_000).getUTCDay();
    const fixed =
      look.hide.toSorted().join(",") === "pedestrians,traffic" &&
      Object.keys(look.params).every((key) => key === "expressway");
    if (!fixed) throw new Error("Metal views need static traffic and supported load parameters");
    commands.push({
      op: "configure",
      time: look.time === "evening" ? "dusk" : look.time,
      weather: look.weather,
      traffic: false,
      weekday,
    });
    if (load.session.id !== current) {
      current = load.session.id;
      const [lat, lon] = load.session.start;
      const expressway = look.params.expressway !== undefined;
      commands.push({ op: "warp", lat, lon, ...(expressway ? { layer: "expressway" } : {}) });
    }
    for (const view of load.session.views) {
      const key = shotKey(load, view);
      if (
        view.camera !== "free" ||
        view.target ||
        view.state ||
        view.hide ||
        view.probes ||
        view.eye.ref === "ellipsoid" ||
        view.lookAt.ref === "ellipsoid"
      ) {
        throw new Error("Unsupported Metal camera or overrides for " + key);
      }
      const fov = view.fov ?? table.defaults.fov;
      const farGround = load.session.farGround ?? false;
      const farSkyline = load.session.farSkyline ?? false;
      frames.set(key, { view, look, weekday, width, height, fov, farGround, farSkyline });
      commands.push({
        op: "capture",
        name: key.replaceAll(".", "-"),
        requestId: key,
        width,
        height,
        hud: false,
        view: { eye: view.eye, lookAt: view.lookAt, fov, showCar: false },
        probes: [{ id: "center", point: view.lookAt }],
      });
    }
  }
  commands.push({ op: "shutdown" });
  return { frames, commands };
}

// The executable checks the full schema. Check the contract specific to this review as well.
const Exposure = z.object({
  width: z.number(),
  height: z.number(),
  path: z.string(),
  view: z.object({
    custom: z.literal(true),
    showCar: z.literal(false),
    fov: z.number(),
    probes: z.tuple([
      z.object({
        id: z.literal("center"),
        inFrame: z.literal(true),
        depthM: z.number().positive(),
        pixel: z.tuple([z.number(), z.number()]),
      }),
    ]),
  }),
  render: z.object({
    visible: z.number().int().positive(),
    farGroundTiles: z.number().int().nonnegative(),
    farSkylineTiles: z.number().int().nonnegative(),
  }),
});
const Conditions = z.object({
  online: z.literal(true),
  tick: z.literal(0),
  weekday: z.number(),
  weather: z.string(),
  traffic: z.object({ cars: z.literal(0), pedestrians: z.literal(0) }),
});

export function measureExposure(shot: Shot, state: unknown, result: unknown) {
  const conditions = Conditions.parse(state);
  const exposure = Exposure.parse(result);
  const { width, height, view, render, path } = exposure;
  const matches =
    width === shot.width &&
    height === shot.height &&
    Math.abs(view.fov - shot.fov) < 0.001 &&
    conditions.weekday === shot.weekday &&
    conditions.weather === shot.look.weather;
  if (!matches) throw new Error("Exposure differs from the requested view");
  const lacksGround = shot.farGround && render.farGroundTiles !== FAR_GROUND_TILES;
  if (lacksGround)
    throw new Error(
      `The far ground has ${render.farGroundTiles} of ${FAR_GROUND_TILES} tiles: record them (just record-mac-views)`,
    );
  const lacksSkyline = shot.farSkyline && render.farSkylineTiles === 0;
  if (lacksSkyline) throw new Error("The far skyline has no tiles: record them (just record-mac-views)");
  const [x, y] = view.probes[0].pixel;
  return { path, aimError: Math.hypot(x - width / 2, y - height / 2), visible: render.visible };
}
