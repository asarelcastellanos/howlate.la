<script lang="ts">
  import Bus from '../Bus.svelte';
  import Train from '../Train.svelte';
  let drawing:SVGSVGElement;
  import {onDestroy} from 'svelte';
  import {focus,shares,labels,pct,count} from './report';
  import {render,type Card} from './card';
  let {name,to,dates,r}:{name:string;to:string;dates:string;r:{line:string;color:string;rail:boolean}}=$props();
  let dialog:HTMLDialogElement,card=$state.raw<Card>(),story=$state(false);
  let file=$state<File>(),status=$state(''),image=$state('');
  let version=0;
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
    }catch{status='Image unavailable. You can still copy the link.'}
  }
  async function send(action:string){
    if(!card)return;
    try{
      if(action==='link'){await navigator.clipboard.writeText(card.url);status='Link copied.'}
      else if(file&&action==='copy'){
        await navigator.clipboard.write([new ClipboardItem({'image/png':file})]);
        status='Image copied.';
      }else if(file)await navigator.share({files:[file]});
    }catch(e){if((e as Error).name!=='AbortError')status=action==='link'?card.url:'Try saving the image instead.'}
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
    <button aria-pressed={!story} onclick={()=>prepare(false)}>Post</button>
    <button aria-pressed={story} onclick={()=>prepare(true)}>Story</button>
    <button onclick={()=>dialog.close()}>Close</button>
  </div>
  {#if card&&image}
    <img src={image} alt="{name} toward {to}. {card.context} {focus(card.score).value} of timed arrivals were {focus(card.score).label}. {shares(card.score).map((x,i)=>pct(x)+' '+labels[i]).join(', ')}. {count(card.n)} timed arrivals. {dates}"/>
  {/if}
  <div class="actions">
    {#if file&&navigator.canShare?.({files:[file]})}<button onclick={()=>send('share')}>Share</button>{/if}
    {#if image}<a href={image} download={file?.name}>Save image</a>{/if}
    {#if file&&typeof navigator.clipboard?.write==='function'&&typeof ClipboardItem!=='undefined'&&(ClipboardItem.supports?.('image/png')??true)}
      <button onclick={()=>send('copy')}>Copy image</button>
    {/if}
    <button onclick={()=>send('link')}>Copy link</button>
  </div>
  <div role="status">{status}</div>
</dialog>
<style>
  dialog{width:min(96vw,540px);height:fit-content;max-height:98dvh;margin:auto;padding:12px 16px;border-radius:16px;color:var(--ink);overflow-wrap:anywhere}
  dialog::backdrop{background:#1c202580}
  img{display:block;width:100%;height:auto;max-height:calc(96dvh - 222px);object-fit:contain}
  .tools,.actions{display:flex;gap:8px;margin:8px 0}
  .tools button:last-child{margin-left:auto}
  .actions{display:grid;grid-template-columns:1fr 1fr}
  button,a{display:flex;align-items:center;justify-content:center;border-radius:32px;min-height:44px;padding:0 12px;border:1px solid var(--rule)}
  [aria-pressed=true],.actions > :first-child{background:var(--ink);color:white}
  :is(button,a):hover:not(:disabled){background:#edf3f8;color:var(--ink)}
  :is(button,a):active:not(:disabled){background:var(--rule)}
  .actions > :first-child:nth-last-child(3){grid-column:1/-1}
  dialog [role=status]{min-height:24px;text-align:center;padding:8px 0 0}
</style>
