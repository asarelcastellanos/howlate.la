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

    <h2>Why this exists</h2>
    <p>I spent my childhood and early adulthood riding public transit, so I know unreliable service well.</p>
    <p>Transit apps are great at showing where your bus is now, and Metro reports how its system does overall. I wanted an independent record of the days already gone by: how late a line tends to run, at which stops, and at what hour. I built HowLate.LA to share that history with riders, journalists, researchers, and anyone else who wants to look.</p>

    <h2>How it works</h2>
    <ol>
      <li><strong>Record.</strong> Buses and trains report their locations around the clock. HowLate.LA maps them live and saves the reports.</li>
      <li><strong>Compare.</strong> HowLate.LA checks each day against that day's timetable. On time means no more than 1 minute early or 5 minutes late at a scheduled stop.</li>
      <li><strong>Publish.</strong> New line results come out every morning, free for anyone to use.</li>
    </ol>

    <h2>What the numbers can't tell you</h2>
    <p>GPS reports go missing, and some are wrong. Some bus stop times are estimated from the reports before and after. The archive starts in August 2026 and doesn't cover earlier years. These aren't LA Metro's official figures and may differ.</p>

    <h2>Free to use</h2>
    <p>Published results are free to use, including commercially, under <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a> with credit to HowLate.LA. Live vehicle positions aren't offered for reuse. The code is open source on <a href="https://github.com/asarelcastellanos/howlate.la">GitHub</a>.</p>

    <h2>Who makes it</h2>
    <p>Asarel Castellanos makes HowLate.LA, an independent project not affiliated with or endorsed by LA Metro. Found a mistake? <a href="https://github.com/asarelcastellanos/howlate.la/issues">Open an issue on GitHub</a>.</p>
  </article>
</main>
<Footer/>

<style>
  article { max-width:42rem; margin:0 auto; padding:56px 0 }
  h1 { font-size:clamp(38px,5vw,60px) }
  h2 { margin:40px 0 0; font-size:24px }
  p,li { margin:12px 0 0; font-size:18px; line-height:1.55; color:#52575d }
  ol { margin:0; padding-left:1.4em }
  a { text-decoration:underline }
</style>
