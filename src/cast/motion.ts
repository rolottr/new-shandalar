import { castSheet } from './atlas';

const TAU = Math.PI * 2;
export const heroStride = 64;
export const heroFrames = 16;
export const idleFrames = 12;
const recovery = 0.16;

// Distance is in actor-local pixels after collision and projection. The same
// contact clock drives all directions, including short stops and reversals.
export class Footing {
  phase = 0;
  rest = 1;
  constructor(readonly stride: number, readonly seed = 0) {}

  advance(travel: number, seconds: number) {
    if (travel > 0.001 && travel < this.stride) {
      this.phase = (this.phase + travel / this.stride) % 1;
      this.rest = 0;
    } else {
      this.rest = travel >= this.stride ? 1 : this.rest + seconds;
      if (this.rest > 0.38) this.phase = 0;
    }
  }

  frame(time: number, reduced: boolean, hero = true) {
    const count = hero ? heroFrames : 8;
    if (reduced) return count;
    if (this.rest < 0.045) return Math.round(this.phase * count) % count;
    if (this.rest < recovery) {
      const lead = this.phase < 0.5 ? 0 : 1;
      return count + idleFrames + lead * 2 + Number(this.rest > 0.10);
    }
    const cycle = (time / (hero ? 3.2 : 3.8) + this.seed) % 1;
    return count + Math.floor(cycle * idleFrames);
  }
}

export function strideFor(name: string) {
  if (name.endsWith('_kht') || name.startsWith('dg_')) return 78;
  if (name.endsWith('_wrm') || name.endsWith('_djn')) return 88;
  return 52;
}

type Pen = CanvasRenderingContext2D;

// Paint a bone between two joints, retaining its width. The small overlap
// between adjacent pieces hides the cut at the back of a bent knee.
function bone(c: Pen, img: HTMLImageElement, row: number,
  x: number, y: number, endX: number, endY: number, width: number, overlap: number,
  a: number, b: number, u: number, v: number) {
  const h = endY - y;
  c.save();
  c.translate(a, b);
  c.rotate(Math.atan2(a - u, v - b));
  c.scale(1, Math.hypot(u - a, v - b) / h);
  c.transform(1, 0, (x - endX) / h, 1, 0, 0);
  c.drawImage(img, x - width / 2, row * 168 + y - overlap, width, h + overlap,
    -width / 2, -overlap, width, h + overlap);
  c.restore();
}

// The two painted hero sheets share a 132 x 168 master. Boots, breeches,
// sleeves and head are cut from its standing key, never from a previous pose.
function heroPose(c: Pen, img: HTMLImageElement, row: number, frame: number) {
  const idle = frame >= heroFrames && frame < heroFrames + idleFrames;
  const stopping = frame >= heroFrames + idleFrames;
  const strength = idle ? 0 : stopping ? (frame % 2 ? 0.18 : 0.48) : 1;
  const phase = stopping ? (frame < heroFrames + idleFrames + 2 ? 0.12 : 0.62) : frame / heroFrames;
  const breath = idle ? Math.sin((frame - heroFrames) * TAU / idleFrames) : 0;
  const look = idle ? Math.max(0, -breath) ** 2 : 0;
  const side = Math.sin(row * Math.PI / 4);
  const depth = Math.cos(row * Math.PI / 4);
  const swing = Math.cos(TAU * (phase + 0.045)) * strength;
  const load = Math.sin(2 * TAU * phase);
  const hipY = 91 + strength * (2 + 4.5 * load);
  const hipX = 66 + depth * swing * 2;
  const lean = -side * strength * 5 - 1.6 * look;
  const y = row * 168;

  function leg(sign: number) {
    const t = (phase + (sign < 0 ? 0.5 : 0)) % 1;
    // Five intervals of support, then toe-off, fold, pass and heel strike.
    const flight = Math.max(0, (t - 5 / 16) / (11 / 16));
    const lift = strength * Math.sin(Math.PI * flight);
    const reach = strength * (t <= 5 / 16 ? 30 - 192 * t
      : -30 * Math.cos(Math.PI * flight) - 10 * Math.sin(TAU * flight));
    const rootX = hipX + sign * (9 - 5 * side * strength);
    const footX = 66 + sign * (17 - 14 * side * strength) - side * reach;
    const footY = 153 - lift * (15 + 8 * Math.cos(Math.PI * flight))
      + (depth * reach - Math.abs(depth) * 30 * strength) * 0.13;
    const kneeX = (rootX + footX) / 2 - side * (3 + 13 * lift + 4 * strength * load);
    const kneeY = (hipY + footY) / 2 - lift * 5;
    const sx = sign === 1 ? 78 : 54;
    bone(c, img, row, sx, 104, sx, 125, 21, 0, rootX, hipY - 1, kneeX, kneeY + 3);
    bone(c, img, row, sx + sign * 2, 123, sx + sign * 5, 153, 26, 3,
      kneeX, kneeY, footX, footY);
  }

  function arm(sign: number) {
    const shoulderX = hipX + sign * (17 - 10 * side) + lean * 0.6;
    const shoulderY = hipY - 31 - 1.8 * breath;
    const drive = sign * swing;
    const elbowX = shoulderX + sign * (5 - side * 4) + side * (14 * drive + 5 * strength);
    const elbowY = shoulderY + 20 - 5 * drive * drive - breath;
    const handX = elbowX + side * (8 * drive - 12 * strength) + sign * breath * 2;
    const handY = elbowY + 24 - side * strength * (10 - 10 * drive) - sign * drive * depth * 6;
    const sx = 66 + sign * 19;
    bone(c, img, 0, sx, 60, sx + 3 * sign, 85, 15, 3,
      shoulderX, shoulderY - 4, elbowX, elbowY + 3);
    bone(c, img, 0, sx + 5 * sign, 84, sx + 5 * sign, 108, 11, 3,
      elbowX, elbowY, handX, handY);
  }

  if (!idle) {
    arm(-1);
    leg(-1);
    // The away sleeve and boot sit under the torso shadow in profile.
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = `rgba(14, 8, 24, ${0.42 * side * strength})`;
    c.fillRect(0, 0, 132, 168);
    c.restore();
    leg(1);
  } else {
    c.drawImage(img, 0, y + 107, 132, 47, 0, 107, 132, 47);
  }
  c.save();
  c.translate(hipX, hipY);
  c.transform(1, 0, -lean / 58, 1 + breath * 0.044, 0, 0);
  c.translate(-66, -91);
  if (idle) {
    c.drawImage(img, 0, y + 51, 132, 58, 0, 51, 132, 58);
  } else {
    // At full profile the neutral hand overlaps the belt. The first
    // contact key exposes the side of the tunic behind the swinging arm.
    const source = row === 2 ? 132 : 0;
    const inset = row === 2 ? 54 : 51;
    c.drawImage(img, source + inset, y + 51, 132 - 2 * inset, 46, inset, 51, 132 - 2 * inset, 46);
  }
  c.translate(65, 53);
  c.rotate(0.12 * look);
  c.drawImage(img, 35, y + 22, 62, 33, -30 - 2 * look, -31, 62, 33);
  c.restore();
  if (!idle) arm(1);
}

// Roamers keep their individual painted action keys. Stagger compression at
// a contact and extension at the pass, leaving hems and planted toes behind.
function creaturePose(c: Pen, img: HTMLImageElement, row: number, frame: number, name: string) {
  const { w, h } = castSheet(name)!;
  const idle = frame >= 8 && frame < 8 + idleFrames;
  const stop = frame >= 8 + idleFrames;
  const passing = frame === 8 + idleFrames ? 2 : 4;
  const col = idle || (stop && frame % 2) ? 0 : stop ? passing : 1 + Math.floor(frame / 2);
  const t = idle ? (frame - 8) * TAU / idleFrames : frame * TAU / 8;
  const breath = idle ? Math.sin(t) : stop ? -0.5 : -Math.sin(t * 2 + 0.25);
  const serpentine = name.endsWith('_wrm') || name.endsWith('_djn');
  const bend = serpentine ? 2.8 : name.startsWith('dg_') ? 1.8 : 1;
  const rise = breath * (idle ? 1.1 : 1.55);
  const tilt = Math.sin(t - 0.55) * bend;
  const lag = Math.sin(t - 1.3) * (serpentine ? 2 : 0.7);
  const step = !idle && !stop && !serpentine ? (frame % 2 - 0.5) * strideFor(name) / 8 : 0;
  const push = Math.sin(row * Math.PI / 4) * step;
  const hinge = Math.floor(h * 0.46);
  const draw = (y: number, height: number, dx: number, dy: number, shear: number, stretch: number) => {
    c.save();
    c.transform(1, 0, shear, stretch, dx, dy);
    c.drawImage(img, col * w * 2, (row * h + y) * 2, w * 2, height * 2, 0, 0, w, height);
    c.restore();
  };
  const neck = Math.floor(h * 0.28);
  draw(0, neck + 1, tilt, -rise, (lag - tilt) / neck, 1);
  draw(neck, hinge - neck + 1, lag, neck - rise, -lag / (hinge - neck), 1);
  draw(hinge, h - hinge, 0, hinge - rise, push / (h - hinge), 1 + rise / (h - hinge));
}

export function poseStrip(img: HTMLImageElement, name: string, row: number) {
  const hero = name.startsWith('ego_');
  const count = (hero ? heroFrames : 8) + idleFrames + 4;
  const { w, h } = castSheet(name)!;
  const density = hero ? 2 : 1.5;
  const canvas = document.createElement('canvas');
  canvas.width = w * count * density;
  canvas.height = h * density;
  const c = canvas.getContext('2d')!;
  c.scale(density, density);
  for (let i = 0; i < count; i++) {
    c.save();
    c.translate(i * w, 0);
    c.beginPath();
    c.rect(0, 0, w, h);
    c.clip();
    if (hero) {
      c.scale(1 / 3, 1 / 3);
      heroPose(c, img, row, i);
    } else {
      creaturePose(c, img, row, i, name);
    }
    c.restore();
  }
  return canvas;
}
