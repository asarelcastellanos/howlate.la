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

export function matchTrack(paths:number[][][], [x,y]:number[], radius=50) {
  let best:Match|undefined;
  let error = radius ** 2;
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
  // The idle timer wakes every second. Start a little before departure
  // and keep one final frame after arrival to land on the exact fix.
  for (let i=1;i<m.samples.length;i++) {
    const start=m.samples[i-1], end=m.samples[i];
    if (start.time>cursor+1000) break;
    if (end.time>=cursor-100 && start.distance!==end.distance) return true;
  }
  return false;
}

function pointAt(track:Track, d:number) {
  const {points,distances} = track;
  const clamped = Math.max(0,Math.min(distances[distances.length-1],d));
  let lo=0, hi=points.length-1;
  while (hi-lo>1) {
    const mid = (lo+hi)>>1;
    if (distances[mid]<clamped) lo=mid;
    else hi=mid;
  }
  const t = (clamped-distances[lo])/(distances[hi]-distances[lo] || 1);
  const a = points[lo], b = points[hi];
  return [a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])];
}

function movingBackward(m:Motion,now:number) {
  if (m.samples.length < 2) return false;
  const cursor = now-playbackDelay;
  for (let i=1;i<m.samples.length;i++) {
    const start = m.samples[i-1], end = m.samples[i];
    if (cursor <= end.time && start.distance !== end.distance) return end.distance < start.distance;
  }
  for (let i=m.samples.length-1;i>0;i--) {
    const start = m.samples[i-1], end = m.samples[i];
    if (start.distance !== end.distance) return end.distance < start.distance;
  }
  return false;
}

export function heading(m:Motion,now:number,lookAround=12) {
  const d = offset(m,now);
  const total = m.track.distances[m.track.distances.length-1];
  const span = Math.min(lookAround,total/2);
  let a:number[], b:number[];
  if (span>=0.5) {
    const start = Math.max(0,Math.min(total-span*2,d-span));
    a = pointAt(m.track,start);
    b = pointAt(m.track,start+span*2);
  } else {
    a = m.track.points[0];
    b = m.track.points[m.track.points.length-1];
  }
  const angle = (Math.atan2((b[0]-a[0])*east,(b[1]-a[1])*north)*180/Math.PI+360)%360;
  return movingBackward(m,now) ? (angle+180)%360 : angle;
}

export function position(m:Motion,now:number) {
  return pointAt(m.track,offset(m,now));
}

export function advance(match:Match,time:number,now:number,old?:Motion,maxMetersPerSecond=30):Motion|undefined {
  const samples:Sample[] = [];
  let distance = match.distance;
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
        // Remap buffered timestamps when a vehicle switches to a different track shape.
        const point = position(old,sample.time+playbackDelay);
        const mapped = matchTrack([match.track.points],point);
        if (mapped) samples.push({time:sample.time,distance:mapped.distance});
      }
    }
    const previous = samples.at(-1);
    if (!previous || previous.time!==old.time) return;
    const delta = match.distance-previous.distance;
    if (Math.abs(delta)>50+(time-old.time)*maxMetersPerSecond/1000) return;
    // Hold steady through minor GPS drift (< 4 m) or slight backward noise (< 15 m) at stops.
    if (Math.abs(delta)<4 || (delta<0 && delta>-15)) distance = previous.distance;
  }
  samples.push({time,distance});
  return {...match,distance,time,samples};
}

export function opacity(age:number) {
  return Math.max(0,Math.min(1,(60000-age)/15000));
}

// Preserve street-level proportions until the vehicle reaches its minimum screen length.
export function modelScale(zoom:number,rail:boolean) {
  const distance=Math.max(0,19-zoom);
  const boost=1+.12*Math.min(1,distance);
  const street=(rail ? 1.1 : 1.22)*boost*Math.min(rail ? 1.8 : 3.5, 2**(distance*.73));
  const metersPerPixel=64900/2**zoom;
  const wide=overviewWeight(zoom);
  const length=Math.min(48,18+5.6*Math.max(0,zoom-9));
  // Leave gaps between buses in the citywide view so shared streets stay legible.
  const busLength=Math.min(48,18+4*Math.max(0,zoom-10)+4*Math.max(0,zoom-11));
  const overview=metersPerPixel*(rail ? length*1.45/36 : busLength/12);
  return street+(overview-street)*wide;
}

export function overviewWeight(zoom:number) {
  const t=Math.max(0,Math.min(1,16-zoom));
  return t*t*(3-2*t);
}

export function modelWidth(zoom:number,rail:boolean) {
  return 1+overviewWeight(zoom)*(rail?3.25:.75);
}

// The feed supplies one fix per train. Treat it as the joint between two
// illustrative cars and align each car to its own stretch of track.
export function trainCars(m:Motion,now:number,scale=1) {
  const joint=offset(m,now);
  const [x,y]=pointAt(m.track,joint);
  return [-1,1].map(sign=>{
    const end=pointAt(m.track,joint+sign*18*scale);
    const dx=(end[0]-x)*east*sign, dy=(end[1]-y)*north*sign;
    const angle=Math.hypot(dx,dy)<.1 ? heading(m,now)*Math.PI/180 : Math.atan2(dx,dy);
    return {point:[x+sign*9*scale*Math.sin(angle)/east,y+sign*9*scale*Math.cos(angle)/north] as [number,number],
      heading:angle*180/Math.PI};
  });
}
