import { groupD8, Rectangle, Texture, CanvasSource } from 'pixi.js';
import { castFrame, castSheet } from './atlas.ts';
import { poseSize, poseStrip } from './motion';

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

export function poseTexture(
  img: HTMLImageElement, name: string, dir: number, pose: number,
  sources: Map<string, CanvasSource>, textures: Map<string, Texture>,
) {
  const { w, h, pad } = poseSize(name);
  const mapTop = castSheet(name)!.mapTop - pad;
  const { row, mirror } = castFrame(name, dir * 5);
  const strip = `motion:${name}:${row}`;
  const key = `${strip}:${pose}:${mirror}`;
  const cached = textures.get(key);
  if (cached) return cached;
  let source = sources.get(strip);
  if (!source) {
    const resource = poseStrip(img, name, row);
    source = new CanvasSource({ resource, scaleMode: 'linear', resolution: resource.height / h });
    sources.set(strip, source);
  }
  const texture = new Texture({
    source,
    frame: new Rectangle(pose * w, 0, w, h),
    rotate: mirror ? groupD8.MIRROR_HORIZONTAL : 0,
    orig: new Rectangle(0, 0, 194, 134),
    trim: new Rectangle(85 - w / 2, mapTop, w, h),
  });
  textures.set(key, texture);
  return texture;
}
