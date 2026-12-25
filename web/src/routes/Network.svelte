<script lang="ts">
  import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
  import { onMount, tick } from 'svelte';
  import type { Map } from 'maplibre-gl';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import routes from '../routes.json';

  import { localStops, vehicleInfo, stopInfo, type Stop } from '../details';
  import { addArrows, stopLayer } from '../mapStops';
  import { heading, opacity, playing, playbackDelay, position } from '../motion';
  import { inDowntown } from '../projection';
  import { drawTracks, markerStyle } from '../downtown';
  import { subscribe, type Vehicle } from '../live';
  import { Maximize2 } from '@lucide/svelte';
  const downtown = {center:[-118.25,34.05] as [number,number],zoom:14,bearing:0,pitch:0};
  let stopHint = $state('');
  let detail = $state<ReturnType<typeof stopInfo>>();
  let inspected = '';
  let centerMap = () => {};
  function dismiss() {
    inspected = '';
    detail = undefined;
  }
  function inspectVehicle(v:Vehicle) {
    inspected = v.id;
    detail = vehicleInfo(v,clock());
  }
  function inspectStop(stop:Stop) {
    inspected = '';
    detail = stopInfo(stop);
  }
  function activate(e:KeyboardEvent,action:()=>void) {
    if (e.key==='Enter' || e.key===' ') {
      e.preventDefault();
      action();
    }
  }
  let discrete = $state(false);
  const clock = () => discrete ? Infinity : Date.now();
  let intro = $state(true);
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
    dismiss();
    intro = false;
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
    dismiss();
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
    discrete = reduced.matches;
    let visibleFleet:Vehicle[] = [];
    function selectVehicles() {
      if (!map || !full) return;
      const bounds = map.getBounds();
      const now = clock();
      visibleFleet = fleet.filter(v=>{
        if (selected && v.line!==selected) return false;
        const [x,y] = position(v.motion,now);
        return bounds.contains([x,y]) || bounds.contains([v.point[0],v.point[1]]);
      });
      drawVehicles();
    }
    function drawVehicles() {
      if (!ready || !full || document.hidden) return;
      const now = Date.now();
      map?.getSource<import('maplibre-gl').GeoJSONSource>('vehicles')?.setData({
        type:'FeatureCollection', features:visibleFleet.map(v=>{
          const alpha = opacity(now-v.time);
          return {type:'Feature',geometry:{type:'Point',coordinates:
            position(v.motion,reduced.matches ? Infinity : now)},
            properties:{color:v.color,alpha,id:v.id,
              ...(v.direction===undefined ? {} : {heading:heading(v.motion,reduced.matches ? Infinity : now)})}};
        })
      });
    }
    const entrance = window.setTimeout(()=>intro=false,1100);
    let lastFrame = 0;
    function updateDetails() {
      if (!inspected) return;
      const vehicle = fleet.find(v=>v.id===inspected);
      if (!vehicle) return dismiss();
      const next = vehicleInfo(vehicle,clock());
      if (next.description!==detail?.description || next.level!==detail.level) detail = next;
    }
    const timer = window.setInterval(()=>{
      if (document.hidden || (!visible && !full)) return;
      const now = Date.now();
      if (inspected && !discrete) updateDetails();
      if (full) {
        if (visibleFleet.some(v=>now-v.time>=45000 || (!reduced.matches && playing(v.motion,now)))) drawVehicles();
      } else if (!reduced.matches && now-lastFrame>=350 && markers.some(v=>playing(v.motion,now))) {
        lastFrame=now;
        refresh();
      }
    },200);
    refresh = () => {
      if (!full) {
        const now = clock();
        markers = fleet.filter(v => inDowntown(v.point) || (playing(v.motion,now) && inDowntown(position(v.motion,now)))).flatMap(v => {
          const style = markerStyle(v,drawing,now);
          return style ? [{...v,style}] : [];
        });
      } else if (ready) {
        selectVehicles();
      }
    };
    const unsubscribe = subscribe(()=>full,()=>visible || full,(values,label)=>{
      fleet = values;
      updateDetails();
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
        network.set(feature.properties.line,feature.geometry.coordinates);
      }
      lib.setWorkerUrl(workerUrl);
      const view = map = new lib.Map({
        container: canvas, ...downtown, maxZoom: 18, pixelRatio: Math.min(devicePixelRatio,1.5),
        scrollZoom:false, dragPan:false, touchZoomRotate:false, doubleClickZoom:false, keyboard:false,
        style: {
          version: 8,
          sources: {
            streets: {type:'raster', tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
              tileSize:256, attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'},
            metro: {type:'geojson',data},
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
        const stopView = stopLayer(view,signal,()=>full,()=>selected,text=>stopHint=text);
        addArrows(view);
        centerMap = ()=>{
          dismiss();
          view.easeTo({...downtown,duration:duration()});
        };
        view.on('moveend',selectVehicles);

        focusLine = line => {
          dismiss();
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
            view.stop().jumpTo(downtown);
            return;
          }
          const bounds = new lib.LngLatBounds();
          for (const feature of data.features) {
            if (line && feature.properties.line !== line) continue;
            for (const path of feature.geometry.coordinates) for (const point of path) bounds.extend(point);
          }
          view.fitBounds(bounds,{padding:40,duration:duration(),linear:true});
          void stopView.update();
        };
        focusLine(selected);
        view.on('click',event => {
          if (!full) return;
          const {x,y}=event.point;
          const hits=view.queryRenderedFeatures([[x-5,y-5],[x+5,y+5]],{layers:['vehicles','stops','routes']});
          function closest(layer:string) {
            let distance=Infinity;
            return hits.filter(f=>f.layer.id===layer).reduce<typeof hits[number]|undefined>((best,f)=>{
              const point=f.geometry;
              if (point.type!=='Point') return best;
              const screen=view.project([point.coordinates[0],point.coordinates[1]]);
              const gap=Math.hypot(screen.x-x,screen.y-y);
              if (gap>=distance) return best;
              distance=gap;
              return f;
            },undefined);
          }
          const marker=closest('vehicles');
          const vehicle=marker && fleet.find(v=>v.id===marker.properties.id);
          const stop=closest('stops');
          if (vehicle && (!stop || inspected!==vehicle.id)) return inspectVehicle(vehicle);
          if (stop) return inspectStop(stopView.at(stop.properties.index));
          const line=hits.find(f=>f.layer.id==='routes')?.properties.line;
          if (line) focusLine(line);
          else dismiss();
        });
      });
    }
    launch = () => {
      if (requested) return;
      requested = true;
      start().catch(() => { if (!signal.aborted) status = 'Map unavailable. Check WebGL and refresh.'; });
    };
    reduced.addEventListener('change',()=>{
      discrete = reduced.matches;
      updateDetails();
      refresh();
    },{signal});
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
    return () => { clearInterval(timer); clearTimeout(entrance); resize.disconnect(); observer.disconnect(); unsubscribe(); controller.abort(); map?.remove(); };
  });
</script>

<svelte:window onkeydown={e=>{
  if (e.key==='Escape' && detail) {e.preventDefault();dismiss();}
}}/>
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
      <svg class={["city",{intro}]} viewBox="0 0 740 670" preserveAspectRatio="xMidYMid slice" role="group" aria-label="Downtown LA transit map">
        <image href="/downtown.webp" width="740" height="670"/>
        {#each drawing as track}
          {#if intro}<path d={track.d} fill="none" stroke={track.color} stroke-width={6/drawingScale} opacity="0.2"/>{/if}
          <path class="rail-path" pathLength="1" d={track.d} fill="none" stroke="white" stroke-width={10/drawingScale}/>
        {/each}
        {#each drawing as track}
          <path class="rail-path" pathLength="1" d={track.d} fill="none" stroke={track.color} stroke-width={6/drawingScale}/>
        {/each}
        {#each localStops as stop}
          <circle cx={stop.x} cy={stop.y}
            r={stop.lines.length>2 ? 17 : 11}
            fill="white" stroke="#1c2025" stroke-width="4"
            role="button" tabindex="0" aria-label={stop.name}
            onclick={()=>inspectStop(stop)} onkeydown={e=>activate(e,()=>inspectStop(stop))}/>
          {#if stop.lines.length>2}<circle pointer-events="none" cx={stop.x} cy={stop.y} r="10" fill="none" stroke="#1c2025" stroke-width="2.5"/>{/if}
        {/each}
        {#each markers as v (v.id + ":" + drawingScale)}
          <g role="button" tabindex="0" aria-label={(v.rail ? 'Train ' : 'Bus ')+v.line}
            onclick={()=>inspectVehicle(v)} onkeydown={e=>activate(e,()=>inspectVehicle(v))}
            style={v.style}
            style:opacity={opacity(Date.now()-v.time)} data-line={v.line}>
            <title>{(v.rail ? 'Train ' : 'Bus ') + v.line}</title>
            <circle r={12/drawingScale} fill="transparent"/>
            <rect x={v.rail ? -12 : -7} y="-6" width={v.rail ? 24 : 14} height="12" rx={v.rail ? 6 : 3}
              transform={'scale('+1/drawingScale+')'}
              fill={v.color} stroke="white" stroke-width="2"/>
            <path d={v.direction===undefined ? 'M-2 0H2' : 'M-2 -3L2 0L-2 3'}
              transform={'scale('+1/drawingScale+') rotate('+(v.rail && v.direction===1 ? 180 : 0)+')'}
              fill="none" stroke="white" stroke-width="2" stroke-linejoin="round"/>
          </g>
        {/each}
      </svg>
      <a class="credit" href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
    {:else}
      <div role="status">{status}</div>
    {/if}
    <div class="map" bind:this={canvas}></div>
    {#if full}
      <button class="center-map" onclick={()=>centerMap()}>Downtown LA</button>
    {/if}
    {#if detail}
      <div class="map-detail" aria-live="polite">
        <button aria-label="Dismiss details" onclick={dismiss}>×</button>
        <strong>{detail.name}</strong>
        <span>{detail.description}</span>
        <small>{detail.level}</small>
      </div>
    {/if}
    <div class="gps">
      {full ? '' : 'Downtown LA · '}{!full && gps==='Live' && !markers.length ? 'GPS unavailable' : gps}
      {#if gps==='Live' && (full || markers.length) && !discrete}
        <span class="delay"> · {playbackDelay/1000}s delay</span>
      {/if}
      {#if full}
        <div class="stop-hint">{stopHint}</div>
      {:else}
        <div class="map-key" role="group" aria-label="Map legend">
          {#if gps !== 'Scheduled routes'}
            <span><i class="train-symbol"></i>Train</span>
            <span><i class="bus-symbol"></i>Bus</span>
          {/if}
          <span><i class="station-symbol"></i>Station</span>
        </div>
      {/if}
    </div>
    {#if !full}<button class="expand" onclick={() => expand()}><Maximize2 size={16}/> Open full map</button>{/if}
  </dialog>
</div>
