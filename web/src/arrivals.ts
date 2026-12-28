// static/trips/<line>.json, written by scripts/trips.py. A timing is the index of its stop
// pattern, then the seconds between stops. A trip is the index of its timing and its start,
// in seconds from the start of the service day. Stops are name, x and y in 1e-5 degrees.
export type Timetable = {
  stops:[string,number,number][]; patterns:number[][]; timings:number[][];
  trips:Record<string,[number,number]>;
};
export type Call = { name:string; scheduled:number; expected:number };
export type TripStatus = {
  calls:Call[];
  // The stop ahead, and how far the vehicle is towards it from the one before, from 0 to 1.
  next:number; progress:number;
  // Seconds behind the timetable. Negative is early.
  late:number;
  // At the first stop, before the scheduled start.
  waiting:boolean;
};

const day = 86400000;
const east = 92300, north = 110930;
// A report this far from the straight line between two stops, or this far off its times, belongs
// to other work. Track bends further from that line on a long leg, so the limit grows with it.
const farthest = 400, bend = .15, latest = 5400;
const atStop = 150;

const clock = new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',hourCycle:'h23',
  year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});

// Milliseconds Los Angeles is ahead of UTC.
function ahead(time:number) {
  const part = Object.fromEntries(clock.formatToParts(time).map(({type,value})=>[type,Number(value)]));
  return Date.UTC(part.year,part.month-1,part.day,part.hour,part.minute,part.second)-Math.floor(time/1000)*1000;
}

// GTFS counts from 12 hours before noon, which is not midnight on days the clocks change.
export function serviceDay(time:number) {
  const local = time+ahead(time);
  const noon = local-((local%day)+day)%day+day/2;
  return noon-ahead(noon-ahead(time))-day/2;
}

export function tripStatus(table:Timetable, trip:string, point:number[], time:number):TripStatus|undefined {
  const entry = Object.hasOwn(table.trips,trip) ? table.trips[trip] : undefined;
  if (!entry) return;
  const [timing,start] = entry;
  const [pattern,...gaps] = table.timings[timing];
  const stops = table.patterns[pattern].map(i=>table.stops[i]);
  const offsets = [start];
  for (const gap of gaps) offsets.push(offsets[offsets.length-1]+gap);

  // A trip that runs past midnight keeps the service day it started on.
  const today = serviceDay(time);
  const middle = (offsets[0]+offsets[offsets.length-1])/2;
  const origin = [today,serviceDay(today-day/2)].reduce((a,b)=>
    Math.abs(time-a-middle*1000)<=Math.abs(time-b-middle*1000) ? a : b);
  const now = (time-origin)/1000;

  let best:{near:number;late:number;off:boolean;leg:number;along:number}|undefined;
  for (let i=0;i<stops.length-1;i++) {
    const [,ax,ay] = stops[i], [,bx,by] = stops[i+1];
    const dx = (bx-ax)*east/1e5, dy = (by-ay)*north/1e5;
    const px = (point[0]-ax/1e5)*east, py = (point[1]-ay/1e5)*north;
    const along = Math.max(0,Math.min(1,(px*dx+py*dy)/(dx*dx+dy*dy || 1)));
    const distance = Math.hypot(px-along*dx,py-along*dy);
    const late = now-offsets[i]-along*(offsets[i+1]-offsets[i]);
    // Routes pass the same corner twice. Between legs about equally near, the timetable decides.
    const near = Math.round(distance/60);
    if (!best || near<best.near || (near===best.near && Math.abs(late)<Math.abs(best.late))) {
      best = {near,late,off:distance>farthest+bend*Math.hypot(dx,dy),leg:i,along};
    }
  }
  if (!best || best.off) return;

  const [,x,y] = stops[0];
  const waiting = now<start && Math.hypot((point[0]-x/1e5)*east,(point[1]-y/1e5)*north)<atStop;
  if (waiting) best = {...best,late:0,leg:0,along:0};
  if (Math.abs(best.late)>latest) return;
  const {late,leg,along} = best;
  return {
    calls:stops.map(([name],i)=>{
      const scheduled = origin+offsets[i]*1000;
      return {name,scheduled,expected:scheduled+late*1000};
    }),
    next:waiting ? 0 : leg+1,progress:along,late,waiting,
  };
}
