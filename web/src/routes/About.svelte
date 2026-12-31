<script lang="ts">
  import { DTLA_STATIONS, RAIL_POINTS } from '../downtownMap';
  import City from './City.svelte';

  const crop = '202 -44 568 568';

  // Both pairs of lines share tracks in this part of Downtown. Offset each
  // color perpendicular to the track so they stay side by side around bends.
  function track(points: readonly (readonly [number, number])[], offset: number) {
    return points.map(([x, y], i) => {
      const [x1, y1] = points[i - 1] ?? points[i];
      const [x2, y2] = points[i + 1] ?? points[i];
      const scale = offset / Math.hypot(x2 - x1, y2 - y1);
      return [Math.round(x - (y2 - y1) * scale), Math.round(y + (x2 - x1) * scale)];
    }).join(' ');
  }

  const lines = [
    { line:'B', color:'#e3131b', points:track(RAIL_POINTS.BD, 8), x:332, y:100 },
    { line:'D', color:'#a05da5', points:track(RAIL_POINTS.BD, -8), x:406, y:100 },
    { line:'A', color:'#0072bc', points:track(RAIL_POINTS.A, 8), x:464, y:376 },
    { line:'E', color:'#fdb913', points:track(RAIL_POINTS.E, 8), x:538, y:376 }
  ];
</script>

<main id="main">
  <div>
    <h1>Why I built<br/>HowLate.LA</h1>
    <p class="byline">By <a href="https://asarelcastellanos.com" rel="author">Asarel Castellanos</a></p>
  </div>

  <figure>
    <div class="downtown" aria-hidden="true">
      <City {crop}/>
      <svg viewBox={crop}>
        {#each lines as route}
          <polyline points={route.points} stroke={route.color}/>
        {/each}
        {#each DTLA_STATIONS as stop}
          <circle cx={stop.x} cy={stop.y} r={stop.hub ? 24 : 17} fill="white" stroke="var(--ink)" stroke-width="6"/>
        {/each}
        {#each lines as route}
          <g transform="translate({route.x} {route.y})">
            <circle r="34" fill={route.color} stroke="var(--paper)" stroke-width="4"/>
            <text y="14" text-anchor="middle" fill={route.line === 'E' ? 'var(--ink)' : 'white'}>{route.line}</text>
          </g>
        {/each}
      </svg>
    </div>
    <figcaption>The A, B, D and E lines meet at <strong>7th St / Metro Center</strong> in Downtown Los Angeles.</figcaption>
  </figure>

  <div class="letter">
    <div>
      <p class="lead"><strong>My parents didn’t drive.</strong> I grew up getting around Los Angeles on buses and trains.</p>

      <p>I’m a native Angeleno, and I’ve lived in Midtown, Koreatown, Pico-Union and South Central. I’ve seen how good LA Metro can be and how painful it is to wait at a stop wondering if the bus is late or if it’s coming at all.</p>

      <p>This site is not neutral. I’m firmly pro-transit because my family depended on it. I want Los Angeles to put more money into bus and rail service so riders can count on it.</p>
    </div>

    <div>
      <p>I built HowLate.LA as an independent check on <a href="/#how-late">how Metro is performing</a>. Every day, I compare Metro’s public vehicle reports with its schedules to see how often buses and trains arrive on time.</p>

      <p>If a bus is missing from the data, I can’t tell you whether Metro canceled the trip or the tracker stopped reporting. On <a href="/data">Data &amp; Methods</a>, I explain how I time arrivals and share the daily files.</p>

      <p>Whether you ride Metro, advocate for better service or cover transit as a journalist, I hope you’ll use these numbers to show where service falls short. Ask Metro, your City Council member and especially our mayor what they’ll do to improve it.</p>

      <address>
        <strong>Asarel Castellanos</strong>
        <a href="mailto:asarelc@gmail.com">asarelc@gmail.com</a>
        <a href="https://x.com/asarelathome">@asarelathome on X</a>
      </address>
    </div>
  </div>
</main>

<style>
  main {
    display:grid; grid-template-columns:42% 50%; grid-template-rows:auto 1fr; justify-content:space-between;
    max-width:70rem; margin:clamp(40px,5vw,80px) auto; overflow:visible;
    font-size:clamp(1.125rem,1.5vw,1.25rem); line-height:1.5
  }
  h1 { font-size:min(6.9vw,5.375rem); line-height:.98; letter-spacing:-.056em; text-wrap:balance }
  .byline { margin-top:16px; font-size:1rem; line-height:1.5 }
  figure { grid-area:2 / 1; margin:clamp(32px,4vw,56px) 0 0 }
  .downtown { position:relative; width:88%; aspect-ratio:1; margin:auto; border-radius:50%; overflow:hidden }
  .downtown :global(.city) { mask-image:none }
  .downtown :global(.streets) { animation:none }
  svg { position:absolute; inset:0; width:100%; height:100% }
  polyline { fill:none; stroke-width:17; stroke-linejoin:round }
  text { font-weight:700; font-size:40px }
  figcaption { max-width:23rem; margin:16px auto 0; color:#52575d; font-size:1rem; line-height:1.4; text-align:center; text-wrap:balance }
  figcaption strong { color:var(--ink); white-space:nowrap }
  .letter { grid-area:1 / 2 / 3; display:flex; flex-direction:column; gap:1em }
  p { margin:0; font:inherit; color:#343a41; text-wrap:pretty }
  p+p { margin-top:1em }
  .lead { font-size:1.4em; letter-spacing:-.025em; line-height:1.3; color:var(--ink); text-wrap:balance }
  .lead strong { display:block; letter-spacing:-.035em }
  address { display:flex; flex-wrap:wrap; gap:8px 24px; margin-top:28px; font-size:1rem; font-style:normal }
  address strong { width:100%; font-size:1.25rem; letter-spacing:-.02em }
  a { color:var(--ink); font-weight:500; text-decoration:underline; text-underline-offset:3px }
  a:hover { color:#0066a6 }
  a:active { color:#004875 }
  @media(max-width:880px) {
    main { max-width:34rem; grid-template-columns:100%; grid-template-rows:auto; gap:28px; margin-block:32px 56px }
    h1 { font-size:min(14vw,4.5rem) }
    .byline { margin-top:12px }
    .letter { display:contents }
    figure { grid-row:3; margin:0 }
    .downtown { width:min(78%,16rem) }
    figcaption { margin-top:12px }
  }
</style>
