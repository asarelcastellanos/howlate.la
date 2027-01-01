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
    <p>Comparisons by stop, direction and time of day are coming soon.</p>
    <a href="/#how-late">Compare buses and trains</a>
  {:else}
    <p>Arrival details for this line are coming soon.</p>
    <a href="/#how-late">Compare buses and trains</a>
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
