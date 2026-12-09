/** Picks a round scale-bar length (1, 2 or 5 × 10ⁿ metres) that fits in maxPx. */
export interface ScaleBar {
  metres: number;
  px: number;
  label: string;
}

export function pickScaleBar(metresPerPixel: number, maxPx = 120): ScaleBar {
  if (!(metresPerPixel > 0) || !Number.isFinite(metresPerPixel)) {
    throw new Error(`Invalid metresPerPixel: ${metresPerPixel}`);
  }
  const maxMetres = metresPerPixel * maxPx;
  const pow = Math.pow(10, Math.floor(Math.log10(maxMetres)));
  let metres = pow;
  for (const m of [5, 2, 1]) {
    if (m * pow <= maxMetres) {
      metres = m * pow;
      break;
    }
  }
  return { metres, px: metres / metresPerPixel, label: formatDistance(metres) };
}

export function formatDistance(metres: number): string {
  if (metres >= 1000) return `${+(metres / 1000).toPrecision(3)} km`;
  if (metres >= 1) return `${+metres.toPrecision(3)} m`;
  return `${+(metres * 100).toPrecision(3)} cm`;
}
