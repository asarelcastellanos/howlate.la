// Local meters per degree near Los Angeles.
const east = 92300, north = 110930;
type Track = {points:number[][], distances:number[]};
type Match = {track:Track, distance:number};
type Sample = {time:number, distance:number};
export type Motion = Match & {time:number, samples:Sample[]};
export const playbackDelay = 30000;
const index = new WeakMap<number[][], Track>();

function trackFor(points:number[][]) {
  const cached = index.get(points);
  if (cached) return cached;
  const distances = [0];
  for (let i=1;i<points.length;i++) {
    const [x,y] = points[i], [a,b] = points[i-1];
    distances.push(distances[i-1]+Math.hypot((x-a)*east,(y-b)*north));
  }
  const track = {points,distances};
  index.set(points,track);
  return track;
}

export function matchTrack(paths:number[][][], [x,y]:number[]) {
  let best:Match|undefined;
  let error = 50 ** 2;
  for (const points of paths) {
    const track = trackFor(points);
    for (let i=1;i<points.length;i++) {
      const [a,b] = points[i-1];
      const dx = (points[i][0]-a)*east, dy = (points[i][1]-b)*north;
      const u = (x-a)*east, v = (y-b)*north;
      const t = Math.min(1,Math.max(0,(dx*u+dy*v)/(dx*dx+dy*dy || 1)));
      const squared = (u-dx*t)**2+(v-dy*t)**2;
      if (squared > error) continue;
      error = squared;
      best = {track,distance:track.distances[i-1]+t*Math.hypot(dx,dy)};
    }
  }
  return best;
}

// Play the recorded intervals, including dwell time. Never run past the newest fix.
export function offset(m:Motion,now:number) {
  const cursor = now-playbackDelay;
  let previous = m.samples[0];
  if (cursor<=previous.time) return previous.distance;
  for (let i=1;i<m.samples.length;i++) {
    const next = m.samples[i];
    if (cursor<=next.time) {
      const progress = (cursor-previous.time)/(next.time-previous.time);
      return previous.distance+(next.distance-previous.distance)*progress;
    }
    previous = next;
  }
  return m.distance;
}

export function playing(m:Motion,now:number) {
  const cursor = now-playbackDelay;
  return m.samples.length>1 && cursor>=m.samples[0].time && cursor<=m.time+500;
}

function segment(m:Motion,now:number) {
  const d = offset(m,now);
  const {points,distances} = m.track;
  let lo=0, hi=points.length-1;
  while (hi-lo>1) {
    const mid = (lo+hi)>>1;
    if (distances[mid]<d) lo=mid;
    else hi=mid;
  }
  const t = (d-distances[lo])/(distances[hi]-distances[lo] || 1);
  return {a:points[lo],b:points[hi],t};
}

export function heading(m:Motion,now:number) {
  const {a,b} = segment(m,now);
  return (Math.atan2((b[0]-a[0])*east,(b[1]-a[1])*north)*180/Math.PI+360)%360;
}

export function position(m:Motion,now:number) {
  const {a,b,t} = segment(m,now);
  return a.map((n,i)=>n+t*(b[i]-n));
}

export function advance(match:Match,time:number,now:number,old?:Motion,maxMetersPerSecond=30):Motion|undefined {
  const samples:Sample[] = [];
  if (old && now-old.time<60000) {
    if (time<=old.time) return;
    // Keep one fix before the playback cursor to interpolate the current segment.
    const cursor = now-playbackDelay;
    for (let i=0;i<old.samples.length;i++) {
      const sample = old.samples[i];
      if (old.samples[i+1]?.time<=cursor) continue;
      if (old.track===match.track) {
        samples.push(sample);
      } else {
        // The downtown crop and full map use different portions of the same path.
        const point = position(old,sample.time+playbackDelay);
        const mapped = matchTrack([match.track.points],point);
        if (mapped) samples.push({time:sample.time,distance:mapped.distance});
      }
    }
    const previous = samples.at(-1);
    if (!previous || previous.time!==old.time ||
        Math.abs(previous.distance-match.distance)>50+(time-old.time)*maxMetersPerSecond/1000) return;
  }
  samples.push({time,distance:match.distance});
  return {...match,time,samples};
}

export function opacity(age:number) {
  return Math.max(0,Math.min(1,(60000-age)/15000));
}
