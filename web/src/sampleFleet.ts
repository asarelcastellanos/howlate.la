import type { Vehicle } from './live';
import { matchTrack, playbackDelay, position } from './motion';
import routes from './routes.json';

// Development preview only. Space vehicles along real route shapes at fixed speeds.
export function sampleFleet(network:Map<string,number[][][]>, now:number) {
  const fleet:Vehicle[]=[];
  for(const {line,rail,color} of routes) {
    const paths=network.get(line);
    if (!paths?.length) continue;
    const path=paths.reduce((a,b)=>a.length>b.length ? a : b);
    const match=matchTrack([path],path[0]);
    if (!match) continue;
    const track=match.track;
    const length=track.distances.at(-1)!;
    const speed=rail ? 14 : 7;
    const spacing=rail ? 2200 : 3500;
    for(let i=0;i<Math.ceil(length/spacing);i++) {
      const distance=(now/1000*speed+i*spacing)%length;
      const samples=[{time:now-playbackDelay,distance:Math.max(0,distance-speed*playbackDelay/1000)},
        {time:now,distance}];
      const motion={track,distance,samples,time:now};
      fleet.push({id:line+'-'+i,line,rail,color,time:now,motion,point:position(motion,Infinity)});
    }
  }
  return fleet;
}
