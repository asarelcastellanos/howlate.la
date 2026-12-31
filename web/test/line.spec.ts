import routes from '../src/routes.json' with {type:'json'};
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
    stops:mode==='many'?Array.from({length:12},(_,i)=>({...stops[0],id:'s'+i,name:'Stop '+i})):mode==='extra'?[stops[2],stops[0],{...stops[1],id:'old'}]:stops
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
const trigger=(page:Page,label:string)=>page.getByRole('button',{name:new RegExp('^'+label+',')});
async function pick(page:Page,label:string,name:string){
  await trigger(page,label).click();
  await page.getByRole('option',{name,exact:true}).click();
}
test('direction, stop and time survive history and reload',async({page})=>{
  await mock(page);
  await expect(page.locator('.intro h2')).toBeVisible();
  const directions=page.getByRole('radiogroup',{name:'Direction'}).getByRole('radio');
  await directions.nth(1).click();
  await pick(page,'Stop','Second');
  await page.getByText('Check when you ride').click();
  await pick(page,'When','Weekdays, 6 to 9 am');
  await expect(page.getByText(/19% ran over 5 minutes late/)).toBeVisible();
  await page.reload();
  await expect(trigger(page,'When')).toContainText('Weekdays, 6 to 9 am');
  await page.goBack();
  await expect(directions.nth(0)).toBeChecked();
  await page.goForward();
  await expect(directions.nth(1)).toBeChecked();
  await expect(trigger(page,'When')).toContainText('Weekdays, 6 to 9 am');
});
test('choosing an hour keeps the stop and adds no history',async({page})=>{
  await mock(page);
  await pick(page,'Stop','Second');
  await page.getByRole('radio',{name:'Tuesday'}).click();
  await expect(trigger(page,'Hour')).toBeHidden();
  await expect(page).toHaveURL(/day=1/);
  await expect(page).not.toHaveURL(/hour=/);
  await page.getByText('Check one hour').click();
  await page.getByRole('radio',{name:'Monday'}).click();
  const entries=await page.evaluate(()=>history.length);
  await pick(page,'Hour','9 am');
  await expect(page).toHaveURL(/hour=9/);
  await expect(page).toHaveURL(/stop=3120/);
  expect(await page.evaluate(()=>history.length)).toBe(entries);
});
test('share a stop and export its preview',async({page,context})=>{
  await context.grantPermissions(['clipboard-write','clipboard-read']);
  await mock(page);
  await pick(page,'Stop','Second');
  await expect(trigger(page,'Stop')).toContainText('Second');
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
  await expect(page.getByRole('button',{name:'Copied',exact:true})).toBeVisible();
  await page.goto(await page.evaluate(()=>navigator.clipboard.readText()));
  await expect(trigger(page,'Stop')).toContainText('Second');
});
test('retry after a failed request',async({page})=>{
  await mock(page,'fail');
  await page.getByRole('button',{name:'Try again'}).click();
  await expect(page.getByText('How we count')).toBeVisible();
});
test('thin data has no share action',async({page})=>{
  await mock(page,'thin');
  await expect(page.getByRole('heading',{name:/Too little data/})).toBeVisible();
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
  await pick(page,'Hour','9 am');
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

test('search, keyboard selection and dismissal preserve focus',async({page})=>{
  await mock(page);
  const stop=trigger(page,'Stop');
  await stop.press('Enter');
  const search=page.getByRole('combobox');
  await search.fill('sec');
  await search.press('Enter');
  await expect(stop).toContainText('Second');
  await expect(stop).toBeFocused();
  await stop.press('End');
  await search.press('Home');
  await search.press('ArrowDown');
  await search.press('Escape');
  await expect(stop).toBeFocused();
  await expect(stop).toHaveAttribute('aria-expanded','false');
  await stop.click();
  await page.locator('h1').click();
  await expect(search).toBeHidden();
});

test('line and About controls have room for keyboard focus',async({page})=>{
  await mock(page);
  await expect(trigger(page,'Stop')).toBeVisible();
  for(const path of ['/routes/720','/about']){
    if(path==='/about')await page.goto(path);
    await page.locator('details').evaluateAll(ds=>ds.forEach(d=>d.setAttribute("open","")));
    await page.keyboard.press('Tab');
    for(const width of [320,390,768,1440]){
      await page.setViewportSize({width,height:844});
      const failures=await page.evaluate(()=>{
        const errors:string[]=[];
        if(document.documentElement.scrollWidth>innerWidth)errors.push('horizontal scroll');
        for(const el of document.querySelectorAll<HTMLElement>('a[href],button,summary,input,[tabindex="0"]')){
          if(!el.checkVisibility()||el.matches(':disabled'))continue;
          el.focus({preventScroll:true});
          const css=getComputedStyle(el);
          const gap=parseFloat(css.outlineWidth)+parseFloat(css.outlineOffset);
          const r=el.getBoundingClientRect();
          if(document.activeElement!==el||css.outlineStyle==='none')errors.push('no outline '+el.outerHTML.slice(0,90));
          for(let a=el.parentElement;a&&a!==document.body;a=a.parentElement){
            const box=a.getBoundingClientRect(),style=getComputedStyle(a);
            if((style.overflowX!=='visible'&&(r.left-gap<box.left-1||r.right+gap>box.right+1))||
              (style.overflowY!=='visible'&&(r.top-gap<box.top-1||r.bottom+gap>box.bottom+1)))errors.push('clipped '+el.outerHTML.slice(0,90));
          }
        }
        return errors;
      });
      expect(failures,path+' '+width).toEqual([]);
    }
  }
});

test('pickers fit a short phone viewport and keep the active row in view',async({page})=>{
  await page.setViewportSize({width:320,height:330});
  await mock(page);
  await page.getByText('Check one hour').click();
  const hour=trigger(page,'Hour');
  await hour.click();
  const search=page.getByRole('combobox');
  await expect(search).toHaveCSS('outline-style','none');
  await search.press('End');
  await expect(search).toHaveCSS('outline-style','solid');
  await expect(page.locator(':popover-open')).toBeInViewport({ratio:1});
  await expect(page.locator(':popover-open [role=option].active')).toBeInViewport({ratio:1});
  await search.press('Escape');
  await expect(hour).toBeFocused();
  await hour.press('Enter');
  await search.press('Tab');
  await expect(search).toBeHidden();
  await expect(hour).not.toBeFocused();
});

for(const kind of ['image','link']){
  test('copy '+kind+' confirms success and resets',async({page})=>{
    await mock(page);
    await page.getByText('Share this line').click();
    const button=page.getByRole('button',{name:'Copy '+kind});
    await button.click();
    await expect(page.getByRole('button',{name:'Copied',exact:true})).toBeVisible();
    await expect(button).toBeVisible();
  });
  test('blocked '+kind+' copy offers a fallback',async({page,context})=>{
    await context.grantPermissions([]);
    await mock(page);
    await page.getByText('Share this line').click();
    await page.getByRole('button',{name:'Copy '+kind}).click();
    await expect(page.locator('dialog .feedback')).toContainText('blocked copying');
    if(kind==='link'){
      const field=page.getByRole('textbox',{name:'Link'});
      await expect(field).toBeFocused();
      expect(await field.evaluate((e:HTMLTextAreaElement)=>e.value.slice(e.selectionStart,e.selectionEnd))).toContain('/routes/720?dir=0');
    }else{
      const download=page.waitForEvent('download');
      await page.getByText('Save image').click();
      expect((await download).suggestedFilename()).toContain('.png');
    }
  });
}

test('split labels leave space even for a tiny or empty segment',async({page})=>{
  await mock(page);
  for(const [early,ontime,pct5] of [[1,21,78],[5,58,37],[11,75,14],[0,100,0],[0,0,100],[100,0,0]]){
    await page.route('**/snapshot/lines/720.json',route=>route.fulfill({json:{
      first_day:'2025-01-01',last_day:'2025-03-01',
      directions:[{id:0,to:'Terminal',n:2100,sched:2300,all:{...score,ontime,pct5,est:0},profile:[],stops}]
    }}));
    await page.reload();
    const labels=page.locator('.intro .values strong');
    await expect(labels.first()).toContainText(early+'%');
    for(const width of [320,390,800,1440]){
      await page.setViewportSize({width,height:844});
      const bounds=await labels.evaluateAll(nodes=>nodes.map(node=>{
        const ranges=[node.firstChild!.firstChild!,node.lastChild!].map(text=>{
          const range=document.createRange();
          range.selectNodeContents(text);
          return range.getBoundingClientRect();
        });
        return {left:Math.min(...ranges.map(r=>r.left)),right:Math.max(...ranges.map(r=>r.right))};
      }));
      for(const i of [0,1])expect(bounds[i+1].left-bounds[i].right,early+' / '+ontime+' / '+pct5+' at '+width).toBeGreaterThan(4);
      expect(bounds[2].right).toBeLessThanOrEqual(width);
    }
  }
});

test('directions stay in place while the record loads and leave with no record',async({page})=>{
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route('https://data.howlate.la/**',async route=>{
    if(route.request().url().endsWith('current.json'))return route.fulfill({json:{prefix:'snapshot/'}});
    await gate;
    return route.fulfill({status:404});
  });
  await page.goto('/routes/720');
  const direction=page.getByRole('radio',{name:'To Downtown LA'});
  await expect(direction).toBeVisible();
  await expect(page.locator('main [role=status]').first()).toHaveText('Loading Line 720');
  release();
  await expect(page.getByRole('heading',{name:'No record yet'})).toBeVisible();
  await expect(direction).toHaveCount(0);
  await expect(page.locator('.skeleton')).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Try again'})).toHaveCount(0);
});

test('bus badges use white text that stays readable',async({page})=>{
  await page.goto('/');
  const badges=await page.locator('.shortcuts .line-badge').evaluateAll(all=>all.map(e=>{
    const style=getComputedStyle(e);
    return {line:e.textContent,ink:style.color,background:style.backgroundColor};
  }));
  const luminance=(color:string)=>{
    const [r,g,b]=color.match(/\d+/g)!.map(v=>{const c=Number(v)/255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4});
    return .2126*r+.7152*g+.0722*b;
  };
  const buses=badges.filter(b=>routes.some(r=>r.line===b.line&&!r.rail)&&b.line!=='J');
  expect(buses.length).toBeGreaterThan(100);
  for(const {line,ink,background} of buses){
    expect(ink,line!).toBe('rgb(255, 255, 255)');
    expect(1.05/(luminance(background)+.05),line!).toBeGreaterThan(4.5);
  }
  await page.goto('/routes/10');
  await expect(page.locator('h1 .line-badge')).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(page.locator('h1 .line-badge')).toHaveCSS('background-color','rgb(191, 86, 0)');
});

test('compare stops opens with five and shows the rest on request',async({page})=>{
  const many=Array.from({length:12},(_,i)=>({...stops[0],id:'s'+i,name:'Stop '+i}));
  await page.route('https://data.howlate.la/**',route=>route.fulfill({json:route.request().url().endsWith('current.json')?{prefix:'snapshot/'}:
    {first_day:'2025-01-01',last_day:'2025-03-01',directions:[{id:0,to:'Terminal',n:2100,sched:2300,all:{...score,est:0},profile:[],stops:many}]}}));
  await page.goto('/routes/720');
  await page.getByText('Compare stops').click();
  const names=page.locator('#stop table button');
  await expect(names).toHaveCount(5);
  await page.getByRole('button',{name:'Show all stops'}).click();
  await expect(names).toHaveCount(12);
  await expect(names.nth(5)).toBeFocused();
  await expect(page.getByRole('button',{name:'Show all stops'})).toHaveCount(0);
});

test('a stop with too little data shows how much more is needed',async({page})=>{
  await page.route('https://data.howlate.la/**',route=>route.fulfill({json:route.request().url().endsWith('current.json')?{prefix:'snapshot/'}:
    {first_day:'2025-01-01',last_day:'2025-03-01',directions:[{id:0,to:'Terminal',n:2100,sched:2300,all:{...score,est:0},profile:[],stops:stops.map(s=>({...s,n:77}))}]}}));
  await page.goto('/routes/720');
  await expect(page.getByRole('heading',{name:'Not enough data yet'})).toBeVisible();
  await expect(page.getByText('We timed 77 arrivals. We need 100.')).toBeVisible();
  await expect(page.getByRole('button',{name:'Share this stop'})).toHaveCount(0);
  const [bar,fill]=await page.locator('.needed,.needed i').evaluateAll(all=>all.map(e=>e.getBoundingClientRect().width));
  expect(fill/bar).toBeCloseTo(.77,2);
});

test('disclosure labels sit halfway between their rules',async({page})=>{
  await mock(page,"many");
  await page.locator('#method').waitFor();
  for(const width of [320,390,801,1440]){
    await page.setViewportSize({width,height:900});
    for(const open of [false,true]){
      await page.evaluate(value=>document.querySelectorAll<HTMLDetailsElement>('main details').forEach(d=>d.open=value),open);
      await expect(page.locator('main details .trigger:visible')).toHaveCount(open?2:0);
      for(const control of await page.locator('main :is(summary,.row,.trigger):visible').all()){
        await control.hover();
        const fill=await control.evaluate(el=>{
          const css=getComputedStyle(el),paint=getComputedStyle(el,'::before');
          const arrow=getComputedStyle(el,'::after');
          const right=el.matches('.trigger')?parseFloat(arrow.right):parseFloat(css.paddingRight)+parseFloat(arrow.marginRight);
          // The rotated 9px arrow extends about 2px beyond its layout box.
          return {
            edges:[paint.top,paint.right,paint.bottom,paint.left],
            color:paint.backgroundColor,
            imbalance:Math.abs(parseFloat(css.paddingLeft)-right+2)
          };
        });
        expect(fill.edges).toEqual(['0px','0px','0px','0px']);
        expect(fill.color).toBe('rgb(235, 237, 239)');
        expect(fill.imbalance).toBeLessThanOrEqual(1);
      }
      const rows=await page.locator('main :is(summary,.row):visible').evaluateAll(items=>items.map(item=>{
        const range=document.createRange();
        range.selectNodeContents(item);
        const text=range.getBoundingClientRect(),box=item.getBoundingClientRect();
        const top=box.top+parseFloat(getComputedStyle(item).borderTopWidth);
        const bottom=box.bottom-parseFloat(getComputedStyle(item).borderBottomWidth);
        const details=item.parentElement!;
        const edge=details.nextElementSibling??details;
        const lastLine=item.matches('summary')&&!details.hasAttribute('open')
          ? (edge===details?details.getBoundingClientRect().bottom-1:edge.getBoundingClientRect().top)
          :bottom;
        return {label:item.textContent,offset:Math.abs((text.top-top)-(lastLine-text.bottom))};
      }));
      expect(rows.length).toBeGreaterThan(0);
      for(const row of rows)expect(row.offset,row.label??'row').toBeLessThanOrEqual(2);
    }
  }
});

test('overnight hours are available directly and reopen the chosen hour',async({page})=>{
  await mock(page);
  await page.setViewportSize({width:320,height:844});
  const heading=page.getByRole('heading',{name:'By day and hour',level:2});
  await expect(heading).toBeVisible();
  expect(await heading.evaluate(el=>el.clientHeight<=Math.ceil(parseFloat(getComputedStyle(el).lineHeight)))).toBe(true);
  await expect(page.getByRole('radiogroup',{name:'Day'})).toBeVisible();
  await expect(page.getByText('Totals, citation and data')).toBeVisible();
  const one=page.getByText('Check one hour');
  const all=page.getByText('All hours, including overnight');
  await expect(page.getByRole('heading',{name:'Whole line'})).toHaveCount(0);
  await expect(page.locator('main h2').first()).toContainText('of timed arrivals');
  await all.press('Enter');
  const hours=page.locator('#hours table:visible tbody button');
  await expect(hours).toHaveCount(24);
  await hours.nth(2).click();
  await expect(page).toHaveURL(/hour=2(&|$)/);
  await expect(one).toBeFocused();
  await expect(trigger(page,'Hour')).toBeVisible();
  await one.press('Space');
  await expect(trigger(page,'Hour')).toBeHidden();
  await hours.nth(3).click();
  await expect(trigger(page,'Hour')).toBeVisible();
  await expect(page).toHaveURL(/hour=3(&|$)/);
  await page.reload();
  await expect(trigger(page,'Hour')).toBeVisible();
});

test('reduced motion opens and closes details immediately',async({page})=>{
  await page.emulateMedia({reducedMotion:'reduce'});
  await mock(page);
  const summary=page.getByText('Check when you ride');
  for(const key of ['Enter','Space']){
    await summary.press(key);
    await expect(summary).toBeFocused();
    expect(await summary.evaluate(el=>el.parentElement!.getAnimations({subtree:true}).length)).toBe(0);
  }
});

test('picker lead words stay outside the value and its popup',async({page})=>{
  await page.setViewportSize({width:320,height:844});
  await mock(page);
  await page.getByText('Check when you ride').click();
  await page.getByText('Check one hour').click();
  for(const [label,lead] of [['Stop','At'],['When','When'],['Hour','Hour']]){
    const button=trigger(page,label);
    const word=button.locator('..').getByText(lead,{exact:true});
    await word.click();
    await expect(button).toHaveAttribute('aria-expanded','false');
    await expect(button).not.toContainText(new RegExp('^'+lead+' '));
    await button.click();
    const bounds=await button.boundingBox();
    const popup=await page.getByRole('listbox').locator('..').boundingBox();
    expect(bounds!.height).toBeGreaterThanOrEqual(44);
    expect(popup!.x).toBeCloseTo(bounds!.x,0);
    expect(popup!.width).toBeCloseTo(bounds!.width,0);
    await page.keyboard.press('Escape');
  }
});
