import type { Map, GeoJSONSource } from 'maplibre-gl';
import type { Stop } from './details';

export function stopLayer(map:Map,signal:AbortSignal,active:()=>boolean,line:()=>string,hint:(text:string)=>void) {
  let stops:(Stop & {index:number})[] = [];
  let loading = false;
  map.addSource('stops',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'stops',source:'stops',type:'circle',paint:{
    'circle-color':'white','circle-radius':['case',['get','rail'],5,3],
    'circle-stroke-width':2,'circle-stroke-color':['case',['get','rail'],'#1c2025','#d84a09']
  }},'vehicles');
  async function update() {
    if (loading || signal.aborted || !active() || map.isMoving()) return;
    const zoom = map.getZoom();
    if (zoom>=12 && !stops.length) {
      loading = true;
      hint('Loading stops…');
      try {
        const response = await fetch('/stops.json',{signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
        if (!response.ok) throw new Error('Stops unavailable');
        const rows:Stop[] = await response.json();
        if (!rows.length) throw new Error("No stops");
        stops = rows.map((s,index)=>({...s,index}));
      } catch {
        if (!signal.aborted) hint('Stops unavailable · Move the map to retry');
        return;
      } finally {
        loading = false;
      }
      return void update();
    }
    const bounds = map.getBounds();
    const selected = line();
    const visible = zoom<12 ? [] : stops.filter(s=>(s.rail || zoom>=14) &&
      (!selected || s.lines.includes(selected)) && bounds.contains([s.point[0],s.point[1]]));
    map.getSource<GeoJSONSource>('stops')?.setData({type:'FeatureCollection',
      features:visible.map(s=>({type:'Feature',geometry:{type:'Point',coordinates:s.point},
        properties:{rail:s.rail,index:s.index}}))});
    hint(zoom<14 ? 'Zoom in for bus stops' : !visible.length ? 'No stops in view' :
      selected ? 'Tap a stop or vehicle for details' : 'Bus stops and rail stations · Tap for details');
  }
  map.on('moveend',update);
  return {update,at:(index:number)=>stops[index]};
}

export function addArrows(map:Map) {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=32;
  const ctx=canvas.getContext('2d')!;
  ctx.strokeStyle='white';
  ctx.lineWidth=5;
  ctx.lineJoin='round';
  ctx.beginPath();
  ctx.moveTo(8,20);
  ctx.lineTo(16,11);
  ctx.lineTo(24,20);
  ctx.stroke();
  map.addImage('direction',ctx.getImageData(0,0,32,32),{pixelRatio:2});
  map.addLayer({id:'direction',type:'symbol',source:'vehicles',minzoom:11,
    filter:['has','heading'],layout:{'icon-image':'direction','icon-allow-overlap':true,
      'icon-rotation-alignment':'map','icon-rotate':['get','heading']},
    paint:{'icon-opacity':['get','alpha']}});
}
