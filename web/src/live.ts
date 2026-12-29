import type { VehicleNetwork } from './network';
import {guessBus, guessTrain, stationsAlong} from './coast';
import {advance, matchTrack, type Motion} from './motion';
import {firstPositions, hasLive, requestPositions} from './positions';
import data from './mapData.json' with {type:'json'};
import routes from './routes.json' with {type:'json'};


const codes: Record<string,string> = {A:'801',B:'802',C:'803',D:'805',E:'804',K:'807',G:'901',J:'910'};
// A combined line such as 235/236 reports under one of its numbers, and not always the first.
const lines = new Map(routes.flatMap(r => (codes[r.line] ?? r.line).split('/').map(code => [code, r] as const)));
type Fix = { trip?:string; direction?:0|1; line:string; color:string; rail:boolean; time:number; point:number[] };
export type Vehicle = Fix & { id:string; reported?:boolean; motion:Motion };

export function readFix(row:unknown, now:number):{id:string,fix:Fix}|undefined {
  if (!Array.isArray(row)) return;
  const [id, code, stamp, x, y, direction, trip] = row;
  const route = lines.get(code);
  const time = stamp * 1000;
  if (!route || !Number.isInteger(id) || !Number.isFinite(time) || time > now + 5000 || now-time > 60000 ||
      !Number.isFinite(x) || !Number.isFinite(y) || x < -119 || x > -117 || y < 33 || y > 35) return;
  return {id:String(id), fix:{trip:typeof trip==='string' ? trip : undefined,
    direction:direction === 0 || direction === 1 ? direction : undefined,line:route.line,color:route.color,rail:route.rail,time,point:[x,y]}};
}

export function matchFix(network:VehicleNetwork, fix:Fix, prior?:Motion) {
  let paths = network.paths.get(fix.line);
  if (!paths) return;
  if (fix.direction !== undefined) {
    const directions:Record<string,number[]> = data.directions;
    paths = paths.filter((_,i)=>directions[fix.line]?.[i]===fix.direction);
  }
  const preferred = prior && paths.includes(prior.track.points) ? prior.track.points : undefined;
  // Prefer the current trip within GPS jitter, but let a vehicle take
  // the closer branch once two variants split onto different streets.
  const match = (preferred && matchTrack([preferred],fix.point,6)) ?? matchTrack(paths,fix.point);
  if (match || fix.direction===undefined) return match;
  // Underground reports can follow the published shape instead of the
  // physical track. Only widen the match for a verified trip and direction.
  const verified=paths.filter(path=>{
    const shape=network.scheduled.get(path);
    return shape && matchTrack([shape],fix.point);
  });
  return matchTrack(verified,fix.point,fix.rail ? 250 : 75);
}

// How long an empty map keeps saying it is loading, and asking again every second.
const patience = 15000;

// `opening` is the request the map sent as it opened, while this code was still downloading.
export function subscribe(
  visible:()=>boolean,
  render:(fleet:Vehicle[],status:string)=>void,
  routes:Promise<VehicleNetwork>,
  opening?:Promise<unknown>,
) {
  const fleet = new Map<string, Vehicle>();
  if (!hasLive) {
    render([], 'Scheduled routes');
    return () => {};
  }
  const connection = (navigator as Navigator & {connection?:{saveData:boolean;effectiveType:string}}).connection;
  const interval = connection?.saveData || connection?.effectiveType?.includes('2g') ? 30000 : 10000;
  const quick = interval>10000 ? 3000 : 1000;
  const controller = new AbortController();
  const started = Date.now();
  let retry:number;
  let waiting = false;
  let last = 0;
  let attempts = 0;
  let shown = '';
  const label = () => fleet.size ? 'Live' : Date.now()-started<patience ? 'Loading live vehicles…' : 'Live vehicle data unavailable';
  async function poll() {
    // Only the first request can be the one already on its way. If this call cannot use it, it is dropped.
    const sent = opening;
    opening = undefined;
    const starting = !fleet.size && Date.now()-started<patience;
    // A snapshot with no usable fix is asked for again quickly instead of a full interval later.
    const gap = starting ? quick : interval;
    if (waiting || document.hidden || !visible() || Date.now()-last < gap) return;
    waiting = true;
    last = Date.now();
    const first = !attempts++;
    try {
      // Requests give up early while the map is still empty, so a stalled connection leaves time to retry.
      const rows = await (sent ?? (first ? firstPositions(controller.signal) :
        requestPositions({signal:controller.signal,limit:starting ? 4000 : 8000,fresh:starting})));
      if (!Array.isArray(rows)) return;
      // Positions and route shapes load side by side. Matching needs both.
      const network = await routes.catch(()=>undefined);
      if (controller.signal.aborted) return;
      if (!network) {
        // No fix can be placed without route shapes. The map reports that failure and offers a retry.
        render([],'Live vehicle data unavailable');
        return end();
      }
      const now = Date.now();
      for (const v of fleet.values()) v.reported=false;
      for (const row of rows) {
        const parsed = readFix(row,now);
        if (!parsed) continue;
        const {id,fix} = parsed;
        const old = fleet.get(id);
        if (old && old.time >= fix.time) {
          old.reported=true;
          continue;
        }
        const prior = old?.line === fix.line && old.trip === fix.trip && old.direction === fix.direction ? old.motion : undefined;
        const match = matchFix(network,fix,prior);
        if (!match) continue;
        const guess = fix.rail ? guessTrain(stationsAlong(match.track.points,fix.line)) : guessBus;
        const motion = advance(match,fix.time,now,prior,fix.rail ? 30 : 28,fix.direction!==undefined,guess);
        if (motion) fleet.set(id,{id,...fix,motion,reported:true});
      }
    } catch {
      // The age check below also applies after a failed request.
    } finally {
      waiting = false;
      if (!controller.signal.aborted) {
        update();
        void poll();
      }
    }
  }
  function update() {
    for (const [id,v] of fleet) if (Date.now()-v.time > 60000) fleet.delete(id);
    render([...fleet.values()],shown = label());
  }
  retry = window.setInterval(() => {
    if (document.hidden || !visible()) return;
    if (label()!==shown || [...fleet.values()].some(v=>Date.now()-v.time >= 60000)) update();
    void poll();
  },1000);
  const end = () => { controller.abort(); clearInterval(retry); };
  update();
  void poll();
  return end;
}
