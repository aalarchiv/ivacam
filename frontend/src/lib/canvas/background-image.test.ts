import { describe, expect, it } from 'vitest';
import { drawBackgroundImage } from './background-image';

function fakeCtx() {
  const calls: string[] = [];
  const ctx = {
    save: () => calls.push('save'),
    restore: () => calls.push('restore'),
    translate: (x: number, y: number) => calls.push(`translate ${x} ${y}`),
    rotate: (a: number) => calls.push(`rotate ${a.toFixed(4)}`),
    drawImage: (...args: unknown[]) => calls.push(`drawImage ${args.length}`),
    globalAlpha: 1,
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx };
}

const state = {
  visible: true,
  x: 0,
  y: 0,
  widthMm: 10,
  heightMm: 10,
  rotationDeg: 0,
  opacity: 0.5,
  name: 'scan.png',
};

const project2 = (x: number, y: number): [number, number] => [x * 2, y * 2];

describe('drawBackgroundImage', () => {
  it('draws nothing without an image', () => {
    const { ctx, calls } = fakeCtx();
    drawBackgroundImage(ctx, project2, 2, state, null);
    expect(calls).toEqual([]);
  });

  it('draws nothing while hidden', () => {
    const { ctx, calls } = fakeCtx();
    drawBackgroundImage(ctx, project2, 2, { ...state, visible: false }, {} as HTMLImageElement);
    expect(calls).toEqual([]);
  });

  it('centres the image and applies opacity', () => {
    const { ctx, calls, raw } = fakeCtx();
    drawBackgroundImage(ctx, project2, 2, state, {} as HTMLImageElement);
    // 10 mm wide at scale 2 ⇒ 20 px; centre at (5,5) mm ⇒ (10,10) px.
    expect(calls).toContain('translate 10 10');
    expect(calls).toContain('drawImage 5');
    expect(raw.globalAlpha).toBeCloseTo(0.5, 6);
    expect(calls.indexOf('restore')).toBe(calls.length - 1);
  });

  it('flips the rotation sign for the Y-down canvas', () => {
    const { ctx, calls } = fakeCtx();
    drawBackgroundImage(ctx, project2, 2, { ...state, rotationDeg: 30 }, {} as HTMLImageElement);
    const rot = calls.find((c) => c.startsWith('rotate')) ?? '';
    expect(rot).toContain(`rotate ${((-30 * Math.PI) / 180).toFixed(4)}`);
  });

  it('skips degenerate sizes', () => {
    const { ctx, calls } = fakeCtx();
    drawBackgroundImage(ctx, project2, 2, { ...state, widthMm: 0 }, {} as HTMLImageElement);
    expect(calls).toEqual([]);
  });
});
