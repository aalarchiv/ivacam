// Dowel (Dübel) layout math — pure, vitest-coverable.
//
// Estlcam's "Dübel" places a row of dowel holes on a workpiece edge so two
// boards can be indexed. ivaCAM has no explicit-position drill op, so the
// dialog turns the layout into circle geometry (an imported SVG) and points
// the existing drill op at it. Everything numeric lives here.

const DEG = Math.PI / 180;

export interface DowelLayout {
  /// Number of holes (>= 1).
  count: number;
  /// Centre-to-centre distance, mm.
  spacingMm: number;
  /// First hole, mm.
  startX: number;
  startY: number;
  /// Row direction in degrees (0 = +X).
  angleDeg: number;
}

export interface Point {
  x: number;
  y: number;
}

export function dowelPositions(l: DowelLayout): Point[] {
  const count = Math.max(1, Math.round(l.count));
  const spacing = Math.max(0, l.spacingMm);
  const cos = Math.cos(l.angleDeg * DEG);
  const sin = Math.sin(l.angleDeg * DEG);
  const out: Point[] = [];
  for (let i = 0; i < count; i++) {
    out.push({ x: l.startX + i * spacing * cos, y: l.startY + i * spacing * sin });
  }
  return out;
}

export interface Circle {
  x: number;
  y: number;
  d: number;
}

/// SVG carrying one circle per entry, in millimetres (the importer resolves
/// `width="…mm"` at 1 mm = 1 user unit and flips the Y axis, so the page is
/// laid out bottom-up here).
export function circlesSvg(circles: readonly Circle[], marginMm = 5): string {
  if (circles.length === 0) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="1mm" height="1mm" viewBox="0 0 1 1"></svg>\n';
  }
  const minX = Math.min(...circles.map((c) => c.x - c.d / 2)) - marginMm;
  const maxX = Math.max(...circles.map((c) => c.x + c.d / 2)) + marginMm;
  const minY = Math.min(...circles.map((c) => c.y - c.d / 2)) - marginMm;
  const maxY = Math.max(...circles.map((c) => c.y + c.d / 2)) + marginMm;
  const w = maxX - minX;
  const h = maxY - minY;
  const body = circles
    .map((c) => {
      const cx = c.x - minX;
      const cy = h - (c.y - minY);
      return `<circle cx="${cx.toFixed(4)}" cy="${cy.toFixed(4)}" r="${(c.d / 2).toFixed(4)}" fill="none" stroke="black" stroke-width="0.1"/>`;
    })
    .join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w.toFixed(4)}mm" height="${h.toFixed(4)}mm" viewBox="0 0 ${w.toFixed(4)} ${h.toFixed(4)}">
  ${body}
</svg>
`;
}

/// Backwards-compatible helper: one circle per hole at the given diameter.
export function dowelsSvg(positions: readonly Point[], diameterMm: number, marginMm = 5): string {
  const d = Math.max(0.1, diameterMm);
  return circlesSvg(
    positions.map((p) => ({ x: p.x, y: p.y, d })),
    marginMm,
  );
}

/// A matching row of dowel pins, shifted perpendicular to the hole row by
/// `offsetMm` (so they can be cut from the same board without touching the
/// holes). The row direction follows the hole layout.
export function pinPositions(
  holes: readonly Point[],
  offsetMm: number,
  angleDeg: number,
  side: 1 | -1 = 1,
): Point[] {
  const rad = (angleDeg * Math.PI) / 180;
  // Left normal of the row direction.
  const nx = -Math.sin(rad) * offsetMm * side;
  const ny = Math.cos(rad) * offsetMm * side;
  return holes.map((p) => ({ x: p.x + nx, y: p.y + ny }));
}

/// Closest tool of the wanted kind; returns the deviation in mm so the
/// dialog can warn when no exact drill is in the library.
export function closestTool<T extends { diameter: number }>(
  tools: readonly T[],
  diameterMm: number,
): { tool: T | null; deviationMm: number } {
  let best: T | null = null;
  let bestDev = Infinity;
  for (const t of tools) {
    const dev = Math.abs(t.diameter - diameterMm);
    if (dev < bestDev) {
      bestDev = dev;
      best = t;
    }
  }
  return { tool: best, deviationMm: best ? bestDev : Infinity };
}
