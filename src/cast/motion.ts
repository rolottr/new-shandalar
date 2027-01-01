import { castSheet } from './atlas';

const TAU = Math.PI * 2;
export const heroStride = 64;
const travelFrames = 16;
export const heroHeight = 64;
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
    const count = travelFrames;
    if (this.rest < 0.045) return Math.round(this.phase * count) % count;
    if (reduced) return count;
    if (this.rest < recovery) {
      const lead = this.phase < 0.5 ? 0 : 1;
      return count + idleFrames + lead * 2 + Number(this.rest > 0.10);
    }
    const cycle = (time / (hero ? 2.8 : 3.1) + this.seed) % 1;
    return count + Math.floor(cycle * idleFrames);
  }
}

export function strideFor(name: string) {
  if (name.endsWith('_kht') || name.startsWith('dg_')) return 78;
  if (name.endsWith('_wrm') || name.endsWith('_djn')) return 88;
  return 44;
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

// In depth the sole rolls off sooner than in profile. The first three
// intervals cancel travel at 12 painted pixels per frame in either direction.
const depthArc = [9, -3, -15, -27, -28, -26, -23, -19, -15, -12, -11, -9, -7, -4, 1, 7];

function heroPose(c: Pen, img: HTMLImageElement, row: number, frame: number, diagonal: number) {
  const idle = frame >= travelFrames && frame < travelFrames + idleFrames;
  const stopping = frame >= travelFrames + idleFrames;
  const strength = idle ? 0 : stopping ? (frame % 2 ? 0.18 : 0.48) : 1;
  const phase = stopping ? (frame < travelFrames + idleFrames + 2 ? 0.12 : 0.62) : frame / travelFrames;
  const breath = idle ? Math.sin((frame - travelFrames) * TAU / idleFrames) : 0;
  const look = idle ? Math.max(0, -breath) ** 2 : 0;
  const heading = row === 1 ? diagonal : row === 3 ? Math.PI - diagonal : row * Math.PI / 4;
  const side = Math.sin(heading);
  const depth = Math.cos(heading);
  const nearLeg = row > 2 ? -1 : 1;
  const swing = Math.cos(TAU * phase) * strength;
  const support = Math.cos(TAU * (phase - 2.5 / travelFrames));
  const hipY = 91 + strength * (1 + 2.5 * Math.sin(2 * TAU * phase));
  const hipX = 66 + depth * support * strength * 2.5 + 3 * breath;
  const lean = -side * strength * 3 - 6 * look;
  const y = row * 168;

  function leg(sign: number) {
    const t = (phase + (sign === nearLeg ? 0 : 0.5)) % 1;
    const toeOff = 5 / travelFrames;
    const flight = Math.max(0, (t - toeOff) / (1 - toeOff));
    const lift = strength * Math.sin(Math.PI * flight);
    const extension = heroStride * 3 * toeOff / 2;
    const reach = strength * (t <= toeOff ? extension - heroStride * 3 * t
      : -extension * Math.cos(Math.PI * flight) - 5 * Math.sin(TAU * flight));
    // Narrow the standing stance into two tracks beneath the hips. Only
    // the free foot moves inward on the pass, leaving the support foot fixed.
    const track = Math.abs(depth) * (7.5 - 2 * lift);
    const rootX = hipX + sign * (9 - 7 * side * strength);
    const footX = 66 + sign * (17 + (track - 17) * strength) - side * reach;
    const key = Math.round(t * travelFrames) % travelFrames;
    const depthY = depthArc[depth < 0 ? (travelFrames + 3 - key) % travelFrames : key];
    const footY = 153 + strength * Math.abs(depth) * depthY
      - lift * (10 + 5 * Math.cos(Math.PI * flight)) * side;
    const ankleY = footY - 11;
    const ankleX = footX + side * 2;

    // Flexion is along the direction of travel. Head-on, the knee stays
    // on the hip-to-ankle line.
    const dx = ankleX - rootX;
    const dy = ankleY - hipY;
    const length = Math.hypot(dx, dy);
    const bend = side * strength * 0.68 * Math.sqrt(Math.max(0, 30 ** 2 - (length / 2) ** 2));
    const kneeX = rootX + dx / 2 - bend * dy / length;
    const kneeY = hipY + dy / 2 + bend * dx / length;
    const sx = sign === 1 ? 78 : 54;
    bone(c, img, row, sx, 104, sx, 125, 21, 0, rootX, hipY - 1, kneeX, kneeY + 3);
    bone(c, img, row, sx + sign * 2, 123, sx + sign * 4, 144, 26, 3,
      kneeX, kneeY, ankleX, ankleY + 3);
    // Both toes point down the path. The standing key splays them apart.
    if (!stopping && row === 0) {
      c.drawImage(img, 132 + 62, y + 142, 17, 12, footX - 8, ankleY, 17, 12);
    } else if (stopping || row === 4) {
      c.drawImage(img, sx + sign * 5 - 13, y + 142, 26, 12, footX - 13, ankleY, 26, 12);
    } else {
      c.save();
      c.translate(ankleX, ankleY);
      c.rotate(-0.65 * side * lift * Math.cos(Math.PI * flight));
      c.drawImage(img, 36, y + 142, 26, 12, -13, -1, 26, 12);
      c.restore();
    }
  }

  if (!idle) {
    const front = row === 0 || row === 4 ? (swing > 0 ? 1 : -1) : nearLeg;
    leg(-front);
    c.save();
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = `rgba(14, 8, 24, ${0.42 * side * strength})`;
    c.fillRect(0, 0, 132, heroHeight * 3);
    c.restore();
    leg(front);
  } else {
    // Shift weight through the breeches and knees. The boots stay planted.
    const knee = 1.8 * breath - 2 * look;
    c.save();
    c.translate(3 * breath, 100);
    c.transform(1, 0, (knee - 3 * breath) / 24, 1, 0, 0);
    c.drawImage(img, 0, y + 100, 132, 25, 0, 0, 132, 25);
    c.restore();
    c.save();
    c.translate(knee, 124);
    c.transform(1, 0, -knee / 18, 1, 0, 0);
    c.drawImage(img, 0, y + 124, 132, 19, 0, 0, 132, 19);
    c.restore();
    c.drawImage(img, 0, y + 142, 132, 12, 0, 142, 132, 12);
  }

  // Retain the directional sleeve, hand, braid and sash silhouettes as a
  // single painted key. Drive the opposing arm forward at heel strike.
  const key = swing > 0.85 ? 2 : swing > 0.5 ? 1 : swing < -0.5 ? 3 : 0;
  const x = key * 132;
  c.save();
  c.translate(hipX, hipY);
  c.transform(1, 0, -lean / 58, 1 + breath * 0.079, 0, 0);
  c.translate(-66, -91);
  const upper = key === 0 && !idle ? 56 : key === 3 && row === 2 ? 49 : 53;
  c.drawImage(img, x, y + 51, 132, upper, 0, 51, 132, upper);
  c.translate(65, 53);
  c.rotate(0.16 * look);
  const glance = look > 0.6 ? (row < 2 ? row + 1 : row - 1) : row;
  c.drawImage(img, 35, glance * 168 + 22, 62, 33, -30 - 2 * look, -31, 62, 33);
  c.restore();
}

// Roamers keep their individual painted action keys. Stagger compression at
// a contact and extension at the pass, leaving hems and planted toes behind.
function creaturePose(c: Pen, img: HTMLImageElement, row: number, frame: number, name: string) {
  const { w, h } = castSheet(name)!;
  const idle = frame >= travelFrames && frame < travelFrames + idleFrames;
  const stop = frame >= travelFrames + idleFrames;
  const passing = frame === travelFrames + idleFrames ? 2 : 4;
  const col = idle || (stop && frame % 2) ? 0 : stop ? passing : 1 + Math.floor(frame / 4);
  const t = idle ? (frame - travelFrames) * TAU / idleFrames : frame * TAU / travelFrames;
  const breath = idle ? Math.sin(t) : stop ? -0.5 : -Math.sin(t * 2 + 0.25);
  const serpentine = name.endsWith('_wrm') || name.endsWith('_djn');
  const dragon = name.startsWith('dg_');
  const mounted = name.endsWith('_kht');
  const bend = serpentine ? 6 : dragon ? 4 : mounted ? 2.4 : 3.8;
  const rise = breath * (idle ? 2.7 : mounted ? 4.5 : 3.9);
  const reach = idle ? Math.max(0, -breath) ** 2 : 0;
  const tilt = Math.sin(t - 0.55) * bend - reach * 2;
  const lag = Math.sin(t - 1.3) * (serpentine ? 4 : mounted ? 1.7 : 2.7);
  const step = !idle && !stop && !serpentine ? (frame % 4 - 1.5) * strideFor(name) / 16 : 0;
  const push = Math.sin(row * Math.PI / 4) * step;
  const hinge = Math.floor(h * 0.46);
  const draw = (y: number, height: number, dx: number, dy: number, shear: number, stretch: number,
    source = col) => {
    c.save();
    c.transform(1, 0, shear, stretch, dx, dy);
    c.drawImage(img, source * w * 2, (row * h + y) * 2, w * 2, height * 2, 0, 0, w, height);
    c.restore();
  };
  const neck = Math.floor(h * 0.28);
  // A watching creature dips its head before it looks aside. Mounted
  // riders settle into the saddle while the mount reaches extension.
  const dip = 3.4 * reach + (mounted ? Math.cos(2 * t - 0.7) * 1.5 : 0);
  // The head and shoulders carry a second painted gesture: the rider
  // shifts rein, the wizard raises a hand, the dragon opens its wings.
  const gesture = idle && reach > 0.55 ? (dragon ? 2 : mounted ? 1 : 3) : col;
  draw(0, neck + 1, tilt, -rise + dip, (lag - tilt) / neck, 1 - dip / neck, gesture);
  draw(neck, hinge - neck + 1, lag, neck - rise, -lag / (hinge - neck), 1, gesture);
  const plant = Math.cos(row * Math.PI / 4) * step;
  draw(hinge, h - hinge, 0, hinge - rise, push / (h - hinge), 1 + (rise - plant) / (h - hinge));
}

export function poseSize(name: string) {
  const { w, h } = castSheet(name)!;
  if (name.startsWith('ego_')) return { w, h: heroHeight, pad: 0, density: 2 };
  // Allow for the horse's reaching hoof and the wind-up of a tall crest.
  // Limit a full 32-frame strip to the mobile texture budget of 4096.
  return { w: w + 16, h: h + 16, pad: 8, density: w > 68 ? 1 : 1.5 };
}

export function poseStrip(img: HTMLImageElement, name: string, row: number, diagonal = Math.PI / 4) {
  const hero = name.startsWith('ego_');
  const count = travelFrames + idleFrames + 4;
  const { w, h, pad, density } = poseSize(name);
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
      heroPose(c, img, row, i, diagonal);
    } else {
      c.translate(pad, pad);
      creaturePose(c, img, row, i, name);
    }
    c.restore();
  }
  return canvas;
}
