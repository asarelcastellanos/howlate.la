<script lang="ts">
  import {tick} from 'svelte';
  import Station from '../Station.svelte';
  type Item={id:string;name:string};
  type Group={name:string;items:Item[];track?:boolean};
  let {label,value,groups,onpick,inline=false}:{label:string;value:string;groups:Group[];onpick:(id:string)=>void;inline?:boolean}=$props();
  const uid=$props.id();
  const items=$derived(groups.flatMap(g=>g.items));
  const current=$derived(items.find(x=>x.id===value)??items[0]);
  let query=$state(''),index=$state(0),open=$state(false);
  const matches=$derived(groups.map(g=>({...g,items:g.items.filter(x=>(g.name+' '+x.name).toLowerCase().includes(query.trim().toLowerCase()))})).filter(g=>g.items.length));
  const rows=$derived(matches.flatMap(g=>g.items));
  let trigger=$state<HTMLButtonElement>()!,panel=$state<HTMLDivElement>()!;
  let input=$state<HTMLInputElement>()!,list=$state<HTMLDivElement>()!;
  let keyboardFocus=$state(false);
  function position(){
    if(!open||!panel)return;
    const v=window.visualViewport;
    const height=v?.height??innerHeight,top=v?.offsetTop??0;
    const r=trigger.getBoundingClientRect();
    panel.style.width=r.width+'px';
    const mobile=height<430;
    const above=!mobile&&r.bottom>top+height/2;
    const space=mobile?height:above?r.top-top:height+top-r.bottom;
    panel.style.maxHeight=Math.min(460,Math.max(140,space-24))+'px';
    panel.style.left=Math.max(12,Math.min(r.left,innerWidth-panel.offsetWidth-12))+'px';
    panel.style.top=(mobile?top+12:above?r.top-panel.offsetHeight-8:r.bottom+8)+'px';
    reveal();
  }
  function reveal(){
    const row=list.querySelector<HTMLElement>('.active');
    if(!row)return;
    const y=row.getBoundingClientRect().top-list.getBoundingClientRect().top;
    if(y<0||y+row.offsetHeight>list.clientHeight){
      const preceding=Math.max(0,Math.floor((list.clientHeight-row.offsetHeight)/2/44));
      list.scrollTop+=y-preceding*44-4;
    }
  }
  $effect(()=>{
    if(!open||!panel)return;
    const v=window.visualViewport;
    v?.addEventListener('resize',position);
    v?.addEventListener('scroll',position);
    return ()=>{v?.removeEventListener('resize',position);v?.removeEventListener('scroll',position)};
  });
  async function show(text='',keyboard=true){
    keyboardFocus=keyboard;
    query=text;
    index=text?0:items.indexOf(current);
    list.scrollTop=0;
    open=true;
    panel.showPopover();
    await tick();
    position();
    input.focus({preventScroll:true});
  }
  function close(){
    panel.hidePopover();
    open=false;
    trigger.focus({preventScroll:true});
  }
  function move(key:string,i:number,n:number){
    if(key==='Home')return 0;
    if(key==='End')return n-1;
    if(key==='ArrowDown'||key==='ArrowRight')return (i+1)%n;
    if(key==='ArrowUp'||key==='ArrowLeft')return (i+n-1)%n;
    return -1;
  }
  function keyboard(e:KeyboardEvent){
    keyboardFocus=true;
    if(e.isComposing)return;
    if(e.key==='Escape'||e.key==='Tab'){
      if(e.key==='Escape')e.preventDefault();
      close();return;
    }
    if(e.key==='Enter'){
      e.preventDefault();
      const row=rows[index];
      if(row){close();onpick(row.id)}
      return;
    }
    if(!rows.length||e.key==='ArrowLeft'||e.key==='ArrowRight')return;
    const next=move(e.key,index,rows.length);
    if(next>=0){e.preventDefault();index=next;tick().then(reveal)}
  }
</script>
<svelte:window onresize={position} onscroll={position}/>
{#if inline}
  {#if items.length===1}<p>To {current.name}</p>
  {:else}
    {#if label==='Day'}<div class="caption">Hour by hour</div>{/if}
    <div role="radiogroup" aria-label={label} class={{week:label==='Day'}}>
      {#each items as item,i}
        <button role="radio" aria-label={label==='Day'?item.name:undefined} aria-checked={current===item} tabindex={current===item?0:-1}
          onclick={()=>{if(current!==item)onpick(item.id)}}
          onkeydown={e=>{
            let next=move(e.key,i,items.length);
            if(next<0&&e.key.length===1&&e.key!==' ')next=items.map((_,j)=>(i+j+1)%items.length).find(j=>items[j].name.toLowerCase().startsWith(e.key.toLowerCase()))??-1;
            if(next<0)return;
            e.preventDefault();
            e.currentTarget.parentElement!.querySelectorAll('button')[next].focus();
            onpick(items[next].id);
          }}>{label==='Day'?item.name.slice(0,3):'To '+item.name}</button>
      {/each}
    </div>
  {/if}
{:else}
  <button class="trigger" bind:this={trigger} aria-haspopup="listbox" aria-expanded={open} aria-controls={uid}
    aria-label={label+', '+current.name} onclick={e=>open?close():show('',e.detail===0)}
    onkeydown={e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'||e.key==='Home'||e.key==='End'){
        e.preventDefault();show().then(()=>keyboard(e));
      }else if(e.key.length===1&&e.key!==' '&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();show(e.key)}
    }}><span>{label==='Stop'?'At':label}</span> <b>{current.name}</b></button>
  <div class="choice-panel" popover="auto" bind:this={panel} ontoggle={()=>{
    open=panel.matches(':popover-open');
    if(!open&&document.activeElement===document.body)trigger.focus({preventScroll:true});
  }}>
    <input class={{keyboardFocus}} bind:this={input} role="combobox" aria-label={'Find '+label.toLowerCase()} autocomplete="off"
      aria-expanded={open} aria-controls={uid} aria-autocomplete="list"
      aria-activedescendant={rows[index]?uid+'-'+rows[index].id:undefined}
      placeholder={label==='Stop'?'Find a stop':'Find a time'} value={query}
      oninput={e=>{query=e.currentTarget.value;index=0;tick().then(position)}} onkeydown={keyboard}/>
    <div role="listbox" aria-label={label} id={uid} bind:this={list}>
      {#each matches as group}
        <div role="group" aria-label={group.name} class={{track:group.track&&!query}}>
          <div class="group">{group.name}</div>
          {#each group.items as item}
            <button role="option" tabindex="-1" aria-selected={item.id===value} id={uid+'-'+item.id}
              class={{active:rows[index]===item}}
              onpointermove={e=>{if(e.pointerType==='mouse')index=rows.indexOf(item)}}
              onmousedown={e=>e.preventDefault()} onclick={()=>{close();onpick(item.id)}}>
              {#if group.track&&!query}<Station/>{/if}{item.name}
            </button>
          {/each}
        </div>
      {/each}
    </div>
    {#if !rows.length}<p role="status">No matches</p>{/if}
  </div>
{/if}
<style>
  button{min-height:44px;min-width:44px;overflow-wrap:anywhere}
  .caption,.trigger span,.group{color:#52575d;font-weight:400}
  .caption{margin-bottom:8px;font-size:15px}
  [role=radiogroup]{display:flex;background:#ebedef;border-radius:12px;padding:3px}
  [role=radio]{flex:1;padding:5px;border-radius:9px;font-weight:500}
  [role=radio]:hover{background:#dfe2e5}
  .trigger::before{content:'';position:absolute;inset:0;z-index:-1}
  .trigger:hover::before,.trigger[aria-expanded=true]::before{background:#ebedef}
  .trigger:active::before{background:var(--rule)}
  [role=radio][aria-checked=true]{background:white;box-shadow:0 1px 4px #1c20252b;font-weight:700}
  [role=radio]:focus-visible,.trigger:focus-visible{position:relative;z-index:1}
  [role=radio]:focus-visible{outline-offset:-3px}
  .week{flex-wrap:wrap}
  .week button{font-size:15px;padding:0;flex:1 0 44px}
  @media(max-width:356px),(min-width:801px) and (max-width:839px){.week button{flex-basis:25%}}
  @media(min-width:801px) and (max-width:1000px){[role=radio]{font-size:14px;line-height:1.25}}
  .trigger span{flex:none;white-space:nowrap}
  .trigger b{min-width:0}
  .trigger[aria-expanded=true]::after{translate:0 3px;transform:rotate(-135deg)}
  .trigger{display:flex;align-items:baseline;gap:.25em;width:100%;position:relative;text-align:left;padding:8px 36px 7px 12px;font-size:19px;line-height:28px;border-bottom:1px solid #71777e;isolation:isolate}
  .trigger::after{content:'';position:absolute;right:14px;top:calc(50% - 6px);width:9px;height:9px;border:solid;border-width:0 2px 2px 0;transform:rotate(45deg)}
  .choice-panel{position:fixed;inset:auto;margin:0;color:var(--ink);overflow:visible}
  .choice-panel:popover-open{display:flex;flex-direction:column}
  input{margin-bottom:2px;flex:none;width:100%;font-size:17px;padding:12px;border:none;border-bottom:1px solid var(--rule);min-height:46px;background:white}
  input.keyboardFocus:focus-visible{outline:3px solid #0072bc!important;outline-offset:-3px;border-radius:7px}
  [role=listbox]{padding-block:4px;overflow:auto;overscroll-behavior:contain}
  .group{padding:14px 12px 5px;font-size:14px}
  [role=option]{display:block;width:100%;position:relative;text-align:left;padding:10px 12px;font-weight:400;border-radius:7px}
  [aria-selected=true]{font-weight:bold}
  .track button{padding-left:42px}
  .track :global(.station){position:absolute;left:12px;top:calc(50% - 9px);z-index:1}
  .track button::before{content:'';position:absolute;left:18px;top:0;bottom:0;width:5.6px;background:var(--route)}
  .track button:first-of-type::before{top:50%}
  .track button:last-child::before{bottom:50%}
</style>
