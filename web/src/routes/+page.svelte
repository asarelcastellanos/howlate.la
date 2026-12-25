<script lang="ts">
  import routes from '../routes.json';
  import Network from './Network.svelte';
  import './site.css';

  const rail = routes.filter(r => r.rail).sort((a,b) => a.line.localeCompare(b.line));
  const bus = routes.filter(r => !r.rail).sort((a,b) => Number(/^\d/.test(a.line)) - Number(/^\d/.test(b.line)));
  let query = $state('');
  let input: HTMLInputElement;
  let menu = $state(false);
  let paused = $state(false);
  let touching = $state(false);
  let timer: ReturnType<typeof setTimeout>;
  function resume() {
    timer = setTimeout(() => touching = false, 1200);
  }
  let dialog: HTMLDialogElement;
  let selected = $state('');
  let open = $state(false);
  let error = $state('');
  const label = (line: string) => /^[A-Z]$/.test(line) ? line + ' Line' : 'Line ' + line;

  function choose(line: string) {
    query = label(line);
    error = '';
    input.focus();
  }

  function explore(line = '') {
    menu = false;
    selected = line;
    open = true;
    dialog.showModal();
  }

  function search(event: SubmitEvent) {
    event.preventDefault();
    const key = query.trim().toUpperCase().replace(/^LINE | LINE$/g, '');
    const matches = routes.filter(r => r.line.split('/').includes(key) || r.line === key);
    const results = matches.length ? matches : routes.filter(r => r.description.toUpperCase().includes(key));
    if (results.length === 1) explore(results[0].line);
    else error = results.length ? 'Choose a specific route number or letter.' : 'No matching route. Try 720 or A.';
  }
</script>

<svelte:head><title>HowLate.LA | LA Metro route explorer</title></svelte:head>
<svelte:window onkeydown={e => { if (e.key === 'Escape') menu = false; }}/>
<header>
  <img src="/logo.png" alt="HowLate.LA" width="216" height="46"/>
  <button class="menu" aria-label="Menu" aria-expanded={menu} onclick={() => menu = !menu}>{menu ? 'Close' : '☰'}</button>
  <nav class={{menu}}>
    <button onclick={() => explore()}>Routes</button>
    <a href="https://www.metro.net/riding/schedules-2/">Metro schedules</a>
  </nav>
</header>
<main>
  <section>
    <h1>How late is<br/>my ride?</h1>
    <p>Explore LA Metro bus and rail routes across Los Angeles.</p>
    <form onsubmit={search}>
      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15L22 22"/></svg>
      <input bind:this={input} bind:value={query} oninput={() => error = ''} list="routes" aria-label="Search routes" placeholder="Route number or name"/>
      <datalist id="routes">{#each routes as r}<option value={label(r.line)}>{r.description}</option>{/each}</datalist>
      <button aria-label="Show route on map">→</button>
    </form>
    <div role="status">{error}</div>
    <div class="row">Rail
      {#each rail as r}
        <button style:background={r.color} class={{dark:['E','K'].includes(r.line)}} aria-label={label(r.line)} aria-pressed={query === label(r.line)} onclick={() => choose(r.line)}>{r.line}</button>
      {/each}
    </div>
    <div class="row">Bus
      <div role="group" aria-label="Bus routes" class={["scroll",{paused:paused || touching}]} ontouchstart={() => { clearTimeout(timer); touching = true; }} ontouchend={resume} ontouchcancel={resume}>
        <div class="track">
          {#each [false,true] as copy}
            <div class="group" aria-hidden={copy}>
              {#each bus as r}
                <button tabindex={copy ? -1 : 0} aria-label={label(r.line)} aria-pressed={query === label(r.line)} onclick={() => choose(r.line)}>{r.line}</button>
              {/each}
            </div>
          {/each}
        </div>
      </div>
      <button class="pause" aria-label={paused ? 'Resume carousel' : 'Pause carousel'} onclick={() => paused = !paused}>{paused ? '▶' : 'Ⅱ'}</button>
    </div>
  </section>
  <button class="preview" onclick={() => explore()}>
    <picture><source media="(max-width: 800px)" srcset="/mobile.webp"/><img src="/desktop.webp" alt=""/></picture>
    <span>⛶　Open full map</span>
  </button>
</main>
<footer>Independent of LA Metro. Route data from LA Metro, December 2026. Map © OpenStreetMap contributors.</footer>
<dialog bind:this={dialog} aria-label="Metro route explorer" onclose={() => open = false}>
  {#if open}<Network bind:selected close={() => dialog.close()}/>{/if}
</dialog>
