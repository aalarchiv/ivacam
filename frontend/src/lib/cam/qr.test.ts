import { describe, expect, it } from 'vitest';
import { planQr, qrSvg } from './qr';

describe('planQr', () => {
  it('encodes the data into the standard module count for the EC level', () => {
    const plan = planQr('https://example.org', 1, 'M');
    expect(plan.modules).toBeGreaterThanOrEqual(21);
    expect(plan.modules % 4).toBe(1); // QR versions are 4·v + 1 modules
  });

  it('merges adjacent dark modules into runs', () => {
    const plan = planQr('IVA', 1, 'L');
    const darkModules = plan.runs.reduce((n, r) => n + (r.x1 - r.x0 + 1), 0);
    expect(plan.runs.length).toBeGreaterThan(0);
    expect(plan.runs.length).toBeLessThan(darkModules);
    for (const r of plan.runs) expect(r.x1).toBeGreaterThanOrEqual(r.x0);
  });

  it('sizes the page with the quiet zone', () => {
    const plan = planQr('A', 1, 'L', 4);
    expect(plan.sizeMm).toBeCloseTo((plan.modules + 8) * 1, 6);
  });

  it('is deterministic', () => {
    const a = planQr('same input', 0.8, 'Q');
    const b = planQr('same input', 0.8, 'Q');
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });
});

describe('qrSvg', () => {
  it('emits one rect per run with the module size', () => {
    const plan = planQr('hello', 2, 'M');
    const svg = qrSvg(plan, 2);
    expect((svg.match(/<rect/g) ?? []).length).toBe(plan.runs.length);
    expect(svg).toContain('height="2.0000"');
    expect(svg).toContain('mm"');
  });

  it('places the page at the requested origin', () => {
    const plan = planQr('hello', 1, 'M');
    const svg = qrSvg(plan, 1, 10, 20);
    expect(svg).toContain('width="');
    expect(svg).not.toContain('x="0.0000"');
  });
});
