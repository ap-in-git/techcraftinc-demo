import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { TicketTierId } from '../../types/concert';
import { ARENA_ASPECT, TIER_COLORS } from '../materials/palette';
import {
  applyInstanceTransforms,
  createEllipseAnnulus,
  createSeededRandom,
  distanceToNearestAisle,
  ellipsePerimeter,
  radialRotation,
  varyColor,
  type InstanceTransform,
} from './geometry';

interface ZoneConfig {
  inner: number;
  outer: number;
  baseY: number;
  rows: number;
  spacing: number;
  aisles: number;
  kind: 'seat' | 'crowd';
  seatWidth: number;
  seatHeight: number;
  seatDepth: number;
  aisleWidth: number;
  color: string;
  floorTint: string;
  lightPosition: [number, number, number];
  seed: number;
}

const ZONES: Record<TicketTierId, ZoneConfig> = {
  vip: {
    inner: 3.42,
    outer: 5.42,
    baseY: 0.1,
    rows: 6,
    spacing: 0.235,
    aisles: 8,
    kind: 'seat',
    seatWidth: 0.2,
    seatHeight: 0.28,
    seatDepth: 0.17,
    aisleWidth: 0.34,
    color: TIER_COLORS.vip,
    floorTint: '#4d3c23',
    lightPosition: [4.1, 1.25, 0.9],
    seed: 911,
  },
  'front-row': {
    inner: 5.72,
    outer: 7.5,
    baseY: 0.08,
    rows: 6,
    spacing: 0.25,
    aisles: 10,
    kind: 'seat',
    seatWidth: 0.21,
    seatHeight: 0.26,
    seatDepth: 0.17,
    aisleWidth: 0.34,
    color: TIER_COLORS['front-row'],
    floorTint: '#412e1f',
    lightPosition: [6.1, 1.15, 0.8],
    seed: 512,
  },
  ga: {
    inner: 7.82,
    outer: 9.85,
    baseY: 0.06,
    rows: 8,
    spacing: 0.25,
    aisles: 12,
    kind: 'crowd',
    seatWidth: 0.16,
    seatHeight: 0.44,
    seatDepth: 0.16,
    aisleWidth: 0.42,
    color: TIER_COLORS.ga,
    floorTint: '#2b2d29',
    lightPosition: [8.5, 1.1, 0.9],
    seed: 377,
  },
};

const BASE_COLORS: Record<TicketTierId, string> = {
  vip: '#d8af68',
  'front-row': '#b97d4a',
  ga: '#8d958f',
};

function buildCrowdTransforms(config: ZoneConfig): InstanceTransform[] {
  const random = createSeededRandom(config.seed);
  const transforms: InstanceTransform[] = [];
  const inner = config.inner + 0.34;
  const outer = config.outer - 0.22;
  const aisleHalfAngle = config.aisleWidth / (2 * ((inner + outer) / 2));
  const baseColor = BASE_COLORS.ga;

  for (let row = 0; row < config.rows; row += 1) {
    const radius = inner + (row / Math.max(1, config.rows - 1)) * (outer - inner);
    const count = Math.floor(ellipsePerimeter(radius) / config.spacing);
    const offset = (row % 2) * (Math.PI / count);

    for (let i = 0; i < count; i += 1) {
      const t = (i / count) * Math.PI * 2 + offset;
      if (distanceToNearestAisle(t, config.aisles) < aisleHalfAngle) continue;

      const jitter = (random() - 0.5) * 0.06;
      const heightLift = random() * 0.055;
      transforms.push({
        position: [
          radius * Math.cos(t) + jitter,
          config.baseY + config.seatHeight / 2 + 0.015 + heightLift,
          radius * ARENA_ASPECT * Math.sin(t) - jitter,
        ],
        rotationY: radialRotation(t),
        color: varyColor(baseColor, 0.12, random),
      });
    }
  }

  return transforms;
}

function buildSeatTransforms(config: ZoneConfig): InstanceTransform[] {
  const random = createSeededRandom(config.seed);
  const transforms: InstanceTransform[] = [];
  const inner = config.inner + 0.24;
  const outer = config.outer - 0.2;
  const aisleHalfAngle = config.aisleWidth / (2 * ((inner + outer) / 2));

  for (let row = 0; row < config.rows; row += 1) {
    const radius = inner + (row / Math.max(1, config.rows - 1)) * (outer - inner);
    const count = Math.floor(ellipsePerimeter(radius) / config.spacing);
    const offset = (row % 2) * (Math.PI / count);
    const rowLift = row * 0.022;

    for (let i = 0; i < count; i += 1) {
      const t = (i / count) * Math.PI * 2 + offset;
      if (distanceToNearestAisle(t, config.aisles) < aisleHalfAngle) continue;

      transforms.push({
        position: [
          radius * Math.cos(t),
          config.baseY + config.seatHeight / 2 + 0.012 + rowLift,
          radius * ARENA_ASPECT * Math.sin(t),
        ],
        rotationY: radialRotation(t),
        color: varyColor(BASE_COLORS[vipOrFront(config)], 0.09, random),
      });
    }
  }

  return transforms;
}

function vipOrFront(config: ZoneConfig): TicketTierId {
  return config.color === TIER_COLORS.vip ? 'vip' : 'front-row';
}

interface TicketSection3DProps {
  tierId: TicketTierId;
  hovered: boolean;
  selected: boolean;
  interactive?: boolean;
  reducedMotion?: boolean;
  onHover?: (tierId: TicketTierId | null) => void;
  onSelect?: (tierId: TicketTierId) => void;
}

/**
 * One ticket tier inside the amphitheatre: its floor ring, seating/crowd,
 * glowing boundary, hover highlight and pointer hit area.
 */
export function TicketSection3D({
  tierId,
  hovered,
  selected,
  interactive = true,
  reducedMotion = false,
  onHover,
  onSelect,
}: TicketSection3DProps) {
  const config = ZONES[tierId];
  const color = TIER_COLORS[tierId];
  const instancedRef = useRef<THREE.InstancedMesh>(null);
  const lightRef = useRef<THREE.PointLight>(null);
  const activationRef = useRef(0);

  const geometry = useMemo(() => {
    if (config.kind === 'crowd') {
      return new THREE.CapsuleGeometry(0.075, config.seatHeight - 0.15, 3, 6);
    }
    return new THREE.BoxGeometry(config.seatWidth, config.seatHeight, config.seatDepth);
  }, [config]);

  const floorGeometry = useMemo(() => createEllipseAnnulus(config.inner / config.outer, 128), [config]);
  const overlayGeometry = useMemo(() => createEllipseAnnulus(config.inner / config.outer, 128), [config]);
  const caveaHitGeometry = useMemo(() => createEllipseAnnulus(10.15 / 14.35, 96), []);
  const aisleGeometry = useMemo(
    () => new THREE.BoxGeometry(config.aisleWidth, 0.022, config.outer - config.inner - 0.1),
    [config],
  );

  const boundaryGeometries = useMemo(() => {
    const halfBand = 0.034;
    return [config.inner - 0.005, config.outer + 0.012].map((radius) =>
      createEllipseAnnulus((radius - halfBand) / (radius + halfBand), 128),
    );
  }, [config]);

  const transforms = useMemo(
    () => (config.kind === 'crowd' ? buildCrowdTransforms(config) : buildSeatTransforms(config)),
    [config],
  );

  const materials = useMemo(() => {
    const floor = new THREE.MeshStandardMaterial({
      color: config.floorTint,
      roughness: 0.84,
      metalness: 0.08,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.04,
    });
    const overlay = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const boundary = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color),
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const seats = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: config.kind === 'crowd' ? 0.7 : 0.46,
      metalness: config.kind === 'crowd' ? 0.12 : 0.34,
      emissive: new THREE.Color(color),
      emissiveIntensity: 0.03,
    });
    const aisle = new THREE.MeshStandardMaterial({ color: '#14110e', roughness: 0.95, metalness: 0.02 });
    const hit = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      colorWrite: false,
      side: THREE.DoubleSide,
    });
    return { floor, overlay, boundary, seats, aisle, hit };
  }, [color, config]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      floorGeometry.dispose();
      overlayGeometry.dispose();
      caveaHitGeometry.dispose();
      aisleGeometry.dispose();
      boundaryGeometries.forEach((entry) => entry.dispose());
      Object.values(materials).forEach((material) => material.dispose());
    };
  }, [geometry, floorGeometry, overlayGeometry, caveaHitGeometry, aisleGeometry, boundaryGeometries, materials]);

  useLayoutEffect(() => {
    const mesh = instancedRef.current;
    if (!mesh) return;
    applyInstanceTransforms(mesh, transforms);
  }, [transforms]);

  useEffect(() => {
    return () => {
      if (interactive) document.body.style.cursor = 'auto';
    };
  }, [interactive]);

  useFrame(({ clock }, delta) => {
    const target = selected ? 1 : hovered ? 0.6 : 0;
    const step = Math.min(delta, 0.1);
    activationRef.current = reducedMotion
      ? target
      : THREE.MathUtils.damp(activationRef.current, target, 7, step);
    const activation = activationRef.current;
    const pulse =
      selected && !reducedMotion ? 1 + Math.sin(clock.elapsedTime * 2.2) * 0.07 : 1;

    materials.overlay.opacity = activation * 0.3 * pulse;
    materials.boundary.opacity = 0.34 + activation * 0.62;
    materials.floor.emissiveIntensity = 0.04 + activation * 0.78 * pulse;
    materials.seats.emissiveIntensity = 0.03 + activation * 0.42;
    if (lightRef.current) {
      lightRef.current.intensity = 0.8 + activation * 11 * pulse;
    }
  });

  const handlePointerOver = (event: ThreeEvent<PointerEvent>) => {
    if (!interactive) return;
    event.stopPropagation();
    document.body.style.cursor = 'pointer';
    onHover?.(tierId);
  };

  const handlePointerOut = () => {
    if (!interactive) return;
    document.body.style.cursor = 'auto';
    onHover?.(null);
  };

  const handleClick = (event: ThreeEvent<MouseEvent>) => {
    if (!interactive) return;
    event.stopPropagation();
    onSelect?.(tierId);
  };

  const pointerHandlers = {
    onPointerOver: handlePointerOver,
    onPointerOut: handlePointerOut,
    onClick: handleClick,
  };

  const aisleCenters = Array.from({ length: config.aisles }, (_, index) => (index / config.aisles) * Math.PI * 2);
  const aisleRadius = (config.inner + config.outer) / 2;

  return (
    <group name={`ticket-zone-${tierId}`}>
      {/* Tier-coloured floor */}
      <mesh
        geometry={floorGeometry}
        material={materials.floor}
        position={[0, config.baseY, 0]}
        scale={[config.outer, 1, config.outer * ARENA_ASPECT]}
        receiveShadow
      />

      {/* Aisles cut through the seating blocks */}
      {aisleCenters.map((t, index) => (
        <mesh
          key={index}
          geometry={aisleGeometry}
          material={materials.aisle}
          position={[
            aisleRadius * Math.cos(t),
            config.baseY + 0.032,
            aisleRadius * ARENA_ASPECT * Math.sin(t),
          ]}
          rotation={[0, radialRotation(t), 0]}
        />
      ))}

      {/* Instanced seats (VIP / Front Row) or standing crowd (GA) */}
      <instancedMesh
        ref={instancedRef}
        args={[geometry, materials.seats, transforms.length]}
        frustumCulled={false}
      />

      {/* Thin luminous boundary rings keep the three zones legible from the overview */}
      {boundaryGeometries.map((boundaryGeometry, index) => {
        const radius = index === 0 ? config.inner - 0.005 : config.outer + 0.012;
        return (
          <mesh
            key={index}
            geometry={boundaryGeometry}
            material={materials.boundary}
            position={[0, 0.46, 0]}
            scale={[radius + 0.034, 1, (radius + 0.034) * ARENA_ASPECT]}
          />
        );
      })}

      {/* Additive wash that highlights the whole tier on hover/selection */}
      <mesh
        geometry={overlayGeometry}
        material={materials.overlay}
        position={[0, 0.44, 0]}
        scale={[config.outer, 1, config.outer * ARENA_ASPECT]}
        {...pointerHandlers}
      />

      {/* The outer terraces also select General Admission */}
      {tierId === 'ga' ? (
        <mesh
          geometry={caveaHitGeometry}
          material={materials.hit}
          position={[0, 3.4, 0]}
          scale={[14.35, 1, 14.35 * ARENA_ASPECT]}
          {...pointerHandlers}
        />
      ) : null}

      <pointLight
        ref={lightRef}
        position={config.lightPosition}
        color={color}
        intensity={0.8}
        distance={7}
        decay={2}
      />
    </group>
  );
}
