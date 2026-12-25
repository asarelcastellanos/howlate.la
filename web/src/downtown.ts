import { project } from './projection';
import tracks from './tracks.json';
import type { Vehicle } from './live';

// Sample each Sketch centerline once. Nearby parallel lines carry different
// services, so only compare fixes against the track for the reported line.
function sample(d: string) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', d);
  const length = path.getTotalLength();
  return Array.from({length: Math.ceil(length) + 1}, (_, i) => path.getPointAtLength(i));
}

const samples = new Map<string, DOMPoint[]>();
export function markerStyle(vehicle: Vehicle) {
  const {x,y} = project(vehicle.point);
  if (!vehicle.rail) return `transform:translate(${x}px,${y}px)`;
  const d = tracks[vehicle.line as keyof typeof tracks];
  if (!d) return null;
  let points = samples.get(d);
  if (!points) {
    points = sample(d);
    samples.set(d, points);
  }
  // About 70 m. Don't pin a train on an unillustrated branch to a nearby station.
  let best = 20 ** 2;
  let distance = -1;
  for (const [i, point] of points.entries()) {
    const error = (x - point.x) ** 2 + (y - point.y) ** 2;
    if (error < best) {
      distance = i;
      best = error;
    }
  }
  if (distance < 0) return null;
  return `offset-path:path("${d}");offset-anchor:0 0;offset-distance:${distance}px`;
}
