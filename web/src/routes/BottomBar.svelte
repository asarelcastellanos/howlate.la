<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { Compass, Layers, LocateFixed, Share2 } from '@lucide/svelte';
  import type { Level } from '../infrastructure';
  import type { StopHint } from '../mapStops';

  export type LayerId = 'rail' | 'busways' | 'rapid' | 'local';
  export type LayerInfo = {
    id: LayerId;
    label: string;
    singular: string;
    plural: string;
    lines: string[];
    enabled: number;
    state: 'on' | 'off' | 'partial';
    count?: number;
  };

  let {
    ready = false,
    hasLive = false,
    failed = false,
    gps = '',
    liveDown = false,
    locating = false,
    locationWait = '',
    locationError = '',
    hasLocation = false,
    basemapNote = '',
    stopHint = { text: '' },
    view3d = false,
    level = 'All levels',
    layers = [],
    allEnabled = true,
    rideOpen = false,
    layersOpen = $bindable(false),
    exploreButton = $bindable<HTMLButtonElement | undefined>(undefined),
    layersButton = $bindable<HTMLButtonElement | undefined>(undefined),
    onLocate,
    onToggle3d,
    onExplore,
    onShare,
    onRetry,
    onToggleLayer,
    onSoloLayer,
    onShowAll,
    onLevelChange,
    onOpenLayers,
  }: {
    ready?: boolean;
    hasLive?: boolean;
    failed?: boolean;
    gps?: string;
    liveDown?: boolean;
    locating?: boolean;
    locationWait?: string;
    locationError?: string;
    hasLocation?: boolean;
    basemapNote?: string;
    stopHint?: StopHint;
    view3d?: boolean;
    level?: Level;
    layers?: LayerInfo[];
    allEnabled?: boolean;
    rideOpen?: boolean;
    layersOpen?: boolean;
    exploreButton?: HTMLButtonElement | undefined;
    layersButton?: HTMLButtonElement | undefined;
    onLocate: () => void;
    onToggle3d: () => void;
    onExplore: () => void;
    onShare: () => void;
    onRetry: () => void;
    onToggleLayer: (id: LayerId) => void;
    onSoloLayer: (id: LayerId) => void;
    onShowAll: () => void;
    onLevelChange: (next: Level) => void;
    onOpenLayers?: () => void;
  } = $props();

  const laClock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    hour: 'numeric',
    minute: '2-digit',
  });
  let laTime = $state(laClock.format(Date.now()));
  let panelEl = $state<HTMLDivElement>();

  onMount(() => {
    const timer = window.setInterval(() => {
      laTime = laClock.format(Date.now());
    }, 15000);
    return () => clearInterval(timer);
  });

  export function focusLayersButton() {
    layersButton?.focus({ preventScroll: true });
  }

  async function toggleLayersPanel() {
    layersOpen = !layersOpen;
    if (layersOpen) {
      onOpenLayers?.();
      await tick();
      panelEl?.focus({ preventScroll: true });
    }
  }

  function handleListKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const switches = [...(panelEl?.querySelectorAll<HTMLButtonElement>('[role="switch"]') ?? [])];
    const idx = switches.indexOf(document.activeElement as HTMLButtonElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = (idx + (e.key === 'ArrowDown' ? 1 : -1) + switches.length) % switches.length;
    switches[next]?.focus();
  }

  let hasActiveFilter = $derived(!allEnabled || level !== 'All levels');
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
  const levelOptions: Level[] = ['All levels', 'Surface', 'Underground'];
</script>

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
      <div class="layers-head">
        <h2>On the map</h2>
        <button
          type="button"
          class="layers-show-all"
          disabled={allEnabled && level === 'All levels'}
          onclick={onShowAll}
        >
          Show all
        </button>
      </div>

      <ul class="layers-list">
        {#each layers as layer (layer.id)}
          <li class="layer-row">
            <button
              type="button"
              class="layer-solo"
              onclick={() => onSoloLayer(layer.id)}
              title={`Show only ${layer.label}`}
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
                {#if layer.state === 'partial' || layer.count !== undefined}
                  <span class="layer-meta">
                    {#if layer.state === 'partial'}
                      {layer.enabled} of {layer.lines.length} lines{#if layer.count !== undefined}{' · '}{/if}
                    {/if}
                    {#if layer.count !== undefined}
                      {layer.count} {layer.count === 1 ? layer.singular : layer.plural} now
                    {/if}
                  </span>
                {/if}
              </span>
            </button>
            <button
              type="button"
              role="switch"
              class={['layer-switch', layer.state]}
              aria-checked={layer.state !== 'off'}
              aria-label={layer.label}
              data-state={layer.state}
              onkeydown={handleListKeydown}
              onclick={() => onToggleLayer(layer.id)}
            >
              <span class="switch-thumb" aria-hidden="true"></span>
            </button>
          </li>
        {/each}
      </ul>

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

      <p class="layers-hint">Tap a name to show only that layer.</p>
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
      {#if locationError}<div class="map-note" role="status">{locationError}</div>{/if}
      {#if basemapNote}<div class="map-note" aria-live="polite">{basemapNote}</div>{/if}
      {#if stopHint.text}
        <div class="stop-hint">
          {stopHint.text}
          {#if stopHint.action}<button type="button" class="status-action" onclick={stopHint.action.run}>{stopHint.action.label}</button>{/if}
        </div>
      {/if}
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
      <LocateFixed size={17} />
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

    <button
      type="button"
      class={['bar-btn', { active: layersOpen, filtered: hasActiveFilter }]}
      aria-label="Layers"
      aria-expanded={layersOpen}
      aria-controls="map-layers"
      title="Layers"
      bind:this={layersButton}
      onclick={toggleLayersPanel}
    >
      <Layers size={17} />
      <span class="bar-label">Layers</span>
    </button>

    {#if ready && hasLive}
      <button
        type="button"
        class="bar-btn"
        aria-label="Explore"
        title="Explore"
        bind:this={exploreButton}
        onclick={onExplore}
      >
        <Compass size={17} />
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
        <Share2 size={17} />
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
