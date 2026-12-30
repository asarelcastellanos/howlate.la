<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import Header from '../../Header.svelte';
  import Footer from '../../Footer.svelte';
  import Badge from '../../Badge.svelte';
  import Station from '../../Station.svelte';
  import Profile from '../Profile.svelte';
  import Split from '../Split.svelte';
  import Share from '../Share.svelte';
  import '../../site.css';
  import {count,pct,date,days,hour,when,groups,minimum,stopMinimum,shares,timing,statement,verdict,type Report,type Score} from '../report';
  import type { PageProps } from './$types';
  let { data }:PageProps=$props();
  let report=$state.raw<Report>(), failure=$state(''), retry=$state(0);
  let share=$state<Share>()!, copied=$state(''), filter=$state('');
  let hourPanel=$state<HTMLDetailsElement>()!;
  let list=$state<HTMLDetailsElement>()!, network=$state<Score>();
  function pick(stop:string,target?:string){return choose({stop,period},target)}
  const parts=['Overnight','Morning','Midday','Afternoon','Evening','Late night'];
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
  const filtered=$derived(sections.map(g=>({...g,items:g.items.filter(s=>s.name.toLowerCase().includes(filter.trim().toLowerCase()))})).filter(g=>g.items.length));
  const period=$derived(query.get('period')??'');
  const cell=$derived(period?selected?.cells.find(c=>c.d===period):selected?.all);
  const ranked=$derived(d?.profile.filter(x=>x.n>=minimum&&x.h%24>=6&&x.h%24<22).sort((a,b)=>b.ontime-a.ontime)??[]);
  const graphDay=$derived(Number(query.get('day')??0));
  const defaultHour=$derived(ranked.find(x=>Math.floor(x.h/24)===graphDay)?.h??graphDay*24+8);
  const requestedHour=$derived(Number(query.get('hour')??defaultHour));
  const h=$derived(Number.isInteger(requestedHour)&&requestedHour>=0&&requestedHour<168?requestedHour:8);
  const hours=$derived(new Map(d?.profile.map(x=>[x.h,x])));
  const n=$derived(cell&&'n' in cell?Number(cell.n):selected?.n);
  const chosen=$derived(hours.get(h));
  const week=$derived(days.map((day,i)=>({day,key:i*24+h%24,x:hours.get(i*24+h%24)})));
  const day=$derived(Math.floor(h/24));
  const daytime=$derived(Array.from({length:16},(_,i)=>hours.get(day*24+6+i)));
  const eligible=$derived(daytime.filter(x=>x&&x.n>=minimum).sort((a,b)=>b!.ontime-a!.ontime));
  const best=$derived(eligible[0]), worst=$derived(eligible.at(-1));
  // Raise a label above the taller bars beside it, as a multiple of its own bar.
  function lift(i:number){
    const heights=[i-1,i,i+1].map(j=>{const x=daytime[j];return x&&x.n>=minimum?shares(x)[1]:0});
    return heights[1]?Math.max(...heights)/heights[1]:1;
  }
  const top=$derived(ranked[0]);
  const bottom=$derived(ranked[ranked.length-1]);
  const topDay=$derived(week.filter(w=>w.x&&w.x.n>=minimum).sort((a,b)=>b.x!.ontime-a.x!.ontime)[0]);
  const hourGroups=parts.map((label,i)=>({label,start:[0,6,9,15,19,22][i],length:[6,3,6,4,3,2][i]}));
  const least=$derived(selected===lowest?'Least on time before the last stop':'');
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
    if('hour' in params&&!('day' in params))url.searchParams.delete('day');
    if('dir' in params){url.searchParams.delete('stop');url.searchParams.delete('period')}
    else url.searchParams.set('dir',String(d?.id));
    for(const [k,v] of Object.entries(params)) if(v==='')url.searchParams.delete(k);else url.searchParams.set(k,String(v));
    await goto(url,{reset:false,replaceState:!('dir' in params)});
    if(target) jump(target);
  }
  function changeDay(value:string){
    if(hourPanel.open)return choose({hour:Number(value)*24+h%24});
    return choose({day:value,hour:''});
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
{#snippet send(label:string,score:Score,total:number,context:string,params:Record<string,string|number>,rank='')}
  <button class="send" onclick={()=>share.open({score,n:total,context,url:link(params),rank,average:context?d?.all:undefined})}>{label}</button>
{/snippet}
{#snippet bar(score:Score)}
  <span class="measure"><i style:width={pct(shares(score)[1])}></i><b>{pct(shares(score)[1])}</b></span>
{/snippet}
<Header/>
<main class="line-report" style:--route={data.r.color}>
  <header class="identity">
    <h1 aria-label={data.name}>
      {#if data.name.startsWith('Line ')}Line{/if}
      <Badge r={data.r} contrast={!['A','B','D'].includes(data.r.line)&&data.r.color.toLowerCase()!=='#bf0d3e'}/>
      {#if !data.name.startsWith('Line ')}Line{/if}
    </h1>
    <p>{ends}{#if data.via}<span>{data.via}</span>{/if}</p>
  </header>
  {#if failure}
    <p role="alert">{failure}</p><button onclick={()=>retry++}>Try again</button>
  {:else if !report || !d}
    <p role="status">Loading {data.name}…</p>
  {:else}
    <section class="intro pair">
      <div>
        <select aria-label="Direction" value={d.id} onchange={e=>{filter='';choose({dir:e.currentTarget.value})}}>
          {#each report.directions as x}<option value={x.id}>Toward {destinations[x.id]??x.to}</option>{/each}
        </select>
        {#if d.n<minimum}
          <h2>Too little data to judge {data.name} yet.</h2>
        {:else}
          <h2><em class={{low:d.all.ontime<50}}>{pct(shares(d.all)[1])}</em> of timed arrivals were on time.</h2>
        {/if}
      </div>
      <div>
        {#if d.n<minimum}
          <p>We timed only {count(d.n)} arrivals toward {to}.</p>
        {:else}
          <Split score={d.all}/>
          <p class="note">On time means 1 minute early through 5 minutes late. {#if network}Across all Metro {data.r.rail?'trains':'buses'}, {pct(shares(network)[1])} were on time.{/if}</p>
          {@render send('Share this line',d.all,d.n,'',{})}
        {/if}
      </div>
    </section>
    {#if d.n>=minimum}
      <section>
        <div id="stop" tabindex="-1">
          <div class="pair">
          <div>
          <label>At
            <span class="picker">
              <span aria-hidden="true">{selected.name}</span>
            <select aria-label="Stop" value={selected.id} onchange={e=>pick(e.currentTarget.value)}>
              {#each sections as g}
                <optgroup label={g.name}>{#each g.items as s}<option value={s.id}>{s.name}</option>{/each}</optgroup>
              {/each}
            </select>
            </span>
          </label>
          {#if selected.n>=stopMinimum}
            <h2 aria-live="polite">{verdict(selected.all)}</h2>
          {/if}
          </div>
          <div>
          {#if selected.n>=stopMinimum}
            <Split score={selected.all}/>
            {#if /layover/i.test(selected.name)}<p>This is a layover. Check where to board.</p>
            {:else if shares(selected.all)[0]>=30}<p>You could miss the {data.r.rail?'train':'bus'} even if you arrive on schedule.</p>
            {:else if selected.all.pct5>=25}<p>Leave extra time if you can’t be late.</p>{/if}
            {@render send('Share this stop',selected.all,selected.n,selected.name,{stop:selected.id},least)}
          {:else}<p>Only {count(selected.n)} timed arrivals. Too few to score.</p>{/if}
          </div>
          </div>
          {#if selected.n>=stopMinimum}
            <details open={!!period}>
              <summary>Check when you ride</summary>
              <label>When you ride
                <select value={period} onchange={e=>choose({stop:selected.id,period:e.currentTarget.value})}>
                  <option value="">All days and hours</option>
                  {#each ['wk','sa','su'] as type,i}
                    {#each periods as part,j}<option value={type+'-'+part}>{['Weekdays','Saturday','Sunday'][i]}, {ranges[j]}</option>{/each}
                  {/each}
                </select>
              </label>
              <div aria-live="polite">
                {#if cell&&n>=stopMinimum}
                  <p>{timing(cell)} {pct(cell.pct5)} ran over 5 minutes late.</p>
                  <p>Based on {count(n)} timed arrivals. {period?'Early and on-time shares cover all hours.':''}</p>
                {:else}<p>Not enough timed arrivals for this period.</p>{/if}
              </div>
            </details>
          {/if}
          <details bind:this={list}>
            <summary>Compare stops</summary>
            {#if lowest&&!filter}
              <h3>{lowest.name} was least often on time before the last stop on the main route.</h3>
              <p>{pct(shares(lowest.all)[0])} early, {pct(shares(lowest.all)[1])} on time and {pct(shares(lowest.all)[2])} late.</p>
              {#if main.length>=12}
                <p>Share on time toward {to}. The square marks {lowest.name}.</p>
                <Profile stops={main} marked={lowest}/>
              {/if}
            {/if}
            <label>Find a stop<input type="search" bind:value={filter}/></label>
            {#each filtered as g}
              <table class={{track:g.track&&!filter}}>
                <caption>{g.name} toward {to}</caption>
                <thead><tr><th>Stop</th><th>Early</th><th>On time</th><th>Late</th></tr></thead>
                <tbody>
                  {#each g.items as s}
                    <tr>
                      <th scope="row">{#if g.track&&!filter}<Station/>{/if}<button onclick={()=>{list.open=false;filter='';pick(s.id,'stop')}}>{s.name}</button></th>
                      {#if s.n>=stopMinimum}
                        <td>{pct(shares(s.all)[0])}</td><td>{@render bar(s.all)}</td><td>{pct(shares(s.all)[2])}</td>
                      {:else}<td colspan="3">Not enough data</td>{/if}
                    </tr>
                  {/each}
                </tbody>
              </table>
            {:else}<p>No stop matches “{filter}”.</p>{/each}
          </details>
        </div>
      </section>
      <section>
        <div id="hours" tabindex="-1">
          <div class="pair">
          <div>
          {#if ranked.length>1}
            <h2>Most often on time <em>{when(top.h)}</em>.</h2>
            <p>Least often on time {when(bottom.h)}.</p>
          {:else}<p>Too few hours to rank.</p>{/if}
          <label class="day">Hour by hour on
            <select aria-label="Day" value={day} onchange={e=>changeDay(e.currentTarget.value)}>
              {#each days as name,i}<option value={i}>{name}s</option>{/each}
            </select>
          </label>
          </div>
          <div>
          {#if best&&worst&&best!==worst}
            <h3>On time most often at <span>{hour(best.h)}</span>, least often at <span>{hour(worst.h)}</span></h3>
            <div class="columns" aria-hidden="true">
              {#each daytime as x,i}
                {#if x&&x.n>=minimum}<i style:--lift={lift(i)} style:height={pct(shares(x)[1])} class={{marked:query.has('hour')&&x.h===h}}>{#if x===best||(x===worst&&Math.abs(best.h-worst.h)>1)}<b>{pct(shares(x)[1])}</b>{/if}</i>
                {:else}<i class="missing"></i>{/if}
              {/each}
            </div>
            <div class="axis" aria-hidden="true"><span>6 am</span><span>Noon</span><span>6 pm</span><span>9 pm</span></div>
            <p class="note">Share of timed arrivals on time, all stops.{#if daytime.some(x=>!x||x.n<minimum)} A dash means too few to score.{/if}</p>
          {/if}
          {#if chosen&&chosen.n>=minimum}
              {@render send('Share '+when(h),chosen,chosen.n,when(h),{hour:h},ranked.length>1&&chosen===top?'Most on time from 6 am to 10 pm':ranked.length>1&&chosen===bottom?'Least on time from 6 am to 10 pm':'')}
          {/if}
          </div>
          </div>
          <details bind:this={hourPanel} open={query.has('hour')}>
            <summary>Check one hour</summary>
            {#if ranked.length>1}
              <div class="ranks">
                {#each [top,bottom] as x,i}
                  <button class="rank" onclick={()=>choose({hour:x.h})}>{i?'Worst':'Best'} · {when(x.h)}</button>
                {/each}
              </div>
            {/if}
            <select aria-label="Hour" value={h%24} onchange={e=>choose({hour:day*24+Number(e.currentTarget.value)})}>
              {#each hourGroups as block}
                <optgroup label={block.label}>
                  {#each Array(block.length) as _,i}<option value={block.start+i}>{hour(block.start+i)}</option>{/each}
                </optgroup>
              {/each}
            </select>
            {#if chosen&&chosen.n>=minimum}
              <h3>{when(h)} · {pct(shares(chosen)[1])} on time</h3>
              <Split score={chosen}/>
              <p>{timing(chosen)} Based on {count(chosen.n)} timed arrivals.</p>
            {:else}<p>{chosen?'Too few timed arrivals at this hour.':'No timed arrivals at this hour.'}</p>{/if}
            <details>
              <summary>Compare {hour(h)} across the week</summary>
              <table>
                <caption>{topDay?topDay.day+' was most often on time at '+hour(h):'Not enough data at '+hour(h)}</caption>
                <tbody>{#each week as {day:name,key,x}}
                  <tr><th scope="row"><button onclick={()=>choose({hour:key})}>{name}</button></th>
                    <td>{#if x&&x.n>=minimum}{@render bar(x)}{:else}Not enough data{/if}</td></tr>
                {/each}</tbody>
              </table>
            </details>
            <details>
              <summary>All hours, including overnight</summary>
              <table>
                <caption>{days[day]} toward {to}</caption>
                <thead><tr><th>Hour</th><th>Early</th><th>On time</th><th>Late</th></tr></thead>
                <tbody>{#each Array(24) as _,i}
                  <tr><th scope="row"><button onclick={()=>choose({hour:day*24+i})}>{hour(i)}</button></th>
                    {#each [hours.get(day*24+i)] as x}
                      {#if x&&x.n>=minimum}{#each shares(x) as value}<td>{pct(value)}</td>{/each}
                      {:else}<td colspan="3">Not enough data</td>{/if}
                    {/each}
                  </tr>
                {/each}</tbody>
              </table>
            </details>
          </details>
        </div>
      </section>
    {/if}
    <section>
      <h2 id="method">How we count</h2>
      <div>

        <p>We count arrivals at stops. One trip can contribute many arrivals.</p>
        <details>
          <summary>Counts, citation and data</summary>
          <p>{data.name} toward {to} · {dates}</p>
          <table>
            <caption>Arrivals toward {to}</caption>
            <tbody>
              {#each [['Scheduled',d.sched],['Timed',d.n],['Estimated within timed',d.all.est],['Missing',d.sched-d.n]] as pair}
                <tr><th scope="row">{pair[0]}</th><td>{count(Number(pair[1]))}</td></tr>
              {/each}
            </tbody>
          </table>
          <p>We compare live positions with the timetable at every scheduled arrival. Metro checks buses at selected stops and trains at the end of the line.</p>
          <p>Estimated arrivals fall between position reports. Missing data alone can’t show a cancellation. We need {minimum} timed arrivals per direction or hour and {stopMinimum} per stop or time period.</p>
          <p>Results are published under CC BY 4.0. A saved link opens the latest report.</p>
          <button onclick={download}>Download JSON</button>
          <button onclick={cite}>Copy citation</button>
          <div role="status">{copied}</div>
        </details>
      </div>
    </section>
    <Share bind:this={share} name={data.name} r={data.r} {to} {dates}/>
  {/if}
</main>
<Footer/>
<style>
  main{max-width:62rem;margin:auto;padding:56px 0 96px;min-height:100vh;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  h1,h2,h3,p{margin:0;text-wrap:pretty}
  h1,h2,h3{letter-spacing:-.035em;line-height:1.08;text-wrap:balance}
  h1,h2{font-size:clamp(32px,4vw,52px)}
  h3 span{white-space:nowrap}
  h3{font-size:24px;margin:24px 0 12px}
  p{font-size:18px;line-height:1.5;margin:12px 0}
  em{font-style:normal;color:var(--on-time-text)}
  em.low{color:var(--ink)}
  .identity{display:flex;flex-direction:column;text-align:center;gap:12px;border:none;padding:0}
  .identity p{margin:0}
  .identity span{display:block}
  h1{display:flex;align-items:center;gap:12px}
  h1 :global(.line-badge){--size:1.7em;font-size:.65em;padding-inline:.22em}
  section{padding:44px 0;border-bottom:1px solid var(--rule)}
  #method{margin:0 0 16px}
  section:last-of-type{border:0;padding-bottom:0}
  section>div>:first-child{margin-top:0}
  .intro select{margin:0}
  .intro h2,#stop h2{margin:16px 0}
  .pair>div{min-width:0}
  .pair>div>:first-child{margin-top:0}
  .pair>div>:last-child{margin-bottom:0}
  #hours .pair>div+div{padding-top:4px}
  @media(min-width:801px){
    .pair,section:last-of-type{display:grid;grid-template-columns:minmax(0,42fr) minmax(0,54fr);gap:5%;align-items:center}
    .pair:not(.intro),section:last-of-type{align-items:start}
    #method{margin:0}
    .pair h2{font-size:clamp(34px,3.25vw,46px)}
    details[open]{max-width:46rem}
  }
  label{display:block;font-size:18px;color:#52575d}
  select,input{display:block;appearance:none;width:100%;min-width:0;max-width:100%;font:inherit;font-size:18px;font-weight:bold;color:var(--ink);padding:12px 42px 12px 12px;min-height:48px;border:1px solid #71777e;border-radius:10px;background:white;margin:8px 0;text-overflow:ellipsis}
  select{cursor:pointer;background:white url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='m2 5 6 6 6-6' fill='none' stroke='%231c2025' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 14px center/16px}
  input:focus-visible{outline:3px solid #0072bc!important}
  button,summary{min-height:44px;cursor:pointer;color:#005e99;text-decoration:underline;text-underline-offset:4px}
  button:hover,summary:hover{text-decoration-thickness:2px}
  button:active,summary:active{background:var(--rule)}
  select:hover,input:hover{border-color:var(--ink)}
  .send{display:block;color:#52575d;font-weight:700;margin:0}
  .note{font-size:16px;color:#52575d;margin:6px 0}
  .day{margin-top:18px}
  details{margin-top:12px}
  summary{display:flex;align-items:center;gap:12px;font-weight:700;list-style:none}
  summary::-webkit-details-marker{display:none}
  summary::before{content:'';width:8px;height:8px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg)}
  details[open]>summary::before{transform:rotate(45deg)}
  table{border-collapse:collapse;width:100%;margin:24px 0;font-size:16px}
  th,td{text-align:right;border-bottom:1px solid var(--rule);padding:10px 4px}
  thead th,td:not([colspan]){white-space:nowrap}
  th button{overflow-wrap:anywhere}
  table:has(.measure) th:first-child{width:45%}
  th:first-child,caption,th button{text-align:left}
  th button{width:100%}
  caption{font-weight:bold;font-size:18px;margin-bottom:12px}
  .track tbody th{position:relative;padding-left:28px}
  .track :global(.station){position:absolute;left:0;top:calc(50% - 9px);z-index:1}
  .track tr:not(:last-child) th[scope=row]::before{content:'';position:absolute;top:50%;left:6px;width:5.6px;height:calc(100% + 1px);background:var(--route)}
  .measure{display:block;position:relative;min-width:72px;padding-bottom:12px}
  .measure i{position:absolute;bottom:0;left:0;height:7px;background:var(--on-time)}
  .columns,.axis{display:grid;grid-template-columns:repeat(16,minmax(0,1fr));gap:3px}
  .columns{align-items:end;height:208px;border-bottom:1px solid var(--ink);margin-top:12px}
  .columns i{background:var(--on-time);position:relative}
  .columns b{white-space:nowrap;position:absolute;bottom:calc(var(--lift) * 100% + 6px);font-size:14px;font-style:normal;left:50%;transform:translateX(-50%)}
  .columns i:first-child b{left:0;transform:none}
  .columns i:last-child b{left:auto;right:0;transform:none}
  .ranks{display:grid;justify-items:start;margin:16px 0}
  button+button:not(.rank){margin-left:12px}
  .intro h2 em{display:block;font-size:1.65em;letter-spacing:-.06em;margin-bottom:8px}
  .intro h2{font-size:clamp(32px,3.3vw,46px)}
  .intro select,select[aria-label=Day]{display:inline-block;width:auto;max-width:100%;font-weight:700;font-size:clamp(18px,2vw,24px);border:none;border-bottom:2px solid var(--ink);border-radius:0;background-color:transparent;padding-left:0;padding-right:32px;background-position:right 4px center}
  select[aria-label=Day]{vertical-align:baseline;margin-left:4px;max-width:calc(100% - 34px)}
  .intro select:hover,select[aria-label=Day]:hover{background-color:#edf3f8}
  .picker{display:inline-block;vertical-align:middle;position:relative;max-width:calc(100% - 34px);margin-left:4px;padding:12px 32px 12px 0;border-bottom:2px solid var(--ink);color:var(--ink);font-size:clamp(18px,2vw,24px);font-weight:bold}
  .picker select{position:absolute;inset:0;height:100%;margin:0;color:transparent;background-color:transparent;background-position:right 4px center;border:0;border-radius:0}
  .picker option,.picker optgroup{color:var(--ink)}
  .picker:hover{background:#edf3f8}
  .axis span{min-width:0}
  .axis span:first-child{justify-self:start}
  .identity span{font-size:16px}
  select:focus-visible{outline:3px solid #0072bc;outline-offset:4px}
  .columns .marked{outline:2px solid var(--ink);outline-offset:1px}
  .columns .missing{height:8px;border-bottom:3px solid var(--no-data);background:var(--no-data-bg)}
  .axis{padding:8px 0;font-size:14px;color:#52575d}
  .axis span{white-space:nowrap;width:max-content}
  .axis span:nth-child(2){grid-column:7;justify-self:center}
  .axis span:nth-child(3){grid-column:13;justify-self:center}
  .axis span:last-child{grid-column:16;justify-self:end}
  @media(max-width:800px){
    :global(header:has(+ .line-report) button.menu){min-width:44px;min-height:44px}
    :global(header:has(+ .line-report) a),.line-report + :global(footer a[href]){display:inline-flex;align-items:center;min-height:44px;min-width:44px}
    :global(header:has(+ .line-report)){padding:8px 0}
    :global(header:has(+ .line-report) nav.menu){gap:0;z-index:5}
    main{padding:48px 0}
    section{padding:30px 0}
    section>h2{margin-bottom:28px}
    .pair>div+div{margin-top:22px}
    .intro>div:first-child{text-align:center}
    .columns{height:180px}
    .intro select{font-size:18px}
    .columns b,.axis{font-size:13px}
    table{font-size:14px}
    th,td{padding:6px 2px}
    .measure{min-width:58px}
  }
</style>
