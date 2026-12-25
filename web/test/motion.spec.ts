import {test,expect} from '@playwright/test';
import {matchTrack, advance, position, opacity} from '../src/motion';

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
});

test('downtown holds a bad fix, resumes on report timing and fades',async ({page})=>{
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  const now = Math.floor(Date.now()/1000);
  await page.clock.install({time:new Date(now*1000)});
  let row = [1,'801',now,-118.267621,34.038679,0];
  await page.route('**/downtown.json', r=>r.fulfill({json:[row]}));
  await page.goto('/');
  const train = page.locator('.city g[data-line=A]');
  await expect(train).toHaveCount(1);
  const start = await train.evaluate(el=>el.style.offsetDistance);
  async function report(seconds:number,x:number,y:number) {
    row = [1,'801',now+seconds,x,y,0];
    const response = page.waitForResponse('**/downtown.json');
    await page.clock.fastForward(10500);
    await response;
    await page.clock.runFor(100);
  }
  await report(10,-118.25,34.04);
  await expect(train).toHaveCount(1);
  await report(19,-118.253834,34.053916);
  expect(await train.evaluate(el=>el.style.offsetDistance)).toBe(start);
  await report(30,-118.266437,34.040336);
  await expect(train).toHaveCSS('transition-duration','0.4s, 1s');
  expect(await train.evaluate(el=>el.style.offsetDistance)).not.toBe(start);
  await page.emulateMedia({reducedMotion:'reduce'});
  await expect(train).toHaveCSS('transition-duration','0s');
  await page.clock.fastForward(49000);
  await expect.poll(()=>train.evaluate(el=>Number(el.style.opacity))).toBeLessThan(1);
  await page.clock.fastForward(12000);
  await expect(train).toHaveCount(0);
});

test('buses follow routes and return to live downtown after closing the map',async ({page})=>{
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  const now = Math.floor(Date.now()/1000);
  await page.clock.install({time:new Date(now*1000)});
  let row = [22,'20',now,-118.2482,34.04289,1];
  await page.route('**/downtown.json',r=>r.fulfill({json:[row]}));
  await page.route('**/positions.json',r=>r.fulfill({json:[row]}));
  await page.goto('/');
  await expect(page.getByRole("group",{name:"Map legend"})).toHaveText("Train Bus Station",{useInnerText:true});
  const bus = page.locator('.city g[data-line="20"]');
  await expect(bus).toHaveCount(1);
  await expect(bus).toHaveCSS('offset-path',/^path/);
  const start = await bus.evaluate(el=>el.style.offsetDistance);
  async function report(seconds:number,x:number,y:number) {
    row = [22,'20',now+seconds,x,y,1];
    const response = page.waitForResponse('**/downtown.json');
    await page.clock.fastForward(10500);
    await response;
    await page.clock.runFor(100);
  }
  await report(10,-118.25732,34.05238);
  expect(await bus.evaluate(el=>el.style.offsetDistance)).toBe(start);
  await report(20,-118.24853,34.04193);
  await expect(bus).toHaveCSS('transition-duration','0.4s, 1s');
  expect(await bus.evaluate(el=>el.style.offsetDistance)).toBe(start);
  await page.clock.fastForward(11000);
  await page.clock.runFor(500);
  expect(await bus.evaluate(el=>el.style.offsetDistance)).not.toBe(start);
  await page.getByText('Open full map').click();
  await expect(page.locator('dialog [role=status]')).toBeEmpty({timeout:15000});
  await page.getByLabel('Map route').selectOption('720');
  await page.getByRole('button',{name:'Close map'}).click();
  await expect(page.locator('.map')).toBeHidden();
  await expect(page.locator('.gps')).toHaveText('Downtown LA · Live · 30s delay Train Bus Station',{useInnerText:true});
  await expect(bus).toBeVisible();
  await page.clock.fastForward(39000);
  await expect.poll(()=>bus.evaluate(el=>Number(el.style.opacity))).toBeLessThan(1);
  await page.clock.fastForward(12000);
  await expect(bus).toHaveCount(0);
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

test('hero entrance runs once, aligns tabs and respects reduced motion',async({page})=>{
  await page.addInitScript(()=>{
    document.addEventListener('animationstart',event=>{
      const key = event.animationName;
      if (key==='search-arrive' || key==='trace-route')
        sessionStorage.setItem(key,String(Number(sessionStorage.getItem(key))+1));
    });
  });
  await page.goto('/');
  await expect(page.locator('.tabs')).toHaveCSS('justify-content','center');
  await expect.poll(()=>page.evaluate(()=>sessionStorage.getItem('trace-route'))).toBe('8');
  await page.getByLabel('Search routes').focus();
  await page.getByRole('tab',{name:'Bus'}).click();
  await page.setViewportSize({width:390,height:844});
  await expect(page.locator('.tabs')).toHaveCSS('justify-content','center');
  await expect(page.locator('main')).toHaveCSS('row-gap','36px');
  await expect(page.locator('.city.intro')).toHaveCount(0);
  expect(await page.evaluate(()=>sessionStorage.getItem('search-arrive'))).toBe('1');
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.reload();
  await expect(page.locator('form')).toHaveCSS('animation-name','none');
  await expect(page.locator('.rail-path').first()).toHaveCSS('animation-name','none');
});
