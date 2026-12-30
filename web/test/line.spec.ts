import { shares } from "../src/routes/routes/report";
import { test, expect, type Page } from '@playwright/test';

const score={ontime:60,pct5:15,med:30,p90:450};
const stops=['First','Second','Third'].map((name,i)=>({
  name,id:['3033','3120','104705'][i],lat:34,lon:-118+i*.004,n:700,all:{...score,ontime:60+i},
  cells:[{d:'wk-am',n:200,med:40,p90:500,pct5:19}]
}));
async function mock(page:Page,mode='normal'){
  const directions=[0,1].map(id=>({
    id,to:'Terminal',n:mode==='thin'?20:2100,sched:2300,all:{...score,est:110},
    profile:[8,9,32].map(h=>({...score,h,n:700,ontime:40+h})),
    stops:mode==='extra'?[stops[2],stops[0],{...stops[1],id:'old'}]:stops
  }));
  let fail=mode==='fail';
  await page.route('https://data.howlate.la/**',route=>{
    if(fail){fail=false;return route.fulfill({status:503})}
    if(route.request().url().endsWith('network.json'))return route.fulfill({json:{bus:{all:score}}});
    return route.fulfill({json:route.request().url().endsWith('current.json')?{prefix:'snapshot/'}:
      {first_day:'2025-01-01',last_day:'2025-03-01',directions}});
  });
  await page.goto('/routes/720');
}
test('direction, stop and time survive history and reload',async({page})=>{
  await mock(page);
  await expect(page.locator('.intro h2')).toBeVisible();
  const controls=page.locator('main select');
  await controls.nth(0).selectOption('1');
  await controls.nth(1).selectOption('3120');
  await page.getByText('Check when you ride').click();
  await controls.nth(2).selectOption('wk-am');
  await expect(page.getByText(/19% ran over 5 minutes late/)).toBeVisible();
  await page.reload();
  await expect(controls.nth(2)).toHaveValue('wk-am');
  await page.goBack();
  await expect(controls.nth(0)).toHaveValue('0');
  await page.goForward();
  await expect(controls.nth(0)).toHaveValue('1');
  await expect(controls.nth(2)).toHaveValue('wk-am');
});
test('choosing an hour keeps the stop and adds no history',async({page})=>{
  await mock(page);
  await page.getByLabel('Stop',{exact:true}).selectOption('3120');
  await page.getByLabel('Day',{exact:true}).selectOption('1');
  await expect(page.getByLabel('Hour',{exact:true})).toBeHidden();
  await expect(page).toHaveURL(/day=1/);
  await expect(page).not.toHaveURL(/hour=/);
  await page.getByText('Check one hour').click();
  await page.getByLabel('Day',{exact:true}).selectOption('0');
  const entries=await page.evaluate(()=>history.length);
  await page.getByLabel('Hour',{exact:true}).selectOption('9');
  await expect(page).toHaveURL(/hour=9/);
  await expect(page).toHaveURL(/stop=3120/);
  expect(await page.evaluate(()=>history.length)).toBe(entries);
});
test('share a stop and export its preview',async({page,context})=>{
  await context.grantPermissions(['clipboard-write','clipboard-read']);
  await mock(page);
  await page.getByLabel('Stop',{exact:true}).selectOption('3120');
  await expect(page.locator('main select').nth(1)).toHaveValue('3120');
  await page.getByText('Check when you ride').click();
  await page.getByText('Share this stop',{exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByText('Save image').click();
  const stream=await (await download).createReadStream();
  const chunks=[];
  for await(const chunk of stream) chunks.push(chunk);
  const png=Buffer.concat(chunks);
  expect(png.subarray(1,4).toString()).toBe('PNG');
  expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([1200,1500]);
  await page.getByText('Story',{exact:true}).click();
  await expect(page.locator('dialog img')).toHaveJSProperty('naturalWidth',1080);
  await expect(page.locator('dialog img')).toHaveJSProperty('naturalHeight',1920);
  await page.getByText('Copy link').click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  await page.goto(await page.evaluate(()=>navigator.clipboard.readText()));
  await expect(page.locator('main select').nth(1)).toHaveValue('3120');
});
test('retry after a failed request',async({page})=>{
  await mock(page,'fail');
  await page.getByRole('button',{name:'Try again'}).click();
  await expect(page.getByText('How we count')).toBeVisible();
});
test('thin data has no share action',async({page})=>{
  await mock(page,'thin');
  await expect(page.getByText(/Too little data/)).toBeVisible();
  await expect(page.getByRole('button',{name:/Share/})).toHaveCount(0);
});
test('timetable order separates retired stops',async({page})=>{
  await mock(page,'extra');
  await page.getByText('Compare stops').click();
  await expect(page.locator('table.track button').first()).toContainText('First');
  await expect(page.locator('table.track button')).toHaveCount(2);
  await expect(page.locator('caption').filter({hasText:'Outside the current timetable'})).toBeVisible();
});
test('daylight rankings and keyboard hour changes',async({page})=>{
  await mock(page);
  await page.getByText('Check one hour').click();
  await expect(page.getByText(/Across all Metro buses/)).toBeVisible();
  await page.locator('.rank').first().click();
  await expect(page).toHaveURL(/hour=32/);
  await page.getByLabel('Hour',{exact:true}).selectOption('9');
  await expect(page).toHaveURL(/hour=33/);
  await expect(page.getByText(/No timed arrivals at this hour/)).toBeVisible();
});

test('whole percentages always total 100',()=>{
  for(let n=0;n<=1000;n++){
    const parts=shares({...score,ontime:n/10,pct5:Math.floor((1000-n)/2)/10});
    expect(parts.reduce((sum,v)=>sum+v,0)).toBe(100);
    expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
  }
  expect(shares({...score,ontime:56.5,pct5:18.2})).toEqual([25,57,18]);
});
test('native sharing sends just the prepared image',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'canShare',{value:()=>true});
    Object.defineProperty(navigator,'share',{value:async(data:ShareData)=>{
      document.body.dataset.payload=Object.keys(data).join(',')+' '+data.files?.[0].type;
    }});
  });
  await mock(page);
  await page.getByText('Share this line',{exact:true}).click();
  await page.getByRole('button',{name:'Share',exact:true}).click();
  await expect(page.locator('body')).toHaveAttribute('data-payload','files image/png');
});
