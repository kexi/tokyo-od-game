import { describe, expect, it } from "vitest";
import {
  Arrival,
  ARRIVAL_TIMEOUT_MS,
  FADE_MS,
  FINISH_CAP_MS,
  isCalm,
  SPIKE_CEILING_MS,
  STEADY_FRAMES,
  TOWN_CAP_MS,
  WARP_FINISH_CAP_MS,
  type ArrivalGates,
  type ArrivalView,
} from "../src/game/arrival";

const SPAN = { spanId: "arrival-1" };
/** Everything in: the car on its street in a loaded town, the road work done, the traffic full. */
const READY: ArrivalGates = {
  landed: true,
  roadData: true,
  town: 1,
  roadsIdle: true,
  onStreet: true,
  trafficShare: 1,
};
/** A warp just chosen: nothing in yet (the road work idle only because its load has not started). */
const NOTHING: ArrivalGates = {
  landed: false,
  roadData: false,
  town: 0,
  roadsIdle: true,
  onStreet: false,
  trafficShare: 0,
};

/** Drives an arrival with frames of `frameMs` from wall time 0. */
function driver(frameMs = 20, kind: "warp" | "start" = "warp") {
  const arrival = new Arrival(kind, "渋谷駅", 0, SPAN);
  let wall = 0;
  const views: ArrivalView[] = [];
  const frame = (gates: ArrivalGates, ms = frameMs) => {
    wall += ms;
    const view = arrival.step(wall, gates);
    views.push(view);
    return view;
  };
  return { arrival, frame, views };
}

describe("when the loading screen lifts (Arrival)", () => {
  it("does not lift while any gate is missing, however long the frames run steady", () => {
    const gates: Array<Partial<ArrivalGates>> = [
      { landed: false, onStreet: false },
      { roadData: false },
      { town: 0.9 },
      { roadsIdle: false },
      { onStreet: false },
    ];
    for (const missing of gates) {
      const { frame } = driver();
      // Landed in the whole town (else a town short at the landing is not waited for: below).
      frame({ ...READY, roadsIdle: false });
      for (let i = 0; i < 200; i++) expect(frame({ ...READY, ...missing }).lift).toBeNull();
    }
  });

  it("lifts as ready after the gates and 8 steady frames with half the traffic, counted from the next frame", () => {
    const { arrival, frame } = driver(20);
    expect(frame(READY).lift).toBeNull();
    for (let i = 1; i < STEADY_FRAMES; i++) expect(frame(READY).lift).toBeNull();
    const view = frame(READY);
    expect(view.lift).toBe("ready");
    expect(view.progress).toBe(1);
    expect(arrival.lifted).toBe("ready");
    expect(arrival.gatesMs).toMatchObject({
      landed: 20,
      roadData: 20,
      town: 20,
      roadsIdle: 20,
      onStreet: 20,
    });
    expect(arrival.gatesMs.finish).toBe(20 * (STEADY_FRAMES + 1));
  });

  it("says it is finishing from the frame every gate is met until it lifts (the world is drawn then)", () => {
    const { arrival, frame } = driver(20);
    frame({ ...READY, onStreet: false });
    expect(arrival.isFinishing).toBe(false);
    frame(READY);
    expect(arrival.isFinishing).toBe(true);
    let lift = null;
    while (lift === null) lift = frame(READY).lift;
    expect(arrival.isFinishing).toBe(false);
  });

  it("has the world drawn in its finish and in the last 1.5 s before its 20 s cap, not before", () => {
    const { arrival, frame } = driver(100);
    const stuck = { ...READY, roadsIdle: false };
    for (let i = 0; i < (ARRIVAL_TIMEOUT_MS - FINISH_CAP_MS) / 100 - 1; i++) {
      frame(stuck);
      expect(arrival.isDrawing).toBe(false);
    }
    frame(stuck);
    expect(arrival.isDrawing).toBe(true);
    let lift = null;
    while (lift === null) lift = frame(stuck).lift;
    expect(lift).toBe("timeout");
    expect(arrival.isDrawing).toBe(false);
  });

  it("starts the steady frames over after a long one, and waits for half the traffic", () => {
    const { frame } = driver(20);
    frame(READY);
    for (let i = 0; i < STEADY_FRAMES - 1; i++) frame(READY);
    expect(frame(READY, 120).lift).toBeNull();
    for (let i = 0; i < STEADY_FRAMES - 1; i++)
      expect(frame({ ...READY, trafficShare: 0.4 }).lift).toBeNull();
    expect(frame({ ...READY, trafficShare: 0.4 }).lift).toBeNull();
    expect(frame({ ...READY, trafficShare: 0.5 }).lift).toBe("ready");
  });

  it("cuts a start's finish at 1.5 s: long frames and no traffic do not hold the screen", () => {
    const { arrival, frame } = driver(60, "start");
    frame({ ...READY, trafficShare: 0 });
    let lift = null;
    while (lift === null) lift = frame({ ...READY, trafficShare: 0 }).lift;
    expect(lift).toBe("ready");
    const finishedAfterMs = (arrival.gatesMs.finish ?? 0) - (arrival.gatesMs.onStreet ?? 0);
    expect(finishedAfterMs).toBeGreaterThanOrEqual(FINISH_CAP_MS);
    expect(finishedAfterMs).toBeLessThan(FINISH_CAP_MS + 2 * 60);
  });

  it("cuts a warp's finish into its whole town at 3 s, and one without its town at 1.5 s", () => {
    const into = driver(120);
    into.frame(READY);
    let lift = null;
    while (lift === null) lift = into.frame(READY).lift;
    expect(lift).toBe("ready");
    const intoMs = (into.arrival.gatesMs.finish ?? 0) - (into.arrival.gatesMs.onStreet ?? 0);
    expect(intoMs).toBeGreaterThanOrEqual(WARP_FINISH_CAP_MS);
    expect(intoMs).toBeLessThan(WARP_FINISH_CAP_MS + 2 * 120);
    const short = driver(120);
    const cut = { ...READY, town: 0.9 };
    while (short.arrival.clockMs + 120 < TOWN_CAP_MS) short.frame(cut);
    lift = null;
    while (lift === null) lift = short.frame(cut).lift;
    expect(lift).toBe("town_timeout");
    const cutMs = (short.arrival.gatesMs.finish ?? 0) - (short.arrival.gatesMs.town ?? 0);
    expect(cutMs).toBeLessThan(FINISH_CAP_MS + 3 * 120);
  });

  it("starts the finish over when a gate is lost in it (a load the car's placing started)", () => {
    const { frame } = driver(20);
    for (let i = 0; i < STEADY_FRAMES - 1; i++) frame(READY);
    expect(frame({ ...READY, roadsIdle: false }).lift).toBeNull();
    for (let i = 0; i < STEADY_FRAMES; i++) expect(frame(READY).lift).toBeNull();
    expect(frame(READY).lift).toBe("ready");
  });

  it("always lifts by 20 s, on the last frame before it (its fade then ends by 20 s + the fade), naming what is missing", () => {
    const { arrival, frame } = driver(100);
    const stuck = { ...READY, roadData: false, roadsIdle: false };
    let lift = null;
    let frames = 0;
    while (lift === null) {
      lift = frame(stuck).lift;
      frames++;
    }
    expect(lift).toBe("timeout");
    expect(frames).toBe(ARRIVAL_TIMEOUT_MS / 100 - 1);
    expect(arrival.clockMs + 100 + FADE_MS).toBeLessThanOrEqual(ARRIVAL_TIMEOUT_MS + FADE_MS);
    expect(arrival.missing(stuck)).toEqual(["roadData", "roadsIdle"]);
  });

  it("counts every frame in full, however long: its 20 s are the wall's on a busy page", () => {
    const { arrival, frame } = driver(20);
    frame(NOTHING, 400);
    frame(NOTHING, 1_400);
    expect(arrival.clockMs).toBe(1_800);
    let wall = 1_800;
    let lift = null;
    while (lift === null) {
      lift = frame(NOTHING, 1_400).lift;
      wall += 1_400;
    }
    expect(lift).toBe("timeout");
    expect(arrival.clockMs).toBe(wall);
    expect(wall).toBeLessThanOrEqual(ARRIVAL_TIMEOUT_MS);
    expect(wall).toBeGreaterThan(ARRIVAL_TIMEOUT_MS - 2 * 1_400);
  });

  it("cuts a finish 1.5 s of the wall's time after its first frame when its frames run over 1 s", () => {
    const { arrival, frame } = driver(3_000, "start");
    frame(READY);
    expect(frame({ ...READY, trafficShare: 0 }).lift).toBeNull();
    expect(frame({ ...READY, trafficShare: 0 }).lift).toBe("ready");
    const finishedAfterMs = (arrival.gatesMs.finish ?? 0) - (arrival.gatesMs.onStreet ?? 0);
    expect(finishedAfterMs).toBe(2 * 3_000);
  });

  it("does not lift on the frame right after the town's first draw: its cap starts once that frame is over", () => {
    const { arrival, frame } = driver(20, "start");
    frame(READY);
    expect(frame(READY, 1_600).lift).toBeNull();
    expect(frame(READY).lift).toBeNull();
    let lift = null;
    while (lift === null) lift = frame(READY).lift;
    expect(lift).toBe("ready");
    const afterDrawMs = (arrival.gatesMs.finish ?? 0) - (arrival.gatesMs.onStreet ?? 0) - 1_600;
    expect(afterDrawMs).toBeGreaterThanOrEqual(STEADY_FRAMES * 20);
    expect(afterDrawMs).toBeLessThanOrEqual(FINISH_CAP_MS + 20);
  });

  it("does not count the time the tab was hidden: it comes back from a minute away still loading", () => {
    const { arrival, frame } = driver(20);
    frame(NOTHING, 500);
    arrival.skipHidden(700, 60_700);
    expect(frame(NOTHING, 60_500).lift).toBeNull();
    expect(arrival.clockMs).toBe(1_000);
  });

  it("skips none of the hidden time its own frames ran through (a page that kept drawing hidden)", () => {
    const { arrival, frame } = driver(20);
    frame(NOTHING, 500);
    frame(NOTHING, 10_000);
    arrival.skipHidden(1_000, 10_500);
    frame(NOTHING, 100);
    expect(arrival.clockMs).toBe(10_600);
  });

  it("waits for the town for 12 s on its clock, then lifts without it, saying town_timeout", () => {
    const { arrival, frame } = driver(100);
    frame({ ...NOTHING, town: 0.6 });
    const short = { ...READY, town: 0.7 };
    let lift = null;
    while (arrival.clockMs + 100 < TOWN_CAP_MS) expect(frame(short).lift).toBeNull();
    while (lift === null) lift = frame(short).lift;
    expect(lift).toBe("town_timeout");
    expect(arrival.clockMs).toBeLessThanOrEqual(TOWN_CAP_MS + FINISH_CAP_MS + 100);
  });

  it("waits for the town round the car's street after landing on it before the town was in (the street first)", () => {
    const { frame } = driver(20);
    frame({ ...NOTHING, roadData: true, town: 0.3 });
    for (let i = 0; i < 200; i++) expect(frame({ ...READY, town: 0.6 }).lift).toBeNull();
    let lift = null;
    while (lift === null) lift = frame(READY).lift;
    expect(lift).toBe("ready");
  });

  it("waits for the town again when it was in at the landing and the car was then put elsewhere", () => {
    const { frame } = driver(20);
    frame(READY);
    for (let i = 0; i < 200; i++) expect(frame({ ...READY, town: 0.8 }).lift).toBeNull();
  });

  it("lifts once the first draw's spikes have left the window on a busy machine, before the 1.5 s cap", () => {
    const { arrival, frame } = driver(20);
    frame(READY);
    // The first draw (500 ms), one more long frame (183 ms: over twice the busy frames' median), then the
    // busy machine's own pace.
    const busy = [500, 183, 83, 67, 100, 67, 83, 67, 100, 67, 83, 67, 100, 67, 83];
    let lift = null;
    for (const ms of busy) {
      lift = frame(READY, ms).lift;
      if (lift !== null) break;
    }
    expect(lift).toBe("ready");
    const finishedAfterMs = (arrival.gatesMs.finish ?? 0) - (arrival.gatesMs.onStreet ?? 0);
    expect(finishedAfterMs).toBeLessThan(FINISH_CAP_MS);
    expect(finishedAfterMs).toBe(500 + 183 + 83 + 67 + 100 + 67 + 83 + 67 + 100 + 67);
  });

  it("holds the finish while a spike is in its window", () => {
    const { frame } = driver(67);
    frame(READY);
    for (let i = 0; i < 4; i++) frame(READY);
    expect(frame(READY, 183).lift).toBeNull();
    for (let i = 0; i < STEADY_FRAMES - 1; i++) expect(frame(READY).lift).toBeNull();
    expect(frame(READY).lift).toBe("ready");
  });

  it("never takes the bar back, even when a gate is lost again", () => {
    const { frame, views } = driver(20);
    frame({ ...NOTHING, roadData: true, town: 0.5 });
    frame({ ...NOTHING, roadData: true, town: 0.9 });
    frame({ ...NOTHING, roadData: true, town: 0.4 });
    frame({ ...READY, onStreet: false, trafficShare: 0 });
    frame({ ...READY, onStreet: false, roadsIdle: false, trafficShare: 0 });
    frame(NOTHING);
    const bars = views.map((v) => v.progress);
    for (let i = 1; i < bars.length; i++) expect(bars[i]).toBeGreaterThanOrEqual(bars[i - 1]);
    expect(bars.at(-1)).toBeLessThan(1);
    expect(bars.at(-1)).toBeGreaterThan(0.5);
  });

  it("does not count the road work as done before the place's roads arrived (idle before the load starts)", () => {
    const { frame } = driver(20, "start");
    const view = frame({ ...READY, roadData: false });
    expect(view.progress).toBeCloseTo(0.35 + 0.1 + 0.1, 5);
    expect(view.stage).toBe("roads");
  });

  it("says the first thing still missing: roads, town (with its share), install, street", () => {
    const { frame } = driver(20);
    expect(frame({ ...NOTHING, town: 0.42 }).stage).toBe("roads");
    expect(frame({ ...NOTHING, roadData: true, town: 0.426 })).toMatchObject({
      stage: "town",
      townPercent: 42,
    });
    expect(frame({ ...READY, roadsIdle: false }).stage).toBe("install");
    expect(frame({ ...READY, onStreet: false }).stage).toBe("street");
    expect(frame({ ...READY, town: 0.9999 }).townPercent).toBe(99);
  });

  it("does not show or count the last place's town before this place's load begins", () => {
    const { arrival, frame } = driver(20);
    expect(frame({ ...NOTHING, town: 1 })).toMatchObject({ progress: 0, stage: "roads", townPercent: 0 });
    expect(frame({ ...NOTHING, roadData: true, roadsIdle: false, town: 1 })).toMatchObject({
      stage: "town",
      townPercent: 0,
    });
    expect(arrival.gatesMs.town).toBeUndefined();
    expect(frame({ ...NOTHING, roadData: true, roadsIdle: false, town: 0.3 })).toMatchObject({
      townPercent: 30,
    });
  });

  it("times a gate lost and met again from its last meeting (the town after the car's placing)", () => {
    const { arrival, frame } = driver(20);
    frame({ ...READY, roadsIdle: false });
    expect(arrival.gatesMs.town).toBe(20);
    frame({ ...READY, roadsIdle: false, town: 0.5 });
    frame({ ...READY, roadsIdle: false });
    expect(arrival.gatesMs.town).toBe(60);
  });

  it("starts over for another place chosen under it: its clock, its gates and its bar", () => {
    const { arrival, frame } = driver(100);
    for (let i = 0; i < 150; i++) frame({ ...READY, roadsIdle: false });
    arrival.retarget("warp", "浅草駅", 15_000);
    expect(arrival).toMatchObject({ label: "浅草駅", clockMs: 0, lifted: null });
    expect(arrival.gatesMs).toEqual({});
    const view = arrival.step(15_100, NOTHING);
    expect(view.progress).toBe(0);
    expect(view.lift).toBeNull();
  });
});

describe("a finish's window of frames with no spike in it (isCalm)", () => {
  it("takes a busy machine's frames as they are (50–100 ms, none twice the median)", () => {
    expect(isCalm([67, 83, 50, 100, 67, 83, 67, 100])).toBe(true);
  });

  it("finds a spike in any frame over 100 ms, however long the others are", () => {
    expect(isCalm([83, 83, 100, 83, 117, 83, 100, 83])).toBe(false);
    expect(isCalm([150, 150, 150, 150, 150, 150, 150, 150])).toBe(false);
    expect(isCalm([SPIKE_CEILING_MS, 83, 83, 83, 83, 83, 83, 83])).toBe(true);
  });

  it("finds a spike at twice the window's median or more", () => {
    expect(isCalm([40, 40, 40, 40, 40, 40, 40, 80])).toBe(false);
    expect(isCalm([40, 40, 40, 40, 40, 40, 40, 79])).toBe(true);
  });

  it("never calls a frame of 50 ms or less a spike (a fast machine's 16 ms frames and a 45 ms one)", () => {
    expect(isCalm([16, 16, 17, 16, 45, 16, 17, 16])).toBe(true);
    expect(isCalm([16, 16, 17, 16, 60, 16, 17, 16])).toBe(false);
  });
});
