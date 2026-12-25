import { test, expect } from '@playwright/test';

for (const width of [375,1280]) {
  test('inspect downtown stops and vehicles at '+width,async({page})=>{
    test.skip(!process.env.VITE_POSITIONS_URL);
    await page.setViewportSize({width,height:850});
    const now = Math.floor(Date.now()/1000);
    const json=[[1,'805',now,-118.251259,34.049316,1],[2,'20',now,-118.2482,34.04289,1]];
    await page.route('**/positions.json*',r=>r.fulfill({json}));
    await page.goto('/');
    await expect(page.getByLabel('Downtown bus stops')).toHaveCount(0);
    await expect(page.locator('.city circle[role=button]')).toHaveCount(7);
    await page.getByRole('button',{name:'Pico Station'}).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('.map-detail')).toContainText('Street level');
    await page.keyboard.press('Escape');
    await expect(page.locator('.bus-stop')).toHaveCount(0);
    await page.getByText('Open full map').click();
    await expect(page.locator('dialog [role=status]')).toBeEmpty({timeout:15000});
    await expect(page.locator('.map-detail')).toHaveCount(0);
    await page.getByRole('button',{name:'Downtown LA',exact:true}).click();
    await expect(page.locator('.full .stop-hint')).toContainText('Bus stops');
    const canvas=page.locator('canvas.maplibregl-canvas');
    const box=await canvas.boundingBox();
    const scale=512*2**14;
    const mercator=(lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
    const position={
      x:box!.width/2+(-118.251259+118.25)*scale/360,
      y:box!.height/2+(mercator(34.05)-mercator(34.049316))*scale
    };
    await expect(async()=>{
      await canvas.click({position});
      await expect(page.locator('.map-detail')).toContainText('Wilshire / La Cienega',{timeout:500});
    }).toPass({timeout:5000});
    await canvas.click({position});
    await expect(page.locator('.map-detail')).toContainText('Pershing Square Station');
    await page.keyboard.press('Escape');
    await expect(page.locator('.map-detail')).toHaveCount(0);
    const busPos={
      x:box!.width/2+(-118.2482+118.25)*scale/360,
      y:box!.height/2+(mercator(34.05)-mercator(34.04289))*scale
    };
    await canvas.click({position:busPos});
    await expect(page.locator('.map-detail')).toContainText('Bus 20');
    await expect(page.locator('.map-detail')).toContainText('Wilshire Blvd');
    await expect(page.locator('.map-detail')).toContainText('Road service');
    await page.keyboard.press('Escape');
    await canvas.click({position:{
      x:box!.width/2+(-118.248203+118.25)*scale/360,
      y:box!.height/2+(mercator(34.05)-mercator(34.046606))*scale
    }});
    await expect(page.locator('.map-detail')).toContainText('5th / Main');
    await expect(page.locator('.map-detail')).toContainText('Bus stop');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.city')).toBeVisible();
  });
}

test('opposite D Line directions have distinct headings and terminals',async()=>{
  const { advance,matchTrack,heading }=await import('../src/motion');
  const { vehicleInfo }=await import('../src/details');
  const {default:{tracks}}=await import('../src/tracks.json',{with:{type:'json'}});
  const point=[-118.251259,34.049316];
  const directions=([0,1] as const).map(direction=>{
    const motion=advance(matchTrack([tracks.D[direction]],point)!,1000,1000)!;
    const info=vehicleInfo({id:'1',line:'D',rail:true,direction,point,color:'',time:1000,motion});
    return {info,angle:heading(motion,1000)};
  });
  expect(directions[0].info.description).toContain('Union Station');
  expect(directions[1].info.description).toContain('Wilshire / La Cienega');
  expect(Math.abs(directions[0].angle-directions[1].angle)).toBeGreaterThan(140);
  expect(Math.abs(directions[0].angle-directions[1].angle)).toBeLessThan(220);
});

test('consistent descriptions across every bus and rail route',async()=>{
  const {stopInfo,vehicleInfo}=await import('../src/details');
  const {advance,matchTrack}=await import('../src/motion');
  const {default:allRoutes}=await import('../src/routes.json',{with:{type:'json'}});
  const pico={name:'Pico',point:[-118.266118,34.040735],rail:true,lines:['A','E']};
  expect(stopInfo(pico).level).toBe('Street level');
  expect(stopInfo({...pico,point:[-118.2515307,34.05472448]}).level).toBe('Underground');
  expect(stopInfo({...pico,point:[-118.27,34.02]}).level).toBe('Level unverified');
  const motion=advance(matchTrack([[pico.point,[-118.266,34.041]]],pico.point)!,1000,1000)!;
  const v={id:'1',line:'A',rail:true,point:pico.point,color:'',time:1000,motion};
  expect(vehicleInfo({...v,direction:0}).description).toContain('Toward Pomona / APU');
  expect(vehicleInfo(v).description).toBe('Direction unavailable');
  for (const r of allRoutes) {
    for (const direction of [0,1] as const) {
      const info = vehicleInfo({id:'1',line:r.line,rail:r.rail,direction,point:pico.point,color:r.color,time:1000,motion});
      expect(info.description).toMatch(/bound · .+/);
    }
  }
});
