import { Map as CityMap } from '../mapEngine';
import { registerVehicleIcons, vehicleIconName } from '../mapVehicles';
import { unpackNetwork } from '../network';
import stops from '../stations.json';
import type { GeoJSONSource, StyleSpecification } from 'maplibre-gl';

type Point = [number,number];
const downtown:Point = [-118.25,34.05];
const valley:Point = [-118.39,34.175];
const distance = (a:Point,b:Point) => Math.hypot((a[0]-b[0])*0.83,a[1]-b[1]);

function path(points:Point[]) {
  const lengths = [0];
  for (let i=1;i<points.length;i++) lengths.push(lengths[i-1]+distance(points[i-1],points[i]));
  const length = lengths[lengths.length-1];
  function at(fraction:number):Point {
    const d = fraction*length;
    let lo=0, hi=lengths.length-1;
    while (hi-lo>1) {
      const mid=(lo+hi)>>1;
      if (lengths[mid]<d) lo=mid;
      else hi=mid;
    }
    const f = (d-lengths[lo])/(lengths[hi]-lengths[lo] || 1);
    const a=points[lo], b=points[hi];
    return [a[0]+(b[0]-a[0])*f,a[1]+(b[1]-a[1])*f];
  }
  return {at,length};
}

export async function startJourney(container:HTMLElement,signal:AbortSignal) {
  async function load(url:string) {
    const response = await fetch(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
    if (!response.ok) throw Error('Map unavailable');
    return response.json();
  }
  const [packed,style]:[Parameters<typeof unpackNetwork>[0],StyleSpecification] =
    await Promise.all([load('/network.json'), load('/map-style.json')]);
  signal.throwIfAborted();
  const network = unpackNetwork(packed);
  // B and D shapes continue past the passenger terminus into the yard.
  const terminus = stops.find(s => s.name === 'Union Station')!.point as Point;
  for (const feature of network.features) {
    if (!['B','D'].includes(feature.properties.line)) continue;
    const route = feature.geometry.coordinates[0];
    const end = route.reduce((best,p,i)=>distance(terminus,p)<distance(terminus,route[best])?i:best,0);
    feature.geometry.coordinates = [[...route.slice(0,end),terminus]];
  }
  const stations = stops.filter(s=>s.rail);
  const trains = network.features.filter(f=>f.properties.rail);
  const buses = network.features.filter(f=>!f.properties.rail);
  const fleet = [...trains,...buses].flatMap(({geometry,properties:{line,rail}})=>{
    const points = geometry.coordinates[0];
    if (!points.some(p=>distance(p,downtown)<0.1)) return [];
    const linePath = path(points);
    const count = Math.min(30,Math.ceil(linePath.length/(rail ? 0.028 : 0.065)));
    return Array.from({length:count},(_,i)=>({linePath,rail,icon:vehicleIconName(line,rail),phase:(i+0.42)/count}));
  });

  style.sources.metro = {type:'geojson',data:network};
  style.sources.stations = {type:'geojson',data:{type:'FeatureCollection',features:stations.map(s=>({
    type:'Feature',geometry:{type:'Point',coordinates:s.point},properties:{name:s.name==='Union Station'?s.name:s.name.replace(/ Station$/,'')}
  }))}};
  style.sources.trips = {type:'geojson',data:{type:'FeatureCollection',features:[]}};
  style.layers.push(
    {id:'bus-lines',source:'metro',type:'line',filter:['!', ['get','rail']],
      paint:{'line-color':'#5e707a','line-width':1.6,'line-opacity':0.52}},
    {id:'rail-lines',source:'metro',type:'line',filter:['get','rail'],layout:{'line-join':'round'},
      paint:{'line-color':['get','color'],'line-width':4,'line-offset':['match',['get','line'],'D',2,'B',-2,0]}},
    {id:'stops',source:'stations',type:'circle',paint:{'circle-color':'#ffffff','circle-radius':5,'circle-stroke-width':2,'circle-stroke-color':'#20262b'}},
    {id:'trips',source:'trips',type:'symbol',layout:{
      'icon-image':['get','icon'],'icon-size':['interpolate',['linear'],['zoom'],10,0.42,13,0.78,16,1],'icon-rotate':['get','angle'],'icon-padding':1}},
    {id:'stop-labels',source:'stations',type:'symbol',minzoom:12.6,layout:{
      'text-field':['get','name'],'text-font':['Noto Sans Regular'],'text-size':13,'text-offset':[0,1.3],
      'text-anchor':'top'},paint:{'text-color':'#1c2025','text-halo-color':'#fff','text-halo-width':2}}
  );
  const map = new CityMap({container,style,center:valley,zoom:11.65,dragRotate:false,touchPitch:false,
    cooperativeGestures:true,scrollZoom:true,renderWorldCopies:false,keyboard:false,attributionControl:false,
    minZoom:10,maxZoom:16,pixelRatio:Math.min(devicePixelRatio,1.6),maxBounds:[[-118.94,33.5],[-117.52,34.52]]});
  map.touchZoomRotate.disableRotation();
  let time=0, last=performance.now(), active=false, mode='Show all', paused=false, ready=false;
  let progress=-1;
  const zoom = container.clientWidth < 650 ? 12.65 : 13.1;
  let destination:Point = downtown;
  let targetZoom=zoom;
  function recenter(reduced:boolean) {
    map.easeTo({center:downtown,zoom,duration:reduced?0:320});
  }
  function move(progressNow:number) {
    if (progress===progressNow) return;
    // Leaving a panned map should start from the reader's view, without a jump.
    if (progress===1) {
      destination=map.getCenter().toArray() as Point;
      targetZoom=map.getZoom();
    }
    if (progressNow<.6) {
      destination=downtown;
      targetZoom=zoom;
    }
    progress=progressNow;
    active=progress>=0.72;
    const blend=Math.max(0,(progress-.6)/.4);
    const offset=blend*blend*(3-2*blend);
    const t=progress*progress*(3-2*progress);
    const center:Point = [
      valley[0]+(downtown[0]-valley[0])*t+(destination[0]-downtown[0])*offset,
      valley[1]+(downtown[1]-valley[1])*t+(destination[1]-downtown[1])*offset
    ];
    animate();
    map.jumpTo({center,zoom:11.65+(zoom-11.65)*t+(targetZoom-zoom)*offset});
  }
  function draw() {
    const now=performance.now();
    const elapsed=Math.min(200,now-last);
    last=now;
    if(!ready || !active || document.hidden) return;
    if(!paused) time+=elapsed;
    const bounds=map.getBounds();
    const features=[];
    for(const {linePath,phase,rail,icon} of fleet){
      if ((rail && mode==='Buses') || (!rail && mode==='Trains')) continue;
      const fraction=(phase+time*(rail?0.00014:0.000085)/1000/linePath.length)%1;
      const point=linePath.at(fraction);
      if(!bounds.contains(point)) continue;
      const ahead=linePath.at(Math.min(1,fraction+.0003));
      const angle=Math.atan2((ahead[0]-point[0])*.83,ahead[1]-point[1])*180/Math.PI;
      features.push({type:'Feature' as const,geometry:{type:'Point' as const,coordinates:point},properties:{icon,angle}});
    }
    map.getSource<GeoJSONSource>('trips')?.setData({type:'FeatureCollection',features});
  }
  function update(selection:string, freeze:boolean) {
    mode=selection;
    paused=freeze;
    if (!ready) return;
    for(const id of ['rail-lines','stops','stop-labels','bus-lines']) {
      const hidden=id==='bus-lines'?mode==='Trains':mode==='Buses';
      map.setLayoutProperty(id,'visibility',hidden?'none':'visible');
    }
    draw();
    animate();
  }
  map.once('style.load',()=>{registerVehicleIcons(map); ready=true; update(mode,paused)});
  let frame=0;
  function animate() {
    if (frame || !ready || !active || paused) return;
    frame=requestAnimationFrame(now=>{
      frame=0;
      if (paused || !active) return;
      if (now-last>=32) draw();
      animate();
    });
  }
  map.on('moveend',()=>{if(paused) draw()});
  signal.addEventListener('abort',()=>{cancelAnimationFrame(frame);map.remove()},{once:true});
  return {move,update,map,recenter};
}
