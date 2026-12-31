import type { ManaColor } from '../contracts/duel-port.ts';

export function castUrl(name: string): string {
  return new URL(`./art/${name}.webp`, import.meta.url).href;
}

// Logical crop inside the original 194 × 134 cell, centered at x = 85.
const player = { w: 44, h: 56, top: 24, mapTop: 24, density: 3 };
const human = { w: 56, h: 56, top: 22, mapTop: 29, density: 2 };
const knight = { w: 72, h: 72, top: 22, mapTop: 15, density: 2 };
const serpent = { w: 72, h: 56, top: 32, mapTop: 32, density: 2 };
const dragon = { w: 92, h: 72, top: 18, mapTop: 14, density: 2 };

const sheets = new Map([
  ...['ego_f', 'ego_m', 'sego_f', 'sego_m'].map(name => [name, player] as const),
  ...['bk_kht', 'w_kht'].map(name => [name, knight] as const),
  ...['bu_wrm', 'g_wrm'].map(name => [name, serpent] as const),
  ...['dg_rbg', 'dg_uwb'].map(name => [name, dragon] as const),
  ...['bu_djn', 'g_djn'].map(name => [name, { ...human, mapTop: 22 }] as const),
  ['troll', { ...human, h: 64, top: 16, mapTop: 23 }] as const,
  ...[
    'bk_fwz', 'bk_lrd', 'bu_amg', 'bu_lrd', 'bu_mwz', 'g_lrd',
    'g_mwz', 'r_amg', 'r_fwz', 'r_lrd', 'r_mwz', 'w_fwz', 'w_lrd',
  ].map(name => [name, human] as const),
]);

export function castSheet(name: string) {
  return sheets.get(name);
}

// East-facing bodies use reflected western keys. Cast shadows retain all eight
// rows so the light always comes from the same side.
export function castFrame(name: string, index: number) {
  const direction = Math.floor(index / 5);
  const mirror = direction > 4 && !name.startsWith('sego_');
  return { column: index % 5, row: mirror ? 8 - direction : direction, mirror };
}

export function drawActor(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  name: string,
  index: number,
  x: number, y: number, width: number, height: number,
): void {
  const sheet = sheets.get(name)!;
  const { w, h, top, density } = sheet;
  const { column, row, mirror } = castFrame(name, index);
  const [sx, sy, sw, sh] = sheet === player ? [65, 24, 40, 56] : [60, 22, 54, 72];
  const left = 85 - w / 2;
  const right = Math.min(sx + sw, left + w);
  const bottom = Math.min(sy + sh, top + h);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  if (mirror) {
    ctx.translate(2 * x + width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(img,
    (column * w + sx - left) * density,
    (row * h + sy - top) * density,
    (right - sx) * density, (bottom - sy) * density,
    x, y, width * (right - sx) / sw, height * (bottom - sy) / sh,
  );
  ctx.restore();
}

// Named guardians are pre-registered in the same 54 × 72 crop as their
// generic faction figure, including its foot offset.
export function drawGuardian(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number, y: number, width: number, height: number,
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, x, y, width, height);
  ctx.restore();
}

export function drawGuildlord(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  color: ManaColor,
  x: number, y: number, scale: number,
): void {
  const size = img.naturalHeight;
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img, 'WUBRG'.indexOf(color) * size, 0, size, size,
    Math.round(x - 32 * scale), Math.round(y - 48 * scale),
    Math.round(64 * scale), Math.round(64 * scale));
  ctx.restore();
}

export function drawPortrait(canvas: HTMLCanvasElement, img: HTMLImageElement, index: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = img.naturalWidth / 7;
  const h = img.naturalHeight / 2;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (index % 7) * w, Math.floor(index / 7) * h, w, h,
    0, 0, canvas.width, canvas.height);
}
