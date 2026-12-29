import { stopColors } from './busColor';
import type { Map, GeoJSONSource, ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import type { FeatureCollection, LineString } from 'geojson';
import { roofs, type Roof } from './roofs';
import type { Stop } from './details';

type Solid={type:"Feature",geometry:{type:"Polygon",coordinates:number[][][]},properties:{base:number,height:number,color:string}};

// Keep a visible floor at city scale, then follow the physical track width.
function bedWidth(edge:number):ExpressionSpecification {
  return ['interpolate',['exponential',2],['zoom'],9,4+edge,12,5+edge,14,6+edge,
    16,7+edge,17,9+edge,18,16+edge,21,128+edge];
}

export type Level = 'All levels'|'Surface'|'Underground';
export type Tracks = FeatureCollection<LineString,{lines:string,kind:'track'|'tunnel'|'label'}>;
type Structures = FeatureCollection & {roofs:Roof[]};

export function infrastructure(map:Map,signal:AbortSignal,lowData:boolean,tracks:Promise<Tracks|undefined>,
  hasLine:(line:string)=>boolean,level:()=>Level) {
  let railFilter='', stopKey='';
  let trackData:Tracks|undefined;
  let stations:Roof[]=[], shelters:Roof[]=[], shown:Roof[]=[];
  // The roofs only change with the lines, the level or the stops in view, not with each frame.
  function pickRoofs() {
    const under=level()==='Underground';
    shown=[...stations.filter(r=>(r.portal || !under) && [...r.lines!].some(hasLine)),...(under ? [] : shelters)];
    map.triggerRepaint();
  }
  map.addLayer(roofs(map,()=>shown),'buildings-3d');
  let furniture:number[]|undefined;
  let loading=false, loadingStructures=false;
  let visible:{index:number,stop:Stop}[]=[];
  const structures = (id:string,source:string,minzoom:number)=>{
    const elevation=(key:string):ExpressionSpecification=>id==='platforms'
      ? ['interpolate',['linear'],['zoom'],15,['*',2,['get',key]],18,['get',key]]
      : ['get',key];
    map.addLayer({id,source,type:'fill-extrusion',minzoom,paint:{
      'fill-extrusion-color':['get','color'],'fill-extrusion-base':elevation('base'),
      'fill-extrusion-height':elevation('height'),'fill-extrusion-vertical-gradient':false,
    }},id==='tube' ? 'street-halo':'curved-roofs');
  };

  function rails() {
    const lines=['A','B','C','D','E','K'].filter(hasLine);
    if (!map.getSource('trackwork')) {
      if (!lines.length || !trackData) return;
      map.addSource('trackwork',{type:'geojson',data:trackData,maxzoom:18,tolerance:.25});
      map.addSource('structures',{type:'geojson',data:{type:'FeatureCollection',features:[]},maxzoom:18,tolerance:0});
      for (const kind of ['tunnel','track']) {
        const covered=kind==='tunnel';
        for (const [layer,edge,color] of [
          ['lip',2,'#fafaf8'],['shadow',0,covered?'#666b70':'#181b1e'],
          ['floor',-1.5,covered?'#a8adb1':'#43474a'],
        ] as const) {
          map.addLayer({id:kind+'-'+layer,type:'line',source:'trackwork',
            layout:{'line-cap':'round','line-join':'round'},
            paint:{'line-color':color,'line-width':bedWidth(edge),
              'line-translate':layer==='floor'?[0,.65]:[0,0],
              'line-blur':layer==='floor'?1.2:0}
          },covered?'street-halo':'buildings-3d');
        }
      }
      map.addLayer({id:'tunnel-label',type:'symbol',source:'trackwork',minzoom:14,
        layout:{'symbol-placement':'line','symbol-spacing':430,'text-field':'UNDERGROUND',
          'text-font':['Noto Sans Bold'],'text-size':10,'text-letter-spacing':.1,
          'text-offset':[0,1.45],'text-padding':18},
        paint:{'text-color':'#344c5c','text-halo-color':'#ffffff','text-halo-width':2}
      },'shared-stops');
      structures('platforms','structures',15);
      structures('portals','structures',16);
      structures('tube','structures',16);
    }
    const mode=level();
    if (railFilter===mode+lines.join('')) return;
    railFilter=mode+lines.join('');
    map.setPaintProperty('tube','fill-extrusion-opacity',mode==='Underground' ? .15 : .62);
    map.setLayoutProperty('platforms','visibility',mode==='Underground'?'none':'visible');
    map.setLayoutProperty('tube','visibility',mode==='Surface'?'none':'visible');
    const served:FilterSpecification=['any',...lines.map((line):ExpressionSpecification=>['in',line,['get','lines']])];
    for (const kind of ['track','tunnel']) {
      const visible=mode==='All levels' || (mode==='Underground')===(kind==='tunnel');
      for (const layer of ['lip','shadow','floor']) {
        const id=kind+'-'+layer;
        map.setFilter(id,['all',served,['==',['get','kind'],kind]]);
        map.setLayoutProperty(id,'visibility',visible?'visible':'none');
      }
    }
    map.setFilter('tunnel-label',['all',served,['==',['get','kind'],'label']]);
    map.setLayoutProperty('tunnel-label','visibility',mode==='All levels'?'visible':'none');
    map.setFilter('platforms',['all',served,['in',['get','kind'],['literal',['deck','edge','canopy']]]]);
    map.setFilter('portals',['all',served,['in',['get','kind'],['literal',['wall']]]]);
    map.setFilter('tube',['all',served,['==',['get','kind'],'cutaway']]);
    pickRoofs();
  }

  // Platforms, portals and canopies only draw at street level, so they download there.
  function loadStructures() {
    if (lowData || loadingStructures || stations.length || !map.getSource('structures')) return;
    loadingStructures=true;
    load<Structures>('/rail-structures.json').then(data=>{
      if (!data || signal.aborted) return;
      stations=data.roofs;
      map.getSource<GeoJSONSource>('structures')?.setData(data);
      pickRoofs();
    }).finally(()=>{loadingStructures=false;});
  }
  // A failed download is asked for again after the next move.
  async function load<T>(path:string):Promise<T|undefined> {
    try {
      const response=await fetch(path,{signal:AbortSignal.any([signal,AbortSignal.timeout(lowData ? 30000 : 12000)])});
      if (response.ok) return await response.json();
    } catch {
      return;
    }
  }

  function streetStops() {
    if (signal.aborted || map.getZoom()<15) return;
    // Grow smoothly toward a legible silhouette at neighborhood scale.
    // The generator reserves space for the full 4.25x footprint.
    const zoom=map.getZoom();
    const scale=Math.min(4.25,1.7*2**((19-zoom)*(zoom<19 ? .64 : .18)));
    const key=scale.toFixed(2)+(furniture ? '+':'-')+visible.map(({index})=>index);
    if (key===stopKey) return;
    stopKey=key;
    const features:Solid[]=[];
    shelters=[];
    for (const {index,stop:{point:[x,y],lines}} of visible) {
      // Bearing, shelter, bench and side of the sign, packed by scripts/infrastructure.py.
      const packed=furniture?.[index] ?? 2;
      const angle=packed>>4, shelter=packed&8, bench=packed&4, side=(packed&3)-1;
      if (!side) continue;
      const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
      function box(dx:number,dy:number,w:number,l:number,base:number,height:number,color:string) {
        const radius=Math.min(.13,w*.48,l*.48);
        const ring=Array.from({length:8},(_,i)=>{
          const angle=(i+.5)*Math.PI/4;
          const u=dx+Math.sign(Math.cos(angle))*(w/2-radius)+Math.cos(angle)*radius;
          const v=dy+Math.sign(Math.sin(angle))*(l/2-radius)+Math.sin(angle)*radius;
          return [x+scale*(u*c-v*s)/92300,y+scale*(u*s+v*c)/110930];
        });
        ring.push(ring[0]);
        features.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{base:base*scale,height:height*scale,color}});
      }
      const metal='#344c5c';
      box(0,0,.14,.14,0,3.15,metal);
      box(0,0,.68,.16,2.2,3.25,'#fafafa');
      box(0,0,.7,.18,2.92,3.3,'#202428');
      const colors=stopColors(lines);
      const width=.7/colors.length;
      colors.forEach((color,i)=>box((i+.5)*width-.35,0,width,.18,2.16,2.4,color));
      // Local +y points away from traffic. Leave a boarding gap beside
      // the sign and put the seat between the rear posts, facing the road.
      const center=side*(shelter ? 3.4 : 2.9);
      if (bench) {
        for(const dx of [-.72,.72]) box(center+dx,1.32,.13,.44,0,.46,metal);
        box(center,1.32,2,.54,.46,.56,'#647582');
        box(center,1.56,2,.09,.56,.96,'#546877');
      }
      if (shelter) {
        for (const dx of [-1.52,1.52]) {
          box(center+dx,1.8,.14,.14,0,2.69,metal);
          box(center+dx,1.22,.13,1.46,2.51,2.68,metal);
        }
        shelters.push({vault:[x+scale*(center*c-1.15*s)/92300,y+scale*(center*s+1.15*c)/110930,
          angle*Math.PI/180,3.6*scale,1.7*scale,2.51*scale,.29*scale,.12*scale]});
      }
    }
    if (!map.getSource('street-stops')) {
      map.addSource('street-stops',{type:'geojson',data:{type:'FeatureCollection',features:[]},maxzoom:18,tolerance:0});
      structures('stop-signs','street-stops',15);
    }
    map.getSource<GeoJSONSource>('street-stops')?.setData({type:'FeatureCollection',features});
    pickRoofs();
  }

  tracks.then(data=>{
    if (signal.aborted) return;
    trackData=data;
    rails();
    if (map.getZoom()>=15) loadStructures();
  });

  // Bus stops in view, each with its place in bus-stops.json.
  return (stops:{index:number,stop:Stop}[])=>{
    rails();
    visible=stops;
    if (map.getZoom()<15) return;
    loadStructures();
    if (furniture || !stops.length) return streetStops();
    if (loading) return;
    loading=true;
    load<number[]>('/stop-furniture.json').then(data=>{ furniture=data; }).finally(()=>{loading=false;streetStops();});
  };
}
