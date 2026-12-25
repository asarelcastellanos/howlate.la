import {advance, matchTrack, type Motion} from './motion';
import data from './mapData.json';
import buses from './buses.json';
import {tracks} from './tracks.json';
import routes from './routes.json';


const codes: Record<string,string> = {A:'801',B:'802',C:'803',D:'805',E:'804',K:'807',G:'901',J:'910'};
const lines = new Map(routes.map(r => [codes[r.line] ?? r.line.split('/')[0], r]));
type Fix = { direction?:0|1; line:string; color:string; rail:boolean; time:number; point:number[] };
export type Vehicle = Fix & { id:string; motion:Motion };

function readFix(row:unknown, now:number):{id:string,fix:Fix}|undefined {
  if (!Array.isArray(row)) return;
  const [id, code, stamp, x, y, direction] = row;
  const route = lines.get(code);
  const time = stamp * 1000;
  if (!route || !Number.isInteger(id) || !Number.isFinite(time) || time > now + 5000 || now-time > 60000 ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < -119 || x > -117 || y < 33 || y > 35) return;
  return {id:String(id), fix:{direction:direction === 0 || direction === 1 ? direction : undefined,line:route.line,color:route.color,rail:route.rail,time,point:[x,y]}};
}

export function subscribe(isFull:()=>boolean, visible:()=>boolean, render:(fleet:Vehicle[],status:string)=>void, network:Map<string,number[][][]>) {
  const fleet = new Map<string, Vehicle>();
  const base = import.meta.env.DEV ? '/' : import.meta.env.VITE_POSITIONS_URL;
  if (!base) {
    render([], 'Scheduled routes');
    return () => {};
  }
  const connection = (navigator as Navigator & {connection?:{saveData:boolean;effectiveType:string}}).connection;
  const interval = connection?.saveData || connection?.effectiveType?.includes('2g') ? 30000 : 10000;
  const controller = new AbortController();
  let retry:number;
  let waiting = false;
  let last = 0;
  let wasFull = false;
  const seeded = new Set<boolean>();
  async function poll() {
    const full = isFull();
    if ((full && !network.size) || waiting || document.hidden || !visible() || (full === wasFull && Date.now()-last < interval)) return;
    waiting = true;
    wasFull = full;
    last = Date.now();
    const seed = import.meta.env.DEV && !seeded.has(full);
    const url = base + (full ? 'positions.json' : 'downtown.json') + (seed ? '?history=1' : '');
    try {
      const response = await fetch(url,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])});
      if (!response.ok) return;
      const rows:unknown = await response.json();
      if (!Array.isArray(rows)) return;
      if (seed) seeded.add(full);
      const now = Date.now();
      for (const row of rows) {
        const parsed = readFix(row,now);
        if (!parsed) continue;
        const {id,fix} = parsed;
        const old = fleet.get(id);
        if (old && old.time >= fix.time) continue;
        const local = tracks[fix.line as keyof typeof tracks];
        let paths = full ? network.get(fix.line) :
          !fix.rail ? buses[fix.line as keyof typeof buses] :
          local && (fix.direction === undefined ? [local[0],local[1]] : [local[fix.direction]]);
        if (!paths) continue;
        if (fix.direction !== undefined && (full || !fix.rail)) {
          const directions:Record<string,number[]> = full ? data.directions : data.local;
          paths = paths.filter((_,i)=>directions[fix.line]?.[i]===fix.direction);
        }
        const prior = old?.line === fix.line && old.direction === fix.direction ? old.motion : undefined;
        const preferred = prior && paths.includes(prior.track.points) ? prior.track.points : undefined;
        const match = (preferred && matchTrack([preferred],fix.point)) ?? matchTrack(paths,fix.point);
        if (!match) continue;
        const motion = advance(match,fix.time,now,prior,fix.rail ? 30 : 28);
        if (motion) fleet.set(id,{id,...fix,motion});
      }
    } catch {
      // The age check below also applies after a failed request.
    } finally {
      waiting = false;
      if (!controller.signal.aborted) update();
    }
  }
  function update() {
    for (const [id,v] of fleet) if (Date.now()-v.time > 60000) fleet.delete(id);
    render([...fleet.values()],fleet.size ? 'Live' : 'GPS unavailable');
  }
  retry = window.setInterval(() => {
    if (document.hidden || !visible()) return;
    if ([...fleet.values()].some(v=>Date.now()-v.time >= (!isFull() ? 45000 : 60000))) update();
    void poll();
  },1000);
  void poll();
  return () => { controller.abort(); clearInterval(retry); };
}
