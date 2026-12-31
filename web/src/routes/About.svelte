<script lang="ts">
  import { ArrowUpRight } from '@lucide/svelte';
</script>

<main id="main">
  <div class="title">
    <h1>Why I built<br/>HowLate.LA</h1>
    <p>By <a target="_blank" rel="author noopener" href="https://asarelcastellanos.com">Asarel Castellanos</a></p>
  </div>

  <div class="letter">
    <p class="lead">I built HowLate.LA to give Los Angeles an independent record of how often Metro runs on time.</p>
    <p>Growing up in LA, I planned my day around bus and train schedules because my parents didn’t drive. My family counted on Metro. That’s why I’m firmly pro-transit and why I want the city to invest more in reliable service.</p>
    <p>I wanted a way for other riders and me to tell whether a late bus was an exception or part of a pattern. I archive Metro’s vehicle reports and compare them with each day’s schedule. The resulting statistics let you compare <a target="_blank" rel="noopener" href="/#how-late">on-time rates for buses and trains</a>, explore <a target="_blank" rel="noopener" href="/#this-week">delays over the week</a> and <a target="_blank" rel="noopener" href="/data">download the data</a> for your own analysis.</p>
    <p>Whether you ride Metro, advocate for better service or cover transit as a journalist, I hope you’ll use these numbers to show where service falls short. Ask Metro, your City Council member and especially our mayor what they’ll do to improve it.</p>
    <address>
      The best ways to reach me are by email at <a target="_blank" rel="noopener" href="mailto:asarelc@gmail.com">asarelc@gmail.com</a>
      or through <a target="_blank" rel="noopener" href="https://x.com/asarelathome">@asarelathome on X (Twitter)</a>.
    </address>
  </div>

  <section>
    <h2>Speak up for better service</h2>
    <a target="_blank" rel="noopener" href="https://ccatsform.metro.net/customercomments">Share your experience with Metro <ArrowUpRight size={18}/></a>
    <a target="_blank" rel="noopener" href="https://lacity.gov/neighborhoodinfo">Find your City Council member <ArrowUpRight size={18}/></a>
    <a target="_blank" rel="noopener" href="https://mayor.lacity.gov/contact">Contact the mayor’s office <ArrowUpRight size={18}/></a>
  </section>
</main>

<style>
  main {
    display:grid; grid-template-columns:40% 52%; justify-content:space-between; align-content:center;
    max-width:70rem; min-height:100svh; margin:auto; padding-block:clamp(32px,6svh,80px); overflow:visible;
    font-size:clamp(1.125rem,1.42vw,1.25rem); line-height:1.5
  }
  h1 { font-size:min(6.6vw,5.125rem); line-height:.98; letter-spacing:-.056em }
  p { margin:0; font:inherit; color:#343a41; text-wrap:pretty }
  .title p { margin-top:16px; font-size:1rem }
  .letter { grid-area:1 / 2 / 3 }
  p+p { margin-top:1em }
  .lead { font-size:1.28em; letter-spacing:-.025em; line-height:1.32; color:var(--ink) }
  address { margin-top:1em; color:#343a41; text-wrap:pretty; font-size:1rem; font-style:normal }
  a { color:var(--ink); font-weight:500; text-decoration:underline; text-underline-offset:3px }
  a:hover { color:#0066a6 }
  a:active { color:#004875 }
  section { align-self:end; margin-top:40px; max-width:24rem }
  h2 { margin:0 0 16px; font-size:1.35rem; letter-spacing:-.035em }
  section a { display:flex; align-items:center; justify-content:space-between; gap:8px; border-top:1px solid var(--rule); padding:14px 0; font-size:1rem; text-decoration:none }
  section a:last-child { border-bottom:1px solid var(--rule) }
  section a:hover { text-decoration:underline }
  section :global(svg) { flex:none }
  @media(min-width:881px) and (max-height:740px) {
    main { font-size:1.0625rem; line-height:1.4; padding-block:24px }
    p+p { margin-top:.8em }
  }
  @media(max-width:880px) {
    main { display:block; max-width:34rem; padding-block:32px 56px }
    h1 { font-size:min(14vw,4.5rem) }
    .letter { margin-top:28px }
    section { max-width:none }
  }
</style>
