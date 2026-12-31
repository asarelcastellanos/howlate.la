import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gridIndex, unpackStops, type PackedStops } from '../src/stopIndex';
import { busColor } from '../src/busColor';
import { vehicleIconName } from '../src/mapVehicles';
import routes from '../src/routes.json' with { type:'json' };
import { lineLabel, previewPage, routeHref } from '../src/routes/pages';
import { unpackNetwork } from '../src/network';
import { arrival, focusDay, loadReport, measured, partial, validWeek, weekSummary } from '../src/routes/homeData';
import { bus, delay, rail, status, week } from './reportFixture';

const read = (name:string)=>JSON.parse(readFileSync(new URL('../static/'+name,import.meta.url),'utf8'));
const packed:PackedStops = read('bus-stops.json');
// The packed columns, read without the index.
const plain = (()=>{
  const xs:number[] = [], ys:number[] = [];
  let x = 0, y = 0;
  packed.x.forEach((dx,i)=>{ xs.push((x += dx)/1e5); ys.push((y += packed.y[i])/1e5); });
  return {xs,ys};
})();
// Phone, desktop, a view past the edge of service, the whole area, and empty ocean.
const views = [
  [-118.2585,34.0345,-118.2415,34.0655],
  [-118.31,34.01,-118.19,34.09],
  [-117.80,33.70,-117.70,33.80],
  [-119,33,-117,35],
  [-118.9,33.2,-118.8,33.3],
];

test('every searchable line has a distinct route page using its published ID',()=>{
  const paths = routes.map(({line}) => {
    const path = routeHref(line);
    expect(path).toMatch(/^\/routes\/\d+$/);
    expect(previewPage(path)?.title).toBe(lineLabel(line));
    return path;
  });
  expect(new Set(paths).size).toBe(routes.length);
  expect(routeHref('720')).toBe('/routes/720');
  expect(routeHref('E')).toBe('/routes/804');
  expect(routeHref('235/236')).toBe('/routes/236');
  // 694 is an event shuttle: it has a name but is not a listed route.
  for (const id of ['694','99999']) expect(previewPage('/routes/'+id)).toBeUndefined();
});

test('the stop index finds exactly the stops a full scan finds',()=>{
  const stops = unpackStops(packed);
  expect(stops.count).toBeGreaterThan(10000);
  expect(stops.count).toBe(packed.x.length);
  for (const [w,s,e,n] of views) {
    const found:number[] = [];
    stops.within(w,s,e,n,i=>found.push(i));
    const scanned = plain.xs.flatMap((x,i)=>x>=w && x<=e && plain.ys[i]>=s && plain.ys[i]<=n ? [i] : []);
    expect(found.sort((a,b)=>a-b)).toEqual(scanned);
  }
  let whole = 0, ocean = 0;
  stops.within(-119,33,-117,35,()=>whole++);
  stops.within(-118.9,33.2,-118.8,33.3,()=>ocean++);
  expect(whole).toBe(stops.count);
  expect(ocean).toBe(0);
});

test('a point on a cell boundary or the outer edge is found',()=>{
  const xs = [0,0.01,0.02,0.05], ys = [0,0.01,0.02,0.05];
  const within = gridIndex(xs,ys);
  const hits = (w:number,s:number,e:number,n:number)=>{ const out:number[] = []; within(w,s,e,n,i=>out.push(i)); return out.sort(); };
  expect(hits(0,0,0.05,0.05)).toEqual([0,1,2,3]);
  expect(hits(0.01,0.01,0.02,0.02)).toEqual([1,2]);
  expect(hits(0.05,0.05,9,9)).toEqual([3]);
  expect(hits(-9,-9,0,0)).toEqual([0]);
  expect(hits(0.021,0.021,0.049,0.049)).toEqual([]);
  const none:number[] = [];
  gridIndex([],[])(-9,-9,9,9,i=>none.push(i));
  expect(none).toEqual([]);
});

test('packed bus stops keep their name, place and lines',()=>{
  const stops = unpackStops(packed);
  const all = Array.from({length:stops.count},(_,i)=>stops.stop(i));
  const main = all.filter(s=>s.name==='5th / Main');
  expect(main.length).toBeGreaterThan(0);
  expect(main.some(s=>Math.abs(s.point[0]+118.248203)<1e-5 && Math.abs(s.point[1]-34.046606)<1e-5)).toBe(true);
  expect(all.every(stop=>!stop.rail && stop.lines.length>0 && stop.name)).toBe(true);
  expect(new Set(all.flatMap(s=>s.lines)).size).toBe(routes.filter(r=>!r.rail).length);
});

test('packed route shapes decode to the exact feed coordinates',()=>{
  const {features:[line]} = unpackNetwork([{line:'X',rail:true,color:'#000000',places:10,
    paths:[[-1181929740001,337679960009,-4150000,40000]]}]);
  expect(line.properties).toEqual({line:'X',rail:true,color:'#000000'});
  expect(line.geometry.coordinates).toEqual([[[-118.1929740001,33.7679960009],[-118.1933890001,33.7680000009]]]);

  const network = unpackNetwork(read('network.json'));
  expect(network.features).toHaveLength(routes.length);
  const a = network.features.find(f=>f.properties.line==='A')!;
  expect(a.properties).toEqual({line:'A',rail:true,color:'#0072BC'});
  expect(a.geometry.coordinates[0].slice(0,2)).toEqual([[-118.192974,33.767996],[-118.193389,33.768]]);
  const points = network.features.flatMap(feature=>feature.geometry.coordinates.flat());
  expect(points.length).toBeGreaterThan(30000);
  expect(points.every(([x,y])=>x>-119.5 && x<-117 && y>33 && y<35)).toBe(true);
});

test('Vehicle icons, search and the 3D map use the same Metro colors',()=>{
  const network = unpackNetwork(read('network.json'));
  const exceptions:Record<string,string> = {
    G:'#FC4C02', J:'#ADB8BF', 720:'#BF0D3E', 754:'#BF0D3E', 761:'#BF0D3E',
  };
  const registeredIcons = new Set([
    'train-A','train-B','train-C','train-D','train-E','train-K',
    'bus-E87722','bus-FC4C02','bus-BF0D3E','bus-ADB8BF',
  ]);
  for (const {line,rail,color} of routes) {
    expect(registeredIcons.has(vehicleIconName(line,rail)),line).toBe(true);
    expect(network.features.find(f=>f.properties.line===line)?.properties.color,line).toBe(color);
    if (rail) continue;
    const expected = exceptions[line] ?? '#E87722';
    expect(busColor(line)).toBe(expected);
    expect(color).toBe(expected);
  }
});

test.describe('published homepage report',()=>{
  const realFetch = globalThis.fetch;
  test.afterEach(()=>{ globalThis.fetch = realFetch; });

  function publish(network:object,files:Record<string,Response> = {}) {
    const asked:string[] = [];
    const root = 'https://data.howlate.la/site/';
    globalThis.fetch = async input=>{
      const path = String(input).replace(root,'');
      asked.push(path);
      return files[path] ?? Response.json({
        'current.json':{run:'R1-a'},'runs/R1-a/status.json':status,'runs/R1-a/network.json':network,
      }[path] ?? null);
    };
    return asked;
  }
  const load = ()=>loadReport(new AbortController().signal);

  test('a report with a week is used exactly as published',async()=>{
    const published = week({2:{bus:delay(null)}});
    const asked = publish({bus:{all:bus},rail:{all:rail},week:published});
    expect(await load()).toEqual({bus,rail,week:published});
    expect(asked).toEqual(['current.json','runs/R1-a/status.json','runs/R1-a/network.json']);
  });

  test('a report from before the week existed keeps its totals and has no week',async()=>{
    publish({bus:{all:bus},rail:{all:rail}});
    expect(await load()).toEqual({bus,rail,week:null});
  });

  test('a malformed week is withheld without losing the totals',async()=>{
    publish({bus:{all:bus},rail:{all:rail},week:week().slice(1)});
    expect(await load()).toEqual({bus,rail,week:null});
  });

  test('a mode with nothing measured is valid, and malformed totals or failed requests are errors',async()=>{
    const none = {n:0,est:0,med:null,p90:null,pct5:null,ontime:null};
    publish({bus:{all:bus},rail:{all:none}});
    expect((await load()).rail).toEqual(none);
    publish({bus:{all:bus},rail:{all:{...rail,pct5:undefined}}});
    await expect(load()).rejects.toThrow('Invalid totals');
    publish({bus:{all:bus},rail:{all:{...rail,ontime:80,pct5:20.2}}});
    await expect(load()).rejects.toThrow('Invalid totals');
    publish({bus:{all:bus}});
    await expect(load()).rejects.toThrow('Invalid totals');
    publish({},{'runs/R1-a/network.json':new Response('',{status:503})});
    await expect(load()).rejects.toThrow('Report unavailable');
    publish({},{'current.json':Response.json({run:'../other'})});
    await expect(load()).rejects.toThrow('Invalid report');
  });
});

test('a week must hold the seven dates through the last day with consistent counts',()=>{
  expect(validWeek(week(),status.last_day)).toBe(true);
  expect(validWeek(week(),'2027-01-01')).toBe(false);
  expect(validWeek(week(),'2027-01-02T00:00:00Z')).toBe(false);
  expect(validWeek(week({6:{service_date:'2027-01-02T00:00:00Z'}}),status.last_day)).toBe(false);
  const pastFebruary = week().map((day,i)=>({...day,service_date:'2027-02-'+(23+i)}));
  expect(validWeek(pastFebruary,'2027-02-29')).toBe(false);
  for (const broken of [
    delay(10,1001), {...delay(10),est:901}, {...delay(10),med:null}, {...delay(null),med:0}, {...delay(10),med:1.5},
  ]) expect(validWeek(week({3:{bus:broken}}),status.last_day)).toBe(false);
});

test('the weekly comparison counts only days with enough measured arrivals',()=>{
  expect(weekSummary(week())).toBe('Trains were closer to schedule on 7 of the 7 days, based on median arrival times.');
  // Early counts as far from schedule too.
  expect(weekSummary(week({0:{bus:delay(-20)},1:{rail:delay(-300)}})))
    .toBe('Trains were closer to schedule on 5 of the 7 days, based on median arrival times.');
  expect(partial(delay(10,749))).toBe(true);
  expect(partial(delay(10,750))).toBe(false);
  const outage = {0:{bus:delay(null)},1:{rail:delay(900,10)}};
  expect(weekSummary(week(outage)))
    .toBe('Trains were closer to schedule on 5 of the 5 days with enough data, based on median arrival times.');
  expect(weekSummary(week({...outage,2:{bus:delay(5,10)},3:{bus:delay(5,10)}}))).toBe('');
});

test('the chart opens on the longest delay that rests on enough arrivals',()=>{
  expect(focusDay(week())).toBe(6);
  expect(focusDay(week({1:{rail:delay(400)},4:{bus:delay(900,10)}}))).toBe(1);
  const early = {bus:delay(-5),rail:delay(-9)}, none = {bus:delay(null),rail:delay(null)};
  expect(focusDay(week({0:early,1:early,2:early,3:early,4:early,5:none,6:none}))).toBe(4);
});

test('delays and measured shares read as they were published',()=>{
  expect([null,0,53,-60,125].map(arrival)).toEqual(['No data','On schedule','53s late','1m early','2m 5s late']);
  expect(measured('bus',delay(1,2799,10000))).toBe('2,799 bus arrivals (27% of scheduled)');
  expect(measured('bus',delay(1,50,10000))).toBe('50 bus arrivals (under 1% of scheduled)');
  expect(measured('rail',delay(null))).toBe('no rail arrivals');
});
