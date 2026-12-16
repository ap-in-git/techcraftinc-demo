import { useMemo } from 'react';
import { cn } from '../utils/cn';
import { generateQrMatrix } from '../utils/qr';

interface DigitalTicketQRProps {
  seed: string;
  className?: string;
}

/**
 * Decorative QR placeholder rendered as crisp SVG. The pattern is derived
 * deterministically from the booking id + reference, so a ticket always looks
 * the same. Replace with a signed, scannable QR payload when the backend is wired.
 */
export function DigitalTicketQR({ seed, className }: DigitalTicketQRProps) {
  const matrix = useMemo(() => generateQrMatrix(seed, 25), [seed]);
  const quiet = 2;
  const total = matrix.length + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${total} ${total}`}
      className={cn('h-full w-full', className)}
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code placeholder for your digital ticket"
    >
      <rect width={total} height={total} fill="#f5efe2" />
      {matrix.map((row, rowIndex) =>
        row.map((filled, colIndex) =>
          filled ? (
            <rect
              key={`${rowIndex}-${colIndex}`}
              x={colIndex + quiet}
              y={rowIndex + quiet}
              width="1.02"
              height="1.02"
              fill="#17130d"
            />
          ) : null,
        ),
      )}
    </svg>
  );
}
