export function paintRoomPlaque(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  current: boolean,
): void {
  const end = x + width;
  const bottom = y + height;
  const notch = 3;
  ctx.beginPath();
  ctx.moveTo(x + notch, y + 0.5);
  ctx.lineTo(end - notch, y + 0.5);
  ctx.lineTo(end - 0.5, y + notch);
  ctx.lineTo(end - 0.5, bottom - notch);
  ctx.lineTo(end - notch, bottom - 0.5);
  ctx.lineTo(x + notch, bottom - 0.5);
  ctx.lineTo(x + 0.5, bottom - notch);
  ctx.lineTo(x + 0.5, y + notch);
  ctx.closePath();
  ctx.fillStyle = current ? '#122a30f5' : '#151e28ed';
  ctx.fill();
  ctx.strokeStyle = current ? '#cea256' : '#877a61';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = current ? '#ffe19a' : '#cabb96';
  ctx.fillRect(x + notch, y, 5, 1);
  ctx.fillRect(end - notch - 5, y, 5, 1);
}
