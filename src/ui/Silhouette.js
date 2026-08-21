/**
 * Paints a descriptor's orthographic view onto a canvas.
 *
 * These little squares are the closest thing the player gets to seeing through
 * the recogniser's eyes: exactly the arrays the matcher compares.
 */
export function drawView(canvas, data, n, tint = [111, 157, 255]) {
  if (!canvas) return;
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(n, n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      // Canvas Y grows downward, the descriptor's grows upward.
      const v = data ? data[(n - 1 - y) * n + x] : 0;
      const i = (y * n + x) * 4;
      const a = Math.min(1, v * 2.2);
      img.data[i] = 12 + tint[0] * a;
      img.data[i + 1] = 16 + tint[1] * a;
      img.data[i + 2] = 30 + tint[2] * a;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}
