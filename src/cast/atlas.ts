import type { ManaColor } from '../contracts/duel-port.ts';

export function castUrl(name: string): string {
  return new URL(`./art/${name}.webp`, import.meta.url).href;
}

const player = { w: 56, h: 72, top: 14, mapTop: 14, density: 3 };
const human = { w: 56, h: 72, top: 14, mapTop: 21, density: 2 };
const knight = { w: 84, h: 88, top: 10, mapTop: 3, density: 2 };
const beast = { w: 144, h: 104, top: 4, mapTop: 4, density: 2 };

const sheets = new Map([
  ...['ego_f', 'ego_m', 'sego_f', 'sego_m'].map(name => [name, player] as const),
  ...['bk_kht', 'w_kht'].map(name => [name, knight] as const),
  ...['bu_wrm', 'g_wrm'].map(name => [name, beast] as const),
  ...['dg_rbg', 'dg_uwb'].map(name => [name, { ...beast, mapTop: 0 }] as const),
  ...['bu_djn', 'g_djn'].map(name => [name, { ...human, mapTop: 14 }] as const),
  ...[
    'bk_fwz', 'bk_lrd', 'bu_amg', 'bu_lrd', 'bu_mwz', 'g_lrd',
    'g_mwz', 'r_amg', 'r_fwz', 'r_lrd', 'r_mwz', 'troll', 'w_fwz', 'w_lrd',
  ].map(name => [name, human] as const),
]);

export function castSheet(name: string) {
  return sheets.get(name);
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
  const [sx, sy, sw, sh] = sheet === player ? [65, 24, 40, 56] : [60, 22, 54, 72];
  const left = 85 - w / 2;
  const right = Math.min(sx + sw, left + w);
  const bottom = Math.min(sy + sh, top + h);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(img,
    ((index % 5) * w + sx - left) * density,
    (Math.floor(index / 5) * h + sy - top) * density,
    (right - sx) * density, (bottom - sy) * density,
    x, y, width * (right - sx) / sw, height * (bottom - sy) / sh,
  );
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
