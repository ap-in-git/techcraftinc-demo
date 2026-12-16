import { EffectComposer, Bloom } from '@react-three/postprocessing';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useMemo, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import type { TicketTierId } from '../../types/concert';
import { cn } from '../../utils/cn';
import { TIER_IDS } from '../../utils/ticket';
import { CameraRig } from '../interactions/CameraRig';
import { ARENA_ASPECT, CAMERA_FOV, SCENE_COLORS, TIER_COLORS } from '../materials/palette';
import { AmphitheaterModel } from '../models/AmphitheaterModel';
import { Atmosphere } from '../models/Atmosphere';
import { StageModel } from '../models/StageModel';
import { TicketSection3D } from '../models/TicketSection3D';

type LabelRefs = Record<TicketTierId, HTMLDivElement | null>;

const LABEL_POSITIONS: Record<TicketTierId, [number, number, number]> = {
  vip: [2.2, 0.85, 2.85],
  'front-row': [-3.15, 0.85, 4.3],
  ga: [6.2, 0.85, 4.7],
};

const LABEL_NAMES: Record<TicketTierId, string> = {
  vip: 'VIP',
  'front-row': 'Front Row',
  ga: 'General Admission',
};

/**
 * Projects the three zone label anchors into screen space every frame and
 * writes transforms directly to DOM nodes owned by the canvas wrapper. This
 * avoids nested React roots (Drei's <Html>) and keeps labels crisp and cheap.
 */
function ProjectedZoneLabelUpdater({ labelRefs }: { labelRefs: RefObject<LabelRefs> }) {
  const { camera, size } = useThree();
  const projected = useMemo(() => new THREE.Vector3(), []);

  useFrame(() => {
    const refs = labelRefs.current;
    if (!refs) return;
    for (const tierId of TIER_IDS) {
      const element = refs[tierId];
      if (!element) continue;
      const anchor = LABEL_POSITIONS[tierId];
      projected.set(anchor[0], anchor[1], anchor[2]).project(camera);
      const x = (projected.x * 0.5 + 0.5) * size.width;
      const y = (-projected.y * 0.5 + 0.5) * size.height;
      const visible = projected.z < 1 && x > 44 && x < size.width - 44 && y > 24 && y < size.height - 24;
      element.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      element.style.opacity = visible ? '1' : '0';
    }
  });

  return null;
}

export interface SceneCanvasProps {
  mode?: 'hero' | 'tickets' | 'arena';
  focusTier?: TicketTierId | null;
  hoveredTier?: TicketTierId | null;
  selectedTier?: TicketTierId | null;
  showLabels?: boolean;
  resetSignal?: number;
  reducedMotion?: boolean;
  onHoverTier?: (tierId: TicketTierId | null) => void;
  onSelectTier?: (tierId: TicketTierId) => void;
}

function SceneLighting() {
  const facadeLights = useMemo(
    () =>
      [42, 138, 222, 318].map((degrees) => {
        const angle = (degrees * Math.PI) / 180;
        const radius = 19.6;
        return {
          position: [radius * Math.cos(angle), 4.7, radius * ARENA_ASPECT * Math.sin(angle)] as [
            number,
            number,
            number,
          ],
        };
      }),
    [],
  );

  return (
    <>
      <ambientLight intensity={0.22} color="#c9b69c" />
      <hemisphereLight args={['#7d8aa0', '#3c2815', 0.5]} />
      <directionalLight
        position={[13, 23, 11]}
        intensity={1.15}
        color="#ffe2b8"
        castShadow
        shadow-mapSize-width={1024}
        shadow-mapSize-height={1024}
        shadow-camera-left={-20}
        shadow-camera-right={20}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-camera-near={2}
        shadow-camera-far={70}
        shadow-bias={-0.0006}
      />
      <pointLight position={[0, 9, 19]} color="#ffd49c" intensity={95} distance={26} decay={2} />
      {facadeLights.map((light, index) => (
        <pointLight
          key={index}
          position={light.position}
          color={index % 2 === 0 ? '#ffb45f' : '#ffc47a'}
          intensity={210}
          distance={32}
          decay={2}
        />
      ))}
    </>
  );
}

function SceneContents({
  mode,
  focusTier,
  hoveredTier,
  selectedTier,
  showLabels,
  resetSignal,
  reducedMotion,
  onHoverTier,
  onSelectTier,
  labelRefs,
}: Required<Pick<SceneCanvasProps, 'mode' | 'showLabels' | 'resetSignal' | 'reducedMotion'>> &
  Pick<SceneCanvasProps, 'focusTier' | 'hoveredTier' | 'selectedTier' | 'onHoverTier' | 'onSelectTier'> & {
    labelRefs: RefObject<LabelRefs>;
  }) {
  const interactive = Boolean(onHoverTier || onSelectTier);

  return (
    <>
      <fog attach="fog" args={[SCENE_COLORS.fog, 36, 112]} />
      <SceneLighting />

      <AmphitheaterModel />

      {TIER_IDS.map((tierId) => (
        <TicketSection3D
          key={tierId}
          tierId={tierId}
          hovered={hoveredTier === tierId}
          selected={selectedTier === tierId}
          interactive={interactive}
          reducedMotion={reducedMotion}
          onHover={onHoverTier}
          onSelect={onSelectTier}
        />
      ))}

      <StageModel reducedMotion={reducedMotion} />
      <Atmosphere reducedMotion={reducedMotion} />

      {showLabels ? <ProjectedZoneLabelUpdater labelRefs={labelRefs} /> : null}

      <CameraRig
        focusTier={focusTier ?? null}
        resetSignal={resetSignal}
        mode={mode}
        reducedMotion={reducedMotion}
      />

      <EffectComposer multisampling={0} enableNormalPass={false}>
        <Bloom
          mipmapBlur
          luminanceThreshold={0.72}
          luminanceSmoothing={0.28}
          intensity={0.62}
          radius={0.72}
        />
      </EffectComposer>
    </>
  );
}

/** WebGL canvas host. Loaded lazily by ColosseumScene. */
export default function ColosseumSceneCanvas({
  mode = 'hero',
  focusTier = null,
  hoveredTier = null,
  selectedTier = null,
  showLabels = false,
  resetSignal = 0,
  reducedMotion = false,
  onHoverTier,
  onSelectTier,
}: SceneCanvasProps) {
  const labelRefs = useRef<LabelRefs>({ vip: null, 'front-row': null, ga: null });

  return (
    <div className="relative h-full w-full">
      <Canvas
        className="!absolute !inset-0"
        dpr={[1, 1.6]}
        shadows="percentage"
        camera={{
          fov: CAMERA_FOV,
          near: 0.1,
          far: 180,
          position: [0, 18, 28],
        }}
        gl={{
          antialias: true,
          alpha: true,
          powerPreference: 'high-performance',
          stencil: false,
        }}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.12;
          gl.outputColorSpace = THREE.SRGBColorSpace;
        }}
        onPointerMissed={() => onHoverTier?.(null)}
        aria-label="Interactive 3D Colosseum concert arena"
      >
        <SceneContents
          mode={mode}
          focusTier={focusTier}
          hoveredTier={hoveredTier}
          selectedTier={selectedTier}
          showLabels={showLabels}
          resetSignal={resetSignal}
          reducedMotion={reducedMotion}
          onHoverTier={onHoverTier}
          onSelectTier={onSelectTier}
          labelRefs={labelRefs}
        />
      </Canvas>

      {showLabels ? (
        <div className="pointer-events-none absolute inset-0 z-[8] overflow-hidden" aria-hidden="true">
          {TIER_IDS.map((tierId) => {
            const active = selectedTier === tierId || hoveredTier === tierId;
            return (
              <div
                key={tierId}
                ref={(element) => {
                  labelRefs.current[tierId] = element;
                }}
                className={cn('zone-label absolute left-0 top-0 opacity-0', active && 'zone-label--active')}
                style={{ willChange: 'transform, opacity' }}
              >
                <span className="zone-label__dot" style={{ backgroundColor: TIER_COLORS[tierId] }} />
                {LABEL_NAMES[tierId]}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
