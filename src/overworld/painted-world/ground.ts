import type { WorldMapData } from '../worldgen.ts';

const size = 320;
const area = size * size;
const gutter = 8;
const pitch = size + 2 * gutter;
const pixels = new WeakMap<HTMLImageElement, Uint32Array>();
const roads = new WeakMap<HTMLImageElement, HTMLCanvasElement>();

export function prepareMaterials(image: HTMLImageElement, understory: HTMLImageElement, swamp: HTMLImageElement | null): void {
  if (pixels.has(image)) return;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size * 10;
  const ctx = canvas.getContext('2d')!;
  for (let i = 0; i < 9; i++) {
    // Keep the clay and shore samples byte-exact by leaving their lossy atlas intact.
    if (i === 3 && swamp) {
      ctx.drawImage(swamp, 0, i * size);
      continue;
    }
    ctx.drawImage(image, (i % 3) * pitch + gutter, Math.floor(i / 3) * pitch + gutter, size, size, 0, i * size, size, size);
  }
  // The cutout atlas ends with one padded open-water swatch. Leave the
  // shore, sand and the brush used to break up the foam line untouched.
  ctx.globalAlpha = 0.88;
  ctx.drawImage(understory, gutter, understory.naturalHeight - pitch + gutter, size, size, 0, size, size, size);
  const data = new Uint32Array(ctx.getImageData(0, 0, size, canvas.height).data.buffer);
  for (let i = 0; i < area; i++) {
    // The grass under the foothill crags is interrupted by exposed stone.
    data[9 * area + i] = mix(data[i], data[4 * area + i], 0.38);
  }
  pixels.set(image, data);
}

function mix(a: number, b: number, t: number): number {
  const f = Math.max(0, Math.min(256, Math.round(t * 256)));
  const rb = (a & 0xff00ff) * (256 - f) + (b & 0xff00ff) * f;
  const g = (a & 0xff00) * (256 - f) + (b & 0xff00) * f;
  return 0xff000000 | ((rb >>> 8) & 0xff00ff) | ((g >>> 8) & 0xff00);
}

// Layer a broader, oblique swell under the small ripples. Use the same
// world-space sample offshore and at the edge of a mixed diamond.
function seaColor(texels: Uint32Array, pos: number, x: number, y: number): number {
  const u = (3 * x + y) >> 2;
  const v = (3 * y - x) >> 2;
  const swell = (v % size + size) % size * size + u % size;
  return mix(texels[area + pos], texels[area + swell], 0.4);
}

// Use only the existing route alpha, so even the asymmetric diagonal joins stay exact.
export function paintedRoads(mask: HTMLImageElement | undefined, atlas: HTMLImageElement | undefined) {
  if (!mask || !atlas) return mask;
  const cached = roads.get(mask);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = mask.naturalWidth;
  canvas.height = mask.naturalHeight;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(mask, 0, 0);
  const buffer = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const texels = pixels.get(atlas)!;
  const data = new Uint32Array(buffer.data.buffer);
  const width = canvas.width;
  for (let i = 0; i < data.length; i++) {
    const alpha = data[i] & 0xff000000;
    if (!alpha) continue;
    const pos = (3 * i % size) + (3 * Math.floor(i / width) % size) * size;
    const clay = texels[6 * area + pos];
    // Keep a dark shoulder inside the mask so the pale wheel track remains
    // distinct from dunes when the map is reduced to phone size.
    const edge = !data[i - 1] || !data[i + 1] || !data[i - width] || !data[i + width];
    const bank = !data[i - 2] || !data[i + 2] || !data[i - 2 * width] || !data[i + 2 * width];
    const dirt = bank ? mix(clay, 0xff251730, edge ? 0.65 : 0.32) : mix(clay, texels[2 * area + pos], 0.48);
    data[i] = alpha | (dirt & 0xffffff);
  }
  ctx.putImageData(buffer, 0, 0);
  roads.set(mask, canvas);
  return canvas;
}

// Sample the renderer's staggered grid in its two diagonal directions. Texture
// coordinates are global, including on the padded neighbours of a chunk edge.
export function paintGround(
  ctx: CanvasRenderingContext2D,
  atlas: HTMLImageElement,
  grid: Uint8Array,
  stride: number,
  colBase: number,
  rowBase: number,
  originX: number,
  originY: number,
  map: WorldMapData,
): void {
  const texels = pixels.get(atlas)!;
  const { width, height } = ctx.canvas;
  const buffer = ctx.createImageData(width, height);
  const data = new Uint32Array(buffer.data.buffer);
  // The sampler uses one grass index for three habitats. Only choose a
  // different underpainting at those same sample points, never move an edge.
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] !== 0) continue;
    const row = rowBase + Math.floor(i / stride);
    const col = colBase + i % stride;
    const habitat = map.terrain[Math.floor(row / 4) * map.width + col];
    if (habitat === 'forest') grid[i] = 8;
    if (habitat === 'mountain') grid[i] = 9;
  }
  const weights = new Float32Array(10);
  const land = new Uint8Array(4);
  // A slow bend in the brushwork breaks up repeated wave and grass patterns.
  // Displace only the texture lookup, leaving the sample lattice untouched.
  const drift = new Int16Array(width);
  for (let x = 0; x < width; x++) {
    const wx = x + originX;
    drift[x] = Math.round(21 * Math.sin(wx / 139) + 7 * Math.cos(wx / 65));
  }
  // Within constant drift, texels are consecutive until the texture wraps.
  // Exclusive ends fit in 16 bits even for a full 5120-pixel world row.
  const driftEnd = new Uint16Array(width);
  for (let x = width - 1; x >= 0; x--) {
    driftEnd[x] = x + 1 < width && drift[x] === drift[x + 1] ? driftEnd[x + 1] : x + 1;
  }
  for (let y = 0; y < height; y++) {
    const wy = y + originY;
    const offset = size + Math.round(32 * Math.sin(wy / 113) + 31 * Math.cos(wy / 79));
    for (let x = 0; x < width;) {
      const wx = x + originX;
      const u = wx / 80 + wy / 40;
      const v = wx / 80 - wy / 40;
      const left = Math.floor(u);
      const top = Math.floor(v);
      const row = left - top;
      const i = (row - rowBase) * stride + Math.floor((left + top) / 2) - colBase;
      const a = grid[i];
      const b = grid[i + stride + (row & 1)];
      const c = grid[i - stride + (row & 1)];
      const d = grid[i + 1];
      // The four corners stay fixed until the scanline crosses a diagonal.
      // Sample the edge again to preserve the original floating-point floor.
      const end = Math.min(width, (left + 1) * 80 - 2 * wy - originX, (top + 1) * 80 + 2 * wy - originX);
      if (a === b && a === c && a === d) {
        const base = a * area;
        do {
          const col = (x + originX + offset) % size;
          const from = ((wy + size + drift[x]) % size) * size + col - x;
          const limit = Math.min(end, driftEnd[x], x + size - col);
          if (a === 1) {
            do {
              data[y * width + x] = seaColor(texels, from + x, x + originX, wy);
              x++;
            } while (x < limit);
          } else {
            do {
              data[y * width + x] = texels[base + from + x];
              x++;
            } while (x < limit);
          }
        } while (x < end);
        continue;
      }

      // Collect distinct land materials once, in the original blend order.
      let count = 0;
      for (let k = 0; k < weights.length; k++) {
        if (k !== 1 && (k === a || k === b || k === c || k === d)) land[count++] = k;
      }
      if (count === 2 && a !== 1 && b !== 1 && c !== 1 && d !== 1) {
        const low = land[0], high = land[1];
        // Bilinear weights in units of 1/80². Along x both coordinates
        // advance by one, so the high material's weight is quadratic.
        // Its second difference is constant. The complementary weight
        // gives the same rounded 1/256 mix as the Float32 sums for all
        // 6401 numerators. Recheck if the lattice or mix precision changes.
        const u0 = wx + 2 * wy - 80 * left;
        const v0 = wx - 2 * wy - 80 * top;
        const A = +(a === high), B = +(b === high);
        const C = +(c === high), D = +(d === high);
        const bend = A - B - C + D;
        let n = 6400 * A + 80 * ((B - A) * u0 + (C - A) * v0) + bend * u0 * v0;
        let step = 80 * (B + C - 2 * A) + bend * (u0 + v0 + 1);
        do {
          const col = (x + originX + offset) % size;
          const from = ((wy + size + drift[x]) % size) * size + col - x;
          const limit = Math.min(end, driftEnd[x], x + size - col);
          do {
            const hi = n * n;
            const lo = (6400 - n) * (6400 - n);
            data[y * width + x] = mix(texels[low * area + from + x], texels[high * area + from + x], hi / (hi + lo));
            n += step;
            step += 2 * bend;
            x++;
          } while (x < limit);
        } while (x < end);
        continue;
      }
      do {
        const px = x + originX;
        const pos = ((wy + size + drift[x]) % size) * size + (px + offset) % size;
        const fu = px / 80 + wy / 40 - left;
        const fv = px / 80 - wy / 40 - top;
        weights[a] += (1 - fu) * (1 - fv);
        weights[b] += fu * (1 - fv);
        weights[c] += (1 - fu) * fv;
        weights[d] += fu * fv;
        let color = 0;
        let total = 0;
        for (let j = 0; j < count; j++) {
          const k = land[j];
          if (!weights[k]) continue;
          const w = weights[k] * weights[k];
          total += w;
          const sample = texels[k * area + pos];
          color = total === w ? sample : mix(color, sample, w / total);
        }
        const sea = weights[1];
        if (sea > 0) {
          const brush = ((texels[6 * area + pos] & 255) - 179) / 420;
          const depth = sea + brush - 0.5;
          color = depth < 0
            ? mix(color, texels[2 * area + pos], 1.15 + depth * 4)
            : mix(texels[7 * area + pos], seaColor(texels, pos, px, wy), depth * 2.6);
          const foamWeight = 1 - Math.abs(depth) * 21;
          if (foamWeight > 0) {
            const foam = mix(texels[7 * area + pos], 0xfff0ffff, 0.67);
            color = mix(color, foam, foamWeight);
          }
        }
        data[y * width + x] = color;
        x++;
        weights[a] = weights[b] = weights[c] = weights[d] = 0;
      } while (x < end);
    }
  }
  ctx.putImageData(buffer, 0, 0);
}
