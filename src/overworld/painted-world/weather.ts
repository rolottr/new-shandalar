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
    if (map.roads[index] & 1) continue;
    const terrain = map.terrain[index];
    if (seed % (terrain === 'ocean' || terrain === 'forest' ? 3 : 7)) continue;
    const x = (i + 0.5) * tile;
    const y = (j + 0.5) * tile;
    const t = (time * 0.27 + seed * 0.071 + i * 0.13 + j * 0.29) % 1;
    const alpha = Math.sin(Math.PI * t) ** 2;
    if (terrain === 'ocean' || terrain === 'swamp') {
      const px = x + 28 * t;
      const py = y - 6 * t;
      for (let k = 0; k < 3; k++) {
        const a = px + 7 * Math.sin(seed + k * 5 + t * 5);
        const b = py + 4 * k;
        const r = 16 * alpha + 5 - k * 2;
        pen.moveTo(a - r, b).quadraticCurveTo(a, b + 1.6, a + r, b - 1)
          .stroke({ width: 2.4, color: 0xdbfffe, alpha: alpha * (0.88 - k * 0.15) });
      }
    } else if (terrain === 'forest' || terrain === 'plains') {
      const u = x + 82 * t - 38 + Math.sin(t * 11) * 7;
      const v = y - 48 + 57 * t + 6 * Math.sin(t * 14 + i);
      const tilt = 5.2 * Math.cos(t * 14);
      pen.ellipse(u + 3, y + 11, 3.8, 1.4).fill({ color: 0x39290c, alpha: alpha * 0.38 });
      pen.moveTo(u - 6, v - tilt).quadraticCurveTo(u, v - 6, u + 6, v + tilt)
        .quadraticCurveTo(u, v + 5, u - 6, v - tilt)
        .fill({ color: seed % 2 ? 0xf6bf46 : 0xe7ee7f, alpha })
        .stroke({ color: 0x5c300e, width: 1.4, alpha: alpha * 0.92 });
      if (terrain === 'forest') {
        const second = u - 12 + Math.cos(t * 12) * 9;
        pen.ellipse(second, v - 13 + tilt, 4.5, 1.8 + Math.abs(tilt) * 0.28)
          .fill({ color: 0xfca546, alpha });
      }
    } else if (terrain === 'snow') {
      for (let k = 0; k < 4; k++) {
        pen.circle(x + 56 * t + k * 6, y + t * 45 + 9 * Math.sin(t * 7 + k), 2 + k * 0.28)
          .fill({ color: 0xffffff, alpha });
      }
    }
  }
}
