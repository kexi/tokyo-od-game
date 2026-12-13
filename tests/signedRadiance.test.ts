import { Mesh, PerspectiveCamera, PlaneGeometry, Scene } from "three";
import { MeshBasicNodeMaterial, WebGPURenderer } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { SignedBasicMaterial, UntonemappedBasicMaterial } from "../src/render/untonemapped";

type Builder = {
  scene: Scene;
  camera: PerspectiveCamera;
  material: MeshBasicNodeMaterial;
  context: { material?: MeshBasicNodeMaterial };
  build(): void;
  fragmentShader: string;
};

/** The fragment shader three makes of `material`, without a GPU (knowledge/webgpu-migration.md). */
function fragmentOf(material: MeshBasicNodeMaterial, forceWebGL: boolean): string {
  const canvas = {
    style: {},
    addEventListener: () => {},
    width: 1,
    height: 1,
  } as unknown as HTMLCanvasElement;
  const renderer = new WebGPURenderer({ canvas, forceWebGL });
  Object.assign(renderer, { hasFeature: () => false, hasCompatibility: () => true });
  const mesh = new Mesh(new PlaneGeometry(), material);
  const backend = renderer.backend as unknown as { createNodeBuilder(m: Mesh, r: WebGPURenderer): Builder };
  const builder = backend.createNodeBuilder(mesh, renderer);
  builder.scene = new Scene();
  builder.camera = new PerspectiveCamera();
  builder.material = material;
  builder.context.material = material;
  builder.build();
  return builder.fragmentShader;
}
/** The expression the shader writes to the frame: the last value given to its output variable. */
function written(shader: string): string {
  const variable = /(?:output\.color|fragColor) = (\w+);/.exec(shader)?.[1];
  return new RegExp(`\\b${variable} = (.+);`).exec(shader)?.[1] ?? "";
}

// The frame is a signed half float; AgX shows a lamp's colour from a radiance with a negative channel.
describe.each([
  ["WGSL", false],
  ["GLSL (WebGL 2)", true],
] as const)("the lamps' and the mirrors' radiance in %s", (_, isWebGL) => {
  // rgb straight from a variable; three's clamp may stay on the alpha.
  const SIGNED = /^vec4(?:<f32>)?\( \w+, max\(/;

  it("is written signed, not clamped to 0 by three's NodeMaterial", () => {
    for (const material of [new SignedBasicMaterial(), new UntonemappedBasicMaterial()])
      expect(written(fragmentOf(material, isWebGL))).toMatch(SIGNED);
  });

  it("would be clamped without it (so this test sees what it is for)", () => {
    expect(written(fragmentOf(new MeshBasicNodeMaterial(), isWebGL))).toMatch(/^max\(/);
  });
});
