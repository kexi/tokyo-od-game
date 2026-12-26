import { seededRandom } from "../diagnostics";
import {
  BufferAttribute,
  DoubleSide,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Scene,
  Vector3,
} from "../gpu";
import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dot,
  fract,
  length,
  max,
  positionGeometry,
  sin,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} from "../gpu/shader";

// A repeating field in local world space. A camera travelling down a street passes through
// the flakes instead of taking the cloud with it. Keep its diameter greater than the fade.
const WIDTH = 40;
const COUNT = 22000;

function snowGeometry() {
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  // Do not advance the session's random stream when the first snowy frame arrives.
  const random = seededRandom(0x53a1c);
  const seeds = Float32Array.from({ length: COUNT * 4 }, () => random());
  geometry.setAttribute("flake", new InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = COUNT;
  return geometry;
}

/** One quad per flake, in a single draw. Only the time, exposure and shelter change. */
export class Snowfall {
  private readonly state = uniform(new Vector3());
  readonly mesh: Mesh<InstancedBufferGeometry, MeshBasicNodeMaterial>;

  constructor(scene: Scene) {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    material.name = "snowfall";
    material.fog = false;
    const seed = attribute<"vec4">("flake", "vec4");
    const t = this.state.x;
    const scale = seed.w;
    const phase = seed.y.mul(6.283).add(t.mul(scale.add(0.7)));
    const speed = scale.mul(0.95).add(0.65);
    const drift = vec3(
      t.mul(0.44).add(sin(phase).mul(0.23)),
      t.mul(speed).negate(),
      t.mul(0.12).add(sin(phase.mul(0.73).add(seed.x.mul(6.283))).mul(0.19)),
    );
    const ray = fract(seed.xyz.add(drift.sub(cameraPosition).div(WIDTH)))
      .sub(0.5)
      .mul(WIDTH);
    const distance = length(ray);
    // A small clearance at the eye keeps flakes out of the driver’s seat. Fade before
    // wrapping in every direction. The depth buffer hides flakes behind solid objects.
    const fade = smoothstep(1.2, 2.4, distance).mul(smoothstep(12, 19.9, distance).oneMinus());
    const view = cameraViewMatrix.mul(vec4(ray, 0)).xyz;
    const size = max(scale.mul(0.015).add(0.006), distance.mul(0.00175));
    const corner = positionGeometry.xy;
    material.vertexNode = cameraProjectionMatrix.mul(vec4(view.add(vec3(corner.mul(size), 0)), 1));
    const edge = varying(corner);
    const disc = smoothstep(0.03, 1, dot(edge, edge)).oneMinus();
    material.opacityNode = disc.mul(varying(fade.mul(scale.mul(0.5).add(0.42)))).mul(this.state.y);
    material.colorNode = vec3(0.9, 0.96, 1).mul(this.state.z);
    this.mesh = new Mesh(snowGeometry(), material);
    this.mesh.name = "snowfall";
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  update(dt: number, open: number, night: number) {
    this.mesh.visible = open > 0.01;
    if (!this.mesh.visible) return;
    const value = this.state.value;
    value.set(value.x + dt, open, 1.3 - 0.88 * night);
  }
}
