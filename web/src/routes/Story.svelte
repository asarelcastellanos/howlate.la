<script lang="ts">
  import Loading from './Loading.svelte';
  import { reveal } from './reveal';
  import WeeklyChart from './WeeklyChart.svelte';
  import { BusFront, TramFront, ArrowDown, ArrowUp } from '@lucide/svelte';
  import { arrival, dateLabel, type Report } from './homeData';
  let { report, failed, retry }:{ report?:Report; failed:boolean; retry:()=>void } = $props();
  const week = $derived(report?.week ?? []);
  const first = $derived(week[0]);
  const last = $derived(week[6]);
  const gap = $derived(report && report.bus.pct5 !== null && report.rail.pct5 !== null
    ? report.bus.pct5 - report.rail.pct5 : null);
  function groups(onTime:number,late:number) {
    // Allocate the remaining dots by fractional part so each grid sums to 100.
    const values = [Math.max(0,100-onTime-late),onTime,late];
    const totals = values.map(Math.floor);
    const order = [0,1,2].sort((a,b)=>(values[b]-totals[b])-(values[a]-totals[a]));
    const left = 100-totals[0]-totals[1]-totals[2];
    for (const i of order.slice(0,left)) totals[i]++;
    return ['early','on time','late'].map((label,i)=>({label,count:totals[i],style:['early','timed','late'][i]}));
  }
  const summary = $derived.by(()=>{
    if (report?.sample || week.length!==7 || week.some(d=>d.bus.med===null || d.rail.med===null)) return '';
    const rail = week.filter(d=>Math.abs(d.rail.med!)<Math.abs(d.bus.med!)).length;
    const bus = week.filter(d=>Math.abs(d.bus.med!)<Math.abs(d.rail.med!)).length;
    if (rail===bus) return '';
    return (rail>bus?'Trains':'Buses')+' were closer to schedule on '+Math.max(rail,bus)+' of the 7 days, based on median arrival times.';
  });
</script>

{#snippet pending(loading:string)}
  {#if failed}
    <p>Could not load the latest Metro data.</p>
    <button onclick={retry}>Try again</button>
  {:else}
    <div class="pending"><Loading label={loading}/></div>
  {/if}
{/snippet}

<section class="chapter" id="how-late" aria-labelledby="comparison">
  <a class="previous" href="#top"><ArrowUp size={17}/> Find a line</a>
  <div class="report">
    <h2 id="comparison">Bus vs. Rail</h2>
    {#if report}
      <p class="takeaway">
        {#if gap !== null && gap !== 0}
          Since we started tracking Metro, {gap>0 ? 'buses' : 'trains'} have been more likely to arrive over five minutes late.
        {:else}
          Here’s how buses and trains have performed since we started tracking Metro.
        {/if}
      </p>
      <p class="key">Out of every 100 arrivals</p>
      <div class="modes" {@attach reveal}>
        {#each [report.bus, report.rail] as data, i}
          <div>
            <h3>{#if i === 0}<BusFront/> Metro Bus{:else}<TramFront/> Metro Rail{/if}</h3>
            {#if data.ontime !== null && data.pct5 != null}
              <strong>{data.ontime.toFixed(1)}%</strong> <span aria-describedby="on-time-note">on time<sup aria-hidden="true">*</sup></span>
              <div class="dots" aria-hidden="true">
                {#each groups(data.ontime,data.pct5) as group}
                  {#each Array(group.count) as _}<i class={group.style}></i>{/each}
                {/each}
              </div>
              <div class="counts">
                {#each groups(data.ontime,data.pct5) as group}
                  <span><i class={group.style}></i><b>{group.count}</b> {group.label}</span>
                {/each}
              </div>
            {:else}<p>No data</p>{/if}
            <div class="median">Median arrival <b>{arrival(data.med)}</b></div>
          </div>
        {/each}
      </div>
      <p class="note" id="on-time-note"><span aria-hidden="true">*</span> We count an arrival as on time if it’s no more than 1 minute early or 5 minutes late. We exclude the first stop of each trip.</p>
    {:else}
      {@render pending('Metro arrivals')}
    {/if}
  </div>
  <a class="continue" href="#this-week">This week on Metro <ArrowDown size={17}/></a>
</section>

<section class="chapter" id="this-week" aria-labelledby="weekly">
  <a class="previous" href="#how-late"><ArrowUp size={17}/> Bus vs. Rail</a>
  <div class="report">
    <h2 id="weekly">This week on Metro</h2>
    {#if !report}
      {@render pending('Weekly delays')}
    {:else if week.length}
      <p class="dates">Median arrival delay · {dateLabel(first.service_date)} to {dateLabel(last.service_date,true)}</p>
      {#if report.sample}<p class="sample">Sample data · These delays are simulated.</p>{/if}
      {#if summary}<p class="takeaway">{summary}</p>{/if}
      <WeeklyChart {week} sample={report.sample}/>
    {:else}
      <p>Weekly delays are unavailable right now.</p>
    {/if}
  </div>
  <a class="continue" href="#downtown">Explore the map <ArrowDown size={17}/></a>
</section>

<style>
  .chapter {
    min-height:100svh;
    position:relative;
    display:grid;
    place-items:center;
    padding:calc(var(--nav-space) + 14px) 7vw;
    text-align:center;
    pointer-events:none;
  }
  .report:has(.pending) { display:grid; gap:26px }
  .pending { display:grid; place-items:center }
  .report { width:min(100%,860px); min-width:0; pointer-events:auto }
  h2 { margin:0; font-size:clamp(36px,5.2vw,78px); line-height:1.04; letter-spacing:-.045em; text-wrap:balance }
  .dates { margin:18px auto 0; text-wrap:balance; font-size:clamp(16px,1.45vw,20px); color:#424950 }
  sup { font-size:.8em; line-height:0 }
  #comparison + .takeaway { max-width:52ch }
  .takeaway { margin:16px auto 0; font-size:clamp(17px,1.6vw,23px); line-height:1.35; font-weight:600; text-wrap:balance }
  .modes { margin:24px auto 18px; display:grid; grid-template-columns:1fr 1fr; max-width:650px; font-variant-numeric:tabular-nums; font-size:clamp(14px,1.4vw,17px) }
  .modes>div+div { border-left:1px solid #b6bdc1 }
  h3 { font-size:clamp(17px,1.8vw,24px); margin:0 0 6px; display:flex; gap:6px; align-items:center; justify-content:center; letter-spacing:-.025em }
  h3 :global(svg) { width:1.1em; height:1.1em }
  strong { font-size:clamp(23px,3.6vw,46px); letter-spacing:-.045em }
  .median { margin-top:12px }
  .median b { font-size:clamp(17px,1.5vw,22px); letter-spacing:-.035em }
  .counts { display:grid; gap:4px; text-align:left; width:fit-content; margin:auto }
  .counts i { width:11px; display:inline-block; margin-right:8px }
  .counts b { display:inline-block; min-width:1.4em }
  .dots { margin:14px auto; width:min(75%,22svh,210px); display:grid; grid-template-columns:repeat(10,1fr); gap:clamp(3px,.52svh,6px) }
  i { border-radius:50%; aspect-ratio:1; box-shadow:inset 0 0 0 1px #00000012 }
  .early { background:var(--early) }
  .timed { background:var(--timed) }
  .late { background:var(--late) }
  .key,.note { margin:0 auto; max-width:68ch; text-wrap:balance; line-height:1.45 }
  .note { font-size:12px; color:#555e66 }
  .key { font-size:15px; color:#434c53; margin-top:8px; font-weight:600 }
  button { text-decoration:underline; min-height:44px }
  .sample { margin:12px 0 0; font-size:15px; font-weight:600; color:#52575d }
  @media(max-width:650px) {
    .chapter { padding-inline:5vw }
    .key { font-size:14px }
    .median b { display:block }
    .takeaway { font-size:16px }
  }
  @media(max-height:900px) {
    .modes { margin-block:18px }
    .dates,.takeaway,.sample { margin-top:10px }
    .dots { margin-block:10px; width:min(74%,17svh) }
    h2 { font-size:clamp(34px,min(9vw,7svh),58px) }
  }
  @media(max-height:710px) and (max-width:650px) {
    .modes { margin-block:12px }
    .counts { gap:2px }
    .median { margin-top:8px }
  }
  @media(max-height:620px) and (max-width:650px) {
    h2 { font-size:30px }
    .takeaway { font-size:15px }
    .key { font-size:13px; line-height:1.35 }
    .modes { margin-block:8px }
    .chapter { padding-block:calc(var(--nav-space) + 8px) }
    .dots { margin-block:6px; width:14svh }
    .median { margin-top:4px }
  }
</style>
