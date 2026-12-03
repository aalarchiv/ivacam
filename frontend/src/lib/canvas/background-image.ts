/// Paints the trace-over reference image onto the 2D canvas background.
///
/// Kept out of EntityCanvas2D so that component stays within its size budget;
/// the canvas only calls this after the stock (so the photo sits behind the
/// geometry but above the grid).
import type { BackgroundImageState } from '../state/background-image.svelte';

export function drawBackgroundImage(
  ctx: CanvasRenderingContext2D,
  project2: (x: number, y: number) => [number, number],
  scale: number,
  st: BackgroundImageState,
  img: HTMLImageElement | null,
): void {
  if (!img || !st.visible || st.opacity <= 0) return;
  const w = st.widthMm * scale;
  const h = st.heightMm * scale;
  if (!(w > 0) || !(h > 0)) return;
  const [cx, cy] = project2(st.x + st.widthMm / 2, st.y + st.heightMm / 2);
  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, st.opacity));
  ctx.translate(cx, cy);
  // Canvas Y points down, CAM Y points up ⇒ the rotation flips sign.
  ctx.rotate((-st.rotationDeg * Math.PI) / 180);
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
  ctx.restore();
}
