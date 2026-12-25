// Local meters per degree near Los Angeles.
const east = 92300, north = 110930;
type Track = {points:number[][], distances:number[]};
type Match = {track:Track, distance:number};
export type Motion = Match & {from:number, start:number, time:number, duration:number};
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

function offset(m:Motion,now:number) {
  const progress = m.duration ? Math.min(1,Math.max(0,(now-m.start)/m.duration)) : 1;
  return m.from+(m.distance-m.from)*progress;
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

export function advance(match:Match,time:number,now:number,old?:Motion,maxMetersPerSecond=30,pollInterval=0):Motion|undefined {
  const prior = old && now-old.time < 60000 ? old : undefined;
  const elapsed = prior ? time-prior.time : 0;
  let duration = elapsed;
  let from = match.distance;
  if (prior) {
    const previous = prior.track === match.track ? prior :
      matchTrack([match.track.points],position(prior,Infinity));
    // Allow the speed limit plus 50 m of location noise across reports.
    if (!previous || elapsed<=0 || Math.abs(previous.distance-match.distance)>50+elapsed*maxMetersPerSecond/1000) return;
    // Validate with report timestamps, then pace playback against arrivals.
    if (pollInterval && previous.distance !== match.distance) {
      const cadence = Math.round((now-prior.start)/pollInterval)*pollInterval;
      const wait = Math.min(30000,Math.max(pollInterval+2000,cadence));
      duration = Math.min(Math.max(elapsed,wait),60000-(now-time));
    } else if (previous.distance === match.distance) {
      duration = 0;
    }
    from = prior.track===match.track ? offset(prior,now) :
      matchTrack([match.track.points],position(prior,now))?.distance ?? previous.distance;
  }
  return {...match,from,time,start:now,duration};
}

export function opacity(age:number) {
  return Math.max(0,Math.min(1,(60000-age)/15000));
}
