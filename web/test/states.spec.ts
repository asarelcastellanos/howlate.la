import { test, expect, type Page } from '@playwright/test';

const mapStatus = (page:Page) => page.locator('dialog .map-status');
const stopHint = (page:Page) => page.locator('.full .stop-hint');
const openMap = (page:Page) => page.getByRole('button',{name:'Open full map'}).click();
// Fails the first request for each address and lets every later one through.
function failOnce(page:Page, pattern:string|RegExp) {
  const seen = new Set<string>();
  return page.route(pattern,route=>{
    const url = route.request().url();
    if (seen.has(url)) return route.continue();
    seen.add(url);
    return route.abort();
  });
}

test('the homepage downloads no map code, map styles or map data',async({page})=>{
  await page.goto('/',{waitUntil:'networkidle'});
  const loaded = await page.evaluate(()=>performance.getEntriesByType('resource').map(r=>{
    const entry = r as PerformanceResourceTiming;
    return {name:new URL(entry.name).pathname,size:entry.decodedBodySize};
  }));
  const names = loaded.map(r=>r.name);
  expect(names.filter(name=>/maplibre|mapEngine|network\.json|bus-stops\.json|map-style\.json|\/workers\//.test(name))).toEqual([]);
  expect(await page.locator('link[rel=stylesheet]').count()).toBe(1);
  const scripts = loaded.filter(r=>r.name.endsWith('.js'));
  const styles = loaded.filter(r=>r.name.endsWith('.css'));
  // MapLibre alone is about 980 KB of script and 70 KB of styles.
  expect(scripts.reduce((sum,r)=>sum+r.size,0)).toBeLessThan(260_000);
  expect(styles.reduce((sum,r)=>sum+r.size,0)).toBeLessThan(25_000);
  expect(await page.evaluate(()=>[...document.styleSheets].some(sheet=>[...sheet.cssRules].some(rule=>rule.cssText.includes('maplibregl-map'))))).toBe(false);

  await openMap(page);
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
  // The map fills the screen once it has opened, with its stylesheet arriving after the site's own.
  await expect.poll(()=>page.locator('dialog.full .map').boundingBox()).toMatchObject(page.viewportSize()!);
});

test('the street drawing downloads once as its own cached file, not inside the page or its scripts',async({page,request})=>{
  const streets:string[] = [];
  page.on('request',sent=>{ if (/dtla-basemap[^/]*\.svg$/.test(sent.url())) streets.push(new URL(sent.url()).pathname); });
  const response = await page.goto('/',{waitUntil:'networkidle'});
  expect(streets).toHaveLength(1);
  // A hashed name under immutable lets a host cache it for good, and a new drawing gets a new address.
  expect(streets[0]).toMatch(/^\/_app\/immutable\/assets\/dtla-basemap\.[\w-]+\.svg$/);
  // A run of this street's path data, which the page and its scripts once carried in full.
  const drawing = await (await request.get(streets[0])).text();
  const sample = drawing.slice(drawing.indexOf('id="major"')+14).slice(2000,2200);
  expect(sample).toMatch(/^[\d.,lM-]+$/);
  expect(await response!.text()).not.toContain(sample);
  const scripts = await page.evaluate(()=>performance.getEntriesByType('resource').map(entry=>entry.name).filter(name=>name.endsWith('.js')));
  for (const script of scripts) expect(await (await request.get(script)).text(),script).not.toContain(sample);
  expect((await response!.body()).length).toBeLessThan(30_000);
});

test('the map shows that it is loading, then a failure with a Retry that works in place',async({page})=>{
  let requests = 0;
  await page.route('**/network.json',async route=>{
    if (requests++) return route.continue();
    await new Promise(done=>setTimeout(done,600));
    return route.abort();
  });
  await page.goto('/');
  await openMap(page);
  await expect(mapStatus(page)).toHaveText('Loading map and routes…');
  await expect(mapStatus(page).locator('.spinner')).toBeVisible();
  await expect(mapStatus(page)).toContainText('Routes could not load');
  await expect(mapStatus(page).locator('.spinner')).toHaveCount(0);
  await mapStatus(page).getByRole('button',{name:'Retry'}).click();
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible();
  await expect(mapStatus(page)).toHaveCount(0);
  await expect(page.locator('dialog.full')).toBeVisible();
  await expect(stopHint(page)).toContainText('Bus stops and rail stations',{timeout:10000});
  expect(requests).toBe(2);
});

test('Retry recovers after the map code itself fails to download',async({page})=>{
  await page.goto('/',{waitUntil:'networkidle'});
  // Only the map's own scripts are still to come.
  await failOnce(page,'**/_app/immutable/chunks/*.js');
  await openMap(page);
  await expect(mapStatus(page)).toContainText('Routes could not load');
  await mapStatus(page).getByRole('button',{name:'Retry'}).click();
  await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible({timeout:15000});
  await expect(mapStatus(page)).toHaveCount(0);
});

test('a basemap that fails leaves a note while routes and controls keep working',async({page})=>{
  await page.route(/tiles\.openfreemap\.org/,route=>route.abort());
  await page.goto('/');
  await openMap(page);
  await expect(page.locator('.map-note').filter({hasText:'Street map'})).toContainText('Street map is unavailable. Routes and vehicles still work.');
  await expect(mapStatus(page)).toHaveCount(0);
  const filter = page.getByRole('button',{name:'Route filters'});
  await filter.click();
  await page.getByLabel('Filter route list').fill('720');
  await page.getByRole('button',{name:'Only Line 720'}).click();
  await expect(filter).toContainText('Line 720');
});

test('bus stops report a failed download and load on Retry',async({page})=>{
  let requests = 0;
  await page.route('**/bus-stops.json',route=>requests++ ? route.continue() : route.abort());
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toContainText('Bus stops could not load');
  await stopHint(page).getByRole('button',{name:'Retry'}).click();
  await expect(stopHint(page)).toHaveText('Bus stops and rail stations · Tap for details');
  expect(requests).toBe(2);
});

test('bus stops say they are loading while the download is in flight',async({page})=>{
  await page.route('**/bus-stops.json',async route=>{
    await new Promise(done=>setTimeout(done,800));
    await route.continue();
  });
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toHaveText('Loading bus stops…');
  await expect(stopHint(page)).toHaveText('Bus stops and rail stations · Tap for details');
});

test('Data Saver holds bus stops back until asked, and stations still appear',async({context,page})=>{
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({longitude:-118.192921,latitude:33.768071});
  await page.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true,effectiveType:'4g'}}));
  let requests = 0;
  page.on('request',request=>{ if (request.url().endsWith('/bus-stops.json')) requests++; });
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toContainText('Bus stops are off to save data');
  await expect(page.getByRole('button',{name:'My location'})).toHaveClass(/active/,{timeout:15000});
  await page.waitForTimeout(1200);
  expect(requests).toBe(0);
  // Rail stations ship with the map code, so the one under the rider still answers a tap.
  const canvas = page.locator('canvas.maplibregl-canvas');
  await expect(async()=>{
    await canvas.click();
    await expect(page.locator('.map-detail')).toContainText('Downtown Long Beach Station',{timeout:500});
  }).toPass({timeout:10000});
  await page.keyboard.press('Escape');
  await stopHint(page).getByRole('button',{name:'Load bus stops'}).click();
  await expect(stopHint(page)).toHaveText('Bus stops and rail stations · Tap for details');
  expect(requests).toBe(1);
});

test('Data Saver keeps bus stops off at street level and in a 3D follow until asked',async({page})=>{
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');
  await page.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true,effectiveType:'4g'}}));
  await page.route('**/positions.json*',r=>r.fulfill({json:[[22,'20',Math.floor(Date.now()/1000),-118.2482,34.04289,1]]}));
  let requests = 0;
  page.on('request',request=>{ if (request.url().endsWith('/bus-stops.json')) requests++; });
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toContainText('Bus stops are off to save data');
  await expect(page.locator('.map')).toHaveAttribute('data-vehicles','1');

  // Following a vehicle in 3D takes the camera in past zoom 19.
  const canvas = page.locator('canvas.maplibregl-canvas');
  const box = (await canvas.boundingBox())!;
  const mercator = (lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
  const scale = 512*2**14;
  const position = {x:box.width/2+(-118.2482+118.25)*scale/360, y:box.height/2+(mercator(34.05)-mercator(34.04289))*scale};
  await expect(async()=>{
    await canvas.click({position});
    await expect(page.locator('.follow-pill')).toHaveText('Following',{timeout:600});
  }).toPass({timeout:5000});
  await page.getByLabel('Toggle 3D view').click();
  await expect(page.locator('.follow-pill')).toHaveText('3D follow');
  await page.waitForTimeout(1500);
  expect(requests).toBe(0);

  // Leaving the follow and zooming in by hand does not start it either.
  await page.keyboard.press('Escape');
  await page.getByLabel('Toggle 3D view').click();
  const zoomIn = page.getByRole('button',{name:'Zoom in'});
  for (let i=0;i<3;i++) {
    await zoomIn.click();
    await page.waitForTimeout(400);
  }
  await expect(stopHint(page)).toContainText('Bus stops are off to save data');
  expect(requests).toBe(0);

  await stopHint(page).getByRole('button',{name:'Load bus stops'}).click();
  await expect(stopHint(page)).not.toContainText('off to save data',{timeout:10000});
  expect(requests).toBe(1);
});

test('Data Saver keeps bus stops off however far the rider zooms in',async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,'connection',{value:{saveData:true,effectiveType:'4g'}}));
  await page.route('**/positions.json*',r=>r.fulfill({json:[]}));
  let requests = 0;
  page.on('request',request=>{ if (request.url().endsWith('/bus-stops.json')) requests++; });
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toContainText('Bus stops are off to save data');
  const zoomIn = page.getByRole('button',{name:'Zoom in'});
  // The map opens at zoom 14. Four steps pass the old street-level trigger at 16.
  for (let i=0;i<4;i++) {
    await zoomIn.click();
    await page.waitForTimeout(500);
  }
  await expect(stopHint(page)).toContainText('Bus stops are off to save data');
  expect(requests).toBe(0);
  await stopHint(page).getByRole('button',{name:'Load bus stops'}).click();
  await expect(stopHint(page)).not.toContainText('off to save data',{timeout:10000});
  expect(requests).toBe(1);
});

// A headless browser answers a permission prompt by itself, so these tests stand in for
// the prompt and for the location request it guards.
type Prompt = { answer:(state:PermissionState)=>void; locate:()=>void; refuse:()=>void; asked:number };
const prompt = (page:Page) => ({
  answer:(state:PermissionState)=>page.evaluate(value=>(window as unknown as {prompt:Prompt}).prompt.answer(value),state),
  locate:()=>page.evaluate(()=>(window as unknown as {prompt:Prompt}).prompt.locate()),
  refuse:()=>page.evaluate(()=>(window as unknown as {prompt:Prompt}).prompt.refuse()),
  asked:()=>page.evaluate(()=>(window as unknown as {prompt:Prompt}).prompt.asked),
});
function fakeLocation(page:Page, initial:PermissionState) {
  return page.addInitScript(state=>{
    const status = Object.assign(new EventTarget(),{state});
    const prompt:Prompt = {
      asked:0,
      answer:next=>{ status.state = next; status.dispatchEvent(new Event('change')); },
      locate:()=>{},
      refuse:()=>{},
    };
    (window as unknown as {prompt:Prompt}).prompt = prompt;
    navigator.permissions.query = async()=>status as unknown as PermissionStatus;
    navigator.geolocation.getCurrentPosition = (success,failure)=>{
      prompt.asked++;
      prompt.locate = ()=>success({coords:{longitude:-118.25,latitude:34.05,accuracy:10,altitude:null,altitudeAccuracy:null,heading:null,speed:null,toJSON:()=>({})},timestamp:Date.now(),toJSON:()=>({})});
      prompt.refuse = ()=>failure?.({code:1,message:'denied',PERMISSION_DENIED:1,POSITION_UNAVAILABLE:2,TIMEOUT:3});
    };
  },initial);
}
const blocked = 'Location access is blocked. Allow it in your browser settings.';
const notAllowed = 'Location access was not allowed. Tap My location to ask again.';
const stillWaiting = 'Still waiting for location access. Answer your browser’s prompt, or tap My location to ask again.';

for (const outcome of ['found','blocked','dismissed'] as const) {
  test(`finding the rider shows progress, then the rider is ${outcome}`,async({page})=>{
    await page.route('**/positions.json*',route=>route.fulfill({json:[]}));
    await fakeLocation(page,outcome==='found' ? 'granted' : outcome==='blocked' ? 'denied' : 'prompt');
    await page.goto('/');
    await openMap(page);
    const locate = page.getByRole('button',{name:'My location'});
    const note = page.locator('.map-note');
    await expect(note).toHaveText(outcome==='dismissed' ? 'Allow location access to find you…' : 'Finding your location…');
    await expect(note.locator('.spinner')).toBeVisible();
    await expect(locate).toHaveClass(/locating/);
    await expect(locate).toHaveAttribute('aria-busy','true');
    if (outcome==='found') {
      await prompt(page).locate();
      await expect(locate).toHaveClass(/active/);
      await expect(note).toHaveCount(0);
    } else {
      await prompt(page).refuse();
      // A prompt closed without an answer is not a block: the next tap asks again.
      await expect(note).toHaveText(outcome==='blocked' ? blocked : notAllowed);
      await expect(note.locator('.spinner')).toHaveCount(0);
    }
    await expect(locate).not.toHaveClass(/locating/);
    await expect(locate).toHaveAttribute('aria-busy','false');
    if (outcome!=='dismissed') return;
    await locate.click();
    await expect(note).toHaveText('Allow location access to find you…');
    expect(await prompt(page).asked()).toBe(2);
    await prompt(page).answer('granted');
    await expect(note).toHaveText('Finding your location…');
    await prompt(page).locate();
    await expect(locate).toHaveClass(/active/);
    await expect(note).toHaveCount(0);
  });
}

test('an unanswered location prompt stops the search after 15 seconds, and allowing it later still finds the rider',async({page})=>{
  await page.route('**/positions.json*',route=>route.fulfill({json:[]}));
  await fakeLocation(page,'prompt');
  await page.clock.install();
  await page.goto('/');
  await openMap(page);
  const locate = page.getByRole('button',{name:'My location'});
  const note = page.locator('.map-note');
  await expect(note).toHaveText('Allow location access to find you…');
  await expect(locate).toHaveAttribute('aria-busy','true');
  await page.clock.runFor(10000);
  await expect(note).toHaveText('Allow location access to find you…');
  await page.clock.runFor(6000);
  // The prompt is still open in the browser. The map stops saying it is searching.
  await expect(note).toHaveText(stillWaiting);
  await expect(note.locator('.spinner')).toHaveCount(0);
  await expect(locate).not.toHaveClass(/locating/);
  await expect(locate).toHaveAttribute('aria-busy','false');

  await prompt(page).answer('granted');
  await expect(note).toHaveText('Finding your location…');
  await expect(locate).toHaveAttribute('aria-busy','true');
  await prompt(page).locate();
  await expect(locate).toHaveClass(/active/);
  await expect(note).toHaveCount(0);
  await expect(locate).toHaveAttribute('aria-busy','false');
});

test('a location prompt answered in time never reports that it is still waiting',async({page})=>{
  await page.route('**/positions.json*',route=>route.fulfill({json:[]}));
  await fakeLocation(page,'prompt');
  await page.clock.install();
  await page.goto('/');
  await openMap(page);
  const note = page.locator('.map-note');
  await expect(note).toHaveText('Allow location access to find you…');
  await page.clock.runFor(5000);
  await prompt(page).answer('granted');
  await expect(note).toHaveText('Finding your location…');
  // The browser's own limit covers the search from here.
  await page.clock.runFor(20000);
  await expect(note).toHaveText('Finding your location…');
  await prompt(page).locate();
  await expect(note).toHaveCount(0);
});

for (const width of [390,1440]) {
  test('hero pauses when scrolled away or behind the map at '+width,async({page})=>{
    await page.addInitScript(()=>{
      const request = window.requestAnimationFrame.bind(window);
      (window as unknown as {frames:number}).frames = 0;
      window.requestAnimationFrame = callback=>{ (window as unknown as {frames:number}).frames++; return request(callback); };
    });
    await page.setViewportSize({width,height:844});
    await page.goto('/',{waitUntil:'networkidle'});
    const frames = async(ms:number)=>{
      const before = await page.evaluate(()=>(window as unknown as {frames:number}).frames);
      await page.waitForTimeout(ms);
      return await page.evaluate(()=>(window as unknown as {frames:number}).frames)-before;
    };
    // Each vehicle rides on one script-driven animation. The entrance fades are CSS.
    const rides = ()=>page.locator('.art .vehicle').evaluateAll(nodes=>nodes.map(node=>
      node.getAnimations().find(animation=>!(animation instanceof CSSAnimation))!.playState));

    // Hold the carousel still to measure the hero alone.
    await page.locator(".shortcuts").hover();
    expect(await frames(500)).toBe(0);
    await page.mouse.move(0,0);
    expect(new Set(await rides())).toEqual(new Set(['running']));

    // The footer is shorter than the screen, so the map preview stays in view at the
    // end of the page. Extra room below scrolls the hero and the preview fully away.
    await page.evaluate(()=>{
      const room = document.createElement('div');
      room.style.height = '3000px';
      document.body.append(room);
      scrollTo(0,document.documentElement.scrollHeight);
    });
    await expect.poll(async()=>new Set(await rides())).toEqual(new Set(['paused']));
    expect(await frames(500)).toBe(0);

    await page.evaluate(()=>scrollTo(0,0));
    await expect.poll(async()=>new Set(await rides())).toEqual(new Set(['running']));
    await page.locator('.shortcuts').hover();
    expect(await frames(500)).toBe(0);
    await page.mouse.move(0,0);

    await openMap(page);
    await expect(page.locator('dialog.full')).toBeVisible();
    await expect.poll(async()=>new Set(await rides())).toEqual(new Set(['paused']));
    await page.waitForTimeout(400);

    await page.getByRole('button',{name:'Close map'}).click();
    await expect(page.locator('dialog.full')).toHaveCount(0);
    // On a phone the button that opened the map sits below the search bar.
    await page.evaluate(()=>scrollTo(0,0));
    await expect.poll(async()=>new Set(await rides())).toEqual(new Set(['running']));
  });
}

test('opening, filtering and closing the map logs no warnings or errors',async({page})=>{
  const logged:string[] = [];
  page.on('console',message=>{ if (['warning','error'].includes(message.type())) logged.push(message.text()); });
  page.on('pageerror',error=>logged.push(error.message));
  // A build configured for snapshots asks for positions, which the preview server does not have.
  await page.route('**/positions.json*',route=>route.fulfill({json:[]}));
  await page.goto('/');
  await openMap(page);
  await expect(stopHint(page)).toContainText('Bus stops and rail stations',{timeout:10000});
  await expect(page).toHaveURL(/#map$/);
  const filter = page.getByRole('button',{name:'Route filters'});
  await filter.click();
  await page.getByRole('button',{name:'Only A Line'}).click();
  await expect(page).toHaveURL(/#map=A$/);
  await page.getByRole('button',{name:'Close map'}).click();
  await expect(page.locator('dialog.full')).toHaveCount(0);
  await expect(page).not.toHaveURL(/#map/);
  expect(logged).toEqual([]);
});
