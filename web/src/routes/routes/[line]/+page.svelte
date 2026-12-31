<script lang="ts">
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { tick } from 'svelte';
  import Header from '../../Header.svelte';
  import Footer from '../../Footer.svelte';
  import Badge from '../../Badge.svelte';
  import Station from '../../Station.svelte';
  import Actions from '../Actions.svelte';
  import Picker from "../Picker.svelte";
  import Profile from '../Profile.svelte';
  import Split from '../Split.svelte';
  import Share from '../Share.svelte';
  import '../../site.css';
  import {count,pct,date,days,hour,when,groups,minimum,stopMinimum,shares,timing,statement,verdict,type Report,type Score} from '../report';
  import type { PageProps } from './$types';
  let { data }:PageProps=$props();
  let report=$state.raw<Report>(), failure=$state(''), retry=$state(0);
  let slow=$state(false),missing=$state(false);
  let share=$state<Share>()!;
  let hourPanel=$state<HTMLDetailsElement>()!;
  let list=$state<HTMLDetailsElement>()!, all=$state(false), network=$state<Score>();
  const few=5;
  async function showAll(){
    all=true;
    await tick();
    list.querySelectorAll<HTMLButtonElement>('th button')[few]?.focus({preventScroll:true});
  }
  function pick(stop:string,target?:string){return choose({stop,period},target)}
  const parts=['Overnight','Morning','Midday','Afternoon','Evening','Late night'];
  const periods=['early','am','mid','pm','eve','late'];
  const ranges=['midnight to 6 am','6 to 9 am','9 am to 3 pm','3 to 7 pm','7 to 10 pm','10 pm to midnight'];
  const base='https://data.howlate.la/';
  $effect(()=>{
    const controller=new AbortController();
    const line=data.line;
    void retry;

    slow=false;
    missing=false;
    const timer=setTimeout(()=>slow=true,3500);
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
        if(signal.aborted)return;
        if(response.status===404){missing=true;failure='No on-time record for '+data.name+' yet.';return}
        if(!response.ok) throw Error();
        const result=await response.json();
        if(!result.directions?.length) throw Error();
        if(signal.aborted)return;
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
    load().finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort()};
  });
  const query=$derived(typeof window!=='undefined'?page.url.searchParams:new URLSearchParams());
  const d=$derived(report?.directions.find(x=>String(x.id)===query.get('dir'))??report?.directions[0]);
  const destinations=$derived(data.to.length?data.to:report?.directions.map(x=>x.to)??[]);
  const ends=$derived(data.ends??destinations.slice().reverse().join(' – '));
  const to=$derived(d?destinations[d.id]??d.to:'');
  const dates=$derived(report?(report.first_day.slice(0,4)===report.last_day.slice(0,4)?date(report.first_day).split(',')[0]:date(report.first_day))+' to '+date(report.last_day):'');
  const sections=$derived(groups(d?.stops??[],data.patterns[d?.id??0]));
  const stops=$derived(sections.flatMap(g=>g.items));
  const cut=$derived(!all&&stops.length>few+2);
  const main=$derived(sections.find(g=>g.name==='Main route')?.items??[]);
  const lowest=$derived(main.slice(0,-1).filter(s=>s.n>=stopMinimum&&!/layover/i.test(s.name)).sort((a,b)=>a.all.ontime-b.all.ontime)[0]);
  const selected=$derived(stops.find(s=>s.id===query.get('stop'))??lowest??stops[0]);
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
  const top=$derived(ranked[0]);
  const bottom=$derived(ranked[ranked.length-1]);
  const topDay=$derived(week.filter(w=>w.x&&w.x.n>=minimum).sort((a,b)=>b.x!.ontime-a.x!.ontime)[0]);
  const hourGroups=parts.map((name,i)=>({name,items:Array.from({length:[6,3,6,4,3,2][i]},(_,j)=>{
    const time=[0,6,9,15,19,22][i]+j;
    return {name:hour(time),id:String(time)};
  })}));
  const timeGroups=[{name:'Any time',items:[{id:'',name:'All days and hours'}]},...parts.map((name,j)=>({name,items:['wk','sa','su'].map((type,i)=>({
    id:type+'-'+periods[j],name:['Weekdays','Saturday','Sunday'][i]+', '+ranges[j]
  }))}))];
  const least=$derived(selected===lowest?'Least on time before the last stop':'');
  const title=$derived(data.name+' on-time record'+' | HowLate.LA');
  const comparison='On time means 1 minute early through 5 minutes late.';
  const summary=$derived('See how often '+data.name+' runs early, on time or late by direction, stop and hour.');
  async function jump(id:string){await tick();document.getElementById(id)?.focus();document.getElementById(id)?.scrollIntoView()}
  function link(params:Record<string,string|number>={}){
    const url=new URL(page.url.pathname,page.url.origin);
    url.searchParams.set('dir',String(d?.id));
    for(const [k,v] of Object.entries(params)) if(v!=='')url.searchParams.set(k,String(v));
    return url.href;
  }
  // Stops differ by direction, so only the hour carries over. Within a direction the stop,
  // its time and the hour are kept together, and moving along a strip adds no history.
  async function choose(params:Record<string,string|number>,target?:string){
    const url=new URL(page.url.href);
    if('hour' in params&&!('day' in params))url.searchParams.delete('day');
    if('dir' in params){all=false;url.searchParams.delete('stop');url.searchParams.delete('period')}
    else url.searchParams.set('dir',String(d?.id));
    for(const [k,v] of Object.entries(params)) if(v==='')url.searchParams.delete(k);else url.searchParams.set(k,String(v));
    await goto(url,{reset:false,replaceState:!('dir' in params)});
    if(target) jump(target);
  }
  function selectHour(hour:number){
    hourPanel.open=true;
    return choose({hour},'hour-choice');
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
  function cite(){
    if(!d)return;
    const summaryText=d.n>=minimum?statement(d.all).slice(0,-1)+' ('+count(d.n)+' timed of '+count(d.sched)+' scheduled).':count(d.n)+' timed arrivals of '+count(d.sched)+' scheduled (too few to score).';
    return 'HowLate.LA, '+data.name+' toward '+to+', '+dates+'. '+summaryText+' '+link()+' (CC BY 4.0)';
  }
</script>
<svelte:head>
  <link rel="preconnect" href="https://data.howlate.la" crossorigin="anonymous"/>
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
<main class={['line-report',{failed:failure}]} style:--route={data.r.color}>
  <header class="identity">
    <h1 aria-label={data.name}>
      {#if data.name.startsWith('Line ')}Line{/if}
      <Badge r={data.r}/>
      {#if !data.name.startsWith('Line ')}Line{/if}
    </h1>
    <p>{ends}{#if data.via}<span>{data.via}</span>{/if}</p>
  </header>
  <div class="sr-only" role="status">{failure||(d?(d.n<minimum?'Too little data to judge '+data.name:statement(d.all)):'Loading '+data.name)}</div>
  <section>
    <div class={['intro pair',{message:failure||(d&&d.n<minimum)}]}>
      <div>
        {#if !failure}<Picker inline label="Direction" value={String(d?.id??query.get('dir')??0)} groups={[{name:'Direction',items:destinations.map((name,id)=>({id:String(id),name}))}]} onpick={dir=>choose({dir})}/>{/if}
        {#if failure}
          <h2>{missing?'No record yet':'Couldn’t load '+data.name}</h2>
        {:else if !d}
          <div class="headline skeleton" aria-hidden="true"><em></em><span>of timed arrivals were on time.</span></div>
        {:else if d.n<minimum}
          <h2>Too little data to judge {data.name} yet.</h2>
        {:else}
          <h2><em class={{low:d.all.ontime<50}}>{pct(shares(d.all)[1])}</em> of timed arrivals were on time.</h2>
        {/if}
      </div>
      <div>
        {#if failure}
          <p>{missing?'We haven’t published arrival times for '+data.name+' yet.':'Check your connection and try again.'}</p>
          {#if !missing}<button class="retry" onclick={()=>retry++}>Try again</button>{/if}
        {:else if !d}
          <div class="skeleton" aria-hidden="true">
            <Split/>
            <p class="note ghost">{comparison} Across all Metro {data.r.rail?'trains':'buses'}, ––% were on time.</p>
            <div class="wait">{#if slow}Still waiting for arrival data…{/if}</div>
          </div>
        {:else if d.n<minimum}
          <p>We timed only {count(d.n)} arrivals toward {to}.</p>
        {:else}
          <Split score={d.all}/>
          <p class="note">{comparison} <span class={{unready:!network}}>Across all Metro {data.r.rail?'trains':'buses'}, {network?pct(shares(network)[1]):'––%'} were on time.</span></p>
          {@render send('Share this line',d.all,d.n,'',{})}
        {/if}
      </div>
    </div>
    </section>
    {#if !d&&!failure}
      <section class="skeleton stop-shell" aria-hidden="true">
        <h2 class="scope">By stop</h2><div class="pair">
        <div class="skeleton-control"><div class="control">At<div class="ghost"></div></div><div class="ghost answer"></div></div>
        <div><Split/><p class="ghost">You could miss the bus even if you arrive on schedule.</p><div class="wait"></div></div>
        </div>
      </section>
      <section class="skeleton hours-shell" aria-hidden="true">
        <h2 class="scope">By day and hour</h2><div class="pair">
        <div><div class="ghost answer"></div><p class="ghost">Least often on time Thursdays at 5 pm.</p>
          <div class="week-shell">{#each days as _}<i></i>{/each}</div>
        </div>
        <div><h3 class="ghost">How often was {data.name} on time on Mondays?</h3>
          <div class="chart"><div class="edge">100%</div><div class="plot"><div class="columns">{#each daytime as _}<i></i>{/each}</div></div><div class="edge">0%</div></div>
          <div class="axis"><span>Noon</span></div><div class="wait"></div>
        </div>
        </div>
      </section>
    {:else if d&&report}
    {#if d.n>=minimum}
      <section>
        <div id="stop" tabindex="-1">
          <h2 class="scope">By stop</h2>
          <div class={selected.n<stopMinimum?'thin':'pair'}>
          <div>
          <Picker label="Stop" value={selected.id} groups={sections} onpick={id=>pick(id)}/>
          {#if selected.n>=stopMinimum}
            <h3 class="result" aria-live="polite">{verdict(selected.all)}</h3>
          {:else}
            <h3 class="result" aria-live="polite">Not enough data yet</h3>
          {/if}
          </div>
          <div>
          {#if selected.n>=stopMinimum}
            <Split score={selected.all}/>
            {#if /layover/i.test(selected.name)}<p>This is a layover. Check where to board.</p>
            {:else if shares(selected.all)[0]>=30}<p>You could miss the {data.r.rail?'train':'bus'} even if you arrive on schedule.</p>
            {:else if selected.all.pct5>=25}<p>Leave extra time if you can’t be late.</p>{/if}
            {@render send('Share this stop',selected.all,selected.n,selected.name,{stop:selected.id},least)}
          {:else}
            <p>We timed {count(selected.n)} {selected.n===1?'arrival':'arrivals'}. We need {stopMinimum}.</p>
            <div class="needed" aria-hidden="true"><i style:width={selected.n/stopMinimum*100+'%'}></i></div>
          {/if}
          </div>
          </div>
          {#if selected.n>=stopMinimum}
            <details class="period" open={!!period}>
              <summary>Check when you ride</summary>
              <div class="body pair">
              <div><Picker label="When" value={period} groups={timeGroups} onpick={period=>choose({stop:selected.id,period})}/></div>
              <div aria-live="polite">
                {#if cell&&n>=stopMinimum}
                  <p>{timing(cell)} <span class="line">{pct(cell.pct5)} ran over 5 minutes late.</span></p>
                  <p>Based on {count(n)} timed arrivals. {period?'Early and on-time shares cover all hours.':''}</p>
                {:else}<p>Not enough timed arrivals for this period.</p>{/if}
              </div>
              </div>
            </details>
          {/if}
          <details bind:this={list}>
            <summary>Compare stops</summary>
            <div class="body">
            {#if lowest}
              <h3>{lowest.name} was least often on time before the last stop on the main route.</h3>
              <p>{pct(shares(lowest.all)[0])} early, {pct(shares(lowest.all)[1])} on time and {pct(shares(lowest.all)[2])} late.</p>
              {#if main.length>=12}
                <p>Share on time toward {to}. The square marks {lowest.name}.</p>
                <Profile stops={main} marked={lowest}/>
              {/if}
            {/if}
            {#each cut?sections.slice(0,1):sections as g}
              <table class={{track:g.track,cut}}>
                <caption>{g.name} toward {to}</caption>
                <thead><tr><th>Stop</th><th>Early</th><th>On time</th><th>Late</th></tr></thead>
                <tbody>
                  {#each cut?g.items.slice(0,few):g.items as s}
                    <tr>
                      <th scope="row">{#if g.track}<Station/>{/if}<button onclick={()=>{list.open=false;pick(s.id,'stop')}}>{s.name}</button></th>
                      {#if s.n>=stopMinimum}
                        <td>{pct(shares(s.all)[0])}</td><td>{@render bar(s.all)}</td><td>{pct(shares(s.all)[2])}</td>
                      {:else}<td colspan="3">Not enough data</td>{/if}
                    </tr>
                  {/each}
                </tbody>
              </table>
            {/each}
            </div>
            {#if cut}<button class="row" onclick={showAll}>Show all stops</button>{/if}
          </details>
        </div>
      </section>
      <section>
        <div id="hours" tabindex="-1">
          <h2 class="scope">By day and hour</h2>
          <div class="pair">
          <div>
          {#if ranked.length>1}
            <h3 class="result">Most often on time <em>{when(top.h)}</em>.</h3>
            <p>Least often on time {when(bottom.h)}.</p>
          {:else}<p>Too few hours to rank.</p>{/if}
          <Picker inline label="Day" value={String(day)} groups={[{name:'Day',items:days.map((name,i)=>({name,id:String(i)}))}]} onpick={changeDay}/>
          </div>
          <div>
          <h3>How often was {data.name} on time on {days[day]}s?</h3>
          {#if best&&worst}
            <div class="chart">
              <div class="edge">100% <span>Early or late</span></div>
              <div class="plot">
              <div class="columns">
                {#each daytime as x,i}
                  {#if x&&x.n>=minimum}
                    <i class={{marked:query.has('hour')&&x.h===h}}>
                      <span style:height={pct(shares(x)[1])}></span>
                      <span class="sr-only">{hour(x.h)}, {pct(shares(x)[1])} on time</span>
                    </i>
                  {:else}
                    <i class="missing"><span class="sr-only">{hour(day*24+6+i)}, too few arrivals</span></i>
                  {/if}
                {/each}
              </div>

              {#if best!==worst&&best.ontime!==worst.ontime}
                {#each [best,worst] as x,i}
                  <div class={['tag',{low:i===1}]} style:--x={'calc('+(daytime.indexOf(x)+.5)*100/16+'% + '+((daytime.indexOf(x)+.5)*3/16-1.5)+'px)'}>
                    <b>
                    {i?'Lowest':'Highest'} · {hour(x.h)}, {pct(shares(x)[1])}
                    </b>
                  </div>
                {/each}
              {/if}
              </div>
              <div class="edge bottom">0% <span>On time</span></div>
            </div>
            <div class="axis" aria-hidden="true"><span>6 am</span><span>Noon</span><span>6 pm</span><span>9 pm</span></div>
            {#if daytime.some(x=>!x||x.n<minimum)}<p class="note">A dash means too few timed arrivals.</p>{/if}
          {:else}<p>Too few timed arrivals on {days[day]}s to compare hours.</p>{/if}
          {#if chosen&&chosen.n>=minimum}
              {@render send('Share '+when(h),chosen,chosen.n,when(h),{hour:h},ranked.length>1&&chosen===top?'Most on time from 6 am to 10 pm':ranked.length>1&&chosen===bottom?'Least on time from 6 am to 10 pm':'')}
          {/if}
          </div>
          </div>
          <details bind:this={hourPanel} open={query.has('hour')}>
            <summary id="hour-choice">Check one hour</summary>
            <div class="body pair">
            <div class="chooser">
            <Picker label="Hour" value={String(h%24)} groups={hourGroups} onpick={id=>choose({hour:day*24+Number(id)})}/>
            {#if ranked.length>1}
              <div class="ranks">
                {#each [top,bottom] as x,i}
                  <button class="rank" onclick={()=>choose({hour:x.h})}>{i?'Worst':'Best'} · {when(x.h)}</button>
                {/each}
              </div>
            {/if}
            </div>
            <div>
            {#if chosen&&chosen.n>=minimum}
              <h3>{when(h)} · {pct(shares(chosen)[1])} on time</h3>
              <Split score={chosen}/>
              <p>{timing(chosen)} <span class="line">Based on {count(chosen.n)} timed arrivals.</span></p>
            {:else}<p>{chosen?'Too few timed arrivals at this hour.':'No timed arrivals at this hour.'}</p>{/if}
            </div>
            </div>
            <details>
              <summary>Compare {hour(h)} across the week</summary>
              <div class="body">
              <table>
                <caption>{topDay?topDay.day+' was most often on time at '+hour(h):'Not enough data at '+hour(h)}</caption>
                <tbody>{#each week as {day:name,key,x}}
                  <tr><th scope="row"><button onclick={()=>choose({hour:key})}>{name}</button></th>
                    <td>{#if x&&x.n>=minimum}{@render bar(x)}{:else}Not enough data{/if}</td></tr>
                {/each}</tbody>
              </table>
              </div>
            </details>
          </details>
          <details>
            <summary>All hours, including overnight</summary>
            <div class="body">
            <table>
              <caption>{days[day]} toward {to}</caption>
              <thead><tr><th>Hour</th><th>Early</th><th>On time</th><th>Late</th></tr></thead>
              <tbody>{#each Array(24) as _,i}
                <tr><th scope="row"><button onclick={()=>selectHour(day*24+i)}>{hour(i)}</button></th>
                  {#each [hours.get(day*24+i)] as x}
                    {#if x&&x.n>=minimum}{#each shares(x) as value}<td>{pct(value)}</td>{/each}
                    {:else}<td colspan="3">Not enough data</td>{/if}
                  {/each}
                </tr>
              {/each}</tbody>
            </table>
            </div>
          </details>
        </div>
      </section>
    {/if}
    <section>
      <div>
        <h2 class="scope" id="method">How we count</h2>
        <p>We count arrivals at stops. One trip can contribute many arrivals.</p>
      </div>
        <details>
          <summary>Totals, citation and data</summary>
          <div class="body counts">
          <p>{data.name} toward {to} · {dates}</p>
          <table>
            <caption>Arrivals toward {to}</caption>
            <tbody>
              {#each [['Scheduled',d.sched],['Timed',d.n],['Estimated within timed',d.all.est],['Missing',d.sched-d.n]] as pair}
                <tr><th scope="row">{pair[0]}</th><td>{count(Number(pair[1]))}</td></tr>
              {/each}
            </tbody>
          </table>
          <div>
          <p>We compare live positions with the timetable at every scheduled arrival. Metro checks buses at selected stops and trains at the end of the line.</p>
          <p>Estimated arrivals fall between position reports. Missing data alone can’t show a cancellation. We need {minimum} timed arrivals per direction or hour and {stopMinimum} per stop or time period.</p>
          <p>Results are published under CC BY 4.0. A saved link opens the latest report.</p>
          {#key d}<Actions {download} text={cite()??''}/>{/key}
          </div>
          </div>
        </details>
    </section>
    <Share bind:this={share} name={data.name} r={data.r} {to} {dates}/>
  {/if}
</main>
<Footer/>
<style>
  main{width:100%;max-width:62rem;margin-inline:auto;--space:24px;--break:64px;padding:56px 0 var(--break);overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
  h1,h2,h3,p{margin:0;text-wrap:pretty}
  h1,h2,h3{letter-spacing:-.035em;line-height:1.08;text-wrap:balance}
  h1,h2{font-size:clamp(32px,4vw,52px)}
  h3{font-size:22px;margin:24px 0 12px}
  p{font-size:18px;line-height:1.5;margin:12px 0}
  em{font-style:normal;color:var(--on-time-text)}
  em.low{color:var(--ink)}
  .identity{display:flex;flex-direction:column;text-align:center;gap:12px;border:none;padding:0}
  .identity p{margin:0}
  .identity span{display:block}
  h1{display:flex;align-items:center;gap:12px}
  h1 :global(.line-badge){--size:1.7em;font-size:.65em;padding-inline:.22em}
  :global(body:has(.line-report)){display:flex;flex-direction:column;min-height:100svh}
  .line-report + :global(footer){margin-top:auto}
  section{margin-top:var(--break)}
  section:first-of-type{margin-top:40px}
  .scope{display:flex;align-items:center;gap:20px;margin-bottom:var(--space);font-size:28px;line-height:1.15;letter-spacing:-.025em}
  .scope::after{content:"";height:1px;flex:1;background:#93989e}
  .intro h2,#stop .pair .result{margin:16px 0 0}
  .pair>div{min-width:0}
  .pair>div>:first-child,.counts table,.counts>p{margin-top:0}
  .pair>div>:last-child,.counts table,.counts>p{margin-bottom:0}
  .pair,.counts{display:grid;gap:var(--space);grid-template-columns:minmax(0,1fr);align-items:start}
  @media(min-width:801px){
    .pair,.counts{grid-template-columns:minmax(0,42fr) minmax(0,54fr);column-gap:5%}
    .intro.pair:not(.message)>div+div,.pair:has(>div:first-child>:global(.picker),>.skeleton-control)>div+div{padding-top:10px}
    .counts{grid-template-rows:auto 1fr;row-gap:12px}
    .counts table{grid-column:1;grid-row:1/3}
    .counts>p,.counts>div{grid-column:2}
    .line{display:block}
    .track th:first-child{width:55%!important}
    table:not(.track):has(.measure) th:first-child{width:46.5625%}
    table:not(.track):has(.measure) td{padding-left:0}
  }
  button,summary{min-height:44px;cursor:pointer;color:var(--ink);text-underline-offset:4px}
  button{text-decoration:underline}
  button:hover{text-decoration-thickness:2px}
  button:active{background:var(--rule)}
  .send{display:block;color:var(--ink);font-weight:700;margin:0}
  .note{font-size:16px;color:#52575d;margin:12px 0}
  .pair:not(.body)+details,.thin+details,section>div+details{margin-top:var(--space)}
  details,summary,.row{border-top:1px solid var(--rule)}
  details>summary{border-top:0}
  details:last-child,.row,details[open]>summary{border-bottom:1px solid var(--rule)}
  details[open]:has(>.row:last-child){border-bottom:0}
  details details{margin-left:var(--space)}
  details details:last-child{border-bottom:0}
  details[open]>summary{background:#f0f1f2}
  summary,.row{position:relative;isolation:isolate;display:flex;justify-content:space-between;align-items:center;gap:16px;width:100%;min-height:56px;padding:0 12px;font-weight:700;text-align:left;text-decoration:none;list-style:none}
  summary::before,.row::before{content:'';position:absolute;inset:0;z-index:-1}
  summary:focus-visible,.row:focus-visible{z-index:1}
  summary:hover::before,.row:hover::before{background:#ebedef}
  summary:active::before,.row:active::before{background:var(--rule)}
  summary::-webkit-details-marker{display:none}
  summary::after,.row::after{content:'';flex:none;width:9px;height:9px;margin-right:2px;border:solid currentColor;border-width:0 2px 2px 0;transform:rotate(-45deg)}
  details[open]>summary::after{translate:0 2px;transform:rotate(-135deg)}
  #hour-choice{scroll-margin-top:var(--space)}
  .body{padding:var(--space) 0}
  @media(prefers-reduced-motion:no-preference){
    summary::after{transition:transform 160ms ease-out,translate 160ms ease-out}
    /* Keep long tables anchored. Only the short period answer expands in height. */
    @supports (interpolate-size:allow-keywords) and selector(details::details-content){
      .period::details-content{
        interpolate-size:allow-keywords;
        height:0;
        overflow:clip;
        overflow-clip-margin:6px;
        transition:height 180ms ease-out,content-visibility 180ms allow-discrete;
      }
      .period[open]::details-content{height:auto}
    }
    details:not(.period)[open]>.body{animation:reveal 160ms ease-out}
  }
  @keyframes reveal{from{opacity:.55}}
  .body h3{margin:0 0 16px;max-width:46rem}
  .body>:first-child,.body>div>:first-child,.body table:first-child{margin-top:0}
  .body>:last-child,.body>div>:last-child{margin-bottom:0}
  .ranks{margin-top:12px}
  .track.cut tbody tr:last-child th[scope=row]::before{content:'';position:absolute;top:50%;left:6px;width:5.6px;height:calc(50% + var(--space) + 1px);background:var(--route)}
  table{border-collapse:collapse;width:100%;margin:24px 0;font-size:16px}
  th,td{text-align:right;border-bottom:1px solid var(--rule);padding:10px 12px}
  .body>table:last-child tbody tr:last-child :is(th,td){border-bottom:0}
  tr>:first-child{padding-left:0}
  tr>:last-child{padding-right:0}
  thead th,td:not([colspan]){white-space:nowrap}
  th button{overflow-wrap:anywhere}
  table:has(.measure) th:first-child{width:45%}
  th:first-child,caption,th button{text-align:left}
  th button{width:100%}
  caption{letter-spacing:-.015em;font-weight:bold;font-size:18px;margin-bottom:12px}
  .track tbody th{position:relative;padding-left:28px}
  .track :global(.station){position:absolute;left:0;top:calc(50% - 9px);z-index:1}
  .track tr:not(:last-child) th[scope=row]::before{content:'';position:absolute;top:50%;left:6px;width:5.6px;height:calc(100% + 1px);background:var(--route)}
  .measure{display:block;position:relative;min-width:72px;padding-bottom:11px}
  .measure i{position:absolute;bottom:0;left:0;height:7px;background:var(--on-time)}
  table:not(.track) .measure{display:grid;grid-template-columns:minmax(0,1fr) 3em;align-items:center;padding-bottom:0}
  table:not(.track) .measure i{position:static}
  .columns,.axis{display:grid;grid-template-columns:repeat(16,minmax(0,1fr));gap:3px}
  .chart{position:relative;margin-top:18px;--warm:#f8dbb3}
  .columns{height:180px}
  .columns i{background:var(--warm);position:relative;display:flex;align-items:end}
  .columns i>span:first-child:not(.sr-only){width:100%;background:var(--on-time)}
  .edge{display:flex;justify-content:space-between;font-size:14px;font-weight:bold;align-items:center;padding:5px 0}
  .edge span{display:flex;align-items:center;gap:6px}
  .edge span::before{content:'';width:13px;height:13px;background:var(--warm)}
  .bottom span::before{background:var(--on-time)}
  .plot{position:relative}
  .plot:has(.tag){padding-block:42px}
  .tag{position:absolute;top:6px;left:0;right:0;font-size:14px;line-height:24px}
  .tag b{display:block;text-align:center;border-radius:5px;width:150px;background:var(--ink);color:white;margin-left:clamp(0px,calc(var(--x) - 75px),100% - 150px)}
  .tag.low{top:auto;bottom:6px}
  .tag::after{content:'';position:absolute;left:var(--x);transform:translateX(-50%);border:6px solid transparent;top:100%;border-top-color:var(--ink)}
  .tag.low::after{top:auto;bottom:100%;border-color:transparent transparent var(--ink)}
  .ranks{display:grid;justify-items:start}
  .intro h2 em,.headline em{display:block;font-size:1.65em;letter-spacing:-.06em;margin-bottom:8px}
  h2:not(.scope),.result,.answer,.headline{font-size:clamp(34px,3.25vw,46px)}
  .result{margin:0}
  .headline{font-weight:700;letter-spacing:-.035em;line-height:1.08;text-wrap:balance;margin:16px 0 0;color:transparent}
  .headline em{width:2.2em;height:1.08em;background:#e8eaec;border-radius:6px}
  .headline span{background:#e8eaec;border-radius:5px;box-decoration-break:clone;box-shadow:inset 0 5px var(--paper),inset 0 -5px var(--paper)}
  .unready{visibility:hidden}
  .ghost,.week-shell i,.skeleton .columns i{background:#e8eaec;border-radius:5px}
  .control{display:flex;align-items:center;gap:8px;font-size:19px;color:#52575d;margin-bottom:16px}
  .control .ghost{flex:1;height:44px}
  .answer{line-height:1.08;width:90%;height:2lh}
  .skeleton .plot{padding-block:42px}
  .skeleton :is(.edge,.axis,.ghost){color:transparent}
  .wait{height:44px;display:flex;align-items:center;color:#52575d}
  .week-shell{display:flex;flex-wrap:wrap;padding:3px;margin-top:var(--space)}
  .week-shell i{flex:1 0 44px;height:44px;border:2px solid var(--paper)}
  @media(max-width:356px),(min-width:801px) and (max-width:839px){.week-shell i{flex-basis:25%}}
  .stop-shell,.hours-shell{padding-bottom:calc(var(--space) + 115px)}
  .message,.thin{text-align:center;display:block}
  .message>div{max-width:35rem;margin-inline:auto}
  .message>div+div,.thin>div+div{margin-top:12px}
  .message h2,.thin .result{margin:var(--space) auto 0}
  .message :global([role=radiogroup]),.thin :global(.picker){width:min(100%,26rem);margin-inline:auto}
  .failed{display:flex;flex-direction:column;min-height:calc(100svh - 72px);padding-bottom:0}
  .failed section:first-of-type{flex:1;display:grid;align-items:center;margin:0;border:0;padding:0}
  .failed .message h2{margin:0}
  .needed{width:252px;height:8px;margin:16px auto 0;background:var(--no-data-bg)}
  .needed i{display:block;height:100%;background:var(--no-data)}
  #stop:focus-visible,#hours:focus-visible{outline-offset:16px;scroll-margin-top:31px}
  .retry{padding:0 22px;background:var(--ink);color:white;text-decoration:none;border-radius:24px}
  .retry:hover{background:#42484e}
  .skeleton .note{color:transparent}
  .axis span{min-width:0}
  .axis span:first-child{justify-self:start}
  .identity span{font-size:16px}
  .columns .marked{outline:2px solid var(--ink);outline-offset:1px}
  .columns .missing{background:var(--no-data-bg)}
  .missing::after{content:"";position:absolute;top:50%;left:15%;width:70%;border-top:3px solid var(--no-data)}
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
    main{--break:48px;--space:20px;padding-top:48px}
    section:first-of-type{margin-top:32px}
    .scope{font-size:26px}
    .failed{min-height:calc(100svh - 61px)}
    #stop:focus-visible,#hours:focus-visible{outline-offset:12px;scroll-margin-top:27px}
    h2:not(.scope),.result,.answer,.headline{font-size:32px}
    .columns{height:158px}
    .axis{font-size:13px}
    table{font-size:14px}
    th,td{padding:6px clamp(3px,calc(8vw - 22px),8px)}
    .measure{min-width:58px}
  }
</style>
