import { test, expect, type Page, type Route } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { unpackNetwork } from '../src/network';
import { readFix } from '../src/live';
import { matchTrack } from '../src/motion';

test('readFix validates rows, timestamps, coordinates, direction and combined lines',()=>{
  const now = 1_798_280_000_000;
  const sec = now / 1000;
  expect(readFix([1,'801',sec,-118.25,34.05,0],now)).toMatchObject({id:'1',fix:{line:'A',rail:true,direction:0}});
  expect(readFix([7,'236',sec,-118.25,34.05,99],now)).toMatchObject({id:'7',fix:{line:'235/236',rail:false,direction:undefined}});
  for (const bad of [
    null,
    'not-an-array',
    [1.5,'20',sec,-118.25,34.05,0],
    [1,'UNKNOWN',sec,-118.25,34.05,0],
    [1,'20',sec + 10,-118.25,34.05,0],
    [1,'20',sec - 61,-118.25,34.05,0],
    [1,'20',sec,-120,34.05,0],
    [1,'20',sec,-118.25,36,0],
  ]) {
    expect(readFix(bad,now)).toBeUndefined();
  }
});

test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');

const bus = (age = 0) => [[22,'20',Math.floor(Date.now()/1000)-age,-118.2482,34.04289,1]];
const live = (page:Page) => page.locator('.live-status i.live');
const vehicles = (page:Page) => page.locator('.map');
const mapStatus = (page:Page) => page.locator('dialog .map-status');
// Holds a request open for longer than any test waits.
async function stall(route:Route) {
  await new Promise(done=>setTimeout(done,20000));
  await route.abort().catch(()=>{});
}

async function open(page:Page) {
  await page.goto('/');
  await page.getByText('Open full map').click();
  return Date.now();
}

test('live vehicles appear within 5 seconds after empty and stale snapshots',async({page})=>{
  let polls = 0;
  await page.route('**/positions.json*',r=>r.fulfill({json:[[],bus(120)][polls++] ?? bus()}));
  const opened = await open(page);
  await expect(page.locator('.live-status')).toHaveText('Loading live vehicles…');
  await expect(live(page)).toBeVisible();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  expect(Date.now()-opened).toBeLessThan(5000);
  expect(polls).toBe(3);
});

test('a stalled first request is abandoned in time to show vehicles within 5 seconds',async({page})=>{
  let polls = 0;
  await page.route('**/positions.json*',r=>polls++ ? r.fulfill({json:bus()}) : stall(r));
  const opened = await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  expect(Date.now()-opened).toBeLessThan(5000);
});

test('a second stalled request is abandoned after 4 seconds, not 8',async({page})=>{
  let polls = 0;
  await page.route('**/positions.json*',r=>polls++>1 ? r.fulfill({json:bus()}) : stall(r));
  const opened = await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1',{timeout:12000});
  expect(Date.now()-opened).toBeLessThan(9500);
});

test('a cached empty snapshot does not hold back live vehicles',async({page,baseURL})=>{
  // Routing a request in Playwright turns the browser cache off, so the
  // cacheable snapshot comes from a real server in front of the preview.
  let polls = 0;
  const server = createServer(async(request,response)=>{
    if (request.url?.startsWith('/positions.json')) {
      response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'max-age=60'});
      return response.end(JSON.stringify(polls++ ? bus() : []));
    }
    const upstream = await fetch(baseURL+request.url!);
    response.writeHead(upstream.status,{'Content-Type':upstream.headers.get('content-type') ?? ''});
    response.end(Buffer.from(await upstream.arrayBuffer()));
  });
  await new Promise<void>(done=>server.listen(0,done));
  try {
    await page.goto(`http://localhost:${(server.address() as AddressInfo).port}/`);
    await page.getByText('Open full map').click();
    await expect(live(page)).toBeVisible();
    await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  } finally {
    server.close();
  }
});

test('the map filters and responds while the basemap is still loading',async({page})=>{
  await page.route(/tiles\.openfreemap\.org/,stall);
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  const opened = await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await expect(mapStatus(page)).toHaveCount(0);
  expect(Date.now()-opened).toBeLessThan(5000);

  // The map opens on [-118.25,34.05] at zoom 14. The bus sits southeast of that center.
  const canvas = page.locator('canvas.maplibregl-canvas');
  const box = (await canvas.boundingBox())!;
  const mercator = (lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
  const scale = 512*2**14;
  const position = {x:box.width/2+(-118.2482+118.25)*scale/360, y:box.height/2+(mercator(34.05)-mercator(34.04289))*scale};
  await expect(async()=>{
    await canvas.click({position});
    await expect(page.locator('.map-detail')).toContainText('Bus 20',{timeout:600});
  }).toPass({timeout:5000});
  await page.keyboard.press('Escape');

  await page.getByRole('button',{name:/^Layers/}).click();
  await page.getByLabel('Search lines or streets').fill('720');
  await page.getByRole('button',{name:'Only Line 720'}).click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','0',{timeout:2000});
  await page.getByLabel('Search lines or streets').fill('20');
  await page.getByRole('button',{name:'Only Line 20',exact:true}).click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1',{timeout:2000});
  await page.keyboard.press('Escape');

  const zoomOut = page.getByRole('button',{name:'Zoom out'});
  await expect(async()=>{
    await zoomOut.click({timeout:500});
    await expect(zoomOut).toBeDisabled({timeout:500});
  }).toPass({timeout:10000});
});

test('reopening the map recovers after route shapes stall',async({page})=>{
  let requests = 0;
  await page.route('**/network.json',r=>requests++ ? r.continue() : stall(r));
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  await open(page);
  await expect(mapStatus(page)).toContainText('Routes could not load',{timeout:15000});
  await expect(page.locator('.live-status')).toHaveText('Live vehicle data unavailable');
  await page.getByRole('button',{name:'Back'}).click();
  await expect(page.locator('dialog.full')).toHaveCount(0);
  await page.getByText('Open full map').click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await expect(mapStatus(page)).toHaveCount(0);
  await expect(live(page)).toBeVisible();
});

test('positions are requested as the map opens, without waiting for the map code',async({page})=>{
  let code = false, early = false, polls = 0;
  await page.route('**/positions.json*',r=>{
    polls++;
    early ||= !code;
    return r.fulfill({json:bus()});
  });
  await page.goto('/',{waitUntil:'networkidle'});
  // Only the map's own scripts are still to come.
  await page.route('**/_app/immutable/chunks/*.js',async r=>{
    await new Promise(done=>setTimeout(done,1500));
    code = true;
    await r.continue();
  });
  await page.getByText('Open full map').click();
  await expect.poll(()=>polls).toBe(1);
  expect(code).toBe(false);
  await expect(live(page)).toBeVisible();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  expect(early).toBe(true);
  // The snapshot that arrived ahead of the map code is the one on the map. It was not asked for twice.
  expect(polls).toBe(1);
});

test('Retry on the failure card brings back routes and live vehicles without closing the map',async({page})=>{
  let requests = 0;
  await page.route('**/network.json',async r=>{
    if (requests++) return r.continue();
    await new Promise(done=>setTimeout(done,600));
    return r.abort();
  });
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  await open(page);
  await expect(mapStatus(page)).toHaveText('Loading map and routes…');
  await expect(mapStatus(page).locator('.spinner')).toBeVisible();
  await expect(mapStatus(page)).toContainText('Routes could not load',{timeout:15000});
  await expect(mapStatus(page).locator('.spinner')).toHaveCount(0);
  await expect(page.locator('.live-status')).toHaveText('Live vehicle data unavailable');
  await expect(page.locator('.live-status i.down')).toBeVisible();
  // Do not show a second Retry button in the bar tray while the failure card has its own.
  await expect(page.locator('.bar-tray').getByRole('button',{name:'Retry'})).toHaveCount(0);
  await mapStatus(page).getByRole('button',{name:'Retry'}).click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await expect(mapStatus(page)).toHaveCount(0);
  await expect(live(page)).toBeVisible();
  await expect(page.locator('.bar-tray').getByRole('button',{name:'Retry'})).toHaveCount(0);
  await expect(page.locator('dialog.full')).toBeVisible();
});

test('unavailable feed slows down after 15 seconds and Retry beside live status recovers at once',async({page})=>{
  let ready = false, polls = 0, answered = 0;
  await page.route('**/positions.json*',r=>{ polls++; return r.fulfill({json:ready ? bus() : []}); });
  page.on('requestfinished',sent=>{ if (sent.url().includes('/positions.json')) answered++; });
  await page.clock.install();
  // Each second waits for its own answer, so a slow computer cannot let the clock run ahead of the feed.
  const pass = async(seconds:number)=>{
    for (let i=0;i<seconds;i++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(30);
      await expect.poll(()=>answered).toBe(polls);
    }
  };
  await open(page);
  const status = page.locator('.live-status');
  const retry = page.locator('.bar-tray').getByRole('button',{name:'Retry'});
  await expect(status).toHaveText('Loading live vehicles…');
  await expect(status.locator('i.loading')).toBeVisible();
  await expect(retry).toHaveCount(0);
  await pass(16);
  await expect(status).toHaveText('Live vehicle data unavailable');
  await expect(status.locator('i.down')).toBeVisible();
  // A count of zero would read as no service, so Layers shows none.
  await page.getByRole('button',{name:/^Layers/}).click();
  await expect(page.locator('#map-layers')).toContainText('6 lines');
  await expect(page.locator('#map-layers')).not.toContainText(' now');
  await page.keyboard.press('Escape');
  const quick = polls;
  expect(quick).toBeGreaterThan(7);
  await pass(9);
  expect(polls-quick).toBeLessThanOrEqual(1);
  // Left alone, the next request is up to 10 seconds away.
  ready = true;
  const before = polls;
  await retry.click();
  await expect(status).toHaveText('Loading live vehicles…');
  await expect.poll(()=>polls).toBe(before+1);
  await pass(1);
  await expect(live(page)).toBeVisible();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await expect(retry).toHaveCount(0);
});

// Taps the one bus in the feed until the map follows it.
async function followBus(page:Page) {
  const canvas = page.locator('canvas.maplibregl-canvas');
  const box = (await canvas.boundingBox())!;
  const mercator = (lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
  const scale = 512*2**14;
  const position = {x:box.width/2+(-118.2482+118.25)*scale/360, y:box.height/2+(mercator(34.05)-mercator(34.04289))*scale};
  await expect(async()=>{
    await canvas.click({position});
    await expect(page.locator('.follow-pill')).toHaveText('Following',{timeout:600});
  }).toPass({timeout:5000});
}

test('tilting batches unfollowed buses and restores overhead markers',async({page})=>{
  await page.addInitScript(()=>{
    const prototype=WebGL2RenderingContext.prototype;
    const draw=prototype.drawElementsInstanced;
    prototype.drawElementsInstanced=function(mode,count,type,offset,instances) {
      if (instances===2 && count>100) document.body.dataset.fleetDraw='2';
      draw.call(this,mode,count,type,offset,instances);
    };
  });
  await page.route('**/positions.json*',r=>r.fulfill({json:[
    [22,'40',Math.floor(Date.now()/1000),-118.2494,34.04942,0],
    [23,'81',Math.floor(Date.now()/1000),-118.24912,34.05177,1]
  ]}));
  await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','2');
  const toggle=page.getByLabel('Toggle 3D view');
  await toggle.click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','0');
  await expect(page.locator('body')).toHaveAttribute('data-fleet-draw','2');
  await expect(page.locator('.follow-pill')).toHaveCount(0);
  await toggle.click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','2');
});

test('a tap on a 3D vehicle follows it, and leaving clears the models',async({context,page})=>{
  const [,,,lon,lat]=bus()[0] as number[];
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({longitude:lon,latitude:lat});
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  // The camera jumps to the bus, so there is no flight for the tilt to cut short.
  await page.emulateMedia({reducedMotion:'reduce'});
  await open(page);
  await expect(page.getByRole('button',{name:'Near me'})).toHaveClass(/active/,{timeout:15000});
  const models=page.locator('canvas.vehicle-models');
  await expect(models).toHaveCount(0);
  await page.getByLabel('Toggle 3D view').click();
  await expect(models).toBeVisible();
  await expect(async()=>{
    await page.locator('canvas.maplibregl-canvas').click();
    await expect(page.locator('.follow-pill')).toHaveText('3D follow',{timeout:600});
  }).toPass({timeout:10000});
  await page.keyboard.press('Escape');
  await page.getByLabel('Toggle 3D view').click();
  await expect(models).toBeHidden();
});

test('the 3D vehicle downloads the first time a followed vehicle goes 3D, not before',async({page})=>{
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  const scripts:string[] = [];
  page.on('request',request=>{ if (request.resourceType()==='script') scripts.push(request.url()); });
  await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await followBus(page);
  await page.waitForTimeout(600);
  const before = scripts.length;
  await page.getByLabel('Toggle 3D view').click();
  await expect(page.locator('.follow-pill')).toHaveText('3D follow');
  // The flat marker gives way once the model is on the map.
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','0');
  expect(scripts.length).toBe(before+1);
  await page.getByLabel('Toggle 3D view').click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await page.getByLabel('Toggle 3D view').click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','0');
  expect(scripts.length).toBe(before+1);
});

for (const pitch of [0,56]) {
  test('following keeps a moving bus centered, also after a drag, at pitch '+pitch,async({page,request})=>{
    await page.addInitScript(()=>{
      Object.defineProperty(navigator,'share',{value:undefined});
      Object.defineProperty(navigator,'clipboard',{value:undefined});
    });
    const network=unpackNetwork(await (await request.get('/network.json')).json());
    const path=network.features.find(f=>f.properties.line==='20')!.geometry.coordinates[0];
    const meters=([x,y]:number[],[u,v]:number[])=>Math.hypot((x-u)*92300,(y-v)*110930);
    const [x,y]=path[0];
    const to=path.find(point=>meters(point,path[0])>250)!;
    // Playback runs 30 seconds behind, so this bus is already on its way and drives for half a minute.
    const now=Math.floor(Date.now()/1000);
    await page.route('**/positions.json*',r=>r.fulfill({json:[[22,'20',now-32,x,y,undefined,'abc'],[22,'20',now+4,...to.slice(0,2),undefined,'abc']]}));
    await page.goto(`/#map=20;v=${x},${y},15,${pitch},0,0;t=20,abc,${now},0`);
    await expect(page.locator('.follow-pill')).toHaveText(pitch ? '3D follow' : 'Following');
    const center=async()=>{
      await page.getByLabel('Share map').click();
      const value=await page.getByLabel('Copy map link').inputValue();
      await page.getByLabel('Dismiss link').click();
      return value.split(';v=')[1].split(',').slice(0,2).map(Number);
    };
    const first=await center();
    await expect.poll(async()=>meters(first,await center()),{timeout:8000}).toBeGreaterThan(10);
    const canvas=(await page.locator('canvas.maplibregl-canvas').boundingBox())!;
    await page.mouse.move(canvas.width*.6,canvas.height*.4);
    await page.mouse.down();
    await page.mouse.move(canvas.width*.6+200,canvas.height*.4,{steps:4});
    await page.mouse.up();
    // The bus is on its line, so a centered camera is too.
    await expect.poll(async()=>!!matchTrack([path],await center(),20),{timeout:8000}).toBe(true);
  });
}

test('leaving 3D while the camera is still tilting stays flat',async({page})=>{
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  await open(page);
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  await followBus(page);
  const toggle = page.getByLabel('Toggle 3D view');
  await toggle.click();
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','0');
  await page.waitForTimeout(1500);
  await toggle.click();
  await page.waitForTimeout(1500);
  for (const wait of [150,400]) {
    await toggle.evaluate((button:HTMLElement,wait)=>{ button.click(); setTimeout(()=>button.click(),wait); },wait);
    await page.waitForTimeout(1500);
    await expect(toggle).toHaveAttribute('aria-pressed','false');
    await expect(vehicles(page)).toHaveAttribute('data-vehicles','1');
  }
});

test('a map that cannot start stops asking for positions',async({page})=>{
  await page.addInitScript(()=>{ HTMLCanvasElement.prototype.getContext = () => null; });
  let polls = 0;
  await page.route('**/positions.json*',r=>{ polls++; return r.fulfill({json:[]}); });
  await open(page);
  await expect(mapStatus(page)).toContainText('The map could not start',{timeout:15000});
  await expect(page.locator('.live-status')).toHaveText('Live vehicle data unavailable');
  const stopped = polls;
  await page.waitForTimeout(3000);
  expect(polls).toBe(stopped);
});

test('surface and underground views separate buses from trains without changing routes',async({page})=>{
  await page.route('**/positions.json*',r=>r.fulfill({json:[
    ...bus(),[8,'805',Math.floor(Date.now()/1000),-118.251259,34.049316,1]
  ]}));
  await page.goto('/#map');
  await expect(vehicles(page)).toHaveAttribute('data-vehicles','2');
  await page.getByRole('button',{name:/^Layers/}).click();
  for (const name of ['Underground','Surface','All levels']) {
    await page.getByRole('radio',{name}).click();
    await expect(vehicles(page)).toHaveAttribute('data-vehicles',name==='All levels'?'2':'1');
    for (const layer of ['Rail','Busways','Rapid','Local']) {
      await expect(page.getByRole('switch',{name:layer})).toHaveAttribute('aria-checked','true');
    }
    if (name==='All levels') await expect(page.locator('.active-filter-summary')).toHaveCount(0);
    else await expect(page.locator('.active-filter-summary')).toHaveText(name);
  }
});

for (const reducedMotion of ['reduce','no-preference'] as const) {
  test('Explore follows moving vehicles and exits with '+reducedMotion,async({page,request})=>{
    await page.emulateMedia({reducedMotion});
    const network=unpackNetwork(await (await request.get('/network.json')).json());
    const path=network.features.find(f=>f.properties.line==='20')!.geometry.coordinates[0];
    const [x,y]=path[0];
    const [a,b]=path.find(([u,v])=>Math.hypot(u-x,v-y)>.00045)!;
    await page.route('**/positions.json*',r=>{
      const now=Math.floor(Date.now()/1000);
      // Playback runs 30 seconds behind, so this bus is on the move now.
      return r.fulfill({json:[[22,'20',now-32,x,y],[22,'20',now-2,a,b]]});
    });
    await page.goto('/#map');
    await expect(live(page)).toBeVisible();
    const explore=page.getByRole('button',{name:'Explore',exact:true});
    await explore.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.tour-caption')).toHaveText(/Bus · (near |[0-9.]+ mi from ).+/);
    await expect(page.locator('.map-controls')).toBeHidden();
    await expect(page.locator('.maplibregl-ctrl-attrib')).toBeVisible();
    if (reducedMotion==='reduce') {
      await expect(vehicles(page)).toHaveAttribute('data-vehicles','0');
      await expect(page.locator('.map-notice')).toContainText('exit');
    }
    await page.keyboard.press('Escape');
    await expect(explore).toBeFocused();
    await expect(page.locator('.tour-caption')).toHaveCount(0);
    await explore.click();
    await expect(page.locator('.tour-caption')).toBeVisible();
    await page.mouse.click(240,300);
    await expect(explore).toBeVisible();
    await expect(page.locator('.map-detail')).toHaveCount(0);
  });
}

test('Explore waits for evidence of movement',async({page})=>{
  await page.route('**/positions.json*',r=>r.fulfill({json:bus()}));
  await page.goto('/#map');
  await expect(live(page)).toBeVisible();
  await page.getByRole('button',{name:'Explore',exact:true}).click();
  await expect(page.locator('.map-notice')).toContainText('No moving vehicles');
  await expect(page.locator('.map-controls')).toBeVisible();
});
