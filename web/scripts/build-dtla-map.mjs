import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpackNetwork } from '../src/network.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const req = createRequire(path.join(root, 'package.json'));
const { VectorTile } = req('@mapbox/vector-tile');
const { PbfReader } = await import(path.join(root, 'node_modules/pbf/index.js'));

// Real Downtown LA framing (Web Mercator) chosen so:
// - B & D enter naturally at top-left (~x=107, y=0) into Westlake / MacArthur Park
// - A enters naturally at top-right (~x=914, y=0) from Chinatown into Union Station
// - 7th St / Metro Center sits near the center (486, 240)
// - Extra vertical/horizontal margin covers tall mobile viewports without blank edges.
const CENTER_LON = -118.258;
const CENTER_LAT = 34.0462;
const ZOOM = 13.55;
const DESKTOP_W = 1000;
const DESKTOP_H = 580;
// Phones show a narrower, taller crop of the same drawing.
const MOBILE_X = 25;
const MOBILE_W = 950;
const MOBILE_ASPECT = 0.96;
const SCALE = 512 * 2 ** ZOOM;

const MIN_X = -80;
const MAX_X = 1080;
const MIN_Y = -120;
const MAX_Y = 940;

function merc(lon, lat) {
  return [
    (lon + 180) / 360,
    (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2,
  ];
}

const [cx, cy] = merc(CENTER_LON, CENTER_LAT);

function projMerc(mx, my) {
  return [DESKTOP_W / 2 + (mx - cx) * SCALE, DESKTOP_H / 2 + (my - cy) * SCALE];
}

function projLonLat(lon, lat) {
  const [mx, my] = merc(lon, lat);
  return projMerc(mx, my);
}

// Cohen-Sutherland line clipping to keep only segments inside the expanded map frame.
const INSIDE = 0, LEFT = 1, RIGHT = 2, BOTTOM = 4, TOP = 8;
function outCode(x, y, x0, y0, x1, y1) {
  let c = INSIDE;
  if (x < x0) c |= LEFT;
  else if (x > x1) c |= RIGHT;
  if (y < y0) c |= TOP;
  else if (y > y1) c |= BOTTOM;
  return c;
}

function clipSegment(p1, p2, x0, y0, x1, y1) {
  let [ax, ay] = p1;
  let [bx, by] = p2;
  let c1 = outCode(ax, ay, x0, y0, x1, y1);
  let c2 = outCode(bx, by, x0, y0, x1, y1);
  while (true) {
    if (!(c1 | c2)) return [[ax, ay], [bx, by]];
    if (c1 & c2) return null;
    const out = c1 || c2;
    let x = 0, y = 0;
    if (out & BOTTOM) {
      x = ax + ((bx - ax) * (y1 - ay)) / (by - ay);
      y = y1;
    } else if (out & TOP) {
      x = ax + ((bx - ax) * (y0 - ay)) / (by - ay);
      y = y0;
    } else if (out & RIGHT) {
      y = ay + ((by - ay) * (x1 - ax)) / (bx - ax);
      x = x1;
    } else {
      y = ay + ((by - ay) * (x0 - ax)) / (bx - ax);
      x = x0;
    }
    if (out === c1) {
      ax = x; ay = y; c1 = outCode(ax, ay, x0, y0, x1, y1);
    } else {
      bx = x; by = y; c2 = outCode(bx, by, x0, y0, x1, y1);
    }
  }
}

function clipPolyline(pts, x0, y0, x1, y1) {
  const runs = [];
  let current = null;
  for (let i = 1; i < pts.length; i++) {
    const seg = clipSegment(pts[i - 1], pts[i], x0, y0, x1, y1);
    if (!seg) {
      if (current) { runs.push(current); current = null; }
      continue;
    }
    const [a, b] = seg;
    if (!current) {
      current = [a, b];
    } else {
      const last = current[current.length - 1];
      if (Math.hypot(last[0] - a[0], last[1] - a[1]) < 0.05) current.push(b);
      else { runs.push(current); current = [a, b]; }
    }
  }
  if (current) runs.push(current);
  return runs;
}

function simplify(pts, eps) {
  if (pts.length <= 2) return pts;
  let dmax = 0, idx = 0;
  const [x1, y1] = pts[0], [x2, y2] = pts[pts.length - 1];
  const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
  for (let i = 1; i < pts.length - 1; i++) {
    const [px, py] = pts[i];
    const d = len2 === 0
      ? Math.hypot(px - x1, py - y1)
      : (() => {
          const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
          return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
        })();
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax > eps) {
    return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
  }
  return [pts[0], pts[pts.length - 1]];
}

function ringArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

function polyLength(pts) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return len;
}

function fmt(n) {
  const v = Math.round(n * 2) / 2;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function lineToSvg(pts) {
  let out = `M${fmt(pts[0][0])},${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    const dx = Math.round((pts[i][0] - pts[i - 1][0]) * 2) / 2;
    const dy = Math.round((pts[i][1] - pts[i - 1][1]) * 2) / 2;
    if (dx === 0 && dy === 0) continue;
    out += `l${dx},${dy}`;
  }
  return out;
}

function polyToSvg(pts) {
  if (pts.length < 3) return '';
  return lineToSvg(pts) + 'Z';
}

function intersectsBox(pts, x0, y0, x1, y1) {
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < bx0) bx0 = x;
    if (y < by0) by0 = y;
    if (x > bx1) bx1 = x;
    if (y > by1) by1 = y;
  }
  return bx1 >= x0 && bx0 <= x1 && by1 >= y0 && by0 <= y1;
}

const z = 14;
const n = 1 << z;
const tx0 = Math.floor((cx + (MIN_X - DESKTOP_W / 2) / SCALE) * n);
const tx1 = Math.floor((cx + (MAX_X - DESKTOP_W / 2) / SCALE) * n);
const ty0 = Math.floor((cy + (MIN_Y - DESKTOP_H / 2) / SCALE) * n);
const ty1 = Math.floor((cy + (MAX_Y - DESKTOP_H / 2) / SCALE) * n);

const tj = await (await fetch('https://tiles.openfreemap.org/planet')).json();
const tmpl = tj.tiles[0];

const layers = {
  park: [],
  water: [],
  waterway: [],
  minor: [],
  major: [],
  ramp: [],
  motorway: [],
  bridgeMajor: [],
  bridgeMotorway: [],
};

for (let tx = tx0; tx <= tx1; tx++) {
  for (let ty = ty0; ty <= ty1; ty++) {
    const url = tmpl.replace('{z}', z).replace('{x}', tx).replace('{y}', ty);
    const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const tile = new VectorTile(new PbfReader(buf));
    const projectGeom = (geom, extent) =>
      geom.map((ring) =>
        ring.map((pt) => projMerc((tx + pt.x / extent) / n, (ty + pt.y / extent) / n))
      );

    const addPolys = (name, target, filter, minArea = 22) => {
      const layer = tile.layers[name];
      if (!layer) return;
      for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type !== 3) continue;
        if (filter && !filter(f.properties)) continue;
        for (const ring of projectGeom(f.loadGeometry(), layer.extent)) {
          if (!intersectsBox(ring, MIN_X, MIN_Y, MAX_X, MAX_Y)) continue;
          if (ringArea(ring) < minArea) continue;
          const s = simplify(ring, 1.0);
          if (s.length >= 3) target.push(polyToSvg(s));
        }
      }
    };

    addPolys('park', layers.park, null, 28);
    addPolys('landuse', layers.park, (p) => ['park', 'cemetery', 'stadium', 'recreation_ground'].includes(p.class), 40);
    addPolys('landcover', layers.park, (p) => ['grass', 'wood'].includes(p.class), 60);
    addPolys('water', layers.water, (p) => p.brunnel !== 'tunnel', 16);

    const ww = tile.layers.waterway;
    if (ww) {
      for (let i = 0; i < ww.length; i++) {
        const f = ww.feature(i);
        if (f.type !== 2) continue;
        for (const ring of projectGeom(f.loadGeometry(), ww.extent)) {
          for (const run of clipPolyline(ring, MIN_X, MIN_Y, MAX_X, MAX_Y)) {
            const s = simplify(run, 0.9);
            if (polyLength(s) >= 3) layers.waterway.push(lineToSvg(s));
          }
        }
      }
    }

    const tr = tile.layers.transportation;
    if (tr) {
      for (let i = 0; i < tr.length; i++) {
        const f = tr.feature(i);
        if (f.type !== 2) continue;
        const { class: cls, brunnel, ramp } = f.properties;
        if (brunnel === 'tunnel') continue;
        let target = null;
        if (cls === 'motorway' || cls === 'trunk') {
          if (ramp === 1) target = layers.ramp;
          else target = brunnel === 'bridge' ? layers.bridgeMotorway : layers.motorway;
        } else if (['primary', 'secondary', 'tertiary'].includes(cls)) {
          target = brunnel === 'bridge' ? layers.bridgeMajor : layers.major;
        } else if (cls === 'minor') {
          target = layers.minor;
        }
        if (!target) continue;
        for (const ring of projectGeom(f.loadGeometry(), tr.extent)) {
          for (const run of clipPolyline(ring, MIN_X, MIN_Y, MAX_X, MAX_Y)) {
            const s = simplify(run, cls === 'minor' ? 0.9 : 0.65);
            if (polyLength(s) >= 2.5) target.push(lineToSvg(s));
          }
        }
      }
    }
  }
}

// Extract real Metro Rail centerlines from static/network.json
const network = unpackNetwork(JSON.parse(fs.readFileSync(path.join(root, 'static/network.json'), 'utf8')));
const stopsData = JSON.parse(fs.readFileSync(path.join(root, 'src/stations.json'), 'utf8'));

function nearestIndex(pts, target) {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - target[0], pts[i][1] - target[1]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function getRailSegment(line) {
  const f = network.features.find((x) => x.properties.rail && x.properties.line === line);
  return f.geometry.coordinates[0].map(([lo, la]) => projLonLat(lo, la));
}

const unionStop = projLonLat(-118.23425, 34.0562);

// A Line: Chinatown (north, y=-52) -> Union Station -> Little Tokyo -> Historic Broadway -> Grand Ave Arts -> Metro Center -> Pico -> south (y=940)
const rawA = getRailSegment('A').slice().reverse(); // North-to-South!
const aStart = rawA.findIndex((p) => p[1] >= -52 && p[0] > 800);
const aEnd = rawA.findIndex((p, i) => i > aStart && p[1] >= 940);
const railA = simplify(rawA.slice(aStart, (aEnd > 0 ? aEnd : rawA.length) + 1), 0.7).map(([x, y]) => [
  Math.round(x * 10) / 10,
  Math.round(y * 10) / 10,
]);

// B & D Lines: NW approach (y=-16 near Westlake) -> Westlake -> Metro Center -> Pershing Sq -> Civic Center -> Union Station
const rawB = getRailSegment('B');
const bStart = rawB.findIndex((p) => p[0] >= 80 && p[1] >= -18);
const bEnd = nearestIndex(rawB, unionStop);
const railBD = simplify(rawB.slice(bStart, bEnd + 1), 0.7).map(([x, y]) => [
  Math.round(x * 10) / 10,
  Math.round(y * 10) / 10,
]);
// Anchor Union Station hub right where A Line and B/D meet cleanly.
const unionOnA = railA[nearestIndex(railA, unionStop)];
const unionHub = [Math.round(unionOnA[0] * 10) / 10, Math.round(unionOnA[1] * 10) / 10];
railBD.push(unionHub);

// E Line: SW (y=940) -> Pico -> Metro Center -> Grand Ave Arts -> Historic Broadway -> Little Tokyo -> East across LA River (x=1080)
const rawE = getRailSegment('E');
const eStart = rawE.findIndex((p) => p[1] <= 940 && p[0] > 0);
const eEnd = rawE.findIndex((p, i) => i > eStart && p[0] >= 1080);
const railE = simplify(rawE.slice(eStart, (eEnd > 0 ? eEnd : rawE.length) + 1), 0.7).map(([x, y]) => [
  Math.round(x * 10) / 10,
  Math.round(y * 10) / 10,
]);

// Build a merged, turn-penalized undirected graph from the exact OSM major road segments
// so preview buses ride dead-center on real drawn LA avenues with zero micro-jogs or U-turns.
const rawRoadSegs = [];
for (const dStr of [...layers.major, ...layers.bridgeMajor]) {
  for (const part of dStr.split('M').slice(1)) {
    const toks = part.split('l');
    let [x, y] = toks[0].split(',').map(Number);
    for (let i = 1; i < toks.length; i++) {
      const [dx, dy] = toks[i].split(',').map(Number);
      const nx = x + dx;
      const ny = y + dy;
      if (Math.hypot(dx, dy) > 0.1) rawRoadSegs.push([x, y, nx, ny]);
      x = nx;
      y = ny;
    }
  }
}

// Merge duplicate vertices across tile seams within 3px into single canonical nodes.
const clusterPts = [];
const clusterGrid = new Map();
function addRoadPoint(x, y) {
  const gx = Math.floor(x / 4);
  const gy = Math.floor(y / 4);
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const bucket = clusterGrid.get(`${gx + dx},${gy + dy}`);
      if (!bucket) continue;
      for (const id of bucket) {
        const p = clusterPts[id];
        if (Math.hypot(p[0] - x, p[1] - y) <= 3.0) return id;
      }
    }
  }
  const id = clusterPts.length;
  clusterPts.push([x, y]);
  const key = `${gx},${gy}`;
  if (!clusterGrid.has(key)) clusterGrid.set(key, []);
  clusterGrid.get(key).push(id);
  return id;
}

const roadAdj = new Map();
for (const [x1, y1, x2, y2] of rawRoadSegs) {
  const a = addRoadPoint(x1, y1);
  const b = addRoadPoint(x2, y2);
  if (a === b) continue;
  const dist = Math.hypot(clusterPts[b][0] - clusterPts[a][0], clusterPts[b][1] - clusterPts[a][1]);
  if (!roadAdj.has(a)) roadAdj.set(a, []);
  if (!roadAdj.has(b)) roadAdj.set(b, []);
  if (!roadAdj.get(a).some(([v]) => v === b)) roadAdj.get(a).push([b, dist]);
  if (!roadAdj.get(b).some(([v]) => v === a)) roadAdj.get(b).push([a, dist]);
}

// Keep only the largest connected component so waypoints never snap to isolated stubs.
const visited = new Set();
let mainComponent = new Set();
for (const id of roadAdj.keys()) {
  if (visited.has(id)) continue;
  const comp = new Set([id]);
  const q = [id];
  visited.add(id);
  while (q.length) {
    const u = q.pop();
    for (const [v] of roadAdj.get(u)) {
      if (!visited.has(v)) {
        visited.add(v);
        comp.add(v);
        q.push(v);
      }
    }
  }
  if (comp.size > mainComponent.size) mainComponent = comp;
}

function nearestRoadNode(tx, ty) {
  let best = -1, bestD = Infinity;
  for (const id of mainComponent) {
    const [x, y] = clusterPts[id];
    const d = Math.hypot(x - tx, y - ty);
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

function routeOnOsmRoads(startPt, endPt) {
  const start = nearestRoadNode(...startPt);
  const goal = nearestRoadNode(...endPt);
  const dist = new Map([[start, 0]]);
  const prev = new Map();
  const pq = [[0, start]];
  while (pq.length) {
    pq.sort((a, b) => a[0] - b[0]);
    const [d, u] = pq.shift();
    if (d > (dist.get(u) ?? Infinity)) continue;
    if (u === goal) break;
    for (const [v, cost] of roadAdj.get(u)) {
      const p = prev.get(u);
      let turnPenalty = 0;
      if (p !== undefined) {
        const [x0, y0] = clusterPts[p];
        const [x1, y1] = clusterPts[u];
        const [x2, y2] = clusterPts[v];
        let da = Math.abs(Math.atan2(y2 - y1, x2 - x1) - Math.atan2(y1 - y0, x1 - x0));
        if (da > Math.PI) da = 2 * Math.PI - da;
        turnPenalty = da * 120;
      }
      const nd = d + cost + turnPenalty;
      if (nd < (dist.get(v) ?? Infinity)) {
        dist.set(v, nd);
        prev.set(v, u);
        pq.push([nd, v]);
      }
    }
  }
  const seg = [];
  for (let u = goal; u !== undefined; u = prev.get(u)) seg.push(clusterPts[u]);
  seg.reverse();
  if (seg.length < 2) throw new Error('Disconnected OSM road waypoints');
  const clean = simplify(seg, 0.7).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
  // Verify zero micro-twitches or U-turns on the generated bus corridor.
  for (let i = 2; i < clean.length; i++) {
    const a1 = Math.atan2(clean[i - 1][1] - clean[i - 2][1], clean[i - 1][0] - clean[i - 2][0]);
    const a2 = Math.atan2(clean[i][1] - clean[i - 1][1], clean[i][0] - clean[i - 1][0]);
    let da = Math.abs(a2 - a1) * (180 / Math.PI);
    if (da > 180) da = 360 - da;
    if (da > 35) throw new Error(`Sharp bus turn (${da.toFixed(1)} deg) at vertex ${i}`);
  }
  return clean;
}

// Bus 720: Straight SE corridor along 6th St (Figueroa -> Central Ave).
const bus720Full = routeOnOsmRoads([506.5, 159.5], [798.5, 374.5]);

// Bus 28: Straight NW corridor along Olympic Blvd (Main St -> Union Ave), opposite direction for visual balance.
const bus28Full = routeOnOsmRoads([522, 408], [224, 227.5]);

// Stations in Downtown LA
const stationSpecs = [
  { name: 'Westlake / MacArthur Park Station', label: 'Westlake', dx: 14, dy: -12, hub: false },
  { name: '7th Street / Metro Center Station', label: '7th St / Metro Center', dx: -18, dy: 5, hub: true },
  { name: 'Pershing Square Station', label: 'Pershing Sq', dx: 14, dy: 20, hub: false },
  { name: 'Civic Center / Grand Park Station', label: 'Civic Center', dx: 14, dy: -12, hub: false },
  { name: 'Union Station', label: 'Union Station', dx: -16, dy: -22, hub: true, pointOverride: unionHub },
  { name: 'Grand Ave Arts / Bunker Hill Station', label: 'Grand Ave Arts', dx: -14, dy: -14, hub: false },
  { name: 'Historic Broadway Station', label: 'Historic Broadway', dx: 14, dy: 6, hub: false },
  { name: 'Little Tokyo / Arts District Station', label: 'Little Tokyo', dx: 15, dy: 22, hub: false },
  { name: 'Pico Station', label: 'Pico', dx: 15, dy: 6, hub: false },
];

const stations = stationSpecs.map((spec) => {
  const s = stopsData.find((x) => x.rail && x.name === spec.name);
  const [x, y] = spec.pointOverride ?? projLonLat(s.point[0], s.point[1]);
  return {
    name: spec.name,
    label: spec.label,
    lines: s.lines,
    x: Math.round(x * 10) / 10,
    y: Math.round(y * 10) / 10,
    dx: spec.dx,
    dy: spec.dy,
    hub: spec.hub,
  };
});

// The street geometry is one static file, so it reaches the browser once, stays cached, and
// stays out of the page's HTML and scripts. City.svelte draws each shape by reference and
// holds the colors and widths.
const svg = `<svg xmlns="http://www.w3.org/2000/svg">
<!-- Generated from OpenFreeMap (© OpenStreetMap contributors) by scripts/build-dtla-map.mjs. -->
<defs>
${Object.entries(layers).map(([name, paths]) => `<path id="${name}" d="${paths.join('')}"/>`).join('\n')}
</defs>
</svg>
`;

const out = `// Generated from LA Metro GTFS and the streets in dtla-basemap.svg by scripts/build-dtla-map.mjs.
export const MAP_FRAME = {
  desktopWidth: ${DESKTOP_W},
  desktopHeight: ${DESKTOP_H},
  mobileX: ${MOBILE_X},
  mobileWidth: ${MOBILE_W},
  mobileAspect: ${MOBILE_ASPECT},
} as const;

export const RAIL_POINTS = {
  A: ${JSON.stringify(railA)},
  BD: ${JSON.stringify(railBD)},
  E: ${JSON.stringify(railE)},
} as const;

export const BUS_POINTS = [
  { line: '720', points: ${JSON.stringify(bus720Full)} },
  { line: '28', points: ${JSON.stringify(bus28Full)} },
] as const;

export const DTLA_STATIONS = ${JSON.stringify(stations, null, 2)} as const;
`;

for (const [name, text] of [['src/dtla-basemap.svg', svg], ['src/downtownMap.ts', out]]) {
  fs.writeFileSync(path.join(root, name), text);
  console.log('Wrote', name, '(', (Buffer.byteLength(text) / 1024).toFixed(1), 'KB )');
}
for (const [k, arr] of Object.entries(layers)) {
  console.log(' ', k.padEnd(15), arr.length, 'paths,', (arr.join('').length / 1024).toFixed(1), 'KB');
}
console.log('  railA:', railA.length, 'pts', railA[0], '->', railA[railA.length - 1]);
console.log('  railBD:', railBD.length, 'pts', railBD[0], '->', railBD[railBD.length - 1]);
console.log('  railE:', railE.length, 'pts', railE[0], '->', railE[railE.length - 1]);
console.log('  bus720:', bus720Full.length, 'pts', bus720Full[0], '->', bus720Full[bus720Full.length - 1]);
console.log('  bus28:', bus28Full.length, 'pts', bus28Full[0], '->', bus28Full[bus28Full.length - 1]);
