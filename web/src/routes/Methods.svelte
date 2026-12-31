<script lang="ts">
  import { onMount } from 'svelte';
  import StopExamples from './StopExamples.svelte';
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

  <dl>
    <div>
      <dt><dfn>on time</dfn> <i>adverbial phrase</i></dt>
      <dd>
        Arriving no more than <strong>one minute early</strong> or <strong>five minutes late</strong>.
        <figure>
          <figcaption>A bus or train due at <strong>8:00 a.m.</strong> is on time from <strong>7:59 through 8:05</strong>. Try adding one second at 8:05:00.</figcaption>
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
            <div class="track" aria-hidden="true"><i class="early"></i><i></i><i class="late"></i></div>
            <input id="arrival" type="range" min={first} max={last} step="1" bind:value={delay}
              aria-valuetext="{clock(delay)} a.m., {grade}"/>
            <div class="times" aria-hidden="true">
              {#each [first,-60,300,last] as time}
                <span>{clock(time).slice(0,-3)}</span>
              {/each}
            </div>
            <div class="bands" aria-hidden="true">
              <b>Early</b><b>On time</b><b>Late</b>
            </div>
          </div>
          <label for="arrival">Adjust the arrival time</label> with the slider or the one-second buttons.
        </figure>
      </dd>
    </div>
  </dl>

  <section>
    <h2>How we time a stop</h2>
    <p>We compare <a target="_blank" rel="noopener" href="https://developer.metro.net/">LA Metro’s vehicle reports</a> with the schedule for that day in Los Angeles. We use the first report showing the bus or train stopped at your stop.</p>
    <p>We skip the first stop because vehicles can wait there before the trip starts. If we only see it approaching, as often happens at the end of a line, we use the last approach report. That can make an arrival look early.</p>
    <StopExamples/>
  </section>

  <section>
    <h2>What the numbers mean</h2>
    <dl>
      <div>
        <dt><dfn>on-time rate</dfn> <i>noun</i></dt>
        <dd>The share of measured arrivals that were on time. Each timed arrival counts once, including bus estimates. Lines with more trips or stops carry more weight, regardless of how many people ride.</dd>
      </div>
      <div>
        <dt><dfn>median delay</dfn> <i>noun</i></dt>
        <dd>The middle value when we sort delays from smallest to largest. Early arrivals have negative delays.</dd>
      </div>
      <div>
        <dt><dfn>stop coverage</dfn> <i>noun</i></dt>
        <dd>
          The share of scheduled arrivals we could time. A gap could mean a canceled trip or a tracker that stopped reporting.
          <p>On the <a href="/#this-week">weekly chart</a>, we fade points with less than {enoughCoverage}% coverage. The summary counts a day only if bus and rail both reach {enoughCoverage}%.</p>
        </dd>
      </div>
    </dl>
  </section>

  <section>
    <h2>Why our rates can differ from Metro’s</h2>
    <p>We use the on-time window in <a target="_blank" rel="noopener" href="https://busstophub.metro.net/wp-content/uploads/2025/10/TSP-2025-Adopted-7-17-2025.pdf#page=23">Metro’s bus standard</a> for buses and trains. Metro checks buses at selected stops called checkpoints. We count every arrival we can time after the first stop.</p>
    <p>On December 29, 2026, a <strong>Line 33</strong> bus due at Venice and Figueroa at 8:00 a.m. arrived at <strong>8:07</strong>. By Venice and Vermont, the next checkpoint, it was only <strong>two minutes late</strong>. That counts as on time.</p>
    <StopExamples comparison/>
    <p class="timing"><strong>Bus arrivals and departures.</strong> Metro checks when a bus <a target="_blank" rel="noopener" href="https://datamade-metro-pdf-merger.s3.amazonaws.com/2025-0599.pdf#page=9">leaves a checkpoint</a>. We check when it arrives. A bus can arrive early, wait and leave on time.</p>
    <p><strong>Train arrivals.</strong> Metro checks when a train reaches the last station. We also count arrivals at stations along the way.</p>
  </section>

  <section>
    <h2>Use the data</h2>
    <p>Our daily network report includes the numbers behind <a href="/#how-late">Bus vs. Rail</a> and <a href="/#this-week">This week on Metro</a>. You can open the JSON file in your browser or import it into a spreadsheet that supports JSON.</p>
    {#if run}
      <p><a target="_blank" rel="noopener" href={run+'network.json'}>Open the latest network report (JSON)</a></p>
    {:else if run === ''}
      <p role="status">We couldn’t load the latest report link. Try reloading this page.</p>
    {/if}
    <details>
      <summary>How to read the report</summary>
      <p><strong>Overall results.</strong> Open <code>bus</code> or <code>rail</code>, then <code>all</code>. The <code>ontime</code> value is the percentage of timed arrivals that were on time. The <code>med</code> value is the median delay in seconds. For example, <code>"med": 90</code> means one minute and 30 seconds late.</p>
      <p><strong>Daily results.</strong> In <code>week</code>, find the date you want under <code>service_date</code>, then choose <code>bus</code> or <code>rail</code>. To calculate stop coverage, divide timed arrivals (<code>n</code>) by scheduled arrivals (<code>sched</code>) and multiply by 100. The total <code>n</code> already includes estimates (<code>est</code>).</p>
    </details>
    <details>
      <summary>How to get the latest report automatically</summary>
      <p>The report’s address changes with each update. Have your script start at <a target="_blank" rel="noopener" href="https://data.howlate.la/site/current.json">current.json</a> each time it runs.</p>
      <p>Read the <code>run</code> field. Replace <code>{'{run}'}</code> in the address below with that value, then fetch the file.</p>
      <code class="address">https://data.howlate.la/site/<wbr/>runs/{'{run}'}/network.json</code>
      <p>See the <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la/tree/main/pipeline">code and file formats on GitHub</a>.</p>
    </details>
    <p class="credit">You can share or adapt our measurements under <a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Credit <strong>HowLate.LA</strong> as the source. Metro’s <a href="/credits.txt">separate terms</a> cover its routes, stops and schedules. We don’t offer live vehicle positions for reuse.</p>
  </section>
</main>

<style>
  main {
    max-width:42rem; margin:clamp(32px,5vw,64px) auto; overflow:visible;
    --timed:#008451; --late:#d73035
  }
  h1 { font-size:clamp(2.375rem,7vw,4.75rem); letter-spacing:-.055em; margin-bottom:clamp(24px,3vw,40px) }
  dl { margin:0 }
  section dl>div { display:grid; grid-template-columns:10rem 1fr; gap:20px }
  section dl>div+div { margin-top:24px }
  section dt { flex-direction:column; gap:2px }
  section dd { margin:0; font-size:1.0625rem }
  dt { display:flex; align-items:baseline; flex-wrap:wrap; gap:4px 12px }
  dfn { font-size:1.25rem; line-height:1.3; font-weight:700; font-style:normal; letter-spacing:-.025em }
  main>dl dfn { font-size:1.5rem }
  h2 { font-size:clamp(1.75rem,4vw,2.25rem); font-style:normal; font-weight:700; letter-spacing:-.04em; line-height:1.12 }
  dt i { font:italic 1rem Georgia,serif; color:#52575d }
  dd { margin:4px 0 0; font-size:1.125rem; line-height:1.45; color:#343a41; text-wrap:pretty }
  figure { margin:16px 0 4px; text-align:center; color:#52575d; font-size:1rem; line-height:1.5; text-wrap:balance; font-variant-numeric:tabular-nums; --band:var(--timed) }
  figcaption { text-align:left; text-wrap:pretty; font-size:1.0625rem }
  strong,.reading,.bands { color:var(--ink) }
  .reading { margin:20px 0 12px; display:flex; align-items:center; justify-content:center; gap:clamp(8px,4vw,40px) }
  output { display:grid; justify-items:center; min-width:12rem; gap:8px }
  output span { font-size:clamp(2.125rem,7.6vw,4rem); font-weight:700; letter-spacing:-.04em; line-height:1 }
  output strong { display:flex; align-items:center; gap:8px; font-size:1.125rem; white-space:nowrap }
  output small { padding-left:12px; margin-left:4px; border-left:1px solid #b6bbc0; font-size:1rem; font-weight:400; color:#52575d }
  output i { width:14px; height:14px; border-radius:50%; background:var(--band); border:1px solid #0002 }
  button { padding:8px 12px; border-radius:24px; min-height:44px; border:1px solid #757b80; white-space:nowrap }
  button:enabled:hover { background:#edf3f8 }
  button:enabled:active { background:var(--ink); color:white }
  button:disabled { opacity:.45; cursor:default }
  .scale { display:grid; grid-template-columns:100%; margin-bottom:16px; padding:0 16px; font-size:.9375rem }
  .early { --band:#b57900 }
  .late { --band:var(--late) }
  .due { position:relative; left:calc(100% / 3); width:max-content; transform:translateX(-50%); font-weight:700; color:var(--ink) }
  .due::after { content:''; position:absolute; top:calc(100% + 3px); left:50%; width:2px; height:27px; background:var(--ink); box-shadow:0 0 0 1px var(--paper) }
  .track,.bands,.times { display:grid; grid-template-columns:1fr 2fr 1fr }
  .track,input { grid-area:2 / 1; align-self:center }
  .track { grid-template-rows:16px }
  .track i { background:var(--band) }
  .track i+i::before { content:''; display:block; height:28px; width:1px; background:var(--ink); transform:translateY(-6px) }
  .bands b { padding-top:4px }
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
  section { margin-top:clamp(44px,6vw,72px) }
  h2 { margin:0 0 16px; text-wrap:balance }
  p { margin:0; line-height:1.5; font-size:1.125rem; color:#343a41; text-wrap:pretty }
  dd p { margin-top:12px; font-size:1.0625rem; color:#52575d }
  .timing { margin-top:24px }
  details { margin-top:16px }
  details+details { margin-top:8px }
  .credit { margin-top:20px; font-size:1rem; color:#52575d }
  summary { cursor:pointer; font-weight:600; padding-block:10px }
  summary:hover { text-decoration:underline; text-underline-offset:3px }
  details p { margin-top:8px; font-size:1.0625rem }
  p+p,.address { margin-top:12px }
  code { font-size:.9375rem }
  .address { display:block; overflow-wrap:anywhere; margin-bottom:12px }
  a { color:var(--ink); text-decoration:underline; text-underline-offset:3px }
  a:hover { color:#0066a6 }
  @media(max-width:600px) {
    section dl>div { display:block }
    section dt { flex-direction:row; gap:8px; margin-bottom:4px }
  }
  @media(max-width:680px) {
    p { font-size:1.0625rem }
    .scale { font-size:.875rem }
    .reading { gap:clamp(8px,calc(10vw - 24px),28px) }
    output { min-width:9.75rem }
    output strong { gap:6px; font-size:1rem }
    output small { padding-left:8px; margin-left:2px; font-size:.9375rem }
    output i { width:12px; height:12px }
    button { padding-inline:8px }
  }
</style>
