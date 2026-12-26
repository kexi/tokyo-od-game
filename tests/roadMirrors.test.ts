import { describe, expect, it } from "vitest";
import {
  Matrix4,
  PerspectiveCamera,
  PlaneGeometry,
  RenderTarget,
  Scene,
  Vector3,
  type WebGPURenderer,
} from "../src/gpu";
import { mirrorAim, MIRROR_MIDDLE } from "../src/world/kerbsidePlan";
import { aimRoadMirror, RoadMirrors } from "../src/world/roadMirrors";

function crossing(sign: number) {
  const { yaw, tilt } = mirrorAim(new Vector3(), new Vector3(0, 0, 6.5), new Vector3(sign * 25, 0, 2.5));
  return new Matrix4()
    .makeRotationY(yaw)
    .multiply(new Matrix4().makeTranslation(0, MIRROR_MIDDLE, 0))
    .multiply(new Matrix4().makeRotationX(tilt))
    .multiply(new Matrix4().makeTranslation(0, -MIRROR_MIDDLE, 0));
}

function street() {
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 1, 0.1, 200);
  camera.position.set(0, 1.2, 6.5);
  const mirrors = new RoadMirrors(scene, new PlaneGeometry(0.8, 0.8));
  const main = new RenderTarget(40, 40);
  let target = main;
  const pictures: RenderTarget[] = [];
  const renderer = {
    samples: 1,
    autoClear: false,
    getRenderTarget: () => target,
    setRenderTarget: (t: RenderTarget) => {
      target = t;
    },
    render: () => {
      expect(scene.children.every((o) => !o.visible)).toBe(true);
      pictures.push(target);
    },
  } as unknown as WebGPURenderer;
  const draw = (faces: Matrix4[], time: number, simple = false) =>
    mirrors.render(renderer, camera, faces, time, simple);
  return { camera, mirrors, renderer, main, draw, pictures, scene };
}

describe("カーブミラー", () => {
  it("左右の鏡が交差道路の各方向を映し、運転者の横移動に反射方向が追従する", () => {
    for (const sign of [-1, 1]) {
      const camera = new PerspectiveCamera();
      const face = crossing(sign);
      const eye = new Vector3(0, 1.2, 6.5);
      aimRoadMirror(face, eye, camera);
      const reflected = camera.getWorldDirection(new Vector3());
      expect(sign * reflected.x).toBeGreaterThan(0.97);
      expect(reflected.y).toBeLessThan(0);
      eye.x += 1;
      aimRoadMirror(face, eye, camera);
      expect(camera.getWorldDirection(new Vector3()).distanceTo(reflected)).toBeGreaterThan(0.1);
    }
  });

  it("遠方・画角外・裏側ではパスもテクスチャも増えない", () => {
    const { draw, pictures, scene } = street();
    draw(
      [
        new Matrix4().makeTranslation(0, 0, -50),
        new Matrix4().makeTranslation(20, 0, 0),
        new Matrix4().makeRotationY(Math.PI),
      ],
      10,
    );
    expect(pictures).toHaveLength(0);
    expect(scene.children).toHaveLength(0);
  });

  it("同じ柱の2面は交互に描き、反射中の再帰を防ぎながら目標とクリア設定を復元する", () => {
    const { draw, pictures, scene, renderer, main } = street();
    const pair = [crossing(1), crossing(-1)];
    draw(pair, 0);
    expect(scene.children.filter((m) => m.visible)).toHaveLength(1);
    draw(pair, 16);
    expect(scene.children.filter((m) => m.visible)).toHaveLength(2);
    draw(pair, 79);
    expect(pictures).toHaveLength(2);
    expect(pictures[0]).not.toBe(pictures[1]);
    expect(pictures[0].width).toBe(256);
    draw(pair, 80);
    expect(pictures[2]).toBe(pictures[0]);
    expect(renderer.getRenderTarget()).toBe(main);
    expect(renderer.autoClear).toBe(false);
    draw([], 90);
    expect(scene.children.every((m) => !m.visible)).toBe(true);
  });

  it("簡易設定の更新は低頻度・低解像度で、原点の切替後はすぐ再描画する", () => {
    const { draw, pictures, mirrors } = street();
    const face = [crossing(1)];
    draw(face, 0, true);
    draw(face, 149, true);
    expect(pictures).toHaveLength(1);
    expect(pictures[0].width).toBe(128);
    mirrors.reset();
    draw(face, 150, true);
    mirrors.reset();
    draw(face, 151, true);
    expect(pictures).toHaveLength(3);
    expect(pictures[2]).toBe(pictures[0]);
    draw(face, 251, false);
    expect(pictures[3]).toBe(pictures[0]);
    expect(pictures[3].width).toBe(256);
  });

  it("描画失敗時も本画面に戻り、未描画の鏡像は見せない", () => {
    const { draw, renderer, scene, main } = street();
    renderer.render = () => {
      throw new Error("fixture");
    };
    expect(() => draw([crossing(1)], 0)).toThrow("fixture");
    expect(renderer.getRenderTarget()).toBe(main);
    expect(renderer.autoClear).toBe(false);
    expect(scene.children[0].visible).toBe(false);
  });
});
