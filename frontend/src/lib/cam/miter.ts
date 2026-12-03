// Miter (Gehrung) planning math — pure, vitest-coverable.
//
// A miter cut bevels a board edge at a chosen face angle so two boards can be
// glued at a corner. On a 3-axis mill this is a chamfer along the selected
// contour, cut with a V-bit whose included tip angle matches the desired face
// angle: a cone with half-angle α leaves a face inclined by (90° − α) to the
// surface. So for a 45° miter the bit needs a 90° included angle — the angle
// Estlcam's Gehrung dialog derives from its "Winkel" field.
//
// Everything here is numeric and side-effect free; the dialog turns the plan
// into a chamfer operation.

const DEG = Math.PI / 180;

export interface MiterParams {
  /// Face angle to the workpiece surface, degrees (Estlcam "Winkel", 1–89).
  faceAngleDeg: number;
  /// Depth of the bevel measured down from the surface, mm (> 0).
  depthMm: number;
  /// The selected tool's included tip angle, degrees.
  tipAngleDeg: number;
  /// The selected tool's tip flat diameter (0 for a pointed V-bit), mm.
  tipDiameterMm: number;
  /// The selected tool's overall diameter, mm.
  toolDiameterMm: number;
}

export interface MiterPlan {
  /// Chamfer width on the surface: depth / tan(face angle).
  widthMm: number;
  /// Included tip angle a V-bit needs for this face angle.
  requiredTipAngleDeg: number;
  /// Signed difference between the tool and the required tip angle.
  tipAngleDeltaDeg: number;
  /// True when the tool's cone cannot physically reach the requested width
  /// (the shank would rub): width is clamped to the cone's reach.
  capped: boolean;
  /// Width actually usable with this tool (== widthMm unless capped).
  effectiveWidthMm: number;
  /// Depth that the pipeline will actually produce for `effectiveWidthMm`.
  effectiveDepthMm: number;
}

export function planMiter(p: MiterParams): MiterPlan {
  const angle = Math.min(89, Math.max(1, p.faceAngleDeg));
  const depth = Math.max(0, p.depthMm);
  // Face angle β to the surface ⇒ cone half-angle α = 90° − β.
  const requiredTipAngleDeg = 2 * (90 - angle);
  const widthMm = depth / Math.tan(angle * DEG);
  const reach = Math.max(0, (p.toolDiameterMm - p.tipDiameterMm) / 2);
  const capped = reach > 0 && widthMm > reach;
  const effectiveWidthMm = capped ? reach : widthMm;
  const half = (p.tipAngleDeg / 2) * DEG;
  const tanHalf = Math.tan(half);
  const effectiveDepthMm = tanHalf > 0 ? (effectiveWidthMm - p.tipDiameterMm / 2) / tanHalf : depth;
  return {
    widthMm,
    requiredTipAngleDeg,
    tipAngleDeltaDeg: p.tipAngleDeg - requiredTipAngleDeg,
    capped,
    effectiveWidthMm,
    effectiveDepthMm: Math.max(0, effectiveDepthMm),
  };
}

/// True when the tool's cone is too far from the requested face angle for the
/// result to look like a miter (more than 5° off).
export function miterToolMismatch(plan: MiterPlan): boolean {
  return Math.abs(plan.tipAngleDeltaDeg) > 5;
}

/// Gestufte Fase mit einem Schaftfräser (O-319).
///
/// Eine Fase mit beliebigem Winkel lässt sich mit einem Schaftfräser nur
/// stufenweise herstellen: je Zustellung wird der Streifen gefräst, der auf
/// dieser Tiefe neu freiliegt. Bei Fasenwinkel β (zur Oberfläche) und
/// Zustellung s liegt der Streifen zwischen w(i−1) und w(i) mit
/// w(i) = i·s / tan(β); die Fräsermitte gehört auf die Streifenmitte,
/// also (w(i−1) + w(i)) / 2. Der Kern kennt dafür `stock_to_leave_mm`:
/// positiv schiebt die Bahn von der Wand weg, negativ zur Wand bzw. über
/// sie hinaus. Für die Kontur „innen" gilt
///     Bahnabstand = Fräserradius + stock_to_leave,
/// deshalb ist stock_to_leave = Streifenmitte − Fräserradius.
export interface SteppedMiterParams {
  faceAngleDeg: number;
  depthMm: number;
  /// Zustellung je Stufe, mm (> 0).
  stepdownMm: number;
  /// Radius des Schaftfräsers, mm.
  toolRadiusMm: number;
  /// Obergrenze der Stufen (Schutz gegen Tippfehler wie 0,01 mm).
  maxPasses?: number;
}

export interface SteppedMiterPass {
  /// Ziel-Z dieser Stufe (negativ).
  zMm: number;
  /// Fasenbreite an der Oberfläche bis zu dieser Stufe, mm.
  widthMm: number;
  /// Streifenmitte ab der Kante, mm (= Bahnabstand der Fräsermitte).
  centerMm: number;
  /// Wert für `stock_to_leave_mm` dieses Arbeitsgangs.
  stockToLeaveMm: number;
}

export function steppedMiterPasses(p: SteppedMiterParams): SteppedMiterPass[] {
  const angle = Math.min(89, Math.max(1, p.faceAngleDeg));
  const depth = Math.max(0, p.depthMm);
  if (depth <= 0) return [];
  const step = Math.max(0.05, p.stepdownMm);
  const maxPasses = Math.max(1, p.maxPasses ?? 200);
  const n = Math.min(maxPasses, Math.max(1, Math.ceil(depth / step)));
  const s = depth / n;
  const tan = Math.tan(angle * DEG);
  const passes: SteppedMiterPass[] = [];
  let prevWidth = 0;
  for (let i = 1; i <= n; i++) {
    const z = -i * s;
    const width = Math.abs(z) / tan;
    const center = (prevWidth + width) / 2;
    passes.push({
      zMm: z,
      widthMm: width,
      centerMm: center,
      stockToLeaveMm: center - p.toolRadiusMm,
    });
    prevWidth = width;
  }
  return passes;
}
