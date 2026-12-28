import { stopColors } from './busColor';
import type { Map, GeoJSONSource, ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import { roofs, type Roof } from './roofs';
import routes from './routes.json';
import type { Stop } from './details';

type Solid={type:"Feature",geometry:{type:"Polygon",coordinates:number[][][]},properties:{base:number,height:number,color:string}};

// At LA's latitude a metre spans about four CSS pixels at zoom 18.
function metres(width:number):ExpressionSpecification {
  return ['interpolate',['exponential',2],['zoom'],15,width*1.1,16,width*1.1,17,width*2.02,21,width*32.32];
}

export type Level = 'All levels'|'Surface'|'Underground';
export function infrastructure(map:Map,signal:AbortSignal,hasLine:(line:string)=>boolean,level:()=>Level) {
  let railFilter='';
  const stations:Roof[]=[];
  let shelters:Roof[]=[];
  map.addLayer(roofs(map,()=>[
    ...stations.filter(r=>(r.portal || level()!=='Underground') && [...r.lines!].some(hasLine)),
    ...(level()==='Underground' ? [] : shelters),
  ]),'buildings-3d');
  let furniture:Record<string,[number,number,number,number]>|undefined;
  let loading=false;
  let visible:Stop[]=[];
  const structures = (id:string,source:string,minzoom:number)=>{
    const elevation=(key:string):ExpressionSpecification=>id==='platforms'
      ? ['interpolate',['linear'],['zoom'],15,['*',2,['get',key]],18,['get',key]]
      : ['get',key];
    map.addLayer({id,source,type:'fill-extrusion',minzoom,paint:{
      'fill-extrusion-color':['get','color'],'fill-extrusion-base':elevation('base'),
      'fill-extrusion-height':elevation('height'),'fill-extrusion-vertical-gradient':false,
    }},id==='tube' || id==='steel' ? 'street-halo':'curved-roofs');
  };

  function rails() {
    const lines=['A','B','C','D','E','K'].filter(hasLine);
    if (!map.getSource('trackwork')) {
      if (!lines.length) return;
      map.addSource('trackwork',{type:'geojson',data:'/rail-infrastructure.json',maxzoom:20,tolerance:0});
      map.getSource<GeoJSONSource>('trackwork')!.getData().then(data=>{
        if (signal.aborted || data.type!=='FeatureCollection') return;
        for(const {properties:p} of data.features) {
          if(p?.vault) stations.push({vault:p.vault,lines:p.lines,portal:p.kind==='portal'});
        }
        map.triggerRepaint();
      });
      // A single shared stroke prevents the last route drawn from winning.
      for (const id of ['overview-rail','shared-base','shared-stripe','underground']) {
        map.addLayer({id,type:'line',source:'trackwork',maxzoom:16,
          paint:id==='underground' ? {'line-color':'#fff','line-width':1.6,'line-dasharray':[2,3]} :
            {'line-color':'#697683','line-width':id==='overview-rail' ? 4 : ['interpolate',['linear'],['zoom'],9,5,14,8,16,9],
              ...(id==='shared-stripe' ? {'line-dasharray':[1.8,1.8]} : {})}
        },'street-halo');
      }
      for(const [id,width,color,offset] of [
        ['route-bed',3.95,'#666',0],['second-bed',1.975,'#666',.9875],
        ['ballast',2.75,'#b4ada4',0],['ties',2.65,'#776f68',0],
        ['west-rail',.19,'#343c44',-.7175],['east-rail',.19,'#343c44',.7175],
      ] as const) {
        map.addLayer({id,type:'line',source:'trackwork',minzoom:15,
          paint:{'line-color':color,'line-width':metres(width),'line-offset':metres(offset),
            ...(id.endsWith('ties') ? {'line-dasharray':[.1,.2]} : {})}
        },'street-halo');
      }
      map.addLayer({id:'tunnel-label',type:'symbol',source:'trackwork',minzoom:14,
        layout:{'symbol-placement':'line','symbol-spacing':430,'text-field':'UNDERGROUND',
          'text-font':['Noto Sans Bold'],'text-size':10,'text-letter-spacing':.1,
          'text-offset':[0,1.45],'text-padding':18},
        paint:{'text-color':'#344c5c','text-halo-color':'#ffffff','text-halo-width':2}
      },'shared-stops');
      structures('platforms','trackwork',15);
      structures('portals','trackwork',16);
      structures('tube','trackwork',16);

    }
    const mode=level();
    if (railFilter===mode+lines.join('')) return;
    railFilter=mode+lines.join('');
    map.setPaintProperty('tube','fill-extrusion-opacity',mode==='Underground' ? .15 : .62);
    map.setLayoutProperty('platforms','visibility',mode==='Underground'?'none':'visible');
    map.setLayoutProperty('tube','visibility',mode==='Surface'?'none':'visible');
    map.setLayoutProperty('underground','visibility',mode==='Surface'?'none':'visible');
    const served:FilterSpecification=['any',...lines.map((line):ExpressionSpecification=>['in',line,['get','lines']])];
    const shared:FilterSpecification=['in',['get','lines'],['literal',
      ['AE','BD','CK'].filter(pair=>[...pair].every(hasLine))]];
    const active=routes.filter(route=>route.rail && hasLine(route.line));
    function paint(order:typeof active) {
      let color:string|ExpressionSpecification='#697683';
      for (const route of order) {
        color=['case',['in',route.line,['get','lines']],route.color,color];
      }
      return color;
    }
    const first=paint(active), second=paint([...active].reverse());
    const line:FilterSpecification=mode==='All levels' ? ['==',['geometry-type'],'LineString'] :
      ['==',['get','kind'],mode==='Surface'?'track':'tunnel'];
    const tunnel:FilterSpecification=['==',['get','kind'],'tunnel'];
    for (const id of ['shared-base','shared-stripe','second-bed']) {
      map.setFilter(id,['all',line,shared]);
      map.setPaintProperty(id,'line-color',id==='shared-base'?first:second);
    }
    map.setPaintProperty('route-bed','line-color',first);
    map.setPaintProperty('overview-rail','line-color',first);
    for(const id of ['overview-rail','route-bed','west-rail','east-rail','ballast','ties']) map.setFilter(id,['all',served,line]);
    map.setFilter('underground',['all',served,tunnel]);
    map.setFilter('tunnel-label',['all',served,tunnel]);
    map.setLayoutProperty('tunnel-label','visibility',mode==='All levels'?'visible':'none');
    map.setFilter('platforms',['all',served,['in',['get','kind'],['literal',['deck','edge','canopy']]]]);
    map.setFilter('portals',['all',served,['in',['get','kind'],['literal',['wall']]]]);
    map.setFilter('tube',['all',served,['==',['get','kind'],'cutaway']]);
  }

  // Only extrude the steel in street views. The same rails stay legible as
  // map-scale lines while zooming and before the local geometry has loaded.
  function steel() {
    if (signal.aborted || map.getZoom()<18 || !map.getSource('trackwork')) return;
    const features:Solid[]=[];
    for (const f of map.querySourceFeatures('trackwork',{filter:['==',['geometry-type'],'LineString']})) {
      if(level()!=='All levels' && (level()==='Underground')!==(f.properties.kind==='tunnel')) continue;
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
    if (signal.aborted || map.getZoom()<15) return;
    const features:Solid[]=[];
    shelters=[];
    // Grow smoothly toward a legible silhouette at neighborhood scale.
    // The generator reserves space for the full 4.25x footprint.
    const zoom=map.getZoom();
    const scale=Math.min(4.25,1.7*2**((19-zoom)*(zoom<19 ? .64 : .18)));
    for (const {point:[x,y],rail,lines} of visible) {
      if (rail) continue;
      const [angle,shelter,bench,side]=furniture?.[[Math.round(x*1e5),Math.round(y*1e5)].join(',')] ?? [0,0,0,1];
      if (!side) continue;
      const c=Math.cos(angle*Math.PI/180),s=Math.sin(angle*Math.PI/180);
      function box(dx:number,dy:number,w:number,l:number,base:number,height:number,color:string) {
        const radius=Math.min(.13,w*.48,l*.48);
        const ring=Array.from({length:16},(_,i)=>{
          const angle=i*Math.PI/8;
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
      map.addSource('street-stops',{type:'geojson',data:{type:'FeatureCollection',features:[]},maxzoom:21,tolerance:0});
      structures('stop-signs','street-stops',15);
    }
    map.getSource<GeoJSONSource>('street-stops')?.setData({type:'FeatureCollection',features});
  }

  return (stops:Stop[])=>{
    rails();
    steel();
    visible=stops;
    if (map.getZoom()<15 || loading) return;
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
