import { project } from './projection';
import { tracks } from './tracks.json';
import buses from './buses.json';
import routes from './routes.json';

type Point = ReturnType<typeof project>;
type Line = keyof typeof tracks;
const lines = Object.keys(tracks) as Line[];

// One viewBox unit is about 3.86 m. Each quadratic cuts at most 0.45
// units off a vertex, including tight bends. Offset only the drawing.
function path(points: Point[], offset: number) {
  const shifted = points.map((p,i) => {
    const a = points[i-1] ?? p, b = points[i+1] ?? p;
    const dx = b.x-a.x, dy = b.y-a.y;
    const factor = offset / (Math.hypot(dx,dy) || 1);
    return {x:p.x-dy*factor, y:p.y+dx*factor};
  });
  const d = shifted.map((p,i) => {
    function toward(q: Point) {
      const dx = q.x-p.x, dy = q.y-p.y;
      const t = Math.min(0.5, 0.45 / (Math.hypot(dx,dy) || 1));
      return {x:p.x+dx*t,y:p.y+dy*t};
    }
    if (i === 0 || i === shifted.length-1) {
      return (i === 0 ? 'M' : 'L')+p.x+','+p.y;
    }
    const a = toward(shifted[i-1]), b = toward(shifted[i+1]);
    return 'L'+a.x+','+a.y+'Q'+p.x+','+p.y+' '+b.x+','+b.y;
  }).join('');
  return d;
}

export function drawTracks(scale:number) {
  return lines.map(line => {
    const points = tracks[line][0].map(project);
    const d = path(points, ('AB'.includes(line) ? 1 : -1) * 4.5 / scale);
    const color = routes.find(route => route.line === line)!.color;
    return {line, d, color};
  });
}

export type PreviewVehicle = {
  id: string;
  line: string;
  rail: boolean;
  color: string;
  reverse: boolean;
  d: string;
  duration: number;
  delay: number;
  rest: number;
};

const railLoop: { line: Line; reverse: boolean; duration: number; delay: number; rest: number }[] = [
  { line: 'A', reverse: false, duration: 28, delay: -6, rest: 26 },
  { line: 'E', reverse: true, duration: 31, delay: -17, rest: 74 },
  { line: 'B', reverse: false, duration: 26, delay: -4, rest: 22 },
  { line: 'D', reverse: true, duration: 29, delay: -15, rest: 78 },
];

const busLoop: { line: keyof typeof buses; index: number; duration: number; delay: number; rest: number }[] = [
  { line: '720', index: 1, duration: 34, delay: -11, rest: 34 },
  { line: '81', index: 3, duration: 38, delay: -22, rest: 58 },
  { line: '4', index: 2, duration: 36, delay: -8, rest: 42 },
  { line: '28', index: 3, duration: 35, delay: -18, rest: 64 },
  { line: '55', index: 2, duration: 37, delay: -27, rest: 48 },
];

const projectedBusPaths = busLoop.map(entry => {
  const pts = buses[entry.line][entry.index] ?? buses[entry.line][0];
  const d = pts.map((point, i) => {
    const { x, y } = project(point);
    return (i ? 'L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2);
  }).join('');
  return { ...entry, d };
});

export function previewVehicles(drawing: ReturnType<typeof drawTracks>): PreviewVehicle[] {
  const trains: PreviewVehicle[] = railLoop.flatMap(spec => {
    const track = drawing.find(t => t.line === spec.line);
    if (!track) return [];
    return [{
      id: 'sim-rail-' + spec.line,
      line: spec.line,
      rail: true,
      color: track.color,
      reverse: spec.reverse,
      d: track.d,
      duration: spec.duration,
      delay: spec.delay,
      rest: spec.rest,
    }];
  });
  const busVehicles: PreviewVehicle[] = projectedBusPaths.map(spec => ({
    id: 'sim-bus-' + spec.line,
    line: spec.line,
    rail: false,
    color: '#FC4C02',
    reverse: false,
    d: spec.d,
    duration: spec.duration,
    delay: spec.delay,
    rest: spec.rest,
  }));
  return [...trains, ...busVehicles];
}
