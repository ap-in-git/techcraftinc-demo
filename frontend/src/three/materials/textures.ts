import * as THREE from 'three';

function createSeededRandom(seed: number): () => number {
  let state = seed % 2147483647;
  if (state <= 0) state += 2147483646;
  return () => {
    state = (state * 16807) % 2147483647;
    return (state - 1) / 2147483646;
  };
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas context unavailable');
  return [canvas, context];
}

/**
 * Procedural travertine-like grain. The texture is mostly luminance so a
 * material's `color` can tint it; no external image downloads are required.
 */
export function createStoneTexture(options: {
  seed?: number;
  strength?: number;
  repeat?: [number, number];
  courses?: number;
} = {}): THREE.CanvasTexture {
  const { seed = 143, strength = 0.16, repeat = [1, 1], courses = 4 } = options;
  const size = 256;
  const [canvas, context] = makeCanvas(size, size);
  const random = createSeededRandom(seed);
  const image = context.createImageData(size, size);
  const courseHeight = size / courses;

  for (let y = 0; y < size; y += 1) {
    const inCourse = y % courseHeight;
    const seam = inCourse < 1.5 ? 0.82 : 1;
    for (let x = 0; x < size; x += 1) {
      const index = (y * size + x) * 4;
      const grain = 0.88 + (random() - 0.5) * strength;
      const speckle = random() > 0.985 ? 0.84 : 1;
      const value = Math.max(0, Math.min(1, grain * seam * speckle));
      const byte = Math.round(value * 255);
      image.data[index] = byte;
      image.data[index + 1] = Math.round(byte * 0.985);
      image.data[index + 2] = Math.round(byte * 0.95);
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** The glowing "Roman sun" LED disc at the back of the stage. */
export function createSunTexture(): THREE.CanvasTexture {
  const size = 512;
  const [canvas, context] = makeCanvas(size, size);

  const gradient = context.createRadialGradient(size / 2, size / 2, 6, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, '#fff6dc');
  gradient.addColorStop(0.16, '#ffe3a4');
  gradient.addColorStop(0.36, '#f7ad54');
  gradient.addColorStop(0.58, '#cf6a25');
  gradient.addColorStop(0.8, '#6f2c10');
  gradient.addColorStop(0.95, '#251108');
  gradient.addColorStop(1, '#0a0706');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);

  // Subtle horizontal bands give the disc an LED-wall / setting-sun feel.
  context.save();
  context.beginPath();
  context.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
  context.clip();
  for (let i = 0; i < 7; i += 1) {
    const y = size * 0.56 + i * 26;
    const bandGradient = context.createLinearGradient(0, y, 0, y + 9);
    bandGradient.addColorStop(0, 'rgba(10, 6, 4, 0)');
    bandGradient.addColorStop(0.5, `rgba(10, 6, 4, ${0.22 + i * 0.055})`);
    bandGradient.addColorStop(1, 'rgba(10, 6, 4, 0)');
    context.fillStyle = bandGradient;
    context.fillRect(0, y, size, 9 + i * 1.2);
  }
  context.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Crisp round sprite for atmospheric dust particles. */
export function createParticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const [canvas, context] = makeCanvas(size, size);
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gradient.addColorStop(0.3, 'rgba(255, 255, 255, 0.75)');
  gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.16)');
  gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
