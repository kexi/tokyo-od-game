/**
 * 標識の貫通のルール: a sign the game stands up (its post, plate, arm or board) must not run through
 * an expressway deck over the street nor into a building, and nothing that stands (a sign's post, a
 * signal pole, a 電柱, a street tree, a thing of the kerbside) stands in a crosswalk's mouth (X5,
 * 横断歩道の渡り口: src/world/crosswalkMouths.ts), in a carriageway (X6) or through a railway's viaduct
 * (X7; X8 for what is held). One table (SIGN_CLASH_RULES) read by the
 * game's review hook (window.__game.debug.signClashes, src/world/signClash/gather.ts), the check
 * tool (scripts/qa/signClashes.ts, `just check-sign-clashes`) and the test (tests/signClash.test.ts),
 * as the road's shape rules are (src/world/shapeRules/rules.ts). knowledge/sign-clash-rules.md.
 *
 * Pure: a sign comes in as boxes (one per drawn part: the instance's geometry box through its
 * matrix), the world as two probes (the decks' slabs over a point, whether a point is inside a
 * building). The probes the game uses are in probes.ts; the test gives its own.
 *
 * Why boxes sampled at points and not the meshes' triangles: what is asked is "is any of this part
 * inside the deck or the building", which a grid of points through each part answers at
 * SAMPLE_STEP_M; the parts are posts, plates and boards a few centimetres to a few metres across.
 */

export type ClashRuleId = "X1" | "X2" | "X3" | "X4" | "X5" | "X6" | "X7" | "X8";

/**
 * Which signs a part belongs to: the street's 規制・指示・警戒 plates, the 案内標識, the deck's signs
 * (G6), the signals' poles (車両用 and 歩行者用, trafficControl.ts) and the street's lamp poles
 * (道路照明, streetLights.ts), the 電柱 (utilityPoles.ts), the street trees' trunks (streetTrees.ts) and
 * what stands on the kerbside off the carriageway (kerbside.ts). From the signals on they have no
 * panels here: only the rules for what stands judge them.
 */
export const SIGN_FAMILIES = [
  "plate",
  "guide",
  "deck",
  "signal",
  "lamp",
  "utility",
  "tree",
  "kerbside",
] as const;
export type SignFamily = (typeof SIGN_FAMILIES)[number];

/** 柱 (what stands: post, pole, gantry leg) or 板・腕 (what is held: plate, board, arm, band, truss). */
export type PartClass = "support" | "panel";

export type Vec3 = { x: number; y: number; z: number };

/**
 * One drawn part as an oriented box, in the game's local frame (m): every point centre + a·u + b·v
 * + c·w with a, b, c in [−1, 1], where u, v, w are the half-extent vectors (not unit).
 */
export type ClashPart = {
  /** The sign it belongs to, unique within its family (e.g. "12" for the 12th post). */
  sign: string;
  family: SignFamily;
  /** The drawn role (src/signs/mount.ts MEMBER_ROLES, or "plate", "back", "board"). */
  role: string;
  cls: PartClass;
  centre: Vec3;
  half: readonly [Vec3, Vec3, Vec3];
  /**
   * A deck sign's own deck surface (local y) where it is known (the 323・325 on the 壁高欄): X1・X2
   * then judge it against every other deck (a ramp over it), not its own. Absent on a deck sign:
   * not judged by X1・X2.
   */
  standsOn?: number;
};

/** A deck's slab over a point: its road surface (top) and its underside (the girder's bottom). */
export type DeckSlab = { top: number; bottom: number };

export type ClashWorld = {
  /** The decks over a local (x, z). Absent: X1 and X2 find nothing. */
  slabsAt?: (x: number, z: number) => readonly DeckSlab[];
  /** Whether a local point is inside a building. Absent: X3 and X4 find nothing. */
  isInBuilding?: (x: number, y: number, z: number) => boolean;
  /**
   * How far a local (x, z) is inside a crosswalk's mouth, along the street (m, 0 outside):
   * CrosswalkMouths.into. Absent: X5 finds nothing.
   */
  mouthDepth?: (x: number, z: number) => number;
  /** How far a local (x, z) is inside a street's carriageway from its edge (m, 0 outside). Absent: X6 finds nothing. */
  roadDepth?: (x: number, z: number) => number;
  /** The railway viaducts' decks over a local (x, z). Absent: X7 and X8 find nothing. */
  railSlabsAt?: (x: number, z: number) => readonly DeckSlab[];
};

export type ClashInput = { parts: readonly ClashPart[]; world: ClashWorld };

export type ClashViolation = {
  rule: ClashRuleId;
  family: SignFamily;
  sign: string;
  /** The worst part's role. */
  role: string;
  /** The worst point found (local frame). */
  at: Vec3;
  /** The measured value in the rule's unit (rounded to 0.01). */
  value: number;
};

export type ClashRule = {
  id: ClashRuleId;
  title: string;
  /** What parts it judges. */
  cls: PartClass;
  obstacle: "deck" | "building" | "crosswalk" | "carriageway" | "rail";
  /**
   * m: how far the part reaches up into the slab (X1・X2・X7・X8), into a crosswalk's mouth along the
   * street (X5) or into a carriageway from its edge (X6); share: of the part's points inside a building.
   */
  unit: "m" | "share";
  limit: number;
};

/** The rule table: one place for what is checked, read by the hook, the tool and the test alike. */
export const SIGN_CLASH_RULES: readonly ClashRule[] = [
  {
    id: "X1",
    title: "標識の柱が高速の床版を貫通しない",
    cls: "support",
    obstacle: "deck",
    unit: "m",
    limit: 0,
  },
  {
    id: "X2",
    title: "標識の板・腕が高速の床版に入らない",
    cls: "panel",
    obstacle: "deck",
    unit: "m",
    limit: 0,
  },
  {
    id: "X3",
    title: "標識の柱が建物の中に立たない",
    cls: "support",
    obstacle: "building",
    unit: "share",
    limit: 0,
  },
  {
    id: "X4",
    title: "標識の板・腕が建物に入らない",
    cls: "panel",
    obstacle: "building",
    unit: "share",
    limit: 0,
  },
  {
    id: "X5",
    title: "標識・信号・街灯の柱が横断歩道の渡り口に立たない",
    cls: "support",
    obstacle: "crosswalk",
    unit: "m",
    limit: 0,
  },
  {
    id: "X6",
    title: "標識・信号・街灯・電柱・街路樹・道端の物が車道の中に立たない",
    cls: "support",
    obstacle: "carriageway",
    unit: "m",
    // A post's middle on the carriageway's edge: the 幅員 is a survey's, given to the decimetre at best.
    limit: 0.1,
  },
  {
    id: "X7",
    title: "柱・街路樹が鉄道の高架を貫通しない",
    cls: "support",
    obstacle: "rail",
    unit: "m",
    limit: 0,
  },
  {
    id: "X8",
    title: "標識の板・腕が鉄道の高架に入らない",
    cls: "panel",
    obstacle: "rail",
    unit: "m",
    limit: 0,
  },
];

/** Spacing of the points sampled through a part (m). */
export const SAMPLE_STEP_M = 0.2;
/** At most this many points a part (a longer part's step grows to fit). */
const MAX_POINTS = 600;
/**
 * A point this close under a deck's surface is on it, not in it (m): the deck's own signs and
 * anything standing on the surface. And a point this close over the underside only touches it.
 */
export const DECK_TOLERANCE_M = 0.05;
/** A deck whose surface is this close to a deck sign's `standsOn` is the one it stands on (m). */
export const OWN_DECK_M = 0.5;
/** Points this close to a part's skin are not sampled (m): a plate flush on a wall is not in it. */
const SKIN_M = 0.02;

/**
 * Which roles stand (柱): posts, poles and gantry legs. Everything else a sign draws (plates, their
 * backs, bands, rails, arms, flanges, trusses, brackets, boards) is held by them.
 */
const SUPPORT_ROLES: ReadonlySet<string> = new Set([
  "post",
  "postCap",
  "pole",
  "boardPost",
  "gantryLeg",
  "gantryFoot",
  "trunk",
  "item",
]);

export const partClass = (role: string): PartClass => (SUPPORT_ROLES.has(role) ? "support" : "panel");

/** The points sampled through a part: a grid at ≤ SAMPLE_STEP_M along each axis, inset by SKIN_M. */
export function samplePoints(part: Pick<ClashPart, "centre" | "half">): Vec3[] {
  const lengths = part.half.map((h) => 2 * Math.hypot(h.x, h.y, h.z));
  const countFor = (step: number) =>
    lengths.map((len) => (len - 2 * SKIN_M <= step ? 1 : Math.ceil((len - 2 * SKIN_M) / step) + 1));
  let step = SAMPLE_STEP_M;
  let counts = countFor(step);
  while (counts[0] * counts[1] * counts[2] > MAX_POINTS) {
    step *= 1.25;
    counts = countFor(step);
  }
  // Each axis from −(1 − inset) to 1 − inset, or the centre alone when thinner than the step.
  const ticks = counts.map((n, k) => {
    if (n === 1) return [0];
    const inset = lengths[k] > 0 ? Math.min(0.5, (2 * SKIN_M) / lengths[k]) : 0;
    const span = 1 - inset;
    return Array.from({ length: n }, (_, i) => -span + (2 * span * i) / (n - 1));
  });
  const [u, v, w] = part.half;
  const out: Vec3[] = [];
  for (const a of ticks[0])
    for (const b of ticks[1])
      for (const c of ticks[2])
        out.push({
          x: part.centre.x + a * u.x + b * v.x + c * w.x,
          y: part.centre.y + a * u.y + b * v.y + c * w.y,
          z: part.centre.z + a * u.z + b * v.z + c * w.z,
        });
  return out;
}

const round = (v: number) => Math.round(v * 100) / 100;

/**
 * How far a part reaches up into a deck's slab (m, at most the slab's depth), and where: 0 when no
 * point is inside one. A deck's own signs (family "deck") stand on and hang from their deck by
 * design (expresswaySigns.ts): only one whose deck is known (`standsOn`) is judged, and then only
 * against the other decks (a ramp over the 壁高欄 it stands on).
 */
function intoDeck(
  points: readonly Vec3[],
  slabsAt: NonNullable<ClashWorld["slabsAt"]>,
  standsOn: number | undefined,
) {
  let worst = 0;
  let at: Vec3 | null = null;
  // Many points share a column (a post's points stand one over another): ask once per column.
  const columns = new Map<string, readonly DeckSlab[]>();
  for (const p of points) {
    const key = `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
    let slabs = columns.get(key);
    if (!slabs) {
      slabs = slabsAt(p.x, p.z);
      columns.set(key, slabs);
    }
    for (const s of slabs) {
      const isOwnDeck = standsOn !== undefined && Math.abs(s.top - standsOn) < OWN_DECK_M;
      if (isOwnDeck) continue;
      const isInside = p.y > s.bottom + DECK_TOLERANCE_M && p.y < s.top - DECK_TOLERANCE_M;
      if (!isInside) continue;
      const depth = p.y - s.bottom;
      if (depth > worst) {
        worst = depth;
        at = p;
      }
    }
  }
  return { value: worst, at };
}

/** How far a part's points reach into a crosswalk's mouth or a carriageway (m, the deepest), and where. */
function intoArea(points: readonly Vec3[], depthAt: NonNullable<ClashWorld["mouthDepth"]>) {
  let worst = 0;
  let at: Vec3 | null = null;
  const columns = new Set<string>();
  for (const p of points) {
    const key = `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
    if (columns.has(key)) continue;
    columns.add(key);
    const d = depthAt(p.x, p.z);
    if (d > worst) {
      worst = d;
      at = p;
    }
  }
  return { value: worst, at };
}

/** The share of a part's points inside a building, and the first such point. */
function intoBuilding(points: readonly Vec3[], isIn: NonNullable<ClashWorld["isInBuilding"]>) {
  let inside = 0;
  let at: Vec3 | null = null;
  for (const p of points) {
    if (!isIn(p.x, p.y, p.z)) continue;
    inside++;
    at ??= p;
  }
  return { value: points.length === 0 ? 0 : inside / points.length, at };
}

/**
 * One rule over one part: what it finds, or null when its probe is absent or the part is not its
 * kind (a deck sign whose deck is unknown for X1・X2; a deck sign for X5・X6: it stands on its deck,
 * over whatever crosswalk or street is under it).
 */
function judge(
  rule: ClashRule,
  part: ClashPart,
  points: readonly Vec3[],
  { slabsAt, isInBuilding, mouthDepth, roadDepth, railSlabsAt }: ClashWorld,
): { value: number; at: Vec3 | null } | null {
  if (rule.obstacle === "deck") {
    const isJudged = part.family !== "deck" || part.standsOn !== undefined;
    return slabsAt && isJudged ? intoDeck(points, slabsAt, part.standsOn) : null;
  }
  if (rule.obstacle === "building") return isInBuilding ? intoBuilding(points, isInBuilding) : null;
  if (rule.obstacle === "rail") return railSlabsAt ? intoDeck(points, railSlabsAt, undefined) : null;
  const depth = rule.obstacle === "carriageway" ? roadDepth : mouthDepth;
  return depth && part.family !== "deck" ? intoArea(points, depth) : null;
}

/**
 * Every rule over every part: one violation per sign and rule (its worst part), sorted by rule then
 * value (largest first). A rule whose probe is absent finds nothing.
 */
export function checkSignClashes(input: ClashInput): ClashViolation[] {
  const worst = new Map<string, ClashViolation>();
  for (const part of input.parts) {
    const points = samplePoints(part);
    for (const rule of SIGN_CLASH_RULES) {
      if (rule.cls !== part.cls) continue;
      const found = judge(rule, part, points, input.world);
      const isOver = found !== null && found.at !== null && found.value > rule.limit;
      if (!isOver) continue;
      const key = `${rule.id}|${part.family}|${part.sign}`;
      const known = worst.get(key);
      if (known && known.value >= found.value) continue;
      const at = found.at as Vec3;
      worst.set(key, {
        rule: rule.id,
        family: part.family,
        sign: part.sign,
        role: part.role,
        at: { x: round(at.x), y: round(at.y), z: round(at.z) },
        value: Math.max(0.01, round(found.value)),
      });
    }
  }
  const order = new Map(SIGN_CLASH_RULES.map((r, i) => [r.id, i]));
  return [...worst.values()].toSorted(
    (a, b) => (order.get(a.rule) ?? 0) - (order.get(b.rule) ?? 0) || b.value - a.value,
  );
}

/** Violations counted by rule (every rule present, 0 when none). */
export function countByRule(violations: readonly ClashViolation[]): Record<ClashRuleId, number> {
  const out = Object.fromEntries(SIGN_CLASH_RULES.map((r) => [r.id, 0])) as Record<ClashRuleId, number>;
  for (const v of violations) out[v.rule]++;
  return out;
}
