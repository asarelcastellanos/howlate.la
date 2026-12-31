<script module lang="ts">
  import { iconCanvas } from '../mapVehicles';

  // Reuse the map artwork, rasterizing only when a request outlasts the delay.
  function vehicle(line:string, rail:boolean) {
    const scale = 2;
    const canvas = iconCanvas(line, rail, scale);
    return { src:canvas.toDataURL(), width:canvas.width / scale, height:canvas.height / scale };
  }
  let fleet:ReturnType<typeof vehicle>[] | undefined;
</script>

<script lang="ts">
  import { onMount } from 'svelte';

  let { label }: { label:string } = $props();
  let host:HTMLSpanElement;
  let visible = $state(false);
  let vehicles = $state.raw<typeof fleet>();

  onMount(() => {
    const timer = setTimeout(() => {
      fleet ??= [vehicle('local', false), vehicle('A', true)];
      vehicles = fleet;
    }, 350);
    const observer = new IntersectionObserver(([entry]) => visible = entry.isIntersecting);
    observer.observe(host);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  });
</script>

<span class={['loader',{visible}]} role="status">
  <span class="sr-only">Loading {label}</span>
  <span class="loading-track" bind:this={host} aria-hidden="true">
    {#if vehicles}
      <svg viewBox="0 0 300 48" fill="none">
        <path d="M0 24H300" stroke="currentColor" stroke-width="3"/>
        <circle cx="150" cy="24" r="5.5" fill="white" stroke="currentColor" stroke-width="2.5"/>
        {#each vehicles as icon}
          <g class="vehicle">
            <image href={icon.src} width={icon.width} height={icon.height}
              x={-icon.width/2} y={-icon.height/2} transform="translate(150 24) rotate(90)"/>
          </g>
        {/each}
      </svg>
      <span>Loading {label}</span>
    {/if}
  </span>
</span>

<style>
  .loader { display:grid; place-items:center; color:var(--ink); font-size:17px; font-weight:600; line-height:1.3 }
  .loading-track { display:grid; width:min(320px,76vw); min-height:86px; gap:10px; align-content:center; text-align:center }
  svg { width:100%; mask-image:linear-gradient(90deg,transparent,#000 9% 91%,transparent) }
  .vehicle + .vehicle { display:none }
  @media(prefers-reduced-motion:no-preference) {
    .vehicle { animation:ride 6.8s infinite paused }
    .vehicle + .vehicle { display:inline; animation-delay:-3.4s }
    .visible .vehicle { animation-play-state:running }
    @keyframes ride {
      0% { transform:translateX(-70%); animation-timing-function:cubic-bezier(.2,.6,.35,1) }
      19.5%,28.5% { transform:translateX(0); animation-timing-function:cubic-bezier(.65,0,.8,.4) }
      50%,100% { transform:translateX(70%) }
    }
  }
</style>
