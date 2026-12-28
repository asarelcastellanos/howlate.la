import type { Map, GeoJSONSource, ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import routes from './routes.json';
import type { Stop } from './details';

type Solid={type:"Feature",geometry:{type:"Polygon",coordinates:number[][][]},properties:{base:number,height:number,color:string}};

// At LA's latitude a metre spans about four CSS pixels at zoom 18.
function metres(width:number):ExpressionSpecification {
  return ['interpolate',['exponential',2],['zoom'],15,width*.505,21,width*32.32];
}

export function infrastructure(map:Map,signal:AbortSignal,hasLine:(line:string)=>boolean) {
  let railFilter='';
  let furniture:Record<string,[number,number,number]>|undefined;
  let loading=false;
  let visible:Stop[]=[];
  const layers=['route-bed','fallback','ballast','ties','west-rail','east-rail','tunnels','platforms'];
  const structures = (id:string,source:string,minzoom:number)=>{
    map.addLayer({id,source,type:'fill-extrusion',minzoom,paint:{
      'fill-extrusion-color':['get','color'],'fill-extrusion-base':['get','base'],
      'fill-extrusion-height':['get','height'],'fill-extrusion-vertical-gradient':false,
    }},'stops');
  };

  function rails() {
    if (map.getZoom()<16 && !map.getSource('trackwork')) return;
    const lines=['A','B','C','D','E','K'].filter(hasLine);
    if (!map.getSource('trackwork')) {
      if (!lines.length) return;
      map.addSource('trackwork',{type:'geojson',data:'/rail-infrastructure.json',maxzoom:20,tolerance:0});
      for(const [id,width,color,offset] of [
        ['route-bed',3.8,'#666',0],['fallback',1,'#666',0],
        ['ballast',3.25,'#b4ada4',0],['ties',2.65,'#776f68',0],
        ['west-rail',.19,'#343c44',-.7175],['east-rail',.19,'#343c44',.7175],
        ['tunnels',1.3,'#777e89',0],
      ] as const) {
        map.addLayer({id,type:'line',source:'trackwork',minzoom:16,
          paint:{'line-color':color,'line-width':metres(width),'line-offset':metres(offset),
            ...(id==='ties' ? {'line-dasharray':[.1,.2]} : id==='tunnels' ? {'line-dasharray':[2,2]} : {})}
        },'stops');
      }
      structures('platforms','trackwork',16);
    }
    if (railFilter===lines.join('')) return;
    railFilter=lines.join('');
    const served:FilterSpecification=['any',...lines.map((line):ExpressionSpecification=>['in',line,['get','lines']])];
    for(const id of layers) {
      if (id==='route-bed' || id==='tunnels' || id==='fallback') {
        let color:string|ExpressionSpecification='#697683';
        for (const route of routes) {
          if (route.rail && hasLine(route.line)) color=['case',['in',route.line,['get','lines']],route.color,color];
        }
        map.setPaintProperty(id,'line-color',color);
      }
      const kind:FilterSpecification=id==='platforms' ? ['==',['geometry-type'],'Polygon'] :
        ['==',['get','kind'],id==='tunnels'?'tunnel':id==='fallback'?'fallback':'track'];
      map.setFilter(id,['all',served,kind]);
    }
  }

  // Only extrude the steel in street views. The same rails stay legible as
  // map-scale lines while zooming and before the local geometry has loaded.
  function steel() {
    if (signal.aborted || map.getZoom()<18 || !map.getSource('trackwork')) return;
    const features:Solid[]=[];
    for (const f of map.querySourceFeatures('trackwork',{filter:['==',['get','kind'],'track']})) {
      if (![...String(f.properties.lines)].some(hasLine)) continue;
      const paths=f.geometry.type==='LineString' ? [f.geometry.coordinates] :
        f.geometry.type==='MultiLineString' ? f.geometry.coordinates : [];
      for (const path of paths) {
        for (let i=1;i<path.length;i++) {
          const [x,y]=path[i-1], [u,v]=path[i];
          const dx=(u-x)*92300,dy=(v-y)*110930;
          const length=Math.hypot(dx,dy);
          if (length<.01) continue;
          for (const side of [-1,1]) {
            const offset=(a:number,b:number,d:number)=>[a-dy/length*d/92300,b+dx/length*d/110930];
            const left=side*.7175-.092,right=side*.7175+.092;
            const ring=[offset(x,y,left),offset(u,v,left),offset(u,v,right),offset(x,y,right)];
            ring.push(ring[0]);
            features.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},
              properties:{base:0,height:.16,color:'#515962'}});
          }
        }
      }
    }
    if (!map.getSource('steel')) {
      map.addSource('steel',{type:'geojson',data:{type:'FeatureCollection',features:[]},maxzoom:21,tolerance:0});
      structures('steel','steel',18);
    }
    map.getSource<GeoJSONSource>('steel')?.setData({type:'FeatureCollection',features});
  }

  map.on('sourcedata',event=>{
    if (event.sourceId==='trackwork' && event.isSourceLoaded && !map.isMoving()) steel();
  });

  function streetStops() {
    if (signal.aborted || map.getZoom()<18) return;
    const features:Solid[]=[];
    for (const {point:[x,y],rail} of visible) {
      if (rail) continue;
      const [angle,shelter,bench]=furniture?.[[Math.round(x*1e5),Math.round(y*1e5)].join(',')] ?? [0,0,0];
      const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
      function box(dx:number,dy:number,w:number,l:number,base:number,height:number,color:string) {
        const ring=[[-1,-1],[1,-1],[1,1],[-1,1],[-1,-1]].map(([i,j])=>{
          const u=dx+i*w/2,v=dy+j*l/2;
          return [x+(u*c-v*s)/92300,y+(u*s+v*c)/110930];
        });
        features.push({type:'Feature',geometry:{type:'Polygon',coordinates:[ring]},properties:{base,height,color}});
      }
      const metal='#354453';
      box(0,0,.14,.14,0,3.15,metal);
      box(0,0,.68,.16,2.2,3.25,'#fafafa');
      box(0,0,.7,.18,2.92,3.3,'#202428');
      box(0,0,.7,.18,2.16,2.4,'#ee7625');
      if (bench) {
        for(const x of [1.5,2.9]) box(x,0,.13,.44,0,.48,metal);
        box(2.2,0,2,.55,.48,.61,'#677584');
        box(2.2,.25,2,.1,.61,1,metal);
      }
      if (shelter) {
        for (const x of [.65,3.75]) box(x,.5,.15,.15,0,2.8,metal);
        box(3.75,0,.14,1.1,.15,2.75,metal);
        box(2.2,0,3.9,1.65,2.75,2.94,metal);
        box(2.2,0,3.7,1.45,2.94,3,'#b9c7cd');
      }
    }
    if (!map.getSource('street-stops')) {
      map.addSource('street-stops',{type:'geojson',data:{type:'FeatureCollection',features:[]},maxzoom:21,tolerance:0});
      structures('stop-signs','street-stops',18);
    }
    map.getSource<GeoJSONSource>('street-stops')?.setData({type:'FeatureCollection',features});
  }

  return (stops:Stop[])=>{
    rails();
    steel();
    visible=stops;
    if (map.getZoom()<18 || loading) return;
    if (furniture) return streetStops();
    if (!stops.some(s=>!s.rail)) return;
    loading=true;
    fetch('/stop-furniture.json',{signal}).then(async response=>{
      if (response.ok) furniture=await response.json();
    }).catch(()=>{
      // Keep the stop pole and retry furniture after the next move.
      furniture=undefined;
    }).finally(()=>{loading=false;streetStops();});
  };
}
