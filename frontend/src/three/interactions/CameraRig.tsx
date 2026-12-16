import { OrbitControls } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useLayoutEffect, useRef } from 'react';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { TicketTierId } from '../../types/concert';
import {
  CAMERA_FOV,
  FOCUS_PRESETS,
  OVERVIEW_TARGET,
} from '../materials/palette';

interface CameraRigProps {
  focusTier: TicketTierId | null;
  resetSignal: number;
  mode: 'hero' | 'tickets' | 'arena';
  reducedMotion: boolean;
}

interface CameraGoal {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

interface CameraAnimation {
  startedAt: number;
  duration: number;
  fromPosition: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toPosition: THREE.Vector3;
  toTarget: THREE.Vector3;
  easing: 'cinematic' | 'inOut';
}

const Y_AXIS = new THREE.Vector3(0, 1, 0);

function computeView(
  focusTier: TicketTierId | null,
  aspect: number,
  mode: CameraRigProps['mode'],
): CameraGoal {
  const safeAspect = Math.max(0.6, aspect || 1);

  if (!focusTier) {
    const tanHalfFov = Math.tan((CAMERA_FOV * Math.PI) / 360);
    // Fit the full outer ellipse with a little breathing room. Narrower canvases
    // pull the camera back so the whole arena stays visible.
    const widthDistance = 33.2 / (2 * tanHalfFov * safeAspect);
    const heightDistance = 25.5 / (2 * tanHalfFov);
    const distance = Math.max(widthDistance, heightDistance, 29);
    const elevation = (43 * Math.PI) / 180;
    // In the homepage hero, nudge the arena right so the headline sits over the
    // darker western stands rather than the stage.
    const target = new THREE.Vector3(OVERVIEW_TARGET[0] - (mode === 'hero' ? 1.1 : 0), OVERVIEW_TARGET[1], OVERVIEW_TARGET[2]);
    const position = new THREE.Vector3(
      target.x,
      target.y + Math.sin(elevation) * distance,
      Math.cos(elevation) * distance,
    );
    return { position, target };
  }

  const preset = FOCUS_PRESETS[focusTier];
  const target = new THREE.Vector3(...preset.target);
  const offset = new THREE.Vector3(...preset.position).sub(target);
  // Move back on portrait-ish canvases so the highlighted zone keeps context.
  const distanceScale = Math.max(1, 0.98 / Math.min(safeAspect, 1));
  offset.multiplyScalar(distanceScale);
  return { position: target.clone().add(offset), target };
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Owns the cinematic camera: a wide establishing shot that reveals the arena,
 * smooth focus transitions for each ticket zone, and full orbit/zoom control
 * once the move finishes. User input cancels any in-flight camera tween.
 */
export function CameraRig({ focusTier, resetSignal, mode, reducedMotion }: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl>(null);
  const { camera, size } = useThree();

  const animationRef = useRef<CameraAnimation | null>(null);
  // Cleared only once the establishing move completes (or the user grabs the
  // camera). Keeping it set during the intro makes this effect idempotent when
  // React StrictMode invokes it twice on mount.
  const introPendingRef = useRef(true);
  const previousFocusRef = useRef<TicketTierId | null>(focusTier);
  const previousResetRef = useRef(resetSignal);
  const tempPosition = useRef(new THREE.Vector3());
  const tempTarget = useRef(new THREE.Vector3());

  useLayoutEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;

    const aspect = size.width / Math.max(1, size.height);
    const goal = computeView(focusTier, aspect, mode);
    const focusChanged = previousFocusRef.current !== focusTier;
    const resetChanged = previousResetRef.current !== resetSignal;

    previousFocusRef.current = focusTier;
    previousResetRef.current = resetSignal;

    const snapToGoal = () => {
      animationRef.current = null;
      introPendingRef.current = false;
      camera.position.copy(goal.position);
      controls.target.copy(goal.target);
      controls.update();
    };

    if (reducedMotion) {
      snapToGoal();
      return;
    }

    if (focusChanged || resetChanged) {
      introPendingRef.current = false;
    }

    if (introPendingRef.current) {
      // Slow establishing reveal: begin higher, farther back and slightly rotated.
      const startOffset = goal.position.clone().sub(goal.target);
      startOffset.applyAxisAngle(Y_AXIS, 0.46);
      startOffset.multiplyScalar(1.2);
      startOffset.y += 2.4;
      const startPosition = goal.target.clone().add(startOffset);
      const startTarget = goal.target.clone().add(new THREE.Vector3(0, 1.2, 0));
      const duration = focusTier ? 1.15 : mode === 'hero' ? 3.1 : mode === 'arena' ? 2.7 : 1.55;

      camera.position.copy(startPosition);
      controls.target.copy(startTarget);
      controls.update();
      animationRef.current = {
        startedAt: performance.now(),
        duration,
        fromPosition: startPosition,
        fromTarget: startTarget,
        toPosition: goal.position.clone(),
        toTarget: goal.target.clone(),
        easing: 'cinematic',
      };
      return;
    }

    if (focusChanged || resetChanged) {
      animationRef.current = {
        startedAt: performance.now(),
        duration: focusChanged ? 1.1 : 0.95,
        fromPosition: camera.position.clone(),
        fromTarget: controls.target.clone(),
        toPosition: goal.position.clone(),
        toTarget: goal.target.clone(),
        easing: 'inOut',
      };
      return;
    }

    // Container resized without a navigation change: reframe without a tween.
    snapToGoal();
  }, [focusTier, resetSignal, size.width, size.height, mode, reducedMotion, camera]);

  useFrame(() => {
    const animation = animationRef.current;
    const controls = controlsRef.current;
    if (!animation || !controls) return;

    const rawProgress = (performance.now() - animation.startedAt) / (animation.duration * 1000);
    const progress = Math.min(1, Math.max(0, rawProgress));
    const eased =
      animation.easing === 'cinematic' ? easeOutCubic(progress) : easeInOutCubic(progress);

    tempPosition.current.lerpVectors(animation.fromPosition, animation.toPosition, eased);
    tempTarget.current.lerpVectors(animation.fromTarget, animation.toTarget, eased);
    camera.position.copy(tempPosition.current);
    controls.target.copy(tempTarget.current);
    controls.update();

    if (progress >= 1) {
      animationRef.current = null;
      introPendingRef.current = false;
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.075}
      enablePan={false}
      enableRotate
      enableZoom={mode !== 'hero'}
      rotateSpeed={0.52}
      zoomSpeed={0.62}
      minDistance={7}
      maxDistance={66}
      minPolarAngle={0.24}
      maxPolarAngle={1.43}
      onStart={() => {
        animationRef.current = null;
        introPendingRef.current = false;
      }}
    />
  );
}
