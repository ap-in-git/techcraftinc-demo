import { Component, Suspense, lazy, type ErrorInfo, type ReactNode } from 'react';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion';
import { useWebGLSupport } from '../../hooks/useWebGLSupport';
import { LoadingScreen } from '../../components/ui/LoadingScreen';
import { ColosseumFallback } from './ColosseumFallback';
import type { SceneCanvasProps } from './ColosseumSceneCanvas';

const ColosseumSceneCanvas = lazy(() => import('./ColosseumSceneCanvas'));

interface BoundaryProps {
  children: ReactNode;
  fallback: ReactNode;
}

class SceneErrorBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Keep the rest of the booking flow usable if WebGL misbehaves.
    console.warn('Colosseum 3D scene fell back to the static view.', error, info.componentStack);
  }

  render() {
    if (this.state.failed) return this.props.fallback;
    return this.props.children;
  }
}

/**
 * Public entry point for the 3D arena. The heavy Three.js canvas is loaded
 * lazily; WebGL capability, reduced-motion preferences and runtime failures
 * are handled here so pages never need to know about them.
 */
export default function ColosseumScene(props: SceneCanvasProps) {
  const webglSupported = useWebGLSupport();
  const prefersReducedMotion = usePrefersReducedMotion();

  if (!webglSupported) {
    return <ColosseumFallback />;
  }

  return (
    <SceneErrorBoundary fallback={<ColosseumFallback />}>
      <Suspense
        fallback={
          <LoadingScreen
            variant="scene"
            message={props.mode === 'tickets' ? 'Preparing the arena' : 'Raising the amphitheatre'}
          />
        }
      >
        <ColosseumSceneCanvas {...props} reducedMotion={prefersReducedMotion} />
      </Suspense>
    </SceneErrorBoundary>
  );
}
