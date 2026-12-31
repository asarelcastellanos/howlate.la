<script lang="ts">
  import {shares,stopMinimum,type Stop} from './report';
  let {stops,marked}:{stops:Stop[];marked:Stop}=$props();
  const x=(index:number)=>index*600/(stops.length-1);
  const y=(stop:Stop)=>100-shares(stop.all)[1];
  // Missing observations break the path instead of bridging an unmeasured stretch.
  const path=$derived(stops.map((stop,i)=>{
    if(stop.n<stopMinimum)return '';
    return (stops[i-1]?.n>=stopMinimum?'L':'M')+x(i)+' '+y(stop);
  }).join(' '));
</script>
<figure aria-hidden="true">
  <svg viewBox="0 0 600 100" preserveAspectRatio="none">
    <path d={path} stroke="var(--on-time)" stroke-width="3" vector-effect="non-scaling-stroke" fill="none"/>
  </svg>
  <i style:left={x(stops.indexOf(marked))/6+'%'} style:top={y(marked)+'%'}></i>
</figure>
<div aria-hidden="true"><span>{stops[0].name}</span><span>{stops.at(-1)?.name}</span></div>
<style>
  figure{position:relative;margin:24px 6px 12px;height:140px}
  figure::before{content:"";position:absolute;inset:0 -6px;border-block:1px solid var(--rule)}
  svg{width:100%;height:100%;overflow:visible}
  i{position:absolute;width:12px;height:12px;background:var(--ink);border:2px solid var(--paper);transform:translate(-50%,-50%)}
  div{display:flex;gap:24px;justify-content:space-between;font-size:14px;color:#52575d;margin-bottom:32px}
  span:last-child{text-align:right}
</style>
