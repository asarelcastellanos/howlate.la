<script lang="ts">
  import { badgeColor, darkBadgeInk } from '../badge';
  import { tick } from 'svelte';
  import Transit from "./Transit.svelte";
  import { ArrowDown } from '@lucide/svelte';
  import routes from '../routes.json';
  import Network from './Network.svelte';
  import colors from '../busColors.json';
  import './site.css';

  const summary = 'An independent record of how LA Metro buses and trains keep to their schedules. Find your line and see it live on the map.';
  const shortcuts = [
    ...routes.filter(r => r.rail).sort((a,b) => a.line.localeCompare(b.line)),
    ...routes.filter(r => r.line in colors.busways),
    ...routes.filter(r => colors.rapidLines.includes(r.line)),
    ...routes.filter(r => !r.rail && !(r.line in colors.busways) && !colors.rapidLines.includes(r.line)),
  ];
  let typing = $state(false);
  let current = $state(0);

  function moveFocus(event: KeyboardEvent, index: number) {
    if (!scroller || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    current = (index + (event.key === 'ArrowRight' ? 1 : -1) + shortcuts.length) % shortcuts.length;
    const button = scroller.querySelectorAll<HTMLButtonElement>('.group:not([aria-hidden="true"]) button')[current];
    button.focus({preventScroll:true});
    button.scrollIntoView({block:'nearest', inline:'nearest'});
  }

  let width = $state(1440);
  let query = $state('');
  let input: HTMLInputElement;
  let menu = $state(false);
  let paused = $state(false);
  let hovering = $state(false);
  let focused = $state(false);
  let touching = $state(false);
  let dragging = $state(false);
  let reduced = $state(false);
  let scroller = $state<HTMLDivElement>();
  let timer: ReturnType<typeof setTimeout>;
  let drag: { id: number; startX: number; startScroll: number; moved: boolean } | null = null;
  let suppressClick = false;
  let pos = 0;

  function resume() {
    clearTimeout(timer);
    timer = setTimeout(() => touching = false, 1200);
  }
  let network: Network;
  let mapOpen = $state(false);
  let carouselInView = $state(false);
  function groupWidth(el: HTMLElement) {
    return el.querySelector<HTMLElement>('.group')?.offsetWidth ?? 0;
  }

  function wrapPosition(el: HTMLElement, target: number) {
    const w = groupWidth(el);
    if (w <= 0 || el.scrollWidth <= w * 2) return { x: target, shift: 0 };
    let x = target;
    let shift = 0;
    while (x < w * 0.5) { x += w; shift += w; }
    while (x >= w * 1.5) { x -= w; shift -= w; }
    return { x, shift };
  }

  function syncWrap(el: HTMLElement) {
    const { x, shift } = wrapPosition(el, el.scrollLeft);
    if (shift !== 0) el.scrollLeft = x;
    pos = el.scrollLeft;
  }

  function startDrag(event: PointerEvent) {
    if (event.pointerType !== 'mouse' || event.button !== 0 || !scroller) return;
    event.preventDefault();
    drag = { id: event.pointerId, startX: event.clientX, startScroll: scroller.scrollLeft, moved: false };
  }

  function moveDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id || !scroller) return;
    const dx = event.clientX - drag.startX;
    if (!drag.moved) {
      if (Math.abs(dx) <= 4) return;
      drag.moved = true;
      dragging = true;
      scroller.setPointerCapture(event.pointerId);
    }
    const { x, shift } = wrapPosition(scroller, drag.startScroll - dx);
    drag.startScroll += shift;
    scroller.scrollLeft = x;
    pos = x;
  }

  function endDrag(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.id || !scroller) return;
    if (drag.moved) {
      suppressClick = true;
      requestAnimationFrame(() => suppressClick = false);
      if (scroller.hasPointerCapture(event.pointerId)) scroller.releasePointerCapture(event.pointerId);
    }
    drag = null;
    dragging = false;
  }

  $effect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => reduced = media.matches;
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });

  $effect(() => {
    const el = scroller;
    if (!el) return;
    // Wait for the full track to replace the initial HTML before measuring it.
    tick().then(() => {
      pos = groupWidth(el) - 8;
      el.scrollLeft = pos;
    });
    const resize = new ResizeObserver(() => {
      const w = groupWidth(el);
      if (w > 0 && el.scrollWidth > w * 2) syncWrap(el);
    });
    resize.observe(el);

    const watcher = new IntersectionObserver(([entry]) => carouselInView = entry.isIntersecting);
    watcher.observe(el);
    return () => {
      clearTimeout(timer);
      resize.disconnect();
      watcher.disconnect();
    };
  });

  // The carousel asks for frames only while it can be seen moving. Scrolled away,
  // paused, or behind the full map, it does no work.
  const rolling = $derived(!typing && !paused && !hovering && !focused && !touching && !dragging && !reduced && carouselInView && !mapOpen);
  $effect(() => {
    const el = scroller;
    if (!el || !rolling) return;
    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const w = groupWidth(el);
      if (w > 0 && el.scrollWidth > w * 2) {
        if (Math.abs(el.scrollLeft - pos) > 1.5) pos = el.scrollLeft;
        pos += 18 * dt;
        const { x } = wrapPosition(el, pos);
        pos = x;
        el.scrollLeft = pos;
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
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
  <title>HowLate.LA | LA Metro route explorer</title>
  <meta name="description" content={summary}>
  <meta property="og:title" content="HowLate.LA">
  <meta property="og:description" content={summary}>
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="HowLate.LA">
</svelte:head>
<svelte:window bind:innerWidth={width} onkeydown={e => { if (e.key === 'Escape') menu = false; }}/>
{#snippet badge(r: typeof routes[number])}
  <b aria-hidden="true" class={['line-badge', {rail:r.rail, combined:r.line.includes('/'), dark:darkBadgeInk(r.line)}]}
    style:--badge={badgeColor(r.color)}>{r.line}</b>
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
  <Transit bind:paused {reduced} mobile={width <= 1000} active={!mapOpen}/>
  <section>
    <h1>How late is<br/>LA Metro?</h1>
    <p>An independent record of how LA Metro buses and trains keep to their schedules. Start with your line, live on the map.</p>
    <div class="finder">
    <form onsubmit={search}>
      <label for="line">Find a line</label>
      <input bind:this={input} bind:value={query} role="combobox" autocomplete="off"
        id="line" enterkeyhint="search" placeholder="720, E Line, Wilshire"
        aria-invalid={noMatch} aria-describedby="line-error"
        aria-autocomplete="list" aria-expanded={expanded} aria-controls="routes"
        aria-activedescendant={expanded && active >= 0 ? 'option-' + active : undefined}
        onclick={() => suggesting = true} onkeydown={navigate} onfocus={() => typing = true} onblur={() => { typing = false; dismiss(); }} oninput={() => { invalid = false; suggesting = true; active = -1; }}/>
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
    <div bind:this={scroller} class="shortcuts" role="group" aria-label="Rail and bus lines"
        onpointerenter={e => hovering = e.pointerType === "mouse"}
        onpointerleave={() => hovering = false}
        onfocusin={() => focused = true}
        onfocusout={e => { if (!scroller?.contains(e.relatedTarget as Node | null)) focused = false; }}
        ontouchstart={() => { clearTimeout(timer); touching = true; }}
        ontouchend={resume}
        ontouchcancel={resume}
        onpointerdown={startDrag}
        onpointermove={moveDrag}
        onpointerup={endDrag}
        onpointercancel={endDrag}
        onclickcapture={e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); suppressClick = false; } }}
        onscroll={() => { if (scroller && !dragging && !rolling && !scroller.querySelector(":focus-visible")) syncWrap(scroller); }}>
      <!-- Only the opening badges need to ship in the initial HTML. -->
      {#each scroller ? [0,1,2] : [1] as copy}
        <div class="group" aria-hidden={copy !== 1}>
          {#each scroller ? shortcuts : shortcuts.slice(0, 10) as r, i}
            <button type="button" aria-label={label(r.line)} tabindex={copy === 1 && current === i ? 0 : -1}
              onkeydown={event => moveFocus(event,i)} onclick={() => choose(r.line)}>{@render badge(r)}</button>
          {/each}
        </div>
      {/each}
    </div>
    </div>
    <button class="to-map" onclick={() => network.showPreview(reduced)}>
      View map preview <ArrowDown size={17}/>
    </button>
  </section>
  </div>
  <Network bind:this={network} bind:full={mapOpen} mobile={width <= 1000}/>
</main>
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
      <a href="https://www.metro.net/riding/schedules-2/">LA Metro Schedules ↗</a>
      <a href="https://github.com/asarelcastellanos/howlate.la">GitHub ↗</a>
      <a href="https://www.openstreetmap.org/copyright">OpenStreetMap ↗</a>
      <a href="/credits.txt">Credits and licenses</a>
    </div>
  </div>
  <div class="foot-bar">
    <span>Route data from LA Metro, December 2026. Official line icons and route names belong to LA Metro.</span>
    <span>Map <a href="https://openfreemap.org">OpenFreeMap</a> <a href="https://www.openmaptiles.org/">© OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a></span>
  </div>
</footer>
