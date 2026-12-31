import { CanvasSource, Rectangle, Texture } from 'pixi.js';
import { loadPixelImage } from '../shandalar1997-sprites.ts';
import { prepareMaterials } from './ground.ts';
import { landmarkCrops, landmarkDensity } from './landmark-crops.ts';
import swamp from './swamp.webp?inline';
import materials from './materials.webp';
import groves from './groves.webp';
import understory from './understory.webp';
import landmarks from './landmarks.webp';

const artwork = { materials, land: groves, land2: understory, landmarks };

// Original sheet and frame selectors remain authoritative, including conquered castles.
const frames: Record<string, Record<number, number>> = {
  locatn01: { 3: 0, 4: 1, 0: 2, 14: 3, 5: 10, 13: 11, 12: 12, 15: 14, 16: 32, 17: 34, 1: 42, 2: 43 },
  locatn02: { 10: 9, 0: 39, 2: 45, 5: 54, 7: 55, 8: 56 },
  locatn03: { 13: 26, 5: 31, 2: 33, 1: 35, 16: 41, 4: 44, 3: 46, 0: 47, 12: 48, 14: 49 },
  locatn04: { 1: 13 },
  locatn05: { 12: 4, 13: 5, 14: 6, 15: 7, 2: 27, 3: 28, 1: 29, 0: 30, 4: 40, 5: 52, 17: 53 },
  locatn06: { 0: 15 },
  locatn07: { 5: 8, 4: 36, 0: 37, 2: 38, 1: 50, 3: 51 },
  castles1: { 0: 16, 2: 17, 8: 18, 1: 21, 3: 22, 10: 23 },
  castles2: { 0: 19, 2: 20, 1: 24, 3: 25 },
};

const replaced = new Set([
  ...Object.keys(frames), 'landtile', 'land', 'land2', 'sland', 'sland2', 'cstline1', 'cstline2',
]);

export async function loadWorldArt(
  sheets: Map<string, HTMLImageElement>,
  core: string[],
  load: (name: string) => Promise<unknown>,
): Promise<void> {
  const fresh = Promise.all(Object.entries(artwork).map(async ([name, url]) => [name, await loadPixelImage(url)] as const));
  const shared = Promise.all(core.filter(name => !replaced.has(name)).map(load));
  const [images, marsh] = await Promise.all([fresh, loadPixelImage(swamp)]);
  if (images.every(([, image]) => image)) {
    for (const [name, image] of images) sheets.set(name, image!);
    prepareMaterials(sheets.get('materials')!, sheets.get('land2')!, marsh);
  } else {
    await Promise.all(core.filter(name => replaced.has(name)).map(load));
  }
  await shared;
}

// Both cutout sheets omit empty margins from the renderer's 160 × 105 cells.
// The crop offset restores the original anchor, including across chunk seams.
export function drawWorldProp(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  tall: boolean,
  col: number,
  row: number,
  worldX: number,
  worldY: number,
  x: number,
  y: number,
): void {
  if (!tall) {
    ctx.drawImage(image, (col - 1) * 80, row * 48, 80, 48, x + 40, y + 48, 80, 48);
    return;
  }
  // Neighbours with the same coast or mountain roll use different paintings.
  // Columns 5–6 and 7–8 are companion pairs in the same row order.
  if (col === 1 || col === 3) {
    const tx = Math.floor(worldX / 80);
    const variant = (tx + Math.floor(tx / 3) + 2 * Math.floor(worldY / 80)) % 3;
    if (variant !== 0) col = (col === 1 ? 5 : 6) + 2 * (variant - 1);
  }
  ctx.drawImage(image, col * 104, row * 100, 104, 100, x + 32, y + 4, 104, 100);
}

export function landmarkTexture(
  atlas: HTMLImageElement,
  sources: Map<string, CanvasSource>,
  sheet: string,
  frame: number,
  variant?: number,
): Texture | null {
  const index = variant ?? frames[sheet]?.[frame];
  if (index === undefined) return null;
  let source = sources.get('landmarks');
  if (!source) {
    const canvas = document.createElement('canvas');
    canvas.width = atlas.naturalWidth;
    canvas.height = atlas.naturalHeight;
    canvas.getContext('2d')!.drawImage(atlas, 0, 0);
    source = new CanvasSource({ resource: canvas, resolution: landmarkDensity, scaleMode: 'linear' });
    sources.set('landmarks', source);
  }
  // Restore the transparent margins in sprite space so bounds and anchors stay fixed.
  const [x, y, w, h, dx, dy] = landmarkCrops[index];
  const d = landmarkDensity;
  return new Texture({
    source,
    frame: new Rectangle(x / d, y / d, w / d, h / d),
    orig: new Rectangle(0, 0, 160, 160),
    trim: new Rectangle(dx / d, dy / d, w / d, h / d),
  });
}
