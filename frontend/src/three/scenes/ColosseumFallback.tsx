import { useId } from 'react';
import { cn } from '../../utils/cn';

interface ColosseumFallbackProps {
  className?: string;
  message?: string;
  compact?: boolean;
}

/**
 * Static, dependency-free arena illustration shown when WebGL is unavailable
 * or the canvas fails. It keeps the visual language without any 3D runtime.
 */
export function ColosseumFallback({
  className,
  message = 'Interactive 3D is unavailable on this device — showing a static arena plan.',
  compact = false,
}: ColosseumFallbackProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9]/g, '');
  const arcs = Array.from({ length: 56 }, (_, index) => (index / 56) * Math.PI * 2);

  return (
    <div className={cn('scene-shell h-full w-full', className)} role="img" aria-label="Static illustration of the Colosseum arena with VIP, Front Row and General Admission zones around a central stage">
      <svg viewBox="0 0 900 640" className="h-full w-full" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        <defs>
          <radialGradient id={`${uid}-bg`} cx="50%" cy="54%" r="65%">
            <stop offset="0%" stopColor="#2b2117" />
            <stop offset="45%" stopColor="#15110d" />
            <stop offset="100%" stopColor="#080706" />
          </radialGradient>
          <radialGradient id={`${uid}-stage`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffe5ad" />
            <stop offset="35%" stopColor="#e4a24c" />
            <stop offset="75%" stopColor="#7b3413" />
            <stop offset="100%" stopColor="#1a0c06" />
          </radialGradient>
          <radialGradient id={`${uid}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#d6ad65" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#d6ad65" stopOpacity="0" />
          </radialGradient>
        </defs>

        <rect width="900" height="640" fill={`url(#${uid}-bg)`} />
        <ellipse cx="450" cy="330" rx="410" ry="290" fill={`url(#${uid}-glow)`} />

        {/* Outer facade */}
        <ellipse cx="450" cy="330" rx="390" ry="264" fill="#0d0b09" stroke="#8e7657" strokeWidth="10" />
        <ellipse cx="450" cy="330" rx="377" ry="254" fill="#211c16" stroke="#b09773" strokeWidth="1.5" />
        {arcs.map((angle, index) => {
          const x = 450 + Math.cos(angle) * 383;
          const y = 330 + Math.sin(angle) * 258;
          const rotation = (Math.atan2(Math.cos(angle) / 390, Math.sin(angle) / 264) * 180) / Math.PI;
          return (
            <rect
              key={index}
              x={x - 10}
              y={y - 7}
              width="20"
              height="14"
              rx="2"
              fill={index % 2 === 0 ? '#120f0c' : '#17130f'}
              stroke="#c6a77a"
              strokeOpacity="0.45"
              strokeWidth="1"
              transform={`rotate(${-rotation} ${x} ${y})`}
            />
          );
        })}

        {/* Cavea steps */}
        {[350, 332, 314, 296].map((rx) => (
          <ellipse key={rx} cx="450" cy="330" rx={rx} ry={rx * 0.677} fill="none" stroke="#a28c6f" strokeOpacity="0.32" strokeWidth="1.2" />
        ))}
        <ellipse cx="450" cy="330" rx="278" ry="188" fill="#1c1915" stroke="#9a8264" strokeOpacity="0.5" strokeWidth="1.5" />

        {/* Ticket zones */}
        <ellipse cx="450" cy="330" rx="254" ry="172" fill="#89918b" fillOpacity="0.13" stroke="#89918b" strokeWidth="2.2" />
        <ellipse cx="450" cy="330" rx="194" ry="131" fill="#b77b48" fillOpacity="0.15" stroke="#b77b48" strokeWidth="2.2" />
        <ellipse cx="450" cy="330" rx="136" ry="92" fill="#d6ad65" fillOpacity="0.18" stroke="#d6ad65" strokeWidth="2.2" />

        {/* Stage */}
        <ellipse cx="450" cy="330" rx="84" ry="57" fill="#12100d" stroke="#d6ad65" strokeWidth="2.5" />
        <ellipse cx="450" cy="330" rx="66" ry="45" fill="#1b1611" stroke="#d6ad65" strokeOpacity="0.5" strokeWidth="1" />
        <ellipse cx="450" cy="330" rx="36" ry="36" fill={`url(#${uid}-stage)`} />
        <ellipse cx="450" cy="330" rx="40" ry="40" fill="none" stroke="#f1d08c" strokeWidth="1.6" />
        <rect x="446" y="292" width="8" height="76" rx="4" fill="#090807" fillOpacity="0.82" />

        {/* Tier labels */}
        <g fontFamily="Manrope, sans-serif" fontSize="10.5" fontWeight="700" letterSpacing="1.8">
          <text x="450" y="482" textAnchor="middle" fill="#c8cec9">GENERAL ADMISSION</text>
          <text x="450" y="452" textAnchor="middle" fill="#d9a77d">FRONT ROW</text>
          <text x="450" y="424" textAnchor="middle" fill="#e8c583">VIP</text>
        </g>
      </svg>

      <div className="scene-vignette" />
      <div className="absolute inset-x-0 top-[84px] flex justify-center px-5">
        <p
          className={cn(
            'flex max-w-[470px] items-center gap-2.5 border border-line-strong bg-[rgba(13,12,10,0.9)] px-4 py-2.5 text-center text-[10.5px] font-semibold uppercase tracking-[0.14em] text-muted shadow-[0_10px_30px_rgba(0,0,0,0.45)]',
            compact && 'text-[9.5px]',
          )}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-gold" aria-hidden="true" />
          {message}
        </p>
      </div>
    </div>
  );
}
