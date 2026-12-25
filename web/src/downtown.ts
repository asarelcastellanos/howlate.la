import { project } from './projection';
import tracksData from './tracks.json' with { type: 'json' };
import buses from './buses.json' with { type: 'json' };
import mapData from './mapData.json' with { type: 'json' };
import routes from './routes.json' with { type: 'json' };

const { tracks } = tracksData;

type Point = ReturnType<typeof project>;
type Line = keyof typeof tracks;
const lines = Object.keys(tracks) as Line[];

function nearestFraction(points: Point[], target: Point) {
  let total = 0;
  let bestErr = Infinity;
  let bestDist = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const seg = Math.hypot(dx, dy);
    const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    const x = a.x + dx * t, y = a.y + dy * t;
    const err = (target.x - x) ** 2 + (target.y - y) ** 2;
    if (err < bestErr) {
      bestErr = err;
      bestDist = total + seg * t;
    }
    total += seg;
  }
  return total > 0 ? bestDist / total : 0;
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
    for (const t of [0,0.25,0.5,0.75,1]) {
      const u = 1-t;
      samples.push({x:u*u*a.x+2*u*t*p.x+t*t*b.x, y:u*u*a.y+2*u*t*p.y+t*t*b.y});
    }
    return 'L'+a.x+','+a.y+'Q'+p.x+','+p.y+' '+b.x+','+b.y;
  }).join('');
  return {d, samples};
}

export function drawTracks(scale:number) {
  return lines.map(line => {
    const points = tracks[line][0].map(project);
    const {d, samples} = path(points, ('AB'.includes(line) ? 1 : -1) * 4.5 / scale);
    const color = routes.find(route => route.line === line)!.color;
    return {line, d, color, samples};
  });
}

export type StopPause = {
  fraction: number;
  dwell: number;
};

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
  keyframes: Keyframe[];
};

export function buildLoopKeyframes(stops: StopPause[], reverse: boolean, travelSeconds: number) {
  const start = reverse ? 1 : 0;
  const end = reverse ? 0 : 1;
  const ordered = [...stops].sort((a, b) => reverse ? b.fraction - a.fraction : a.fraction - b.fraction);
  const waypoints = [start, ...ordered.map(s => s.fraction), end];
  const legWeights = waypoints.slice(1).map((pos, i) => Math.abs(pos - waypoints[i]) + 0.04);
  const weightSum = legWeights.reduce((a, b) => a + b, 0) || 1;
  const totalDwell = ordered.reduce((a, s) => a + s.dwell, 0);
  const totalDuration = travelSeconds + totalDwell;

  const keyframes: Keyframe[] = [];
  let t = 0;
  keyframes.push({
    offset: 0,
    offsetDistance: `${start * 100}%`,
    easing: 'cubic-bezier(0.2, 0, 0.25, 1)',
  });
  for (let i = 0; i < ordered.length; i++) {
    t += travelSeconds * (legWeights[i] / weightSum);
    const dist = `${(ordered[i].fraction * 100).toFixed(3)}%`;
    keyframes.push({
      offset: t / totalDuration,
      offsetDistance: dist,
      easing: 'linear',
    });
    t += ordered[i].dwell;
    const isLast = i === ordered.length - 1;
    keyframes.push({
      offset: t / totalDuration,
      offsetDistance: dist,
      easing: isLast ? 'cubic-bezier(0.4, 0, 0.85, 1)' : 'cubic-bezier(0.38, 0, 0.25, 1)',
    });
  }
  keyframes.push({
    offset: 1,
    offsetDistance: `${end * 100}%`,
  });
  return { keyframes, duration: totalDuration };
}

const railLoop: { line: Line; reverse: boolean; travel: number; phase: number; rest: number }[] = [
  { line: 'A', reverse: false, travel: 28, phase: 0.16, rest: 26 },
  { line: 'E', reverse: true, travel: 30, phase: 0.54, rest: 74 },
  { line: 'B', reverse: false, travel: 24, phase: 0.24, rest: 22 },
  { line: 'D', reverse: true, travel: 26, phase: 0.62, rest: 78 },
];

// Real DTLA bus stop fractions from LA Metro GTFS along each preview street path.
const busLoop: {
  line: keyof typeof buses;
  index: number;
  travel: number;
  phase: number;
  rest: number;
  stops: number[];
}[] = [
  { line: '720', index: 1, travel: 30, phase: 0.28, rest: 34, stops: [0.1392, 0.3151, 0.4896, 0.8452] },
  { line: '81', index: 3, travel: 33, phase: 0.52, rest: 58, stops: [0.1802, 0.3572, 0.5373, 0.6999] },
  { line: '4', index: 2, travel: 31, phase: 0.18, rest: 42, stops: [0.1346, 0.4042, 0.5701, 0.7991] },
  { line: '28', index: 3, travel: 30, phase: 0.44, rest: 64, stops: [0.0919, 0.3099, 0.5312, 0.7541] },
  { line: '55', index: 2, travel: 32, phase: 0.72, rest: 48, stops: [0.0852, 0.2499, 0.4455, 0.6225, 0.8615] },
];

const projectedBusVehicles: PreviewVehicle[] = busLoop.map(entry => {
  const pts = buses[entry.line][entry.index] ?? buses[entry.line][0];
  const d = pts.map((point, i) => {
    const { x, y } = project(point);
    return (i ? 'L' : 'M') + x.toFixed(2) + ',' + y.toFixed(2);
  }).join('');
  const stops = entry.stops.map(fraction => ({ fraction, dwell: 1.4 }));
  const { keyframes, duration } = buildLoopKeyframes(stops, false, entry.travel);
  return {
    id: 'sim-bus-' + entry.line,
    line: entry.line,
    rail: false,
    color: '#FC4C02',
    reverse: false,
    d,
    duration,
    delay: -duration * entry.phase,
    rest: entry.rest,
    keyframes,
  };
});

export function previewVehicles(drawing: ReturnType<typeof drawTracks>): PreviewVehicle[] {
  const trains: PreviewVehicle[] = railLoop.flatMap(spec => {
    const track = drawing.find(t => t.line === spec.line);
    if (!track) return [];
    const stations: StopPause[] = mapData.stops
      .filter(s => s.rail && s.lines.includes(spec.line))
      .map(s => ({
        fraction: nearestFraction(track.samples, project(s.point)),
        dwell: s.lines.length > 2 ? 2.2 : 1.7,
      }));
    const { keyframes, duration } = buildLoopKeyframes(stations, spec.reverse, spec.travel);
    return [{
      id: 'sim-rail-' + spec.line,
      line: spec.line,
      rail: true,
      color: track.color,
      reverse: spec.reverse,
      d: track.d,
      duration,
      delay: -duration * spec.phase,
      rest: spec.rest,
      keyframes,
    }];
  });
  return [...trains, ...projectedBusVehicles];
}
