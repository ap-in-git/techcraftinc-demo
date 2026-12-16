import { useState } from 'react';

function detectWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const context =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext('experimental-webgl');
    if (!context) return false;
    // Release the probe context immediately.
    const loseContext = (context as WebGLRenderingContext).getExtension('WEBGL_lose_context');
    loseContext?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/** Detects WebGL once so the 3D scene can fall back to a static arena view. */
export function useWebGLSupport(): boolean {
  const [supported] = useState<boolean>(detectWebGL);
  return supported;
}
