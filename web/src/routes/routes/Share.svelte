<script lang="ts">
  import Actions from './Actions.svelte';
  import {X} from '@lucide/svelte';
  import Bus from '../Bus.svelte';
  import Train from '../Train.svelte';
  let drawing:SVGSVGElement;
  import {onDestroy} from 'svelte';
  import {focus,shares,labels,pct,count} from './report';
  import {render,type Card} from './card';
  let {name,to,dates,r}:{name:string;to:string;dates:string;r:{line:string;color:string;rail:boolean}}=$props();
  let dialog:HTMLDialogElement,card=$state.raw<Card>(),story=$state(false);
  let file=$state<File>(),status=$state(''),image=$state('');
  let version=$state(0);
  onDestroy(()=>URL.revokeObjectURL(image));
  export function open(value:Card){
    card=value;
    dialog.showModal();
    prepare(false);
  }
  async function prepare(vertical:boolean){
    if(!card)return;
    const id=++version;
    status='';
    story=vertical;
    file=undefined;
    URL.revokeObjectURL(image);
    image='';
    try{
      const result=await render(card,{name,to,dates,r},story,drawing);
      if(id!==version||!dialog.open)return;
      image=URL.createObjectURL(result);
      file=result;
    }catch{status='The image couldn’t load. Copy the link or try again.'}
  }
</script>
<div hidden>
  <svg bind:this={drawing} width="246" height="100" aria-hidden="true">
    <g transform="translate(123 50) rotate(90) scale(3)" fill="#1c2025">
      {#if r.rail}<Train color={r.color}/>{:else}<Bus color={r.color}/>{/if}
    </g>
  </svg>
</div>
<dialog bind:this={dialog} aria-label="Share {name} toward {to}">
  <div class="tools">
    <div role="group" aria-label="Image format">
      <button aria-pressed={!story} onclick={()=>{if(story)prepare(false)}}>Post</button>
      <button aria-pressed={story} onclick={()=>{if(!story)prepare(true)}}>Story</button>
    </div>
    <button aria-label="Close" onclick={()=>dialog.close()}><X size={22}/></button>
  </div>
  {#if status}
    <div class="problem">{status}<button onclick={()=>prepare(story)}>Retry image</button></div>
  {:else}
    <div class={['preview-card',{story}]}>
    {#if card&&image}
    <img src={image} alt="{name} toward {to}. {card.context} {focus(card.score).value} of timed arrivals were {focus(card.score).label}. {shares(card.score).map((x,i)=>pct(x)+' '+labels[i]).join(', ')}. {count(card.n)} timed arrivals. {dates}"/>
    {:else}
      <div class="placeholder" role="status">Preparing image…</div>
    {/if}
    </div>
  {/if}
  {#if card&&(file||status)}
    {#key version}<Actions {file} text={card.url}/>{/key}
  {:else}
    <div class="reserved"></div>
  {/if}
</dialog>
<style>
  dialog{width:min(94vw,510px);height:fit-content;max-height:96dvh;margin:auto;padding:20px;border-radius:20px;color:var(--ink);overflow:auto}
  dialog::backdrop{background:#1c202580}
  .tools,.tools div,.tools button,.placeholder{display:flex;align-items:center;justify-content:center}
  .tools{justify-content:space-between}
  .tools div{background:#ebedef;padding:3px;border-radius:12px}
  button{min-height:44px;min-width:44px;border-radius:9px}
  .tools div button{width:84px;font-weight:500}
  .tools div button:hover:not([aria-pressed=true]){background:#dfe2e5}
  .tools div button:focus-visible{outline-offset:-3px;position:relative;z-index:1}
  .tools div [aria-pressed=true]{background:white;box-shadow:0 1px 4px #1c20252b;font-weight:700}
  button:hover{background:#ebedef}
  .preview-card{outline:1px solid var(--rule);width:min(100%,max(110px,(96dvh - 226px - var(--feedback-space,0px))*.8));aspect-ratio:4/5;margin:16px auto;background:var(--paper);border-radius:8px}
  dialog:has(:global(.feedback)){--feedback-space:170px}
  .story{aspect-ratio:9/16;width:min(100%,max(72px,(96dvh - 226px - var(--feedback-space,0px))*.5625))}
  img,.placeholder{display:block;width:100%;height:100%;border-radius:inherit}
  .placeholder{display:flex;color:#52575d;text-align:center}
  .reserved{height:96px}
  .problem{margin:16px 0}
  .problem button{display:block;text-decoration:underline}
  @media(max-height:540px) and (min-width:600px){
    dialog[open]{display:grid;grid-template-columns:42% 1fr;gap:12px 18px;align-items:center;width:min(94vw,740px)}
    .preview-card{grid-column:1;grid-row:1/4;margin:auto;width:min(100%,(96dvh - 48px)*.8)}
    .story{width:min(100%,(96dvh - 48px)*.5625)}
    .tools{grid-column:2}
  }
</style>
