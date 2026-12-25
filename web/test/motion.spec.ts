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

test('preview loop pauses at real rail stations and bus stops',async ()=>{
  const { drawTracks, previewVehicles } = await import('../src/downtown');
  const fleet = previewVehicles(drawTracks(1));
  expect(fleet).toHaveLength(9);
  for (const v of fleet) {
    let dwells = 0;
    for (let i = 1; i < v.keyframes.length; i++) {
      if (v.keyframes[i].offsetDistance === v.keyframes[i - 1].offsetDistance) dwells++;
    }
    if (v.line === 'A' || v.line === 'E') expect(dwells).toBe(5);
    else if (v.line === 'B' || v.line === 'D') expect(dwells).toBe(3);
    else expect(dwells).toBeGreaterThanOrEqual(4);
  }
});

test('full map loads live positions and closing restores the downtown loop',async ({page})=>{
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  const now = Math.floor(Date.now()/1000);
  let polls = 0;
  await page.route('**/positions.json*',r=>{
    polls++;
    return r.fulfill({json:[[22,'20',now,-118.2482,34.04289,1]]});
  });
  await page.goto('/');
  await expect(page.getByRole("group",{name:"Map legend"})).toHaveText("Train Bus Station",{useInnerText:true});
  await expect(page.locator('.gps')).toHaveText('Downtown LA Train Bus Station',{useInnerText:true});
  expect(polls).toBe(0);

  await page.getByText('Open full map').click();
  await expect(page.locator('dialog [role=status]')).toBeEmpty({timeout:15000});
  await expect.poll(()=>polls).toBeGreaterThan(0);
  await expect(page.locator('.gps')).toContainText('Live');
  await expect(page.locator('.gps')).not.toContainText(/delay/);

  await page.getByLabel('Map route').selectOption('720');
  await page.getByRole('button',{name:'Close map'}).click();
  await expect(page.locator('.map')).toBeHidden();
  await expect(page.locator('.gps')).toHaveText('Downtown LA Train Bus Station',{useInnerText:true});
  await expect(page.locator('.city g.loop-vehicle')).toHaveCount(9);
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
