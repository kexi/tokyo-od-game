import { Mesh, MeshBasicMaterial, PointLight, SphereGeometry, Vector3, type Scene } from "../gpu";
import { animateHuman, createHuman, disposeHuman, type HumanModel } from "../world/human";
import { phasePerMetre } from "../world/gait";
import { gearParts } from "../world/streetGear";
import { retireObject } from "../render/retire";

/**
 * 駐車監視員 (parking enforcement officers) as Tokyo runs them since 2006: officers of a private
 * body entrusted by the police station walk in pairs, in a green uniform and cap. Finding a car left on a street where parking is prohibited with
 * no driver able to move it (放置車両 — no minimum time applies), they photograph it, enter the
 * plate and place on a handheld terminal and stick the yellow 放置車両確認標章 on it.
 * The game's patrol turns up a little while after the car is abandoned; if the driver comes back
 * before the sticker goes on, the car is no longer 放置 and they leave.
 */
type Officer = { model: HumanModel; phase: number };
type State = "idle" | "approaching" | "confirming" | "leaving";
export type PatrolEvent = "ticketed" | "aborted" | "photo" | null;

const WALK = 1.25; // m/s
const SPAWN_DISTANCE = 70;
const PHOTO_TIMES = [3, 8, 13] as const; // seconds into the check; three shots as the terminal requires
const STICKER_AT = 17;
/** Patrols pass every so often: the first after this long, or up to PATROL_SPREAD_MS later. */
const PATROL_SOONEST_MS = 30_000;
const PATROL_SPREAD_MS = 60_000;
/** How near the kerb beside the car the pair stops (m). */
const ARRIVED_M = 0.6;
/** How far they walk off afterwards, and how near its end they are gone (m). */
const LEAVE_M = 45;
const GONE_M = 1;

/** How far outside the carriageway's edge, beside the car, they stand (m). */
export const KERB_OUT_M = 0.8;
/**
 * The pair: how tall they are (human.ts createHuman's height); the second sets out `aheadM` ahead of the
 * first and stands `asideM` east and south of it (m), its walk cycle `stepsAhead` on (rad).
 */
const PAIR = { height: 0.98, aheadM: 1.2, asideM: 0.9, stepsAhead: 1.7 } as const;
/** What they wear, and a skin each. */
const LOOK = {
  uniform: 0x9be3c4, // peppermint green
  trousers: 0x2d3640,
  skinFirst: 0xd9b08c,
  skinSecond: 0xe8c3a0,
  hair: 0x1a1612,
  umbrella: 0x223355,
} as const;
/** The camera's flash: its light, how fast it fades (per s), the light its bulb shows above, and where (m). */
const FLASH = { intensity: 40, reachM: 6, fadePerS: 400, bulbAbove: 5, bulbM: 0.06, up: 1.3 } as const;

/** 確認標章: the yellow notice stuck on the car, in the car's frame (m, rad). */
export const STICKER = { width: 0.34, height: 0.22, x: 0.3, y: 0.32, z: 0.72, tilt: -0.95 } as const;
export const STICKER_COLOR = 0xffd400;

export class ParkingPatrol {
  private officers: Officer[] = [];
  private state: State = "idle";
  private due: number | null = null;
  private checkStart = 0;
  private photosTaken = 0;
  private readonly target = new Vector3();
  private readonly exit = new Vector3();
  private readonly flash = new PointLight(0xffffff, 0, FLASH.reachM);
  private readonly flashBulb = new Mesh(
    new SphereGeometry(FLASH.bulbM, 8, 6),
    new MeshBasicMaterial({ color: 0xffffff }),
  );

  constructor(
    private readonly scene: Scene,
    private readonly groundAt: (x: number, z: number) => number | null,
  ) {
    this.flashBulb.visible = false;
    scene.add(this.flash, this.flashBulb);
  }

  get busy(): boolean {
    return this.state !== "idle";
  }

  /**
   * `abandoned`: the car stands on a no-parking street with its driver away. `kerb` is the
   * pavement spot beside the car and `along` the street direction there.
   */
  update(
    dt: number,
    now: number,
    car: Vector3,
    kerb: Vector3 | null,
    along: Vector3 | null,
    abandoned: boolean,
  ): PatrolEvent {
    if (this.state === "idle") {
      if (!abandoned || !kerb || !along) {
        this.due = null;
        return null;
      }
      this.due ??= now + PATROL_SOONEST_MS + Math.random() * PATROL_SPREAD_MS;
      if (now < this.due) return null;
      this.spawn(kerb, along);
      return null;
    }
    let event: PatrolEvent = null;
    if (this.state === "approaching" || this.state === "confirming") {
      if (!abandoned) {
        event = this.state === "confirming" ? "aborted" : null;
        this.leave(along ?? new Vector3(1, 0, 0));
      }
    }
    if (this.state === "approaching") {
      const arrived = this.walkTo(dt, this.target, ARRIVED_M);
      if (arrived) {
        this.state = "confirming";
        this.checkStart = now;
        this.photosTaken = 0;
      }
    } else if (this.state === "confirming") {
      const t = (now - this.checkStart) / 1000;
      const lead = this.officers[0];
      // Face the car while photographing.
      for (const o of this.officers) {
        o.model.root.rotation.y = Math.atan2(
          car.x - o.model.root.position.x,
          car.z - o.model.root.position.z,
        );
        animateHuman(o.model, o.phase, 0, false);
      }
      if (this.photosTaken < PHOTO_TIMES.length && t >= PHOTO_TIMES[this.photosTaken]) {
        this.photosTaken++;
        this.flash.position.copy(lead.model.root.position).add(new Vector3(0, FLASH.up, 0));
        this.flashBulb.position.copy(this.flash.position);
        this.flash.intensity = FLASH.intensity;
        this.flashBulb.visible = true;
        event = "photo";
      }
      if (t >= STICKER_AT) {
        event = "ticketed";
        this.leave(along ?? new Vector3(1, 0, 0));
      }
    } else if (this.state === "leaving") {
      if (this.walkTo(dt, this.exit, GONE_M)) this.clear();
    }
    // Flash decays within a fraction of a second.
    this.flash.intensity = Math.max(0, this.flash.intensity - dt * FLASH.fadePerS);
    this.flashBulb.visible = this.flash.intensity > FLASH.bulbAbove;
    return event;
  }

  /** Re-anchoring: shift the officers rigidly. */
  transform(offset: (p: Vector3) => Vector3): void {
    for (const o of this.officers) offset(o.model.root.position);
    offset(this.target);
    offset(this.exit);
  }

  clear(): void {
    for (const o of this.officers) {
      disposeHuman(o.model);
      retireObject(o.model.root);
    }
    this.officers = [];
    this.state = "idle";
    this.due = null;
  }

  private spawn(kerb: Vector3, along: Vector3): void {
    const side = Math.random() < 0.5 ? 1 : -1;
    const start = kerb.clone().addScaledVector(along, side * SPAWN_DISTANCE);
    for (const k of [0, 1]) {
      const model = createHuman(
        {
          shirt: LOOK.uniform,
          pants: LOOK.trousers,
          skin: k ? LOOK.skinSecond : LOOK.skinFirst,
          hair: LOOK.hair,
          umbrella: LOOK.umbrella,
        },
        PAIR.height,
      );
      for (const [name, on] of [
        ["WardenCap", model.root],
        ["WardenTerminal", model.forearms[0]],
      ] as const)
        for (const { geometry, material } of gearParts(name)) {
          const part = new Mesh(geometry, material);
          part.castShadow = true;
          part.userData.shared = true;
          on.add(part);
        }
      model.root.position.copy(start).addScaledVector(along, -side * k * PAIR.aheadM);
      this.scene.add(model.root);
      this.officers.push({ model, phase: k * PAIR.stepsAhead });
    }
    this.target.copy(kerb);
    this.state = "approaching";
  }

  private leave(along: Vector3): void {
    this.state = "leaving";
    this.exit.copy(this.officers[0]?.model.root.position ?? this.target).addScaledVector(along, LEAVE_M);
  }

  /** Walk both officers toward `goal` (the second one a pace behind); true once there. */
  private walkTo(dt: number, goal: Vector3, within: number): boolean {
    let arrived = true;
    this.officers.forEach((o, k) => {
      const root = o.model.root;
      const aim = goal.clone();
      if (k === 1) aim.add(new Vector3(PAIR.asideM, 0, PAIR.asideM));
      const d = new Vector3(aim.x - root.position.x, 0, aim.z - root.position.z);
      const dist = d.length();
      if (dist > within) {
        arrived = false;
        d.normalize();
        root.position.addScaledVector(d, Math.min(dist, WALK * dt));
        root.rotation.y = Math.atan2(d.x, d.z);
        o.phase += dt * WALK * phasePerMetre(WALK);
        animateHuman(o.model, o.phase, WALK, false);
      } else animateHuman(o.model, o.phase, 0, false);
      const g = this.groundAt(root.position.x, root.position.z);
      if (g !== null) root.position.y = g;
    });
    return arrived;
  }
}
