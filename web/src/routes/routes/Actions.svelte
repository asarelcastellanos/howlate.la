<script lang="ts">
  import {Check} from '@lucide/svelte';
  import {tick,onDestroy} from 'svelte';
  let {file,text,download}:{file?:File;text:string;download?:()=>void}=$props();
  const verbs={
    share:['Share','Sharing…','Shared','Share failed'],
    save:['Save image','Saving…','Started','Save failed'],
    copy:['Copy image','Copying…','Copied','Copy failed'],
    link:['Copy link','Copying…','Copied','Copy failed'],
    cite:['Copy citation','Copying…','Copied','Copy failed'],
    data:['Download JSON','Starting…','Started','Retry download']
  };
  type Action=keyof typeof verbs;
  const actions=$derived.by(()=>{
    const result:Action[]=[];
    if(download)return ['data','cite'] as Action[];
    if(file&&navigator.canShare?.({files:[file]}))result.push('share');
    if(file)result.push('save');
    if(file&&typeof navigator.clipboard?.write==='function'&&typeof ClipboardItem!=='undefined'&&(ClipboardItem.supports?.('image/png')??true))result.push('copy');
    result.push('link');
    return result;
  });
  let active=$state<Action>(),phase=$state(0),message=$state(''),field=$state<HTMLTextAreaElement>();
  const buttons=$derived(actions.map(action=>({
    action,state:active===action?phase:0,
    primary:!download&&action===(phase===3&&(active==='copy'||active==='share')?'save':actions[0])
  })));
  let timer:ReturnType<typeof setTimeout>;
  onDestroy(()=>clearTimeout(timer));
  async function run(action:Action){
    if(phase===1)return;
    clearTimeout(timer);
    active=action;
    message='';
    phase=1;
    message=verbs[action][1];
    const copying=['copy','link','cite'].includes(action);
    try{
      if(action==='data')download?.();
      else if(action==='save'&&file){
        const a=document.createElement('a');
        a.href=URL.createObjectURL(file);
        a.download=file.name;
        a.click();
        setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      }else if(action==='share'&&file)await navigator.share({files:[file]});
      else if(action==='copy'&&file)await navigator.clipboard.write([new ClipboardItem({'image/png':file})]);
      else await navigator.clipboard.writeText(text);
      phase=2;
      message=verbs[action][0]+'. '+(copying?'Copied.':action==='share'?'Shared.':'Download started.');
      timer=setTimeout(()=>{phase=0;message=''},2100);
    }catch(error){
      if(action==='share'&&(error as Error).name==='AbortError'){phase=0;return}
      phase=3;
      if(copying){
        message=!document.hasFocus()?'This tab lost focus. Return to the tab and try again.':
          (error as Error).name==='NotAllowedError'?'Your browser blocked copying.':'Couldn’t copy to the clipboard.';
        if(action!=='copy')message+=' Copy the selected text below.';
      }else message=action==='share'?'Sharing failed. Save the image to share it.':'The download couldn’t start. Try again.';
      await tick();
      field?.focus({preventScroll:true});
      field?.select();
    }
  }
</script>
<div class="actions">
  {#each buttons as {action,state,primary} (action)}
    <button class={{primary,done:state===2,failed:state===3}} aria-disabled={phase===1} aria-busy={state===1} onclick={()=>run(action)}>
      {#if state===2}<Check size={17} aria-hidden="true"/>{/if}
      {verbs[action][state]}
    </button>
  {/each}
</div>
<div class="sr-only" role="status">{message}</div>
{#if phase===3}
  <div class="feedback">
    {message}
    {#if active==='link'||active==='cite'}
      <textarea readonly aria-label={active==='cite'?'Citation':'Link'} rows={active==='cite'?4:2} bind:this={field} value={text} onclick={e=>e.currentTarget.select()}></textarea>
    {/if}
  </div>
{/if}
<style>
  .actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  button{display:flex;align-items:center;justify-content:center;gap:5px;min-height:44px;border:1px solid #c8cdd1;border-radius:24px;font-size:15px}
  button:first-child:is(:only-child,:nth-last-child(3)){grid-column:1/-1}
  button[aria-disabled=true]{cursor:progress}
  button:hover{background:#ebedef}
  .primary{background:var(--ink);color:white;border-color:var(--ink)}
  .primary:hover{background:#42484e}
  button.done,button.done:hover{background:white;color:var(--on-time-text);border-color:currentColor}
  button.failed,button.failed:hover{color:var(--ink);background:var(--paper)}
  .feedback{background:#ebedef;border-radius:10px;padding:12px;margin-top:10px;line-height:1.4}
  textarea{display:block;width:100%;resize:none;font:inherit;margin-top:8px;border:1px solid #71777e;border-radius:6px;padding:6px}
</style>
