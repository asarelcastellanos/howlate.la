<script lang="ts">
  import {labels,shares,type Score} from './report';
  let {score}:{score?:Score}=$props();
  const values=$derived(score?shares(score):[0,0,0]);
</script>
<div class={['split',{pending:!score}]} aria-hidden={!score} style:--first={values[0]+'%'} style:--last={values[2]+'%'}>
  <div class="values">
    {#each labels as label,i}<span><strong><b>{values[i]}%</b> {label}</strong></span>{/each}
  </div>
  <div class="bar" aria-hidden="true">
    {#each values as value,i}{#if value}<i style:width={value+'%'} style:background={['var(--early)','var(--on-time)','var(--late)'][i]}></i>{/if}{/each}
  </div>
</div>
<style>
  .split{margin:20px 0 12px;container-type:inline-size;text-align:left}
  .values{display:grid;--number:clamp(23px,6vw,34px);--min:min(33%,max(4.25rem,3 * var(--number)));--start:clamp(var(--min),var(--first),calc(100% - 2 * var(--min)));grid-template-columns:var(--start) max(var(--min),calc(100% - var(--start) - max(var(--min),var(--last)))) 1fr;margin-bottom:9px}
  span{white-space:nowrap;font-size:clamp(15px,4cqw,18px)}
  span:last-child{container-type:inline-size}
  strong{font-weight:400;display:block}
  @container (max-width:6.375rem){strong{text-align:right}}
  b{display:block;font-size:var(--number);letter-spacing:-.04em}
  .bar{display:flex;height:clamp(34px,10cqw,62px);gap:3px}
  .pending .values{grid-template-columns:repeat(3,1fr);color:transparent}
  .pending strong{width:75%;background:#e8eaec;border-radius:5px}
  .pending .bar{background:#e8eaec}
</style>
