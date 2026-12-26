import { Color, Group, Mesh, MeshStandardMaterial, type Material, type Object3D } from "../gpu";
import { wearFittings } from "../world/propWear";
import { detailClothing } from "../world/clothDetail";
import { GLTFLoader } from "../gpu/gltf";
import { warn } from "../log";
import { sharedDraco } from "../render/draco";
import { bodyMirrorsSky, CAR_DIRT, dirtyPaint } from "./carPaint";
import { detailVehicle, vehicleDetailAt } from "./vehicleDetail";

/**
 * Blender-built vehicles other than the player's car (scripts/blender/{bus,truck,motorbike,
 * police_car,police_bike}.py): loaded once, cloned per use. Their origin is on the ground at the
 * middle of the length, +Z forward, wheels as nodes spinning about local X. Dimensions come from
 * the root node's extras (written by the scripts) with sane fallbacks.
 */
export type VehicleKind =
  | "bus"
  | "truck10t"
  | "truck8t"
  | "motorbike"
  | "patrol"
  | "unmarked"
  | "shirobai"
  /**
   * A street bicycle with its rider (design §3.2): a traffic car under a pilot (TrafficAI.adopt) whose
   * body its owner builds (bicycleModel.ts createBicycle, passed as AdoptSpec.vehicle). It has no
   * file here: hasVehicleModel is false and createVehicle gives null.
   * Why not load bicycle.glb here: it holds both variants (City, Sport) in one file, and the whole
   * scene cloned as one vehicle would stand two bicycles on one spot. Why not call createBicycle from
   * createVehicle: its other readers (the spawn, the replay's buildActor, the precompile gallery)
   * would each get a bicycle without its rider whose wheels the traffic spins at a car's 0.45 m
   * radius; the rider, the pedals and the wheels are the owner's (PR B1), so the owner builds it all.
   */
  | "bicycle";

/** The kinds with a glb of their own here (all but the bicycle, which bicycleModel.ts loads). */
type ModelKind = Exclude<VehicleKind, "bicycle">;

const FILES: Record<ModelKind, string> = {
  bus: "models/bus.glb",
  truck10t: "models/truck10t.glb",
  truck8t: "models/truck8t.glb",
  motorbike: "models/motorbike.glb",
  patrol: "models/police_patrol.glb",
  unmarked: "models/police_unmarked.glb",
  shirobai: "models/police_shirobai.glb",
};
// Length × width × height (m) when the extras are missing.
const SIZE: Record<ModelKind, [number, number, number]> = {
  bus: [10.5, 2.49, 3.1],
  truck10t: [11.98, 2.49, 3.79],
  truck8t: [8.81, 2.49, 2.78],
  motorbike: [2.05, 0.78, 1.06],
  patrol: [4.94, 1.94, 1.77],
  unmarked: [4.94, 1.94, 1.455],
  shirobai: [2.15, 0.93, 1.55],
};

type Template = { scene: Object3D; size: [number, number, number] };
const templates = new Map<ModelKind, Template>();

export async function loadVehicleModels(): Promise<void> {
  const loader = new GLTFLoader().setDRACOLoader(sharedDraco());
  await Promise.all(
    (Object.keys(FILES) as ModelKind[]).map(async (kind) => {
      try {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}${FILES[kind]}`);
        detailVehicle(gltf.scene, kind);
        const hasRider = kind === "motorbike" || kind === "shirobai";
        if (hasRider) detailClothing(gltf.scene);
        const extras = (gltf.scene.children[0]?.userData ?? {}) as {
          length?: number;
          width?: number;
          height?: number;
        };
        const size: [number, number, number] = [
          extras.length ?? SIZE[kind][0],
          extras.width ?? SIZE[kind][1],
          extras.height ?? SIZE[kind][2],
        ];
        gltf.scene.traverse((o) => {
          if (!(o instanceof Mesh)) return;
          o.castShadow = true;
          // Lettering on a side is read at a slant (PATROL on the doors): without this it is a smear.
          for (const m of [o.material].flat()) {
            if (m instanceof MeshStandardMaterial && m.map) m.map.anisotropy = 4;
            wearFittings(m);
            bodyMirrorsSky(m);
          }
        });
        templates.set(kind, { scene: gltf.scene, size });
      } catch (error) {
        warn("vehicle_model_failed", { kind, error: String(error) });
      }
    }),
  );
}

export function hasVehicleModel(kind: VehicleKind): boolean {
  return kind !== "bicycle" && templates.has(kind);
}

export type VehicleInstance = {
  object: Group;
  kind: VehicleKind;
  length: number;
  width: number;
  height: number;
  wheels: Object3D[];
  /** Red beacons (赤色の警光灯): left and right halves, for flashing. */
  beacons: MeshStandardMaterial[][];
  /** Lamps by role, for brake lights and indicators. */
  lamps: Map<string, MeshStandardMaterial>;
  setDetail?: (distanceM: number) => void;
};

/** What the cabs, the bikes and the unmarked cars are painted (the models' own colour first). */
const COLOURS: Partial<Record<VehicleKind, readonly number[]>> = {
  truck10t: [0xf2f2ef, 0x2f5f9e, 0xd9d6c8, 0x3f7a5a, 0xa8322c, 0xb9bec4],
  truck8t: [0xa9c4dc, 0xf2f2ef, 0xd8cfae, 0x3d6f8f, 0x4d7a4a],
  motorbike: [0x1f4e8c, 0x17181b, 0x9c1f1c, 0xdadcdd, 0x4b5a3a],
  // An unmarked car has to pass for anybody's.
  unmarked: [0x2b2f36, 0xe8e8e4, 0x101114, 0x8d9399, 0x1c2a44],
};
/** What the riders wear (their pictures are multipliers); of coprime counts, so that few pairs repeat. */
const WORN: Readonly<Record<string, readonly number[]>> = {
  RiderJacket: [0x3c4654, 0x1c1d20, 0x5a2a26, 0x4a4f45, 0x6b6f75, 0x2a3f5c, 0x7a6a4f],
  RiderPants: [0x343c4c, 0x1b1c1f, 0x4d5a70, 0x4a463c],
  Helmet: [0xe8e8e6, 0x17181a, 0xa3a8ad, 0x8e1f1c, 0x1f3f78],
};
/** What the years leave of a skin that carries its own colours: washed yesterday, dusty, long unwashed. */
const AGES = [0xffffff, 0xeae5da, 0xd2cbbd] as const;
/** The looks of one kind; a few and shared, so that vehicles alike still share their materials. */
export const VEHICLE_LOOKS = 30;

const worn = new Map<string, MeshStandardMaterial>();

function tinted(name: string, m: MeshStandardMaterial, colour: number): MeshStandardMaterial {
  const key = `${name}:${colour}`;
  let c = worn.get(key);
  if (!c) {
    c = m.clone();
    c.color.setHex(colour);
    worn.set(key, c);
  }
  return c;
}

/** The material of vehicle number `look`: its paint's colour, how dirty it is, how aged its skin. */
function wornMaterial(kind: VehicleKind, m: Material, look: number): Material {
  if (!(m instanceof MeshStandardMaterial)) return m;
  const clothes = kind === "motorbike" ? WORN[m.name] : undefined;
  if (clothes) return tinted(`${kind}:${m.name}`, m, clothes[look % clothes.length] ?? 0xffffff);
  const colours = COLOURS[kind];
  const isPainted = m.name === "Paint" && colours !== undefined;
  const isSkin = m.name === "Box" || m.name === "Aluminium" || (m.name === "Paint" && kind === "bus");
  if (!isPainted && !isSkin) return m;
  const step = Math.floor(look / (colours?.length ?? 1)) % CAR_DIRT.length;
  const shade = isPainted ? (colours[look % colours.length] ?? 0xffffff) : (AGES[step] ?? 0xffffff);
  const key = `${kind}:${m.name}:${shade}:${step}`;
  let c = worn.get(key);
  if (!c) {
    c = m.clone();
    if (isPainted) {
      c.color.setHex(shade);
      dirtyPaint(c, CAR_DIRT[step] ?? 1);
    } else {
      const age = new Color(shade);
      c.color.setRGB(c.color.r * age.r, c.color.g * age.g, c.color.b * age.b);
    }
    worn.set(key, c);
  }
  return c;
}

/**
 * A copy with its own lamp and beacon materials (so each can light up on its own). `look`: any number;
 * vehicles of different numbers differ in paint and dirt (absent: the model as it was made).
 */
export function createVehicle(kind: VehicleKind, look?: number): VehicleInstance | null {
  if (kind === "bicycle") return null;
  const t = templates.get(kind);
  if (!t) return null;
  const object = new Group();
  const own = new Map<Material, MeshStandardMaterial>();
  const scene = t.scene.clone(true);
  const wheels: Object3D[] = [];
  const left: MeshStandardMaterial[] = [];
  const right: MeshStandardMaterial[] = [];
  const lamps = new Map<string, MeshStandardMaterial>();
  const details: ((distanceM: number) => void)[] = [];
  scene.traverse((o) => {
    if (o.name.startsWith("Wheel")) wheels.push(o);
    if (!(o instanceof Mesh)) return;
    const detail = vehicleDetailAt(o);
    if (detail) details.push(detail);
    const mats = [o.material].flat() as Material[];
    const mapped = mats.map((m) => {
      const isOwn = /^(Beacon|HeadLamp|TailLamp|Indicator|Reverse|Dest)/.test(m.name);
      if (!isOwn || !(m instanceof MeshStandardMaterial))
        return look === undefined ? m : wornMaterial(kind, m, look % VEHICLE_LOOKS);
      let c = own.get(m);
      if (!c) {
        c = m.clone();
        own.set(m, c);
        if (m.name.startsWith("BeaconL")) left.push(c);
        else if (m.name.startsWith("BeaconR")) right.push(c);
        else lamps.set(m.name, c);
      }
      return c;
    });
    o.material = Array.isArray(o.material) ? mapped : mapped[0];
  });
  // Beacons dark until switched on.
  for (const m of [...left, ...right]) m.emissiveIntensity = 0;
  // Indicators too: the models give them a glow of 1, so every bus, truck and motorbike in the
  // traffic showed amber at all times. Only a 都営バス signals (busBody.ts lights its own).
  for (const [name, m] of lamps) {
    const isIndicator = name.startsWith("Indicator");
    if (isIndicator) m.emissiveIntensity = 0;
  }
  object.add(scene);
  return {
    object,
    kind,
    length: t.size[0],
    width: t.size[1],
    height: t.size[2],
    wheels,
    beacons: [left, right],
    lamps,
    setDetail(distanceM) {
      for (const detail of details) detail(distanceM);
    },
  };
}

/** ms each half of the 赤色の警光灯 stays lit before the other takes over. */
export const BEACON_FLASH_MS = 160;

/** 赤色の警光灯 flashing (alternating halves) or off. */
export function setBeacons(v: VehicleInstance, isOn: boolean, now: number): void {
  const phase = Math.floor(now / BEACON_FLASH_MS) % 2;
  v.beacons.forEach((side, i) => {
    for (const m of side) m.emissiveIntensity = isOn && phase === i ? 2.5 : 0;
  });
}
