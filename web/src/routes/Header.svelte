<script lang="ts">
  import { page } from '$app/state';

  let { menu = $bindable(false) }: { menu?: boolean } = $props();
</script>

<svelte:window onkeydown={e => { if (e.key === 'Escape') menu = false; }}/>
<header>
  <a href="/"><img src="/logo.png" alt="HowLate.LA" width="216" height="46"/></a>
  <button class="menu" aria-label="Menu" aria-expanded={menu} aria-controls="site-nav" onclick={() => menu = !menu}>{menu ? 'Close' : '☰'}</button>
  <nav id="site-nav" class={{menu}}>
    <a role="link" aria-disabled="true" title="Coming soon">Routes</a>
    <a role="link" aria-disabled="true" title="Coming soon">Commute</a>
    <a role="link" aria-disabled="true" title="Coming soon">Data &amp; Methods</a>
    <a href="/about" aria-current={page.url.pathname === '/about' ? 'page' : undefined}>About</a>
  </nav>
</header>
