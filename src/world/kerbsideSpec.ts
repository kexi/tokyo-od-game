/**
 * The one definition of the sizes of what stands along the kerbside (kerbside.ts): the vending
 * machine, its bin, the parked bicycle and the parked cars; the pots, air-conditioner units, ゴミ集積所,
 * のぼり, 立て看板 and postboxes before the buildings; a shop's 日よけ, shutter and goods; and the カーブミラー at
 * narrow junctions. scripts/kerbsideSpec.ts writes it to
 * assets/kerbside/parts.json for scripts/blender/kerbside_parts.py, and the placement keeps its
 * clearances by the same numbers (tests/kerbside.test.ts compares the JSON with this object, and the
 * glb's extras with the JSON's hash).
 *
 * Model frames: +Y up, the ground at y = 0, the box's middle at x = z = 0. The vending machine and the
 * bin face the street along +Z, their backs to the wall; a bicycle and a car have their front at +Z.
 * Metres. Where the figures come from: knowledge/kerbside.md.
 */
export const KERBSIDE_SPEC = {
  /** 缶・ペットボトルの自動販売機 of the usual size (未確認: no standard fixes it). `display`: the lit window. */
  vending: {
    width: 1.0,
    depth: 0.72,
    height: 1.83,
    display: { width: 0.88, height: 0.98, y: 1.24 },
  },
  /** 空き容器の回収箱 beside the machines. */
  bin: { width: 0.4, depth: 0.45, height: 1.0 },
  /** ママチャリ on its stand, within 普通自転車's 1.9 × 0.6 m (施行規則第9条の2の2), as bicycle.glb's. */
  bicycle: { width: 0.56, length: 1.84, height: 1.05 },
  /** 軽自動車: within 3.40 × 1.48 × 2.00 m (道路運送車両法施行規則 別表第一). */
  kei: { width: 1.475, length: 3.395, height: 1.75 },
  /** car.glb's CarLow, as traffic-ai.ts parks it (a 0.92 × 2.15 m half box). */
  sedan: { width: 1.84, length: 4.3, height: 1.46 },
  /** 鉢植え: a round pot of 10〜12 号 with its plant (未確認: the common sizes sold). */
  pot: { width: 0.36, depth: 0.36, height: 0.75 },
  /** A long プランター with its plants. */
  planter: { width: 0.65, depth: 0.24, height: 0.55 },
  /** エアコンの室外機 of a home's 2.2〜2.8 kW unit, with its pipe cover up the wall (未確認: makers' catalogues, 800 × 285 × 550 mm or so). */
  aircon: { width: 0.8, depth: 0.32, height: 1.6 },
  /** ゴミ集積所: the folded カラス除けネット left at the wall between collection days. */
  garbageNet: { width: 1.2, depth: 0.6, height: 0.22 },
  /** ゴミ集積所: a folding 集積ボックス of mesh panels (未確認: the common 1,200 × 700 × 900 mm). */
  garbageBox: { width: 1.2, depth: 0.7, height: 0.95 },
  /** のぼり on its pole in a water-filled base, the pole 0.2 m left of the box's middle and the cloth to its right. `flag`: the cloth, 450 × 1,800 mm (the common size). */
  nobori: { width: 0.8, depth: 0.36, height: 2.5, flag: { width: 0.45, height: 1.8, bottom: 0.55 } },
  /** A型の立て看板, open; `face`: its board. */
  standBoard: { width: 0.5, depth: 0.5, height: 0.95, face: { width: 0.44, height: 0.62, y: 0.55 } },
  /** 郵便差出箱 on its post (未確認: the round-topped box of the streets, about 400 × 350 × 1,250 mm). No mark. */
  postbox: { width: 0.42, depth: 0.38, height: 1.28 },
  /**
   * A shop's 日よけ let down: from the roller on the wall (the box's back) to the front bar, its valance's hem
   * `bottom` m up (2.5 m at least: src/law/roadOccupancyStandards.ts). The game draws one `width` ×
   * 0.9〜1.2 wide (STORE_WIDTH).
   */
  awning: { width: 3.0, depth: 0.9, height: 3.25, bottom: 2.53 },
  /** A closed shop's shutter on its wall: slats up to `curtain` m between two rails, the roller's box over them. Widened as the awning. */
  shutter: { width: 3.0, depth: 0.17, height: 2.75, curtain: 2.45 },
  /** Goods before a shop: a stand with crates of fruit, or a 特売 wagon (未確認: the common 900 × 600 mm). */
  goods: { width: 0.9, depth: 0.6, height: 0.95 },
  /**
   * One panel of the 歩行者用の柵 along a wide road's kerb (種別 P, 横断防止): white pipes, its own two posts, a
   * hand's breadth from the next. `height`: src/law/guardFenceStandards.ts. Its width runs along the kerb, its
   * +Z to the road.
   */
  fence: { width: 1.96, depth: 0.07, height: 0.8 },
  /**
   * A short roadworks at the kerb, one part: `cones` cones `pitch` m apart joined by bars, and the 工事中 board at the end
   * the traffic comes to (−Z; +Z is the traffic's way). Cone and board: src/law/roadworksStandards.ts.
   */
  roadworks: { width: 0.6, length: 8.8, height: 1.42, cones: 6, pitch: 1.45 },
  /**
   * A rack of `bikes` bicycles on a pavement, one part: its back (−Z) to the plots, +Z to the road. Each bicycle stands
   * `turn` rad off square to the kerb, its nose to the back, `pitch` m on from the last along the kerb: 0.6 m
   * between two side by side (src/law/bicycleParkingStandards.ts), and 1.48 m deep in all, so that a 3.5 m
   * pavement keeps 2 m.
   */
  bikeRack: { width: 7.4, depth: 1.475, height: 0.5, bikes: 6, pitch: 1.102, turn: 0.995 },
  /** タクシー乗り場's sign on its pole: the board's two faces along ±Z, its side and top as src/law/roadOccupancyStandards.ts TAXI_SIGN. */
  taxiSign: { width: 0.46, depth: 0.3, height: 2.45, board: 0.46 },
  /** 周辺案内図: a board on two posts, its face along +Z (MAP_BOARD). `face`: the map. */
  mapBoard: { width: 1.9, depth: 0.14, height: 2.05, face: { width: 1.68, height: 1.13, bottom: 0.82 } },
  /** カーブミラーの支柱: φ76.3 mm (名古屋市の道路反射鏡の調書の支柱径). `height`: to its cap. */
  mirrorPole: { width: 0.1, depth: 0.1, height: 3.4 },
  /**
   * One mirror, its clamp on the pole's bar at x = z = 0 and its face looking along +Z: φ800 mm (調書の鏡面の
   * 種別 φ600・φ800・φ1000), its lower edge 2.55 m up (2.5 m 以上 above a pavement or the shoulder). Two hang
   * side by side, `aside` m either way of the pole: on the pole's own axis they would cut through each other.
   */
  mirrorFace: {
    width: 0.9,
    depth: 0.5,
    height: 3.45,
    mirror: { diameter: 0.8, bottom: 2.55, out: 0.14, aside: 0.4 },
  },
} as const;

/** Repository path of the JSON copy the Blender script models from. */
export const KERBSIDE_SPEC_PATH = "assets/kerbside/parts.json";
