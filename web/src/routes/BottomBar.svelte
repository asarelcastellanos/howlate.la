<script lang="ts" module>
  const laClock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hour: 'numeric',
    minute: '2-digit',
  });
</script>

<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { ChevronLeft, ChevronRight, Compass, Layers, LocateFixed, Search, Share2, X } from '@lucide/svelte';
  import type { Level } from '../infrastructure';
  import { busLines, countVehicles, findLines, layerRoutes, layers, linesSummary, railLines, shows, type LayerId, type LayerRoute } from '../layers';
  import type { Vehicle } from '../live';
  import type { StopHint } from '../mapStops';

  let {
    ready,
    hasLive,
    failed,
    gps,
    liveDown,
    locating,
    locationWait,
    locationError,
    hasLocation,
    basemapNote,
    stopHint,
    view3d,
    level,
    activeLines,
    fleet,
    rideOpen,
    narrow,
    layersOpen = $bindable(),
    exploreButton = $bindable(),
    layersButton = $bindable(),
    onLocate,
    onToggle3d,
    onExplore,
    onShare,
    onRetry,
    onDismissLocationError,
    onLines,
    onShowAll,
    onLevelChange,
    onOpenLayers,
  }: {
    ready: boolean;
    hasLive: boolean;
    failed: boolean;
    gps: string;
    liveDown: boolean;
    locating: boolean;
    locationWait: string;
    locationError: string;
    hasLocation: boolean;
    basemapNote: string;
    stopHint: StopHint;
    view3d: boolean;
    level: Level;
    activeLines: Set<string>;
    fleet: Vehicle[];
    rideOpen: boolean;
    narrow: boolean;
    layersOpen: boolean;
    exploreButton: HTMLButtonElement | undefined;
    layersButton: HTMLButtonElement | undefined;
    onLocate: () => void;
    onToggle3d: () => void;
    onExplore: () => void;
    onShare: () => void;
    onRetry: () => void;
    onDismissLocationError: () => void;
    onLines: (next: Set<string>, fit?: boolean) => void;
    onShowAll: () => void;
    onLevelChange: (next: Level) => void;
    onOpenLayers: () => void;
  } = $props();

  let laTime = $state(laClock.format(Date.now()));
  let panelEl = $state<HTMLDivElement>();
  let searchInput = $state<HTMLInputElement>();
  let openLayer = $state<LayerId | null>(null);
  let searchQuery = $state('');

  onMount(() => {
    const tell = () => {
      if (!document.hidden) laTime = laClock.format(Date.now());
    };
    const timer = setInterval(tell, 15000);
    document.addEventListener('visibilitychange', tell);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tell);
    };
  });

  $effect(() => {
    if (!layersOpen) {
      openLayer = null;
      searchQuery = '';
    }
  });

  async function openLayersPanel() {
    layersOpen = true;
    onOpenLayers();
    await tick();
    panelEl?.focus({ preventScroll: true });
  }

  async function toggleLayersPanel() {
    if (layersOpen) {
      layersOpen = false;
      return;
    }
    await openLayersPanel();
  }

  async function browseLayer(id: LayerId) {
    openLayer = id;
    await tick();
    panelEl?.querySelector<HTMLButtonElement>('.layers-back')?.focus({ preventScroll: true });
  }

  async function backToLayers() {
    const prev = openLayer;
    openLayer = null;
    await tick();
    if (prev) {
      panelEl?.querySelector<HTMLButtonElement>(`.layer-open[data-layer="${prev}"]`)?.focus({ preventScroll: true });
    } else {
      panelEl?.focus({ preventScroll: true });
    }
  }

  function handleSwitchKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const switches = [...(panelEl?.querySelectorAll<HTMLButtonElement>('.layers-list [role="switch"]') ?? [])];
    const idx = switches.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + switches.length) % switches.length;
    switches[next]?.focus();
  }

  function handleLayerOpenKeydown(e: KeyboardEvent, id: LayerId) {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      void browseLayer(id);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = [...(panelEl?.querySelectorAll<HTMLButtonElement>('.layers-list .layer-open') ?? [])];
    const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  function handleLineKeydown(e: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const boxes = [...(panelEl?.querySelectorAll<HTMLInputElement>('.line-list input[type="checkbox"]') ?? [])];
    const idx = boxes.indexOf(document.activeElement as HTMLInputElement);
    if (idx < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home' ? 0 :
      e.key === 'End' ? boxes.length - 1 :
      Math.max(0, Math.min(boxes.length - 1, idx + (e.key === 'ArrowDown' ? 1 : -1)));
    boxes[next]?.focus();
    boxes[next]?.closest('.line-row')?.scrollIntoView({ block: 'nearest' });
  }

  function handleSearchKeydown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      const target = panelEl?.querySelector<HTMLElement>('.line-list input[type="checkbox"], .layers-list .layer-open');
      if (target) {
        e.preventDefault();
        target.focus();
      }
    }
  }

  // Read only while the panel is open, so a closed panel costs nothing when vehicles update.
  let counts = $derived(gps === 'Live' || fleet.length ? countVehicles(fleet) : undefined);
  let layerItems = $derived(layers.map(layer => {
    const enabled = layer.lines.filter(line => activeLines.has(line)).length;
    const state = enabled === 0 ? 'off' : enabled === layer.lines.length ? 'on' : 'partial';
    return { ...layer, enabled, state, count: counts?.[layer.id] };
  }));
  let searching = $derived(searchQuery.trim().length > 0);
  let searchResults = $derived(findLines(searchQuery));
  let activeLayer = $derived(layerItems.find(l => l.id === openLayer));
  let summary = $derived(linesSummary(activeLines));
  let activeSummary = $derived([summary, level === 'All levels' ? '' : level].filter(Boolean).join(' · '));
  let singleRoute = $derived(activeLines.size === 1 ? layerRoutes.find(r => activeLines.has(r.line)) : undefined);
  let showTray = $derived(
    Boolean(
      (liveDown && !failed) ||
      (gps && gps.startsWith('Loading')) ||
      locating ||
      locationError ||
      basemapNote ||
      stopHint.text,
    ),
  );
  function toggleLines(lines: string[]) {
    const next = new Set(activeLines);
    const allOn = lines.every(line => next.has(line));
    for (const line of lines) {
      if (allOn) next.delete(line);
      else next.add(line);
    }
    onLines(next);
  }

  const levelOptions: Level[] = ['All levels', 'Surface', 'Underground'];
</script>

{#snippet lineRows(items: LayerRoute[])}
  <ul class="line-list">
    {#each items as r (r.line)}
      <li class="line-row">
        <label class="line-toggle">
          <input
            type="checkbox"
            checked={activeLines.has(r.line)}
            onchange={() => toggleLines([r.line])}
            onkeydown={handleLineKeydown}
          />
          <span class={['line-pill', { rail: r.rail, dark: r.darkInk }]} style={`--badge:${r.color}`}>
            {r.line}
          </span>
          <span class="line-desc">{r.subtitle}</span>
        </label>
        <button
          type="button"
          class="line-only"
          aria-label={`Only ${r.name}`}
          onclick={() => onLines(new Set([r.line]), true)}
        >
          Only
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

<div class="map-dock">
  {#if layersOpen}
    <div
      id="map-layers"
      class="layers-panel"
      role="region"
      aria-label="Map layers"
      tabindex="-1"
      bind:this={panelEl}
      onwheel={e => e.stopPropagation()}
      ontouchmove={e => e.stopPropagation()}
    >
      {#if activeLayer && !searching}
        <div class="layers-head">
          <div class="layers-head-left">
            <button type="button" class="layers-back" aria-label="Back to layers" onclick={backToLayers}>
              <ChevronLeft size={16} aria-hidden="true" />
              <span>Layers</span>
            </button>
            <h2>{activeLayer.label}</h2>
          </div>
          <div class="layers-head-actions">
            <button
              type="button"
              class="layers-action"
              aria-label={`Show only ${activeLayer.label}`}
              disabled={shows(activeLines, activeLayer.lines)}
              onclick={() => onLines(new Set(activeLayer.lines))}
            >
              Only
            </button>
            <button
              type="button"
              role="switch"
              class={['layer-switch', activeLayer.state]}
              aria-checked={activeLayer.state !== 'off'}
              aria-label={activeLayer.label}
              data-state={activeLayer.state}
              onclick={() => toggleLines(activeLayer.lines)}
            >
              <span class="switch-thumb" aria-hidden="true"></span>
            </button>
          </div>
        </div>
      {:else}
        <div class="layers-head">
          <h2>On the map</h2>
          <div class="layers-head-actions">
            <button
              type="button"
              class="layers-action"
              disabled={!activeSummary}
              onclick={onShowAll}
            >
              Show all
            </button>
            <button
              type="button"
              class="layers-action"
              disabled={activeLines.size === 0}
              onclick={() => onLines(new Set())}
            >
              Clear all
            </button>
          </div>
        </div>
      {/if}

      <div class="layers-search-wrap">
        <Search size={15} aria-hidden="true" class="layers-search-icon" />
        <input
          type="search"
          class="layers-search"
          aria-label="Search lines or streets"
          placeholder="Search lines or streets"
          bind:value={searchQuery}
          bind:this={searchInput}
          onkeydown={handleSearchKeydown}
        />
        {#if searchQuery}
          <button
            type="button"
            class="layers-search-clear"
            aria-label="Clear search"
            onclick={() => { searchQuery = ''; searchInput?.focus(); }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        {/if}
      </div>

      <div class="layers-scroll">
        {#if searching}
          {#if searchResults.length > 0}
            {@render lineRows(searchResults)}
          {:else}
            <div class="layers-empty" role="status">
              <p>No lines match “{searchQuery.trim()}”.</p>
              <button
                type="button"
                class="layers-action"
                onclick={() => { searchQuery = ''; searchInput?.focus(); }}
              >
                Clear search
              </button>
            </div>
          {/if}
        {:else if activeLayer}
          {@render lineRows(layerRoutes.filter(r => r.layer === openLayer))}
        {:else}
          <div class="layers-groups" role="group" aria-label="Line groups">
            <button
              type="button"
              class={['group-chip', { active: shows(activeLines, railLines) }]}
              aria-pressed={shows(activeLines, railLines)}
              onclick={() => onLines(new Set(railLines))}
            >
              Rail only
            </button>
            <button
              type="button"
              class={['group-chip', { active: shows(activeLines, busLines) }]}
              aria-pressed={shows(activeLines, busLines)}
              onclick={() => onLines(new Set(busLines))}
            >
              Buses only
            </button>
          </div>

          <ul class="layers-list">
            {#each layerItems as layer (layer.id)}
              <li class="layer-row">
                <button
                  type="button"
                  class="layer-open"
                  data-layer={layer.id}
                  onkeydown={e => handleLayerOpenKeydown(e, layer.id)}
                  onclick={() => browseLayer(layer.id)}
                >
                  <span class="layer-art" aria-hidden="true">
                    {#if layer.id === 'rail'}
                      <svg viewBox="0 0 36 18" width="36" height="18">
                        <rect x="1" y="2" width="34" height="14" rx="7" fill="#2c3137" />
                        <rect x="6" y="4.5" width="5" height="9" rx="1.2" fill="#0072BC" />
                        <rect x="12.5" y="4.5" width="5" height="9" rx="1.2" fill="#EB131B" />
                        <rect x="19" y="4.5" width="5" height="9" rx="1.2" fill="#FDB913" />
                        <rect x="25.5" y="4.5" width="5" height="9" rx="1.2" fill="#A05DA5" />
                      </svg>
                    {:else if layer.id === 'busways'}
                      <svg viewBox="0 0 36 18" width="36" height="18">
                        <rect x="1" y="2.5" width="34" height="13" rx="4" fill="#FC4C02" />
                        <rect x="18" y="2.5" width="17" height="13" rx="4" fill="#ADB8BF" />
                        <rect x="5" y="5.5" width="26" height="4" rx="1.5" fill="#1c2025" opacity=".75" />
                      </svg>
                    {:else if layer.id === 'rapid'}
                      <svg viewBox="0 0 36 18" width="36" height="18">
                        <rect x="1" y="2.5" width="34" height="13" rx="4" fill="#BF0D3E" />
                        <rect x="5" y="5.5" width="26" height="4" rx="1.5" fill="#ffffff" opacity=".88" />
                      </svg>
                    {:else}
                      <svg viewBox="0 0 36 18" width="36" height="18">
                        <rect x="1" y="2.5" width="34" height="13" rx="4" fill="#E87722" />
                        <rect x="5" y="5.5" width="26" height="4" rx="1.5" fill="#1c2025" opacity=".75" />
                      </svg>
                    {/if}
                  </span>
                  <span class="layer-copy">
                    <span class="layer-name">{layer.label}</span>
                    <span class="layer-meta">
                      {#if layer.state === 'partial'}
                        {layer.enabled} of {layer.lines.length} lines{#if layer.count !== undefined}{' · '}{/if}
                      {:else if layer.count === undefined}
                        {layer.lines.length} {layer.lines.length === 1 ? 'line' : 'lines'}
                      {/if}
                      {#if layer.count !== undefined}
                        {layer.count} {layer.count === 1 ? layer.singular : layer.plural} now
                      {/if}
                    </span>
                  </span>
                  <ChevronRight size={15} class="layer-chevron" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="switch"
                  class={['layer-switch', layer.state]}
                  aria-checked={layer.state !== 'off'}
                  aria-label={layer.label}
                  data-state={layer.state}
                  onkeydown={handleSwitchKeydown}
                  onclick={() => toggleLines(layer.lines)}
                >
                  <span class="switch-thumb" aria-hidden="true"></span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
      {#if !searching && !activeLayer}
        <div class="layers-levels-wrap">
          <h3>Level</h3>
          <div class="layers-levels" role="radiogroup" aria-label="Map level">
            {#each levelOptions as opt (opt)}
              <button
                type="button"
                role="radio"
                class={{ active: level === opt }}
                aria-checked={level === opt}
                onclick={() => onLevelChange(opt)}
              >
                {opt}
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/if}

  {#if showTray && !layersOpen}
    <div class="bar-tray">
      {#if liveDown && !failed}
        <div class="live-row">
          <span class="tray-text">Live vehicle data unavailable</span>
          <button type="button" class="status-action" onclick={onRetry}>Retry</button>
        </div>
      {:else if gps && gps.startsWith('Loading')}
        <div class="live-row">
          <i class="spinner" aria-hidden="true"></i>
          <span class="tray-text">{gps}</span>
        </div>
      {/if}
      {#if locating}<div class="map-note" aria-live="polite"><i class="spinner" aria-hidden="true"></i>{locationWait}</div>{/if}
      {#if locationError}
        <div class="map-note-row">
          <div class="map-note" role="status">{locationError}</div>
          <button type="button" class="tray-dismiss" aria-label="Dismiss location message" onclick={onDismissLocationError}>
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      {/if}
      {#if basemapNote}<div class="map-note" aria-live="polite">{basemapNote}</div>{/if}
      {#if stopHint.text}
        <div class="stop-hint">
          {stopHint.text}
          {#if stopHint.action}<button type="button" class="status-action" onclick={stopHint.action.run}>{stopHint.action.label}</button>{/if}
        </div>
      {/if}
    </div>
  {/if}

  {#if narrow && activeSummary && !layersOpen}
    <div class="mobile-filter-pill">
      <button
        type="button"
        class="mobile-filter-open"
        aria-label={`Showing ${activeSummary}, edit layers`}
        onclick={openLayersPanel}
      >
        {#if singleRoute}
          <span class={['bar-badge', { rail: singleRoute.rail, dark: singleRoute.darkInk }]} style={`--badge:${singleRoute.color}`} aria-hidden="true">{singleRoute.line}</span>
        {:else}
          <Layers size={15} aria-hidden="true" />
        {/if}
        <span class="active-filter-summary">{activeSummary}</span>
      </button>
      <button
        type="button"
        class="mobile-filter-clear"
        aria-label="Show all routes"
        title="Show all routes"
        onclick={onShowAll}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  {/if}

  <div class="bottom-bar" role="toolbar" aria-label="Map controls">
    <button
      type="button"
      class={['bar-btn', 'bar-near', { active: hasLocation, locating }]}
      aria-label="Near me"
      aria-busy={locating}
      title="Near me"
      onclick={onLocate}
    >
      <LocateFixed size={16} aria-hidden="true" />
      <span class="bar-label">Near me</span>
    </button>

    <div class="bar-clock">
      <span class="bar-time" aria-live="off">{laTime}</span>
      {#if gps}
        <span class="live-status" aria-live="polite">
          <i aria-hidden="true" class={{ live: gps === 'Live', loading: gps.startsWith('Loading'), down: liveDown }}></i>
          <span class="sr-only">{gps}</span>
        </span>
      {/if}
    </div>

    {#if !narrow && activeSummary}
      <div class={['bar-filter-group', { open: layersOpen }]}>
        <button
          type="button"
          class={['bar-btn', 'bar-filter-btn', { active: layersOpen }]}
          aria-label={`Layers: ${activeSummary}`}
          aria-expanded={layersOpen}
          aria-controls="map-layers"
          title={`Layers: ${activeSummary}`}
          bind:this={layersButton}
          onclick={toggleLayersPanel}
        >
          {#if singleRoute}
            <span class={['bar-badge', { rail: singleRoute.rail, dark: singleRoute.darkInk }]} style={`--badge:${singleRoute.color}`} aria-hidden="true">{singleRoute.line}</span>
          {:else}
            <Layers size={16} aria-hidden="true" />
          {/if}
          <span class="active-filter-summary">{activeSummary}</span>
        </button>
        <button
          type="button"
          class={['bar-filter-clear', { active: layersOpen }]}
          aria-label="Show all routes"
          title="Show all routes"
          onclick={onShowAll}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>
    {:else}
      <button
        type="button"
        class={['bar-btn', { active: layersOpen, filtered: activeSummary && !layersOpen }]}
        aria-label="Layers"
        aria-expanded={layersOpen}
        aria-controls="map-layers"
        title={activeSummary ? `Layers: ${activeSummary}` : 'Layers'}
        bind:this={layersButton}
        onclick={toggleLayersPanel}
      >
        <Layers size={16} aria-hidden="true" />
        <span class="bar-label">Layers</span>
      </button>
    {/if}

    {#if ready && hasLive}
      <button
        type="button"
        class="bar-btn"
        aria-label="Explore"
        title="Explore"
        bind:this={exploreButton}
        onclick={onExplore}
      >
        <Compass size={16} aria-hidden="true" />
        <span class="bar-label">Explore</span>
      </button>
    {/if}

    {#if ready}
      <button
        type="button"
        class="bar-btn"
        aria-label="Share map"
        title="Share map"
        onclick={onShare}
      >
        <Share2 size={16} aria-hidden="true" />
        <span class="bar-label">{rideOpen ? 'Share map' : 'Share'}</span>
      </button>
    {/if}

    <button
      type="button"
      class={['bar-btn', 'bar-3d', { active: view3d }]}
      aria-label="Toggle 3D view"
      aria-pressed={view3d}
      title={view3d ? 'Switch to 2D' : 'Switch to 3D'}
      onclick={onToggle3d}
    >
      {view3d ? '2D' : '3D'}
    </button>
  </div>
</div>
