// QR-code geometry — pure, vitest-coverable.
//
// The QR is encoded once (`qrcode`, pure JS) and emitted as SVG rectangles:
// horizontally adjacent dark modules are merged into a single run per row,
// which cuts the geometry (and the milled path) down several-fold versus one
// square per module. The dialog then imports the SVG as its own layer, like
// the dowel generator does.

import QRCode from 'qrcode';

export type QrEc = 'L' | 'M' | 'Q' | 'H';

export interface QrRun {
  /// Row index (0 = top row in QR space).
  y: number;
  /// First and last dark module index of the run (inclusive).
  x0: number;
  x1: number;
}

export interface QrPlan {
  /// Modules per side, without the quiet zone.
  modules: number;
  /// Full side length on the stock, mm (includes the quiet zone).
  sizeMm: number;
  /// Merged dark runs, one entry per horizontal stripe.
  runs: QrRun[];
}

/// Encode `data` and lay it out for a stock of `moduleMm` per module.
export function planQr(data: string, moduleMm: number, ec: QrEc, quietModules = 4): QrPlan {
  const qr = QRCode.create(data, { errorCorrectionLevel: ec });
  const n = qr.modules.size;
  const bits = qr.modules.data;
  const runs: QrRun[] = [];
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!bits[y * n + x]) {
        x++;
        continue;
      }
      const start = x;
      while (x < n && bits[y * n + x]) x++;
      runs.push({ y, x0: start, x1: x - 1 });
    }
  }
  const m = Math.max(0.1, moduleMm);
  return { modules: n, sizeMm: (n + 2 * quietModules) * m, runs };
}

/// SVG of the planned QR, placed with its bottom-left corner at (originX,
/// originY) in CAM coordinates. `width="…mm"` makes the importer resolve it
/// at 1 mm = 1 unit; the Y axis is flipped here because the importer turns
/// the SVG page around.
export function qrSvg(
  plan: QrPlan,
  moduleMm: number,
  originX = 0,
  originY = 0,
  quietModules = 4,
): string {
  const m = Math.max(0.1, moduleMm);
  const size = plan.sizeMm;
  const pageH = size;
  const rects = plan.runs
    .map((r) => {
      const x = originX + (r.x0 + quietModules) * m;
      const w = (r.x1 - r.x0 + 1) * m;
      // QR row 0 is the top row; CAM Y grows upward, SVG Y grows downward.
      const bottom = originY + (plan.modules - 1 - r.y + quietModules) * m;
      const svgY = pageH - (bottom - originY) - m;
      return `<rect x="${x.toFixed(4)}" y="${svgY.toFixed(4)}" width="${w.toFixed(4)}" height="${m.toFixed(4)}"/>`;
    })
    .join('\n  ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size.toFixed(4)}mm" height="${size.toFixed(4)}mm" viewBox="0 0 ${size.toFixed(4)} ${size.toFixed(4)}">
  <g fill="black" stroke="none">
  ${rects}
  </g>
</svg>
`;
}
