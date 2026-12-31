<script lang="ts">
  import { onMount } from 'svelte';
  import { stops } from './line33';
  import { BusFront, ChevronDown } from '@lucide/svelte';

  let { comparison = false } = $props();
  let percent = $state(50);
  const seconds = $derived(120 * percent / 100);
  const estimate = $derived('8:0' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0'));

  const columns = ['Stop','Due','Recorded','Arrival'];
  let trip: HTMLDivElement = $state()!;
  let table: HTMLTableElement = $state()!;
  const first = stops.findIndex(stop => stop.name === 'Venice / Figueroa');
  const last = stops.findIndex(stop => stop.name === 'Venice / Vermont');
  const example = stops.slice(first,last+1);
  const groups = [
    { label:'Timepoints only', rows:example.filter(stop => stop.timepoint) },
    { label:'All measured stops', rows:example }
  ].map(({label,rows}) => ({label, count:rows.filter(stop => stop.grade === 'On time').length, total:rows.length}));

  let shown = $state<number>();
  let pinnedHeight = $state(0);
  // True from the start of a jump until the scrolling goes quiet or the reader scrolls the table.
  let jumping = false;
  let settling: ReturnType<typeof setTimeout> | undefined;

  const behavior = () => matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'instant';
  const position = (index:number) => Math.min(table.tBodies[0].rows[index].offsetTop,trip.scrollHeight-trip.clientHeight);
  const away = () => shown !== undefined && Math.abs(trip.scrollTop-position(shown)) > 2;

  function jump(index:number) {
    shown = index;
    jumping = true;
    trip.parentElement!.scrollIntoView({block:'nearest',behavior:behavior()});
    trip.scrollTo({top:position(index),behavior:behavior()});
    settle();
  }

  // Browsers can cancel a smooth scroll without a scrollend event, so wait for the scrolling to go quiet instead.
  function settle() {
    const explorer = trip.parentElement!;
    const top = explorer.getBoundingClientRect().top;
    clearTimeout(settling);
    settling = setTimeout(() => {
      // Clear a choice that is no longer on screen, so readers can pick the same timepoint again.
      if (away()) shown = undefined;
      // At the first stop the table cannot scroll further, so move the page to bring it out from under the headings.
      // A jump moves the page itself, and a reader who has scrolled down the page since wants to leave.
      const now = explorer.getBoundingClientRect().top;
      if (!jumping && trip.scrollTop <= 0 && now < 0 && now >= top) explorer.scrollIntoView({block:'nearest',behavior:behavior()});
      jumping = false;
    },300);
  }

  function scrolled() {
    if (!jumping && away()) shown = undefined;
    settle();
  }

  function interrupt() {
    jumping = false;
  }

  function press(event:KeyboardEvent) {
    if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)) interrupt();
  }

  // Chrome cancels a jump under way when the keyboard moves focus to the table. That lands a frame after this event,
  // so restart the jump on the frame after that, unless it has ended by then.
  function resume() {
    if (jumping && trip.matches(':focus-visible') && away()) requestAnimationFrame(() => requestAnimationFrame(() => { if (jumping) jump(shown!); }));
  }

  onMount(() => {
    if (!comparison) return;
    const rows = table.tBodies[0].rows;
    const size = () => {
      trip.style.height = rows[last+1].offsetTop - rows[first].offsetTop + 'px';
      if (shown !== undefined) trip.scrollTop = position(shown);
    };
    size();
    trip.scrollTop = rows[first].offsetTop;
    const observer = new ResizeObserver(size);
    observer.observe(table);
    return () => { observer.disconnect(); clearTimeout(settling); interrupt(); };
  });
</script>

{#if comparison}
  <figure>
    <figcaption id="comparison-title">For example, take Line 33 to Santa Monica</figcaption>
    <p>Scroll through all 81 stops or jump to one of the seven timepoints. All times are in the morning.</p>
    <div class="explorer">
      <div class="pinned" bind:offsetHeight={pinnedHeight}>
        <div class="navigation">
          <div class="picker">
            <select aria-label="Jump to a timepoint" value={shown !== undefined && stops[shown].timepoint ? shown : ''}
              onchange={event => jump(Number(event.currentTarget.value))}>
              <option disabled value="">Timepoints</option>
              {#each stops as stop, index}
                {#if stop.timepoint}<option value={index}>{stop.name}</option>{/if}
              {/each}
            </select>
            <ChevronDown size={18} aria-hidden="true"/>
          </div>
          <button onclick={() => jump(first)}>Back to Figueroa</button>
          <span class="sr-only" role="status">{shown === undefined ? '' : 'Showing ' + stops[shown].name}</span>
        </div>
        <div class="columns" aria-hidden="true">
          {#each columns as column}<span>{column}</span>{/each}
        </div>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (The scroll area needs keyboard access, and its listeners only notice scrolling.) -->
      <div class="trip" bind:this={trip} role="region" aria-label="Line 33 stops" tabindex="0"
        style:scroll-margin-top={pinnedHeight+'px'} onscroll={scrolled} onfocus={resume}
        onwheel={interrupt} ontouchmove={interrupt} onkeydown={press}>
        <table bind:this={table} aria-labelledby="comparison-title">
          <thead>
            <tr>
              {#each columns as column}<th scope="col"><span class="sr-only">{column}</span></th>{/each}
            </tr>
          </thead>
          <tbody>
            {#each stops as stop, index}
              <tr class={{example:index>=first && index<=last}}>
                <th scope="row" class={{timepoint:stop.timepoint}}>
                  {stop.name}
                  {#if stop.timepoint}<span>Timepoint</span>{/if}
                  {#if index>=first && index<=last}<span class="sr-only">Highlighted</span>{/if}
                </th>
                <td>{stop.due}</td>
                <td>{stop.time}</td>
                <td class={{grade:true,late:stop.grade==='Late',early:stop.grade==='Early',neutral:stop.grade==='Start'}}>{stop.grade}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </div>
    <p class="note">* We used the last report as the bus approached the stop. The actual arrival may have been later.</p>
    <h3>Figueroa to Vermont</h3>
    <div class="rates">
      {#each groups as {label,count,total}}
        <div>{label}<strong>{count} of {total} on time</strong>{100 * count / total}%</div>
      {/each}
    </div>
    <p>Vermont is the only timepoint in the highlighted stretch. If we counted only Vermont, we’d miss the late arrivals at Figueroa and Oak. Both rates use our arrival times.</p>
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
      <p>Your stop is <strong>{percent === 25 ? 'a quarter of the way' : percent === 50 ? 'halfway' : 'three quarters of the way'}</strong> between reports, so we use <strong>{seconds} seconds</strong> of the two minutes.</p>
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
  .explorer { display:flex; flex-direction:column; max-height:100svh; margin-top:8px; --name:38%; --due:14%; --recorded:25% }
  .pinned { position:sticky; top:0; z-index:2; background:var(--paper) }
  .navigation { display:flex; flex-wrap:wrap; justify-content:space-between; gap:6px; padding:10px 0 }
  .picker { position:relative }
  .picker :global(svg) { position:absolute; right:14px; top:50%; transform:translateY(-50%); pointer-events:none }
  /* Reserve the same scrollbar space as the table, so the headings stay over their columns. */
  .columns,.trip { scrollbar-gutter:stable }
  .columns { overflow:hidden; display:grid; grid-template-columns:var(--name) var(--due) var(--recorded) 1fr; text-align:center; font-weight:700; padding:8px 0; border-block:1px solid #b6bdc1 }
  .columns span:first-child { text-align:left; padding-left:8px }
  .navigation button,select { font:inherit; font-weight:600; padding:6px 12px; border:1px solid #757b80; border-radius:24px; min-height:44px; color:var(--ink) }
  select { appearance:none; max-width:100%; padding:6px 40px 6px 16px; background:var(--paper); cursor:pointer }
  .trip { overflow:auto; position:relative; border-bottom:1px solid #b6bdc1; box-sizing:content-box }
  .trip:focus-visible { outline:3px solid #0072bc }
  /* The headings cover the top edge of that outline, so they draw it instead. */
  .pinned:has(+ .trip:focus-visible) .columns { border-bottom-color:#0072bc; box-shadow:inset 0 -2px #0072bc }
  thead th { padding:0 }
  .example { background:#0072bc0d }
  .example td:last-child { box-shadow:inset -3px 0 #0072bc }
  h3 { margin:24px 0 12px; font-size:1.125rem; text-align:center }
  table { margin:0; border-collapse:collapse; width:100%; table-layout:fixed; text-align:center }
  th,td { padding:8px 0 }
  th:first-child { text-align:left; width:var(--name) }
  th:nth-child(2) { width:var(--due) }
  th:nth-child(3) { width:var(--recorded) }
  tbody th span { display:block }
  tbody th span,.note { font-weight:400; font-size:.9375rem; color:#52575d }
  tbody th { position:relative; padding-left:28px; font-weight:700 }
  tbody th::before { content:''; position:absolute; inset:0 auto 0 7px; width:2px; background:#707982 }
  tbody tr:first-child th::before { top:50% }
  tbody tr:last-child th::before { bottom:50% }
  tbody th::after { content:''; position:absolute; top:50%; left:0; transform:translateY(-50%); width:16px; height:16px; box-sizing:border-box; border:3px solid var(--ink); border-radius:50%; background:var(--paper) }
  tbody th:not(.timepoint)::after { width:10px; height:10px; left:3px; border-width:2px }
  .grade { font-weight:700; color:#00653d }
  .grade::before { content:''; display:inline-block; width:12px; height:12px; border-radius:50%; margin-right:8px; background:var(--timed) }
  .early { color:#805000 }
  .early::before { background:#b57900 }
  .neutral { color:#52575d }
  .neutral::before { display:none }
  .late { color:#b02427 }
  .late::before { background:var(--late) }
  .rates { display:grid; grid-template-columns:1fr 1fr; gap:12px; text-align:center; color:#52575d; margin-bottom:20px }
  .rates strong { display:block; font-size:clamp(1.125rem,3vw,1.5rem); letter-spacing:-.03em }
  .note { margin-top:12px }
  .estimate { margin-top:32px }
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
  button:active { background:var(--ink); color:white }
  [role=status]:not(:empty) { margin:18px auto 0; padding:0; text-align:center; max-width:32rem }
  [role=status] p { text-wrap:balance }
  .calculation { margin-top:6px; font-size:clamp(1rem,4vw,1.25rem); font-weight:600 }
  .calculation strong { color:#005687 }
  .limits { margin-top:24px; color:#52575d }
  @media(max-width:520px) {
    .navigation button,select { font-size:.875rem; padding-inline:8px }
    .picker :global(svg) { right:8px }
    select { padding-right:28px }
    table,.columns { font-size:.875rem; line-height:1.35 }
    tbody th span,.note { font-size:.8125rem }
    tbody th { overflow-wrap:anywhere; padding-left:20px; letter-spacing:-.025em }
    .rates { font-size:.875rem }
    .grade::before { display:none }
    button { padding-inline:16px }
  }
  @media(max-width:360px) {
    table,.columns { font-size:.8125rem }
    tbody th { padding-left:0 }
    tbody th::before,tbody th::after { display:none }
    .explorer { --name:35%; --recorded:28% }
  }
</style>
