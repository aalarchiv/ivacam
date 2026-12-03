import { describe, expect, it } from 'vitest';
import { miterToolMismatch, planMiter, steppedMiterPasses } from './miter';

describe('planMiter', () => {
  it('turns a 45° face angle at 5 mm depth into a 5 mm chamfer and a 90° V-bit', () => {
    const p = planMiter({
      faceAngleDeg: 45,
      depthMm: 5,
      tipAngleDeg: 90,
      tipDiameterMm: 0,
      toolDiameterMm: 12,
    });
    expect(p.widthMm).toBeCloseTo(5, 6);
    expect(p.requiredTipAngleDeg).toBeCloseTo(90, 6);
    expect(p.tipAngleDeltaDeg).toBeCloseTo(0, 6);
    expect(p.capped).toBe(false);
    expect(p.effectiveWidthMm).toBeCloseTo(5, 6);
    expect(p.effectiveDepthMm).toBeCloseTo(5, 6);
    expect(miterToolMismatch(p)).toBe(false);
  });

  it('needs a sharper bit for a steeper face angle', () => {
    // 60° to the surface ⇒ included tip angle 60°.
    const p = planMiter({
      faceAngleDeg: 60,
      depthMm: 4,
      tipAngleDeg: 60,
      tipDiameterMm: 0,
      toolDiameterMm: 10,
    });
    expect(p.requiredTipAngleDeg).toBeCloseTo(60, 6);
    expect(p.widthMm).toBeCloseTo(4 / Math.tan((60 * Math.PI) / 180), 6);
  });

  it('reports a tool mismatch beyond 5°', () => {
    const p = planMiter({
      faceAngleDeg: 45,
      depthMm: 3,
      tipAngleDeg: 60,
      tipDiameterMm: 0,
      toolDiameterMm: 10,
    });
    expect(miterToolMismatch(p)).toBe(true);
  });

  it('caps the width at the cone reach when the bit is too small', () => {
    const p = planMiter({
      faceAngleDeg: 45,
      depthMm: 8,
      tipAngleDeg: 90,
      tipDiameterMm: 0,
      toolDiameterMm: 6,
    });
    expect(p.capped).toBe(true);
    expect(p.effectiveWidthMm).toBeCloseTo(3, 6);
    expect(p.effectiveDepthMm).toBeCloseTo(3, 6);
  });

  it('accounts for the tip flat when deriving the depth', () => {
    const p = planMiter({
      faceAngleDeg: 45,
      depthMm: 5,
      tipAngleDeg: 90,
      tipDiameterMm: 0.4,
      toolDiameterMm: 12,
    });
    // width 5 with a 0.4 mm flat ⇒ (5 − 0.2) / tan(45°) = 4.8 mm deep.
    expect(p.effectiveDepthMm).toBeCloseTo(4.8, 6);
  });

  it('clamps silly angles instead of dividing by zero', () => {
    const p = planMiter({
      faceAngleDeg: 0,
      depthMm: 2,
      tipAngleDeg: 90,
      tipDiameterMm: 0,
      toolDiameterMm: 12,
    });
    expect(Number.isFinite(p.widthMm)).toBe(true);
    expect(p.widthMm).toBeGreaterThan(0);
  });
});

describe('steppedMiterPasses', () => {
  it('teilt die Tiefe gleichmäßig in Stufen', () => {
    const p = steppedMiterPasses({
      faceAngleDeg: 45,
      depthMm: 5,
      stepdownMm: 1,
      toolRadiusMm: 1.5,
    });
    expect(p).toHaveLength(5);
    expect(p[0].zMm).toBeCloseTo(-1, 9);
    expect(p[4].zMm).toBeCloseTo(-5, 9);
  });

  it('setzt die Bahn auf die Streifenmitte (nicht auf die Fasenbreite)', () => {
    const p = steppedMiterPasses({
      faceAngleDeg: 45,
      depthMm: 4,
      stepdownMm: 1,
      toolRadiusMm: 1.5,
    });
    // 45°: Breite = Tiefe. Stufe 1: Streifen 0..1 ⇒ Mitte 0,5.
    expect(p[0].centerMm).toBeCloseTo(0.5, 9);
    expect(p[0].stockToLeaveMm).toBeCloseTo(0.5 - 1.5, 9);
    // Stufe 2: Streifen 1..2 ⇒ Mitte 1,5.
    expect(p[1].centerMm).toBeCloseTo(1.5, 9);
  });

  it('begrenzt die Stufenzahl', () => {
    const p = steppedMiterPasses({
      faceAngleDeg: 45,
      depthMm: 10,
      stepdownMm: 0.01,
      toolRadiusMm: 1.5,
      maxPasses: 20,
    });
    expect(p).toHaveLength(20);
  });

  it('liefert für Tiefe 0 keine Stufen', () => {
    expect(
      steppedMiterPasses({ faceAngleDeg: 45, depthMm: 0, stepdownMm: 1, toolRadiusMm: 1.5 }),
    ).toEqual([]);
  });
});
