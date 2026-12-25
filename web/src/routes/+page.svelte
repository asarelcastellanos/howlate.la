<script lang="ts">
  import { TrainFront, BusFront, Pause, Play } from '@lucide/svelte';
  import routes from '../routes.json';
  import Network from './Network.svelte';
  import './site.css';

  const rail = routes.filter(r => r.rail).sort((a,b) => a.line.localeCompare(b.line));
  const bus = routes.filter(r => !r.rail).sort((a,b) => Number(/^\d/.test(a.line)) - Number(/^\d/.test(b.line)));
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
  let trains = $state(true);
  function switchTab(railMode:boolean) {
    trains = railMode;
    paused = false;
    touching = false;
    dragging = false;
    focused = false;
  }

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
    const isRail = trains;
    const init = () => {
      const w = groupWidth(el);
      if (w > 0 && el.scrollWidth > w * 2) {
        el.scrollLeft = w;
        pos = w;
      } else {
        el.scrollLeft = 0;
        pos = 0;
      }
    };
    init();
    const resize = new ResizeObserver(() => {
      const w = groupWidth(el);
      if (w > 0 && el.scrollWidth > w * 2) syncWrap(el);
    });
    resize.observe(el);

    let frame = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (!paused && !hovering && !focused && !touching && !dragging && !reduced && !document.hidden) {
        const w = groupWidth(el);
        if (w > 0 && el.scrollWidth > w * 2) {
          if (Math.abs(el.scrollLeft - pos) > 1.5) pos = el.scrollLeft;
          const duration = isRail ? 24 : (width <= 800 ? 105 : 115);
          pos += (w / duration) * dt;
          const { x } = wrapPosition(el, pos);
          pos = x;
          el.scrollLeft = pos;
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  });

  let invalid = $state(false);
  let suggesting = $state(false);
  let active = $state(-1);
  const key = $derived(query.trim().toUpperCase().replace(/^LINE | LINE$/g, ''));
  const matches = $derived.by(() => {
    if (!key) return [];
    const exact = routes.filter(r => r.line === key || r.line.split('/').includes(key));
    const prefixes = routes.filter(r => r.line.startsWith(key));
    const names = routes.filter(r => r.description.toUpperCase().includes(key));
    return [...new Set([...exact, ...prefixes, ...names])].slice(0, 5);
  });
  const expanded = $derived(suggesting && matches.length > 0);
  const label = (line: string) => /^[A-Z]$/.test(line) ? line + ' Line' : 'Line ' + line;

  function choose(line: string) {
    invalid = false;
    query = label(line);
    dismiss();
    input.focus();
  }

  function explore(line = '') {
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
    explore(route.line);
  }
</script>

<svelte:head><title>HowLate.LA | LA Metro route explorer</title></svelte:head>
<svelte:window bind:innerWidth={width} onkeydown={e => { if (e.key === 'Escape') menu = false; }}/>
<header>
  <img src="/logo.png" alt="HowLate.LA" width="216" height="46"/>
  <button class="menu" aria-label="Menu" aria-expanded={menu} onclick={() => menu = !menu}>{menu ? 'Close' : '☰'}</button>
  <nav class={{menu}}>
    <a role="link" aria-disabled="true" title="Coming soon">Routes</a>
    <a role="link" aria-disabled="true" title="Coming soon">Commute</a>
    <a role="link" aria-disabled="true" title="Coming soon">Data &amp; Methods</a>
    <a role="link" aria-disabled="true" title="Coming soon">About</a>
  </nav>
</header>
<main>
  <section>
    <h1>How late is<br/>my ride?</h1>
    <p>See how often your LA Metro bus or train arrives on time.</p>
    <form onsubmit={search}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15L22 22"/></svg>
      <input bind:this={input} bind:value={query} role="combobox" autocomplete="off"
        aria-label="Search routes" placeholder={width < 370 ? 'Route number or name' : 'Search by route number or name'}
        aria-autocomplete="list" aria-expanded={expanded} aria-controls="routes"
        aria-activedescendant={expanded && active >= 0 ? 'option-' + active : undefined}
        onkeydown={navigate} onblur={dismiss} oninput={() => { invalid = false; suggesting = true; active = -1; }}/>
      <button aria-label="Show route on map" onmousedown={e => e.preventDefault()}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
      </button>
      <div id="routes" role="listbox" aria-label="Suggested routes" hidden={!expanded}>
        {#each matches as r, i}
          <button type="button" role="option" id={'option-' + i} aria-selected={active === i}
            tabindex="-1" onmousedown={e => e.preventDefault()} onclick={() => { choose(r.line); explore(r.line); }}>
            <strong>{label(r.line)}</strong>
            <span>{r.rail ? 'Metro Rail' : description(r.description)}</span>
          </button>
        {/each}
      </div>
    </form>
    <div role="status">{invalid || (!matches.length && query.trim()) ? 'No matching route. Try 720 or A.' : ''}</div>
    <div class="tabs" tabindex="-1" role="tablist" aria-label="Route type"
      onkeydown={e => {
        if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
        e.preventDefault();
        switchTab(e.key === 'Home' || (e.key !== 'End' && !trains));
        document.getElementById(trains ? 'rail-tab' : 'bus-tab')?.focus();
      }}>
      <button id="rail-tab" role="tab" aria-controls="shortcuts" tabindex={trains ? 0 : -1} aria-selected={trains} onclick={() => switchTab(true)}><TrainFront size={18}/>Rail</button>
      <button id="bus-tab" role="tab" aria-controls="shortcuts" tabindex={trains ? -1 : 0} aria-selected={!trains} onclick={() => switchTab(false)}><BusFront size={18}/>Bus</button>
    </div>
    {#key trains}
    <div id="shortcuts" role="tabpanel" aria-labelledby={trains ? 'rail-tab' : 'bus-tab'} class={['row',{trains}]}>
      <div bind:this={scroller} role="group" aria-label={trains ? 'Rail routes' : 'Bus routes'}
        class={["scroll",{paused:paused || touching,dragging}]}
        onmouseenter={() => hovering = true}
        onmouseleave={() => hovering = false}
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
        onscroll={() => { if (scroller && !dragging) syncWrap(scroller); }}>
        <div class="track">
          {#each [0,1,2] as copy}
            <div class="group" aria-hidden={copy !== 1}>
              {#each trains ? rail : bus as r}
                <button type="button" style:--badge={trains ? r.color : undefined} class={{dark:['C','E','K'].includes(r.line)}} tabindex={copy === 1 ? 0 : -1} aria-label={label(r.line)} aria-pressed={query === label(r.line)} onclick={() => choose(r.line)}>{#if trains}<span>{r.line}</span>Line{:else}{r.line}{/if}</button>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      <button class="pause" aria-label={paused ? 'Resume carousel' : 'Pause carousel'} onclick={() => paused = !paused}>{#if paused}<Play size={16}/>{:else}<Pause size={16}/>{/if}</button>
    </div>
    {/key}
  </section>
  <Network bind:this={network}/>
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
    </div>
  </div>
  <div class="foot-bar">
    <span>Route data from LA Metro, December 2026. Official line icons and route names belong to LA Metro.</span>
    <span>Map © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></span>
  </div>
</footer>
