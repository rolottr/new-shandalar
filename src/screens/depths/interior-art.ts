const castleUrl = new URL('./castle.webp', import.meta.url).href;
const chasmUrl = new URL('./chasm.webp', import.meta.url).href;
const relicsUrl = new URL('./relics.webp', import.meta.url).href;

// Columns follow the screen's wall masks. The second row starts with the
// shroud, then the three furnished backs. The final row holds cutaways.
const tileCells: Readonly<Record<number, number>> = {
  0: 0, 1: 1, 2: 2, 3: 3,
  20: 4, 25: 5, 26: 6, 27: 7,
  29: 5, 30: 6, 31: 7,
  13: 9, 14: 10, 15: 11,
};

export function interiorArt(
  theme: string,
  isCastle: boolean,
  getSprite: (url: string) => HTMLImageElement | null,
) {
  const tilesUrl = new URL(`./tiles/${theme}.webp`, import.meta.url).href;
  const background = isCastle ? castleUrl : chasmUrl;
  getSprite(background);
  getSprite(tilesUrl);
  getSprite(relicsUrl);

  // Only the cover image and vignette are static. Visibility and all three
  // drawing passes stay on the live canvas, outside this per-screen cache.
  const backdrop = document.createElement('canvas');
  const base = backdrop.getContext('2d', { alpha: false });
  let cachedImage: HTMLImageElement | null = null;

  function drawBackground(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    fallback: HTMLImageElement | null,
  ) {
    const image = getSprite(background) ?? fallback;
    if (!image || !base) {
      ctx.fillStyle = '#14110e';
      ctx.fillRect(0, 0, width, height);
      return;
    }
    if (
      image !== cachedImage ||
      backdrop.width !== ctx.canvas.width ||
      backdrop.height !== ctx.canvas.height
    ) {
      backdrop.width = ctx.canvas.width;
      backdrop.height = ctx.canvas.height;
      base.scale(dpr, dpr);
      const scale = Math.max(width / image.width, height / image.height);
      const w = Math.ceil(image.width * scale);
      const h = Math.ceil(image.height * scale);
      base.drawImage(image, Math.floor((width - w) / 2), Math.floor((height - h) / 2), w, h);
      const shade = base.createRadialGradient(
        width / 2, height / 2, Math.min(width, height) * 0.2,
        width / 2, height / 2, Math.max(width, height) * 0.72,
      );
      shade.addColorStop(0, 'rgba(0, 0, 0, 0.06)');
      shade.addColorStop(1, 'rgba(5, 4, 3, 0.58)');
      base.fillStyle = shade;
      base.fillRect(0, 0, width, height);
      cachedImage = image;
    }
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(backdrop, 0, 0);
    ctx.restore();
  }

  function drawCell(
    ctx: CanvasRenderingContext2D,
    image: HTMLImageElement,
    columns: number,
    cell: number,
    x: number,
    y: number,
    width: number,
    height: number,
    inset = 0,
  ) {
    const size = image.naturalWidth / columns;
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      image, (cell % columns) * size + inset, Math.floor(cell / columns) * size,
      size - 2 * inset, size, x, y, width, height,
    );
    ctx.imageSmoothingEnabled = smoothing;
  }

  function drawRelic(
    ctx: CanvasRenderingContext2D,
    index: number,
    x: number,
    y: number,
    width: number,
    height: number,
  ) {
    const image = getSprite(relicsUrl);
    if (!image) return false;
    // The five pendants occupy the central two thirds of their square cells.
    const inset = index >= 4 ? image.naturalWidth / 18 : 0;
    drawCell(ctx, image, 3, index, x, y, width, height, inset);
    return true;
  }

  function drawFrame(
    ctx: CanvasRenderingContext2D,
    frame: number,
    cx: number,
    cy: number,
    scale: number,
  ) {
    if (frame === 8 || frame === 9 || frame === 10) {
      const size = (frame === 8 ? 32 : frame === 9 ? 21 : 25) * scale;
      return drawRelic(ctx, frame - 8, cx - size / 2, cy - size / 2 - 4 * scale, size, size);
    }
    const cell = tileCells[frame];
    if (cell === undefined) return false;
    const sheet = getSprite(tilesUrl);
    if (!sheet) return false;
    const side = Math.round(64 * scale);
    const x = Math.round(cx - 32 * scale);
    const y = Math.round(cy - 48 * scale);
    drawCell(ctx, sheet, 4, cell, x, y, side, side);
    return true;
  }

  return { drawBackground, drawFrame, drawRelic };
}
