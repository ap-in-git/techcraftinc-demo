import * as THREE from 'three';
import { ARENA_ASPECT } from '../materials/palette';

/**
 * Y rotation that aligns a mesh's local +Z axis with the outward radial
 * direction of the ellipse at parametric angle `t`. Local +X becomes tangent.
 */
export function radialRotation(t: number, aspect = ARENA_ASPECT): number {
  return Math.atan2(Math.cos(t), aspect * Math.sin(t));
}

export function ellipsePoint(radius: number, t: number, y = 0, aspect = ARENA_ASPECT): [number, number, number] {
  return [radius * Math.cos(t), y, radius * aspect * Math.sin(t)];
}

/** Ramanujan approximation of an ellipse perimeter (radius = x radius). */
export function ellipsePerimeter(radius: number, aspect = ARENA_ASPECT): number {
  const a = radius;
  const b = radius * aspect;
  return Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
}

/** Signed angular distance to the nearest aisle centre (radians). */
export function distanceToNearestAisle(t: number, aisleCount: number, offset = 0): number {
  const sector = (Math.PI * 2) / aisleCount;
  let local = (t - offset) % sector;
  if (local < 0) local += sector;
  return Math.min(local, sector - local);
}

/**
 * Builds an elliptical annulus geometry in the XZ plane, normalized so the
 * outer radius is 1. Scale the mesh by [outerR, outerR * aspect, 1].
 */
export function createEllipseAnnulus(innerRatio: number, segments = 128): THREE.RingGeometry {
  const geometry = new THREE.RingGeometry(innerRatio, 1, segments, 1);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/** Elliptical disc in the XZ plane; scale the mesh by [outerR, 1, outerR * aspect]. */
export function createEllipseDisc(segments = 96): THREE.CircleGeometry {
  const geometry = new THREE.CircleGeometry(1, segments);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/** A single-row instanced mesh helper for static transforms. */
export interface InstanceTransform {
  position: [number, number, number];
  rotationY?: number;
  scale?: [number, number, number] | number;
  color?: THREE.ColorRepresentation;
}

export function applyInstanceTransforms(
  mesh: THREE.InstancedMesh,
  transforms: InstanceTransform[],
): void {
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  transforms.forEach((transform, index) => {
    dummy.position.set(...transform.position);
    dummy.rotation.set(0, transform.rotationY ?? 0, 0);
    if (typeof transform.scale === 'number') {
      dummy.scale.setScalar(transform.scale);
    } else if (transform.scale) {
      dummy.scale.set(...transform.scale);
    } else {
      dummy.scale.set(1, 1, 1);
    }
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);

    if (transform.color !== undefined) {
      color.set(transform.color);
      mesh.setColorAt(index, color);
    }
  });

  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
}

export function varyColor(base: string, amount: number, random: () => number): THREE.Color {
  const color = new THREE.Color(base);
  const delta = (random() - 0.5) * 2 * amount;
  color.offsetHSL(0, 0, delta);
  return color;
}

export function createSeededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}
