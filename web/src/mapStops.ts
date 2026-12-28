import { infrastructure } from './infrastructure';
import type { Map, GeoJSONSource } from 'maplibre-gl';
import type { Stop } from './details';
import stations from './stations.json';
import { unpackStops } from './stopIndex';

export type StopHint = { text:string; action?:{ label:string; run:()=>void } };

const stationZoom = 12, busZoom = 14;

export function stopLayer(
  map:Map,
  signal:AbortSignal,
  lowData:boolean,
  active:()=>boolean,
  hasLine:(line:string)=>boolean,
  allActive:()=>boolean,
  hint:(hint:StopHint)=>void,
) {
  let bus:ReturnType<typeof unpackStops>|undefined;
  let loading = false;
  let failed = false;
  let asked = false;
  // Stations come first. A bus stop's index is offset by their count.
  let shown:number[] = [];
  map.addSource('stops',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'stops',source:'stops',type:'circle',paint:{
    'circle-color':'white','circle-radius':['case',['get','rail'],5,3],
    'circle-stroke-width':2,'circle-stroke-color':['case',['get','rail'],'#1c2025','#d84a09']
  }},'vehicles-halo');
  const structures=infrastructure(map,signal,hasLine);
  const at = (index:number):Stop => index<stations.length ? stations[index] : bus!.stop(index-stations.length);

  async function load() {
    loading = true;
    failed = false;
    try {
      // A slow connection needs longer for the same file.
      const limit = AbortSignal.timeout(lowData ? 30000 : 10000);
      const response = await fetch('/bus-stops.json',{signal:AbortSignal.any([signal,limit])});
      if (!response.ok) throw new Error('Bus stops unavailable');
      bus = unpackStops(await response.json());
    } catch {
      failed = true;
    } finally {
      loading = false;
    }
    update();
  }
  function request() {
    asked = true;
    if (!bus && !loading) void load();
    update();
  }

  function update() {
    if (signal.aborted || !active()) return;
    const zoom = map.getZoom();
    const wantBus = zoom>=busZoom;
    // On Data Saver or 2G the bus stop file waits for a tap. No zoom starts it, so following
    // a vehicle in close does not spend the rider's data.
    if (wantBus && !bus && !loading && !failed && (!lowData || asked)) void load();
    // Stops are placed once the camera rests. The hint still reports loading while it moves.
    if (!map.isMoving()) {
      const bounds = map.getBounds();
      const w = bounds.getWest(), s = bounds.getSouth(), e = bounds.getEast(), n = bounds.getNorth();
      const all = allActive();
      const visible:number[] = [];
      if (zoom>=stationZoom) {
        stations.forEach(({point:[x,y],lines},i)=>{
          if (x>=w && x<=e && y>=s && y<=n && (all || lines.some(hasLine))) visible.push(i);
        });
      }
      if (wantBus && bus) {
        const {group} = bus;
        const served = all ? undefined : bus.groups.map(lines=>lines.some(hasLine));
        bus.within(w,s,e,n,i=>{ if (!served || served[group[i]]) visible.push(stations.length+i); });
      }
      structures(visible.map(at));
      // A pan that leaves the same stops in view leaves the source alone.
      if (visible.length!==shown.length || visible.some((index,i)=>index!==shown[i])) {
        shown = visible;
        map.getSource<GeoJSONSource>('stops')?.setData({type:'FeatureCollection',
          features:visible.map(index=>({type:'Feature',geometry:{type:'Point',coordinates:at(index).point},
            properties:{rail:index<stations.length,index}}))});
      }
    }
    hint(!wantBus ? {text:'Zoom in for bus stops'} :
      loading ? {text:'Loading bus stops…'} :
      failed ? {text:'Bus stops could not load',action:{label:'Retry',run:request}} :
      !bus ? {text:'Bus stops are off to save data',action:{label:'Load bus stops',run:request}} :
      !shown.length ? {text:'No stops in view'} :
      {text:allActive() ? 'Bus stops and rail stations · Tap for details' : 'Tap a stop or vehicle for details'});
  }
  map.on('moveend',e=>{ if (!('chase' in e)) update(); });
  return {update,at};
}
