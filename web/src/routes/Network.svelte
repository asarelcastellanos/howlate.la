<script lang="ts">
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { onMount, tick } from 'svelte';
  import type { Map } from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import routes from '../routes.json';

  import { opacity, position } from '../motion';
  import { inDowntown } from '../projection';
  import { drawTracks, markerStyle, stops } from '../downtown';
  import { subscribe, type Vehicle } from '../live';
  import { Maximize2 } from '@lucide/svelte';
  let selected = $state('');
  let full = $state(false);
  let shell: HTMLDialogElement;
  let slot: HTMLDivElement;
  let ready = $state(false);
  let requested = $state(false);
  let gps = $state('Waiting for GPS');
  let markers = $state.raw<(Vehicle & {style:string})[]>([]);
  let drawingScale = $state(1);
  let drawing = $state.raw(drawTracks(1));
  let visible = false;
  let refresh = () => {};
  let launch = () => {};
  let previous: HTMLElement | null;
  const duration = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 480;

  export async function expand(line = '') {
    previous = document.activeElement as HTMLElement;
    const rect = slot.getBoundingClientRect();
    selected = line;
    full = true;
    shell.close();
    shell.showModal();
    launch();
    await tick();
    shell.animate([{transformOrigin:'top left',transform:`translate(${rect.x}px,${rect.y}px) scale(${rect.width/innerWidth},${rect.height/innerHeight})`},
      {transformOrigin:'top left',transform:'none'}],{duration:duration(),easing:'ease-out'});
    focusLine(line);
    shell.querySelector('select')?.focus();
  }

  async function close() {
    full = false;
    selected = '';
    shell.close();
    shell.open = true;
    await tick();
    focusLine('');
    refresh();
    previous?.focus({preventScroll:true});
  }

  let canvas: HTMLDivElement;
  let status = $state('Loading routes…');
  let focusLine = (line: string) => {};

  onMount(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let map: Map | undefined;

    let fleet:Vehicle[] = [];
    const network = new globalThis.Map<string,number[][][]>();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let trains:Vehicle[] = [];
    function drawTrains() {
      if (!ready || !full || document.hidden) return;
      const now = Date.now();
      map?.getSource<import('maplibre-gl').GeoJSONSource>('trains')?.setData({
        type:'FeatureCollection', features:trains.map(v=>{
          const alpha = opacity(now-v.time);
          return {type:'Feature',geometry:{type:'Point',coordinates:
            v.motion ? position(v.motion,reduced.matches ? Infinity : now) : v.point},
            properties:{color:v.color,alpha}};
        })
      });
    }
    const timer = window.setInterval(()=>{
      const now = Date.now();
      if (full && trains.some(v=>now-v.time>=45000 ||
        (!reduced.matches && v.motion && now<=v.motion.start+v.motion.duration+250))) drawTrains();
    },200);
    refresh = () => {
      if (!full) {
        markers = fleet.filter(v => inDowntown(v.point)).flatMap(v => {
          const style = markerStyle(v,drawing);
          return style ? [{...v,style}] : [];
        });
      } else if (ready) {
        trains = fleet.filter(v=>v.rail && (!selected || v.line===selected));
        drawTrains();
        map?.getSource<import('maplibre-gl').GeoJSONSource>('vehicles')?.setData({
          type:'FeatureCollection', features:fleet.filter(v=>!v.rail && (!selected || v.line===selected)).map(v=>({
            type:'Feature',geometry:{type:'Point',coordinates:v.point},
            properties:{line:v.line,rail:v.rail,color:v.color}
          }))
        });
      }
    };
    const unsubscribe = subscribe(()=>full,()=>visible || full,(values,label)=>{
      fleet = values;
      gps = label;
      refresh();
    },network);
    shell.open = true;
    async function start() {
      const [lib, response] = await Promise.all([
        import('maplibre-gl'), fetch('/network.geojson', { signal })
      ]);
      if (!response.ok) throw new Error('Routes unavailable');
      const data = await response.json();
      if (signal.aborted) return;
      for (const feature of data.features) {
        if (feature.properties.rail) network.set(feature.properties.line,feature.geometry.coordinates);
      }
      lib.setWorkerUrl(workerUrl);
      const view = map = new lib.Map({
        container: canvas, center: [-118.25,34.05], zoom: 14, maxZoom: 18, pixelRatio: Math.min(devicePixelRatio,1.5),
        scrollZoom:false, dragPan:false, touchZoomRotate:false, doubleClickZoom:false, keyboard:false,
        style: {
          version: 8,
          sources: {
            streets: {type:'raster', tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize:256, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'},
            metro: {type:'geojson',data},
            trains: {type:'geojson',data:{type:'FeatureCollection',features:[]}},
            vehicles: {type:'geojson',data:{type:'FeatureCollection',features:[]}}
          },
          layers: [
            {id:'streets',type:'raster',source:'streets',paint:{'raster-saturation':-1,'raster-opacity':0.45}},
            {id:'routes',type:'line',source:'metro',layout:{'line-join':'round','line-cap':'round',
              'line-sort-key':['case',['get','rail'],1,0]},
              paint:{'line-color':['get','color'],'line-width':['case',['get','rail'],4,1.5],
                'line-opacity':['case',['get','rail'],1,0.55]}},
            {id:'vehicles',source:'vehicles',type:'circle',paint:{
              'circle-color':['get','color'],'circle-stroke-color':'white','circle-stroke-width':2,
              'circle-radius':['interpolate',['linear'],['zoom'],8,3,14,7]}},
            {id:'trains',source:'trains',type:'circle',paint:{
              'circle-color':['get','color'],'circle-stroke-color':'white','circle-stroke-width':2,
              'circle-opacity':['get','alpha'],'circle-stroke-opacity':['get','alpha'],
              'circle-radius':['interpolate',['linear'],['zoom'],8,3,14,7]}}
          ]
        }
      });
      view.addControl(new lib.NavigationControl({showCompass:false}));
      view.on('error', () => status = 'Some map content could not load. Close and reopen to retry.');
      view.once('load', () => {
        if (signal.aborted) return;
        if (status === 'Loading routes…') status = '';
        ready = true;

        focusLine = line => {
          selected = line;
          refresh();
          view.resize();
          for (const handler of [view.scrollZoom,view.dragPan,view.touchZoomRotate,view.doubleClickZoom,view.keyboard]) {
            if (full) handler.enable(); else handler.disable();
          }
          view.setFilter('routes',line ? ['==',['get','line'],line] : null);
          view.setPaintProperty('routes','line-width',line ? 5 : ['case',['get','rail'],4,1.5]);
          view.setPaintProperty('routes','line-opacity',line ? 1 : ['case',['get','rail'],1,0.55]);
          if (!full) {
            return;
          }
          const bounds = new lib.LngLatBounds();
          for (const feature of data.features) {
            if (line && feature.properties.line !== line) continue;
            for (const path of feature.geometry.coordinates) for (const point of path) bounds.extend(point);
          }
          view.fitBounds(bounds,{padding:40,duration:duration(),linear:true});
        };
        focusLine(selected);
        view.on('click','routes',event => {
          const line = event.features?.[0]?.properties.line;
          if (line && full) focusLine(line);
        });
      });
    }
    launch = () => {
      if (requested) return;
      requested = true;
      start().catch(() => { if (!signal.aborted) status = 'Map unavailable. Check WebGL and refresh.'; });
    };
    const observer = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; });
    observer.observe(slot);
    const resize = new ResizeObserver(() => {
      const scale = Math.max(slot.clientWidth/740, slot.clientHeight/670);
      if (scale > 0 && scale !== drawingScale) {
        drawingScale = scale;
        drawing = drawTracks(scale);
        refresh();
      }
    });
    resize.observe(slot);
    return () => { clearInterval(timer); resize.disconnect(); observer.disconnect(); unsubscribe(); controller.abort(); map?.remove(); };
  });
</script>

<div class="preview" bind:this={slot}>
  <dialog open bind:this={shell} class={{full}} aria-label="Metro route explorer" oncancel={e => {e.preventDefault(); close();}}>
    {#if full}
<div class="tools">
  <select aria-label="Map route" value={selected} onchange={e => focusLine(e.currentTarget.value)}>
    <option value="">All routes</option>
    {#each routes as r}<option value={r.line}>{r.line} · {r.description}</option>{/each}
  </select>
  <button onclick={close}>Close map</button>
</div>
    {/if}
    {#if !full}
      <svg class="city" viewBox="0 0 740 670" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Downtown LA transit map">
        <image href="/downtown.webp" width="740" height="670"/>
        {#each drawing as track}
          <path d={track.d} fill="none" stroke="white" stroke-width="10" vector-effect="non-scaling-stroke"/>
        {/each}
        {#each drawing as track}
          <path d={track.d} fill="none" stroke={track.color} stroke-width="6" vector-effect="non-scaling-stroke"/>
        {/each}
        {#each stops as stop}
          <circle cx={stop.x} cy={stop.y} r={stop.transfer ? 17 : 11} fill="white" stroke="#1c2025" stroke-width="4"/>
          {#if stop.transfer}<circle cx={stop.x} cy={stop.y} r="10" fill="none" stroke="#1c2025" stroke-width="2.5"/>{/if}
        {/each}
        {#each markers as v (v.id + ":" + drawingScale)}
          <g style={v.style} style:--travel={v.motion ? v.motion.duration+'ms' : '8s'}
            style:opacity={v.rail ? opacity(Date.now()-v.time) : 1} data-line={v.line}>
            <title>{(v.rail ? 'Train ' : 'Bus ') + v.line}</title>
            <rect x={v.rail ? -12 : -7} y="-6" width={v.rail ? 24 : 14} height="12" rx={v.rail ? 6 : 3}
              fill={v.color} stroke="white" stroke-width="2"/>
            <path d={v.rail ? 'M-5 0H5' : 'M-2 0H2'} stroke="white" stroke-width="3"/>
          </g>
        {/each}
      </svg>
      <a class="credit" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
    {:else}
      <div role="status">{status}</div>
    {/if}
    <div class="map" bind:this={canvas}></div>
    <div class="gps">{full ? '' : 'Downtown LA · '}{gps}</div>
    {#if !full}<button class="expand" onclick={() => expand()}><Maximize2 size={16}/> Open full map</button>{/if}
  </dialog>
</div>
