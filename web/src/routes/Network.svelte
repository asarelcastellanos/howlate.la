<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { goto } from '$app/navigation';
  import type { Map, GeoJSONSource, ExpressionSpecification } from 'maplibre-gl';
  import routes from '../routes.json';

  import type { Stop } from '../details';
  import type { StopHint } from '../mapStops';
  import type { VehiclePose } from '../vehicleModel';
  import City from './City.svelte';
  import RidePanel from './RidePanel.svelte';
  import BottomBar, { type LayerId, type LayerInfo } from './BottomBar.svelte';
  import type { Vehicle } from '../live';
  import type { RideView } from '../ridePanel';
  import type { VehicleNetwork } from '../network';
  import { firstPositions, hasLive, portalDemo } from '../positions';
  import busColors from '../busColors.json';
  import { ArrowLeft, ChevronDown, Compass, Maximize2, Minus, Plus, SlidersHorizontal, X } from '@lucide/svelte';

  // The map code and MapLibre download when the map first opens, never with the homepage.
  type Runtime = typeof import('../mapRuntime');
  let rt: Runtime;
  let runtime: Promise<Runtime> | undefined;
  let engine: Promise<typeof import('../mapEngine')> | undefined;
  // A failed download is forgotten, so a retry asks for the file again.
  const loadRuntime = () => runtime ??= import('../mapRuntime').then(
    loaded => rt = loaded,
    error => { runtime = undefined; throw error; },
  );
  const loadEngine = () => engine ??= import('../mapEngine').catch(error => { engine = undefined; throw error; });

  let { mobile = false, full = $bindable(false) }: { mobile?: boolean; full?: boolean } = $props();
  const downtown = {center:[-118.25,34.05] as [number,number],zoom:14,bearing:0,pitch:0};
  let stopHint = $state<StopHint>({text:''});
  let basemapNote = $state('');
  let detail = $state<ReturnType<Runtime['stopInfo']>>();
  let rideView = $state<RideView>();
  let ridePanel = $state<RidePanel>();
  let wholeLine = $state(false);
  let sheetExpanded = $state(false);
  let inspected = $state('');
  let following = $state('');
  let locating = $state(false);
  let locationWait = $state('');
  let locationError = $state('');
  let hasLocation = $state(false);
  let level=$state<import('../infrastructure').Level>('All levels');
  let view3d = $state(false);
  let atNetworkLimit = $state(false);
  let waitingForFix = $state(false);
  let signalNote = $state('');
  let tour = $state<{line:string,rail:boolean,color:string,text:string}>();
  let exploreButton=$state<HTMLButtonElement>();
  let layersButton=$state<HTMLButtonElement>();
  let bottomBar=$state<BottomBar>();
  let layersOpen=$state(false);
  let narrow=$state(false);
  let liveCounts=$state<Record<LayerId, number> | undefined>();
  let startExplore=()=>{};
  let shareMap=async()=>{};
  let manualLink=$state('');
  let linkField=$state<HTMLInputElement>();
  let notice=$state('');
  let noticeTimer=0;
  function notify(message:string) {
    clearTimeout(noticeTimer);
    notice=message;
    noticeTimer=window.setTimeout(()=>notice='',4000);
  }
  let followedRail = false;
  let chasing = $state(false);
  type Angle = 'Side' | 'Behind';
  let angle = $state<Angle>('Side');
  let switchAngle = (_angle:Angle) => {};
  let endChase = () => {};
  let bearing = $state(0);
  let locateUser = () => {};
  let toggle3d = () => {};
  let resetNorth = () => {};
  let zoomBy = (_delta: number) => {};
  let updateFollowHalo = () => {};
  let requestLocation = (_automatic: boolean) => {};
  let focusStopPoint = (_point: [number, number]) => {};
  let resumeFollow = () => {};
  let returnFocusToMap = () => {};
  let cancelRideLoad = () => {};
  let syncSheetPadding = (_height: number) => {};
  let locationRequest = 0;
  let openingMap = false;

  function dismiss() {
    const hadFocus = typeof document !== 'undefined' && !!document.activeElement?.closest('.map-detail');
    cancelRideLoad();
    endChase();
    inspected = '';
    following = '';
    signalNote = '';
    detail = undefined;
    rideView = undefined;
    wholeLine = false;
    sheetExpanded = false;
    updateFollowHalo();
    if (hadFocus && full && !closing) returnFocusToMap();
  }
  let sectionAt:ReturnType<Runtime['railSections']>|undefined;
  let openStop:Stop|undefined;
  function inspectStop(stop:Stop) {
    cancelRideLoad();
    endChase();
    inspected = '';
    following = '';
    signalNote = '';
    rideView = undefined;
    wholeLine = false;
    sheetExpanded = false;
    openStop = stop;
    detail = rt.stopInfo(stop,sectionAt);
    updateFollowHalo();
  }
  let discrete = $state(false);
  const clock = () => discrete ? Infinity : Date.now();
  const allRouteIds = routes.map(r => r.line);
  const railRouteIds = routes.filter(r => r.rail).map(r => r.line);
  const busRouteIds = routes.filter(r => !r.rail).map(r => r.line);
  const buswayIds = busRouteIds.filter(id => id === 'G' || id === 'J');
  const rapidIds = busRouteIds.filter(id => busColors.rapidLines.includes(id));
  const localIds = busRouteIds.filter(id => id !== 'G' && id !== 'J' && !busColors.rapidLines.includes(id));
  const layerGroups: { id: LayerId; label: string; singular: string; plural: string; lines: string[] }[] = [
    { id: 'rail', label: 'Rail', singular: 'train', plural: 'trains', lines: railRouteIds },
    { id: 'busways', label: 'Busways', singular: 'bus', plural: 'buses', lines: buswayIds },
    { id: 'rapid', label: 'Rapid', singular: 'bus', plural: 'buses', lines: rapidIds },
    { id: 'local', label: 'Local', singular: 'bus', plural: 'buses', lines: localIds },
  ];
  const validLines = new Set(allRouteIds);
  const routeLookup = new globalThis.Map(routes.map(r => [r.line, r]));

  let activeLines = $state<Set<string>>(new Set(allRouteIds));
  let filtersOpen = $state(false);
  let filterQuery = $state('');
  let closing = $state(false);
  let shell: HTMLDialogElement;
  let slot: HTMLDivElement;
  export function showPreview(reduced:boolean) {
    slot.scrollIntoView({behavior:reduced ? 'instant' : 'smooth', block:'center'});
    slot.querySelector<HTMLButtonElement>('.expand')?.focus({preventScroll:true});
  }
  let ready = $state(false);
  let requested = $state(false);
  let gps = $state('');
  let liveDown = $derived(gps === 'Live vehicle data unavailable');
  let failed = $state(false);
  let refresh = () => {};
  let launch = () => {};
  let startLive = () => {};
  let stopLive = () => {};
  let applyFilter = (_fit?: boolean) => {};
  let previous: HTMLElement | null;
  const duration = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420;

  let allEnabled = $derived(activeLines.size === allRouteIds.length);
  let railEnabledCount = $derived(railRouteIds.filter(id => activeLines.has(id)).length);
  let busEnabledCount = $derived(busRouteIds.filter(id => activeLines.has(id)).length);
  let layerItems = $derived<LayerInfo[]>(
    layerGroups.map(group => {
      const enabled = group.lines.filter(id => activeLines.has(id)).length;
      const state = enabled === 0 ? 'off' : enabled === group.lines.length ? 'on' : 'partial';
      return {
        ...group,
        enabled,
        state,
        count: liveCounts?.[group.id],
      };
    }),
  );
  let filteredRoutes = $derived.by(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return routes;
    return routes.filter(r =>
      r.line.toLowerCase().includes(q) ||
      r.description.toLowerCase().includes(q) ||
      (r.rail ? `${r.line} line`.toLowerCase().includes(q) : `bus ${r.line}`.toLowerCase().includes(q))
    );
  });
  let filterSummary = $derived.by(() => {
    if (allEnabled) return 'All routes';
    if (activeLines.size === 0) return 'No routes';
    if (activeLines.size === 1) {
      const only = [...activeLines][0];
      const r = routeLookup.get(only);
      return r?.rail ? `${only} Line` : `Line ${only}`;
    }
    if (railEnabledCount === railRouteIds.length && busEnabledCount === 0) return 'Rail only';
    if (busEnabledCount === busRouteIds.length && railEnabledCount === 0) return 'Bus only';
    return `${activeLines.size} of ${allRouteIds.length} routes`;
  });

  function setLines(next: Set<string>, fit = false) {
    activeLines = next;
    syncMapHash();
    applyFilter(fit);
  }

  function toggleLine(line: string) {
    const next = new Set(activeLines);
    if (next.has(line)) next.delete(line);
    else next.add(line);
    setLines(next);
  }

  function soloLine(line: string) {
    setLines(new Set([line]), true);
  }

  function toggleGroup(group: string[]) {
    const allOn = group.every(id => activeLines.has(id));
    const next = new Set(activeLines);
    for (const id of group) {
      if (allOn) next.delete(id);
      else next.add(id);
    }
    setLines(next);
  }

  function resetFilters() {
    filterQuery = '';
    setLines(new Set(allRouteIds));
  }

  function clearFilters() {
    setLines(new Set());
  }

  function closeLayers(returnFocus = false) {
    if (!layersOpen) return;
    layersOpen = false;
    if (returnFocus) tick().then(() => bottomBar?.focusLayersButton());
  }

  function toggleLayerGroup(id: LayerId) {
    const group = layerGroups.find(g => g.id === id);
    if (!group) return;
    const allOn = group.lines.every(line => activeLines.has(line));
    const next = new Set(activeLines);
    for (const line of group.lines) {
      if (allOn) next.delete(line);
      else next.add(line);
    }
    setLines(next);
  }

  function soloLayerGroup(id: LayerId) {
    const group = layerGroups.find(g => g.id === id);
    if (!group) return;
    setLines(new Set(group.lines));
  }

  function showAllLayers() {
    filterQuery = '';
    if (level !== 'All levels') {
      dismiss();
      level = 'All levels';
    }
    setLines(new Set(allRouteIds));
  }

  function setLevel(next: import('../infrastructure').Level) {
    if (level === next) return;
    dismiss();
    level = next;
    applyFilter(false);
  }

  function mapHash() {
    if (!full || closing) return '';
    if (allEnabled) return '#map';
    if (activeLines.size === 0) return '#map=none';
    if (activeLines.size <= 12) return '#map=' + [...activeLines].map(encodeURIComponent).join(',');
    const off = allRouteIds.filter(id => !activeLines.has(id));
    return off.length <= 12 ? '#map=!' + off.map(encodeURIComponent).join(',') : '#map';
  }

  // SvelteKit owns the history entry, so the address changes through its router.
  // Updates run in order, and each one reads the map as it is when its turn comes.
  let hashWork = Promise.resolve();
  function syncMapHash() {
    hashWork = hashWork.then(async () => {
      const hash = mapHash();
      const current = location.hash === '#map' || location.hash.startsWith('#map;') || location.hash.startsWith('#map=') ? location.hash : '';
      if (hash !== current) await goto(location.pathname + location.search + hash, {shallow:true, replace:true});
    }).catch(() => {
      // A newer navigation replaced this one. The next change writes the address again.
    });
  }

  function hashLines(raw: string) {
    try {
      return raw.split(',').map(decodeURIComponent);
    } catch {
      return []; // A damaged address opens the whole map.
    }
  }

  function readMapHash(): { open: boolean; lines: Set<string> } {
    if (typeof location === 'undefined') return { open: false, lines: new Set(allRouteIds) };
    const [hash]=location.hash.split(';');
    if (hash === '#map') return { open: true, lines: new Set(allRouteIds) };
    if (hash.startsWith('#map=')) {
      const raw = hash.slice(5);
      if (raw === 'none') return { open: true, lines: new Set() };
      if (raw.startsWith('!')) {
        const off = new Set(hashLines(raw.slice(1)));
        return { open: true, lines: new Set(allRouteIds.filter(id => !off.has(id))) };
      }
      const picked = hashLines(raw).filter(id => validLines.has(id));
      return { open: true, lines: picked.length ? new Set(picked) : new Set(allRouteIds) };
    }
    return { open: false, lines: new Set(allRouteIds) };
  }

  export async function expand(line = '', animate = true, preset?: Set<string>) {
    previous = animate ? (document.activeElement as HTMLElement) : null;
    const rect = animate ? slot.getBoundingClientRect() : null;
    activeLines = preset ? new Set(preset) : line ? new Set([line]) : new Set(allRouteIds);
    filtersOpen = false;
    layersOpen = false;
    filterQuery = '';
    dismiss();
    full = true;
    // A map restored from the address already matches it. The router is not ready that early.
    if (!preset) syncMapHash();
    shell.close();
    shell.showModal();
    launch();
    startLive();
    openingMap = true;
    await tick();
    const ms = animate ? duration() : 0;
    if (ms > 0 && rect && rect.width > 0 && rect.height > 0) {
      shell.animate(
        [
          {
            transformOrigin: 'top left',
            transform: `translate(${rect.x}px,${rect.y}px) scale(${rect.width/innerWidth},${rect.height/innerHeight})`,
            borderRadius: '16px',
            opacity: 0.9,
          },
          {
            transformOrigin: 'top left',
            transform: 'none',
            borderRadius: '0px',
            opacity: 1,
          },
        ],
        { duration: ms, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
    applyFilter(true);
    shell.querySelector<HTMLButtonElement>('.map-filter-toggle')?.focus();
  }

  async function close() {
    if (!full || closing) return;
    closing = true;
    manualLink='';
    notice='';
    openingMap = false;
    locationRequest++;
    locating = false;
    locationError = '';
    basemapNote = '';
    filtersOpen = false;
    layersOpen = false;
    filterQuery = '';
    dismiss();
    syncMapHash();
    const ms = duration();
    const rect = slot.getBoundingClientRect();
    if (ms > 0 && rect.width > 0 && rect.height > 0 && typeof shell.animate === 'function') {
      try {
        await shell.animate(
          [
            { transformOrigin: 'top left', transform: 'none', borderRadius: '0px', opacity: 1 },
            {
              transformOrigin: 'top left',
              transform: `translate(${rect.x}px,${rect.y}px) scale(${rect.width/innerWidth},${rect.height/innerHeight})`,
              borderRadius: '16px',
              opacity: 0.75,
            },
          ],
          { duration: Math.round(ms * 0.62), easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
        ).finished;
      } catch {
        // Ignore cancelled transition.
      }
    }
    full = false;
    activeLines = new Set(allRouteIds);
    stopLive();
    shell.close();
    shell.open = true;
    closing = false;
    syncMapHash();
    await tick();
    applyFilter(false);
    previous?.focus({preventScroll:true});
  }

  let canvas: HTMLDivElement;
  const loadingMap = 'Loading map and routes…';
  let status = $state(loadingMap);
  let retryMap = () => {};

  onMount(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    const mq = matchMedia('(max-width: 800px)');
    narrow = mq.matches;
    mq.addEventListener('change', () => { narrow = mq.matches; }, { signal });
    let map: Map | undefined;

    let tracksReady=false;
    let stopRefresh=()=>{};
    function routePaint(focus?:string) {
      if (!map) return;
      const bus:number|ExpressionSpecification=focus ? ['case',['==',['get','line'],focus],.8,.08] : 1;
      // Shared street segments have identical vertices and opaque paint.
      // They read as a single corridor, including when several lines are selected.
      map.setPaintProperty('routes','line-color',['case',['get','rail'],'#43474a',
        allEnabled && !focus ? '#df9566' : ['get','color']]);
      map.setPaintProperty('routes','line-opacity',['case',['get','rail'],tracksReady?0:1,bus]);
      map.setPaintProperty('street-halo','line-opacity',focus ? .12 : .86);
    }
    let fleet:Vehicle[] = [];
    let routePaths:Promise<VehicleNetwork>;
    let timetables:ReturnType<Runtime['createTimetableLoader']>|undefined;
    let rideRequest = 0;
    let rideLoading = false;
    cancelRideLoad = () => {
      rideRequest++;
      rideLoading = false;
    };
    returnFocusToMap = () => {
      map?.getCanvas().focus({preventScroll:true});
    };
    let sheetPad = 0;
    syncSheetPadding = (height: number) => {
      if (!map || !ready) { sheetPad = 0; return; }
      const mobileSheet = height > 0 && canvas.clientWidth <= 800;
      const nextPad = mobileSheet ? Math.min(Math.round(height + 12), Math.floor(canvas.clientHeight * 0.6)) : 0;
      if (nextPad === sheetPad) return;
      sheetPad = nextPad;
      map.setPadding({ top: mobileSheet ? 56 : 0, right: 0, bottom: nextPad, left: 0 });
      if (following && !chasing && !map.isMoving()) {
        const vehicle = fleet.find(v => v.id === following);
        if (vehicle) {
          const [x, y] = rt.position(vehicle.motion, clock());
          map.jumpTo({ center: [x, y] });
        }
      }
    };
    focusStopPoint = (point:[number,number]) => {
      if (!map || !ready) return;
      endChase();
      following = '';
      updateFollowHalo();
      recenterOn(point, Math.max(map.getZoom(), 16));
    };
    resumeFollow = () => {
      const vehicle = fleet.find(v => v.id === inspected);
      if (vehicle) followVehicle(vehicle);
    };
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    discrete = reduced.matches;
    let visibleFleet:Vehicle[] = [];
    let unsubscribeLive = () => {};
    let userCoords: [number, number] | null = null;

    // GTFS trip IDs can repeat on another service day.
    const tripWindow=4*60*60*1000;
    let shared:ReturnType<Runtime['readView']>;
    function restoreTrip() {
      if (!shared?.follow || !ready || openingMap || !map) return;
      const {line,trip,time}=shared.follow;
      if (!fleet.length && !liveDown && hasLive && Date.now()-time<tripWindow) return;
      const vehicle=fleet.find(v=>v.line===line && v.trip===trip && Math.abs(v.time-time)<tripWindow);
      const behind=shared.behind;
      shared=undefined;
      if (!vehicle) return notify('This trip has finished or stopped reporting.');
      followVehicle(vehicle,true);
      if (chasing) angle=behind?'Behind':'Side';
    }

    shareMap=async()=>{
      if (!map || !ready) return;
      manualLink='';
      const vehicle=fleet.find(v=>v.id===following);
      const center=map.getCenter();
      // A location request may have put the camera directly on the rider.
      const distance=userCoords ? center.distanceTo(originFor(userCoords).toLngLat()) : Infinity;
      const hash=rt.shareHash(activeLines,allRouteIds,{
        center: [center.lng,center.lat],
        zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing(),level,
        follow:vehicle?.trip ? {trip:vehicle.trip,line:vehicle.line,time:vehicle.time} : undefined,
        behind:chasing && angle==='Behind',
      },distance);
      const url=location.origin+location.pathname+hash;
      const result=await rt.sendLink(url);
      if (!full || result==='cancelled') return;
      if (result==='manual') {
        manualLink=url;
        await tick();
        linkField?.select();
      } else if (vehicle && !hash.includes(';t=')) notify('Shared the view. This vehicle has no trip ID.');
      else if (result==='copied') notify('Link copied');
    };

    let recentering = false;
    let followTimer = 0;
    let originFor: (point:[number,number])=>VehiclePose['origin'];
    let returnView = {zoom:15,pitch:56,bearing:0};
    const easeCamera = (t:number) => t*t*(3-2*t);
    let cameraFrame = false;
    let lastSettled = 0;
    function followZoom(rail:boolean) {
      return Math.min(20.55,Math.log2(Math.min(canvas.clientWidth*.66,canvas.clientHeight*.49)*33200000/(512*(rail ? (angle==="Side"?32:18) : 12))));
    }

    // Locate the portal along each carriage, in mesh-local metres.
    function tunnelMask(line:string,point:number[],heading:number,scale:number):[number,number] {
      const rad=heading*Math.PI/180;
      const inside=(d:number)=>!!sectionAt?.(line,[point[0]+d*scale*Math.sin(rad)/92300,
        point[1]+d*scale*Math.cos(rad)/110930])?.tunnel;
      const back=inside(-9),front=inside(9);
      if (back===front) return [0,back?1:-1];
      let lo=-9,hi=9;
      for(let i=0;i<7;i++) {
        const mid=(lo+hi)/2;
        if (inside(mid)===back) lo=mid; else hi=mid;
      }
      const sign=front?1:-1;
      return [sign,-sign*(lo+hi)/2];
    }

    function vehicleAlpha(age:number) {
      return rt.opacity(age)*(age>=rt.playbackDelay && age<45000 ? .72 : 1);
    }

    function pose(vehicle:Vehicle, now:number, age:number,x:number,y:number):VehiclePose {
      const course = rt.heading(vehicle.motion,now);
      const scale=rt.modelScale(map!.getZoom(),vehicle.rail);
      return {id:vehicle.id,selected:vehicle.id===following,zoom:map!.getZoom(),scale,origin:originFor([x,y]),heading:course,line:vehicle.line,
        rail:vehicle.rail ? vehicle.color : undefined,
        reduced:reduced.matches,
        distance:reduced.matches ? 0 : rt.offset(vehicle.motion,now),
        cars:vehicle.rail ? rt.trainCars(vehicle.motion,now,scale).map(c=>({origin:originFor(c.point),heading:c.heading,mask:tunnelMask(vehicle.line,c.point,c.heading,scale)})) : undefined,
        alpha:vehicleAlpha(age)};
    }

    function cameraTarget(vehicle:Vehicle, now:number) {
      const [x,y]=rt.position(vehicle.motion,now);
      // Looking along a longer stretch than the vehicle softens sharp bends.
      const course=rt.heading(vehicle.motion,now,vehicle.rail ? 30 : 17);
      const bearing = course - (angle==='Side' ? 90 : 0);
      const rad = bearing*Math.PI/180;
      const ahead = vehicle.rail ? (angle==="Side"?3:0) : angle==='Side' ? 2 : 5;
      const center:[number,number] = [x+ahead*Math.sin(rad)/92300,y+ahead*Math.cos(rad)/110930];
      return {center,bearing};
    }

    function moveToVehicle(vehicle:Vehicle, entering:boolean) {
      if (!map) return;
      const now=clock();
      const ms=reduced.matches ? 0 : entering ? 500 : 420;
      // Aim at the end of the transition on the buffered GPS path. Motion
      // clamps to the last known position when that buffer runs out.
      const target=cameraTarget(vehicle,now+ms);
      map.easeTo({...target,pitch:angle==='Side'?56:62,zoom:followZoom(vehicle.rail),
        duration:ms,easing:easeCamera});
      kickAnimation();
    }

    switchAngle = next => {
      const vehicle = fleet.find(v=>v.id===following);
      if (!map || !vehicle || !chasing || angle===next) return;
      angle=next;
      moveToVehicle(vehicle,false);
    };

    let pickModel:((x:number,y:number)=>string|undefined)|undefined;
    let modelBounds:(()=>globalThis.Map<string,import('../trainLabels').VehicleFootprint>)|undefined;
    let models=false;
    let meshLoad:Promise<void>|undefined;
    function onLevel(v:Vehicle,now:number,includeFollow=true) {
      if (level==='All levels' || (includeFollow && v.id===following)) return true;
      const underground=v.rail && !!sectionAt?.(v.line,rt.position(v.motion,now))?.tunnel;
      return underground===(level==='Underground');
    }

    let stopTour:(()=>void)|undefined;
    let ignoreClick=false;
    function exitExplore(event?:Event) {
      if (!stopTour) return;
      if (event?.type==='pointerdown') ignoreClick=true;
      event?.preventDefault();
      event?.stopImmediatePropagation();
      stopTour();
      stopTour=undefined;
      tour=undefined;
      notice='';
      view3d=!!map && map.getPitch()>8;
      syncBuildingsVisibility(view3d);
      map?.triggerRepaint();
      tick().then(()=>exploreButton?.focus({preventScroll:true}));
    }
    window.addEventListener('pointerdown',()=>ignoreClick=false,{capture:true,signal});
    window.addEventListener('click',event=>{
      if (ignoreClick && event.detail) {
        ignoreClick=false;
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    },{capture:true,signal});
    for (const name of ['pointerdown','wheel','keydown','touchstart']) {
      window.addEventListener(name,exitExplore,{capture:true,passive:false,signal});
    }
    startExplore=()=>{
      if (!map || !ready || stopTour) return;
      shared=undefined;
      stopTour=rt.explore(map,()=>fleet,v=>v.reported!==false && activeLines.has(v.line) && onLevel(v,clock(),false),
        ()=>reduced.matches || lowPower, value=>{
          if (!tour) {
            layersOpen = false;
            dismiss();
            manualLink='';
            locationRequest++;
            locating=false;
            view3d=true;
            tour=value;
            syncBuildingsVisibility(true);
            notify('Tap or press any key to exit Explore');
            map?.getCanvas().focus({preventScroll:true});
          }
          tour=value;
        },()=>{
          exitExplore();
          notify('No moving vehicles on these lines right now. Try again shortly.');
        });
    };

    function syncModels() {
      const view=map;
      if (!view) return;
      const tilted=view.getPitch()>8;
      if (tilted && !pickModel) {
        meshLoad ??= import('../vehicleModel').then(({vehicleLayer})=>{
          if (signal.aborted || view!==map) return;
          const {layer,pick,bounds}=vehicleLayer(()=>{
            if (!models || !full) return [];
            const now=Date.now(), sample=reduced.matches?Infinity:now;
            const bounds=view.getBounds();
            const margin=20*rt.modelScale(view.getZoom(),true);
            const west=bounds.getWest()-margin/92300,east=bounds.getEast()+margin/92300;
            const south=bounds.getSouth()-margin/110930,north=bounds.getNorth()+margin/110930;
            const result:VehiclePose[]=[];
            for (const v of fleet) {
              if (!activeLines.has(v.line) || now-v.time>=60000) continue;
              const [x,y]=rt.position(v.motion,sample);
              if (x<west || x>east || y<south || y>north) continue;
              if (onLevel(v,sample)) result.push(pose(v,sample,now-v.time,x,y));
            }
            return result;
          });
          view.addLayer(layer);
          pickModel=pick;
          modelBounds=bounds;
          syncModels();
        }).catch(()=>{ meshLoad=undefined; });
        return;
      }
      if (models===tilted) return;
      models=tilted;
      canvas.dataset.vehicles=String(models?0:sent.length);
      // Keep symbol placement warm for the first overhead frame.
      view.setPaintProperty('vehicles','icon-opacity',models?0:['get','alpha']);
      view.setPaintProperty('vehicles-halo','icon-opacity',models?0:1);
    }

    function beginChase(vehicle:Vehicle) {
      if (!map || !ready) return;
      if (!chasing) {
        returnView={zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing()};
        angle = 'Side';
      }
      selected = vehicle;
      chasing = true;
      clearTimeout(followTimer);
      recentering = false;
      map.stop();
      routePaint(vehicle.line);
      syncBuildingsVisibility(true);
      moveToVehicle(vehicle,true);
    }

    endChase = () => {
      if (!map || !chasing) return;
      const [x,y]=selected ? rt.position(selected.motion,clock()) : map.getCenter().toArray();
      selected=undefined;
      chasing=false;
      map.stop();
      routePaint();
      syncBuildingsVisibility(view3d);
      if (full && !closing) {
        const ms = duration();
        recentering = ms > 0;
        clearTimeout(followTimer);
        if (ms > 0) followTimer = window.setTimeout(() => { recentering = false; }, ms + 60);
        map.easeTo({center:[x,y],zoom:returnView.zoom,
          pitch:view3d ? returnView.pitch || 56 : 0,bearing:view3d ? returnView.bearing : 0,
          easing:easeCamera,duration:ms});
      }
    };
    const connection = (navigator as Navigator & {connection?:{saveData:boolean;effectiveType:string}}).connection;
    const lowPower = Boolean(connection?.saveData || connection?.effectiveType?.includes('2g'));
    let rafId = 0;
    let lastFrame = 0;
    let lastMarkers = 0;
    // The markers last sent to the map, with x, y, heading and opacity for each.
    let sent:Vehicle[] = [];
    let sentValues = new Float64Array(0);
    let selected:Vehicle|undefined;
    let lastDetailCheck = 0;
    let liveTimer = 0;
    let liveSession = 0;

    function frameInterval() {
      if (lowPower) return 50;
      // The followed vehicle and its camera move every frame.
      if (chasing) return 0;
      // A marker never needs to move less than half a pixel. At 30 m/s that allows
      // 66 ms between redraws at zoom 14 and every frame from zoom 16.
      const metersPerPixel = 78271.5*Math.cos(map!.getCenter().lat*Math.PI/180)/2**map!.getZoom();
      const halfPixel = Math.min(100,metersPerPixel*500/30);
      const crowd = visibleFleet.length > 250 ? 80 : visibleFleet.length > 80 ? 33 : 0;
      return Math.max(halfPixel < 17 ? 0 : halfPixel,crowd,view3d ? 32 : 0);
    }

    function kickAnimation() {
      if (!rafId && full && ready && !document.hidden && !signal.aborted) {
        rafId = requestAnimationFrame(tickFrame);
      }
    }

    function moving(now:number) {
      return visibleFleet.some(v=>{
        const age=now-v.time;
        return ((age>=45000 && age<60000) || (!reduced.matches && rt.playing(v.motion,now))) &&
          onLevel(v,reduced.matches ? Infinity : now);
      });
    }

    function tickFrame(ts: number) {
      rafId = 0;
      if (signal.aborted || document.hidden || !full || !ready) return;
      const now = Date.now();
      if (inspected && !discrete && ts - lastDetailCheck >= 500) {
        lastDetailCheck = ts;
        updateDetails();
      }
      const active = moving(now);
      if (active || following) {
        const gap = frameInterval();
        if (!gap || ts - lastFrame >= gap) {
          lastFrame = ts;
          drawVehicles();
        }
        if (active) rafId = requestAnimationFrame(tickFrame);
      }
    }

    function updateUserDot() {
      if (!ready || !map || !userCoords) return;
      map.getSource<GeoJSONSource>('user-location')?.setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: userCoords }, properties: {} }],
      });
    }

    function flyToUser() {
      if (!map || !ready || !userCoords || !full) return;
      map.flyTo({ center: userCoords, zoom: 14.5, duration: duration() ? 500 : 0,easing:easeCamera });
    }

    // How long an unanswered permission prompt keeps the search going.
    const promptPatience = 15000;
    let promptTimer = 0;
    requestLocation = (automatic: boolean) => {
      const request = ++locationRequest;
      clearTimeout(promptTimer);
      locationError = '';
      if (!navigator.geolocation) {
        locationError = 'Your location is unavailable in this browser.';
        return;
      }
      locating = true;
      locationWait = 'Finding your location…';
      let settled = false;
      const current = () => request === locationRequest && !signal.aborted && full;
      const permission = () => navigator.permissions?.query({name:'geolocation'}).catch(()=>undefined);
      // The browser's 8 second limit starts once permission is given. A prompt left open, or closed
      // in a browser that reports nothing, would otherwise leave this search running for good.
      promptTimer = window.setTimeout(()=>{
        if (!current() || settled) return;
        locating = false;
        locationError = 'Still waiting for location access. Answer your browser’s prompt, or tap My location to ask again.';
      },promptPatience);
      permission()?.then(status=>{
        if (!status || !current() || settled) return;
        // Permission is already decided, so the browser's own limit applies.
        if (status.state !== 'prompt') return clearTimeout(promptTimer);
        // An unanswered permission prompt is the browser's wait, not a search.
        locationWait = 'Allow location access to find you…';
        status.addEventListener('change',()=>{
          if (!current() || settled) return;
          clearTimeout(promptTimer);
          // The answer can come after the wait was given up. Allowing access resumes the search.
          if (status.state !== 'granted') return;
          locating = true;
          locationError = '';
          locationWait = 'Finding your location…';
        },{once:true,signal});
      });
      navigator.geolocation.getCurrentPosition(
        pos => {
          if (!current()) return;
          settled = true;
          clearTimeout(promptTimer);
          locating = false;
          locationError = '';
          userCoords = [pos.coords.longitude, pos.coords.latitude];
          hasLocation = true;
          updateUserDot();
          if (!following && (!automatic || allEnabled)) flyToUser();
        },
        async error => {
          if (!current()) return;
          settled = true;
          clearTimeout(promptTimer);
          locating = false;
          if (error.code !== 1) {
            locationError = error.code === 3 ? 'Finding your location took too long. Tap My location to try again.'
              : 'Your location is unavailable right now.';
            return;
          }
          // A prompt that was closed without an answer is not a block. The browser asks again next time.
          const status = await permission();
          if (!current()) return;
          locationError = status?.state === 'prompt' ? 'Location access was not allowed. Tap My location to ask again.'
            : 'Location access is blocked. Allow it in your browser settings.';
        },
        { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
      );
    };

    locateUser = () => {
      dismiss();
      if (userCoords && ready) flyToUser();
      requestLocation(false);
    };

    zoomBy = (delta: number) => {
      if (!map || !ready) return;
      if (delta > 0) map.zoomIn({ duration: duration() * 0.5 });
      else map.zoomOut({ duration: duration() * 0.5 });
    };

    function syncBuildingsVisibility(show: boolean) {
      if (!map || !ready || !map.getLayer('buildings-3d')) return;
      // Keep the surrounding blocks in view without screening the vehicle.
      map.setLayoutProperty('vehicles','icon-size',rt.vehicleSize(show));
      map.setLayoutProperty('vehicles-halo','icon-size',rt.vehicleSize(show,true));
      map.setPaintProperty('buildings-3d','fill-extrusion-opacity-transition',
        {duration:reduced.matches ? 0 : 240});
      map.setPaintProperty('buildings-3d','fill-extrusion-opacity',show ? chasing || tour ? .18 : .58 : 0);
    }

    toggle3d = () => {
      const next = !view3d;
      view3d = next;
      if (!map || !ready) return;
      syncBuildingsVisibility(next);
      const vehicle = fleet.find(v=>v.id===following);
      if (next && vehicle) return beginChase(vehicle);
      if (!next && chasing) return endChase();
      const ms = duration();
      if (next) {
        map.easeTo({
          pitch: 56,
          bearing: Math.abs(map.getBearing()) < 2 ? -18 : map.getBearing(),
          zoom: Math.max(map.getZoom(), 15),
          duration: ms ? 500 : 0, easing:easeCamera,
        });
      } else {
        map.easeTo({
          pitch: 0,
          bearing: 0,
          duration: ms, easing:easeCamera,
        });
      }
    };

    resetNorth = () => {
      if (!map || !ready) return;
      if (chasing) return dismiss();
      map.easeTo({ bearing: 0, duration: duration(),easing:easeCamera });
    };

    updateFollowHalo = () => {
      if (!map || !ready) return;
      map.setFilter('vehicles-halo', ['==', ['get', 'id'], following]);
    };

    function recenterOn(target: [number, number], zoom?: number) {
      if (!map || !ready) return;
      clearTimeout(followTimer);
      const ms = duration();
      if (ms === 0) {
        map.jumpTo(zoom === undefined ? { center: target } : { center: target, zoom });
        recentering = false;
        return;
      }
      recentering = true;
      map.easeTo({
        center: target, easing:easeCamera,
        ...(zoom === undefined ? {} : { zoom }),
        duration: ms,
      });
      followTimer = window.setTimeout(() => { recentering = false; }, ms + 60);
    }

    function followVehicle(v: Vehicle, restore=false) {
      if (narrow) layersOpen = false;
      const isNew = inspected !== v.id;
      inspected = v.id;
      following = v.id;
      followedRail = v.rail;
      signalNote = '';
      if (isNew) {
        wholeLine = false;
        sheetExpanded = false;
      }
      waitingForFix = Date.now()-v.time>=rt.playbackDelay;
      const info = rt.vehicleInfo(v, clock(), sectionAt);
      detail = info;
      timetables ??= rt.createTimetableLoader();
      const req = ++rideRequest;
      const cached = v.trip ? timetables.cached(v.line) : undefined;
      rideLoading = Boolean(v.trip && !cached);
      rideView = rt.buildRideView(v, info, cached, rideLoading, Date.now());
      if (rideLoading) {
        timetables.load(v.line, signal).then(table => {
          if (req !== rideRequest || inspected !== v.id || signal.aborted) return;
          rideLoading = false;
          const current = fleet.find(item => item.id === v.id) ?? v;
          const latest = rt.vehicleInfo(current, clock(), sectionAt);
          detail = latest;
          rideView = rt.buildRideView(current, latest, table, false, Date.now());
        });
      }
      if (!restore) tick().then(() => ridePanel?.focusPanel());
      updateFollowHalo();
      if (map && ready) {
        if (restore) {
          if (view3d) {
            returnView={zoom:map.getZoom(),pitch:map.getPitch(),bearing:map.getBearing()};
            selected=v;
            chasing=true;
            routePaint(v.line);
            syncBuildingsVisibility(true);
          }
          return kickAnimation();
        }
        if (view3d) return beginChase(v);
        const [x, y] = rt.position(v.motion, clock());
        recenterOn([x, y], Math.max(map.getZoom(), 14));
      }
      kickAnimation();
    }

    function selectVehicles() {
      if (!map || !full || cameraFrame) return;
      const bounds = map.getBounds();
      const now = clock();
      visibleFleet = fleet.filter(v=>{
        if (!activeLines.has(v.line)) return false;
        if (v.id === following) return true;
        const [x,y] = rt.position(v.motion,now);
        return bounds.contains([x,y]) || bounds.contains([v.point[0],v.point[1]]);
      });
      drawVehicles(true);
      kickAnimation();
    }

    function drawVehicles(refreshMarkers=false) {
      if (!ready || !full || document.hidden || !map) return;
      const now = Date.now();
      const sampleAt = reduced.matches ? Infinity : now;
      if (models) map.triggerRepaint();
      if (refreshMarkers || !models || now-lastMarkers >= (lowPower ? 125 : 100)) {
        const markers=visibleFleet.filter(v=>onLevel(v,sampleAt));
        lastMarkers=now;
        const values=new Float64Array(markers.length*4);
        markers.forEach((v,i)=>{
          const [x,y]=rt.position(v.motion,sampleAt);
          const age=now-v.time;
          // Gently dim vehicles whose latest Metro GPS report is over 30s old so paused markers look delayed, not frozen.
          values.set([x,y,rt.heading(v.motion,sampleAt),vehicleAlpha(age)],i*4);
        });
        // Rebuilding the source makes MapLibre tile and place every marker again.
        // Skip it when no marker moved, turned, faded, joined or left.
        const changed=sentValues.length!==values.length || markers.length!==sent.length || markers.some((v,i)=>v!==sent[i]) || values.some((value,i)=>value!==sentValues[i]);
        if (changed) {
          sent=markers;
          sentValues=values;
          canvas.dataset.vehicles=String(models?0:markers.length);
          map.getSource<GeoJSONSource>('vehicles')?.setData({
            type:'FeatureCollection', features:markers.map((v,i)=>({
              type:'Feature',geometry:{type:'Point',coordinates:[values[i*4],values[i*4+1]]},
              properties:{
                color:v.color,
                alpha:values[i*4+3],
                id:v.id,
                rail:v.rail,
                icon:rt.vehicleIconName(v.line,v.rail),
                heading:values[i*4+2],
              }}))
          });
        }
      }
      followFrame(sampleAt,now);
    }

    // Keeps the followed vehicle centered. The tilted view also turns with it.
    function followFrame(sampleAt:number,now:number) {
      if (!map || recentering || map.isMoving()) return;
      const vehicle=chasing ? selected : fleet.find(v=>v.id===following);
      if (!vehicle) return;
      const [x,y]=rt.position(vehicle.motion,sampleAt);
      let center:[number,number]=[x,y];
      let turn=0;
      if (chasing) {
        const target=cameraTarget(vehicle,sampleAt);
        center=target.center;
        turn=((target.bearing-map.getBearing()+540)%360)-180;
      } else {
        // Glide back after a drag, a zoom or a long gap between reports.
        const from=map.project(map.getCenter()),to=map.project(center);
        if (Math.hypot(to.x-from.x,to.y-from.y)>24) return recenterOn(center);
      }
      if (map.getCenter().distanceTo(originFor(center).toLngLat())<=0.015 && Math.abs(turn)<=0.05) return;
      // Stops and the vehicles in view are chosen again about once a second, not on every frame.
      const settle=now-lastSettled>=1000;
      if (settle) lastSettled=now;
      cameraFrame=!settle;
      try {
        map.jumpTo({center,bearing:map.getBearing()+turn},settle ? undefined : {chase:true});
      } finally {
        cameraFrame=false;
      }
    }

    function updateDetails() {
      if (!inspected) return;
      const vehicle = fleet.find(v=>v.id===inspected);
      if (!vehicle) {
        if (following && detail) {
          endChase();
          following = '';
          inspected = '';
          waitingForFix = false;
          signalNote = followedRail
            ? 'Signal lost · Train may be underground or out of GPS range'
            : 'Signal lost · No GPS update from Metro for over a minute';
          updateFollowHalo();
          return;
        }
        return dismiss();
      }
      const ageSec = Math.max(0, Math.round((Date.now() - vehicle.time) / 1000));
      waitingForFix = Date.now()-vehicle.time>=rt.playbackDelay;
      signalNote = waitingForFix ? `Last GPS ${ageSec}s ago · Waiting for Metro` : '';
      const next = rt.vehicleInfo(vehicle,clock(),sectionAt);
      if (next.description!==detail?.description || next.level!==detail.level) detail = next;
      const table = vehicle.trip ? timetables?.cached(vehicle.line) : undefined;
      rideView = rt.buildRideView(vehicle, next, table, rideLoading, Date.now());
    }
    // Wakes the frame loop when a vehicle is due to move. It runs only while the map is open.
    function wake() {
      if (document.hidden || !full) return;
      const now = Date.now();
      if (inspected) updateDetails();
      if (following || moving(now)) {
        kickAnimation();
      }
    }
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) kickAnimation();
    }, { signal });
    refresh = () => {
      if (full && ready) selectVehicles();
    };
    function clearMarkers() {
      sent = [];
      sentValues = new Float64Array(0);
      delete canvas.dataset.vehicles;
      map?.getSource<GeoJSONSource>('vehicles')?.setData({type:'FeatureCollection',features:[]});
    }
    startLive = () => {
      stopLive();
      gps = hasLive ? 'Loading live vehicles…' : 'Scheduled routes';
      const session = liveSession;
      liveTimer = window.setInterval(wake,1000);
      // Positions are asked for at once, so they download beside the map code instead of after it.
      const early = new AbortController();
      const opening = hasLive && !document.hidden ? firstPositions(early.signal) : undefined;
      // A failed request is reported by whoever awaits it. Nobody does if the map code fails to load.
      opening?.catch(()=>{});
      unsubscribeLive = () => early.abort();
      loadRuntime().then(({subscribe})=>{
        if (session !== liveSession || signal.aborted) return;
        const end = subscribe(()=>full,(values,label)=>{
          fleet = values;
          if (label === 'Live' || values.length > 0) {
            const counts: Record<LayerId, number> = { rail: 0, busways: 0, rapid: 0, local: 0 };
            for (const v of values) {
              if (v.rail) counts.rail++;
              else if (v.line === 'G' || v.line === 'J') counts.busways++;
              else if (busColors.rapidLines.includes(v.line)) counts.rapid++;
              else counts.local++;
            }
            liveCounts = counts;
          } else {
            liveCounts = undefined;
          }
          if (chasing) selected=fleet.find(v=>v.id===following);
          updateDetails();
          gps = portalDemo ? 'Sample train · Little Tokyo' : label;
          restoreTrip();
          refresh();
        },routePaths,opening);
        unsubscribeLive = () => { early.abort(); end(); };
      },()=>{
        if (session === liveSession) {
          clearInterval(liveTimer);
          if (hasLive) gps = 'Live vehicle data unavailable';
        }
      });
    };
    stopLive = () => {
      exitExplore();
      shared=undefined;
      liveSession++;
      clearInterval(liveTimer);
      cancelAnimationFrame(rafId);
      rafId = 0;
      unsubscribeLive();
      unsubscribeLive = () => {};
      fleet = [];
      visibleFleet = [];
      liveCounts = undefined;
      gps = '';
      clearMarkers();
    };
    shell.open = true;
    async function fetchJson(path:string) {
      // Long enough for a slow phone connection. A request that hangs past it fails, so Retry can ask again.
      const response = await fetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
      if (!response.ok) throw new Error(path+' unavailable');
      return response.json();
    }
    // A script download cannot be cancelled. Past this limit the map reports the failure instead of waiting.
    function within<T>(work:Promise<T>, ms:number) {
      return new Promise<T>((resolve,reject)=>{
        const timer = setTimeout(()=>reject(new Error('Timed out')),ms);
        work.then(resolve,reject).finally(()=>clearTimeout(timer));
      });
    }
    async function start(routesLoaded:(paths:VehicleNetwork)=>void) {
      const [lib, runtime, packed, style, alignment] = await Promise.all([
        within(loadEngine(),20000),
        within(loadRuntime(),20000),
        fetchJson('/network.json'),
        fetchJson('/map-style.json'),
        fetchJson('/aligned-network.json').catch(()=>undefined),
      ]);
      if (signal.aborted) return;
      const {data,paths,scheduled} = runtime.mapNetwork(packed,alignment);
      const service = new lib.LngLatBounds();
      for (const feature of data.features) {
        for (const path of feature.geometry.coordinates) for (const point of path) service.extend(point);
      }
      routesLoaded({paths,scheduled});

      // The route layer owns transit rails. Preserve unrelated freight railways.
      style.layers=style.layers.filter((layer:{id:string})=>!layer.id.startsWith('railway_transit'));
      style.sources = {
        ...style.sources,
        metro: {type:'geojson',data,maxzoom:20,tolerance:0},
        'user-location': {type:'geojson',data:{type:'FeatureCollection',features:[]}},
        vehicles: {type:'geojson',maxzoom:20,data:{type:'FeatureCollection',features:[]}},
      };

      const routesLayer = {
        id:'routes',type:'line',source:'metro',
        layout:{'line-join':'round','line-cap':'round','line-sort-key':['case',['get','rail'],1,0]},
        paint:{'line-color':['case',['get','rail'],'#43474a',['get','color']],'line-width':['case',['get','rail'],4,1.5],
          'line-opacity':['case',['get','rail'],1,0.55]},
      };
      const streetHalo = {
        id:'street-halo',type:'line',source:'metro',
        layout:{'line-join':'round','line-cap':'round'},
        filter:['==',['get','rail'],false],
        paint:{'line-color':'#fff','line-width':['interpolate',['linear'],['zoom'],11,1,14,4,18,7,21,10]},
      };
      const buildings3dLayer = {
        id:'buildings-3d',type:'fill-extrusion',source:'openmaptiles','source-layer':'building',
        minzoom:14,
        filter:['!=',['get','hide_3d'],true],
        paint:{
          'fill-extrusion-color':['interpolate',['linear'],['coalesce',['get','render_height'],10],0,'#eef1f1',40,'#e2e8ea',120,'#d7e0e4'],
          'fill-extrusion-height':['interpolate',['linear'],['zoom'],14,0,14.6,['coalesce',['get','render_height'],12]],
          'fill-extrusion-base':['interpolate',['linear'],['zoom'],14,0,14.6,['coalesce',['get','render_min_height'],0]],
          'fill-extrusion-opacity':0,
        },
      };
      const labelIndex = style.layers.findIndex((l: {type?:string}) => l.type === 'symbol');
      const insertAt = labelIndex >= 0 ? labelIndex : style.layers.length;
      style.layers.splice(insertAt, 0, streetHalo, routesLayer, buildings3dLayer);
      style.layers.push(
        {id:'user-halo',source:'user-location',type:'circle',paint:{
          'circle-color':'#1a73e8','circle-opacity':0.18,'circle-radius':18}},
        {id:'user-dot',source:'user-location',type:'circle',paint:{
          'circle-color':'#1a73e8','circle-stroke-color':'#ffffff','circle-stroke-width':2.5,'circle-radius':6.5}},
        {id:'vehicles-halo',source:'vehicles',type:'symbol',paint:{'icon-opacity-transition':{duration:0,delay:0}},filter:['==',['get','id'],''],layout:{
          'icon-image':['concat','halo-',['get','icon']],
          'icon-allow-overlap':true,'icon-ignore-placement':true,
          'icon-rotation-alignment':'map','icon-pitch-alignment':'map',
          'icon-rotate':['coalesce',['get','heading'],0],
          'icon-size':runtime.vehicleSize(view3d,true)}},
        {id:'vehicles',source:'vehicles',type:'symbol',layout:{
          'icon-image':['get','icon'],
          'icon-allow-overlap':true,
          'icon-ignore-placement':true,
          'icon-rotation-alignment':'map',
          'icon-pitch-alignment':'map',
          'icon-rotate':['coalesce',['get','heading'],0],
          'icon-size':runtime.vehicleSize(view3d)},
          paint:{'icon-opacity-transition':{duration:0,delay:0},'icon-opacity':['get','alpha']}},
      );

      const view = map = new lib.Map({
        container: canvas, ...downtown, attributionControl:false, renderWorldCopies:false, maxZoom: 21, maxPitch: 65,
        pixelRatio: Math.min(devicePixelRatio, lowPower ? 1.5 : 2),
        canvasContextAttributes: { antialias: true },
        scrollZoom:false, dragPan:false, dragRotate:false, touchZoomRotate:false, touchPitch:false, doubleClickZoom:false, keyboard:false,
        style,
      });
      view.addControl(new lib.AttributionControl({compact:false}),'bottom-left');
      originFor = point=>lib.MercatorCoordinate.fromLngLat(point);
      function limitZoom() {
        if (!full || !canvas.clientWidth || !canvas.clientHeight) return;
        const fit=view.cameraForBounds(service,{padding:48,bearing:0});
        if (fit?.zoom===undefined) return;
        const nw=lib.MercatorCoordinate.fromLngLat(service.getNorthWest());
        const se=lib.MercatorCoordinate.fromLngLat(service.getSouthEast());
        const midX=(nw.x+se.x)/2, midY=(nw.y+se.y)/2;
        const world=512*2**fit.zoom;
        const dx=canvas.clientWidth/(2*world), dy=canvas.clientHeight/(2*world);
        view.setMaxBounds([new lib.MercatorCoordinate(midX-dx,midY+dy).toLngLat(),
          new lib.MercatorCoordinate(midX+dx,midY-dy).toLngLat()]);
        view.setMinZoom(fit.zoom);
        atNetworkLimit=view.getZoom()<=fit.zoom+0.01;
      }
      limitZoom();
      view.on('resize',limitZoom);
      view.on('zoom',()=>{ atNetworkLimit=view.getZoom()<=view.getMinZoom()+0.01; });
      // Streets, labels and icons come from the basemap host. Routes, vehicles and
      // stops do not, so a basemap failure is a note and the map keeps working.
      view.on('error', event => {
        const err = event.error;
        const remote = 'sourceId' in event
          ? event.sourceId === 'openmaptiles'
          : Boolean(err && typeof err === 'object' && 'url' in err);
        if (remote) basemapNote = 'Street map is unavailable. Routes and vehicles still work.';
        else console.error(err);
      });
      view.on('sourcedata', event => {
        if (ready && !tracksReady && event.isSourceLoaded && event.sourceId==='trackwork') {
          tracksReady=true;
          view.getSource<GeoJSONSource>('trackwork')?.getData().then(data=>{
            if (signal.aborted) return;
            sectionAt=runtime.railSections(data);
            sentValues=new Float64Array(0);
            refresh();
            stopRefresh();
            view.triggerRepaint();
            updateDetails();
            if (detail && !inspected && openStop) detail=runtime.stopInfo(openStop,sectionAt);
          });
          routePaint(chasing ? selected?.line : undefined);
        }
        if (basemapNote && event.sourceId === 'openmaptiles' && event.tile) basemapNote = '';
      });
      // 'load' waits for every basemap tile in view. Routes, vehicles and controls need only the style.
      view.once('style.load', () => {
        if (signal.aborted) return;
        runtime.registerVehicleIcons(view);
        status = '';
        ready = true;
        const stopView = runtime.stopLayer(view,signal,lowPower,()=>full,id=>activeLines.has(id),()=>allEnabled,
          ()=>level,stop=>stop.lines.some(line=>activeLines.has(line) &&
            (line==='B' || line==='D' || sectionAt?.(line,stop.point,26)?.tunnel)),hint=>stopHint=hint);
        stopRefresh=stopView.update;
        const uiObstacles=():import('../trainLabels').Box[]=>{
          const base=canvas.getBoundingClientRect();
          const boxes:import('../trainLabels').Box[]=[];
          for (const el of shell.querySelectorAll('.map-top,.map-dock,.layers-panel,.map-controls,.map-detail,.vehicle-camera,.tour-caption,.manual-link')) {
            const rect=el.getBoundingClientRect();
            if (!rect.width || !rect.height) continue;
            boxes.push({
              left:rect.left-base.left,
              right:rect.right-base.left,
              top:rect.top-base.top,
              bottom:rect.bottom-base.top,
            });
          }
          return boxes;
        };
        const labels=runtime.railLabels(view,stopView.stations,uiObstacles);
        signal.addEventListener('abort',()=>labels.destroy(),{once:true});
        view.on('render',()=>{
          if (full && ready && !tour) labels.draw(sent,clock(),models ? modelBounds?.() : undefined,following);
          else labels.clear();
        });
        updateUserDot();
        updateFollowHalo();
        view.on('movestart', event => {
          if (event.originalEvent) {
            shared=undefined;
            locationRequest++;
            locating = false;
          }
        });
        view.on('moveend',selectVehicles);
        view.on('pitch',syncModels);
        syncModels();
        view.on('pitchend', event => {
          // Only a rider's own tilt switches the view. Stopping one of ours midway ends here too.
          if (!event.originalEvent) return;
          const tilted = view.getPitch() > 8;
          if (tilted !== view3d) {
            view3d = tilted;
            syncBuildingsVisibility(tilted);
            const vehicle=fleet.find(v=>v.id===following);
            if (tilted && vehicle) beginChase(vehicle);
            if (!tilted) endChase();
          }
        });
        view.on('rotate', () => {
          bearing = view.getBearing();
        });
        view.on('mousemove',({point})=>{
          if (labels.at(point.x,point.y)) {
            view.getCanvas().style.cursor='pointer';
            return;
          }
          if (models) view.getCanvas().style.cursor=pickModel?.(point.x,point.y)?'pointer':'';
          else if (view.getCanvas().style.cursor==='pointer' && !view.queryRenderedFeatures(point,{layers:['vehicles','stops']}).length) {
            view.getCanvas().style.cursor='';
          }
        });
        view.on('mouseenter', 'vehicles', () => { if (!models) view.getCanvas().style.cursor = 'pointer'; });
        view.on('mouseleave', 'vehicles', () => { view.getCanvas().style.cursor = ''; });
        view.on('mouseenter', 'stops', () => { view.getCanvas().style.cursor = 'pointer'; });
        view.on('mouseleave', 'stops', () => { view.getCanvas().style.cursor = ''; });

        applyFilter = (fit = false) => {
          if (openingMap) {
            shared=runtime.readView(location.hash,activeLines,Date.now());
            if (shared && !view.getMaxBounds()?.contains(shared.center)) shared=undefined;
            if (shared) level=shared.level;
          }
          if (inspected) {
            const v = fleet.find(item => item.id === inspected);
            if (v && !activeLines.has(v.line)) dismiss();
          }
          refresh();
          view.resize();
          for (const handler of [view.scrollZoom,view.dragPan,view.dragRotate,view.touchZoomRotate,view.touchPitch,view.doubleClickZoom,view.keyboard]) {
            if (full) handler.enable(); else handler.disable();
          }
          const single = activeLines.size === 1;
          if (!full) level='All levels';
          const selectedLines=['in',['get','line'],['literal',[...activeLines]]] as ExpressionSpecification;
          view.setFilter('routes', level==='Underground' ? ['all',selectedLines,['==',['get','rail'],true]] : selectedLines);
          view.setFilter('street-halo',['all',selectedLines,['==',['get','rail'],false]]);
          view.setLayoutProperty('street-halo','visibility',level==='Underground'?'none':'visible');
          view.setPaintProperty('routes','line-width', single ? 5 : ['interpolate',['linear'],['zoom'],
            9,['case',['get','rail'],3,.7],14,['case',['get','rail'],4,2],
            18,['case',['get','rail'],5,4],21,6]);
          routePaint(chasing ? selected?.line : undefined);
          if (!full) {
            view3d = false;
            bearing = 0;
            labels.clear();
            syncBuildingsVisibility(false);
            view.stop().jumpTo(downtown);
            return;
          }
          if (openingMap) {
            openingMap = false;
            if (shared) {
              const {center,zoom,pitch,bearing}=shared;
              view3d=pitch>8;
              view.stop().jumpTo({center,zoom,pitch,bearing});
              syncBuildingsVisibility(view3d);
              stopView.update();
              restoreTrip();
              return;
            }
            if (allEnabled) {
              if (import.meta.env.DEV) {
                const place=new URLSearchParams(location.search).get('place');
                const views:Record<string,[number,number,number,number]>={
                  ktown:[-118.29008,34.06236,16.1,0],
                  flower:[-118.26431,34.04268,19.4,38],
                  tokyo:[-118.23665,34.04884,19.4,-80],
                  airport:[-118.37869,33.94064,18.5,180],
                  crenshaw:[-118.33099,34.00199,19.3,-17],
                  shared:[-118.257,34.049,14.5,0],
                  pico:[-118.26616,34.04070,19.5,-38],
                  usc:[-118.28570,34.018235,19.3,12],
                  hill:[-118.25041,34.05044,21,128],
                  subway:[-118.25129,34.04933,19.4,0],
                  split:[-118.37994,34.09227,17.8,0],
                };
                if (place && Object.hasOwn(views,place)) {
                  const [x,y,zoom,bearing]=views[place];
                  view3d=place!=='ktown' && place!=='subway' && place!=='split' && place!=='shared';
                  view.stop().jumpTo({center:[x,y],zoom:mobile && place!=='hill' ? zoom-1 : zoom,bearing,pitch:view3d?54:0});
                  syncBuildingsVisibility(view3d);
                  stopView.update();
                  return;
                }
              }
              view.stop().jumpTo(downtown);
              // Let downtown render before a cached permission can move the camera.
              const request = locationRequest;
              window.setTimeout(() => {
                if (request === locationRequest && full && allEnabled && !closing && !signal.aborted) {
                  requestLocation(true);
                }
              },duration());
            }
          }
          if (fit && !allEnabled && activeLines.size > 0) {
            const bounds = new lib.LngLatBounds();
            for (const feature of data.features) {
              if (!activeLines.has(feature.properties.line)) continue;
              for (const path of feature.geometry.coordinates) for (const point of path) bounds.extend(point);
            }
            if (!bounds.isEmpty()) view.fitBounds(bounds,{padding:48,duration:duration(),linear:true,easing:easeCamera});
          }
          stopView.update();
        };
        applyFilter(true);
        if (view3d && !view.getPitch()) {
          syncBuildingsVisibility(true);
          view.easeTo({ pitch: 56, bearing: -18, zoom: Math.max(view.getZoom(), 15), duration: duration() });
        }
        view.on('click',event => {
          if (!full) return;
          if (filtersOpen) {
            filtersOpen = false;
            return;
          }
          if (layersOpen) {
            closeLayers(false);
            return;
          }
          const {x,y}=event.point;
          const modelId=models ? pickModel?.(x,y) : undefined;
          const hits=view.queryRenderedFeatures([[x-14,y-14],[x+14,y+14]],{layers:['vehicles','stops','routes']});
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
          let vehicle=models ? fleet.find(v=>v.id===modelId) : marker && fleet.find(v=>v.id===marker.properties.id);
          // A live fix can arrive before MapLibre finishes placing its symbol.
          // Keep taps on that vehicle from selecting the street underneath.
          if (!models && !vehicle) {
            let distance=18;
            for (let i=0;i<sent.length;i++) {
              if (!sentValues[i*4+3]) continue;
              const pos=view.project([sentValues[i*4],sentValues[i*4+1]]);
              const gap=Math.hypot(pos.x-x,pos.y-y);
              if (gap<distance) { vehicle=sent[i]; distance=gap; }
            }
          }
          const station=labels.at(x,y);
          if (station) return inspectStop(station);
          const stop=closest('stops');
          if (vehicle && chasing && vehicle.id===following && !stop) return;
          if (vehicle && (!stop || inspected!==vehicle.id)) return followVehicle(vehicle);
          if (stop) return inspectStop(stopView.at(stop.properties.index));
          if (following || detail) return dismiss();
          const tap=view.unproject(event.point);
          const line=hits.find(f=>{
            if(f.layer.id!=='routes') return false;
            if(!f.properties.rail || level==='All levels') return true;
            const section=sectionAt?.(f.properties.line,[tap.lng,tap.lat],26);
            return section && section.tunnel===(level==='Underground');
          })?.properties.line;
          if (line) soloLine(line);
        });
      });
    }
    launch = () => {
      if (requested) return;
      requested = true;
      failed = false;
      status = loadingMap;
      basemapNote = '';
      let loaded = false;
      routePaths = new Promise<VehicleNetwork>((resolve,reject)=>{
        start(paths=>{ loaded = true; resolve(paths); }).catch(()=>{
          reject();
          // Retry starts over with a new map.
          requested = false;
          map?.remove();
          map = undefined;
          models=false;
          pickModel=undefined;
          modelBounds=undefined;
          meshLoad = undefined;
          if (signal.aborted) return;
          // There is no map to put vehicles on until Retry.
          stopLive();
          gps = hasLive ? 'Live vehicle data unavailable' : 'Scheduled routes';
          failed = true;
          status = loaded ? 'The map could not start. This browser may have WebGL turned off.'
            : 'Routes could not load. Check your connection.';
        });
      });
      routePaths.catch(()=>{});
    };
    retryMap = () => {
      launch();
      startLive();
    };
    reduced.addEventListener('change',()=>{
      discrete = reduced.matches;
      if (tour && discrete) map?.stop();
      updateDetails();
      refresh();
    },{signal});
    const initial = readMapHash();
    if (initial.open) void expand('', false, initial.lines);
    return () => { clearTimeout(noticeTimer); clearTimeout(followTimer); clearTimeout(promptTimer); stopLive(); controller.abort(); map?.remove(); };
  });
</script>

<svelte:window onkeydown={e=>{
  if (e.key==='Escape') {
    if (manualLink) { e.preventDefault(); manualLink = ''; }
    else if (filtersOpen) { e.preventDefault(); filtersOpen = false; }
    else if (layersOpen) { e.preventDefault(); closeLayers(true); }
    else if (detail || rideView) { e.preventDefault(); dismiss(); }
  }
}}/>
<div class="preview" bind:this={slot}>
  <dialog open bind:this={shell} class={{full,exploring:!!tour,'has-ride':!!rideView,'has-ride-expanded':Boolean(rideView && sheetExpanded)}} aria-label="Metro route explorer" oncancel={e => {
    e.preventDefault();
    if (manualLink) manualLink='';
    else if (filtersOpen) filtersOpen = false;
    else if (layersOpen) closeLayers(true);
    else if (detail || rideView) dismiss();
    else close();
  }}>
    {#if full && !closing}
      <div class="map-top">
        <div class="map-bar">
          <button class="map-back" aria-label="Close map" onclick={close}><ArrowLeft size={18}/></button>
          <button
            class="map-filter-toggle"
            aria-label="Route filters"
            aria-expanded={filtersOpen}
            aria-controls="map-filters"
            onclick={() => { filtersOpen = !filtersOpen; if (filtersOpen) layersOpen = false; }}>
            <SlidersHorizontal size={15}/>
            <span class="filter-label">{filterSummary}</span>
            <ChevronDown size={16} class={filtersOpen ? 'open' : ''}/>
          </button>
          {#if !allEnabled}
            <button class="map-clear" aria-label="Show all routes" onclick={resetFilters}><X size={16}/></button>
          {/if}
        </div>
        {#if filtersOpen}
          <div id="map-filters" class="filter-panel" role="region" aria-label="Filter routes">
            <div class="filter-chips">
              <button class={{active: allEnabled}} aria-pressed={allEnabled} onclick={resetFilters}>All ({allRouteIds.length})</button>
              <button disabled={activeLines.size === 0} onclick={clearFilters}>Clear all</button>
              <button class={{active: railEnabledCount > 0, partial: railEnabledCount > 0 && railEnabledCount < railRouteIds.length}} aria-pressed={railEnabledCount > 0} onclick={() => toggleGroup(railRouteIds)}>
                Rail ({railEnabledCount}/{railRouteIds.length})
              </button>
              <button class={{active: busEnabledCount > 0, partial: busEnabledCount > 0 && busEnabledCount < busRouteIds.length}} aria-pressed={busEnabledCount > 0} onclick={() => toggleGroup(busRouteIds)}>
                Bus ({busEnabledCount}/{busRouteIds.length})
              </button>
            </div>
            <input
              type="search"
              class="filter-search"
              aria-label="Filter route list"
              placeholder="Search lines or streets"
              bind:value={filterQuery}
            />
            <div class="filter-list">
              {#each filteredRoutes as r (r.line)}
                <div class="filter-item">
                  <label>
                    <input
                      type="checkbox"
                      checked={activeLines.has(r.line)}
                      onchange={() => toggleLine(r.line)}
                    />
                    <span class={['route-tag',{rail:r.rail,dark:['C','E','K','J'].includes(r.line)}]} style={`--badge:${r.color}`}>{r.line}</span>
                    <span class="route-desc">{r.description}</span>
                  </label>
                  <button class="only-btn" aria-label={`Only ${r.rail ? r.line + ' Line' : 'Line ' + r.line}`} onclick={() => soloLine(r.line)}>Only</button>
                </div>
              {:else}
                <div class="filter-empty">No matching routes</div>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {/if}
    <!-- The drawing stays in the page behind the full map, so closing the map shows it at once. -->
    <City {mobile} hidden={full}/>
    {#if full}
      {#if status}
        <div class={['map-status',{failed}]} role="status">
          {#if failed}
            <span>{status}</span>
            <button class="status-action" onclick={() => retryMap()}>Retry</button>
          {:else}
            <i class="spinner" aria-hidden="true"></i><span>{status}</span>
          {/if}
        </div>
      {:else}
        <div role="status" class="sr-only"></div>
      {/if}
    {/if}
    <div class="map" bind:this={canvas}></div>
    {#if full && !closing}
      {#if chasing && !filtersOpen}
        <div class="vehicle-camera" role="group" aria-label="Vehicle camera">
          <button aria-pressed={angle==='Side'} onclick={()=>switchAngle('Side')}>Side</button>
          <button aria-pressed={angle==='Behind'} onclick={()=>switchAngle('Behind')}>Behind</button>
        </div>
      {/if}
      {#if manualLink}
        <div class="manual-link">
          <input aria-label="Copy map link" readonly value={manualLink} bind:this={linkField} onclick={()=>linkField?.select()}/>
          <button aria-label="Dismiss link" onclick={()=>manualLink=''}><X size={16}/></button>
        </div>
      {/if}
      {#if tour}
        <div class="tour-caption" aria-live="off">
          <span class={['route-tag',{rail:tour.rail,dark:['C','E','K','J'].includes(tour.line)}]} style={`--badge:${tour.color}`}>{tour.line}</span>
          {tour.text}
        </div>
      {/if}
      <div aria-live="polite" class="map-notice">{notice}</div>
      <div class="map-controls">
        {#if Math.abs(bearing) > 2}
          <button class="map-fab" aria-label="Reset north" onclick={() => resetNorth()}>
            <Compass size={18} style={`transform:rotate(${-bearing}deg)`}/>
          </button>
        {/if}
        <div class="map-zoom" role="group" aria-label="Map zoom">
          <button aria-label="Zoom in" onclick={() => zoomBy(1)}><Plus size={18}/></button>
          <button disabled={atNetworkLimit} aria-label="Zoom out" onclick={() => zoomBy(-1)}><Minus size={18}/></button>
        </div>
      </div>
      {#if !(narrow && rideView)}
        <BottomBar
          bind:this={bottomBar}
          bind:layersOpen
          bind:exploreButton
          bind:layersButton
          {ready}
          {hasLive}
          {failed}
          {gps}
          {liveDown}
          {locating}
          {locationWait}
          {locationError}
          {hasLocation}
          {basemapNote}
          {stopHint}
          {view3d}
          {level}
          layers={layerItems}
          {allEnabled}
          rideOpen={Boolean(rideView)}
          onLocate={() => { closeLayers(false); locateUser(); }}
          onToggle3d={() => toggle3d()}
          onExplore={() => startExplore()}
          onShare={() => shareMap()}
          onRetry={() => retryMap()}
          onToggleLayer={id => toggleLayerGroup(id)}
          onSoloLayer={id => soloLayerGroup(id)}
          onShowAll={() => showAllLayers()}
          onLevelChange={next => setLevel(next)}
          onOpenLayers={() => { filtersOpen = false; if (narrow) dismiss(); }}
        />
      {/if}
    {/if}
    {#if rideView}
      <RidePanel
        bind:this={ridePanel}
        ride={rideView}
        following={Boolean(following && following === inspected)}
        {chasing}
        {view3d}
        {waitingForFix}
        {signalNote}
        bind:wholeLine
        bind:sheetExpanded
        onDismiss={dismiss}
        onShare={() => shareMap()}
        onSelectStop={point => focusStopPoint(point)}
        onResumeFollow={() => resumeFollow()}
        onToggle3d={narrow ? () => toggle3d() : undefined}
        onHeight={height => syncSheetPadding(height)}
      />
    {:else if detail}
      <div class="map-detail" aria-live="polite">
        <button aria-label="Dismiss details" onclick={dismiss}>×</button>
        <div class="detail-head">
          <strong>{detail.name}</strong>
        </div>
        <span>{detail.description}</span>
        {#if detail.level}<small>{detail.level}</small>{/if}
      </div>
    {/if}
    {#if !full}
      <div class="gps">Downtown LA · Preview</div>
      <button class="expand" onclick={() => expand()}><Maximize2 size={16}/> Open full map</button>
    {/if}
  </dialog>
</div>
