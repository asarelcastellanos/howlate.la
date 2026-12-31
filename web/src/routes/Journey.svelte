<script lang="ts">
  import { onMount } from 'svelte';
  import { Plus, Minus, LocateFixed } from '@lucide/svelte';
  import type { startJourney } from './journey';
  let {paused,reduced,mode,arrived=$bindable(false),ready=$bindable(false),failed=$bindable(false)}:{paused:boolean;reduced:boolean;mode:string;arrived:boolean;ready:boolean;failed:boolean}=$props();
  let host:HTMLDivElement;
  let journey=$state.raw<Awaited<ReturnType<typeof startJourney>>>();
  let progress=$state(0);
  let visible=$state(false);
  onMount(()=>{
    const controller=new AbortController();
    const {signal}=controller;
    const end=document.getElementById('downtown')!;
    let frame=0;
    function scroll() {
      frame=0;
      const y=end.getBoundingClientRect().top;
      const length=y+window.scrollY;
      const edge=Math.max(0,y-host.getBoundingClientRect().top);
      progress=Math.min(1,Math.max(0,window.scrollY/(length-16)));
      visible=y<window.innerHeight && y+end.clientHeight>0;
      host.parentElement?.style.setProperty('--edge', edge+'px');
      arrived=progress>=1;
    }
    const schedule=()=>{if(!frame) frame=requestAnimationFrame(scroll)};
    window.addEventListener('scroll',schedule,{passive:true,signal});
    window.addEventListener('resize',schedule,{signal});
    scroll();
    import('./journey').then(m=>m.startJourney(host,signal)).then(result=>{
      journey=result;
      result.map.once('style.load',()=>{ if(!signal.aborted) ready=true });
    }).catch(()=>{if(!signal.aborted) failed=true});
    return ()=>{controller.abort();cancelAnimationFrame(frame)};
  });
  $effect(()=>journey?.move(reduced?1:progress));
  $effect(()=>journey?.update(mode,paused||reduced||!visible));
</script>

<div class={{journey:true,arrived}}>
  <div class={["streets-map",{ready}]} inert={!arrived || !ready} bind:this={host}></div>
  {#if journey && arrived && ready}
    <div class="zoom">
      <button aria-label="Zoom in" onclick={()=>journey?.map.zoomIn({duration:reduced?0:200})}><Plus size={19}/></button>
      <button aria-label="Zoom out" onclick={()=>journey?.map.zoomOut({duration:reduced?0:200})}><Minus size={19}/></button>
      <button aria-label="Center on Downtown LA" onclick={()=>journey?.recenter(reduced)}><LocateFixed size={19}/></button>
    </div>
  {/if}
</div>
<style>
  .journey,.streets-map { position:absolute; inset:0; pointer-events:none }
  .arrived,.arrived .streets-map { pointer-events:auto }
  .zoom { position:absolute; right:3vw; top:44%; background:white; border-radius:22px; box-shadow:0 2px 12px #17232e26; overflow:hidden }
  @media(max-width:800px) { .zoom { top:auto; bottom:clamp(206px,25svh,254px) } }
  .zoom button { width:44px; height:44px; display:grid; place-items:center }
  .zoom button:hover { background:#ebeff1 }
  .zoom button:focus-visible { outline-offset:-3px }
</style>
