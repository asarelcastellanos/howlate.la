import type { Level } from './infrastructure';

const levels:Level[]=['All levels','Surface','Underground'];
const tripPattern=/^[a-zA-Z0-9_.:-]{1,100}$/;
type Trip={line:string; trip:string; time:number};
type View={center:[number,number]; zoom:number; pitch:number; bearing:number; level:Level; follow?:Trip; behind:boolean};

export function shareHash(lines:Set<string>, all:string[], view:View, locationDistance=Infinity) {
  const off=all.filter(line=>!lines.has(line));
  const filters=!off.length?'':!lines.size?'=none':off.length<lines.size?
    '=!'+off.map(encodeURIComponent).join(','):'='+[...lines].map(encodeURIComponent).join(',');
  const {center,zoom,pitch,bearing,level,follow,behind}=view;
  const camera=[...center.map(n=>n.toFixed(locationDistance<150 ? 3 : 6)),zoom.toFixed(3),pitch.toFixed(2),bearing.toFixed(2),levels.indexOf(level)];
  let hash='#map'+filters+';v='+camera.join(',');
  if (follow && tripPattern.test(follow.trip)) {
    hash+=';t='+[encodeURIComponent(follow.line),follow.trip,follow.time/1000,Number(behind)].join(',');
  }
  return hash;
}

export function readView(hash:string, lines:Set<string>, now:number):View|undefined {
  const [,camera,trip,...extra]=hash.split(';');
  if (!camera?.startsWith('v=') || extra.length) return;
  const values=camera.slice(2).split(',');
  if (values.length!==6 || values.some(s=>!/^-?\d+(\.\d+)?$/.test(s))) return;
  const [x,y,zoom,pitch,bearing,index]=values.map(Number);
  if (x< -119 || x> -117 || y<33.5 || y>34.9 || zoom<6 || zoom>21 ||
    pitch<0 || pitch>65 || Math.abs(bearing)>180 || !levels[index]) return;
  const view:View={center:[x,y],zoom,pitch,bearing,level:levels[index],behind:false};
  if (trip?.startsWith('t=')) {
    const [code,id,seconds,angle,...rest]=trip.slice(2).split(',');
    const line=[...lines].find(line=>encodeURIComponent(line)===code);
    if (line && id && tripPattern.test(id) && /^\d{10}$/.test(seconds) && (angle==='0' || angle==='1') && !rest.length) {
      const time=Number(seconds)*1000;
      if (time<=now+5000) {
        view.follow={line,trip:id,time};
        view.behind=angle==='1';
      }
    }
  }
  return view;
}

export async function sendLink(url:string) {
  if (navigator.share) {
    try {
      await navigator.share({title:'HowLate.LA',url});
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name==='AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'manual';
  }
}
