<script lang="ts">
  import { badgeColor } from '../badge';
  import { tick, untrack } from 'svelte';
  import { ChevronDown, Share2, X } from '@lucide/svelte';
  import type { RideView } from '../ridePanel';

  let {
    ride,
    following = false,
    chasing = false,
    view3d = false,
    waitingForFix = false,
    signalNote = '',
    wholeLine = $bindable(false),
    sheetExpanded = $bindable(false),
    onDismiss,
    onShare,
    onSelectStop,
    onResumeFollow,
    onToggle3d,
    onHeight,
  }: {
    ride: RideView;
    following?: boolean;
    chasing?: boolean;
    view3d?: boolean;
    waitingForFix?: boolean;
    signalNote?: string;
    wholeLine?: boolean;
    sheetExpanded?: boolean;
    onDismiss: () => void;
    onShare: () => void;
    onSelectStop: (point: [number, number]) => void;
    onResumeFollow?: () => void;
    onToggle3d?: () => void;
    onHeight?: (height: number) => void;
  } = $props();

  let panelEl = $state<HTMLElement>();
  let bodyEl = $state<HTMLDivElement>();

  $effect(() => {
    const el = panelEl;
    if (!el) return;
    const report = () => untrack(() => onHeight?.(el.getBoundingClientRect().height));
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => {
      ro.disconnect();
      untrack(() => onHeight?.(0));
    };
  });

  export function focusPanel() {
    panelEl?.focus({ preventScroll: true });
  }

  let visibleCalls = $derived.by(() => {
    if (!ride.status) return [];
    if (wholeLine) return ride.calls;
    return ride.calls.slice(ride.status.next, ride.status.next + 3);
  });

  let remainingCount = $derived(
    ride.status && !wholeLine
      ? Math.max(0, ride.calls.length - (ride.status.next + visibleCalls.length))
      : 0,
  );

  async function toggleWholeLine() {
    wholeLine = !wholeLine;
    if (wholeLine) {
      sheetExpanded = true;
      await tick();
      scrollVehicleIntoView();
    }
  }

  function scrollVehicleIntoView() {
    const target = bodyEl?.querySelector<HTMLElement>('[data-current-stop]');
    if (!target) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
  }

  function stopPropagation(e: Event) {
    e.stopPropagation();
  }
</script>

<aside
  class={['map-detail', 'ride-panel', { expanded: sheetExpanded, chasing }]}
  style={`--line:${ride.color}`}
  aria-labelledby="ride-title"
  tabindex="-1"
  bind:this={panelEl}
  onwheel={stopPropagation}
  ontouchmove={stopPropagation}
>
  <button
    type="button"
    class="ride-handle"
    aria-expanded={sheetExpanded}
    aria-label={sheetExpanded ? 'Collapse ride panel' : 'Expand ride panel'}
    onclick={() => sheetExpanded = !sheetExpanded}
  >
    <span aria-hidden="true"></span>
  </button>

  <div class="ride-head">
    <span style:--badge={badgeColor(ride.color)} class={['ride-badge', { rail: ride.rail, dark: ride.darkInk }]}>{ride.line}</span>
    <div class="ride-titles">
      <h2 id="ride-title">{ride.title}</h2>
      <div class="ride-sub">{ride.subtitle}</div>
    </div>
    <div class="ride-head-actions">
      {#if onToggle3d}
        <button
          type="button"
          class={['ride-icon-btn', 'ride-3d-btn', { active: view3d }]}
          aria-label="Toggle 3D view"
          aria-pressed={view3d}
          onclick={onToggle3d}
        >
          {view3d ? '2D' : '3D'}
        </button>
      {/if}
      <button type="button" class="ride-icon-btn share-trip" aria-label="Share vehicle" title="Share vehicle" onclick={onShare}>
        <Share2 size={16} />
      </button>
      <button type="button" class="ride-icon-btn ride-close" aria-label="Dismiss details" title="Dismiss details" onclick={onDismiss}>
        <X size={18} />
      </button>
    </div>
  </div>

  <div class="ride-status-row">
    {#if ride.lateness}
      <span class={['ride-lateness', ride.lateness.tone]}>
        <i aria-hidden="true"></i>{ride.lateness.text}
      </span>
    {/if}
    {#if following}
      <span class="follow-pill"><i aria-hidden="true"></i>{chasing ? '3D follow' : 'Following'}</span>
    {:else if onResumeFollow && !signalNote.startsWith('Signal lost')}
      <button type="button" class="ride-follow-btn" onclick={onResumeFollow}>Follow</button>
    {/if}
  </div>

  {#if ride.status && ride.leg}
    <div class="ride-progress" aria-label={`Between ${ride.leg.from} and ${ride.leg.to}`}>
      <div class="ride-bar" style={`--p:${ride.leg.progress.toFixed(4)}`}>
        <div class="ride-bar-fill"></div>
        <span class="ride-bar-dot" aria-hidden="true"></span>
      </div>
      <div class="ride-leg-names">
        <span>{ride.leg.from}</span>
        <span>{ride.leg.to}</span>
      </div>
    </div>

    <div class="ride-stops-head">
      <h3>{wholeLine ? 'All stops' : 'Next stops'}</h3>
      <button
        type="button"
        class={['ride-whole-btn', { active: wholeLine }]}
        aria-expanded={wholeLine}
        onclick={toggleWholeLine}
      >
        Whole line
        <ChevronDown size={14} class={wholeLine ? 'open' : ''} />
      </button>
    </div>
  {/if}

  <div class="ride-body" bind:this={bodyEl}>
    {#if ride.status && ride.leg}
      <ol class={['ride-stops', { whole: wholeLine }]}>
        {#each visibleCalls as call, idx (call.index)}
          <li
            class={['ride-stop', { passed: call.passed, next: call.isNext, last: idx === visibleCalls.length - 1 }]}
            data-current-stop={call.isNext ? '' : undefined}
          >
            <span class="ride-rail" aria-hidden="true">
              {#if idx > 0}
                <span class={['ride-rail-up', { passed: call.passed && !call.isNext }]}></span>
              {/if}
              {#if idx < visibleCalls.length - 1}
                <span class={['ride-rail-down', { passed: call.passed && call.index < ride.status.next - 1 }]}></span>
              {/if}
              {#if wholeLine && call.isNext && !ride.status.waiting && call.index > 0}
                <span
                  class="ride-vehicle-marker"
                  style={`top:${(ride.leg.progress * 80 - 40).toFixed(1)}%`}
                ></span>
              {/if}
              <span class={['ride-node', { passed: call.passed, next: call.isNext, waiting: wholeLine && call.isNext && ride.status.waiting }]}></span>
            </span>

            {#if call.point}
              <button
                type="button"
                class="ride-stop-btn"
                onclick={() => onSelectStop(call.point!)}
              >
                <span class="ride-stop-name">{call.name}</span>
                <span class="ride-stop-times">
                  {#if call.countdown}
                    <span class="ride-countdown" aria-live="off">{call.countdown}</span>
                  {/if}
                  <span class="ride-expected">{call.expectedText}</span>
                  {#if call.showScheduled}
                    <span class="ride-scheduled">
                      <span class="sr-only">Scheduled</span>{' '}{call.scheduledText}
                    </span>
                  {/if}
                </span>
              </button>
            {:else}
              <div class="ride-stop-btn static">
                <span class="ride-stop-name">{call.name}</span>
                <span class="ride-stop-times">
                  {#if call.countdown}
                    <span class="ride-countdown" aria-live="off">{call.countdown}</span>
                  {/if}
                  <span class="ride-expected">{call.expectedText}</span>
                  {#if call.showScheduled}
                    <span class="ride-scheduled">
                      <span class="sr-only">Scheduled</span>{' '}{call.scheduledText}
                    </span>
                  {/if}
                </span>
              </div>
            {/if}
          </li>
        {/each}
      </ol>

      {#if remainingCount > 0}
        <button type="button" class="ride-more-btn" onclick={toggleWholeLine}>
          {remainingCount} more {remainingCount === 1 ? 'stop' : 'stops'}
        </button>
      {/if}
    {:else if ride.loading}
      <p class="ride-empty">Loading stop times…</p>
    {:else if ride.unavailable}
      <p class="ride-empty">Stop times are not available for this trip.</p>
    {/if}
  </div>

  <!-- The wait counts up every second, which a screen reader would read out each time. -->
  {#if ride.level || signalNote}
    <div class="ride-meta" aria-live={waitingForFix ? 'off' : undefined}>
      {[ride.level,signalNote].filter(Boolean).join(' · ')}
    </div>
  {/if}
</aside>
