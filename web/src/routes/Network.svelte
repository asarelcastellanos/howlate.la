<script lang="ts">
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { onMount } from 'svelte';
  import type { Map } from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import routes from '../routes.json';

  let { selected = $bindable(), close }: {selected: string; close: () => void} = $props();
  let canvas: HTMLDivElement;
  let status = $state('Loading routes…');
  let focusLine = (line: string) => {};

  onMount(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let map: Map | undefined;

    async function start() {
      const [lib, response] = await Promise.all([
        import('maplibre-gl'), fetch('/network.geojson', { signal })
      ]);
      if (!response.ok) throw new Error('Routes unavailable');
      const data = await response.json();
      if (signal.aborted) return;
      lib.setWorkerUrl(workerUrl);
      const view = map = new lib.Map({
        container: canvas, center: [-118.25,34.05], zoom: 10, maxZoom: 18,
        style: {
          version: 8,
          sources: {
            streets: {type:'raster', tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize:256, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'},
            metro: {type:'geojson',data}
          },
          layers: [
            {id:'streets',type:'raster',source:'streets',paint:{'raster-saturation':-1,'raster-opacity':0.45}},
            {id:'routes',type:'line',source:'metro',layout:{'line-join':'round','line-cap':'round',
              'line-sort-key':['case',['get','rail'],1,0]},
              paint:{'line-color':['get','color'],'line-width':['case',['get','rail'],4,1.5],
                'line-opacity':['case',['get','rail'],1,0.55]}}
          ]
        }
      });
      view.addControl(new lib.NavigationControl({showCompass:false}));
      view.on('error', () => status = 'Some map content could not load. Close and reopen to retry.');
      view.once('load', () => {
        if (signal.aborted) return;
        if (status === 'Loading routes…') status = '';
        focusLine = line => {
          selected = line;
          view.setFilter('routes',line ? ['==',['get','line'],line] : null);
          view.setPaintProperty('routes','line-width',line ? 5 : ['case',['get','rail'],4,1.5]);
          view.setPaintProperty('routes','line-opacity',line ? 1 : ['case',['get','rail'],1,0.55]);
          const bounds = new lib.LngLatBounds();
          for (const feature of data.features) {
            if (line && feature.properties.line !== line) continue;
            for (const path of feature.geometry.coordinates) for (const point of path) bounds.extend(point);
          }
          view.fitBounds(bounds,{padding:40,duration:0});
        };
        focusLine(selected);
        view.on('click','routes',event => {
          const line = event.features?.[0]?.properties.line;
          if (line) focusLine(line);
        });
      });
    }
    start().catch(() => { if (!signal.aborted) status = 'Map unavailable. Check WebGL and your connection, then reopen.'; });
    return () => { controller.abort(); map?.remove(); };
  });
</script>

<div class="tools">
  <select aria-label="Map route" value={selected} onchange={e => focusLine(e.currentTarget.value)}>
    <option value="">All routes</option>
    {#each routes as r}<option value={r.line}>{r.line} · {r.description}</option>{/each}
  </select>
  <button onclick={close}>Close map</button>
</div>
<div role="status">{status}</div>
<div class="map" bind:this={canvas}></div>
