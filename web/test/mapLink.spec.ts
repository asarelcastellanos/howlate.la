import {test,expect} from '@playwright/test';
import {readView,shareHash} from '../src/mapLink';

const now=1798482000000;
const lines=new Set(['A','20']);
const camera={center:[-118.25,34.05] as [number,number],zoom:15,pitch:56,bearing:-18,level:'Surface' as const,behind:true};
test('share links preserve line selection, camera and trip',()=>{
  const view={...camera,follow:{line:'20',trip:'123-DEC26',time:now}};
  const hash=shareHash(lines,['A','20','B'],view);
  expect(hash).toMatch(/^#map=!B;v=/);
  expect(readView(hash,lines,now)).toEqual(view);
  expect(shareHash(new Set(),['A'],camera)).toMatch(/^#map=none;v=/);
  expect(shareHash(lines,[...lines],camera)).toMatch(/^#map;v=/);
});

test('reject invalid camera values and ignore malformed or hidden trips',()=>{
  for(const value of ['','0,0,12,0,0,0','-118,34,22,0,0,0','-118,34,12,66,0,0',
    '-118,34,12,0,181,0','-118,34,12,0,0,4','-118,34,NaN,0,0,0','-118,34,,0,0,0']) {
    expect(readView('#map;v='+value,lines,now)).toBeUndefined();
  }
  for(const value of ['A,%ZZ,1798482000,1','B,123,1798482000,1','A,123,9999999999,0']) {
    expect(readView('#map;v=-118,34,14,0,0,0;t='+value,lines,now)?.follow).toBeUndefined();
  }
});

test('legacy map links still open their filters',async({page})=>{
  await page.goto('/#map');
  await page.reload();
  await expect(page.locator('.bottom-bar')).toBeVisible();
  await expect(page.locator('.active-filter-summary')).toHaveCount(0);
  for (const [hash,label] of [['#map=A,B','2 of 114 lines'],['#map=none','No lines'],['#map=!A','113 of 114 lines']]) {
    await page.goto('/'+hash);
    await page.reload();
    await expect(page.locator('.active-filter-summary')).toHaveText(label);
  }
});

test('a shared view opens its level and offers manual copying without the clipboard',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'share',{value:undefined});
    Object.defineProperty(navigator,'clipboard',{value:undefined});
  });
  await page.goto('/?place=hill#map=20;v=-118.25,34.05,15,56,-18,1');
  await page.getByRole('button',{name:/^Layers/}).click();
  await expect(page.getByRole('radio',{name:'Surface'})).toHaveAttribute('aria-checked','true');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Toggle 3D view')).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('Share map').click();
  await expect(page.getByLabel('Copy map link')).toHaveValue(/\/#map=20;v=-118.250000,34.050000,15.000,56.00,-18.00,1$/);
  await expect(page.getByLabel('Copy map link')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.full')).toBeVisible();
});

test('a shared trip follows its new feed number and rejects a reused one',async({page})=>{
  test.skip(!process.env.VITE_POSITIONS_URL);
  const stamp=Math.floor(Date.now()/1000);
  await page.route('**/positions.json*',r=>r.fulfill({json:[[77,'20',stamp,-118.2482,34.04289,1,'abc']]}));
  const link='/#map=20;v=-118.2482,34.04289,15,0,0,0;t=20,';
  await page.goto(link+'abc,'+stamp+',0');
  await expect(page.locator('.follow-pill')).toHaveText('Following');
  await page.goto('/');
  await page.goto(link+'gone,'+stamp+',0');
  await page.reload();
  await expect(page.locator('.map-notice')).toContainText('finished or stopped reporting');
  await expect(page.locator('.follow-pill')).toHaveCount(0);
});

test('only a nearby location rounds the shared camera center',()=>{
  const center:[number,number]=[-118.385628,34.061234];
  for(const distance of [undefined,149,151]) {
    const hash=shareHash(lines,[...lines],{...camera,center},distance);
    expect(readView(hash,lines,now)?.center).toEqual(distance===149 ? [-118.386,34.061] : center);
  }
});
