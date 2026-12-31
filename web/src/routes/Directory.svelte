<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import { Check, Search, X } from '@lucide/svelte';
  import {findRoutes, modes, normalize, searchKey} from './routeSearch';
  import type routes from '../routes.json';

  type Route = typeof routes[number];
  let { routes: catalog, choose, label, badge, selected }:{
    routes: Route[];
    selected:string;
    choose:(route:Route)=>void;
    label:(line:string)=>string;
    badge:Snippet<[Route]>;
  } = $props();

  let dialog: HTMLDialogElement;
  let field = $state<HTMLInputElement>();
  let list = $state<HTMLDivElement>();
  let opened = $state(false);
  let query = $state('');
  let filter = $state('All');
  const key = $derived(searchKey(query));
  const matches = $derived(findRoutes(query,filter));
  const groups = $derived(modes.map(name => ({name, lines:matches.filter(item => item.mode === name)})));

  export async function open() {
    filter = 'All';
    query = '';
    opened = true;
    await tick();
    dialog.showModal();
    if (matchMedia('(pointer:fine)').matches) field?.focus();
    list?.scrollTo(0,0);
  }

  function select(route:Route) {
    dialog.close();
    choose(route);
  }

  function fromSearch(event:KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const exact = matches.find(item => normalize(item.route.line) === key || item.route.line.split('/').includes(key));
      if (exact || matches.length === 1) select((exact ?? matches[0]).route);
      else list?.querySelector('button')?.focus();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      list?.querySelector('button')?.focus();
    }
  }

  function move(event:KeyboardEvent) {
    if (!list || !['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const buttons = Array.from(list.querySelectorAll('button'));
    const next = buttons.findIndex(button => button === event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) field?.focus();
    else buttons[next]?.focus();
  }

  function clear() {
    query = '';
    list?.scrollTo(0,0);
    field?.focus();
  }
</script>

<dialog bind:this={dialog} class="directory" closedby="any" aria-labelledby="directory-title" onclose={() => opened = false}>
  {#if opened}
    <div class="heading">
      <h2 id="directory-title">Browse all routes</h2>
      <button class="icon" aria-label="Close" onclick={() => dialog.close()}><X size={23}/></button>
    </div>
    <div class="search">
      <Search size={20}/>
      <input bind:this={field} bind:value={query} aria-label="Search routes" placeholder="Number, street or destination"
        autocomplete="off" oninput={() => list?.scrollTo(0,0)}
        onkeydown={fromSearch}/>
      {#if query}<button class="icon" aria-label="Clear search" onclick={clear}><X size={18}/></button>{/if}
    </div>
    <div class="filters" role="group" aria-label="Filter by service type">
      {#each ['All',...modes] as mode}
        <button aria-pressed={filter === mode} onclick={() => {filter = mode; list?.scrollTo(0,0);}}>{mode}</button>
      {/each}
      <span role="status">
        {#if matches.length === catalog.length}{catalog.length} routes
        {:else}<span class="long">{matches.length ? 'Showing ' : ''}</span>{matches.length} of {catalog.length}<span class="long">{' routes'}</span>{/if}
      </span>
    </div>
    <div class="results" bind:this={list}>
      {#each groups as group}
        {#if group.lines.length}
          <h3>{group.name}</h3>
          <div class="lines">
            {#each group.lines as item (item.route.line)}
              <button aria-label={label(item.route.line)} aria-describedby={'desc-'+item.route.line}
                aria-current={item.route.line === selected ? 'true' : undefined} onkeydown={move}
                onclick={() => select(item.route)}>
                {@render badge(item.route)}
                <span id={'desc-'+item.route.line}>{item.title}
                  {#if item.via}<small>{item.via}</small>{/if}
                </span>
                {#if item.route.line === selected}
                  <span class="current"><Check size={17}/><span class="sr-only">Selected</span></span>
                {/if}
              </button>
            {/each}
          </div>
        {/if}
      {/each}
      {#if !matches.length}
        <div class="empty">
          <h3>{filter === 'All' ? 'No routes' : 'No ' + filter.toLowerCase() + ' routes'} match “{query.trim()}”.</h3>
          <p>Try a line number, street or destination.</p>
          <button onclick={() => {filter = 'All'; clear();}}>{filter==='All'?'Clear search':'Reset filters'}</button>
        </div>
      {/if}
    </div>
  {/if}
</dialog>

<style>
  .directory { --pad:32px; width:min(900px,94vw); height:min(800px,90dvh); max-height:none; padding:0; border-radius:18px; color:var(--ink); background:white; overflow:hidden }
  .directory[open] { display:flex; flex-direction:column }
  .directory::backdrop { background:#141d296b; backdrop-filter:blur(5px) }
  .heading,.search,.filters { display:flex; align-items:center; flex:none; margin-inline:var(--pad) }
  .heading { justify-content:space-between; margin-block:20px 16px }
  h2,h3 { margin:0; letter-spacing:-.035em }
  h2 { font-size:32px }
  .icon { display:grid; place-items:center; width:44px; height:44px; border-radius:50% }
  .icon:hover,.lines button:hover { background:#f0f3f6 }
  .search { padding:0 6px 0 16px; gap:10px; border:1px solid #939ba3; border-radius:10px; color:#505961 }
  .search:focus-within { outline:2px solid #0072bc; outline-offset:2px }
  input { height:50px; color:var(--ink) }
  .filters { gap:24px; padding-top:6px }
  .filters button { min-height:50px; color:#515961; border-bottom:3px solid transparent; padding-top:3px }
  .filters button[aria-pressed=true] { color:var(--ink); border-color:currentColor }
  .filters button:hover { color:#0065a7 }
  .filters [role=status] { margin-left:auto; color:#52575d; font-size:14px; padding:0; font-variant-numeric:tabular-nums }
  .results { overflow:auto; overscroll-behavior:contain; padding:0 var(--pad) 24px; border-top:1px solid var(--rule) }
  h3 { font-size:21px; padding:22px 0 9px }
  .lines { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); column-gap:32px }
  .lines button { font-weight:500; overflow-wrap:anywhere; text-wrap:balance; display:flex; align-items:center; text-align:left; gap:14px; padding:12px 6px; border-top:1px solid var(--rule); min-height:68px; line-height:1.3; letter-spacing:-.02em }
  .lines button:focus-visible { outline-offset:-2px }
  .lines :global(.line-badge) { flex:none; font-weight:700 }
  .lines button[aria-current] { background:#eaf4fb }
  .current { margin-left:auto; color:#005a96 }
  .empty h3 { overflow-wrap:anywhere }
  .empty p { margin:6px 0; font-size:16px }
  small { display:block; margin-top:3px; font-size:14px; font-weight:400; color:#505860; letter-spacing:0 }
  .empty { padding:40px 0; text-align:center }
  .empty button { color:#0065a7; text-decoration:underline; min-height:44px }
  @media(max-width:760px){
    .directory { --pad:18px; width:100vw; max-width:none; height:100dvh; border-radius:0 }
    .heading { margin-block:12px; margin-right:10px }
    h2 { font-size:clamp(23px,6.8vw,28px) }
    .filters { gap:16px; font-size:15px }
    .filters [role=status] { font-size:13px }
    .long { display:none }
    .lines { grid-template-columns:1fr }
    .search { gap:7px; padding-left:10px }
    .search input { width:0 }
    .results { padding-bottom:max(24px,env(safe-area-inset-bottom)) }
  }
  @media(max-height:520px) {
    .heading { margin-block:2px }
    h2 { font-size:23px }
    input { height:44px }
    .filters { padding:0 }
    .filters button { min-height:44px }
  }
</style>
