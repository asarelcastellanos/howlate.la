import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import type { Tracks } from '../src/infrastructure';

for (const width of [375,1280]) {
  test('inspect downtown stops and vehicles at '+width,async({context,page})=>{
    test.skip(!process.env.VITE_POSITIONS_URL);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({latitude:34.05,longitude:-118.25});
    await page.setViewportSize({width,height:850});
    const now = Math.floor(Date.now()/1000);
    const json=[[1,'805',now,-118.251259,34.049316,1],[2,'20',now,-118.2482,34.04289,1]];
    await page.route('**/positions.json*',r=>r.fulfill({json}));
    await page.goto('/');
    await expect(page.locator('.city')).toBeVisible();
    await expect(page.locator('[data-city-bus]')).toHaveCount(2);
    await page.getByText('Open full map').click();
    await expect(page.locator('dialog [role=status]')).toBeEmpty({timeout:15000});
    await expect(page.locator('.map-detail')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Downtown LA',exact:true})).toHaveCount(0);
    await expect(page.getByRole('button',{name:'My location'})).toHaveClass(/active/);
    await expect(page.locator('.map')).toHaveAttribute('data-bus-stops','loaded',{timeout:10000});
    await page.waitForTimeout(850);
    const canvas=page.locator('canvas.maplibregl-canvas');
    const box=(await canvas.boundingBox())!;
    const mercator=(lat:number)=>Math.asinh(Math.tan(lat*Math.PI/180))/(2*Math.PI);
    const project=(lon:number,lat:number,cLon:number,cLat:number,zoom:number)=>{
      const scale=512*2**zoom;
      return {
        x:box.width/2+(lon-cLon)*scale/360,
        y:box.height/2+(mercator(cLat)-mercator(lat))*scale
      };
    };
    async function checkCamera() {
      const toggle=page.getByLabel('Toggle 3D view');
      await toggle.click();
      const camera=page.getByRole('group',{name:'Vehicle camera'});
      await expect(camera.getByText('Side')).toHaveAttribute('aria-pressed','true');
      await page.waitForTimeout(850);
      await camera.getByText('Behind').click();
      await expect(camera.getByText('Behind')).toHaveAttribute('aria-pressed','true');
      await page.waitForTimeout(550);
      await expect(page.locator('.follow-pill')).toHaveText('3D follow');
      await toggle.click();
      await expect(camera).toHaveCount(0);
      await expect(page.locator('.follow-pill')).toHaveText('Following');
      await page.waitForTimeout(550);
    }
    const dLinePos=project(-118.251259,34.049316,-118.25,34.05,14.5);
    await expect(async()=>{
      await canvas.click({position:dLinePos});
      await expect(page.locator('.map-detail')).toContainText('Wilshire / La Cienega',{timeout:600});
    }).toPass({timeout:6000});
    await expect(page.locator('.follow-pill')).toHaveText('Following');
    // Wait for follow easeTo to center on the D Line train, then click its visible center to reveal Pershing Square underneath and stop following.
    await page.waitForTimeout(550);
    await checkCamera();
    const sheetBox = width <= 800 ? await page.locator('.ride-panel').boundingBox() : null;
    const trainY = sheetBox ? (56 + (box.height - Math.round(sheetBox.height + 12))) / 2 : box.height / 2;
    await canvas.click({position:{x:box.width/2,y:trainY}});
    await expect(page.locator('.map-detail')).toContainText('Pershing Square Station');
    await expect(page.locator('.follow-pill')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.locator('.map-detail')).toHaveCount(0);
    // Click Bus 20 relative to the centered D Line coordinate, verify Following, then click away to stop following.
    const busPos=project(-118.2482,34.04289,-118.251259,34.049316,14.5);
    // Returning from 3D repopulates the visible vehicle source asynchronously.
    await expect(async()=>{
      await canvas.click({position:busPos});
      await expect(page.locator('.map-detail')).toContainText('Bus 20',{timeout:600});
    }).toPass({timeout:5000});
    await expect(page.locator('.map-detail')).toContainText('Wilshire Blvd');
    await expect(page.locator('.map-detail')).not.toContainText('Road service');
    await expect(page.locator('.follow-pill')).toHaveText('Following');
    await page.waitForTimeout(550);
    await checkCamera();
    // Click away in open space (top-right corner away from controls) to stop following and close card.
    await canvas.click({position:{x:box.width-80,y:150}});
    await expect(page.locator('.map-detail')).toHaveCount(0);
    await expect(page.locator('.follow-pill')).toHaveCount(0);
    // Click 5th / Main stop relative to Bus 20 center.
    const stopPos=project(-118.248203,34.046606,-118.2482,34.04289,14.5);
    await expect(async()=>{
      await canvas.click({position:stopPos});
      await expect(page.locator('.map-detail')).toContainText('5th / Main',{timeout:600});
    }).toPass({timeout:4000});
    await expect(page.locator('.map-detail')).toContainText('Bus stop');
    await expect(page.locator('.map-detail')).not.toContainText('Road service');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.locator('.city')).toBeVisible();
  });
}

test('opposite D Line directions have distinct headings and terminals',async()=>{
  const { advance,matchTrack,heading }=await import('../src/motion');
  const { vehicleInfo }=await import('../src/details');
  const {unpackNetwork}=await import('../src/network');
  const {default:network}=await import('../static/network.json',{with:{type:'json'}});
  const {default:{directions:pathDirections}}=await import('../src/mapData.json',{with:{type:'json'}});
  const line=unpackNetwork(network).features.find(f=>f.properties.line==='D')!;
  const point=[-118.251259,34.049316];
  const directions=([0,1] as const).map(direction=>{
    const motion=advance(matchTrack(line.geometry.coordinates.filter((_,i)=>pathDirections.D[i]===direction),point)!,1000,1000)!;
    const info=vehicleInfo({id:'1',line:'D',rail:true,direction,point,color:'',time:1000,motion});
    return {info,angle:heading(motion,1000)};
  });
  expect(directions[0].info.description).toContain('Union Station');
  expect(directions[1].info.description).toContain('Wilshire / La Cienega');
  expect(Math.abs(directions[0].angle-directions[1].angle)).toBeGreaterThan(140);
  expect(Math.abs(directions[0].angle-directions[1].angle)).toBeLessThan(220);
});

test('consistent descriptions across every bus and rail route',async()=>{
  const {stopInfo,vehicleInfo,formatCorridor}=await import('../src/details');
  const {advance,matchTrack}=await import('../src/motion');
  const {default:allRoutes}=await import('../src/routes.json',{with:{type:'json'}});
  const pico={name:'Pico',point:[-118.266118,34.040735],rail:true,lines:['A','E']};
  expect(stopInfo({name:'5th / Main',point:[-118.248,34.046],rail:false,lines:['20']}).level).toBe('');
  const motion=advance(matchTrack([[pico.point,[-118.266,34.041]]],pico.point)!,1000,1000)!;
  const v={id:'1',line:'A',rail:true,point:pico.point,color:'',time:1000,motion};
  expect(vehicleInfo({...v,line:'20',rail:false,direction:0}).level).toBe('');
  expect(vehicleInfo({...v,direction:0}).description).toContain('Toward Pomona / APU');
  expect(vehicleInfo({...v,line:'C',direction:0}).description).toContain('Toward LAX / Aviation');
  expect(vehicleInfo(v).description).toBe('Direction unavailable');
  expect(vehicleInfo({...v,line:'G',rail:false,direction:0}).name).toBe('G Line');
  expect(vehicleInfo({...v,line:'J',rail:false,direction:0}).name).toBe('J Line');
  expect(vehicleInfo({...v,line:'720',rail:false,direction:0}).name).toBe('Bus 720');
  expect(formatCorridor('720')).toContain('Blvd');
  for (const r of allRoutes) {
    for (const direction of [0,1] as const) {
      const info = vehicleInfo({id:'1',line:r.line,rail:r.rail,direction,point:pico.point,color:r.color,time:1000,motion});
      expect(info.description).toMatch(/bound · .+/);
    }
  }
});

test('every station and train on mapped track has a level, and none is guessed',async()=>{
  const {stopInfo,vehicleInfo,railSections}=await import('../src/details');
  const {advance,matchTrack}=await import('../src/motion');
  const {default:stations}=await import('../src/stations.json',{with:{type:'json'}});
  const tracks:Tracks=JSON.parse(readFileSync(new URL('../static/rail-tracks.json',import.meta.url),'utf8'));
  const sectionAt=railSections(tracks);
  const levels=new Map(stations.map(s=>[s.name,stopInfo(s,sectionAt).level]));
  const other=[...levels].filter(([,level])=>level!=='Underground' && level!=='Above ground');
  expect(other).toEqual([['Union Station','A above ground · B, D underground']]);
  for (const name of ['Universal / Studio City','Soto','Memorial Park','Leimert Park','Grand Ave Arts / Bunker Hill']) {
    expect(levels.get(name+' Station')).toBe('Underground');
  }
  for (const name of ['Pico','Chinatown','Avalon','Mariposa','Culver City']) {
    expect(levels.get(name+' Station')).toBe('Above ground');
  }
  const train=(line:string,point:number[])=>({id:'1',line,rail:true,point,color:'',time:1000,
    motion:advance(matchTrack([[point,[point[0]+.00001,point[1]]]],point)!,1000,1000)!});
  const track=(line:string,kind:string)=>tracks.features.find(f=>f.properties.lines===line && f.properties.kind===kind)!.geometry.coordinates[0];
  expect(vehicleInfo(train('C',track('C','track')),1000,sectionAt).level).toBe('Above ground');
  expect(vehicleInfo(train('B',track('B','tunnel')),1000,sectionAt).level).toBe('Underground');
  // No track data yet, or a train away from any mapped track.
  expect(vehicleInfo(train('C',track('C','track')),1000).level).toBe('');
  expect(vehicleInfo(train('C',[-118.5,34.3]),1000,sectionAt).level).toBe('');
  expect(stopInfo(stations.find(s=>s.name==='Pico Station')!).level).toBe('');
});

test('a carriage crossing a portal is masked at the tunnel mouth',async()=>{
  const {railSections,tunnelMask}=await import('../src/details');
  const run=(kind:'track'|'tunnel',from:number,to:number)=>({type:'Feature' as const,properties:{lines:'A',kind},
    geometry:{type:'LineString' as const,coordinates:[[-118.2,from],[-118.2,to]]}});
  // Street track to the south, a tunnel to the north, and the mouth between them.
  const sectionAt=railSections({type:'FeatureCollection',features:[run('track',34,34.001),run('tunnel',34.001,34.002)]});
  const mask=(lat:number,heading=0)=>tunnelMask(sectionAt,'A',[-118.2,lat],heading,1);
  expect(mask(34.0005)).toEqual([0,-1]);
  expect(mask(34.0015)).toEqual([0,1]);
  // Three metres short of the mouth, so everything ahead of 3 m along the carriage is inside.
  const [sign,offset]=mask(34.001-3/110930);
  expect(sign).toBe(1);
  expect(offset).toBeCloseTo(-3,0);
  expect(mask(34.001-3/110930,180)[0]).toBe(-1);
  expect(tunnelMask(undefined,'A',[-118.2,34.0015],0,1)).toEqual([0,-1]);
});
