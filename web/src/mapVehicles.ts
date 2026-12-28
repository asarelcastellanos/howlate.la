import { busColor } from './busColor';
import type { Map, ExpressionSpecification } from 'maplibre-gl';

// Icon artwork is drawn at two pixels per CSS pixel. Use a denser texture
// for street views without changing the design or logical dimensions.
const density=4;

// Start with screen-sized symbols. At street level the rail bed and the
// streets double in width per zoom, so switch to metre-based widths.
export function overheadScale(zoom:number) {
  // One continuous camera scale avoids waiting for symbol tiles on zoom.
  // Icon registration accounts for the different artwork dimensions.
  const pixelsPerMetre=4.04*2**(zoom-18);
  const minimum=zoom<=9 ? .56 : zoom<=12 ? .56+(zoom-9)*.16 :
    zoom<=14 ? 1.04+(zoom-12)*.17 : 1.38+Math.min(4,zoom-14)*.085;
  return Math.hypot(minimum,pixelsPerMetre*3.15/14);
}

export function vehicleSize(tilted:boolean,halo=false):ExpressionSpecification {
  // Allow for perspective foreshortening without exaggerating close-ups.
  const size=(z:number)=>overheadScale(z)*(tilted ? 1+Math.min(.16,(21-z)*.04) : 1)+(halo ? .18 : 0);
  const stops:ExpressionSpecification=['interpolate',['exponential',2],['zoom'],9,size(9)];
  for(let z=10;z<=21;z++) stops.push(z,size(z));
  return stops;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawTrainIcon(color: string, darkTrim: boolean): HTMLCanvasElement {
  const w = 44, h = 88;
  const canvas = document.createElement('canvas');
  canvas.width = w*density;
  canvas.height = h*density;
  const ctx = canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.scale(density,density);

  // Soft ground shadow
  ctx.save();
  ctx.shadowColor = 'rgba(28, 32, 37, 0.34)';
  ctx.shadowBlur = 5*density;
  ctx.shadowOffsetY = 2*density;
  roundedRect(ctx, 9, 7, 26, 74, 11);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Outer white halo
  roundedRect(ctx, 8, 6, 28, 76, 12);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Main train body
  roundedRect(ctx, 11, 9, 22, 70, 9);
  ctx.fillStyle = color;
  ctx.fill();

  // Articulated 2-car coupler joint in the middle
  ctx.fillStyle = 'rgba(28, 32, 37, 0.35)';
  ctx.fillRect(11, 42, 22, 4);

  // Subtle roof HVAC pods
  ctx.fillStyle = darkTrim ? 'rgba(28, 32, 37, 0.16)' : 'rgba(255, 255, 255, 0.24)';
  roundedRect(ctx, 16, 26, 12, 12, 3);
  ctx.fill();
  roundedRect(ctx, 16, 50, 12, 12, 3);
  ctx.fill();

  // Front cab windshield (top = direction of travel)
  ctx.fillStyle = '#1c2025';
  roundedRect(ctx, 14, 13, 16, 9, 4);
  ctx.fill();

  // Twin headlights at front nose
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(16.5, 11, 1.7, 0, Math.PI * 2);
  ctx.arc(27.5, 11, 1.7, 0, Math.PI * 2);
  ctx.fill();

  // Rear cab window (smaller, dimmer so front vs rear is unmistakable)
  ctx.fillStyle = 'rgba(28, 32, 37, 0.55)';
  roundedRect(ctx, 15, 70, 14, 5, 2.5);
  ctx.fill();

  return canvas;
}

function drawBusIcon(color: string): HTMLCanvasElement {
  const w = 38, h = 66;
  const canvas = document.createElement('canvas');
  canvas.width = w*density;
  canvas.height = h*density;
  const ctx = canvas.getContext('2d',{willReadFrequently:true})!;
  ctx.scale(density,density);

  // Soft ground shadow
  ctx.save();
  ctx.shadowColor = 'rgba(28, 32, 37, 0.32)';
  ctx.shadowBlur = 4*density;
  ctx.shadowOffsetY = 2*density;
  roundedRect(ctx, 8, 7, 22, 52, 7);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Outer white halo
  roundedRect(ctx, 7, 6, 24, 54, 8);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Bus body
  roundedRect(ctx, 10, 9, 18, 48, 5.5);
  ctx.fillStyle = color;
  ctx.fill();

  // Panoramic front windshield (top = direction of travel)
  ctx.fillStyle = '#1c2025';
  roundedRect(ctx, 12, 13, 14, 8, 3);
  ctx.fill();

  // Twin headlights
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(13.5, 10.8, 1.5, 0, Math.PI * 2);
  ctx.arc(24.5, 10.8, 1.5, 0, Math.PI * 2);
  ctx.fill();

  // Roof AC unit & subtle rear grille
  ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
  roundedRect(ctx, 13.5, 27, 11, 14, 2.5);
  ctx.fill();

  ctx.fillStyle = 'rgba(28, 32, 37, 0.32)';
  roundedRect(ctx, 13, 49, 12, 4, 1.5);
  ctx.fill();

  return canvas;
}

const railPalette: [string, string, boolean][] = [
  ['A', '#0072BC', false],
  ['B', '#EB131B', false],
  ['C', '#58A738', true],
  ['D', '#A05DA5', false],
  ['E', '#FDB913', true],
  ['K', '#E56DB1', true],
];

export function vehicleIconName(line: string, rail: boolean) {
  if (rail) return 'train-' + line;
  return 'bus-' + busColor(line).slice(1);
}

function iconCanvas(line:string,rail:boolean) {
  if (!rail) return drawBusIcon(busColor(line));
  const [,color,darkTrim]=railPalette.find(([id])=>id===line)!;
  return drawTrainIcon(color,darkTrim);
}

export const iconScale=(rail:boolean)=>rail ? 1.07 : 1.2;

export function registerVehicleIcons(map: Map) {
  function register(line:string,rail:boolean) {
    const id=vehicleIconName(line,rail);
    if (map.hasImage(id)) return;
    const canvas=iconCanvas(line,rail);
    const image=canvas.getContext('2d',{willReadFrequently:true})!.getImageData(0,0,canvas.width,canvas.height);
    // The bus drawing is shorter and narrower than the train drawing.
    const pixelRatio=2*density/iconScale(rail);
    map.addImage(id,image,{pixelRatio});
    // A fitted selection outline leaves the adjacent track visible at zoom 21.
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    const color=rail ? railPalette.find(([key])=>key===line)![1] : busColor(line);
    if(rail) roundedRect(ctx,4,2,36,84,16);
    else roundedRect(ctx,3,2,32,62,12);
    ctx.fillStyle=color;
    ctx.globalAlpha=.32;
    ctx.fill();
    ctx.globalAlpha=.95;
    ctx.strokeStyle=color;
    ctx.lineWidth=1.8;
    ctx.stroke();
    map.addImage('halo-'+id,ctx.getImageData(0,0,canvas.width,canvas.height),{pixelRatio});
  }
  for(const [line] of railPalette) register(line,true);
  register('local',false);
  register('G',false);
  register('720',false);
  register('J',false);
}
