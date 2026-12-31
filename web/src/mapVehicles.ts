import routes from './routes.json' with { type: 'json' };
import { busColor } from './busColor';
import type { Map } from 'maplibre-gl';

const trim = '#1c2025';
const carLength = 50;
const gap = 4;

function panel(
  ctx: CanvasRenderingContext2D, fill: string,
  x: number, y: number, w: number, h: number, r: number,
) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
}

function body(rail: boolean, color: string, scale: number) {
  const canvas = document.createElement('canvas');
  canvas.width = (rail ? 44 : 38) * scale;
  const h = rail ? 2 * carLength + gap : 48;
  canvas.height = (h + 18) * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  // Keep the halo three units wide at every resolution. Canvas shadows use device pixels.
  const x = rail ? 11 : 10, w = rail ? 22 : 18;
  const radius = rail ? 11 : 6;
  ctx.save();
  ctx.shadowColor = 'rgba(28, 32, 37, 0.34)';
  ctx.shadowBlur = (rail ? 5 : 4) * scale;
  ctx.shadowOffsetY = 2 * scale;
  panel(ctx, '#fff', x - 2, 7, w + 4, h + 4, radius + 2);
  ctx.restore();
  panel(ctx, '#fff', x - 3, 6, w + 6, h + 6, radius + 3);
  if (rail) {
    for (let i = 0; i < 2; i++) {
      const y = 9 + i * (carLength + gap);
      if (i) panel(ctx, trim, 15, y - gap, 14, gap, 0);
      const front = i === 0 ? radius : 4;
      const rear = i === 1 ? radius : 4;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(x, y, w, carLength, [front, front, rear, rear]);
      ctx.fill();
      panel(ctx, '#ffffff4d', 16, y + (i ? 14 : 21), 12, 15, 3);
    }
  } else {
    panel(ctx, color, x, 9, w, h, radius);
  }

  // The larger window and paired lights always point in the direction of travel.
  const center = x + w / 2;
  const glassY = rail ? 15 : 14;
  panel(ctx, trim, x + 2, glassY, w - 4, 10, rail ? 5 : 3);
  panel(ctx, '#ffffff52', x + 5, glassY + 2, 5, 2, 1);
  for (const dx of [-4, 4]) {
    panel(ctx, '#fff', center + dx - 1.5, glassY - 4, 3, 3, 1.5);
  }
  panel(ctx, '#1c202588', x + 4, 9 + h - 9, w - 8, 5, 2.5);
  return ctx;
}

function drawTrainIcon(color: string, scale: number) {
  const ctx = body(true, color, scale);
  return ctx.canvas;
}

function drawBusIcon(color: string, scale: number) {
  const ctx = body(false, color, scale);
  panel(ctx, '#ffffff55', 14, 29, 10, 13, 3);
  return ctx.canvas;
}

const railRoutes = routes.filter(route => route.rail);

export function vehicleIconName(line: string, rail: boolean) {
  if (rail) return 'train-' + line;
  return 'bus-' + busColor(line).slice(1);
}

export function iconCanvas(line: string, rail: boolean, scale = 1) {
  if (!rail) return drawBusIcon(busColor(line), scale);
  const { color } = railRoutes.find(route => route.line === line)!;
  return drawTrainIcon(color, scale);
}

export function registerVehicleIcons(map: Map) {
  function register(line:string,rail:boolean) {
    const id=vehicleIconName(line,rail);
    if (map.hasImage(id)) return;
    const canvas=iconCanvas(line,rail);
    const image=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height);
    map.addImage(id,image,{pixelRatio:2});
  }
  for(const {line} of railRoutes) register(line,true);
  register('local',false);
  register('G',false);
  register('720',false);
  register('J',false);
}
