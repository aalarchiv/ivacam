import { describe, expect, it } from 'vitest';
import { circlesSvg, closestTool, dowelPositions, dowelsSvg, pinPositions } from './dowel';

describe('dowelPositions', () => {
  it('spaces holes along +X by default', () => {
    const p = dowelPositions({ count: 3, spacingMm: 32, startX: 10, startY: 40, angleDeg: 0 });
    expect(p).toHaveLength(3);
    expect(p[0]).toEqual({ x: 10, y: 40 });
    expect(p[1].x).toBeCloseTo(42, 9);
    expect(p[2].x).toBeCloseTo(74, 9);
    expect(p[2].y).toBeCloseTo(40, 9);
  });

  it('follows the row direction', () => {
    const p = dowelPositions({ count: 2, spacingMm: 10, startX: 0, startY: 0, angleDeg: 90 });
    expect(p[1].x).toBeCloseTo(0, 9);
    expect(p[1].y).toBeCloseTo(10, 9);
  });

  it('always yields at least one hole', () => {
    expect(dowelPositions({ count: 0, spacingMm: 10, startX: 1, startY: 2, angleDeg: 0 })).toEqual([
      { x: 1, y: 2 },
    ]);
  });
});

describe('dowelsSvg', () => {
  it('emits one circle per hole in a millimetre page', () => {
    const svg = dowelsSvg(
      [
        { x: 0, y: 0 },
        { x: 32, y: 0 },
      ],
      8,
    );
    expect(svg.match(/<circle/g)).toHaveLength(2);
    expect(svg).toContain('width="');
    expect(svg).toContain('mm"');
    expect(svg).toContain('r="4.0000"');
  });

  it('flips Y for the SVG page so the holes land where asked', () => {
    // A hole at the top of the CAM layout must sit near the top of the SVG
    // page (small cy) once the page is flipped back by the importer.
    const svg = dowelsSvg(
      [
        { x: 0, y: 0 },
        { x: 0, y: 50 },
      ],
      6,
    );
    const cys = [...svg.matchAll(/cy="([0-9.]+)"/g)].map((m) => Number(m[1]));
    expect(cys).toHaveLength(2);
    expect(Math.min(...cys)).toBeLessThan(Math.max(...cys));
  });
});

describe('closestTool', () => {
  it('picks the nearest diameter and reports the deviation', () => {
    const tools = [{ diameter: 5 }, { diameter: 8 }, { diameter: 10 }];
    expect(closestTool(tools, 8.1)).toEqual({
      tool: { diameter: 8 },
      deviationMm: expect.any(Number),
    });
    expect(closestTool(tools, 8.1).deviationMm).toBeCloseTo(0.1, 9);
  });

  it('returns null when the library is empty', () => {
    const r = closestTool([], 6);
    expect(r.tool).toBeNull();
    expect(r.deviationMm).toBe(Infinity);
  });
});

describe('pinPositions', () => {
  it('shifts the row perpendicular to its direction', () => {
    const pins = pinPositions(
      [
        { x: 0, y: 0 },
        { x: 32, y: 0 },
      ],
      25,
      0,
    );
    expect(pins[0].y).toBeCloseTo(25, 9);
    expect(pins[0].x).toBeCloseTo(0, 9);
    expect(pins[1].x).toBeCloseTo(32, 9);
  });

  it('can flip to the other side', () => {
    const pins = pinPositions([{ x: 0, y: 0 }], 10, 0, -1);
    expect(pins[0].y).toBeCloseTo(-10, 9);
  });

  it('follows a rotated row', () => {
    const pins = pinPositions([{ x: 0, y: 0 }], 10, 90);
    expect(pins[0].x).toBeCloseTo(-10, 9);
    expect(pins[0].y).toBeCloseTo(0, 9);
  });
});

describe('circlesSvg', () => {
  it('emits one circle per entry with its own diameter', () => {
    const svg = circlesSvg([
      { x: 0, y: 0, d: 8 },
      { x: 20, y: 0, d: 7.8 },
    ]);
    expect(svg.match(/<circle/g)).toHaveLength(2);
    expect(svg).toContain('r="4.0000"');
    expect(svg).toContain('r="3.9000"');
  });
});
