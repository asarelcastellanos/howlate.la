// Local meters per degree near Los Angeles.
const east = 92300, north = 110930;
// Segments are searched in groups, each with its own west, south, east and north edge.
const group = 32;
type Track = {points:number[][], distances:number[], boxes:Float64Array};
type Match = {track:Track, distance:number};
type Sample = {time:number, distance:number};
// A directed track runs the way the feed says the vehicle travels.
export type Motion = Match & {time:number, samples:Sample[], directed:boolean};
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
  const boxes = new Float64Array(Math.ceil((points.length-1)/group)*4);
  for (let i=0;i<boxes.length;i+=4) {
    let west=Infinity, south=Infinity, right=-Infinity, top=-Infinity;
    // Neighboring groups share the point where they meet.
    for (const [x,y] of points.slice(i/4*group,(i/4+1)*group+1)) {
      west=Math.min(west,x); south=Math.min(south,y); right=Math.max(right,x); top=Math.max(top,y);
    }
    boxes.set([west,south,right,top],i);
  }
  const track = {points,distances,boxes};
  index.set(points,track);
  return track;
}

// How far along the segment from a to b the nearest point lies, and its squared distance.
export function project(point:number[],a:number[],b:number[]) {
  const dx = (b[0]-a[0])*east, dy = (b[1]-a[1])*north;
  const u = (point[0]-a[0])*east, v = (point[1]-a[1])*north;
  const t = Math.min(1,Math.max(0,(dx*u+dy*v)/(dx*dx+dy*dy || 1)));
  return {along:t*Math.hypot(dx,dy),squared:(u-dx*t)**2+(v-dy*t)**2};
}

export function matchTrack(paths:number[][][], point:number[], radius=50) {
  const [x,y] = point;
  let best:Match|undefined;
  let error = radius ** 2;
  for (const points of paths) {
    const track = trackFor(points), {boxes} = track;
    for (let g=0;g<boxes.length;g+=4) {
      const outX = Math.max(boxes[g]-x,0,x-boxes[g+2])*east, outY = Math.max(boxes[g+1]-y,0,y-boxes[g+3])*north;
      if (outX**2+outY**2 > error) continue;
      const first = g/4*group, last = Math.min(points.length-1,first+group);
      for (let i=first+1;i<=last;i++) {
        const {along,squared} = project(point,points[i-1],points[i]);
        if (squared > error) continue;
        error = squared;
        best = {track,distance:track.distances[i-1]+along};
      }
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

export function movingBackward(m:Motion,now:number) {
  // A vehicle in service does not reverse. A backward step on its own track is a GPS correction.
  if (m.directed || m.samples.length < 2) return false;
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

export function advance(match:Match,time:number,now:number,old?:Motion,maxMetersPerSecond=30,directed=false):Motion|undefined {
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
        // As wide as the widest first match, or a train could not leave the track it is on.
        const mapped = matchTrack([match.track.points],point,250);
        if (mapped) samples.push({time:sample.time,distance:mapped.distance});
      }
    }
    const previous = samples.at(-1);
    if (!previous || previous.time!==old.time) return;
    const delta = match.distance-previous.distance;
    if (Math.abs(delta)>50+(time-old.time)*maxMetersPerSecond/1000) return;
    // Hold steady through minor GPS drift and backward corrections. Those reach about a train's
    // length at stations. The vehicle waits until its reports pass the held point.
    if (Math.abs(delta)<4 || (delta<0 && delta>-(directed ? 100 : 15))) distance = previous.distance;
  }
  samples.push({time,distance});
  return {...match,distance,time,samples,directed};
}

export function opacity(age:number) {
  return Math.max(0,Math.min(1,(60000-age)/15000));
}

// Apply one scale to all axes. Below street level the exponent grows more
// slowly than the map's, so each zoom still increases the projected size.
// Its slope reaches zero at 19, joining the fixed metre scale smoothly.
export function modelScale(zoom:number,rail:boolean) {
  const d=Math.max(0,19-zoom);
  return (rail ? 1.1 : 1.22)*2**(.85*d*d/(d+1));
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
