import type { Map } from 'maplibre-gl';
import type { Vehicle } from './live';
import { heading, position } from './motion';
import stations from './stations.json' with {type:'json'};

const distance = ([x,y]:number[],[a,b]:number[]) => Math.hypot((x-a)*92300,(y-b)*110930);

function caption(v:Vehicle, center:number[]) {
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

export function explore(map:Map, fleet:()=>Vehicle[], allowed:(v:Vehicle)=>boolean, still:()=>boolean,
  show:(value:ReturnType<typeof caption>)=>void, empty:()=>void) {
  let shot:Vehicle|undefined;
  let frame=0, start=0, paused=0, course=0, index=0;
  const recent:string[]=[];
  const duration=12000;
  function next() {
    const now=Date.now();
    let best:Vehicle|undefined, score=-Infinity;
    for (const v of fleet()) {
      const previous=v.motion.samples.at(-2);
      if (!allowed(v) || !previous || now-v.time>35000) continue;
      const travel=Math.abs(previous.distance-v.motion.distance);
      const speed=1000*travel/(v.time-previous.time);
      if (travel<10 || speed<1 || speed>35) continue;
      const separation=shot ? Math.min(1,distance(shot.point,v.point)/6000) : 0;
      const rank=Number(v.rail!==(shot?.rail ?? false))*4 + separation +
        Math.min(speed/12,1) + Math.random()*.5 - Number(recent.includes(v.line))*2 -
        Number(v.id===shot?.id)*8;
      if (rank>score) { best=v; score=rank; }
    }
    if (!best) return empty();
    shot=best;
    recent.unshift(best.line);
    recent.length=Math.min(recent.length,5);
    const travel=still()?0:index?2600:1600;
    start=performance.now()+travel;
    const sample=still()?Infinity:now+travel;
    const [x,y]=position(best.motion,sample);
    course=heading(best.motion,sample,30)+[-65,32,72,-38][index++%4];
    const target={center:[x,y] as [number,number],bearing:course,pitch:index%2?56:48,
      zoom:(best.rail?18.1:18.8)-(still()?1.5:0)};
    show(caption(best,target.center));
    if (travel) map.flyTo({...target,duration:travel});
    else map.jumpTo(target);
    frame=requestAnimationFrame(update);
  }

  function update(ts:number) {
    const vehicle=fleet().find(v=>v.id===shot?.id);
    if (!vehicle || !allowed(vehicle) || Date.now()-vehicle.time>45000 || ts-start>=duration) return next();
    if (!still() && ts>=start && !map.isMoving()) {
      const [x,y]=position(vehicle.motion,Date.now());
      const t=(ts-start)/duration;
      map.jumpTo({center:[x,y],bearing:course+(index%2?1:-1)*34*t*t*(3-2*t)});
    }
    frame=requestAnimationFrame(update);
  }
  function visibility() {
    if (document.hidden) {
      paused=performance.now();
      cancelAnimationFrame(frame);
      map.stop();
    } else {
      start+=performance.now()-paused;
      frame=requestAnimationFrame(update);
    }
  }
  next();
  if (!shot) return;
  document.addEventListener('visibilitychange',visibility);
  return ()=>{
    document.removeEventListener('visibilitychange',visibility);
    cancelAnimationFrame(frame);
    map.stop();
  };
}
