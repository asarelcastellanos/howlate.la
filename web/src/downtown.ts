import { offset, position } from './motion';
import { project } from './projection';
import { tracks } from './tracks.json';
import type { Vehicle } from './live';
import routes from './routes.json';

type Point = ReturnType<typeof project>;
type Line = keyof typeof tracks;
const lines = Object.keys(tracks) as Line[];

function nearest(points: Point[], fix: Point) {
  let error = Infinity;
  let position = fix, distance = 0, length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const t = ((fix.x-a.x)*dx + (fix.y-a.y)*dy) / (dx*dx + dy*dy || 1);
    const x = a.x + dx * Math.max(0, Math.min(1,t));
    const y = a.y + dy * Math.max(0, Math.min(1,t));
    const squared = (fix.x-x)**2 + (fix.y-y)**2;
    if (squared < error) {
      error = squared;
      position = {x,y};
      distance = length + Math.hypot(x-a.x,y-a.y);
    }
    length += Math.hypot(dx,dy);
  }
  return {error,position,distance};
}

// One viewBox unit is about 3.86 m. Each quadratic cuts at most 0.45
// units off a vertex, including tight bends. Offset only the drawing.
function path(points: Point[], offset: number) {
  const shifted = points.map((p,i) => {
    const a = points[i-1] ?? p, b = points[i+1] ?? p;
    const dx = b.x-a.x, dy = b.y-a.y;
    const factor = offset / (Math.hypot(dx,dy) || 1);
    return {x:p.x-dy*factor, y:p.y+dx*factor};
  });
  const samples: Point[] = [];
  const d = shifted.map((p,i) => {
    function toward(q: Point) {
      const dx = q.x-p.x, dy = q.y-p.y;
      const t = Math.min(0.5, 0.45 / (Math.hypot(dx,dy) || 1));
      return {x:p.x+dx*t,y:p.y+dy*t};
    }
    if (i === 0 || i === shifted.length-1) {
      samples.push(p);
      return (i === 0 ? 'M' : 'L')+p.x+','+p.y;
    }
    const a = toward(shifted[i-1]), b = toward(shifted[i+1]);
    // Flatten only the short quadratic for matching, avoiding SVG layout reads.
    for (const t of [0,0.25,0.5,0.75,1]) {
      const u = 1-t;
      samples.push({x:u*u*a.x+2*u*t*p.x+t*t*b.x, y:u*u*a.y+2*u*t*p.y+t*t*b.y});
    }
    return 'L'+a.x+','+a.y+'Q'+p.x+','+p.y+' '+b.x+','+b.y;
  }).join('');
  return {d,samples};
}

export function drawTracks(scale:number) {
  return lines.map(line => {
    const directions = [tracks[line][0].map(project), tracks[line][1].map(project)];
    // Both directions use a single stripe per service. The opposite track
    // remains available for matching and the geographic network view.
    const {d,samples} = path(directions[0], ('AB'.includes(line) ? 1 : -1) * 4.5 / scale);
    const color = routes.find(route => route.line === line)!.color;
    return {line, d, color, directions, samples};
  });
}

const busPaths = new WeakMap<number[][],string>();

export function markerStyle(vehicle: Vehicle, drawing:ReturnType<typeof drawTracks>,now:number) {
  if (!vehicle.rail) {
    const {track} = vehicle.motion;
    const distance = offset(vehicle.motion,now);
    let d = busPaths.get(track.points);
    if (!d) {
      d = track.points.map((point,i)=>{
        const {x,y} = project(point);
        return (i ? 'L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2);
      }).join('');
      busPaths.set(track.points,d);
    }
    const percent = 100*distance/(track.distances[track.distances.length-1] || 1);
    return `offset-path:path("${d}");offset-anchor:0 0;offset-distance:${percent}%`;
  }
  const fix = project(position(vehicle.motion,now));
  const track = drawing.find(t => t.line === vehicle.line);
  if (!track) return null;
  const matches = track.directions.map(points => nearest(points,fix));
  const match = matches[vehicle.direction ?? -1] ?? (matches[0].error < matches[1].error ? matches[0] : matches[1]);
  if (match.error > (50/3.86)**2) return null;
  const {distance} = nearest(track.samples, match.position);
  return `offset-path:path("${track.d}");offset-anchor:0 0;offset-distance:${distance}px`;
}
