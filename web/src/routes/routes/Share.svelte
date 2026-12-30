<script lang="ts">
  import { tick, onDestroy } from 'svelte';
  import { count, days, focus, colors, shares, labels, pct, type Bar, type Score } from './report';
  import Bars from './Bars.svelte';
  type Card = {score:Score;context:string;url:string;n:number;bars:Bar[];index:number};
  let {name, ends, to, dates, r}:{name:string;ends:string;to:string;dates:string;r:{line:string;color:string;rail:boolean}}=$props();

  const width=$derived(Math.max(130,r.line.length*46+36));
  let card=$state<Card>(), dialog:HTMLDialogElement, svg=$state<SVGSVGElement>()!;
  const lead=$derived(card?focus(card.score):undefined);
  const beside=$derived(120+97*(Math.round(parseFloat(lead?.value??'0'))+'%').length);
  const letter=$derived(/^[A-Z]$/.test(r.line));
  let file=$state<File>(), status=$state(''), image=$state('');
  onDestroy(()=>URL.revokeObjectURL(image));
  export async function open(value:Card) {
    card=value;
    file=undefined;
    status='';
    URL.revokeObjectURL(image);
    image='';
    await tick();
    dialog.showModal();
    try {
      const source=new Image();
      source.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(svg));
      await source.decode();
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=1200;
      canvas.getContext('2d')!.drawImage(source,0,0);
      canvas.toBlob(blob=>{
        if(!blob){status='Image unavailable. You can still copy the link.';return}
        if(!dialog.open || card?.url!==value.url) return;
        file=new File([blob],'howlate.png',{type:'image/png'});
        image=URL.createObjectURL(file);
      });
    } catch { status='Image unavailable. You can still copy the link.' }
  }
  async function share(native:boolean) {
    if(!card || !lead) return;
    const {context,url}=card;
    try {
      const heading=context==='All stops'?`${name} toward ${to}`:days.some(d=>context.startsWith(d+' at '))?`${name} toward ${to}, ${context}`:`${name} at ${context} (toward ${to})`;
      const text=`${heading}: ${lead.value} ${lead.sentence.slice(0,-1)} (${lead.rest}). On time means 1 min early to 5 min late. ${dates}.`;
      if(native) await navigator.share({title:name,text,url,...(file && navigator.canShare?.({files:[file]})?{files:[file]}:{})});
      else { await navigator.clipboard.writeText(url); status='Link copied.' }
    } catch(e) { if((e as Error).name!=='AbortError') status=url }
  }
</script>
<dialog bind:this={dialog} aria-label="Share {name} toward {to}">
  <button onclick={()=>dialog.close()}>Close</button>
  {#if card && lead}
    <svg bind:this={svg} width="1200" height="1200" viewBox="0 0 1200 1200" role="img" aria-label="{name} toward {to}. {card.context}. {lead.value} {lead.sentence} {lead.rest}. {count(card.n)} timed arrivals. {dates}.">
      <rect width="1200" height="1200" fill="#fafaf9"/>
      <g font-family="Helvetica Neue, Arial, sans-serif" fill="#1c2025" font-weight="700">
        <rect x={letter?72:222} y="64" width={width} height="130" rx={r.rail?65:24} fill={r.color}/>
        <text x={(letter?72:222)+width/2} y="152" font-size="66" text-anchor="middle" fill={['#bf0d3e','#eb131b','#0072bc','#a05da5'].includes(r.color.toLowerCase())?'white':'#111'}>{r.line}</text>
        <text x={letter?width+110:72} y="151" font-size="64">Line</text>
        <text x="72" y="270" font-size={Math.min(52,1760/ends.length)}>{ends}</text>
        <text x="72" y="346" font-size={Math.min(48,1700/(to.length+7))}>Toward {to}</text>
        <g transform="translate(72 396) scale(1.056 1.1)">
          <Bars bars={card.bars} index={card.index}/>
        </g>
        {#each [card.bars[0].label,card.bars[card.bars.length-1].label] as end,i}
          <text x={72+i*1056} y="652" font-size="28" font-weight="400" fill="#52575d" text-anchor={i?'end':'start'}>{end}</text>
        {/each}
        <text x="72" y="722" font-size={Math.min(56,1740/card.context.length)}>{card.context}</text>
        <text x="72" y="856" font-size="148" letter-spacing="-6">{Math.round(parseFloat(lead.value))}%</text>
        <text x={beside} y="789" font-size="49">of timed arrivals</text>
        <text x={beside} y="849" font-size="49">were {lead.label}</text>
        {#each shares(card.score) as x,i}
          <rect x={72+i*355} y="896" width="32" height="32" fill={colors[i]}/>
          <text x={118+i*355} y="926" font-size="38">{pct(x)} {labels[i]}</text>
        {/each}
        <text x="72" y="992" font-size="37" font-weight="400">On time means 1 minute early to 5 minutes late</text>
        <text x="72" y="1048" font-size="38" font-weight="400">{count(card.n)} timed arrivals · {dates}</text>
        <text x="72" y="1130" font-size="56">HowLate.LA</text>
        <text x="1128" y="1130" text-anchor="end" font-size="40">{card.url.replace(/^https?:\/\/[^/]+/,"howlate.la").split("?")[0]}</text>
      </g>
    </svg>
    <div class="actions">
      {#if typeof navigator.share==='function'}<button disabled={!file} onclick={()=>share(true)}>Share</button>{/if}
      <button onclick={()=>share(false)}>Copy link</button>
      {#if image}<a href={image} download="howlate.png">Save image</a>{/if}
    </div>
    <div role="status">{status}</div>
  {/if}
</dialog>
<style>
  dialog{width:min(95vw,540px,85dvh);height:fit-content;max-height:100dvh;margin:auto;padding:8px 20px 20px;border-radius:16px;color:var(--ink);overflow-wrap:anywhere}
  dialog::backdrop{background:#1c202580}
  svg{display:block;width:100%;height:auto}
  button,a{display:inline-flex;align-items:center;min-width:44px;min-height:44px}
  .actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}
  .actions>*{padding:0 20px;border-radius:32px;border:1px solid var(--ink);font-weight:700}
  .actions>:first-child{background:var(--ink);color:white}
  .actions>:disabled{opacity:.5}
</style>
