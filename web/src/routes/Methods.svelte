<script lang="ts">
  import { onMount } from 'svelte';
  import { currentRun, enoughCoverage } from './homeData';

  let run = $state<string>();
  onMount(() => {
    const controller = new AbortController();
    currentRun(AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]))
      .then(url => run = url)
      .catch(() => run = '');
    return () => controller.abort();
  });

  const first = -240;
  const last = 480;
  let delay = $state(300);
  const grade = $derived(delay < -60 ? 'Early' : delay > 300 ? 'Late' : 'On time');
  const offset = $derived(Math.abs(delay));
  const sign = $derived(delay < 0 ? '−' : delay > 0 ? '+' : '');
  const pad = (n:number) => String(n).padStart(2,'0');

  function clock(seconds:number) {
    const time = 8 * 3600 + seconds;
    return Math.floor(time/3600) + ':' + pad(Math.floor(time/60)%60) + ':' + pad(time%60);
  }
</script>

<main id="main">
  <h1>Data &amp; Methods</h1>

  <figure>
    <figcaption>
      <dfn>on time</dfn> <em>adverbial phrase</em>
      <p>Arriving at a stop between <strong>one minute early</strong> and <strong>five minutes late</strong>, including both limits.</p>
      <span>For example, a bus due at <strong>8:00 a.m.</strong> is on time from <strong>7:59</strong> through <strong>8:05</strong>.</span>
    </figcaption>
    <div class="reading">
      <button aria-label="One second earlier" disabled={delay === first} onclick={() => delay--}>−1 s</button>
      <output for="arrival" aria-atomic="true">
        <span>{clock(delay)}</span>
        <strong>
          <i class={{early:grade==='Early',late:grade==='Late'}}></i>{grade}
          <small>{sign}{Math.floor(offset/60)}m {pad(offset%60)}s</small>
        </strong>
      </output>
      <button aria-label="One second later" disabled={delay === last} onclick={() => delay++}>+1 s</button>
    </div>
    <div class="scale">
      <div class="due" aria-hidden="true">Due 8:00</div>
      <input id="arrival" type="range" min={first} max={last} step="1" bind:value={delay}
        aria-valuetext="{clock(delay)} a.m., {grade}"/>
      <div class="times" aria-hidden="true">
        {#each [first,-60,300,last] as time}
          <span>{clock(time).slice(0,-3)}</span>
        {/each}
      </div>
      <div class="bands" aria-hidden="true">
        <b class="early">Early</b><b>On time</b><b class="late">Late</b>
      </div>
    </div>
    <label for="arrival">Adjust the arrival time</label>. Try <strong>+1&nbsp;s</strong> at <strong>8:05:00</strong>.
  </figure>

  <section>
    <h2>How we time a stop</h2>
    <div>
      <p>We match <a target="_blank" rel="noopener" href="https://developer.metro.net/">LA Metro’s vehicle reports</a> to the timetable in effect for each Los Angeles service day. We leave out the first stop of each trip because vehicles can wait there before departure.</p>
      <p>We use the first report showing the vehicle stopped. If we only see it approaching, as often happens at the end of a line, we use the last approach report. That can make an arrival look early.</p>
      <p>If a bus sends no report at a stop, we estimate when it passed. For example, halfway between two GPS positions means halfway between the two report times. Both reports must come from the same bus, at most five minutes apart. We don’t do this for trains.</p>
    </div>
  </section>
  <section>
    <h2>What the numbers mean</h2>
    <div>
      <dl>
        <div><dt>On-time rate</dt><dd>The share of measured arrivals that fall within the on-time window above. Each arrival counts once, including bus estimates.</dd></div>
        <div><dt>Median delay</dt><dd>The middle value when we sort delays from earliest to latest relative to schedule.</dd></div>
        <div><dt>Stop coverage</dt><dd>The share of scheduled arrivals we could time. A gap could mean a canceled trip or a tracker that stopped reporting.</dd></div>
      </dl>
      <p>On the <a href="/#this-week">weekly chart</a>, we fade points with less than {enoughCoverage}% coverage. The summary counts a day only if bus and rail both reach {enoughCoverage}%.</p>
      <p>We apply <a target="_blank" rel="noopener" href="https://busstophub.metro.net/wp-content/uploads/2025/10/TSP-2025-Adopted-7-17-2025.pdf#page=23">Metro’s 2025 bus standard</a> for on-time arrivals to both buses and trains. Metro checks buses at selected stops and trains at the end of the line. We count every scheduled arrival we can time after the first stop, so our rates can differ.</p>
    </div>
  </section>
  <section>
    <h2>Use the data</h2>
    <div>
      {#if run}
        <p><a target="_blank" rel="noopener" href={run+'network.json'}>Open the latest network report (JSON)</a></p>
      {:else if run === ''}
        <p role="status">We couldn’t load the latest report link.</p>
      {/if}
      <p>We publish JSON files daily. To fetch the latest report, replace <code>&lt;run&gt;</code> with the <code>run</code> ID in <a target="_blank" rel="noopener" href="https://data.howlate.la/site/current.json">current.json</a>.</p>
      <code class="address">https://data.howlate.la/site/<wbr/>runs/&lt;run&gt;/network.json</code>
      <p>See the <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la/tree/main/pipeline">code and file formats</a> on GitHub. Credit HowLate.LA when reusing our measurements under <a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Metro’s route names, stops and timetables have <a href="/credits.txt">separate terms</a>. We don’t offer live vehicle positions for reuse.</p>
    </div>
  </section>
</main>

<style>
  main { margin:clamp(32px,5vw,72px) auto; max-width:54rem; overflow:visible }
  h1 { text-align:center; font-size:clamp(2.25rem,6vw,4.75rem); letter-spacing:-.055em }
  figure { margin:clamp(24px,3vw,40px) 0 0; padding:24px 0 28px; border-top:1px solid var(--rule); text-align:center; color:#52575d; line-height:1.5; text-wrap:balance; font-variant-numeric:tabular-nums; --band:#008451 }
  dfn { font-size:clamp(2rem,4vw,2.75rem); color:var(--ink); font-style:normal; font-weight:700; letter-spacing:-.045em; line-height:1.1 }
  em { margin-left:8px; font:italic 1.125rem Georgia,serif }
  figcaption p { max-width:50ch; margin:10px auto 20px; font-size:clamp(1.125rem,1.7vw,1.375rem); text-wrap:balance }
  figcaption span { display:block; font-size:1.0625rem }
  strong,.reading,.bands { color:var(--ink) }
  .reading { margin:12px 0; display:flex; align-items:center; justify-content:center; gap:clamp(8px,4vw,40px) }
  output { display:grid; justify-items:center; min-width:12rem; gap:8px }
  output span { font-size:clamp(2.125rem,7.6vw,4rem); font-weight:700; letter-spacing:-.04em; line-height:1 }
  output strong { display:flex; align-items:center; gap:8px; font-size:1.125rem; white-space:nowrap }
  output small { padding-left:12px; margin-left:4px; border-left:1px solid #b6bbc0; font-size:1rem; font-weight:400; color:#52575d }
  i { width:14px; height:14px; border-radius:50%; background:var(--band); border:1px solid #0002 }
  button { padding:8px 12px; border-radius:24px; min-height:44px; border:1px solid #757b80; white-space:nowrap }
  button:enabled:hover { background:#edf3f8 }
  button:enabled:active { background:var(--ink); color:white }
  button:disabled { opacity:.45; cursor:default }
  .scale { margin:0 auto 16px; padding:0 16px; max-width:45rem; font-size:.9375rem }
  .early { --band:#b57900 }
  .late { --band:#d73035 }
  .due { position:relative; left:calc(100% / 3); width:max-content; transform:translateX(-50%); font-weight:700; color:var(--ink) }
  .due::after { content:''; position:absolute; top:calc(100% + 3px); left:50%; width:2px; height:27px; background:var(--ink); box-shadow:0 0 0 1px var(--paper) }
  .bands,.times { display:grid; grid-template-columns:1fr 2fr 1fr }
  .bands b { position:relative; padding-top:4px }
  .bands b::after { content:''; position:absolute; inset:auto 0 calc(100% + 1.25em + 14px); height:16px; background:var(--band); z-index:-1 }
  .bands b+b::before { content:''; position:absolute; left:0; bottom:calc(100% + 1.25em + 8px); width:1px; height:28px; background:var(--ink) }
  input { appearance:none; position:relative; z-index:2; display:block; width:calc(100% + 28px); height:44px; margin:0 -14px; background:none; padding:0; cursor:grab }
  input:focus-visible { outline:3px solid #0072bc!important }
  input:active { cursor:grabbing }
  input::-webkit-slider-thumb { appearance:none; width:28px; height:28px; border:6px solid var(--ink); border-radius:50%; background:white }
  input::-moz-range-thumb { width:16px; height:16px; border:6px solid var(--ink); border-radius:50%; background:white }
  input:hover::-webkit-slider-thumb { border-color:#0072bc }
  input:hover::-moz-range-thumb { border-color:#0072bc }
  .times { grid-template-columns:1fr 2fr 1fr 0; line-height:1.25 }
  .times span { width:max-content; justify-self:start; transform:translateX(-50%) }
  .times span:nth-child(2),.times span:nth-child(3) { color:var(--ink); font-weight:700 }
  section { display:grid; grid-template-columns:1fr 2.1fr; gap:32px; padding:28px 0; border-top:1px solid var(--rule) }
  h2 { margin:0; font-size:1.625rem; letter-spacing:-.035em; text-wrap:balance }
  section div { min-width:0 }
  p,dl { margin:0; line-height:1.5; font-size:1.0625rem; color:#343a41; text-wrap:pretty }
  dl { margin-bottom:16px }
  dl div { display:grid; grid-template-columns:7.5em 1fr; gap:12px }
  dl div+div { margin-top:12px }
  dt { font-weight:700; color:var(--ink) }
  dd { margin:0 }
  p+p,.address { margin-top:12px }
  code { font-size:.9375rem }
  .address { display:block; overflow-wrap:anywhere; margin-bottom:12px }
  a { color:var(--ink); text-decoration:underline; text-underline-offset:3px }
  a:hover { color:#0066a6 }
  @media(max-width:680px) {
    section { grid-template-columns:1fr; gap:12px; padding:24px 0 }
    .scale { font-size:.875rem }
    .reading { gap:clamp(8px,calc(10vw - 24px),28px) }
    output { min-width:9.75rem }
    output strong { gap:6px; font-size:1rem }
    output small { padding-left:8px; margin-left:2px; font-size:.9375rem }
    i { width:12px; height:12px }
    button { padding-inline:8px }
  }
  @media(max-width:520px) {
    dl div { grid-template-columns:1fr; gap:0 }
  }
</style>
