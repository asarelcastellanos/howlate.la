import type { Day, Delay } from '../src/routes/homeData';

export const bus = {n:900,est:80,med:75,p90:518,pct5:21.3,ontime:60.6};
export const rail = {n:90,est:0,med:53,p90:458,pct5:16.7,ontime:65.1};
export const status = {first_day:'2026-08-18',last_day:'2027-01-02',measured_arrivals:990};

export const delay = (med:number | null,n=900,sched=1000):Delay =>
  ({med,n:med === null ? 0 : n,est:0,sched});

// Seven service dates across a year boundary, ending on status.last_day.
export function week(change:Record<number,Partial<Day>> = {}):Day[] {
  return ['2026-12-27','2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01','2027-01-02']
    .map((service_date,i)=>({service_date,bus:delay(100+i),rail:delay(50+i,90,100),...change[i]}));
}
