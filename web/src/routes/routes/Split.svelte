<script lang="ts">
  import {labels,shares,type Score} from './report';
  let {score}:{score:Score}=$props();
  const values=$derived(shares(score));
</script>
<div class="split" style:--first={values[0]+'%'} style:--last={values[2]+'%'}>
  <div class="values">
    {#each labels as label,i}<span><strong><b>{values[i]}%</b> {label}</strong></span>{/each}
  </div>
  <div class="bar" aria-hidden="true">
    {#each values as value,i}{#if value}<i style:width={value+'%'} style:background={['var(--early)','var(--on-time)','var(--late)'][i]}></i>{/if}{/each}
  </div>
</div>
<style>
  .split{margin:20px 0 12px;container-type:inline-size;text-align:left}
  .values{display:grid;--min:min(32%,4.25rem);--start:clamp(var(--min),var(--first),calc(100% - 2 * var(--min)));grid-template-columns:var(--start) max(var(--min),calc(100% - var(--start) - max(var(--min),var(--last)))) 1fr;margin-bottom:9px}
  span{white-space:nowrap;font-size:clamp(15px,4cqw,18px)}
  span:last-child{container-type:inline-size}
  strong{font-weight:400;display:block}
  @container (max-width:4.25rem){strong{text-align:right}}
  b{display:block;font-size:clamp(23px,6vw,34px);letter-spacing:-.04em}
  .bar{display:flex;height:clamp(34px,10cqw,62px);gap:3px}
</style>
