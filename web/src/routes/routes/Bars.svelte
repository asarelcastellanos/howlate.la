<script lang="ts">
  import {colors,shares,type Bar} from './report';
  let {bars,index}:{bars:Bar[];index:number}=$props();
  const step=$derived(1000/bars.length);
  const values=$derived(bars.map(b=>b.score?shares(b.score):null));
</script>
{#each values as v,i}
  <g transform="translate({step*i} 0)">
    {#if v}
      <rect width={step-1} height={v[0]*2} fill={colors[0]}/>
      <rect width={step-1} y={v[0]*2} height={v[1]*2} fill={colors[1]}/>
      <rect width={step-1} y={200-v[2]*2} height={v[2]*2} fill={colors[2]}/>
    {:else}
      <rect width={step-1} height="200" fill="#eaebec"/>
      <path d="M2 100H{step-3}" stroke="#626970" stroke-width="3"/>
    {/if}
  </g>
{/each}
{#if index>=0}
  <!-- Drawn around the bar, so a bar a few units wide on a long line still shows. -->
  <rect x={step*index-3} y="-4" width={step+5} height="208" fill="none" stroke="white" stroke-width="6"/>
  <rect x={step*index-5} y="-6" width={step+9} height="212" fill="none" stroke="#1c2025" stroke-width="4"/>
{/if}
