import { groupD8, Rectangle, Texture, type CanvasSource } from 'pixi.js';
import { castFrame, castSheet } from './atlas.ts';

export function actorTexture(source: CanvasSource, name: string, index: number): Texture | null {
  const sheet = castSheet(name);
  if (!sheet) return null;
  const { w, h, mapTop } = sheet;
  const { column, row, mirror } = castFrame(name, index);
  return new Texture({
    source,
    frame: new Rectangle(column * w, row * h, w, h),
    rotate: mirror ? groupD8.MIRROR_HORIZONTAL : 0,
    orig: new Rectangle(0, 0, 194, 134),
    trim: new Rectangle(85 - w / 2, mapTop, w, h),
  });
}
