import { badge } from './railBadge';
import { infrastructure, type Level } from './infrastructure';
import type { Map as LibreMap, GeoJSONSource } from 'maplibre-gl';
import type { Stop } from './details';
import { stopColors } from './busColor';
import stations from './stations.json';
import { unpackStops } from './stopIndex';

export type StopHint = { text:string; action?:{ label:string; run:()=>void } };

const stationZoom = 12, busZoom = 14;

// The white stop circle covers the center of each segmented disc.
function stopDisc(map:LibreMap, colors:string[]) {
  const id='stop-'+colors.join('-');
  if (!map.hasImage(id)) {
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=64;
    const ctx=canvas.getContext('2d')!;
    const slice=2*Math.PI/colors.length;
    colors.forEach((color,i)=>{
      ctx.beginPath();
      ctx.moveTo(32,32);
      ctx.arc(32,32,32,i*slice-Math.PI/2,(i+1)*slice-Math.PI/2);
      ctx.fillStyle=color;
      ctx.fill();
    });
    map.addImage(id,ctx.getImageData(0,0,64,64),{pixelRatio:4});
  }
  return id;
}

function stationBadges(map:LibreMap,lines:string[]) {
  const id='station-'+lines.join('');
  if (!map.hasImage(id)) {
    const canvas=document.createElement('canvas');
    canvas.width=40*lines.length;
    canvas.height=40;
    const ctx=canvas.getContext('2d')!;
    ctx.scale(2,2);
    lines.forEach((line,i)=>badge(ctx,line,10+20*i,10));
    map.addImage(id,ctx.getImageData(0,0,canvas.width,40),{pixelRatio:2});
  }
  return id;
}

export function stopLayer(
  map:LibreMap,
  signal:AbortSignal,
  lowData:boolean,
  active:()=>boolean,
  hasLine:(line:string)=>boolean,
  allActive:()=>boolean,
  level:()=>Level,
  underground:(stop:Stop)=>boolean,
  hint:(hint:StopHint)=>void,
) {
  let bus:ReturnType<typeof unpackStops>|undefined;
  let loading = false;
  let failed = false;
  let asked = false;
  // Stations come first. A bus stop's index is offset by their count.
  let shown:number[] = [];
  map.addSource('stops',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
  map.addLayer({id:'shared-stops',source:'stops',type:'symbol',filter:['has','disc'],layout:{
    'icon-image':['get','disc'],'icon-allow-overlap':true,'icon-ignore-placement':true,
    'icon-size':['interpolate',['linear'],['zoom'],14,7/8,16,1,19,6/8]
  }},'vehicles-halo');
  map.addLayer({id:'stops',source:'stops',type:'circle',paint:{
    'circle-color':'white','circle-radius':['interpolate',['linear'],['zoom'],
      12,7,14,['case',['get','rail'],8,5],16,['case',['get','rail'],9,6],
      19,['case',['get','rail'],6,4]],
    'circle-stroke-width':2,'circle-stroke-color':['get','stroke']
  }},'vehicles-halo');
  map.addLayer({id:'station-labels',source:'stops',type:'symbol',filter:['has','badges'],
    layout:{'symbol-sort-key':['get','priority'],'icon-image':['get','badges'],
      'icon-offset':[0,-24],'icon-padding':3,'text-field':['get','name'],
      'text-font':['Noto Sans Bold'],'text-size':12,'text-anchor':'bottom',
      'text-offset':[0,-3],'text-max-width':13,'text-padding':4,'text-optional':true},
    paint:{'text-color':'#172027','text-halo-color':'white','text-halo-width':2}
  },'vehicles-halo');
  const structures=infrastructure(map,signal,hasLine,level);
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
    const wantBus = zoom>=busZoom && level()!=='Underground';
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
          if (x>=w && x<=e && y>=s && y<=n && (all || lines.some(hasLine)) &&
              (level()==='All levels' || underground(at(i))===(level()==='Underground'))) visible.push(i);
        });
      }
      visible.sort((a,b)=>stations[b].lines.length-stations[a].lines.length);
      if (wantBus && bus) {
        const {group} = bus;
        const served = all ? undefined : bus.groups.map(lines=>lines.some(hasLine));
        bus.within(w,s,e,n,i=>{ if (!served || served[group[i]]) visible.push(stations.length+i); });
      }
      structures(visible.map(at));
      // Keep every physical stop. Thin only the screen markers, giving
      // stations first choice of space when a bus bay sits beside a platform.
      const cells=new Map<string,{x:number,y:number,r:number}[]>();
      const markers=visible.filter(index=>{
        const [lng,lat]=at(index).point;
        const {x,y}=map.project([lng,lat]);
        const r=index<stations.length ? 12 : 9;
        const col=Math.floor(x/24),row=Math.floor(y/24);
        for(let i=col-1;i<=col+1;i++) for(let j=row-1;j<=row+1;j++) {
          if(cells.get(i+','+j)?.some(p=>Math.hypot(p.x-x,p.y-y)<r+p.r)) return false;
        }
        const key=col+','+row;
        const cell=cells.get(key) ?? [];
        cell.push({x,y,r});
        cells.set(key,cell);
        return true;
      });
      // A pan that leaves the same stops in view leaves the source alone.
      if (markers.length!==shown.length || markers.some((index,i)=>index!==shown[i])) {
        shown = markers;
        map.getSource<GeoJSONSource>('stops')?.setData({type:'FeatureCollection',
          features:markers.map(index=>{
            const {point,lines,rail,name}=at(index);
            const colors=rail ? ['#1c2025'] : stopColors(lines);
            const shared=colors.length>1;
            return {type:'Feature',geometry:{type:'Point',coordinates:point},
              properties:{rail,index,...(rail ? {badges:stationBadges(map,lines),
                name:name.replace(/ Station$/,''),priority:-lines.length} : {}),stroke:shared ? 'transparent' : colors[0],
                disc:shared ? stopDisc(map,colors) : undefined}};
          })});
      }
    }
    hint(level()==='Underground' ? {text:'Underground rail only'} : !wantBus ? {text:'Zoom in for bus stops'} :
      loading ? {text:'Loading bus stops…'} :
      failed ? {text:'Bus stops could not load',action:{label:'Retry',run:request}} :
      !bus ? {text:'Bus stops are off to save data',action:{label:'Load bus stops',run:request}} :
      !shown.length ? {text:'No stops in view'} :
      {text:allActive() ? 'Bus stops and rail stations · Tap for details' : 'Tap a stop or vehicle for details'});
  }
  map.on('moveend',e=>{ if (!('chase' in e)) update(); });
  return {update,at};
}
