<script lang="ts">
  import Header from '../Header.svelte';
  import Footer from '../Footer.svelte';
  import '../site.css';

  const summary = 'An independent record of how LA Metro buses and trains run against the timetable, live and over time.';
</script>

<svelte:head>
  <title>About | HowLate.LA</title>
  <meta name="description" content={summary}>
  <meta property="og:title" content="About HowLate.LA">
  <meta property="og:description" content={summary}>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HowLate.LA">
</svelte:head>
<Header/>
<main>
  <article>
    <h1>About HowLate.LA</h1>
    <p>{summary}</p>

    <section>
      <h2>Why this exists</h2>
      <p>I spent my childhood and early adulthood riding public transit, so I know unreliable service well.</p>
      <p>Transit apps are great at showing where your bus is now, and Metro reports how its system does overall. I wanted an independent record of the days already gone by: how late a line tends to run, at which stops, and at what hour. I built HowLate.LA to share that history with riders, journalists, researchers, and anyone else who wants to look.</p>
    </section>

    <section>
      <h2>How it works</h2>
      <ol>
        <li><span class="segment" aria-hidden="true"><span class="train"></span></span><strong>Record.</strong> Buses and trains report their locations around the clock. HowLate.LA maps them live and saves the reports.</li>
        <li><span class="segment" aria-hidden="true"><span class="train"></span></span><strong>Compare.</strong> HowLate.LA checks each day against that day's timetable. On time means no more than 1 minute early or 5 minutes late at a scheduled stop.</li>
        <li><strong>Publish.</strong> New line results come out every morning, free for anyone to use.</li>
      </ol>
    </section>

    <section>
      <h2>What the numbers can't tell you</h2>
      <p>GPS reports go missing, and some are wrong. Some bus stop times are estimated from the reports before and after. The archive starts in August 2026 and doesn't cover earlier years. These aren't LA Metro's official figures and may differ.</p>
    </section>

    <section>
      <h2>Free to use</h2>
      <p>Published results are free to use, including commercially, under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> with credit to HowLate.LA. Live vehicle positions aren't offered for reuse. The code is open source on <a href="https://github.com/asarelcastellanos/howlate.la">GitHub</a>.</p>
    </section>

    <section>
      <h2>Who makes it</h2>
      <p>Asarel Castellanos makes HowLate.LA, an independent project not affiliated with or endorsed by LA Metro. Found a mistake? <a href="https://github.com/asarelcastellanos/howlate.la/issues">Open an issue on GitHub</a>.</p>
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
    content:""; position:absolute; left:7px; top:.5lh; height:100%; border-left:10px solid var(--ink);
  }
  li::after {
    content:""; position:absolute; left:0; top:calc(.5lh - 12px);
    width:18px; height:18px; border:3px solid var(--ink); border-radius:50%; background:white;
  }
  .segment {
    position:absolute; z-index:1; left:0; top:calc(.5lh - 18px); width:24px; height:100%;
    pointer-events:none;
  }
  .train {
    display:block; height:36px; border:3px solid var(--ink); border-radius:8px;
    background:#00968c; box-shadow:inset 0 0 0 2px white;
  }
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
