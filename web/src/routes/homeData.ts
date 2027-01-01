type Performance = { med:number | null; ontime:number | null; pct5:number | null; n:number; est:number };
export type Delay = { med:number | null; n:number; est:number; sched:number };
export type Day = { service_date:string; bus:Delay; rail:Delay };

export type Report = {
  bus:Performance;
  rail:Performance;
  // Null when the published run has no usable daily delays.
  week:Day[] | null;
};

const count = (value:unknown) => Number.isInteger(value) && Number(value) >= 0;
const percent = (value:unknown) => typeof value === 'number' && value >= 0 && value <= 100;

function validPerformance(data:Performance) {
  return data && count(data.n) && count(data.est) && data.est <= data.n && (data.n === 0
    ? [data.med,data.ontime,data.pct5].every(value=>value === null)
    : Number.isInteger(data.med) && percent(data.ontime) && percent(data.pct5)
      // Each share is rounded to a tenth, so a true 100 can read as 100.1.
      && Math.round(10*(data.ontime! + data.pct5!)) <= 1001);
}

function validDelay(data:Delay) {
  return data && count(data.n) && count(data.est) && count(data.sched)
    && data.est <= data.n && data.n <= data.sched
    && (data.n === 0 ? data.med === null : Number.isInteger(data.med));
}

export function validWeek(week:Day[],last:string) {
  const end = Date.parse(last);
  if (Number.isNaN(end)) return false;
  const date = (back:number) => new Date(end - back*86400000).toISOString().slice(0,10);
  return date(0) === last && Array.isArray(week) && week.length === 7 && week.every((day,i) =>
    day && day.service_date === date(6-i)
    && validDelay(day.bus) && validDelay(day.rail));
}

async function read(url:string,signal:AbortSignal) {
  const response = await fetch(url, {signal});
  if (!response.ok) throw Error('Report unavailable');
  return response.json();
}

export async function currentRun(signal:AbortSignal) {
  const root = 'https://data.howlate.la/site/';
  const {run} = await read(root + 'current.json',signal);
  if (typeof run !== 'string' || !/^[\w-]+$/.test(run)) throw Error('Invalid report');
  return root + 'runs/' + run + '/';
}

export async function loadReport(signal:AbortSignal):Promise<Report> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  const root = await currentRun(timeout);
  const file = (name:string) => read(root + name + '.json',timeout);
  const [status, network] = await Promise.all([
    file('status'), file('network')
  ]);
  const bus = network.bus?.all, rail = network.rail?.all;
  if (!validPerformance(bus) || !validPerformance(rail)) throw Error('Invalid totals');
  return {bus,rail,week:validWeek(network.week,status.last_day) ? network.week : null};
}

// A usual day measures about nine in ten scheduled arrivals. Well below that, the
// median describes only the hours or lines that were recorded.
export const enoughCoverage = 75;
export const partial = ({n,sched}:Delay) => n > 0 && 100*n < enoughCoverage*sched;
const complete = (data:Delay) => data.n > 0 && !partial(data);

export function weekSummary(week:Day[]) {
  const days = week.filter(day=>complete(day.bus) && complete(day.rail));
  if (days.length < 4) return '';
  const gaps = days.map(day=>Math.abs(day.bus.med!)-Math.abs(day.rail.med!));
  const rail = gaps.filter(gap=>gap>0).length;
  const bus = gaps.filter(gap=>gap<0).length;
  if (rail === bus) return '';
  const span = days.length === 7 ? 'the 7 days' : 'the ' + days.length + ' days with enough data';
  return (rail>bus ? 'Trains' : 'Buses') + ' were closer to schedule on ' + Math.max(rail,bus)
    + ' of ' + span + ', based on median arrival times.';
}

// Open on the longest median delay that rests on enough arrivals.
export function focusDay(week:Day[]) {
  const latest = Math.max(0,week.findLastIndex(day=>day.bus.n > 0 || day.rail.n > 0));
  const delays = week.map(day=>Math.max(0,...[day.bus,day.rail].filter(complete).map(data=>data.med!)));
  const high = Math.max(...delays);
  return high > 0 ? delays.indexOf(high) : latest;
}

export function measured(mode:'bus' | 'rail', {n,sched}:Delay) {
  if (!n) return 'no ' + mode + ' arrivals';
  const share = Math.floor(100*n/sched);
  return n.toLocaleString('en-US') + ' ' + mode + ' arrivals (' + (share || 'under 1') + '% of scheduled)';
}

export function arrival(seconds:number | null) {
  if (seconds === null) return 'No data';
  if (!seconds) return 'On schedule';
  const minutes = Math.floor(Math.abs(seconds)/60);
  const rest = Math.abs(seconds)%60;
  return [minutes && minutes+'m', rest && rest+'s', seconds < 0 ? 'early' : 'late'].filter(Boolean).join(' ');
}

export function dateLabel(day:string, year=false) {
  return new Date(day+'T12:00:00-08:00').toLocaleDateString('en-US', {
    month:'short', day:'numeric', year:year ? 'numeric' : undefined, timeZone:'America/Los_Angeles'
  });
}
