<script lang="ts">
  import Transit from "./Transit.svelte";
  import { ArrowDown } from '@lucide/svelte';
  import colors from '../busColors.json';
  import routes from '../routes.json';
  import Network from './Network.svelte';
  import './site.css';

  const summary = 'An independent record of every bus and train, how often they run on time, and what that means for your commute.';
  let directory: HTMLDialogElement;
  let browsing = $state(false);
  const groups = [
    { name: 'Rail', lines: routes.filter(r => r.rail).sort((a,b) => a.line.localeCompare(b.line)) },
    { name: 'Busway', lines: routes.filter(r => r.line in colors.busways) },
    { name: 'Bus', lines: routes.filter(r => !r.rail && !(r.line in colors.busways))
      .sort((a,b) => parseInt(a.line) - parseInt(b.line)) },
  ];
  let width = $state(1440);
  let query = $state('');
  let input: HTMLInputElement;
  let menu = $state(false);
  let paused = $state(false);
  let reduced = $state(false);
  let network: Network;
  let mapOpen = $state(false);
  $effect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => reduced = media.matches;
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });


  let invalid = $state(false);
  let suggesting = $state(false);
  let active = $state(-1);
  const key = $derived(query.trim().toUpperCase().replace(/^(?:LINE|BUS) | LINE$/g, ''));
  const matches = $derived.by(() => {
    if (!key) return [];
    const exact = routes.filter(r => r.line === key || r.line.split('/').includes(key));
    const prefixes = routes.filter(r => r.line.startsWith(key));
    const names = routes.filter(r => r.description.toUpperCase().includes(key));
    return [...new Set([...exact, ...prefixes, ...names])].slice(0, 5);
  });
  const noMatch = $derived(invalid || (!matches.length && !!query.trim()));
  const expanded = $derived(suggesting && matches.length > 0);
  const label = (line: string) => /^[A-Z]$/.test(line) ? line + ' Line' : 'Line ' + line;
  function choose(line: string) {
    invalid = false;
    query = label(line);
    dismiss();
    menu = false;
    network.expand(line);
  }

  function description(name: string) {
    return name.replace(/-/g, ' - ').replace(/ +/g, ' ').replace(/[A-Z]+/g, word => {
      if (['LA','LAX','UCLA','USC','BRT','CSUN','DTLA'].includes(word)) return word;
      return word === 'VIA' ? 'via' : word[0] + word.slice(1).toLowerCase();
    });
  }

  function dismiss() {
    suggesting = false;
    active = -1;
  }

  function navigate(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') return dismiss();
    if (!matches.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    suggesting = true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = active < 0 && step < 0 ? matches.length - 1 : (active + step + matches.length) % matches.length;
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    const route = matches[Math.max(0, active)];
    if (!route) {
      invalid = true;
      input.focus();
      suggesting = true;
      return;
    }
    choose(route.line);
  }
</script>

<svelte:head>
  <title>How late is LA Metro? | HowLate.LA</title>
  <meta name="description" content={summary}>
  <meta property="og:title" content="HowLate.LA">
  <meta property="og:description" content={summary}>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HowLate.LA">
</svelte:head>
<svelte:window bind:innerWidth={width} onkeydown={e => { if (e.key === 'Escape') menu = false; }}/>
{#snippet badge(r: typeof routes[number])}
  <b aria-hidden="true" class={['line-badge', {rail:r.rail, combined:r.line.includes('/'), dark:r.rail ? ['C','E','K'].includes(r.line) : r.line === 'J'}]}
    style:--badge={r.color}>{r.line}</b>
{/snippet}
<header>
  <img src="/logo.png" alt="HowLate.LA" width="216" height="46"/>
  <button class="menu" aria-label="Menu" aria-expanded={menu} aria-controls="site-nav" onclick={() => menu = !menu}>{menu ? 'Close' : '☰'}</button>
  <nav id="site-nav" class={{menu}}>
    <a role="link" aria-disabled="true" title="Coming soon">Routes</a>
    <a role="link" aria-disabled="true" title="Coming soon">Commute</a>
    <a role="link" aria-disabled="true" title="Coming soon">Data &amp; Methods</a>
    <a role="link" aria-disabled="true" title="Coming soon">About</a>
  </nav>
</header>
<main>
  <div class="landing">
  <Transit bind:paused {reduced} mobile={width <= 1000} active={!mapOpen && !browsing}/>
  <section>
    <h1>How late is<br/>LA Metro?</h1>
    <p>{summary}</p>
    <div class="finder">
    <form onsubmit={search}>
      <label for="line">Find a line</label>
      <input bind:this={input} bind:value={query} role="combobox" autocomplete="off"
        id="line" enterkeyhint="search" placeholder="720, E Line, Wilshire"
        aria-invalid={noMatch} aria-describedby="line-error"
        aria-autocomplete="list" aria-expanded={expanded} aria-controls="routes"
        aria-activedescendant={expanded && active >= 0 ? 'option-' + active : undefined}
        onclick={() => suggesting = true} onkeydown={navigate} onblur={dismiss} oninput={() => { invalid = false; suggesting = true; active = -1; }}/>
      <div id="routes" role="listbox" aria-label="Suggested routes" hidden={!expanded}>
        {#each matches as r, i}
          <button type="button" role="option" id={'option-' + i} aria-selected={active === i}
            tabindex="-1" onmousedown={e => e.preventDefault()} onclick={() => choose(r.line)}>
            <strong>{@render badge(r)}<span class="sr-only">{label(r.line)}</span></strong>
            <span>{r.rail ? 'Metro Rail' : description(r.description)}</span>
          </button>
        {/each}
      </div>
    </form>
    <div id="line-error" role="status">{noMatch ? 'No matching route. Try 720 or A.' : ''}</div>
    </div>
    <button class="browse" aria-haspopup="dialog" onclick={() => { browsing = true; directory.showModal(); }}>Browse all routes</button>
    <button class="to-map" onclick={() => network.showPreview(reduced)}>
      View map preview <ArrowDown size={17}/>
    </button>
  </section>
  </div>
  <Network bind:this={network} bind:full={mapOpen} mobile={width <= 1000}/>
</main>
<dialog class="directory" bind:this={directory} aria-labelledby="directory-title" onclose={() => browsing = false}>
  <div class="directory-head">
    <h2 id="directory-title">All routes</h2>
    <button onclick={() => directory.close()}>Close</button>
  </div>
  {#if browsing}
    {#each groups as group}
      <h3>{group.name}</h3>
      <div class="lines">
        {#each group.lines as r}
          <button aria-label={label(r.line)} title={description(r.description)}
            onclick={() => { directory.close(); choose(r.line); }}>
            {@render badge(r)}
          </button>
        {/each}
      </div>
    {/each}
  {/if}
</dialog>
<footer>
  <div class="foot-grid">
    <div class="foot-brand">
      <img src="/logo.png" alt="HowLate.LA" width="141" height="30"/>
      <p>Independent LA Metro on-time tracking, built from live vehicle positions and published schedules.</p>
      <p class="foot-note">Independent of LA Metro. Not affiliated with or endorsed by LA Metro.</p>
    </div>
    <div class="foot-col">
      <h2>Explore</h2>
      <a role="link" aria-disabled="true" title="Coming soon">Routes</a>
      <a role="link" aria-disabled="true" title="Coming soon">Commute</a>
      <a role="link" aria-disabled="true" title="Coming soon">Data &amp; Methods</a>
      <a role="link" aria-disabled="true" title="Coming soon">About</a>
    </div>
    <div class="foot-col">
      <h2>Resources</h2>
      <a target="_blank" rel="noopener" href="https://www.metro.net/riding/schedules-2/">LA Metro Schedules ↗</a>
      <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la">GitHub ↗</a>
      <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap ↗</a>
      <a target="_blank" rel="noopener" href="/credits.txt">Credits and licenses</a>
    </div>
  </div>
  <div class="foot-bar">
    <span>Route data from LA Metro, December 2026. Official line icons and route names belong to LA Metro.</span>
    <span>Map <a target="_blank" rel="noopener" href="https://openfreemap.org">OpenFreeMap</a> <a target="_blank" rel="noopener" href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">OpenStreetMap</a></span>
  </div>
</footer>
