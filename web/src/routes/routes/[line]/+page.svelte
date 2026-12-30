<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import Header from '../../Header.svelte';
  import Footer from '../../Footer.svelte';
  import Badge from '../../Badge.svelte';
  import Station from '../../Station.svelte';
  import Strip from '../Strip.svelte';
  import Share from '../Share.svelte';
  import '../../site.css';
  import {count,pct,date,days,hour,when,groups,stopBars,colors,labels,minimum,stopMinimum,shares,timing,statement,type Report,type Score} from '../report';
  import type { PageProps } from './$types';
  let { data }:PageProps=$props();
  let report=$state.raw<Report>(), failure=$state(''), retry=$state(0);
  let share=$state<Share>()!, copied=$state(''), filter=$state('');
  let list=$state<HTMLDetailsElement>()!, network=$state<Score>();
  function pick(stop:string,target?:string){return choose({stop,period},target)}
  const periods=['early','am','mid','pm','eve','late'];
  const ranges=['midnight to 6 am','6 to 9 am','9 am to 3 pm','3 to 7 pm','7 to 10 pm','10 pm to midnight'];
  const base='https://data.howlate.la/';
  $effect(()=>{
    const controller=new AbortController();
    const line=data.line;
    void retry;
    filter='';
    copied='';
    network=undefined;
    report=undefined;
    failure='';
    async function load(){
      try{
        const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(20000)]);
        const current=await fetch(base+'site/current.json',{signal});
        if(!current.ok) throw Error();
        const {prefix}=await current.json();
        const source=base+prefix+'lines/'+encodeURIComponent(line)+'.json';
        const response=await fetch(source,{signal});
        if(response.status===404){failure='No on-time record for '+data.name+' yet.';return}
        if(!response.ok) throw Error();
        const result=await response.json();
        if(!result.directions?.length) throw Error();
        report=result;
        fetch(base+prefix+'network.json',{signal}).then(res=>res.json()).then(json=>{
          if(!signal.aborted) network=json[data.r.rail?'rail':'bus']?.all;
        }).catch(()=>{/* The comparison is optional. */});
        await tick();
        // A shared link names one of them. A reload can hold both, and stays at the top.
        const shared=['stop','hour'].filter(k=>page.url.searchParams.has(k));
        if(shared.length===1) jump(shared[0]==='stop'?'stop':'hours');
      }catch{if(!controller.signal.aborted) failure='We couldn’t load the record for '+data.name+'. Check your connection and try again.'}
    }
    load();
    return ()=>controller.abort();
  });
  const query=$derived(page.url.searchParams);
  const d=$derived(report?.directions.find(x=>String(x.id)===query.get('dir'))??report?.directions[0]);
  const destinations=$derived(data.to.length?data.to:report?.directions.map(x=>x.to)??[]);
  const ends=$derived(data.ends??destinations.slice().reverse().join(' – '));
  const to=$derived(d?destinations[d.id]??d.to:'');
  const dates=$derived(report?(report.first_day.slice(0,4)===report.last_day.slice(0,4)?date(report.first_day).split(',')[0]:date(report.first_day))+' to '+date(report.last_day):'');
  const sections=$derived(groups(d?.stops??[],data.patterns[d?.id??0]));
  const stops=$derived(sections.flatMap(g=>g.items));
  const main=$derived(sections.find(g=>g.name==='Main route')?.items??[]);
  const lowest=$derived(main.slice(0,-1).filter(s=>s.n>=stopMinimum&&!/layover/i.test(s.name)).sort((a,b)=>a.all.ontime-b.all.ontime)[0]);
  const selected=$derived(stops.find(s=>s.id===query.get('stop'))??lowest??stops[0]);
  const group=$derived(sections.find(g=>g.items.includes(selected))??sections[0]);
  const routeBars=$derived(stopBars(group?.items??[]));
  const filtered=$derived(sections.map(g=>({...g,items:g.items.filter(s=>s.name.toLowerCase().includes(filter.trim().toLowerCase()))})).filter(g=>g.items.length));
  const period=$derived(query.get('period')??'');
  const cell=$derived(period?selected?.cells.find(c=>c.d===period):selected?.all);
  const ranked=$derived(d?.profile.filter(x=>x.n>=minimum&&x.h%24>=6&&x.h%24<22).sort((a,b)=>b.ontime-a.ontime)??[]);
  const requestedHour=$derived(Number(query.get('hour')??8));
  const h=$derived(Number.isInteger(requestedHour)&&requestedHour>=0&&requestedHour<168?requestedHour:8);
  const hours=$derived(new Map(d?.profile.map(x=>[x.h,x])));
  const n=$derived(cell&&'n' in cell?Number(cell.n):selected?.n);
  const chosen=$derived(hours.get(h));
  const week=$derived(days.map((day,i)=>({day,key:i*24+h%24,x:hours.get(i*24+h%24)})));
  const dayBars=$derived(Array.from({length:24},(_,i)=>{
    const x=hours.get(Math.floor(h/24)*24+i);
    return {label:hour(i),score:x&&x.n>=minimum?x:undefined};
  }));
  const title=$derived(data.name+' on-time record'+' | HowLate.LA');
  const summary=$derived('See how often '+data.name+' runs early, on time or late by direction, stop and hour.');
  function jump(id:string){document.getElementById(id)?.focus();document.getElementById(id)?.scrollIntoView()}
  function link(params:Record<string,string|number>={}){
    const url=new URL(page.url.pathname,page.url.origin);
    url.searchParams.set('dir',String(d?.id));
    for(const [k,v] of Object.entries(params)) if(v!=='')url.searchParams.set(k,String(v));
    return url.href;
  }
  // Stops differ by direction, so only the hour carries over. Within a direction the stop,
  // its time and the hour are kept together, and moving along a strip adds no history.
  async function choose(params:Record<string,string|number>,target?:string){
    copied='';
    const url=new URL(page.url.href);
    if('dir' in params){url.searchParams.delete('stop');url.searchParams.delete('period')}
    else url.searchParams.set('dir',String(d?.id));
    for(const [k,v] of Object.entries(params)) if(v==='')url.searchParams.delete(k);else url.searchParams.set(k,String(v));
    await goto(url,{reset:false,replaceState:!('dir' in params)});
    if(target) jump(target);
  }
  function download(){
    const a=document.createElement('a');
    a.href=URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}));
    a.download=data.line+'.json';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
  }
  async function cite(){
    if(!d)return;
    const summaryText=d.n>=minimum?statement(d.all).slice(0,-1)+' ('+count(d.n)+' timed of '+count(d.sched)+' scheduled).':count(d.n)+' timed arrivals of '+count(d.sched)+' scheduled (too few to score).';
    const citation='HowLate.LA, '+data.name+' toward '+to+', '+dates+'. '+summaryText+' '+link()+' (CC BY 4.0)';
    try{await navigator.clipboard.writeText(citation);copied='Citation copied.'}catch{copied=citation}
  }
</script>
<svelte:head>
  <title>{title}</title>
  <meta name="description" content={summary}/>
  <meta property="og:title" content={title}/>
  <meta property="og:description" content={summary}/>
  <meta property="og:type" content="website"/>
</svelte:head>
{#snippet stats(score:Score)}
  <div class="stats">
    {#each shares(score) as value,i}
      <span><strong>{pct(value)}</strong><i aria-hidden="true" style:background={colors[i]}></i>{['Early','On time','Late'][i]}</span>
    {/each}
  </div>
{/snippet}
{#snippet send(label:string,score:Score,n:number,context:string,params:Record<string,string|number>)}
  <button class="send" onclick={()=>share.open({score,n,context,url:link(params),
    bars:'hour' in params?dayBars:'stop' in params&&group.track?routeBars:stopBars(main),
    index:'hour' in params?h%24:'stop' in params&&group.track?group.items.indexOf(selected):-1})}>{label}</button>
{/snippet}
<Header/>
<main class="line-report" style:--route={data.r.color}>
  <h1 aria-label={data.name}>
    {#if data.name.startsWith('Line ')}Line{/if}
    <Badge r={data.r} contrast={!['A','B','D'].includes(data.r.line)&&data.r.color.toLowerCase()!=='#bf0d3e'}/>
    {#if !data.name.startsWith('Line ')}Line{/if}
  </h1>
  <p class="ends">{ends}</p>
  {#if data.via}<p>{data.via}</p>{/if}
  {#if failure}
    <p role="alert">{failure}</p><button class="action" onclick={()=>retry++}>Try again</button>
  {:else if !report || !d}
    <div class="loading"><p role="status">Loading {data.name}…</p><div></div><div></div></div>
  {:else}
    <div class="controls"><label><span class="sr-only">Direction</span>
      <select value={d.id} onchange={e=>{filter='';choose({dir:e.currentTarget.value})}}>
        {#each report.directions as x}<option value={x.id}>Toward {destinations[x.id]??x.to}</option>{/each}
      </select>
    </label><p>{dates}</p></div>
    {#if d.n<minimum}
      <h2>Too little data to judge {data.name} yet.</h2>
      <p>We timed only {count(report.directions.reduce((sum,x)=>sum+x.n,0))} arrivals on this line ({count(d.n)} toward {to}), which is too few for reliable numbers.</p>
    {:else}
      <section class="overview">
        <h2>On time for about {Math.round(d.all.ontime)} of every 100 timed arrivals.</h2>
        <div>{@render stats(d.all)}{@render send('Share this line',d.all,d.n,'All stops',{})}</div>
      </section>
      <p class="comparison">On time means 1 minute early to 5 minutes late. {#if network}Across all Metro {data.r.rail?'trains':'buses'}, {pct(network.ontime)} of timed arrivals were on time.{/if}</p>

      <div class="links">
        <button onclick={()=>jump('stop')}>Your stop</button>
        <button onclick={()=>jump('hours')}>When to ride</button>
        <button onclick={()=>jump('method')}>How we count</button>
      </div>
      <section class="explore">
        <div>
          <h2 id="stop" tabindex="-1">Your stop</h2>
          <p>Pick a bar or choose a stop below.</p>
          {#if group.track}
            <Strip bars={routeBars} index={group.items.indexOf(selected)} route={data.r} label="Explore stops" change={i=>pick(group.items[i].id)}/>
          {:else}
            <p>{group.name==='All stops, alphabetical'?'We don’t have this line’s stop order yet, so stops are listed alphabetically.':group.name}</p>
          {/if}
          <label>Stop
            <select value={selected.id} onchange={e=>pick(e.currentTarget.value)}>
              {#each sections as g}
                <optgroup label={g.name}>{#each g.items as s}<option value={s.id}>{s.name}</option>{/each}</optgroup>
              {/each}
            </select>
          </label>
        </div>
        <div class="answer">
          <h3 class="selected" aria-live="polite">{selected.name}</h3>
          <p>{selected===lowest?(!query.get('stop')?'Shown first: least on time before the last stop':'Least on time before the last stop'):group.name} <span class="together">· All hours</span></p>
          {#if selected.n>=stopMinimum}
            {@render stats(selected.all)}
            {#if /layover/i.test(selected.name)}<p>Layover stop. Check where to board.</p>
            {:else if shares(selected.all)[0]>=30}<p>Plan to get here a few minutes early.</p>{/if}
            <label>When you ride<select value={period} onchange={e=>choose({stop:selected.id,period:e.currentTarget.value})}>
              <option value="">All days and hours</option>
              {#each ['wk','sa','su'] as type,i}
                {#each periods as p,j}<option value={type+'-'+p}>{['Weekdays','Saturday','Sunday'][i]}, {ranges[j]}</option>{/each}
              {/each}
            </select></label>
            <div aria-live="polite">
              {#if cell&&n>=stopMinimum}
                <p>{timing(cell)}{period?' '+pct(cell.pct5)+' ran over 5 minutes late.':''}</p>
                {#if period&&cell.med<=-60&&shares(selected.all)[0]<30&&!/layover/i.test(selected.name)}<p>Plan to get here a few minutes early.</p>{/if}
                {#if cell.pct5>=25}<p>Leave extra time if you can’t be late.</p>{/if}
                <small>Based on {count(n)} timed arrivals. {period?'Early and on-time shares above cover all hours.':''}</small>
              {:else}<p>{cell?'Only '+count(n)+' timed arrivals for this time, too few to show delays.':'No timed arrivals here for this time. That doesn’t mean the '+(data.r.rail?'train':'bus')+' didn’t run.'}</p>{/if}
            </div>
            {@render send('Share this stop',selected.all,selected.n,selected.name,{stop:selected.id})}
          {:else}<p>{selected.n?'Only '+count(selected.n)+' timed arrivals here, too few to show delays.':'No timed arrivals at this stop yet. That doesn’t mean the '+(data.r.rail?'train':'bus')+' didn’t run.'}</p>{/if}
        </div>
      </section>
      <details bind:this={list}>
        <summary>Compare all {stops.length} stops</summary>
        <label>Find a stop<input type="search" bind:value={filter}/></label>
        <div class="columns"><span>All hours</span><span>Early</span><span>On time</span><span>Late</span></div>
        {#each filtered as g}
          <h3>{g.name}</h3>
          <div class={{connected:g.track&&!filter}}>
            {#each g.items as s}
              <button class="columns row" onclick={()=>{list.open=false;filter='';pick(s.id,'stop')}}>
                {#if g.track&&!filter}<Station/>{/if}
                <span>{s.name}</span>
                {#if s.n>=stopMinimum}
                  {#each shares(s.all) as v,i}<span><span class="sr-only">{labels[i]} </span>{pct(v)}</span>{/each}
                {:else}<span class="few">{s.n?count(s.n)+' timed':'No timed arrivals'}</span>{/if}
              </button>
            {/each}
          </div>
        {:else}<p>No stop matches “{filter}”.</p>{/each}
      </details>
      <section class="explore">
        <div>
          <h2 id="hours" tabindex="-1">When to ride</h2>
          {#if ranked.length>1}
            {#each [ranked[0],ranked[ranked.length-1]] as x,i}
              <button class="rank" onclick={()=>choose({hour:x.h})}><span>{i?'Worst':'Best'} · {when(x.h)}</span><span>{pct(x.ontime)} on time</span></button>
            {/each}
          {/if}
          <small>{ranked.length>1?'Best and worst cover 6 am to 10 pm (hours with at least '+minimum+' timed arrivals). ':''}All stops toward {to}, in LA time.</small>
          <label>Day of the week<select value={Math.floor(h/24)} onchange={e=>choose({hour:Number(e.currentTarget.value)*24+h%24})}>
            {#each days as day,i}<option value={i}>{day}</option>{/each}
          </select></label>
          <Strip bars={dayBars} index={h%24} label="Explore hours" change={i=>choose({hour:Math.floor(h/24)*24+i})}/>
        </div>
        <div class="answer">
          <h3 aria-live="polite">{when(h)}</h3>
          {#if chosen&&chosen.n>=minimum}
            {@render stats(chosen)}
            <p>{timing(chosen)}</p>
            <small>{count(chosen.n)} timed arrivals across all stops.</small>
            {@render send('Share this hour',chosen,chosen.n,when(h),{hour:h})}
          {:else}
            <p>{chosen?'Only '+count(chosen.n)+' timed arrivals at this hour, too few to score.':'No timed arrivals at this hour. Either no '+(data.r.rail?'trains':'buses')+' were scheduled, or we couldn’t time them.'}</p>
          {/if}
          <details>
            <summary>Compare {hour(h)} across the week</summary>
            <div class="columns"><span>Day</span><span>Early</span><span>On time</span><span>Late</span></div>
            {#each week as {day,key,x}}
              <button class="columns row" onclick={()=>choose({hour:key})}>
                <span>{day}</span>
                {#if x&&x.n>=minimum}{#each shares(x) as v,i}<span><span class="sr-only">{labels[i]} </span>{pct(v)}</span>{/each}
                {:else}<span class="few">{x?count(x.n)+' timed':'No timed arrivals'}</span>{/if}
              </button>
            {/each}
          </details>
        </div>
      </section>
    {/if}
    <section>
      <h2 id="method" tabindex="-1">How we count</h2>
      <div>
        <p>{data.name} toward {to} · {dates} <span class="together">· Updated every morning</span></p>
        <p>We timed {count(d.n)} of {count(d.sched)} scheduled arrivals{d.all.est?', including '+count(d.all.est)+' estimated between position reports':''}. We couldn’t time the other {count(d.sched-d.n)}. Missing data doesn’t mean a {data.r.rail?'train':'bus'} didn’t run.</p>
        <details><summary>Why Metro’s figures may differ</summary>
          <p>We check live positions against the timetable at every scheduled stop in Los Angeles time, skipping each trip’s first stop. Metro checks buses at selected timepoints and trains at end-of-line terminals, so our numbers won’t match Metro’s.</p>
          <p>Each figure is a share of timed arrivals at stops, never of trips, {data.r.rail?'trains':'buses'} or riders. One trip has many stops, so it adds many arrivals to the count. On time means 1 minute early to 5 minutes late. We subtract the rounded on-time and late shares from 100% to find the early share.</p>
          <p>Published results are free to use under CC BY 4.0 with credit to HowLate.LA.</p>
        </details>
        <button class="action" onclick={cite}>Copy citation</button>
        <button class="action" onclick={download}>Download JSON</button>
        <div role="status">{copied}</div>
      </div>
    </section>
    <Share bind:this={share} name={data.name} r={data.r} {ends} {dates} {to}/>
  {/if}
</main>
<Footer/>
<style>
  main{max-width:62rem;margin:auto;padding:clamp(36px,5vw,76px) 0;min-height:105vh;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  h1,h2,h3{margin:0;letter-spacing:-.035em;line-height:1.1;text-wrap:balance}
  h1{display:flex;align-items:center;gap:14px;font-size:clamp(40px,6vw,72px)}
  h1 :global(.line-badge){--size:1.7em;font-size:.56em;padding:0 .22em}
  h2{font-size:clamp(26px,3vw,34px);scroll-margin:24px}
  h3{font-size:22px;margin:20px 0 12px}
  p{margin:8px 0;font-size:clamp(16px,1.6vw,18px);line-height:1.5}
  .ends{color:var(--ink);font-size:clamp(21px,3vw,30px);letter-spacing:-.02em}
  section{border-top:1px solid var(--rule);margin-top:32px;padding-top:32px;display:grid;grid-template-columns:31% 1fr;gap:36px}
  section>*{min-width:0}
  .overview{grid-template-columns:1.25fr 1fr}
  .overview h2{font-size:clamp(30px,4vw,48px)}
  .controls,.links,.stats{display:flex;align-items:center;gap:24px;flex-wrap:wrap}
  .controls{justify-content:space-between;margin-top:24px}
  label{display:grid;gap:8px;font-weight:bold;margin:12px 0;min-width:0}
  select,input{width:100%;max-width:100%;min-width:0;padding:12px;border:1px solid #71777e;border-radius:9px;background:white;color:var(--ink);font:inherit;min-height:46px}
  input:focus-visible{outline:3px solid #0072bc!important}
  .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
  .stats span{color:#52575d;font-weight:400;white-space:nowrap}
  strong{color:var(--ink);font-size:clamp(22px,2.4vw,34px);letter-spacing:-.035em}
  .links{gap:0 clamp(12px,4vw,20px)}
  .action,.links button{display:inline-flex;align-items:center;min-height:44px;text-decoration:underline;text-underline-offset:4px}
  .action{margin-right:20px}
  .links button{min-width:44px}
  .explore{grid-template-columns:1.25fr 1fr;gap:6%}
  .comparison{min-height:1.5em}
  .send{display:block;padding:12px 20px;margin:16px 0 0;background:var(--ink);color:white;border-radius:32px;min-height:44px}
  .send:hover{background:#354655}
  .stats{margin:14px 0}
  .stats strong{display:block}
  .stats i{display:inline-block;width:11px;height:11px;margin-right:6px}
  .action,.links button,.rank,summary{color:#005e99}
  .rank,.columns{display:grid;align-items:center;width:100%;min-height:48px;text-align:left;border-bottom:1px solid var(--rule);padding:8px 0}
  .rank{grid-template-columns:1fr auto;gap:8px}
  .rank span:last-child{color:var(--ink)}
  small{display:block;color:#52575d;font-size:15px;line-height:1.45;margin-top:10px}
  summary{cursor:pointer;font-weight:700;padding:14px 0;min-height:48px}
  details{margin-top:14px}
  .columns{position:relative;grid-template-columns:1fr repeat(3,18%);font-size:15px}
  .columns>span:not(:first-of-type){text-align:right}
  .columns .few{grid-column:2/-1}
  .connected :global(.station){z-index:2;position:absolute;left:0;top:calc(50% - 9px)}
  .connected .row:not(:last-child)::before{content:'';position:absolute;top:50%;left:9px;width:5.6px;height:calc(100% + 1px);transform:translateX(-50%);background:var(--route);z-index:1}
  .row:hover,.rank:hover,summary:hover{background:#edf3f8}
  .answer h3{margin:0;font-size:clamp(26px,3vw,34px)}
  .answer{display:flex;flex-direction:column;gap:16px;align-items:flex-start}
  .answer>*:not(.send){width:100%;margin:0}
  .answer>div>p:first-child,section:last-of-type p:first-child{margin-top:0}
  .answer .send{margin:0}
  .together{white-space:nowrap}
  .answer h3+p,section:last-of-type p:first-child{text-wrap:balance}
  .controls select:focus-visible,summary:focus-visible,button:focus-visible{outline:3px solid #0072bc;outline-offset:3px}
  .line-report + :global(footer a[href]:active),:global(header:has(+ .line-report) a[href]:active){background:var(--rule)}
  .line-report + :global(footer a[href]:hover),:global(header:has(+ .line-report) a[href]:hover){text-decoration:underline;text-underline-offset:3px}
  p,small{ text-wrap:pretty }
  .line-report{--arrow:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='m2 5 6 6 6-6' fill='none' stroke='%231c2025' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E")}
  select{appearance:none;background:white var(--arrow) no-repeat right 14px center/16px;padding:12px 44px 12px 14px;text-overflow:ellipsis;cursor:pointer}
  input{padding-inline:14px}
  select:hover,input:hover{border-color:var(--ink)}
  select:active,input:active{border-color:#0072bc}
  @media(forced-colors:active){select{appearance:auto;background-image:none;padding-right:14px}}
  summary{display:flex;gap:10px;align-items:center;list-style:none}
  summary::-webkit-details-marker{display:none}
  summary::before{content:'';flex:0 0 16px;height:16px;background:var(--arrow) center/contain no-repeat;transform:rotate(-90deg)}
  details[open]>summary::before{transform:none}
  .columns{column-gap:4px;padding:12px 4px;line-height:1.35}
  div.columns{color:#52575d;font-weight:700}
  .connected .row>span:first-of-type{padding-left:24px}
  .row,.rank,summary{border-radius:4px}
  .action:hover,.links button:hover{text-decoration-thickness:2px}
  button:active,summary:active{background:#e2e4e6}
  .send:active{background:var(--ink);transform:translateY(1px)}
  :global(header:has(+ .line-report) button.menu:hover){background:#edf3f8}
  :global(header:has(+ .line-report) button.menu:active){background:var(--rule)}
  .controls label{gap:0;margin:0;max-width:100%}
  .controls p{margin:0}
  .explore>div:first-child>label:last-child{margin:16px 0 0}
  .explore>div:first-child>p{margin:12px 0}
  .rank:first-of-type{margin-top:8px}
  .rank+small{margin:12px 0 16px}
  .explore .answer .stats{margin:0}
  .answer .stats strong{margin-bottom:4px}
  .answer details summary{padding-block:10px}
  .answer div small{margin-top:8px}
  .loading{min-height:100vh}
  .loading div{width:65%;height:48px;background:var(--rule);margin:20px 0;border-radius:8px}
  @media(max-width:800px){
    :global(header:has(+ .line-report) button.menu){min-width:44px;min-height:44px}
    :global(header:has(+ .line-report) a),.line-report + :global(footer a[href]){display:inline-flex;align-items:center;min-height:44px;min-width:44px}
    main{padding:20px 0}
    p{margin:6px 0;line-height:1.4}
    .answer .selected{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
    .answer p:first-of-type{margin-top:0}
    details{margin-top:4px}
    label{margin:8px 0}

    .overview h2{font-size:28px}
    .ends{font-size:20px}
    section,.overview,.explore{grid-template-columns:1fr;gap:10px;margin-top:16px;padding-top:16px}
    .controls{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin-top:20px}
    .answer{gap:12px}
    .answer h3{font-size:22px}
    .answer .selected{padding:0}
    .answer .selected+p{text-wrap:pretty}
    .answer .selected+p{margin-top:4px}
    .line-report + :global(footer .foot-col){gap:0}
    .line-report + :global(footer .foot-col h2){margin-bottom:4px}
    .line-report + :global(footer .foot-col a){display:inline-flex;align-items:center;min-height:44px}
    :global(header:has(+ .line-report)){padding:8px 0}
    :global(header:has(+ .line-report) nav.menu){gap:0;z-index:5}
    :global(header:has(+ .line-report) button.menu){text-align:right}
    .columns{font-size:14px;grid-template-columns:1fr repeat(3,19%);padding-inline:0}

    .stats{font-size:14px;margin:8px 0}
    .overview .stats{margin-top:0}
    .rank{font-size:15px}
    .send{margin-top:10px}
    .links{justify-content:space-between}
    .comparison{min-height:4.2em}
  }
</style>
