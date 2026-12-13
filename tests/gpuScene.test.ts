import { expect, it } from "vitest";
import {
  BoxGeometry,
  BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  PlaneGeometry,
} from "../src/gpu/geometry";
import { MeshBasicMaterial } from "../src/gpu/material";
import { Frustum, Matrix4, Vector2, Vector3 } from "../src/gpu/math";
import { Group, InstancedMesh, Mesh, PerspectiveCamera, Raycaster, Scene } from "../src/gpu/scene";

it("retains shared geometry but separates the pose, visibility and metadata of cloned model parts", () => {
  const scene = new Scene(),
    root = new Group(),
    part = new Mesh(new BoxGeometry());
  part.name = "wheel";
  part.position.z = 2;
  part.userData.shared = true;
  root.add(part);
  const clone = root.clone();
  clone.rotation.y = Math.PI / 2;
  const wheel = clone.getObjectByName("wheel") as Mesh;
  wheel.visible = false;
  wheel.userData.shared = false;
  expect(wheel.geometry).toBe(part.geometry);
  expect(part.visible).toBe(true);
  expect(part.userData.shared).toBe(true);
  scene.add(root, clone);
  scene.position.set(100, 0, 0);
  expect(wheel.getWorldPosition(new Vector3()).x).toBeCloseTo(102);
  expect(part.getWorldPosition(new Vector3()).z).toBeCloseTo(2);
  root.add(wheel);
  expect(clone.children).toHaveLength(0);
  expect(wheel.getWorldPosition(new Vector3()).x).toBeCloseTo(100);
  expect(() => wheel.add(scene)).toThrow();
});

it("keeps a glass proxy's explicit world matrix while the rest of the car follows the parent", () => {
  const car = new Group(),
    glass = new Mesh(new PlaneGeometry());
  glass.matrixWorldAutoUpdate = glass.matrixAutoUpdate = false;
  glass.matrixWorld.makeTranslation(1, 2, 3);
  car.add(glass);
  car.position.z = 10;
  car.updateMatrixWorld(true);
  expect(glass.matrixWorld.elements).toEqual(new Matrix4().makeTranslation(1, 2, 3).elements);
});

it("projects a picked model face correctly after mirroring the model and rotating the camera", () => {
  const root = new Group();
  const mesh = new Mesh(new BoxGeometry(1, 2, 4), new MeshBasicMaterial());
  root.add(mesh);
  root.scale.x = -1;
  root.position.x = 20;
  root.updateMatrixWorld();
  const camera = new PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(20, 0, 10);
  camera.lookAt(root.position);
  const ray = new Raycaster();
  ray.setFromCamera(new Vector2(), camera);
  const hit = ray.intersectObject(root)[0];
  expect(hit.point.z).toBeCloseTo(2);
  expect(hit.distance).toBeCloseTo(8);
  root.visible = false;
  expect(ray.intersectObject(root)).toHaveLength(0);
});

it("keeps the sign face in material slot 4 with its outward normal along +Z", () => {
  const geometry = new BoxGeometry(3, 2, 0.1);
  const { start, count, materialIndex } = geometry.groups[4];
  expect(materialIndex).toBe(4);
  expect(count).toBe(6);
  for (let i = start; i < start + count; i++) {
    const j = geometry.index!.getX(i);
    expect(geometry.attributes.position.getZ(j)).toBeCloseTo(0.05);
    expect(geometry.attributes.normal.getZ(j)).toBe(1);
  }
});

it("winds the lamp housing, tapered pole and arrow triangles consistently with their normals", () => {
  for (const geometry of [
    new BoxGeometry(),
    new CylinderGeometry(0.1, 0.2, 3, 8),
    new ExtrudeGeometry(
      [
        [0, 0],
        [0, 2],
        [1, 1],
      ],
      0.2,
      0.04,
    ),
  ]) {
    const { position, normal } = geometry.attributes;
    const at = (i: number) => geometry.index?.getX(i) ?? i;
    const read = (i: number) => new Vector3().fromBufferAttribute(position, at(i));
    const n = geometry.index?.count ?? position.count;
    for (let i = 0; i < n; i += 3) {
      const a = read(i),
        b = read(i + 1),
        c = read(i + 2);
      const expected = new Vector3().fromBufferAttribute(normal, at(i));
      expect(b.sub(a).cross(c.sub(a)).dot(expected)).toBeGreaterThan(0);
    }
  }
});

it("gives a geometry with no positions yet no bounds, and culling draws its mesh", () => {
  // A mesh whose geometry is still being prepared (water.ts smallObjects met one every frame).
  const empty = new BufferGeometry();
  expect(() => empty.computeBoundingSphere()).not.toThrow();
  expect(() => empty.computeBoundingBox()).not.toThrow();
  expect(empty.boundingSphere).toBeNull();
  expect(empty.boundingBox).toBeNull();
  const frustum = new Frustum();
  expect(frustum.intersectsObject(new Mesh(empty, new MeshBasicMaterial()))).toBe(true);
  const instanced = new InstancedMesh(new BufferGeometry(), new MeshBasicMaterial(), 2);
  expect(() => instanced.computeBoundingSphere()).not.toThrow();
  expect(instanced.boundingSphere).toBeNull();
});
