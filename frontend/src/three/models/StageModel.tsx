import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { ARENA_ASPECT, SCENE_COLORS } from '../materials/palette';
import { createSunTexture } from '../materials/textures';
import { radialRotation } from './geometry';

type Tuple3 = readonly [number, number, number];

const STAGE_TOP = 0.64;
const TRUSS_X = 3.2;
const TRUSS_Z = 1.12;
const TRUSS_HEIGHT = 5.86;

const TRUSS_POSTS: { position: Tuple3; size: Tuple3 }[] = [
  { position: [-TRUSS_X, TRUSS_HEIGHT / 2, -TRUSS_Z], size: [0.085, TRUSS_HEIGHT, 0.085] },
  { position: [TRUSS_X, TRUSS_HEIGHT / 2, -TRUSS_Z], size: [0.085, TRUSS_HEIGHT, 0.085] },
  { position: [-TRUSS_X, TRUSS_HEIGHT / 2, TRUSS_Z], size: [0.085, TRUSS_HEIGHT, 0.085] },
  { position: [TRUSS_X, TRUSS_HEIGHT / 2, TRUSS_Z], size: [0.085, TRUSS_HEIGHT, 0.085] },
];

const TRUSS_BEAMS: { position: Tuple3; size: Tuple3 }[] = [
  { position: [0, TRUSS_HEIGHT, -TRUSS_Z], size: [TRUSS_X * 2 + 0.085, 0.085, 0.085] },
  { position: [0, TRUSS_HEIGHT, TRUSS_Z], size: [TRUSS_X * 2 + 0.085, 0.085, 0.085] },
  { position: [-TRUSS_X, TRUSS_HEIGHT, 0], size: [0.085, 0.085, TRUSS_Z * 2] },
  { position: [TRUSS_X, TRUSS_HEIGHT, 0], size: [0.085, 0.085, TRUSS_Z * 2] },
];

const HEADS: { position: Tuple3; color: string; tilt: number }[] = [
  { position: [-2.55, TRUSS_HEIGHT - 0.17, TRUSS_Z], color: '#ffe0aa', tilt: 0.45 },
  { position: [-0.85, TRUSS_HEIGHT - 0.17, TRUSS_Z], color: '#ffd08a', tilt: 0.25 },
  { position: [0.85, TRUSS_HEIGHT - 0.17, TRUSS_Z], color: '#ffe9c6', tilt: -0.25 },
  { position: [2.55, TRUSS_HEIGHT - 0.17, TRUSS_Z], color: '#ffd08a', tilt: -0.45 },
  { position: [-1.7, TRUSS_HEIGHT - 0.17, -TRUSS_Z], color: '#ffbd72', tilt: 0.3 },
  { position: [1.7, TRUSS_HEIGHT - 0.17, -TRUSS_Z], color: '#ffcf8c', tilt: -0.3 },
];

const BEAMS: {
  from: Tuple3;
  to: Tuple3;
  color: string;
  radius: number;
  opacity: number;
  swayAmp: number;
  swaySpeed: number;
  phase: number;
}[] = [
  {
    from: [-2.5, TRUSS_HEIGHT - 0.1, TRUSS_Z],
    to: [4.7, 0.2, 5.9],
    color: '#ffd796',
    radius: 1.55,
    opacity: 0.048,
    swayAmp: 0.85,
    swaySpeed: 0.32,
    phase: 0,
  },
  {
    from: [2.5, TRUSS_HEIGHT - 0.1, TRUSS_Z],
    to: [-4.7, 0.2, 5.9],
    color: '#ffe7c2',
    radius: 1.55,
    opacity: 0.042,
    swayAmp: 0.85,
    swaySpeed: 0.27,
    phase: 1.7,
  },
  {
    from: [-2.4, TRUSS_HEIGHT - 0.1, -TRUSS_Z],
    to: [5.1, 0.2, -5.3],
    color: '#ffc27c',
    radius: 1.45,
    opacity: 0.04,
    swayAmp: 0.8,
    swaySpeed: 0.3,
    phase: 3.1,
  },
  {
    from: [2.4, TRUSS_HEIGHT - 0.1, -TRUSS_Z],
    to: [-5.1, 0.2, -5.3],
    color: '#ffd18b',
    radius: 1.45,
    opacity: 0.04,
    swayAmp: 0.8,
    swaySpeed: 0.25,
    phase: 4.4,
  },
  {
    from: [-TRUSS_X, TRUSS_HEIGHT - 0.1, 0],
    to: [-7.4, 11.8, -1.6],
    color: '#ffd392',
    radius: 1.05,
    opacity: 0.032,
    swayAmp: 0.55,
    swaySpeed: 0.22,
    phase: 0.9,
  },
  {
    from: [TRUSS_X, TRUSS_HEIGHT - 0.1, 0],
    to: [7.4, 11.8, 1.6],
    color: '#ffe2b5',
    radius: 1.05,
    opacity: 0.03,
    swayAmp: 0.55,
    swaySpeed: 0.24,
    phase: 2.6,
  },
];

const SPOTLIGHTS: {
  position: Tuple3;
  target: Tuple3;
  color: string;
  intensity: number;
  angle: number;
  penumbra: number;
  distance: number;
}[] = [
  {
    position: [-2.5, TRUSS_HEIGHT - 0.12, TRUSS_Z],
    target: [0.25, 1.0, 0.25],
    color: '#ffd796',
    intensity: 130,
    angle: 0.46,
    penumbra: 0.75,
    distance: 13,
  },
  {
    position: [2.5, TRUSS_HEIGHT - 0.12, TRUSS_Z],
    target: [-0.25, 1.0, 0.25],
    color: '#ffe8c4',
    intensity: 110,
    angle: 0.46,
    penumbra: 0.75,
    distance: 13,
  },
  {
    position: [-2.2, TRUSS_HEIGHT - 0.12, -TRUSS_Z],
    target: [0.3, 1.0, 0],
    color: '#ffbd74',
    intensity: 105,
    angle: 0.48,
    penumbra: 0.8,
    distance: 14,
  },
  {
    position: [2.2, TRUSS_HEIGHT - 0.12, -TRUSS_Z],
    target: [-0.3, 1.0, 0],
    color: '#ffd7a0',
    intensity: 105,
    angle: 0.48,
    penumbra: 0.8,
    distance: 14,
  },
  {
    position: [0, 9.8, 3.2],
    target: [0, 0.9, 0.1],
    color: '#ffe9c8',
    intensity: 220,
    angle: 0.5,
    penumbra: 0.9,
    distance: 24,
  },
];

function AimedSpotlight({
  position,
  target,
  color,
  intensity,
  angle,
  penumbra,
  distance,
}: (typeof SPOTLIGHTS)[number]) {
  const lightRef = useRef<THREE.SpotLight>(null);
  const targetObject = useMemo(() => new THREE.Object3D(), []);

  useLayoutEffect(() => {
    if (lightRef.current) lightRef.current.target = targetObject;
  }, [targetObject]);

  useEffect(() => {
    targetObject.position.set(target[0], target[1], target[2]);
    targetObject.updateMatrixWorld();
    if (lightRef.current) lightRef.current.target = targetObject;
  }, [target, targetObject]);

  return (
    <>
      <spotLight
        ref={lightRef}
        position={[position[0], position[1], position[2]]}
        color={color}
        intensity={intensity}
        angle={angle}
        penumbra={penumbra}
        distance={distance}
        decay={1.7}
      />
      <primitive object={targetObject} />
    </>
  );
}

const BEAM_DOWN = new THREE.Vector3(0, -1, 0);

function LightBeam({
  beam,
  reducedMotion,
}: {
  beam: (typeof BEAMS)[number];
  reducedMotion: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const materialRef = useRef<THREE.MeshBasicMaterial>(null);

  const { geometry, fromVec, toVec, direction, quaternion, targetVec } = useMemo(() => {
    const cone = new THREE.ConeGeometry(beam.radius, 1, 26, 1, true);
    cone.translate(0, -0.5, 0);
    return {
      geometry: cone,
      fromVec: new THREE.Vector3(beam.from[0], beam.from[1], beam.from[2]),
      toVec: new THREE.Vector3(beam.to[0], beam.to[1], beam.to[2]),
      direction: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      targetVec: new THREE.Vector3(),
    };
  }, [beam]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  useFrame(({ clock }) => {
    const group = groupRef.current;
    if (!group) return;
    const time = clock.elapsedTime;

    if (reducedMotion) {
      targetVec.copy(toVec);
    } else {
      targetVec.set(
        beam.to[0] + Math.sin(time * beam.swaySpeed + beam.phase) * beam.swayAmp,
        beam.to[1],
        beam.to[2] + Math.cos(time * beam.swaySpeed * 0.8 + beam.phase) * beam.swayAmp,
      );
    }

    direction.subVectors(targetVec, fromVec);
    const length = direction.length();
    direction.normalize();
    quaternion.setFromUnitVectors(BEAM_DOWN, direction);
    group.quaternion.copy(quaternion);
    group.scale.set(1, length, 1);

    if (materialRef.current) {
      materialRef.current.opacity = reducedMotion
        ? beam.opacity
        : beam.opacity * (0.86 + Math.sin(time * 1.6 + beam.phase) * 0.14);
    }
  });

  return (
    <group ref={groupRef} position={[beam.from[0], beam.from[1], beam.from[2]]}>
      <mesh geometry={geometry} renderOrder={3}>
        <meshBasicMaterial
          ref={materialRef}
          color={beam.color}
          transparent
          opacity={beam.opacity}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

function Silhouette({
  position,
  scale = 1,
  pose,
  material,
}: {
  position: Tuple3;
  scale?: number;
  pose: 'lead' | 'band';
  material: THREE.Material;
}) {
  const armRotations = pose === 'lead' ? { left: 0.32, right: -1.05 } : { left: 0.24, right: -0.24 };

  return (
    <group position={[position[0], position[1], position[2]]} scale={scale}>
      <mesh material={material} position={[-0.09, 0.34, 0]}>
        <capsuleGeometry args={[0.068, 0.46, 3, 6]} />
      </mesh>
      <mesh material={material} position={[0.09, 0.34, 0]}>
        <capsuleGeometry args={[0.068, 0.46, 3, 6]} />
      </mesh>
      <mesh material={material} position={[0, 0.95, 0]}>
        <capsuleGeometry args={[0.165, 0.44, 4, 8]} />
      </mesh>
      <mesh material={material} position={[0, 1.43, 0]}>
        <sphereGeometry args={[0.118, 14, 12]} />
      </mesh>
      <mesh material={material} position={[-0.24, 1.0, 0.02]} rotation={[0, 0, armRotations.left]}>
        <capsuleGeometry args={[0.046, 0.44, 3, 6]} />
      </mesh>
      <mesh material={material} position={[0.26, 1.03, 0.02]} rotation={[0, 0, armRotations.right]}>
        <capsuleGeometry args={[0.046, 0.44, 3, 6]} />
      </mesh>
    </group>
  );
}

const MONITOR_ANGLES = [Math.PI * 0.68, Math.PI * 0.5, Math.PI * 0.32];

/**
 * Central 360° concert stage: gilded podium, Roman arch framing a glowing sun
 * LED disc, performer silhouettes, lighting truss, moving heads, spotlights and
 * volumetric beams.
 */
export const StageModel = memo(function StageModel({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const sunTexture = useMemo(() => createSunTexture(), []);
  const sunMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: sunTexture,
        side: THREE.DoubleSide,
        toneMapped: false,
      }),
    [sunTexture],
  );
  const haloMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#f6d18d',
        emissive: new THREE.Color('#ffcb78'),
        emissiveIntensity: 1.9,
        roughness: 0.28,
        metalness: 0.45,
        toneMapped: false,
      }),
    [],
  );
  const silhouetteMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#090807',
        roughness: 0.62,
        metalness: 0.25,
      }),
    [],
  );
  const trussMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#25211c',
        roughness: 0.42,
        metalness: 0.82,
      }),
    [],
  );
  const archMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: SCENE_COLORS.gold,
        roughness: 0.34,
        metalness: 0.82,
        emissive: new THREE.Color('#6b4318'),
        emissiveIntensity: 0.22,
      }),
    [],
  );
  const stageBaseMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#13100c',
        roughness: 0.5,
        metalness: 0.5,
      }),
    [],
  );
  const stageTopMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: '#1b1611',
        roughness: 0.3,
        metalness: 0.65,
      }),
    [],
  );
  const goldTrimMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: SCENE_COLORS.gold,
        roughness: 0.26,
        metalness: 0.9,
        emissive: new THREE.Color(SCENE_COLORS.gold),
        emissiveIntensity: 0.42,
      }),
    [],
  );
  const monitorMaterial = useMemo(
    () => new THREE.MeshStandardMaterial({ color: '#12100d', roughness: 0.58, metalness: 0.35 }),
    [],
  );

  const trimRingGeometry = useMemo(() => {
    const geometry = new THREE.RingGeometry(0.955, 1, 112, 1);
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  }, []);
  const stageFloorGeometry = useMemo(() => {
    const geometry = new THREE.CircleGeometry(1, 96);
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  }, []);
  const innerGoldRingGeometry = useMemo(() => {
    const geometry = new THREE.RingGeometry(0.91, 1, 112, 1);
    geometry.rotateX(-Math.PI / 2);
    return geometry;
  }, []);

  const performerRef = useRef<THREE.Group>(null);

  useEffect(() => {
    return () => {
      sunTexture.dispose();
      sunMaterial.dispose();
      haloMaterial.dispose();
      silhouetteMaterial.dispose();
      trussMaterial.dispose();
      archMaterial.dispose();
      stageBaseMaterial.dispose();
      stageTopMaterial.dispose();
      goldTrimMaterial.dispose();
      monitorMaterial.dispose();
      trimRingGeometry.dispose();
      stageFloorGeometry.dispose();
      innerGoldRingGeometry.dispose();
    };
  }, [
    sunTexture,
    sunMaterial,
    haloMaterial,
    silhouetteMaterial,
    trussMaterial,
    archMaterial,
    stageBaseMaterial,
    stageTopMaterial,
    goldTrimMaterial,
    monitorMaterial,
    trimRingGeometry,
    stageFloorGeometry,
    innerGoldRingGeometry,
  ]);

  useFrame(({ clock }) => {
    const time = clock.elapsedTime;
    if (!reducedMotion) {
      haloMaterial.emissiveIntensity = 1.8 + Math.sin(time * 1.9) * 0.28;
    }
    if (performerRef.current) {
      performerRef.current.rotation.y = reducedMotion ? 0 : Math.sin(time * 0.55) * 0.035;
      performerRef.current.position.y = reducedMotion ? STAGE_TOP : STAGE_TOP + Math.sin(time * 1.1) * 0.006;
    }
  });

  const monitorRadius = 2.46;

  return (
    <group name="stage">
      {/* Stage podium */}
      <mesh
        material={stageBaseMaterial}
        position={[0, 0.31, 0]}
        scale={[1, 1, ARENA_ASPECT]}
        castShadow
        receiveShadow
      >
        <cylinderGeometry args={[3.02, 3.08, 0.62, 96]} />
      </mesh>
      <mesh
        geometry={stageFloorGeometry}
        material={stageTopMaterial}
        position={[0, STAGE_TOP + 0.004, 0]}
        scale={[2.88, 1, 2.88 * ARENA_ASPECT]}
        receiveShadow
      />
      <mesh
        geometry={trimRingGeometry}
        material={goldTrimMaterial}
        position={[0, STAGE_TOP + 0.012, 0]}
        scale={[3.05, 1, 3.05 * ARENA_ASPECT]}
      />
      <mesh
        geometry={innerGoldRingGeometry}
        material={goldTrimMaterial}
        position={[0, STAGE_TOP + 0.016, 0]}
        scale={[2.08, 1, 2.08 * ARENA_ASPECT]}
      />

      {/* The sun LED disc and halo */}
      <group position={[0, 3.2, -0.56]}>
        <mesh material={sunMaterial}>
          <circleGeometry args={[1.47, 96]} />
        </mesh>
        <mesh material={haloMaterial} position={[0, 0, 0.035]}>
          <torusGeometry args={[1.53, 0.045, 12, 96]} />
        </mesh>
        <mesh material={haloMaterial} position={[0, 0, 0.02]} scale={1.3}>
          <torusGeometry args={[1.53, 0.012, 8, 96]} />
        </mesh>
      </group>

      {/* Monumental Roman arch framing the disc */}
      <group position={[0, 0, -0.66]}>
        <mesh material={archMaterial} position={[0, 2.15, 0]}>
          <torusGeometry args={[2.14, 0.04, 10, 72, Math.PI]} />
        </mesh>
        {[-2.14, 2.14].map((x) => (
          <group key={x} position={[x, 0, 0]}>
            <mesh material={archMaterial} position={[0, 1.4, 0]}>
              <cylinderGeometry args={[0.065, 0.075, 1.5, 12]} />
            </mesh>
            <mesh material={archMaterial} position={[0, 0.7, 0]}>
              <boxGeometry args={[0.24, 0.07, 0.24]} />
            </mesh>
            <mesh material={archMaterial} position={[0, 2.12, 0]}>
              <boxGeometry args={[0.27, 0.08, 0.27]} />
            </mesh>
          </group>
        ))}
        <mesh material={goldTrimMaterial} position={[0, 2.15 + 2.22, 0]}>
          <boxGeometry args={[0.62, 0.12, 0.2]} />
        </mesh>
      </group>

      {/* Performers */}
      <group ref={performerRef} position={[0, STAGE_TOP, 0.2]}>
        <Silhouette position={[-1.42, 0, -0.36]} scale={0.84} pose="band" material={silhouetteMaterial} />
        <Silhouette position={[1.42, 0, -0.36]} scale={0.84} pose="band" material={silhouetteMaterial} />
        <Silhouette position={[0, 0, 0]} scale={1} pose="lead" material={silhouetteMaterial} />
      </group>

      {/* Microphone stand */}
      <group position={[0.48, STAGE_TOP, 0.56]}>
        <mesh material={trussMaterial} position={[0, 0.66, 0]}>
          <cylinderGeometry args={[0.014, 0.014, 1.32, 8]} />
        </mesh>
        <mesh material={trussMaterial} position={[0, 0.015, 0]}>
          <cylinderGeometry args={[0.13, 0.16, 0.03, 16]} />
        </mesh>
        <mesh material={silhouetteMaterial} position={[-0.02, 1.34, 0]} rotation={[0, 0, 0.4]}>
          <capsuleGeometry args={[0.045, 0.11, 3, 8]} />
        </mesh>
      </group>

      {/* Floor monitors along the front lip */}
      {MONITOR_ANGLES.map((t) => {
        const x = monitorRadius * Math.cos(t);
        const z = monitorRadius * ARENA_ASPECT * Math.sin(t);
        return (
          <mesh
            key={t}
            material={monitorMaterial}
            position={[x, STAGE_TOP + 0.11, z]}
            rotation={[0.35, radialRotation(t) + Math.PI, 0]}
          >
            <boxGeometry args={[0.52, 0.22, 0.3]} />
          </mesh>
        );
      })}

      {/* Lighting truss frame */}
      {TRUSS_POSTS.map((post, index) => (
        <mesh
          key={`post-${index}`}
          material={trussMaterial}
          position={[post.position[0], post.position[1], post.position[2]]}
          castShadow
        >
          <boxGeometry args={[post.size[0], post.size[1], post.size[2]]} />
        </mesh>
      ))}
      {TRUSS_BEAMS.map((beam, index) => (
        <mesh
          key={`beam-${index}`}
          material={trussMaterial}
          position={[beam.position[0], beam.position[1], beam.position[2]]}
        >
          <boxGeometry args={[beam.size[0], beam.size[1], beam.size[2]]} />
        </mesh>
      ))}

      {/* Moving-head fixtures */}
      {HEADS.map((head, index) => (
        <group
          key={`head-${index}`}
          position={[head.position[0], head.position[1], head.position[2]]}
          rotation={[head.tilt, 0, 0]}
        >
          <mesh material={trussMaterial}>
            <cylinderGeometry args={[0.085, 0.1, 0.22, 12]} />
          </mesh>
          <mesh position={[0, -0.14, 0]}>
            <sphereGeometry args={[0.07, 12, 10]} />
            <meshBasicMaterial color={head.color} toneMapped={false} />
          </mesh>
        </group>
      ))}

      {/* Volumetric beams */}
      {BEAMS.map((beam, index) => (
        <LightBeam key={index} beam={beam} reducedMotion={reducedMotion} />
      ))}

      {/* Real spotlights lighting the stage, performers and nearby seats */}
      {SPOTLIGHTS.map((spotlight, index) => (
        <AimedSpotlight key={index} {...spotlight} />
      ))}
      <pointLight position={[0, 3.3, 0.5]} color="#ffb45f" intensity={22} distance={11} decay={2} />
    </group>
  );
});
