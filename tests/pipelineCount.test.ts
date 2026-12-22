import { describe, expect, it } from "vitest";
import { COUNT_PIPELINES, countKinds, pipelineKind } from "../scripts/qa/pipelineCount";

const colour = { targets: [{ format: "rgba16float" }] };
const instanced = { buffers: [{ stepMode: "vertex" }, { stepMode: "instance" }] };

describe("the render pipelines' kinds (scripts/qa/pipelineCount.ts)", () => {
  it("names a pipeline by the material it was first built for", () => {
    const kind = (label: string) => pipelineKind({ label, vertex: { buffers: [] }, fragment: colour });
    expect(kind("FacadeMaterial:plateau-facade-lit")).toBe("facade");
    expect(kind("far-facade")).toBe("farFacade");
    expect(kind("StreetMaterial:street-road-true-high")).toBe("road");
    expect(kind("MeshStandardNodeMaterial")).toBe("other");
    expect(pipelineKind({ label: "lamp", vertex: instanced, fragment: colour })).toBe("instanced");
  });

  it("puts the shadow pass in front, told by drawing no colour", () => {
    // A cut-out caster keeps a fragment stage for its discard, with no target.
    expect(pipelineKind({ label: "far-facade" })).toBe("shadow:farFacade");
    expect(pipelineKind({ label: "leaf", vertex: instanced, fragment: { targets: [] } })).toBe(
      "shadow:instanced",
    );
  });

  it("counts the kinds inside a window only", () => {
    const at = [5, 10, 15, 30];
    const kinds = ["facade", "shadow:facade", "facade", "terrain"];
    expect(countKinds(at, kinds, 0, 20)).toEqual({ facade: 2, "shadow:facade": 1 });
    expect(countKinds(at, undefined, 20, 40)).toEqual({ "?": 1 });
    // The window's right end is open: a pipeline at its end belongs to the next window.
    expect(countKinds(at, kinds, 0, 15)).toEqual({ facade: 1, "shadow:facade": 1 });
  });

  it("counts what a device makes, in the page's own JS (no TS types left in the counter's source)", async () => {
    const made: string[] = [];
    const device = {
      createRenderPipeline: (d: { label?: string }) => made.push(`draw ${d.label}`),
      createRenderPipelineAsync: async (d: { label?: string }) => made.push(`ahead ${d.label}`),
    };
    const page: Record<string, any> = { __game: {} };
    const count = new Function("window", `return ${COUNT_PIPELINES}`);
    expect(count(page)).toBe(false);
    page.__game.renderer = { device };
    expect(count(page)).toBe(true);
    // A second call leaves the one wrap in place.
    expect(count(page)).toBe(true);
    device.createRenderPipeline({ label: "far-facade" });
    await device.createRenderPipelineAsync({ label: "water" });
    expect(made).toEqual(["draw far-facade", "ahead water"]);
    expect(page.__pipelines).toMatchObject({
      n: 2,
      kinds: ["shadow:farFacade", "shadow:other"],
      labels: ["far-facade", "water"],
      sync: [true, false],
    });
  });
});
