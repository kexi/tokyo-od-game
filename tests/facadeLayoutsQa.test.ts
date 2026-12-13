import { describe, expect, it } from "vitest";
import {
  orphanedKeys,
  STAND_IN_NAME as QA_STAND_IN_NAME,
  summarizeBuilds,
  uncoveredKeys,
  type Build,
} from "../scripts/qa/facade-layouts";
import { STAND_IN_NAME } from "../src/world/facadeShaderLayouts";

const build = (over: Partial<Build>): Build => ({
  at: 100,
  ms: 10,
  sync: true,
  facade: true,
  shadow: false,
  near: true,
  geometryKey: "_batchid,4,1,facade,2,normal,3,position,3,index,",
  cacheKey: 1,
  context: 3,
  ...over,
});

describe("measure-facade-layouts' analysis (scripts/qa/facade-layouts.ts)", () => {
  it("tells the stand-ins by the same mesh name the game gives them", () => {
    expect(QA_STAND_IN_NAME).toBe(STAND_IN_NAME);
  });

  it("splits the façade's builds in a scene by sync/async, pass and tile or stand-in, and counts the tiles' layouts", () => {
    const builds = [
      build({ ms: 20 }),
      build({ ms: 0.5, shadow: true }),
      build({
        ms: 18,
        sync: false,
        near: false,
        geometryKey: "_feature_id_0,2,1,facade,2,normal,3,position,3,index,",
      }),
      build({ ms: 7, facade: false, geometryKey: null, cacheKey: null }),
      // Outside the scene: not counted.
      build({ at: 400, ms: 99 }),
    ];
    const summary = summarizeBuilds(builds, 0, 300);
    expect(summary.facade.near.syncMain).toEqual({ n: 1, ms: 20, maxMs: 20 });
    expect(summary.facade.near.syncShadow).toEqual({ n: 1, ms: 0.5, maxMs: 0.5 });
    expect(summary.facade.standIn.asyncMain).toEqual({ n: 1, ms: 18, maxMs: 18 });
    expect(summary.facade.standIn.syncMain.n).toBe(0);
    expect(summary.other.sync).toEqual({ n: 1, ms: 7, maxMs: 7 });
    // The stand-in's own layout is not a tile's.
    expect(summary.layouts).toEqual({ "_batchid,4,1,facade,2,normal,3,position,3,index,": 2 });
  });

  it("names the tiles' main-pass keys no stand-in holds, and the stand-ins' keys three's cache no longer hands out", () => {
    const snapshot = {
      near: { "main:1:3": 40, "main:2:3": 10, "shadow:9:4": 1 },
      standIn: { "main:1:3": 1, "main:5:3": 1 },
      standInCached: { "main:1:3": true, "main:5:3": false },
    };
    expect(uncoveredKeys(snapshot)).toEqual(["main:2:3"]);
    expect(orphanedKeys(snapshot)).toEqual(["main:5:3"]);
  });
});
