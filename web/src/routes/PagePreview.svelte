<script lang="ts">
  import { pages, routeHref } from './pages';
  import { findRoutes } from './routeSearch';

  let { data }:{data:typeof pages[number]} = $props();
  let query = $state('');
</script>


<header>
  <a href="/"><img src="/logo.png" alt="HowLate.LA home"/></a>
  <nav aria-label="Site">
    {#each pages as item}
      <a href={item.href} aria-current={data.href===item.href || data.href.startsWith(item.href+'/') ? 'page' : undefined}>{item.title}</a>
    {/each}
  </nav>
</header>
<main>
  <small>Page preview</small>
  <h1>{data.title}</h1>
  {#if data.href==='/routes'}
    <label for="filter">Find a line by number, street or destination</label>
    <input id="filter" type="search" bind:value={query}/>
    {#each findRoutes(query) as item}
      <a class="line" href={routeHref(item.route.line)}><b>{item.route.line}</b>{item.title}</a>
    {:else}
      <p>No lines matched your search.</p>
    {/each}
  {:else if data.href==='/commute'}
    <p>Comparisons by stop, direction and time of day are coming soon. For now, check how often your line arrives on time across all trips.</p>
    <a href="/routes">Find your line</a>
  {:else if data.href==='/data'}
    <p>We compare LA Metro vehicle locations with published stop times. Some arrivals are estimated between GPS reports. We exclude the first stop of each trip.</p>
    <h2>What counts as on time?</h2>
    <p>From one minute early through five minutes late. The median is the middle arrival when we sort the observations from earliest to latest.</p>
    <a href="https://data.howlate.la/site/current.json">Latest published data index</a>
  {:else if data.href==='/about'}
    <p>HowLate.LA is an independent record of how LA Metro buses and trains run against the timetable. It is unaffiliated with LA Metro.</p>
    <p>Look up a line to see how often it runs early, on time or late.</p>
    <a href="https://github.com/asarelcastellanos/howlate.la">View the project on GitHub</a>
  {/if}
</main>
<style>
  header { flex-wrap:wrap; gap:16px }
  nav { display:flex; flex-wrap:wrap; gap:12px 26px }
  a[aria-current],a:hover { text-decoration:underline; text-underline-offset:5px }
  main { max-width:700px; margin:8vh auto; line-height:1.5; overflow:visible }
  small { color:#52575d }
  h1 { margin:10px 0 30px; font-size:clamp(40px,6vw,72px); letter-spacing:-.05em }
  input { display:block; width:100%; margin:10px 0 16px; padding:14px; border:1px solid #82888f; border-radius:8px }
  input:focus-visible { outline:3px solid #0072bc!important }
  .line { display:grid; grid-template-columns:5em 1fr; font-weight:400; padding:14px 0; border-top:1px solid var(--rule) }
</style>
