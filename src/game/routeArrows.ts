import {
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type Scene,
} from "../gpu";
import { SHINES } from "../render/untonemapped";
import { pointAt } from "./junctionView";
import type { Route, Turn } from "./navigation";

/**
 * Route guidance in the street itself, as floating green 3D arrows (AR navigation style) rather
 * than a line painted on the road: chevrons hovering over the lane for the next stretch, a big
 * upright turn arrow over the junction of the next turn, and a downward arrow over the
 * destination. A handful of meshes, re-posed every frame (no rebuilds).
 */
const AHEAD = 150; // m of chevrons ahead of the car
const SPACING = 10;
const FIRST = 9; // the first chevron, clear of the car's bonnet
const HOVER = 0.9; // chevrons' height above the road
const TURN_SHOW = 220; // the turn arrow appears this far before the turn
const SIGN_HEIGHT = 4.2; // turn arrow centre above the junction
const COUNT = Math.ceil((AHEAD - FIRST) / SPACING) + 1;
const UP = new Vector3(0, 1, 0);

/** A chevron pointing +Z, lying flat (shape in XZ, thickness along Y). */
function chevronGeometry(): ExtrudeGeometry {
  const g = new ExtrudeGeometry(
    [
      [0, 0.55],
      [0.85, -0.3],
      [0.85, -0.78],
      [0, 0.07],
      [-0.85, -0.78],
      [-0.85, -0.3],
    ],
    0.16,
    0.04,
  );
  g.rotateX(Math.PI / 2); // shape +Y → +Z (forward)
  return g;
}

/** Upright arrow facing local +Z; +X is the viewer's right. */
function turnGeometry(turn: Turn): ExtrudeGeometry {
  const right: Array<[number, number]> = [
    [-0.32, -1.6],
    [0.32, -1.6],
    [0.32, -0.3],
    [0.9, -0.3],
    [0.9, -0.8],
    [1.75, 0],
    [0.9, 0.8],
    [0.9, 0.32],
    [-0.32, 0.32],
  ];
  const straight: Array<[number, number]> = [
    [-0.32, -1.6],
    [0.32, -1.6],
    [0.32, 0.4],
    [0.8, 0.4],
    [0, 1.4],
    [-0.8, 0.4],
    [-0.32, 0.4],
  ];
  const slight = (side: 1 | -1) => {
    const g = new ExtrudeGeometry(straight, 0.28, 0.04);
    g.rotateZ(-side * (Math.PI / 4));
    return g;
  };
  switch (turn) {
    case "right":
    case "uturn":
      return new ExtrudeGeometry(right, 0.28, 0.04);
    case "left":
      return new ExtrudeGeometry(
        right.map(([x, y]) => [-x, y] as [number, number]),
        0.28,
        0.04,
      );
    case "slightRight":
      return slight(1);
    case "slightLeft":
      return slight(-1);
    default:
      return new ExtrudeGeometry(straight, 0.28, 0.04);
  }
}

export class RouteArrows {
  private readonly group = new Group();
  private readonly material: MeshStandardMaterial;
  private readonly chevrons: InstancedMesh;
  private readonly turnArrows = new Map<Turn, Mesh>();
  private readonly goal: Mesh;
  private readonly m = new Matrix4();
  private readonly q = new Quaternion();
  private readonly s = new Vector3(1, 1, 1);

  constructor(
    scene: Scene,
    private readonly groundAt: (x: number, z: number) => number | null,
  ) {
    // Emissive so the arrows still read at night and against PLATEAU façades.
    this.material = new MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x0e9f45,
      emissiveIntensity: 0.9,
      roughness: 0.35,
      metalness: 0,
      // Not of the street: its shade, the light off its walls and its reflections leave them alone.
      opacity: SHINES,
    });
    this.chevrons = new InstancedMesh(chevronGeometry(), this.material, COUNT);
    this.chevrons.frustumCulled = false;
    this.group.add(this.chevrons);
    for (const turn of ["right", "left", "slightRight", "slightLeft", "straight", "uturn"] as Turn[]) {
      const mesh = new Mesh(turnGeometry(turn), this.material);
      mesh.scale.setScalar(1.5);
      mesh.visible = false;
      this.turnArrows.set(turn, mesh);
      this.group.add(mesh);
    }
    this.goal = new Mesh(turnGeometry("straight"), this.material);
    this.goal.rotation.z = Math.PI; // pointing down at the spot
    this.goal.visible = false;
    this.group.add(this.goal);
    this.group.visible = false;
    scene.add(this.group);
  }

  /** The arrows' root, for views that must not show them (a bystander's photo). */
  get object(): Group {
    return this.group;
  }

  /** `at` is the car's distance along the route; null hides the arrows. */
  update(route: Route | null, at: number, now: number): void {
    this.group.visible = route !== null;
    if (!route) return;
    const bob = Math.sin(now / 420) * 0.12;
    // Chevrons over the lane for the next stretch; they step forward with the car.
    const phase = at % SPACING;
    let n = 0;
    for (let k = 0; k < COUNT; k++) {
      const d = at + FIRST + k * SPACING - phase;
      if (d > route.length - 2) break;
      const pose = this.laneAt(route, d);
      if (!pose) continue;
      // Fade the near ones by shrinking, so the closest never pops in front of the camera.
      const near = Math.min(1, (d - at - FIRST + phase) / 8);
      this.q.setFromAxisAngle(UP, Math.atan2(pose.dir.x, pose.dir.z));
      this.s.setScalar(0.55 + 0.45 * near);
      pose.pos.y += HOVER + bob * 0.5;
      this.m.compose(pose.pos, this.q, this.s);
      this.chevrons.setMatrixAt(n++, this.m);
    }
    this.chevrons.count = n;
    this.chevrons.instanceMatrix.needsUpdate = true;
    // The next turn: a big arrow standing over the junction, facing the way the car comes.
    for (const arrow of this.turnArrows.values()) arrow.visible = false;
    // Gone once the car is almost at the junction: it stood 3 m past the turning point and ended
    // up inside the car (over the dashboard in the driver's seat).
    const next = route.maneuvers.find((mv) => mv.at > at + 9);
    if (next && next.at - at < TURN_SHOW) {
      const arrow = this.turnArrows.get(next.turn);
      // The way the street arrives (the path is already curving through the junction there).
      const dir = next.dir.clone().setY(0);
      if (arrow && dir.lengthSq() > 1e-6) {
        dir.normalize();
        const p = next.pos.clone().addScaledVector(dir, 3);
        p.y = (this.groundAt(p.x, p.z) ?? p.y) + SIGN_HEIGHT + bob;
        arrow.position.copy(p);
        arrow.rotation.set(0, Math.atan2(-dir.x, -dir.z), 0);
        arrow.visible = true;
      }
    }
    // The destination.
    const remaining = route.length - at;
    this.goal.visible = route.reachesTarget && remaining < TURN_SHOW;
    if (this.goal.visible) {
      const end = pointAt(route, route.length);
      const before = pointAt(route, Math.max(0, route.length - 5));
      const dir = end.clone().sub(before).setY(0);
      end.y = (this.groundAt(end.x, end.z) ?? end.y) + 3.2 + bob;
      this.goal.position.copy(end);
      this.goal.rotation.set(0, dir.lengthSq() > 1e-6 ? Math.atan2(-dir.x, -dir.z) : 0, Math.PI);
    }
  }

  clear(): void {
    this.group.visible = false;
  }

  /** Point on the driven path (already in the lane, round the corners) and its direction at `d`. */
  private laneAt(route: Route, d: number): { pos: Vector3; dir: Vector3 } | null {
    const pos = pointAt(route, d);
    const dir = pointAt(route, Math.min(route.length, d + 1))
      .sub(pos)
      .setY(0);
    if (dir.lengthSq() < 1e-8) return null;
    dir.normalize();
    pos.y = this.groundAt(pos.x, pos.z) ?? pos.y;
    return { pos, dir };
  }
}
