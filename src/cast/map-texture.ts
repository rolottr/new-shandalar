import { Rectangle, Texture, type CanvasSource } from 'pixi.js';
import { castSheet } from './atlas.ts';

export function actorTexture(source: CanvasSource, name: string, index: number): Texture | null {
  const sheet = castSheet(name);
  if (!sheet) return null;
  const { w, h, mapTop } = sheet;
  return new Texture({
    source,
    frame: new Rectangle((index % 5) * w, Math.floor(index / 5) * h, w, h),
    orig: new Rectangle(0, 0, 194, 134),
    trim: new Rectangle(85 - w / 2, mapTop, w, h),
  });
}
