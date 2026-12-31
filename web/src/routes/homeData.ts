type Performance = { med:number | null; ontime:number | null; n:number };
type Delay = { med:number | null; n:number; sched:number };
type Day = { service_date:string; bus:Delay; rail:Delay };
type Status = { first_day:string; last_day:string; measured_arrivals:number; estimated_arrivals:number; days:number };

export type Report = {
  status:Status;
  bus:Performance & {pct5:number|null};
  rail:Performance & {pct5:number|null};
  week:Day[];
  sample:boolean;
};

function validDelay(data:Delay) {
  return data && Number.isInteger(data.n) && Number.isInteger(data.sched)
    && data.n >= 0 && data.n <= data.sched
    && (data.n === 0 ? data.med === null : Number.isInteger(data.med));
}

export function validWeek(week:Day[],last:string) {
  return Array.isArray(week) && week.length === 7 && week.every((day,i) =>
    day && Date.parse(day.service_date) === Date.parse(last) - (6-i)*86400000
    && validDelay(day.bus) && validDelay(day.rail));
}

export async function loadReport(signal:AbortSignal):Promise<Report> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  async function read(path:string) {
    const response = await fetch('https://data.howlate.la/site/' + path, {signal:timeout});
    if (!response.ok) throw Error('Report unavailable');
    return response.json();
  }
  const {run} = await read('current.json');
  if (typeof run !== 'string' || !/^[\w-]+$/.test(run)) throw Error('Invalid report');
  const file = (name:string) => read('runs/' + run + '/' + name + '.json');
  const [status, network] = await Promise.all([
    file('status'), file('network')
  ]);
  if (!status.measured_arrivals || !network.bus?.all || !network.rail?.all) throw Error('Missing totals');
  const sample = import.meta.env.DEV && network.week === undefined;
  const end = Date.parse(status.last_day);
  const week:Day[] = sample ? [82,102,69,51,65,93,79].map((med,i)=>({
    service_date:new Date(end-(6-i)*86400000).toISOString().slice(0,10),
    bus:{med,n:0,sched:0},rail:{med:[41,59,36,32,47,55,43][i],n:0,sched:0}
  })) : network.week ?? [];
  const complete = sample || validWeek(week,status.last_day);
  return {status,bus:network.bus.all,rail:network.rail.all,week:complete?week:[],sample};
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
