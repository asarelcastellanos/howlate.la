import { stopColors } from './busColor';
import type { Map, GeoJSONSource, ExpressionSpecification, FilterSpecification } from 'maplibre-gl';
import { roofs, type Roof } from './roofs';
import type { Stop } from './details';

type Solid={type:"Feature",geometry:{type:"Polygon",coordinates:number[][][]},properties:{base:number,height:number,color:string}};

// Keep a visible floor at city scale, then follow the physical track width.
function bedWidth(edge:number):ExpressionSpecification {
  return ['interpolate',['exponential',2],['zoom'],9,4+edge,12,5+edge,14,6+edge,
    16,7+edge,17,9+edge,18,16+edge,21,128+edge];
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
    }},id==='tube' ? 'street-halo':'curved-roofs');
  };

  function rails() {
    const lines=['A','B','C','D','E','K'].filter(hasLine);
    if (!map.getSource('trackwork')) {
      if (!lines.length) return;
      map.addSource('trackwork',{type:'geojson',data:'/rail-infrastructure.json',maxzoom:20,tolerance:0});
      map.addSource('tunnel-labels',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      map.getSource<GeoJSONSource>('trackwork')!.getData().then(data=>{
        if (signal.aborted || data.type!=='FeatureCollection') return;
        const portalCenters:[number,number][]=[];
        for(const {properties:p} of data.features) {
          if(p?.vault) {
            stations.push({vault:p.vault,lines:p.lines,portal:p.kind==='portal'});
            if (p.kind==='portal') portalCenters.push([p.vault[0],p.vault[1]]);
          }
        }
        // Keep UNDERGROUND labels clear of tunnel portals by trimming nearby ends.
        const clear = (p:number[]) => portalCenters.every(([px,py])=>Math.hypot((p[0]-px)*92300,(p[1]-py)*110930)>=55);
        const labelFeatures:GeoJSON.Feature<GeoJSON.LineString>[]=[];
        for (const {geometry,properties:p} of data.features) {
          if (p?.kind!=='tunnel' || geometry.type!=='LineString') continue;
          let run:number[][]=[];
          const flush = () => {
            if (run.length>=2) {
              let length=0;
              for (let i=1;i<run.length;i++) length+=Math.hypot((run[i][0]-run[i-1][0])*92300,(run[i][1]-run[i-1][1])*110930);
              if (length>=25) labelFeatures.push({type:'Feature',properties:{lines:p.lines},geometry:{type:'LineString',coordinates:run}});
            }
            run=[];
          };
          for (let i=0;i<geometry.coordinates.length;i++) {
            const pt=geometry.coordinates[i];
            if (clear(pt)) {
              if (i>0 && !clear(geometry.coordinates[i-1])) {
                // Step in from the portal boundary so long segments keep their interior.
                const prev=geometry.coordinates[i-1];
                const len=Math.hypot((pt[0]-prev[0])*92300,(pt[1]-prev[1])*110930);
                if (len>60) {
                  let lo=0,hi=1;
                  for (let k=0;k<8;k++) {
                    const m=(lo+hi)/2;
                    if (clear([prev[0]+(pt[0]-prev[0])*m,prev[1]+(pt[1]-prev[1])*m])) hi=m; else lo=m;
                  }
                  run.push([prev[0]+(pt[0]-prev[0])*hi,prev[1]+(pt[1]-prev[1])*hi]);
                }
              }
              run.push(pt);
            } else {
              if (run.length) {
                const prev=geometry.coordinates[i-1];
                const len=Math.hypot((pt[0]-prev[0])*92300,(pt[1]-prev[1])*110930);
                if (len>60) {
                  let lo=0,hi=1;
                  for (let k=0;k<8;k++) {
                    const m=(lo+hi)/2;
                    if (clear([prev[0]+(pt[0]-prev[0])*m,prev[1]+(pt[1]-prev[1])*m])) lo=m; else hi=m;
                  }
                  run.push([prev[0]+(pt[0]-prev[0])*lo,prev[1]+(pt[1]-prev[1])*lo]);
                }
                flush();
              }
            }
          }
          flush();
        }
        map.getSource<GeoJSONSource>('tunnel-labels')?.setData({type:'FeatureCollection',features:labelFeatures});
        map.triggerRepaint();
      });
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
      map.addLayer({id:'tunnel-label',type:'symbol',source:'tunnel-labels',minzoom:14,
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
    const served:FilterSpecification=['any',...lines.map((line):ExpressionSpecification=>['in',line,['get','lines']])];
    for (const kind of ['track','tunnel']) {
      const visible=mode==='All levels' || (mode==='Underground')===(kind==='tunnel');
      for (const layer of ['lip','shadow','floor']) {
        const id=kind+'-'+layer;
        map.setFilter(id,['all',served,['==',['get','kind'],kind]]);
        map.setLayoutProperty(id,'visibility',visible?'visible':'none');
      }
    }
    map.setFilter('tunnel-label',served);
    map.setLayoutProperty('tunnel-label','visibility',mode==='All levels'?'visible':'none');
    map.setFilter('platforms',['all',served,['in',['get','kind'],['literal',['deck','edge','canopy']]]]);
    map.setFilter('portals',['all',served,['in',['get','kind'],['literal',['wall']]]]);
    map.setFilter('tube',['all',served,['==',['get','kind'],'cutaway']]);
  }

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
