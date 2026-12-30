<script lang="ts">
  import Bars from './Bars.svelte';
  import Bus from '../Bus.svelte';
  import Train from '../Train.svelte';
  import Station from '../Station.svelte';
  import {ticks,shares,pct,labels,type Bar} from './report';
  let {bars,index,change,route,label}:{bars:Bar[];index:number;change:(index:number)=>void;route?:{color:string;rail:boolean};label:string}=$props();
  let width=$state(0);
  const pos=$derived((index+.5)*100/bars.length);
  const active=$derived(bars[index]);
  const text=$derived(active.label+', '+(active.score?shares(active.score).map((x,i)=>pct(x)+' '+labels[i]).join(', '):'Too few timed arrivals'));
</script>
<div class="strip" style:--position={pos+'%'}>
  <svg class="chart" viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">
    <Bars {bars} {index}/>
  </svg>
  {#if route}
    <div bind:clientWidth={width} class="track" aria-hidden="true">
      {#each bars as bar,i}
        {#if i===0||i===bars.length-1||(i===index&&Math.min(pos,100-pos)*width/100>=27)}
          <span style:left={i===0?'9px':i===bars.length-1?'calc(100% - 9px)':'clamp(9px, var(--position), 100% - 9px)'}><Station/></span>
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
<div class={["axis",{hours:!route}]} aria-hidden="true">
  {#if route}<span>{bars[0].label}</span><span>{bars.at(-1)?.label}</span>
  {:else}{#each ticks as tick}<span style:left={tick.position+'%'}>{tick.label}</span>{/each}{/if}
</div>
<style>
  .strip{position:relative;margin:18px 0 10px}
  .chart{display:block;width:100%;height:clamp(146px,18vw,210px);overflow:visible}
  .track{height:5.6px;background:var(--route);margin:44px 0 20px;position:relative;border-radius:5px}
  .track span,.vehicle{position:absolute;top:50%;transform:translate(-50%,-50%);display:flex}
  .vehicle{left:clamp(22px,var(--position),100% - 22px);top:-18px}
  @media(prefers-reduced-motion:no-preference){.vehicle{transition:left .18s ease-out}}
  input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:crosshair;margin:0;appearance:none}
  input::-webkit-slider-thumb{appearance:none;width:1px;height:100%}
  .strip:focus-within{outline:3px solid #0072bc;outline-offset:7px}
  .axis{display:flex;justify-content:space-between;gap:10px;font-size:14px;color:#52575d}
  .axis span:last-child{text-align:right}
  .hours{position:relative;height:20px;margin-top:14px}
  .hours span{position:absolute;transform:translateX(-50%);white-space:nowrap}
  .hours span:first-child{left:0!important;transform:none}
  .hours span:last-child{left:auto!important;right:0;transform:none}
  .strip:hover .chart{outline:1px solid #71777e;outline-offset:5px}
  .strip:active .chart{outline-color:#0072bc}
  @media(max-width:360px){.axis{font-size:13px}}
</style>
