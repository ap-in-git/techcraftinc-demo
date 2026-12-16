/**
 * Deterministic decorative QR-style matrix for the digital ticket placeholder.
 * It is intentionally not a real QR payload — swap in a real encoder when the
 * ticket issuance backend is connected.
 */
export function generateQrMatrix(seed: string, size = 25): boolean[][] {
  const matrix: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const nextBit = () => {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    return ((hash >>> 0) % 100) < 47;
  };

  const finderOrigins: [number, number][] = [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ];

  const inFinderZone = (row: number, col: number) =>
    finderOrigins.some(([originRow, originCol]) => {
      const dr = row - originRow;
      const dc = col - originCol;
      return dr >= -1 && dr <= 7 && dc >= -1 && dc <= 7;
    });

  const drawFinder = (originRow: number, originCol: number) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const border = r === 0 || r === 6 || c === 0 || c === 6;
        const inner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        matrix[originRow + r][originCol + c] = border || inner;
      }
    }
  };

  finderOrigins.forEach(([row, col]) => drawFinder(row, col));

  for (let i = 8; i < size - 8; i += 1) {
    matrix[6][i] = i % 2 === 0;
    matrix[i][6] = i % 2 === 0;
  }

  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (inFinderZone(row, col)) continue;
      if (row === 6 || col === 6) continue;
      matrix[row][col] = nextBit();
    }
  }

  // Central emblem keeps the placeholder from ever looking like a scannable code.
  const center = Math.floor(size / 2);
  for (let r = center - 2; r <= center + 2; r += 1) {
    for (let c = center - 2; c <= center + 2; c += 1) {
      const edge = Math.abs(r - center) === 2 || Math.abs(c - center) === 2;
      matrix[r][c] = edge || (r === center && c === center);
    }
  }

  return matrix;
}
