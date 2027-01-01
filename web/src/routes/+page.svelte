<script lang="ts">
  import { badgeColor, darkBadgeInk } from '../badge';
  import Loading from './Loading.svelte';
  import { reveal } from './reveal';
  import { page } from '$app/state';
  import PagePreview from './PagePreview.svelte';
  import type { PageProps } from './$types';
  import { pages, previewPage, routeHref, lineLabel as label } from './pages';
  import { tick } from "svelte";
  import Transit from "./Transit.svelte";
  import { afterNavigate, goto } from '$app/navigation';
  import Directory from './Directory.svelte';
  import Story from './Story.svelte';
  import { loadReport, type Report } from './homeData';
  import Journey from "./Journey.svelte";
  import { ArrowDown, Pause, Play, Search, Map as MapIcon, X, ArrowUp, Menu } from '@lucide/svelte';
  import {findRoutes, routeTitle} from './routeSearch';
  import routes from '../routes.json';
  import Network from './Network.svelte';
  import './site.css';
  import tourStyle from './tour.css?url';

  let { data }:PageProps = $props();
  const summary = 'An independent record of LA Metro buses and trains, how often they arrive on time, and what that means for your ride.';
  let directory = $state<Directory>();
  let width = $state(1440);
  let query = $state('');
  let submitButton = $state<HTMLButtonElement>();
  let input = $state<HTMLInputElement>();
  let menu = $state(false);
  let menuButton = $state<HTMLButtonElement>();
  let paused = $state(false);
  let mode = $state('Show all');
  let arrived = $state(false);
  let mapFailed = $state(false);
  let mapReady = $state(false);
  $effect(()=>{
    if (preview) {
      mapReady=false;
      mapFailed=false;
      arrived=false;
    }
  });
  let listHeight = $state(240);
  function sizeList() {
    if (!hideMap || !input) return;
    const viewport = window.visualViewport;
    const bottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
    listHeight = Math.max(105, Math.min(280, bottom - (input.form ?? input).getBoundingClientRect().bottom - 42));
  }
  $effect(() => {
    if (!hideMap || !expanded) return;
    sizeList();
    window.visualViewport?.addEventListener('resize', sizeList);
    window.addEventListener('scroll', sizeList);
    return () => {
      window.visualViewport?.removeEventListener('resize', sizeList);
      window.removeEventListener('scroll', sizeList);
    };
  });
  let reduced = $state(false);
  const hideMap = import.meta.env.VITE_HIDE_MAP === '1';
  const preview = $derived(hideMap && previewPage(page.url.pathname));
  const methods = $derived(preview && preview.href === '/data');
  const about = $derived(preview && preview.href === '/about');
  const descriptionText = $derived(methods
    ? 'Try an example arrival and see how HowLate.LA measures delays, on-time rates and coverage for LA Metro buses and trains.'
    : about ? 'Why I built HowLate.LA, an independent record of Metro service, and how riders can use the data to push for better public transit in Los Angeles.'
    : summary);
  // SvelteKit reads the address before it listens for Back, so a press in between is lost.
  if (hideMap) afterNavigate(({type}) => {
    if (type !== 'enter') menu = false;
    else if (location.pathname !== page.url.pathname) location.reload();
  });
  let selected = $state('');
  let report = $state.raw<Report>();
  let failed = $state(false);
  let attempt = $state(0);
  $effect(() => {
    if (!hideMap || preview) return;
    const line = page.url.searchParams.get('line');
    const route = routes.find(item=>item.line===line);
    if (route) choose(route);
  });
  $effect(() => {
    if (!hideMap || preview) return;
    const controller = new AbortController();
    const revision = attempt;
    failed = false;
    loadReport(controller.signal).then(result => {
      if (!controller.signal.aborted && revision === attempt) report = result;
    }).catch(() => {
      if (!controller.signal.aborted) failed = true;
    });
    return () => controller.abort();
  });
  let network = $state<Network>();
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
    if (hideMap) return findRoutes(query).slice(0,5).map(item=>item.route);
    const exact = routes.filter(r => r.line === key || r.line.split('/').includes(key));
    const prefixes = routes.filter(r => r.line.startsWith(key));
    const names = routes.filter(r => r.description.toUpperCase().includes(key));
    return [...new Set([...exact, ...prefixes, ...names])].slice(0, 5);
  });
  const exactRoute = $derived(hideMap && key
    ? matches.find(r=>r.line===key || r.line.split('/').includes(key))
    : undefined);
  const noMatch = $derived(invalid || (!matches.length && !!query.trim()));
  const expanded = $derived(suggesting && matches.length > 0);
  function choose(route: typeof routes[number]) {
    const { line } = route;
    invalid = false;
    query = label(line);
    dismiss();
    menu = false;
    if (hideMap) {
      selected = line;
      return;
    }
    network?.expand(line);
  }

  function openRoute(route:typeof routes[number]) {
    choose(route);
    if (hideMap) void goto(routeHref(route.line));
  }

  function fromDirectory(route:typeof routes[number]) {
    choose(route);
    if (hideMap) submitButton?.focus();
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

  function editQuery(event:Event & {currentTarget:HTMLInputElement}) {
    selected = '';
    invalid = false;
    suggesting = true;
    active = -1;
    if (!hideMap || (event instanceof InputEvent && event.isComposing)) return;

    const field = event.currentTarget;
    // Only change case while typing. Expanding a number can interrupt a longer query.
    const corrected = field.value.replace(/^line\b/i, 'Line')
      .replace(/^bus\b/i, 'Bus')
      .replace(/^([a-z])(\s+)line$/i, (_, letter, space) => letter.toUpperCase() + space + 'Line');
    if (corrected === field.value) return;
    const {selectionStart, selectionEnd, selectionDirection} = field;
    field.value = corrected;
    query = corrected;
    field.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? 'none');
  }

  function navigate(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Escape') return dismiss();
    if (!matches.length || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    suggesting = true;
    const step = event.key === 'ArrowDown' ? 1 : -1;
    active = active < 0 && step < 0 ? matches.length - 1 : (active + step + matches.length) % matches.length;
    if (hideMap) tick().then(() => document.getElementById('option-' + active)?.scrollIntoView({block:'nearest',behavior:'instant'}));
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    const route = active >= 0 ? matches[active] : exactRoute ?? matches[0];
    if (hideMap && active<0 && matches.length>1 && !exactRoute) {
      suggesting=true;
      input?.focus();
      return;
    }
    if (!route) {
      invalid = true;
      input?.focus();
      suggesting = true;
      return;
    }
    openRoute(route);
  }
</script>

<svelte:head>
  {#if hideMap}<link rel="stylesheet" href={tourStyle}/>{/if}
  <title>{preview ? preview.title : 'How late is LA Metro?'} | HowLate.LA</title>
  <meta name="description" content={descriptionText}>
  <meta property="og:title" content={preview ? preview.title + ' | HowLate.LA' : 'HowLate.LA'}>
  <meta property="og:description" content={descriptionText}>
  {#if preview && (methods || about)}
    <link rel="canonical" href="https://howlate.la{preview.href}"/>
    <meta property="og:url" content="https://howlate.la{preview.href}">
  {/if}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HowLate.LA">
</svelte:head>
<svelte:window bind:innerWidth={width} onkeydown={e => { if (e.key === 'Escape' && menu) {
    menu = false;
    menuButton?.focus();
  } }}/>
{#snippet badge(r: typeof routes[number])}
  <b aria-hidden="true" class={['line-badge', {rail:r.rail, combined:r.line.includes('/'), dark:darkBadgeInk(r.line)}]}
    style:--badge={badgeColor(r)}>{r.line}</b>
{/snippet}
{#if preview && !data.article}
  <PagePreview data={preview}/>
{:else}
{#if hideMap}<a class="skip-story" href="#main">Skip to main content</a>{/if}
<header id="top">
  {#if preview}
    <a href="/" onclick={() => menu = false}><img src="/logo.png" alt="HowLate.LA home" width="216" height="46"/></a>
  {:else}
    <img src="/logo.png" alt="HowLate.LA" width="216" height="46"/>
  {/if}
  <button class="menu" bind:this={menuButton} aria-label={hideMap ? (menu ? "Close menu" : "Open menu") : "Menu"} aria-expanded={menu} aria-controls="site-nav" onclick={() => menu = !menu}>{#if hideMap}{#if menu}<X/>{:else}<Menu/>{/if}{:else}{menu ? 'Close' : '☰'}{/if}</button>
  <nav id="site-nav" class={{menu}}>
    {#if hideMap}
      {#each pages as item}
        <a href={item.href} aria-current={preview && preview.href === item.href ? 'page' : undefined} onclick={() => menu = false}>{item.title}</a>
      {/each}
    {:else}
    <a role="link" aria-disabled="true" title="Coming soon">Routes</a>
    <a role="link" aria-disabled="true" title="Coming soon">Commute</a>
    <a role="link" aria-disabled="true" title="Coming soon">Data &amp; Methods</a>
    <a role="link" aria-disabled="true" title="Coming soon">About</a>
    {/if}
  </nav>
</header>
{#if data.article}
  <data.article/>
{:else}
<main id="main" class={{tour:hideMap}}>

  {#if hideMap}
    <div class="scene">
      <Journey {mode} {paused} {reduced} bind:arrived bind:ready={mapReady} bind:failed={mapFailed}/>
    </div>
  {/if}
  <div class={["landing",{suggestions:expanded && hideMap}]}>
  {#if !hideMap}<Transit bind:paused {reduced} mobile={width <= 1000} active={!mapOpen}/>{/if}
  <section>
    <h1>How late is<br/>LA Metro?</h1>
    <p>{hideMap ? 'See how often Metro buses and trains arrive on time systemwide, and look up any route.' : summary}</p>
    <div class="finder">
    <form onsubmit={search} class={{identified:!!exactRoute}}>
      <label for="line" id="line-label" class={{"sr-only":!!exactRoute}}>Find a line</label>
      {#if exactRoute}{@render badge(exactRoute)}{/if}
      <div class="line-entry">
        <input bind:this={input} bind:value={query} role="combobox" autocomplete="off"
          id="line" aria-labelledby="line-label" enterkeyhint="search" placeholder="720, E Line, Wilshire"
          aria-invalid={noMatch} aria-describedby={exactRoute ? 'line-name' : 'line-error'}
          aria-autocomplete="list" aria-expanded={expanded} aria-controls="routes"
          aria-activedescendant={expanded && active >= 0 ? 'option-' + active : undefined}
          onclick={() => suggesting = true} onkeydown={navigate}
          onblur={() => { if (exactRoute) query = label(exactRoute.line); dismiss(); }}
          oninput={editQuery}/>
        {#if exactRoute}
          <label id="line-name" for="line">{routeTitle(exactRoute)}</label>
        {/if}
      </div>
      {#if hideMap}
        {#if query}
          <button class="clear-line" type="button" aria-label="Clear search" onmousedown={e=>e.preventDefault()} onclick={() => { query = selected = ''; invalid = false; dismiss(); input?.focus(); }}><X size={18}/></button>
        {/if}
        <button bind:this={submitButton} class="submit-line" aria-label="Search Metro lines" type="submit" onmousedown={e=>e.preventDefault()}><Search size={21}/></button>
      {/if}
      <div id="routes" style:max-height={hideMap ? listHeight + "px" : undefined} role="listbox" aria-label="Suggested routes" hidden={!expanded}>
        {#each matches as r, i}
          <button type="button" role="option" id={'option-' + i} aria-selected={active === i}
            tabindex="-1" onmousedown={e => e.preventDefault()} onclick={() => openRoute(r)}>
            <strong>{@render badge(r)}<span class="sr-only">{label(r.line)}</span></strong>
            <span>{hideMap ? routeTitle(r) : r.rail ? 'Metro Rail' : description(r.description)}</span>
          </button>
        {/each}
      </div>
    </form>
    <div id="line-error" role="status">{noMatch ? (hideMap ? 'No matching route. Try 720, E Line, or Wilshire.' : 'No matching route. Try 720 or A.') : ''}</div>
    </div>
    <div class={{actions:hideMap}}>
    <button class="browse" aria-haspopup="dialog" onclick={() => directory?.open()}>Browse all routes</button>
    {#if hideMap}
      <a class="explore" href="#downtown"><MapIcon size={17}/> Skip to map</a>
    {/if}
    </div>
    {#if !hideMap}
      <button class="to-map" onclick={() => network?.showPreview(reduced)}>
        View map preview <ArrowDown size={17}/>
      </button>
    {/if}
  </section>
  {#if hideMap}<a class="continue" href="#how-late" >Bus vs. Rail <ArrowDown size={17}/></a>{/if}
  </div>
  {#if hideMap}
    <Story {report} {failed} retry={() => attempt++}/>
    <section id="downtown" class={{'arrived-controls':arrived}} aria-label="Downtown Los Angeles transit preview">
      <a class="previous" href="#this-week" aria-label="Back to This week on Metro"><ArrowUp size={17}/> This week on Metro</a>
      <div class="map-intro">
        <div><h2>Downtown LA</h2>
        <span>{mapFailed ? 'Map unavailable. Reload to try again.' : 'Simulated bus and train trips'}</span></div>
      </div>
      {#if !mapReady && !mapFailed}
        <div class="map-loading"><Loading label="Downtown LA map"/></div>
      {/if}
      {#if mapReady}
      <small class="map-credits"><a target="_blank" rel="noopener" href="https://openfreemap.org/">OpenFreeMap</a> · <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">© OpenStreetMap</a></small>
      <div class="mode-switch" role="group" aria-label="Filter map by transit mode">
        {#each ['Show all','Buses','Trains'] as option}
          <button aria-pressed={mode === option} onclick={() => mode = option}>{option}</button>
        {/each}
      </div>
      {/if}
      {#if arrived && !reduced && mapReady}
        <button class="motion" aria-label={paused ? 'Resume transit animation' : 'Pause transit animation'} onclick={() => paused = !paused}>
          {#if paused}<Play size={17}/>{:else}<Pause size={17}/>{/if}
        </button>
      {/if}
      <a class="continue" href="#sources">More about HowLate.LA <ArrowDown size={17}/></a>
    </section>
  {:else}
    <Network bind:this={network} bind:full={mapOpen} mobile={width <= 1000}/>
  {/if}
</main>
<Directory bind:this={directory} {selected} {routes} choose={fromDirectory} {label} {badge}/>
{/if}
{#if hideMap}
<footer id="sources" tabindex="-1" {@attach reveal}>
  <div class="about">
    <a href="#top"><img src="/logo.png" alt="HowLate.LA" width="141" height="30"/></a>
    <p>We compare LA Metro’s published schedules with vehicle locations to measure when buses and trains arrive.</p>
    <small>Independent of LA Metro.</small>
    <a class="back" href="#top">Back to top <ArrowUp size={16}/></a>
  </div>
  <div class="links">
    <h2>Explore</h2>
    {#each pages as item}<a href={item.href}>{item.title}</a>{/each}
  </div>
  <div class="links">
    <h2>Resources</h2>
    <a target="_blank" rel="noopener" href="https://www.metro.net/riding/schedules-2/">Metro schedules ↗</a>
    <a target="_blank" rel="noopener" href="https://github.com/asarelcastellanos/howlate.la">GitHub ↗</a>
    <a target="_blank" rel="noopener" href="/credits.txt">Credits and licenses ↗</a>
  </div>
  <div class="attribution">
    <h2>Data &amp; maps</h2>
    <p>Route data from LA Metro, December 2026. Line icons and route names belong to LA Metro.</p>
    <p>Map by <a target="_blank" rel="noopener" href="https://openfreemap.org">OpenFreeMap</a> · <a target="_blank" rel="noopener" href="https://www.openmaptiles.org/">© OpenMapTiles</a> · <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
  </div>
</footer>
{:else}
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
{/if}
{/if}
