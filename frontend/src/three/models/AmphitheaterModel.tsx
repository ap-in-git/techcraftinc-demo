import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ARENA_ASPECT } from '../materials/palette';
import { createStoneTexture } from '../materials/textures';
import {
  applyInstanceTransforms,
  createEllipseAnnulus,
  createEllipseDisc,
  createSeededRandom,
  distanceToNearestAisle,
  ellipsePerimeter,
  radialRotation,
  varyColor,
  type InstanceTransform,
} from './geometry';

const CAVEA = {
  inner: 10.15,
  steps: 14,
  stepDepth: 0.318,
  firstY: 0.9,
  rise: 0.34,
  aisles: 16,
};

const FACADE = {
  radius: 14.95,
  bays: 56,
  storyY: [0, 2.03, 4.06],
  frameHeight: 1.94,
  atticBase: 6.05,
  atticHeight: 1.54,
};

interface InstancesProps {
  transforms: InstanceTransform[];
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

function Instances({ transforms, geometry, material, castShadow = false, receiveShadow = false }: InstancesProps) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    if (ref.current) applyInstanceTransforms(ref.current, transforms);
  }, [transforms]);

  return (
    <instancedMesh
      ref={ref}
      args={[geometry, material, transforms.length]}
      castShadow={castShadow}
      receiveShadow={receiveShadow}
      frustumCulled={false}
    />
  );
}

function createArchFrameGeometry(): THREE.ExtrudeGeometry {
  const width = 0.96;
  const height = FACADE.frameHeight;
  const openingWidth = 0.66;
  const openingBottom = 0.12;
  const springY = 1.1;
  const radius = openingWidth / 2;

  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(width / 2, height);
  shape.lineTo(-width / 2, height);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-openingWidth / 2, openingBottom);
  hole.lineTo(-openingWidth / 2, springY);
  hole.absarc(0, springY, radius, Math.PI, 0, true);
  hole.lineTo(openingWidth / 2, openingBottom);
  hole.closePath();
  shape.holes.push(hole);

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: 0.36,
    bevelEnabled: false,
    curveSegments: 14,
    steps: 1,
  });
  geometry.translate(0, 0, -0.18);
  geometry.computeVertexNormals();
  return geometry;
}

function buildCaveaSeats(): InstanceTransform[] {
  const random = createSeededRandom(2027);
  const transforms: InstanceTransform[] = [];
  const baseColor = '#b29f86';

  for (let step = 0; step < CAVEA.steps; step += 1) {
    const inner = CAVEA.inner + step * CAVEA.stepDepth;
    const radius = inner + CAVEA.stepDepth * 0.58;
    const topY = CAVEA.firstY + step * CAVEA.rise;
    const count = Math.floor(ellipsePerimeter(radius) / 0.34);
    const offset = (step % 2) * (Math.PI / count);
    const aisleHalfAngle = 0.15 / radius;

    for (let i = 0; i < count; i += 1) {
      const t = (i / count) * Math.PI * 2 + offset;
      if (distanceToNearestAisle(t, CAVEA.aisles, Math.PI / CAVEA.aisles) < aisleHalfAngle) continue;

      transforms.push({
        position: [radius * Math.cos(t), topY + 0.14, radius * ARENA_ASPECT * Math.sin(t)],
        rotationY: radialRotation(t),
        color: varyColor(baseColor, 0.1, random),
      });
    }
  }
  return transforms;
}

function buildCaveaStairs(): InstanceTransform[] {
  const transforms: InstanceTransform[] = [];
  const sector = (Math.PI * 2) / CAVEA.aisles;

  for (let step = 0; step < CAVEA.steps; step += 1) {
    const inner = CAVEA.inner + step * CAVEA.stepDepth;
    const radius = inner + CAVEA.stepDepth * 0.5;
    const topY = CAVEA.firstY + step * CAVEA.rise;

    for (let aisle = 0; aisle < CAVEA.aisles; aisle += 1) {
      const t = Math.PI / CAVEA.aisles + aisle * sector;
      transforms.push({
        position: [radius * Math.cos(t), topY + 0.022, radius * ARENA_ASPECT * Math.sin(t)],
        rotationY: radialRotation(t),
      });
    }
  }
  return transforms;
}

function buildFacadeTransforms(): {
  arches: InstanceTransform[];
  shafts: InstanceTransform[];
  capitals: InstanceTransform[];
  bases: InstanceTransform[];
  pilasters: InstanceTransform[];
  windows: InstanceTransform[];
} {
  const random = createSeededRandom(730);
  const arches: InstanceTransform[] = [];
  const shafts: InstanceTransform[] = [];
  const capitals: InstanceTransform[] = [];
  const bases: InstanceTransform[] = [];
  const pilasters: InstanceTransform[] = [];
  const windows: InstanceTransform[] = [];

  const bayAngle = (Math.PI * 2) / FACADE.bays;
  const spacing = ellipsePerimeter(FACADE.radius) / FACADE.bays;
  const archScaleX = spacing / 0.96;

  FACADE.storyY.forEach((storyY, storyIndex) => {
    for (let i = 0; i < FACADE.bays; i += 1) {
      const t = i * bayAngle;
      const rotation = radialRotation(t);
      const cos = Math.cos(t);
      const sin = Math.sin(t);
      const uneven = 1 - (storyIndex === 2 ? 0.025 : 0);

      arches.push({
        position: [FACADE.radius * cos, storyY, FACADE.radius * ARENA_ASPECT * sin],
        rotationY: rotation,
        scale: [archScaleX, uneven, 1],
        color: varyColor('#a48b6a', 0.055, random),
      });

      const columnT = (i + 0.5) * bayAngle;
      const columnCos = Math.cos(columnT);
      const columnSin = Math.sin(columnT);
      const columnR = FACADE.radius + 0.06;
      const x = columnR * columnCos;
      const z = columnR * ARENA_ASPECT * columnSin;
      const columnRotation = radialRotation(columnT);

      shafts.push({
        position: [x, storyY + 0.96, z],
        rotationY: columnRotation,
        color: varyColor('#b09774', 0.04, random),
      });
      capitals.push({
        position: [x, storyY + 1.85, z],
        rotationY: columnRotation,
        color: varyColor('#b9a17f', 0.04, random),
      });
      bases.push({
        position: [x, storyY + 0.055, z],
        rotationY: columnRotation,
        color: varyColor('#ac9472', 0.04, random),
      });
    }
  });

  for (let i = 0; i < FACADE.bays; i += 1) {
    const boundaryT = (i + 0.5) * bayAngle;
    const bayT = i * bayAngle;
    const atticY = FACADE.atticBase + FACADE.atticHeight * 0.5;

    pilasters.push({
      position: [
        (FACADE.radius + 0.08) * Math.cos(boundaryT),
        atticY,
        (FACADE.radius + 0.08) * ARENA_ASPECT * Math.sin(boundaryT),
      ],
      rotationY: radialRotation(boundaryT),
      color: varyColor('#a68d6c', 0.045, random),
    });

    windows.push({
      position: [
        (FACADE.radius + 0.025) * Math.cos(bayT),
        atticY + 0.05,
        (FACADE.radius + 0.025) * ARENA_ASPECT * Math.sin(bayT),
      ],
      rotationY: radialRotation(bayT),
    });
  }

  return { arches, shafts, capitals, bases, pilasters, windows };
}

/**
 * Procedural Colosseum-inspired amphitheatre: stepped cavea, outer arcade with
 * three tiers of arches, engaged columns and the attic storey. Built almost
 * entirely from instanced geometry and flat-shaded details.
 */
export const AmphitheaterModel = memo(function AmphitheaterModel() {
  const archFrames = useMemo(() => buildFacadeTransforms(), []);
  const caveaSeats = useMemo(() => buildCaveaSeats(), []);
  const caveaStairs = useMemo(() => buildCaveaStairs(), []);

  const geometries = useMemo(() => {
    const arch = createArchFrameGeometry();
    const shaft = new THREE.CylinderGeometry(0.1, 0.122, 1.84, 10);
    const stepRiser = new THREE.CylinderGeometry(1, 1, 1, 96, 1, true);
    const stair = new THREE.BoxGeometry(0.34, 0.04, CAVEA.stepDepth + 0.075);
    const caveaSeat = new THREE.BoxGeometry(0.24, 0.26, 0.19);
    const capital = new THREE.BoxGeometry(0.32, 0.12, 0.32);
    const base = new THREE.BoxGeometry(0.35, 0.1, 0.35);
    const pilaster = new THREE.BoxGeometry(0.26, 1.5, 0.16);
    const windowBox = new THREE.BoxGeometry(0.32, 0.48, 0.08);
    return { arch, shaft, stepRiser, stair, caveaSeat, capital, base, pilaster, windowBox };
  }, []);

  const caveaSteps = useMemo(() => {
    return Array.from({ length: CAVEA.steps }, (_, step) => {
      const inner = CAVEA.inner + step * CAVEA.stepDepth;
      const outer = inner + CAVEA.stepDepth;
      const topY = CAVEA.firstY + step * CAVEA.rise;
      return {
        step,
        inner,
        outer,
        topY,
        geometry: createEllipseAnnulus(inner / outer, 128),
      };
    });
  }, []);

  const floorGeometries = useMemo(() => {
    const arenaFloor = createEllipseDisc(96);
    const podiumTrim = createEllipseAnnulus(10.08 / 10.3, 128);
    const terraceRing = createEllipseAnnulus(14.5 / 15.06, 128);
    const atticTop = createEllipseAnnulus(14.62 / 15.34, 128);
    const plinthA = createEllipseAnnulus(14.82 / 16.35, 128);
    const plinthB = createEllipseAnnulus(16.35 / 17.05, 128);
    return { arenaFloor, podiumTrim, terraceRing, atticTop, plinthA, plinthB };
  }, []);

  const materials = useMemo(() => {
    const stoneFine = createStoneTexture({ seed: 12, strength: 0.16, repeat: [1, 1], courses: 5 });
    const stoneWide = createStoneTexture({ seed: 88, strength: 0.2, repeat: [6, 6], courses: 3 });

    const facade = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      map: stoneFine,
      roughness: 0.92,
      metalness: 0.02,
      emissive: new THREE.Color('#2b1c0d'),
      emissiveIntensity: 0.16,
    });
    const trimStone = new THREE.MeshStandardMaterial({
      color: '#b49a77',
      map: stoneFine,
      roughness: 0.88,
      metalness: 0.03,
      emissive: new THREE.Color('#2a1a0c'),
      emissiveIntensity: 0.12,
    });
    const darkBacking = new THREE.MeshStandardMaterial({
      color: '#0f0c09',
      roughness: 1,
      metalness: 0,
      side: THREE.FrontSide,
    });
    const atticWall = new THREE.MeshStandardMaterial({
      color: '#917958',
      map: stoneFine,
      roughness: 0.93,
      metalness: 0.02,
      emissive: new THREE.Color('#26180b'),
      emissiveIntensity: 0.12,
    });
    const windowDark = new THREE.MeshStandardMaterial({
      color: '#0c0907',
      roughness: 1,
      metalness: 0,
    });
    const stepLight = new THREE.MeshStandardMaterial({
      color: '#917d65',
      map: stoneWide,
      roughness: 0.94,
      metalness: 0.02,
      emissive: new THREE.Color('#22160b'),
      emissiveIntensity: 0.1,
    });
    const stepDark = new THREE.MeshStandardMaterial({
      color: '#86735d',
      map: stoneWide,
      roughness: 0.95,
      metalness: 0.02,
      emissive: new THREE.Color('#1e130a'),
      emissiveIntensity: 0.08,
    });
    const riser = new THREE.MeshStandardMaterial({
      color: '#5d4f40',
      roughness: 0.95,
      metalness: 0.02,
      emissive: new THREE.Color('#171008'),
      emissiveIntensity: 0.08,
      side: THREE.DoubleSide,
    });
    const caveaSeat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.86,
      metalness: 0.02,
      emissive: new THREE.Color('#2e2419'),
      emissiveIntensity: 0.12,
    });
    const stair = new THREE.MeshStandardMaterial({
      color: '#bfab8e',
      map: stoneFine,
      roughness: 0.9,
      metalness: 0.02,
      emissive: new THREE.Color('#2b1e0f'),
      emissiveIntensity: 0.1,
    });
    const floor = new THREE.MeshStandardMaterial({
      color: '#1a1612',
      roughness: 0.96,
      metalness: 0.04,
      emissive: new THREE.Color('#160f08'),
      emissiveIntensity: 0.15,
    });
    const podium = new THREE.MeshStandardMaterial({
      color: '#4c4033',
      map: stoneWide,
      roughness: 0.92,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const podiumTrim = new THREE.MeshStandardMaterial({
      color: '#a18a6b',
      roughness: 0.75,
      metalness: 0.22,
      emissive: new THREE.Color('#3b2a12'),
      emissiveIntensity: 0.18,
    });
    const plinth = new THREE.MeshStandardMaterial({
      color: '#17130f',
      roughness: 0.97,
      metalness: 0.03,
    });
    const ground = new THREE.MeshStandardMaterial({
      color: '#0a0908',
      roughness: 1,
      metalness: 0,
    });

    return {
      textures: [stoneFine, stoneWide],
      facade,
      trimStone,
      darkBacking,
      atticWall,
      windowDark,
      stepLight,
      stepDark,
      riser,
      caveaSeat,
      stair,
      floor,
      podium,
      podiumTrim,
      plinth,
      ground,
    };
  }, []);

  return (
    <group name="amphitheater">
      {/* Far ground plane, catches light and blends into the fog */}
      <mesh position={[0, -0.09, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[130, 130]} />
        <primitive object={materials.ground} attach="material" />
      </mesh>

      {/* Outer plinth steps */}
      <mesh
        geometry={floorGeometries.plinthB}
        material={materials.plinth}
        position={[0, -0.04, 0]}
        scale={[17.05, 1, 17.05 * ARENA_ASPECT]}
      />
      <mesh
        geometry={floorGeometries.plinthA}
        material={materials.plinth}
        position={[0, -0.015, 0]}
        scale={[16.35, 1, 16.35 * ARENA_ASPECT]}
        receiveShadow
      />

      {/* Arena floor under the three ticket zones */}
      <mesh
        geometry={floorGeometries.arenaFloor}
        material={materials.floor}
        position={[0, 0.015, 0]}
        scale={[10.18, 1, 10.18 * ARENA_ASPECT]}
        receiveShadow
      />

      {/* Podium wall separating arena floor and cavea */}
      <mesh
        material={materials.podium}
        position={[0, CAVEA.firstY / 2, 0]}
        scale={[CAVEA.inner, 1, CAVEA.inner * ARENA_ASPECT]}
        receiveShadow
      >
        <cylinderGeometry args={[1, 1, CAVEA.firstY, 96, 1, true]} />
      </mesh>
      <mesh
        geometry={floorGeometries.podiumTrim}
        material={materials.podiumTrim}
        position={[0, CAVEA.firstY + 0.012, 0]}
        scale={[10.3, 1, 10.3 * ARENA_ASPECT]}
      />

      {/* Stepped seating bowl: top rings + vertical risers */}
      {caveaSteps.map(({ step, inner, outer, topY, geometry }) => (
        <group key={step}>
          <mesh
            geometry={geometry}
            material={step % 2 === 0 ? materials.stepLight : materials.stepDark}
            position={[0, topY, 0]}
            scale={[outer, 1, outer * ARENA_ASPECT]}
            receiveShadow
          />
          <mesh
            geometry={geometries.stepRiser}
            material={materials.riser}
            position={[0, topY - CAVEA.rise / 2, 0]}
            scale={[inner, CAVEA.rise, inner * ARENA_ASPECT]}
          />
        </group>
      ))}

      {/* Upper gallery ring between cavea and facade */}
      <mesh
        geometry={floorGeometries.terraceRing}
        material={materials.stepDark}
        position={[0, CAVEA.firstY + (CAVEA.steps - 1) * CAVEA.rise + 0.018, 0]}
        scale={[15.06, 1, 15.06 * ARENA_ASPECT]}
      />

      {/* Light stone stairs radiate through the seating rows */}
      <Instances transforms={caveaStairs} geometry={geometries.stair} material={materials.stair} />

      {/* Cavea seats */}
      <Instances transforms={caveaSeats} geometry={geometries.caveaSeat} material={materials.caveaSeat} />

      {/* Inner dark wall seen through the ground-floor arches */}
      <mesh
        material={materials.darkBacking}
        position={[0, 2.98, 0]}
        scale={[14.55, 1, 14.55 * ARENA_ASPECT]}
      >
        <cylinderGeometry args={[1, 1, 5.95, 120, 1, true]} />
      </mesh>

      {/* Three arcade storeys: instanced arch frames, shafts, capitals and bases */}
      {FACADE.storyY.map((storyY, index) => {
        const transforms = archFrames.arches.filter(
          (_, archIndex) => Math.floor(archIndex / FACADE.bays) === index,
        );
        return (
          <Instances
            key={`arches-${storyY}`}
            transforms={transforms}
            geometry={geometries.arch}
            material={materials.facade}
            castShadow
            receiveShadow
          />
        );
      })}

      <Instances
        transforms={archFrames.shafts}
        geometry={geometries.shaft}
        material={materials.facade}
      />
      <Instances transforms={archFrames.capitals} geometry={geometries.capital} material={materials.facade} />
      <Instances transforms={archFrames.bases} geometry={geometries.base} material={materials.facade} />

      {/* Horizontal cornice bands */}
      {[2.03, 4.06, 6.05].map((y) => (
        <mesh key={y} material={materials.trimStone} position={[0, y, 0]} scale={[15.1, 1, 15.1 * ARENA_ASPECT]}>
          <cylinderGeometry args={[1, 1, 0.18, 120, 1, true]} />
        </mesh>
      ))}

      {/* Attic storey with pilasters and small windows */}
      <mesh
        material={materials.atticWall}
        position={[0, FACADE.atticBase + FACADE.atticHeight / 2, 0]}
        scale={[14.98, 1, 14.98 * ARENA_ASPECT]}
        receiveShadow
      >
        <cylinderGeometry args={[1, 1, FACADE.atticHeight, 120, 1, true]} />
      </mesh>
      <Instances transforms={archFrames.pilasters} geometry={geometries.pilaster} material={materials.facade} />
      <Instances transforms={archFrames.windows} geometry={geometries.windowBox} material={materials.windowDark} />

      {/* Top cornice and open gallery rim */}
      <mesh
        material={materials.trimStone}
        position={[0, FACADE.atticBase + FACADE.atticHeight + 0.06, 0]}
        scale={[15.28, 1, 15.28 * ARENA_ASPECT]}
      >
        <cylinderGeometry args={[1, 1, 0.22, 120, 1, true]} />
      </mesh>
      <mesh
        geometry={floorGeometries.atticTop}
        material={materials.trimStone}
        position={[0, FACADE.atticBase + FACADE.atticHeight + 0.08, 0]}
        scale={[15.34, 1, 15.34 * ARENA_ASPECT]}
      />
    </group>
  );
});
