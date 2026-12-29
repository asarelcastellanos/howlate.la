import {trainCaption} from '../src/trainLabels';
import {advance,matchTrack} from '../src/motion';
import type {Vehicle} from '../src/live';
import {test,expect} from '@playwright/test';
import {badgeColor,badgeInk} from '../src/badge';
import routes from '../src/routes.json' with {type:'json'};

test('badge lettering has AA contrast on every route',()=>{
  function luminance(color:string) {
    const [r,g,b]=color.slice(1).match(/../g)!.map(hex=>{
      const c=parseInt(hex,16)/255;
      return c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
    });
    return .2126*r+.7152*g+.0722*b;
  }
  for (const route of routes) {
    const ink=luminance(badgeInk(route.line));
    const background=luminance(badgeColor(route.color));
    const ratio=(Math.max(ink,background)+.05)/(Math.min(ink,background)+.05);
    expect(ratio,route.line).toBeGreaterThanOrEqual(4.5);
  }
});

test('captions follow the ordered track around a bend and stop at the platform',()=>{
  const pico=[-118.266118,34.040735];
  const start=[pico[0]-.003,pico[1]-.002];
  const path=[start,[pico[0],start[1]],pico,[pico[0],pico[1]+.003]];
  const motion=advance(matchTrack([path],start)!,1000,1000)!;
  const train:Vehicle={id:'1',line:'E',color:'#FDB913',rail:true,direction:0,time:1000,point:start,motion};
  expect(trainCaption(train,Infinity)).toBe('Next: Pico, 0.3 mi');
  expect(trainCaption({...train,direction:undefined},Infinity)).toBeUndefined();
  expect(trainCaption({...train,rail:false},Infinity)).toBeUndefined();
  train.motion=advance(matchTrack([path],pico)!,2000,2000)!;
  expect(trainCaption(train,Infinity)).toBe('At Pico');
  // Backing up says nothing about the next stop.
  const ahead=advance(matchTrack([path],[pico[0]-.0005,start[1]])!,1000,1000)!;
  train.motion=advance(matchTrack([path],start)!,11000,11000,ahead)!;
  expect(trainCaption(train,Infinity)).toBeUndefined();
  train.motion=advance(matchTrack([path],path[3])!,3000,3000)!;
  expect(trainCaption(train,Infinity)).toBeUndefined();
});

test('a transfer label opens its station from either badge',async({page})=>{
  await page.route('**/positions.json*',r=>r.fulfill({json:[]}));
  // Without street names the label always sits right above its station.
  await page.route(/tiles\.openfreemap\.org/,r=>r.abort());
  await page.goto('/#map=A;v=-118.266118,34.040735,19,0,0,0');
  const map=page.getByRole('region',{name:'Map',exact:true});
  await expect(map).toBeVisible();
  const {width,height}=(await map.boundingBox())!;
  for (const x of [-29,-9]) {
    await expect(async()=>{
      await map.click({position:{x:width/2+x,y:height/2-28}});
      await expect(page.locator('.map-detail')).toContainText('Pico Station',{timeout:500});
    }).toPass({timeout:8000});
    await page.keyboard.press('Escape');
    await expect(page.locator('.map-detail')).toHaveCount(0);
  }
});
