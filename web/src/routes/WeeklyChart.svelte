<script lang="ts">
  import { reveal } from './reveal';
  import { arrival, dateLabel, enoughCoverage, focusDay, measured, partial, type Day } from './homeData';
  let { week }:{week:Day[]} = $props();
  const modes = ['bus','rail'] as const;
  const delays = $derived(week.flatMap(day=>[day.bus.med??0,day.rail.med??0]));
  const high = $derived(Math.max(0,...delays));
  const low = $derived(Math.min(0,...delays));
  const step = $derived([15,30,60,120,300,600].find(n=>(high-low)<=4*n) ?? Math.ceil((high-low)/240)*60);
  const bottom = $derived(Math.floor(low/step)*step);
  const top = $derived(Math.max(bottom+step,Math.ceil(high/step)*step));
  const ticks = $derived(Array.from({length:1+(top-bottom)/step},(_,i)=>bottom+i*step));
  const weekday = (date:string) => new Date(date+'T12:00:00-08:00').toLocaleDateString('en-US',{weekday:'short',timeZone:'America/Los_Angeles'});
  const y = (delay:number) => 100*(top-delay)/(top-bottom);
  let selected = $state<number>();
  const current = $derived(selected ?? focusDay(week));
  const day = $derived(week[current]);
  const incomplete = $derived(week.some(item=>partial(item.bus) || partial(item.rail)));
  function axis(value:number) {
    if (value===0) return 'Schedule';
    const minutes = Math.floor(Math.abs(value)/60);
    const seconds = Math.abs(value)%60;
    return (value<0?'−':'+' ) + (minutes ? minutes+'m' : '') + (seconds ? seconds+'s' : '');
  }
</script>

<div class="trend">
  <div class="reading" aria-live="polite">
    <b>{dateLabel(day.service_date)}</b>
    {#each modes as mode}
      <div>
        <span><i class={mode}></i>{mode==='bus'?'Bus':'Rail'}</span>
        <strong>{arrival(day[mode].med)}</strong>
      </div>
    {/each}
  </div>
  <div class="plot" {@attach reveal}>
    {#each ticks as tick}
      <div class={['gridline',{zero:tick===0}]} style:top={y(tick)+'%'}><span>{axis(tick)}</span></div>
    {/each}
    <div class="guide" style:transform={'translateX(' + (current+.5)*100 + '%)'}></div>
    <svg viewBox="0 0 700 100" preserveAspectRatio="none" aria-hidden="true">
      {#each modes as mode}
        {#each week as item,i}
          {#if i>0 && week[i-1][mode].med!==null && item[mode].med!==null}
            <line style:--day={i} class={[mode,{partial:partial(week[i-1][mode]) || partial(item[mode])}]} x1={100*i-50} x2={100*i+50} y1={y(week[i-1][mode].med!)} y2={y(item[mode].med!)} />
          {/if}
        {/each}
      {/each}
    </svg>
    <div class="targets">
      {#each week as item,i}
        <button style:--day={i} type="button" aria-pressed={i===current}
          aria-label={dateLabel(item.service_date)+', bus '+arrival(item.bus.med)+', rail '+arrival(item.rail.med)
            +(partial(item.bus) || partial(item.rail) ? ', partial data' : '')}
          onpointermove={e=>{if(e.pointerType==='mouse' && (e.movementX || e.movementY)) selected=i}} onclick={()=>selected=i} onfocus={()=>selected=i}>
          {#each modes as mode}
            {#if item[mode].med!==null}<i class={[mode,{partial:partial(item[mode])}]} style:top={y(item[mode].med!)+'%'}></i>{/if}
          {/each}
          <time datetime={item.service_date}>{weekday(item.service_date)}<span>{Number(item.service_date.slice(-2))}</span></time>
        </button>
      {/each}
    </div>
  </div>
  <p>Choose a day to compare median arrivals.<br/>We measured {measured('bus',day.bus)} and {measured('rail',day.rail)}.
    {#if day.bus.est}<br/>{day.bus.est.toLocaleString('en-US')} bus arrivals are estimated between location reports.{/if}
    {#if incomplete}<br/>Faded points cover less than {enoughCoverage}% of scheduled arrivals, so they may not reflect the whole day.{/if}
  </p>
</div>

<style>
  .trend { margin:24px auto 0; max-width:760px; --bus:#20272c; --rail:#4e6270; font-variant-numeric:tabular-nums }
  .reading { display:flex; align-items:center; justify-content:center; gap:clamp(16px,4vw,56px); border-block:1px solid #b4bdc2; padding:12px 0 }
  .reading b { font-size:clamp(17px,1.8vw,24px) }
  .reading div { display:flex; gap:10px; align-items:center }
  .reading strong { font-size:clamp(17px,1.6vw,22px); min-width:6.2em; text-align:left; letter-spacing:-.025em }
  .reading span { display:inline-flex; align-items:center; gap:7px; font-weight:600 }
  .plot { position:relative; margin:32px 0 62px 82px; height:clamp(142px,24svh,270px) }
  .gridline { position:absolute; left:0; width:100%; border-top:1px solid #b7bec3 }
  .gridline span { position:absolute; font-size:14px; top:0; right:calc(100% + 8px); transform:translateY(-50%); color:#40474d }
  .zero { border-color:var(--ink) }
  .guide { position:absolute; width:calc(100% / 7); height:100%; border-left:1px dashed #525960 }
  svg,.targets { position:absolute; inset:0; width:100%; height:100% }
  line { stroke:currentColor; stroke-width:2.5; vector-effect:non-scaling-stroke }
  .bus { color:var(--bus) }
  .rail { color:var(--rail) }
  line.rail { stroke-dasharray:5 3 }
  i { display:inline-block; background:currentColor; height:11px; width:11px; border-radius:50% }
  i.rail { border-radius:1px; width:11px; height:11px; background:white; border:2px solid currentColor; transform:rotate(45deg) }
  .plot .partial { opacity:.65 }
  .targets { display:grid; grid-template-columns:repeat(7,1fr) }
  button { position:relative; height:100%; font-size:14px }
  button i { position:absolute; left:50%; translate:-50% -50%; box-shadow:0 0 0 2px var(--paper) }
  button[aria-pressed=true] i { scale:1.35 }
  button[aria-pressed=true] time { font-weight:700; color:var(--ink) }
  time { position:absolute; top:calc(100% + 11px); left:50%; transform:translateX(-50%); color:#4b535a }
  time span { display:block }
  button::after { content:''; position:absolute; inset:0 0 -48px }
  p { font-size:14px; color:#424950; margin:0; line-height:1.5; text-wrap:balance }
  @media(max-width:740px) {
    .reading div { display:grid; gap:4px; justify-items:center }
    .reading strong { text-align:center; min-width:0 }
    .reading { display:grid; grid-template-columns:22% 39% 39%; gap:0; font-size:14px }
    .reading b,.reading strong { font-size:clamp(14px,4vw,18px) }
    .plot { margin-left:62px }
    .gridline span,button { font-size:12px }
    .gridline span { right:calc(100% + 3px) }
  }
  @media(max-height:740px) {
    .trend { margin-top:14px }
    .plot { margin-top:22px; margin-bottom:56px }
  }
  @media(max-height:620px) and (max-width:650px) {
    .plot { height:120px }
    .reading { padding-block:9px }
  }
</style>
