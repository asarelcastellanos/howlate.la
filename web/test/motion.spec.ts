import { hitsCar, suspension } from '../src/vehicleModel';
import {test,expect} from '@playwright/test';
import {matchTrack, advance, position, heading, opacity, playing} from '../src/motion';

test('hold doubtful reports, travel around bends and expire',()=>{
  const paths = [[[0,0],[0.001,0],[0.001,0.001],[0.1,0.001]]];
  const start = matchTrack(paths,[0,0])!;
  expect(matchTrack(paths,[0,0.001])).toBeUndefined();
  const first = advance(start,1000,1000);
  expect(advance(matchTrack(paths,[0.1,0.001])!,17000,17000,first)).toBeUndefined();
  const next = advance(matchTrack(paths,[0.001,0.001])!,17000,17000,first)!;
  expect(position(next,39000)[0]).toBeCloseTo(0.001,6);
  expect(position(next,39000)[1]).toBeLessThan(0.0002);
  expect(position(next,47000)[1]).toBeCloseTo(0.001,6);
  expect(opacity(45000)).toBe(1);
  expect(opacity(52500)).toBeCloseTo(0.5);
  expect(opacity(60000)).toBe(0);
  expect(opacity(-5000)).toBe(1);
  expect(opacity(90000)).toBe(0);
  // Older or equal timestamp is ignored; stale gap >= 60s resets to a fresh single-sample motion.
  expect(advance(start,1000,1000,first)).toBeUndefined();
  const reset = advance(matchTrack(paths,[0.001,0.001])!,70000,70000,first)!;
  expect(reset.samples).toHaveLength(1);
});

test('a train placed on another track keeps its buffered reports',()=>{
  // About 150 meters apart, as when a report first lands on the far track.
  const near=[[0,0],[0.01,0]], far=[[0,0.00135],[0.01,0.00135]];
  const first=advance(matchTrack([near],[0.001,0])!,1000,1000)!;
  const next=advance(matchTrack([far],[0.002,0.00135])!,11000,11000,first)!;
  expect(next.samples.map(sample=>sample.time)).toEqual([1000,11000]);
  expect(position(next,36000)[1]).toBeCloseTo(0.00135,8);
});

test('suppress stop-level GPS drift and smoothly blend heading around turns',()=>{
  const paths = [[[0,0],[0.001,0],[0.001,0.001]]];
  const at = (x:number,y:number)=>matchTrack(paths,[x,y])!;
  const a = advance(at(0.0005,0),1000,1000)!;
  // Tiny forward jitter (~2 m) and brief backward drift (~8 m) hold steady at the stop.
  const b = advance(at(0.00052,0),11000,11000,a)!;
  expect(b.distance).toBe(a.distance);
  const c = advance(at(0.00042,0),21000,21000,b)!;
  expect(c.distance).toBe(a.distance);
  // Approaching the 90-degree corner blends heading smoothly between east (90) and north (0).
  const corner = advance(at(0.001,0),1000,1000)!;
  const angle = heading(corner,1000);
  expect(angle).toBeGreaterThan(25);
  expect(angle).toBeLessThan(65);
  // A vehicle moving in decreasing track distance still faces its actual direction of travel (west = 270).
  const start = advance(at(0.0008,0),1000,1000)!;
  const west = advance(at(0.0002,0),11000,11000,start)!;
  expect(heading(west,36000)).toBeCloseTo(270,1);
});

test('a GPS correction at a stop neither turns nor moves a vehicle with a known direction',()=>{
  const track=[[-118.3,34],[-118.28,34]];
  const at=(meters:number)=>matchTrack([track],[-118.3+meters/92300,34])!;
  let motion=advance(at(500),0,30000,undefined,30,true)!;
  motion=advance(at(700),10000,40000,motion,30,true)!;
  motion=advance(at(645),20000,50000,motion,30,true)!;
  for (const now of [40000,45000,50000,80000]) {
    expect(heading(motion,now)).toBeCloseTo(90,3);
    expect((position(motion,now)[0]+118.3)*92300).toBeCloseTo(700,3);
  }
  // Reports catch up with the held point, then carry the vehicle on. A late one closes the gap within seconds.
  motion=advance(at(690),30000,60000,motion,30,true)!;
  motion=advance(at(760),40000,70000,motion,30,true)!;
  expect((position(motion,72000)[0]+118.3)*92300).toBeCloseTo(760,3);
  // A longer correction moves it back, still facing the way it travels.
  motion=advance(at(560),50000,80000,motion,30,true)!;
  expect((position(motion,85000)[0]+118.3)*92300).toBeCloseTo(560,3);
  expect(heading(motion,75000)).toBeCloseTo(90,3);
});

test('bridge short reports without predicting beyond the latest point',()=>{
  const paths=[[[0,0],[0.01,0]]];
  const first=advance(matchTrack(paths,[0,0])!,1000,1000)!;
  const moving=advance(matchTrack(paths,[0.001,0])!,6000,11000,first,28)!;
  expect(position(moving,33000)[0]).toBeGreaterThan(0);
  expect(position(moving,33000)[0]).toBeLessThan(0.001);
  expect(position(moving,36000)[0]).toBeCloseTo(0.001,6);
  expect(position(moving,40000)[0]).toBeCloseTo(0.001,6);
  const stopped=advance(matchTrack(paths,[0.001,0])!,16000,21000,moving,28)!;
  expect(position(stopped,41000)[0]).toBeCloseTo(0.001,6);
});

test('buffer retains a turn and a stop when several reports arrive together',()=>{
  const path=[[[0,0],[0.001,0],[0.001,0.001]]];
  const at=(x:number,y:number)=>matchTrack(path,[x,y])!;
  const a=advance(at(0,0),1000,28000)!;
  const b=advance(at(0.001,0),11000,28000,a)!;
  const c=advance(at(0.001,0),21000,28000,b)!;
  const d=advance(at(0.001,0.001),31000,31000,c)!;
  expect(position(d,36000)[0]).toBeCloseTo(0.0005,6);
  expect(playing(d,36000)).toBe(true);
  expect(playing(d,46000)).toBe(false);
  expect(playing(d,50500)).toBe(true);
  expect(playing(d,62000)).toBe(false);
  expect(position(d,46000)).toEqual([0.001,0]);
  expect(position(d,56000)[1]).toBeCloseTo(0.0005,6);
  expect(position(d,75000)[1]).toBeCloseTo(0.001,6);
});

test('maintain the same buffered position when changing map geometry',()=>{
  const clipped=[[[0,0],[0.001,0],[0.002,0]]];
  const network=[[[-0.1,0],[0,0],[0.002,0],[0.1,0]]];
  const first=advance(matchTrack(clipped,[0,0])!,1000,1000)!;
  const next=advance(matchTrack(clipped,[0.001,0])!,11000,11000,first)!;
  const full=advance(matchTrack(network,[0.002,0])!,21000,33000,next)!;
  expect(position(full,36000)[0]).toBeCloseTo(position(next,36000)[0],6);
  expect(position(full,46000)[0]).toBeCloseTo(0.0015,6);
  expect(position(full,Infinity)[0]).toBeCloseTo(0.002,6);
});

test('hero entrance runs once, aligns the line picker and respects reduced motion',async({page})=>{
  await page.addInitScript(()=>{
    document.addEventListener('animationstart',event=>{
      const key = event.animationName.endsWith('-draw') ? 'trace-route' : event.animationName;
      if (key==='search-arrive' || key==='trace-route')
        sessionStorage.setItem(key,String(Number(sessionStorage.getItem(key))+1));
    });
  });
  await page.goto('/');
  await expect(page.locator('.finder')).toHaveCSS('display','flex');
  await expect.poll(()=>page.evaluate(()=>Number(sessionStorage.getItem('trace-route')))).toBeGreaterThan(0);
  await page.getByLabel('Find a line').focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.shortcuts button[tabindex="0"]').first()).toBeFocused();
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.finder')).toHaveCSS('display','block');
  expect(await page.evaluate(()=>sessionStorage.getItem('search-arrive'))).toBe('1');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.reload();
  await expect(page.locator('.finder')).toHaveCSS('animation-name','none');
  await expect(page.locator('.art svg > g > path').first()).toHaveCSS('animation-name','none');
  await expect.poll(() => page.locator('[data-city-bus]').first().evaluate(el => el.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);
});

test('each quarter zoom grows every fleet dimension without changing proportions',async()=>{
  const {modelScale}=await import('../src/motion');
  for(const rail of [false,true]) {
    let previous=[0,0,0];
    for(let zoom=9;zoom<=21;zoom+=.25) {
      const unit=modelScale(zoom,rail)*2**zoom/64900;
      const dimensions=(rail?[36,3,4.18]:[12,2.55,3.56]).map(n=>unit*n);
      for(const [i,value] of dimensions.entries()) {
        expect(value).toBeGreaterThan(previous[i]);
        if (zoom>9) expect(value/dimensions[0]).toBeCloseTo(previous[i]/previous[0],5);
      }
      previous=dimensions;
    }
  }
});

test('rail stays longer, wider and taller than the bus at every zoom',async()=>{
  const {modelScale}=await import('../src/motion');
  const {iconScale,overheadScale}=await import('../src/mapVehicles');
  for(let zoom=9;zoom<=21;zoom+=.25) {
    const train=modelScale(zoom,true), bus=modelScale(zoom,false);
    expect(train*36).toBeGreaterThan(bus*18);
    expect(train*2.98).toBeGreaterThan(bus*2.55);
    expect(train*4.18).toBeGreaterThan(bus*3.56);
    const size=overheadScale(zoom);
    expect(28*iconScale(true)*size).toBeGreaterThan(24*iconScale(false)*size);
    expect(76*iconScale(true)*size).toBeGreaterThan(54*iconScale(false)*size);
  }
});

test('zooming out enlarges vehicles without separating the train cars',async()=>{
  const {modelScale,trainCars}=await import('../src/motion');
  expect(modelScale(20,false)).toBe(1.22);
  expect(modelScale(19,true)).toBe(1.1);
  expect(modelScale(18,false)).toBeGreaterThan(1);
  for(const zoom of [9,10,12,14,16,18]) {
    const pixelsPerMeter=2**zoom/64900;
    expect(modelScale(zoom,false)*12*pixelsPerMeter).toBeGreaterThanOrEqual(12);
    expect(modelScale(zoom,true)*36*pixelsPerMeter).toBeGreaterThan(19);
  }
  const scale=modelScale(16,true);
  const motion=advance(matchTrack([[[0,0],[.002,0]]],[.001,0])!,100,100)!;
  const [rear,front]=trainCars(motion,100,scale);
  expect((front.point[0]-rear.point[0])*92300).toBeCloseTo(18*scale);
});

test('rail cars follow separate tangents and stay separated at terminals',async()=>{
  const {trainCars}=await import('../src/motion');
  const paths=[[[0,0],[.001,0],[.001,.001]]];
  const carsAt=(point:number[])=>trainCars(advance(matchTrack(paths,point)!,100,100)!,100);
  const [rear,front]=carsAt([.001,0]);
  expect(rear.heading).toBeCloseTo(90);
  expect(front.heading).toBeCloseTo(0);
  for(const p of [paths[0][0],paths[0][2]]) {
    const [a,b]=carsAt(p);
    expect(Math.hypot((a.point[0]-b.point[0])*92300,(a.point[1]-b.point[1])*110930)).toBeCloseTo(18);
  }
});

for (const width of [360,1440]) {
  test('preview buses stay centered on their streets at '+width,async({page})=>{
    await page.setViewportSize({width,height:900});
    await page.goto('/');
    const buses=page.locator('[data-city-bus]');
    await expect(buses).toHaveCount(2);
    await expect(page.locator('.city image, .art image')).toHaveCount(0);
    // The streets are drawn by reference to one file. An unresolved reference draws nothing.
    const roads=page.locator('.city use.osm-major');
    await expect(roads).toHaveCount(2);
    await expect.poll(()=>roads.evaluateAll(nodes=>nodes.every(node=>(node as SVGUseElement).getBBox().width>0))).toBe(true);
    const errors=await buses.evaluateAll(async nodes=>{
      // Read the real OSM major roads from that file and place them where the page draws them.
      const segs:[number,number,number,number][]=[];
      const files=new Map<string,Document>();
      for (const road of document.querySelectorAll<SVGUseElement>('.city use.osm-major')) {
        const [file,id]=road.href.baseVal.split('#');
        if (!files.has(file)) files.set(file,new DOMParser().parseFromString(await (await fetch(file)).text(),'image/svg+xml'));
        const ctm=road.getScreenCTM()!;
        const d=files.get(file)!.getElementById(id)!.getAttribute('d') ?? '';
        for (const part of d.split('M').slice(1)) {
          const toks=part.split('l');
          let [x,y]=toks[0].split(',').map(Number);
          let p=new DOMPoint(x,y).matrixTransform(ctm);
          for (let i=1;i<toks.length;i++) {
            const [dx,dy]=toks[i].split(',').map(Number);
            x+=dx; y+=dy;
            const q=new DOMPoint(x,y).matrixTransform(ctm);
            segs.push([p.x,p.y,q.x,q.y]);
            p=q;
          }
        }
      }
      if (segs.length<2000) throw new Error('Major roads are missing from the street drawing');
      const distToRoad=(px:number,py:number)=>{
        let best=Infinity;
        for (const [x1,y1,x2,y2] of segs) {
          const dx=x2-x1, dy=y2-y1, l2=dx*dx+dy*dy;
          const t=l2 ? Math.max(0,Math.min(1,((px-x1)*dx+(py-y1)*dy)/l2)) : 0;
          const dist=Math.hypot(px-(x1+t*dx),py-(y1+t*dy));
          if (dist<best) best=dist;
        }
        return best;
      };
      return nodes.map(node=>{
        const animation=node.getAnimations().find(a=>!(a instanceof CSSAnimation))!;
        animation.pause();
        const duration=Number(animation.effect!.getTiming().duration);
        const delay=animation.effect!.getTiming().delay!;
        let maxError=0, maxDegStep=0, sumSpeed=0, moving=0;
        let prevX:number|null=null, prevY:number|null=null, prevAng:number|null=null;
        const stepMs=50;
        const count=Math.floor(duration/stepMs);
        for (let s=0; s<=count; s++) {
          animation.currentTime=duration+s*stepMs+delay;
          const m=(node as SVGGElement).getScreenCTM()!;
          const err=distToRoad(m.e,m.f);
          if (err>maxError) maxError=err;
          const ang=Math.atan2(m.b,m.a)*180/Math.PI;
          if (prevX!==null && prevY!==null && prevAng!==null) {
            const dist=Math.hypot(m.e-prevX,m.f-prevY);
            if (dist<100) {
              const speed=dist/(stepMs/1000);
              if (speed>1) { sumSpeed+=speed; moving++; }
              let da=Math.abs(ang-prevAng);
              if (da>180) da=360-da;
              if (da>maxDegStep) maxDegStep=da;
            }
          }
          prevX=m.e; prevY=m.f; prevAng=ang;
        }
        return {maxError, maxDegStep, avgSpeed: sumSpeed/(moving||1)};
      });
    });
    for(const {maxError, maxDegStep, avgSpeed} of errors) {
      expect(maxError).toBeLessThan(1.5);
      expect(maxDegStep).toBeLessThan(2);
      expect(avgSpeed).toBeLessThan(width>1000 ? 24 : 15);
    }
  });
}

test('only a bus keeps bouncing at rest and resumes from the same lift',()=>{
  for (const [rail,reduced] of [[false,false],[true,false],[false,true]]) {
    const lift=suspension();
    const start=lift(4,rail,reduced,0);
    const held=lift(4,rail,reduced,250);
    if (rail || reduced) expect(held).toBe(start);
    else expect(Math.abs(held-start)).toBeGreaterThan(.01);
    expect(lift(4.001,rail,reduced,266)).toBeCloseTo(held,4);
  }
});

test('model taps cover a tilted roof and ends without selecting empty corners',()=>{
  const matrix=new Float32Array([.1,.1,0,0, .1,-.1,0,0, 0,.1,0,0, 0,0,0,1]);
  const hit=(x:number,y:number)=>hitsCar(matrix,false,x,y,200,200);
  expect(hit(100,100)).toBe(true);
  expect(hit(100,64)).toBe(true);
  expect(hit(160,160)).toBe(true);
  expect(hit(40,150)).toBe(false);
  expect(hit(190,190)).toBe(false);
});
