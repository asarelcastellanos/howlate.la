import type { Map } from 'maplibre-gl';
import type { Vehicle } from './live';
import { heading, playing, position } from './motion';
import stations from './stations.json' with {type:'json'};

const distance = ([x,y]:number[],[a,b]:number[]) => Math.hypot((x-a)*92300,(y-b)*110930);
// Farther than this, a flight would download the streets it passes over.
const nearby = 1500;

export function caption(v:Vehicle, center:number[]) {
  let nearest = Infinity;
  let place = '';
  for (const station of stations) {
    if (v.rail && !station.lines.includes(v.line)) continue;
    const d = distance(center,station.point);
    if (d < nearest) {
      nearest = d;
      place = station.name.replace(/ Station$/,'');
    }
  }
  const where = nearest<900 ? 'near '+place : (nearest/1609.344).toFixed(1)+' mi from '+place;
  return {line:v.line,rail:v.rail,color:v.color,text:(v.rail?'Train':'Bus')+' · '+where};
}

// Picks a vehicle that is moving on the map at `sample`. Buses and trains take turns, and close ones come first.
export function pickVehicle(fleet:Vehicle[], now:number, sample:number, from:number[], recent:string[]=[], shot?:Vehicle, random=Math.random) {
  let best:Vehicle|undefined, score=-Infinity;
  for (const v of fleet) {
    const previous=v.motion.samples.at(-2);
    if (!previous || v.id===shot?.id || now-v.time>20000) continue;
    const travel=Math.abs(previous.distance-v.motion.distance);
    const speed=1000*travel/(v.time-previous.time);
    if (travel<10 || speed<1 || speed>35) continue;
    if (sample!==Infinity && !playing(v.motion,sample)) continue;
    const rank=Number(v.rail!==(shot?.rail ?? false))*4 + Number(distance(from,v.point)<nearby) +
      Math.min(speed/12,1) + random()*.5 - Number(recent.includes(v.line))*2;
    if (rank>score) { best=v; score=rank; }
  }
  return best;
}

type Tour = {
  fleet:()=>Vehicle[];
  allowed:(v:Vehicle)=>boolean;
  still:()=>boolean;
  lowData:boolean;
  steer:(center:[number,number],bearing:number)=>void;
  show:(value:ReturnType<typeof caption>)=>void;
  empty:()=>void;
};

export function explore(map:Map, {fleet,allowed,still,lowData,steer,show,empty}:Tour) {
  let shot:Vehicle|undefined;
  let frame=0, timer=0, start=0, paused=0, course=0, index=0, moved=0;
  const recent:string[]=[];
  const duration=lowData ? 25000 : 12000;
  const pick=(travel:number)=>{
    const now=Date.now();
    return pickVehicle(fleet().filter(allowed),now,still()?Infinity:now+travel,map.getCenter().toArray(),recent,shot);
  };
  // A still camera only has to know when to move on. Data Saver moves it as often as the map redraws there.
  function wait() {
    if (still() || lowData) timer=window.setTimeout(()=>update(performance.now()),still() ? 500 : 50);
    else frame=requestAnimationFrame(update);
  }
  function visit(vehicle:Vehicle, travel:number) {
    shot=vehicle;
    recent.unshift(vehicle.line);
    recent.length=Math.min(recent.length,5);
    if (still() || lowData || distance(map.getCenter().toArray(),vehicle.point)>nearby) travel=0;
    start=moved=performance.now()+travel;
    const sample=still()?Infinity:Date.now()+travel;
    const [x,y]=position(vehicle.motion,sample);
    course=heading(vehicle.motion,sample,30)+[-65,32,72,-38][index++%4];
    const target={center:[x,y] as [number,number],bearing:lowData ? 0 : course,pitch:lowData ? 0 : index%2?56:48,
      zoom:lowData ? 16 : (vehicle.rail?18.1:18.8)-(still()?1.5:0)};
    show(caption(vehicle,target.center));
    if (travel) map.flyTo({...target,duration:travel});
    else map.jumpTo(target);
    wait();
  }

  function update(ts:number) {
    const now=Date.now();
    const travel=2600;
    const vehicle=fleet().find(v=>v.id===shot?.id);
    const gone=!vehicle || !allowed(vehicle) || now-vehicle.time>45000;
    if (vehicle && (still() || playing(vehicle.motion,now))) moved=Math.max(moved,ts);
    // Leave a vehicle that waits at a stop or for its next report, if another one is moving.
    if (gone || ts-start>=duration || ts-moved>4000) {
      const other=pick(travel);
      if (other) return visit(other,travel);
      if (gone) return empty();
      start=moved=ts;
      course=map.getBearing();
    }
    if (vehicle && !still() && ts>=start && !map.isMoving()) {
      const t=Math.min(1,(ts-start)/duration);
      steer(position(vehicle.motion,now) as [number,number],lowData ? 0 : course+(index%2?1:-1)*34*t*t*(3-2*t));
    }
    wait();
  }
  function rest() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    map.stop();
  }
  function visibility() {
    if (document.hidden) {
      paused=performance.now();
      rest();
    } else {
      const away=performance.now()-paused;
      start+=away;
      moved+=away;
      wait();
    }
  }
  const first=pick(1600);
  if (!first) {
    empty();
    return;
  }
  visit(first,1600);
  document.addEventListener('visibilitychange',visibility);
  return ()=>{
    document.removeEventListener('visibilitychange',visibility);
    rest();
  };
}
