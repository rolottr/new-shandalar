import type { Graphics } from 'pixi.js';
import type { WorldMapData } from '../worldgen';

// All marks live below actors, road markers and labels. Keep the same seed
// when a patch re-enters the camera or crosses a baked chunk boundary.
export function drawWeather(
  pen: Graphics, map: WorldMapData, time: number, tile: number,
  cx: number, cy: number, radiusX: number, radiusY: number,
) {
  const x0 = Math.max(0, Math.floor((cx - radiusX) / tile) - 1);
  const x1 = Math.min(map.width, Math.ceil((cx + radiusX) / tile) + 1);
  const y0 = Math.max(0, Math.floor((cy - radiusY) / tile) - 1);
  const y1 = Math.min(map.height, Math.ceil((cy + radiusY) / tile) + 1);
  for (let j = y0; j < y1; j++) for (let i = x0; i < x1; i++) {
    const index = i + j * map.width;
    const seed = map.decorSeed[index];
    if (seed % 5 || map.roads[index] & 1) continue;
    const terrain = map.terrain[index];
    const x = (i + 0.5) * tile;
    const y = (j + 0.5) * tile;
    const t = (time * 0.27 + seed * 0.071 + i * 0.13 + j * 0.29) % 1;
    const alpha = Math.sin(Math.PI * t) ** 2;
    if (terrain === 'ocean' || terrain === 'swamp') {
      const px = x + 17 * t;
      const py = y - 6 * t;
      for (let k = 0; k < 3; k++) {
        const a = px + 7 * Math.sin(seed + k * 5 + t * 5);
        const b = py + 4 * k;
        const r = 9 * alpha + 3 - k * 2;
        pen.moveTo(a - r, b).quadraticCurveTo(a, b + 1.6, a + r, b - 1)
          .stroke({ width: 1.6, color: 0xc3ebee, alpha: alpha * (0.53 - k * 0.11) });
      }
    } else if (terrain === 'forest' || terrain === 'plains') {
      const u = x + 52 * t - 28 + Math.sin(t * 11) * 7;
      const v = y - 35 + 44 * t + 6 * Math.sin(t * 14 + i);
      const tilt = 3.5 * Math.cos(t * 14);
      pen.ellipse(u + 3, y + 11, 3.8, 1.4).fill({ color: 0x39290c, alpha: alpha * 0.38 });
      pen.moveTo(u - 4, v - tilt).quadraticCurveTo(u, v - 4, u + 4, v + tilt)
        .quadraticCurveTo(u, v + 3, u - 4, v - tilt)
        .fill({ color: seed % 2 ? 0xf6bf46 : 0xe7ee7f, alpha: alpha * 0.94 });
    }
  }
}
