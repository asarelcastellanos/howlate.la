<script lang="ts">
  import Train from '../Train.svelte';
  import Header from '../Header.svelte';
  import Footer from '../Footer.svelte';
  import '../site.css';

  const summary = 'An independent record of how LA Metro buses and trains run against the timetable.';
</script>

<svelte:head>
  <title>About | HowLate.LA</title>
  <meta name="description" content={summary}>
  <meta property="og:title" content="About HowLate.LA">
  <meta property="og:description" content={summary}>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HowLate.LA">
</svelte:head>
{#snippet stop(departs:boolean)}
  <svg class="station" width="18" height="18" aria-hidden="true">
    <circle cx="9" cy="9" r="7" fill="white" stroke="#22272b" stroke-width="2.6"/>
  </svg>
  {#if departs}
    <span class="segment" aria-hidden="true">
      <svg class="train" width="18" height="42" fill="var(--ink)">
        <g transform="translate(9 21) rotate(180) scale(.54)">
          <Train color="#0072bc"/>
        </g>
      </svg>
    </span>
  {/if}
{/snippet}

<Header/>
<main>
  <article>
    <h1>About HowLate.LA</h1>
    <p>{summary} The site includes a live map, on-time results by line, published data, and planned commute comparisons.</p>

    <section>
      <h2>Why I built it</h2>
      <p>I spent my childhood and early adulthood riding public transit, so I know unreliable service well.</p>
      <p>Transit apps are great at showing where your bus is right now, and LA Metro reports how its system does overall. I wanted an independent public record of the days already gone by: how late a line tends to run, at which stops, and at what hour. I built HowLate.LA to share that history with riders, journalists, researchers, and anyone else who wants to look.</p>
    </section>

    <section>
      <h2>How it works</h2>
      <ol>
        <li>{@render stop(true)}<strong>Record.</strong> LA Metro buses and trains report their locations around the clock. HowLate.LA maps them live and saves the reports.</li>
        <li>{@render stop(true)}<strong>Compare.</strong> HowLate.LA checks each day's saved reports against that day's timetable. On time means no more than 1 minute early or 5 minutes late at a scheduled stop.</li>
        <li>{@render stop(false)}<strong>Publish.</strong> New totals by line, stop, and hour come out every morning. They appear on the line pages, in the published results, and in planned commute comparisons.</li>
      </ol>
    </section>

    <section>
      <h2>What the record covers</h2>
      <p>The record starts in August 2026 and shows totals by line, stop, and hour.</p>
      <p>GPS isn't perfect, so some stops are missed and HowLate.LA estimates some bus stop times from nearby reports. Results can differ from LA Metro's own figures.</p>
    </section>

    <section>
      <h2>Use the data and code</h2>
      <p>Published results are free to use, including commercially, under <a target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> with credit to HowLate.LA. The code is open source on <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la">GitHub</a>.</p>
      <p>Live vehicle positions and the raw archive are not available for download or reuse. Terms from <a target="_blank" rel="noopener" href="https://developer.metro.net/terms-conditions/">LA Metro</a> and <a target="_blank" rel="noopener" href="https://www.goswift.ly/api-license-agreement">Swiftly</a>, which delivers the live feed, restrict redistribution. Caltrans publishes <a target="_blank" rel="noopener" href="https://tides.dds.dot.ca.gov/">historical positions</a> for LA Metro buses and trains, though you need a Google Cloud account to pay for downloads.</p>
    </section>

    <section>
      <h2>Who is behind it</h2>
      <p>I'm <a target="_blank" rel="noopener" href="https://asarelcastellanos.com">Asarel Castellanos</a>. HowLate.LA is an independent project, not affiliated with or endorsed by LA Metro.</p>
      <p>Found a mistake or have a question? <a target="_blank" rel="noopener" href="https://x.com/asarelathome">Message me on X</a> or <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la/issues">open an issue on GitHub</a>.</p>
    </section>
  </article>
</main>
<Footer/>

<style>
  article { max-width:62rem; margin:auto; padding:clamp(40px,6vw,88px) 0 }
  h1 { font-size:clamp(32px,7vw,72px); letter-spacing:-.035em }
  p,li { margin:0; font-size:clamp(16px,2.4vw,18px); line-height:1.55; color:#52575d; text-wrap:pretty }
  h1 + p { margin:24px 0 clamp(40px,5vw,72px); max-width:32em; font-size:clamp(20px,2.4vw,26px); line-height:1.35; text-wrap:balance }
  section { display:grid; gap:16px; padding:32px 0; border-top:1px solid var(--rule) }
  section:last-child { padding-bottom:0 }
  h2 { margin:0; font-size:clamp(24px,2.5vw,28px); line-height:1.15; letter-spacing:-.025em; text-wrap:balance }
  ol { margin:0; padding:0 }
  li::marker { font-size:0 }
  li { position:relative; padding-left:40px }
  li:not(:last-child) { padding-bottom:24px }
  li:not(:last-child)::before {
    content:""; position:absolute; left:9px; top:.5lh; height:100%; width:5.6px;
    transform:translateX(-50%); background:#0072bc;
  }
  .station { position:absolute; left:0; top:calc(.5lh - 9px) }
  .segment {
    position:absolute; z-index:1; left:0; top:calc(.5lh - 21px); height:100%; pointer-events:none;
  }
  .train { display:block }
  li + li .segment { opacity:0 }
  @media(prefers-reduced-motion:no-preference) {
    @supports (animation-timeline:view()) {
      ol { view-timeline:--trip }
      .segment {
        animation-name:ride,handoff; animation-timing-function:linear,steps(1); animation-fill-mode:both;
        animation-timeline:--trip;
        animation-range:contain 25% contain 80%;
      }
      li + li .segment { animation-name:arrive,board }
      /* On tall screens the list can already be visible at the top of the page. */
      @media(min-height:1150px) {
        .segment { animation-timeline:scroll(root); animation-range:10% 50% }
      }
    }
  }
  @keyframes ride { 8% { transform:none } 43%,100% { transform:translateY(100%) } }
  @keyframes arrive { 0%,57% { transform:none } 92%,100% { transform:translateY(100%) } }
  @keyframes handoff { 0% { opacity:1 } 50%,100% { opacity:0 } }
  @keyframes board { 0% { opacity:0 } 50%,100% { opacity:1 } }
  strong,a { color:var(--ink) }
  a { text-decoration:underline; text-underline-offset:3px }
  a:hover { color:#0072bc }
  @media(max-width:839px) { article { max-width:40rem } }
  @media(min-width:840px) {
    section { grid-template-columns:30% 1fr; column-gap:5%; padding:40px 0 }
    section > p,ol { grid-column:2 }
  }
</style>
