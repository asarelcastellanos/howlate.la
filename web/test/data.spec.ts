import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gridIndex, unpackStops, type PackedStops } from '../src/stopIndex';
import { busColor } from '../src/busColor';
import routes from '../src/routes.json' with { type:'json' };
import { unpackNetwork } from '../src/network';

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

test('the stop index finds exactly the stops a full scan finds',()=>{
  const stops = unpackStops(packed);
  expect(stops.count).toBe(11892);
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
  expect(new Set(all.flatMap(s=>s.lines)).size).toBe(108);
});

test('looking up the stops in a phone view takes under a millisecond',()=>{
  const stops = unpackStops(packed);
  const [w,s,e,n] = views[0];
  let count = 0;
  for (let i=0;i<50;i++) stops.within(w,s,e,n,()=>count++);
  const started = performance.now();
  for (let i=0;i<200;i++) stops.within(w+i*1e-4,s,e+i*1e-4,n,()=>count++);
  expect((performance.now()-started)/200).toBeLessThan(1);
  expect(count).toBeGreaterThan(0);
});

test('packed route shapes decode to the exact feed coordinates',()=>{
  const {features:[line]} = unpackNetwork([{line:'X',rail:true,color:'#000000',places:10,
    paths:[[-1181929740001,337679960009,-4150000,40000]]}]);
  expect(line.properties).toEqual({line:'X',rail:true,color:'#000000'});
  expect(line.geometry.coordinates).toEqual([[[-118.1929740001,33.7679960009],[-118.1933890001,33.7680000009]]]);

  const network = unpackNetwork(read('network.json'));
  expect(network.features).toHaveLength(114);
  const a = network.features.find(f=>f.properties.line==='A')!;
  expect(a.properties).toEqual({line:'A',rail:true,color:'#0072BC'});
  expect(a.geometry.coordinates[0].slice(0,2)).toEqual([[-118.192974,33.767996],[-118.193389,33.768]]);
  const points = network.features.flatMap(feature=>feature.geometry.coordinates.flat());
  expect(points).toHaveLength(42007);
  expect(points.every(([x,y])=>x>-119.5 && x<-117 && y>33 && y<35)).toBe(true);
});

test('bus artwork, search and map routes use the same Metro colors',()=>{
  const network = unpackNetwork(read('network.json'));
  const exceptions:Record<string,string> = {
    G:'#FC4C02', J:'#ADB8BF', 720:'#BF0D3E', 754:'#BF0D3E', 761:'#BF0D3E',
  };
  for (const {line,rail,color} of routes) {
    if (rail) continue;
    const expected = exceptions[line] ?? '#E87722';
    expect(busColor(line)).toBe(expected);
    expect(color).toBe(expected);
    expect(network.features.find(f=>f.properties.line===line)?.properties.color).toBe(expected);
  }
});

test('street detail preserves the Pico island and both Expo Park side platforms',()=>{
  const rail=read('rail-infrastructure.json');
  const decks=rail.features.filter((f:{properties:{kind:string}})=>f.properties.kind==='deck');
  const near=(x:number,y:number)=>decks.filter((f:{geometry:{coordinates:number[][][]}})=>{
    const [lon,lat]=f.geometry.coordinates[0][0];
    return Math.hypot(lon-x,lat-y)<.001;
  });
  expect(near(-118.26616,34.04070)).toHaveLength(1);
  expect(near(-118.28570,34.018235)).toHaveLength(2);
  expect(read('stop-furniture.json')['-11825041,3405044'].slice(1)).toEqual([1,1]);
});

test('bus corridors collapse parallel trips and preserve the downtown network',()=>{
  const corridors=read('bus-corridors.json');
  expect(corridors.type).toBe('MultiLineString');
  const paths:number[][][]=corridors.coordinates;
  expect(paths.every(path=>path.length>1)).toBe(true);
  expect(paths.some(path=>path.some(([x,y])=>Math.hypot(x+118.25041,y-34.05044)<.002))).toBe(true);
  const length=(lines:number[][][])=>lines.reduce((sum,line)=>sum+line.slice(1).reduce(
    (total,[x,y],i)=>total+Math.hypot(x-line[i][0],y-line[i][1]),0),0);
  const bus=unpackNetwork(read('network.json')).features.filter(f=>!f.properties.rail);
  expect(length(paths)).toBeLessThan(length(bus.flatMap(f=>f.geometry.coordinates))*.8);
});
