<script lang="ts">
  import { BusFront } from '@lucide/svelte';

  let { comparison = false } = $props();
  let percent = $state(50);
  const seconds = $derived(120 * percent / 100);
  const estimate = $derived('8:0' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0'));

  const stops = [
    { minutes:2, checkpoint:true },
    { minutes:7, checkpoint:false },
    { minutes:6, checkpoint:false },
    { minutes:3, checkpoint:true }
  ].map(stop => ({...stop, grade:stop.minutes > 5 ? 'Late' : 'On time'}));
</script>

{#if comparison}
  <figure>
    <figcaption id="comparison-title">One bus, four stops, two on-time rates</figcaption>
    <p>Imagine four stops in the middle of a trip. Only the outer two are checkpoints. To isolate which stops count, assume the bus arrives and leaves with the same delay.</p>
    <table aria-labelledby="comparison-title">
      <thead>
        <tr>
          <th scope="col">Delay</th>
          <th scope="col">Metro<span>Checkpoints</span></th>
          <th scope="col">HowLate.LA<span>All measured stops</span></th>
        </tr>
      </thead>
      <tbody>
        {#each stops as stop}
          <tr>
            <th scope="row">+{stop.minutes} min</th>
            {#each [stop.checkpoint,true] as counted}
              <td class={{excluded:!counted,late:counted && stop.grade==='Late'}}>{counted ? stop.grade : 'Not counted'}</td>
            {/each}
          </tr>
        {/each}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">On-time rate</th>
          <td><strong>100%</strong>2 of 2 on time</td>
          <td><strong>50%</strong>2 of 4 on time</td>
        </tr>
      </tfoot>
    </table>
    <p>Here the two late stops lower the all-stop rate. The reverse can happen too, if the bus is late at checkpoints and on time in between.</p>
  </figure>
{:else}
  <figure class="estimate">
    <figcaption>Estimating when the bus reached your stop</figcaption>
    <p>In this example, the bus reports its position at <strong>8:00</strong> and <strong>8:02</strong>, but sends no report at your stop. We estimate when it passed by assuming a steady speed over those two minutes.</p>
    <div class="controls">
      <span id="position-label">How far along is your stop?</span>
      <div role="group" aria-labelledby="position-label">
        {#each [25,50,75] as position}
          <button aria-pressed={position===percent} onclick={()=>percent=position}>{position}%</button>
        {/each}
      </div>
    </div>
    <div class="track" style:--position={percent+'%'}>
      <div class="line" aria-hidden="true"></div>
      <div class="stop" aria-hidden="true">Your stop (estimate)<strong>{estimate}</strong></div>
      {#each ['8:00:00','8:02:00'] as time, index}
        <div class="report"><BusFront size={24} aria-hidden="true"/>{index ? 'Next report' : 'First report'}<strong>{time}</strong></div>
      {/each}
    </div>
    <div role="status" aria-atomic="true">
      <p>Your stop is <strong>{percent === 25 ? 'a quarter' : percent === 50 ? 'half' : 'three quarters'} of the way</strong> between reports, so we use <strong>{seconds} seconds</strong> of the two minutes.</p>
      <div class="calculation">8:00:00 + {seconds} sec = <strong>{estimate}</strong></div>
    </div>
    <p class="limits">We need a report on each side of the stop from the same bus on the same trip, no more than five minutes apart. Otherwise we leave the stop unmeasured. We don’t use this method for trains because we can’t reliably match both reports to the same trip.</p>
  </figure>
{/if}

<style>
  figure { margin:24px 0 0; line-height:1.5; font-variant-numeric:tabular-nums }
  figcaption { font-weight:700; font-size:1.3125rem; line-height:1.2; letter-spacing:-.025em; text-wrap:balance }
  p { font:inherit; margin:8px 0 0; text-wrap:pretty; color:#343a41 }
  strong { color:var(--ink) }
  table { margin:20px 0; border-collapse:collapse; width:100%; table-layout:fixed; text-align:center }
  th,td { padding:8px 0 }
  th:first-child { text-align:left; width:28% }
  thead { vertical-align:top }
  thead span { display:block }
  thead span,tfoot td { font-weight:400; font-size:.9375rem; color:#52575d }
  tbody { border-block:1px solid #b6bdc1 }
  tbody th { position:relative; padding-left:28px; font-weight:500 }
  tbody th::before { content:''; position:absolute; inset:0 auto 0 7px; width:2px; background:#707982 }
  tbody tr:first-child th::before { top:50% }
  tbody tr:last-child th::before { bottom:50% }
  tbody th::after { content:''; position:absolute; top:50%; left:0; transform:translateY(-50%); width:16px; height:16px; box-sizing:border-box; border:3px solid var(--ink); border-radius:50%; background:var(--paper) }
  tbody td { font-weight:700; color:#00653d }
  tbody td::before { content:''; display:inline-block; width:12px; height:12px; border-radius:50%; margin-right:8px; background:var(--timed) }
  .late { color:#b02427 }
  .late::before { background:var(--late) }
  .excluded { font-weight:400; color:#52575d }
  .excluded::before { background:none; outline:1px dashed currentColor; outline-offset:-1px }
  tfoot strong { display:block; font-size:clamp(1.625rem,5vw,2.25rem); letter-spacing:-.04em; line-height:1.2 }
  .estimate { border-top:1px solid var(--rule); padding-top:24px }
  .controls { display:flex; align-items:center; justify-content:center; flex-wrap:wrap; gap:12px 20px; margin:24px 0; font-weight:600 }
  .track { margin:24px 44px 0; position:relative; text-align:center; font-size:.9375rem; color:#52575d; display:flex; justify-content:space-between; padding-top:5rem }
  .line { position:absolute; inset:calc(5rem + 16px) 0 auto; height:4px; background:linear-gradient(to right,#0072bc var(--position),#707982 var(--position)) }
  .stop { position:absolute; left:var(--position); top:0; transform:translateX(-50%); white-space:nowrap; color:#005687 }
  .stop::before { content:''; position:absolute; left:50%; top:calc(100% + 6px); height:calc(5rem - 3em); border-left:1px solid #0072bc }
  .stop strong { display:block; font-size:1.625rem; line-height:1.1; letter-spacing:-.035em; color:inherit }
  .stop::after { content:''; position:absolute; left:50%; top:calc(5rem + 8px); transform:translateX(-50%); width:20px; height:20px; border-radius:50%; border:5px solid #0072bc; background:white; box-sizing:border-box }
  .report { display:grid; justify-items:center; width:88px; margin-inline:-44px; position:relative }
  .report strong { font-size:1.125rem }
  .report :global(svg) { background:var(--paper); color:var(--ink); padding:6px; box-sizing:content-box }
  [role=group] { display:flex; justify-content:center; gap:8px }
  button { min-height:44px; padding:8px 20px; border:1px solid #757b80; border-radius:24px }
  button:hover { background:#edf3f8; border-color:var(--ink) }
  button[aria-pressed=true] { background:#0066a6; color:white; border-color:#0066a6 }
  button:active { background:var(--ink) }
  [role=status]:not(:empty) { margin:18px auto 0; padding:0; text-align:center; max-width:32rem }
  [role=status] p { text-wrap:balance }
  .calculation { margin-top:6px; font-size:clamp(1rem,4vw,1.25rem); font-weight:600 }
  .calculation strong { color:#005687 }
  .limits { border-top:1px solid var(--rule); padding-top:16px; margin-top:24px; color:#52575d }
  @media(max-width:520px) {
    table { font-size:.875rem; line-height:1.35 }
    thead span,tfoot td { font-size:.8125rem }
    tbody th { padding-left:20px }
    tbody td::before { display:none }
    button { padding-inline:16px }
  }
</style>
