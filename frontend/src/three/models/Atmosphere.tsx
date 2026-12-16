import { useFrame } from '@react-three/fiber';
import { memo, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { createParticleTexture } from '../materials/textures';
import { createSeededRandom } from './geometry';

const PARTICLE_COUNT = 240;

/** Slow golden dust motes catching the stage light above the arena. */
export const Atmosphere = memo(function Atmosphere({ reducedMotion = false }: { reducedMotion?: boolean }) {
  const pointsRef = useRef<THREE.Points>(null);
  const materialRef = useRef<THREE.PointsMaterial>(null);

  const texture = useMemo(() => createParticleTexture(), []);
  const geometry = useMemo(() => {
    const random = createSeededRandom(4242);
    const positions = new Float32Array(PARTICLE_COUNT * 3);
    for (let i = 0; i < PARTICLE_COUNT; i += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 2.5 + random() * 15.5;
      positions[i * 3] = Math.cos(angle) * radius;
      positions[i * 3 + 1] = 0.7 + random() * 10.5;
      positions[i * 3 + 2] = Math.sin(angle) * radius * 0.8;
    }
    const buffer = new THREE.BufferGeometry();
    buffer.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return buffer;
  }, []);

  useEffect(() => {
    return () => {
      texture.dispose();
      geometry.dispose();
    };
  }, [texture, geometry]);

  useFrame(({ clock }) => {
    if (reducedMotion) return;
    const time = clock.elapsedTime;
    if (pointsRef.current) {
      pointsRef.current.rotation.y = time * 0.008;
      pointsRef.current.position.y = Math.sin(time * 0.22) * 0.18;
    }
    if (materialRef.current) {
      materialRef.current.opacity = 0.56 + Math.sin(time * 0.7) * 0.08;
    }
  });

  return (
    <points ref={pointsRef} geometry={geometry} frustumCulled={false}>
      <pointsMaterial
        ref={materialRef}
        map={texture}
        color="#f3d49b"
        size={0.19}
        sizeAttenuation
        transparent
        opacity={0.6}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </points>
  );
});
