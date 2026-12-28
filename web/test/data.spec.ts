import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gridIndex, unpackStops, type PackedStops } from '../src/stopIndex';
import { busColor, stopColors } from '../src/busColor';
import { overheadScale, vehicleIconName } from '../src/mapVehicles';
import routes from '../src/routes.json' with { type:'json' };
import { advance, heading, matchTrack, playbackDelay, position } from '../src/motion';
import data from '../src/mapData.json' with {type:'json'};
import { mapNetwork, unpackNetwork } from '../src/network';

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

test('overhead vehicles grow continuously and cover the rails at street scale',()=>{
  for(let zoom=9;zoom<21;zoom+=.25) {
    expect(overheadScale(zoom+.25)).toBeGreaterThan(overheadScale(zoom));
  }
  for(const zoom of [19,20,21]) {
    const ppm=4.04*2**(zoom-18);
    const trainWidth=14*overheadScale(zoom)/ppm;
    expect(trainWidth).toBeGreaterThan(1.435);
    expect(trainWidth).toBeLessThan(4.5);
  }
  expect(14.4*overheadScale(21)/32.32).toBeCloseTo(3.33,1);
});

test('bus artwork, search, icons and map routes use the same Metro colors',()=>{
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
  expect(read('stop-furniture.json')['-11825041,3405044'].slice(1)).toEqual([1,1,1]);
});

const matched=mapNetwork(read('network.json'),read('aligned-network.json'));
const directions:Record<string,number[]>=data.directions;

test('each vehicle path uses rendered edges in the original trip order',()=>{
  const raw=unpackNetwork(read('network.json'));
  expect(matched.paths.size).toBe(114);
  for (const f of matched.data.features) {
    const line=f.properties.line;
    const paths=matched.paths.get(line)!;
    expect(paths.length,line).toBe(directions[line].length);
    const edges=new Set<string>();
    for (const path of f.geometry.coordinates) {
      for(let i=1;i<path.length;i++) edges.add(path[i-1]+'|'+path[i]);
    }
    const original=raw.features.find(r=>r.properties.line===line)!;
    paths.forEach((path,index)=>{
      expect(path.length,line).toBeGreaterThan(1);
      const valid=path.every((p,i)=>i===0 || edges.has(path[i-1]+'|'+p) || edges.has(p+'|'+path[i-1]));
      expect(valid,line+' trip '+index).toBe(true);
      const start=original.geometry.coordinates[index][0],end=original.geometry.coordinates[index].at(-1)!;
      const dist=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[1]-b[1]);
      if (dist(start,end)>.04) expect(dist(path[0],start),line).toBeLessThan(dist(path[0],end));
    });
  }
});

test('the six rail lines run on physical track or tunnel segments',()=>{
  const rail=read('rail-infrastructure.json');
  const edges=new Set<string>();
  for (const f of rail.features) {
    if (!['track','tunnel'].includes(f.properties.kind)) continue;
    const path=f.geometry.coordinates;
    for(let i=1;i<path.length;i++) edges.add(path[i-1]+'|'+path[i]);
  }
  for (const line of ['A','B','C','D','E','K']) {
    for(const path of matched.paths.get(line)!) {
      const valid=path.every((p,i)=>i===0 || edges.has(path[i-1]+'|'+p) || edges.has(p+'|'+path[i-1]));
      expect(valid,line).toBe(true);
    }
  }
});

test('opposing D trains at the same reported point follow separate tracks',()=>{
  const poses=matched.paths.get('D')!.map(path=>{
    const fix=matchTrack([path],[-118.251259,34.049316])!;
    const motion=advance(fix,1000,1000)!;
    return {point:position(motion,Infinity),angle:heading(motion,Infinity)};
  });
  expect(Math.abs(poses[0].angle-poses[1].angle)).toBeCloseTo(180,0);
  expect(Math.abs(poses[0].point[0]-poses[1].point[0])).toBeGreaterThan(.00005);
});

test('Sunset buses split around the median and rejoin at both ends',()=>{
  const trips=matched.paths.get('2')!;
  const lanes=[0,1].map(dir=>{
    const path=trips.filter((_,i)=>directions['2'][i]===dir).sort((a,b)=>b.length-a.length)[0];
    const a=path.findIndex(([x])=>x===-118.3812135);
    const b=path.findIndex(([x])=>x===-118.3787034);
    expect(Math.min(a,b)).toBeGreaterThan(0);
    const lane=path.slice(Math.min(a,b),Math.max(a,b)+1);
    const start=advance(matchTrack([lane],lane[0])!,1000,1000)!;
    const motion=advance(matchTrack([lane],lane.at(-1)!)!,21000,21000,start)!;
    for(let ms=1000;ms<=21000;ms+=500) {
      expect(matchTrack([lane],position(motion,ms+playbackDelay),.01)).toBeDefined();
    }
    return lane;
  });
  expect(lanes[0][0]).toEqual(lanes[1].at(-1));
  expect(lanes[1][0]).toEqual(lanes[0].at(-1));
  expect(lanes[0].slice(1,-1).some(p=>lanes[1].some(q=>q[0]===p[0] && q[1]===p[1]))).toBe(false);
});

test('paired portals mark tunnel transitions and shared routes keep both services',async()=>{
  const {railSections}=await import('../src/details');
  const rail=read('rail-infrastructure.json');
  const sectionAt=railSections(rail);
  const mouths:Record<string,number>={};
  const pairs=new Set<string>();
  for (const {geometry,properties:{kind,lines}} of rail.features) {
    if (kind==='portal') mouths[lines]=(mouths[lines] ?? 0)+1;
    if (geometry.type!=='LineString' || lines.length<2) continue;
    pairs.add(lines);
    const [a,b]=geometry.coordinates;
    const midpoint=[(a[0]+b[0])/2,(a[1]+b[1])/2];
    for (const line of lines) expect(sectionAt(line,midpoint)).toEqual({lines,tunnel:kind==='tunnel'});
  }
  expect(mouths).toEqual({A:9,AE:1,E:11,K:3,CK:6});
  expect([...pairs].sort()).toEqual(['AE','BD','CK']);
  expect(sectionAt('K',[-118.25,34.05])).toBeUndefined();
});

test('stop rings and signs give each service color one equal share',()=>{
  expect(stopColors(['20','28'])).toEqual(['#E87722']);
  expect(stopColors(['720','754','761'])).toEqual(['#BF0D3E']);
  expect(stopColors(['720','20','28'])).toEqual(['#E87722','#BF0D3E']);
  expect(stopColors(['J','G','20','720'])).toEqual(['#E87722','#BF0D3E','#FC4C02','#ADB8BF']);
});
