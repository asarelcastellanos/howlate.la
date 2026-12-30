<script lang="ts">
  import Bars from './Bars.svelte';
  import Bus from '../Bus.svelte';
  import Train from '../Train.svelte';
  import Station from '../Station.svelte';
  import {shares,pct,labels,type Bar} from './report';
  let {bars,index,change,route,label}:{bars:Bar[];index:number;change:(index:number)=>void;route?:{color:string;rail:boolean};label:string}=$props();
  const pos=$derived((index+.5)*100/bars.length);
  const active=$derived(bars[index]);
  const text=$derived(active.label+', '+(active.score?shares(active.score).map((x,i)=>pct(x)+' '+labels[i]).join(', '):'Too few timed arrivals'));
</script>
<div class="strip" style:--position={pos+'%'}>
  <svg class="chart" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
    <Bars {bars} {index}/>
  </svg>
  {#if route}
    <div class="track" aria-hidden="true">
      {#each bars as bar,i}
        {#if i===0||i===bars.length-1||i===index}
          <span style:left={((i+.5)*100/bars.length)+'%'}><Station/></span>
        {/if}
      {/each}
      <svg class="vehicle" width="44" height="20" fill="#1c2025">
        <g transform="translate(22 10) rotate(90) scale(.54)">
          {#if route.rail}<Train color={route.color}/>{:else}<Bus color={route.color}/>{/if}
        </g>
      </svg>
    </div>
  {/if}
  <input type="range" min="0" max={bars.length-1} value={index} aria-label={label} aria-valuetext={text}
    oninput={e=>change(e.currentTarget.valueAsNumber)}/>
</div>
<div class="axis" aria-hidden="true">
  {#if route}<span>{bars[0].label}</span><span>{bars.at(-1)?.label}</span>
  {:else}<span>12 am</span><span>6 am</span><span>Noon</span><span>6 pm</span><span>11 pm</span>{/if}
</div>
<style>
  .strip{position:relative;margin:18px 0 10px}
  .chart{display:block;width:100%;height:clamp(146px,18vw,210px);overflow:visible}
  .track{height:5.6px;background:var(--route);margin:22px 0 16px;position:relative;border-radius:5px}
  .track span,.vehicle{position:absolute;top:50%;transform:translate(-50%,-50%);display:flex}
  .vehicle{left:clamp(0px,var(--position),100%)}
  @media(prefers-reduced-motion:no-preference){.vehicle{transition:left .18s ease-out}}
  input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:crosshair;margin:0;appearance:none}
  input::-webkit-slider-thumb{appearance:none;width:1px;height:100%}
  .strip:focus-within{outline:3px solid #0072bc;outline-offset:7px}
  .axis{display:flex;justify-content:space-between;gap:10px;font-size:14px;color:#52575d}
  .axis span:last-child{text-align:right}
</style>
