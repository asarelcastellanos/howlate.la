import type { Stop } from './details';
import type { Map as LibreMap } from 'maplibre-gl';
import type { Vehicle } from './live';
import { heading, matchTrack, movingBackward, offset, position } from './motion';
import { overheadScale } from './mapVehicles';
import { badge } from './railBadge';
import stations from './stations.json' with {type:'json'};

const shortName=(name:string)=>name==='Union Station' ? name : name.replace(/ Station$/,'');
const platforms=new WeakMap<number[][],{name:string,distance:number}[]>();

export function trainCaption(v:Vehicle,now:number) {
  if (!v.rail) return;
  const path=v.motion.track.points;
  let stops=platforms.get(path);
  if (!stops) {
    stops=stations.flatMap(station=>{
      if (!station.lines.includes(v.line)) return [];
      const match=matchTrack([path],station.point,100);
      return match ? [{name:shortName(station.name),distance:match.distance}] : [];
    }).sort((a,b)=>a.distance-b.distance);
    platforms.set(path,stops);
  }
  const here=offset(v.motion,now);
  const at=stops.find(s=>Math.abs(s.distance-here)<=65);
  if (at) return 'At '+at.name;
  if (v.direction===undefined || movingBackward(v.motion,now)) return;
  const next=stops.find(s=>s.distance>here);
  if (next) return 'Next: '+next.name+', '+Math.max(.1,(next.distance-here)/1609.344).toFixed(1)+' mi';
}

export type Box={left:number,right:number,top:number,bottom:number};
export type VehicleFootprint={box:Box,parts:Box[],cx:number,cy:number};

const pillHeight=24;
const overlaps=(a:Box,b:Box,pad=3)=>a.left<b.right+pad && b.left<a.right+pad && a.top<b.bottom+pad && b.top<a.bottom+pad;
const overlapsAny=(a:Box,list:Box[],pad=3)=>{
  for (let i=0;i<list.length;i++) if (overlaps(a,list[i],pad)) return true;
  return false;
};

function boxDistance(a:Box,b:Box) {
  const dx=Math.max(0,a.left-b.right,b.left-a.right);
  const dy=Math.max(0,a.top-b.bottom,b.top-a.bottom);
  return Math.hypot(dx,dy);
}

function minDistanceToParts(area:Box,parts:Box[]) {
  let best=Infinity;
  for (let i=0;i<parts.length;i++) {
    const d=boxDistance(area,parts[i]);
    if (d<best) best=d;
  }
  return best;
}

// Split an overhead vehicle icon into tight sub-boxes along its heading so diagonal trains do not claim an empty square.
function iconFootprint(v:Vehicle,now:number,x:number,y:number,zoom:number,bearing:number):VehicleFootprint {
  const angle=(heading(v.motion,now)-bearing)*Math.PI/180;
  const sin=Math.sin(angle), cos=Math.cos(angle);
  const scale=overheadScale(zoom);
  const halfW=11*scale;
  const halfL=(v.rail?24:20)*scale;
  const count=v.rail?3:2;
  const segHalfL=halfL/count;
  const dx=Math.abs(halfW*cos)+Math.abs(segHalfL*sin);
  const dy=Math.abs(halfW*sin)+Math.abs(segHalfL*cos);
  const parts:Box[]=[];
  const box:Box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
  for (let i=0;i<count;i++) {
    const along=-halfL+(2*i+1)*segHalfL;
    const px=x+along*sin, py=y-along*cos;
    const part={left:px-dx,right:px+dx,top:py-dy,bottom:py+dy};
    parts.push(part);
    box.left=Math.min(box.left,part.left);
    box.right=Math.max(box.right,part.right);
    box.top=Math.min(box.top,part.top);
    box.bottom=Math.max(box.bottom,part.bottom);
  }
  return {box,parts,cx:x,cy:y};
}

// Local clearance around the visual center keeps labels snug against diagonal trains.
function localExtent(parts:Box[],cx:number,cy:number,fallback:Box) {
  let top=Infinity,bottom=-Infinity,left=Infinity,right=-Infinity;
  for (const p of parts) {
    if (cx>=p.left-14 && cx<=p.right+14) {
      top=Math.min(top,p.top);
      bottom=Math.max(bottom,p.bottom);
    }
    if (cy>=p.top-14 && cy<=p.bottom+14) {
      left=Math.min(left,p.left);
      right=Math.max(right,p.right);
    }
  }
  return {
    top:Number.isFinite(top)?top:fallback.top,
    bottom:Number.isFinite(bottom)?bottom:fallback.bottom,
    left:Number.isFinite(left)?left:fallback.left,
    right:Number.isFinite(right)?right:fallback.right,
  };
}

type Side='top'|'bottom'|'left'|'right';
type Candidate={slot:number,left:number,top:number,side:Side};

function candidates(cx:number,cy:number,extent:{left:number,right:number,top:number,bottom:number},width:number,w:number,gap:number):Candidate[] {
  const clampX=(raw:number)=>{
    const clamped=Math.max(4,Math.min(w-width-4,raw));
    // Refuse to clamp a label far away from its anchor.
    return cx>=clamped-14 && cx<=clamped+width+14 ? clamped : raw;
  };
  const mid=clampX(cx-width/2);
  const topY=extent.top-pillHeight-gap;
  const botY=extent.bottom+gap;
  const midY=cy-pillHeight/2;
  return [
    {slot:0,left:mid,top:topY,side:'top'},
    {slot:1,left:mid,top:botY,side:'bottom'},
    {slot:2,left:extent.right+gap,top:midY,side:'right'},
    {slot:3,left:extent.left-width-gap,top:midY,side:'left'},
    {slot:4,left:clampX(cx-14),top:topY,side:'top'},
    {slot:5,left:clampX(cx-width+14),top:topY,side:'top'},
    {slot:6,left:clampX(cx-14),top:botY,side:'bottom'},
    {slot:7,left:clampX(cx-width+14),top:botY,side:'bottom'},
  ];
}

// Draw a rounded pill with a small pointer toward its station or train.
function drawPill(ctx:CanvasRenderingContext2D,area:Box,side:Side,ax:number,ay:number) {
  const {left:a,top:b,right,bottom}=area;
  const width=right-a, height=bottom-b, r=height/2;
  const tip=4.5, halfBase=4;
  ctx.beginPath();
  ctx.roundRect(a,b,width,height,r);
  if (side==='top') {
    const px=Math.max(a+r,Math.min(right-r,ax));
    ctx.moveTo(px-halfBase,bottom-1);
    ctx.lineTo(px,bottom+tip);
    ctx.lineTo(px+halfBase,bottom-1);
  } else if (side==='bottom') {
    const px=Math.max(a+r,Math.min(right-r,ax));
    ctx.moveTo(px-halfBase,b+1);
    ctx.lineTo(px,b-tip);
    ctx.lineTo(px+halfBase,b+1);
  } else if (side==='right') {
    const py=Math.max(b+7,Math.min(bottom-7,ay));
    ctx.moveTo(a+1,py-halfBase);
    ctx.lineTo(a-tip,py);
    ctx.lineTo(a+1,py+halfBase);
  } else {
    const py=Math.max(b+7,Math.min(bottom-7,ay));
    ctx.moveTo(right-1,py-halfBase);
    ctx.lineTo(right+tip,py);
    ctx.lineTo(right-1,py+halfBase);
  }
  ctx.closePath();
}

type Placed={
  key:string;
  lines:string[];
  text:string;
  width:number;
  slot:number;
  side:Side;
  dx:number;
  dy:number;
  area:Box;
  ax:number;
  ay:number;
  stop?:Stop;
  trainId?:string;
};

type Memory={slot:number,full:boolean,seenAt:number,changedAt:number};

export function railLabels(map:LibreMap,visibleStations:()=>Stop[],obstacles?:()=>Box[]) {
  const hits:{area:Box,stop:Stop}[]=[];
  const streets=map.getStyle().layers.filter(l=>l.type==='symbol' && l.source==='openmaptiles').map(l=>l.id);
  const canvas=document.createElement('canvas');
  canvas.className='rail-labels';
  canvas.setAttribute('aria-hidden','true');
  map.getCanvasContainer().append(canvas);
  const ctx=canvas.getContext('2d')!;

  const memory=new Map<string,Memory>();
  const streetCache=new Map<string,boolean>();
  let streetCamera='';
  let lastLayout=0;
  let lastCamera='';
  let lastFollowing='';
  let lastStationKey='';
  let placed:Placed[]=[];
  let destroyed=false;

  const invalidate=()=>{ lastLayout=0; };
  map.on('moveend',invalidate);

  function clear() {
    hits.length=0;
    placed=[];
    const {clientWidth:w,clientHeight:h}=map.getCanvas();
    ctx.clearRect(0,0,w,h);
  }

  function destroy() {
    if (destroyed) return;
    destroyed=true;
    map.off('moveend',invalidate);
    hits.length=0;
    placed=[];
    memory.clear();
    streetCache.clear();
    canvas.remove();
  }

  map.once('remove',destroy);

  function sizeCanvas(w:number,h:number,ratio:number) {
    const rw=Math.round(w*ratio), rh=Math.round(h*ratio);
    if (canvas.width!==rw || canvas.height!==rh) {
      canvas.width=rw;
      canvas.height=rh;
    }
    ctx.setTransform(ratio,0,0,ratio,0,0);
  }

  function paint(items:Placed[],w:number,h:number) {
    ctx.clearRect(0,0,w,h);
    hits.length=0;
    for (const item of items) {
      if (item.stop) hits.push({area:item.area,stop:item.stop});
      drawPill(ctx,item.area,item.side,item.ax,item.ay);
      ctx.fillStyle='white';
      ctx.shadowColor='#16243255';
      ctx.shadowBlur=4;
      ctx.fill();
      ctx.shadowBlur=0;
      if (item.text) {
        ctx.font=item.stop?'bold 12px system-ui':'600 12px system-ui';
        ctx.fillStyle='#172027';
        ctx.textAlign='left';
        ctx.textBaseline='middle';
        ctx.fillText(item.text,item.area.left+20*item.lines.length+5,item.area.top+12);
      }
      item.lines.forEach((line,i)=>badge(ctx,line,item.area.left+11+20*i,item.area.top+12));
    }
  }

  function draw(fleet:Vehicle[],now:number,models:Map<string,VehicleFootprint>|undefined,following:string) {
    if (destroyed) return;
    const {clientWidth:w,clientHeight:h}=map.getCanvas();
    if (!w || !h) return;
    sizeCanvas(w,h,map.getPixelRatio());

    const zoom=map.getZoom();
    const center=map.getCenter();
    const cameraKey=`${zoom.toFixed(2)}|${map.getPitch().toFixed(1)}|${map.getBearing().toFixed(1)}|${center.lng.toFixed(5)}|${center.lat.toFixed(5)}`;
    if (cameraKey!==streetCamera) {
      streetCamera=cameraKey;
      streetCache.clear();
    }

    const stationList=visibleStations();
    const stationKey=stationList.map(s=>s.name).join('|');
    const perfNow=performance.now();
    const moving=map.isMoving();
    const cadence=moving ? 120 : 180;
    const needLayout=!lastLayout || perfNow-lastLayout>=cadence || following!==lastFollowing ||
      stationKey!==lastStationKey || (!moving && cameraKey!==lastCamera);

    // Fast path: keep existing label slots anchored smoothly to moving trains and panning maps.
    if (!needLayout && placed.length) {
      const trainById=new Map<string,Vehicle>();
      for (const v of fleet) if (v.rail) trainById.set(v.id,v);
      const updated:Placed[]=[];
      for (const item of placed) {
        let ax=item.ax, ay=item.ay;
        if (item.stop) {
          const pt=map.project(item.stop.point as [number,number]);
          ax=pt.x; ay=pt.y;
        } else if (item.trainId) {
          const v=trainById.get(item.trainId);
          if (!v) continue;
          const fp=models?.get(v.id);
          if (fp) { ax=fp.cx; ay=fp.cy; }
          else {
            const [lng,lat]=position(v.motion,now);
            const pt=map.project([lng,lat]);
            ax=pt.x; ay=pt.y;
          }
        }
        const left=ax+item.dx, top=ay+item.dy;
        const area={left,right:left+item.width,top,bottom:top+pillHeight};
        if (area.right<0 || area.left>w || area.bottom<0 || area.top>h) continue;
        updated.push({...item,ax,ay,area});
      }
      paint(updated,w,h);
      return;
    }

    lastLayout=perfNow;
    lastCamera=cameraKey;
    lastFollowing=following;
    lastStationKey=stationKey;

    const vehicleBoxes:Box[]=[];
    const trains:{v:Vehicle,fp:VehicleFootprint}[]=[];
    const bearing=map.getBearing();
    for (const v of fleet) {
      const [lng,lat]=position(v.motion,now);
      const {x,y}=map.project([lng,lat]);
      if (x<-40 || x>w+40 || y<-40 || y>h+40) continue;
      const fp=models ? models.get(v.id) : iconFootprint(v,now,x,y,zoom,bearing);
      if (!fp) continue;
      for (const p of fp.parts) vehicleBoxes.push(p);
      if (v.rail) trains.push({v,fp});
    }

    const uiBoxes:Box[]=obstacles ? obstacles() : [];
    const labelBoxes:Box[]=[];
    const labelPad=zoom<12 ? 10 : 5;
    const nextPlaced:Placed[]=[];

    // Cache street-symbol checks per camera position and skip them during active pan/zoom.
    function hitsStreet(cacheKey:string,area:Box) {
      if (moving || !streets.length) return false;
      let hit=streetCache.get(cacheKey);
      if (hit===undefined) {
        hit=map.queryRenderedFeatures([[area.left,area.top],[area.right,area.bottom]],{layers:streets}).length>0;
        streetCache.set(cacheKey,hit);
      }
      return hit;
    }

    function place(
      key:string,
      lines:string[],
      caption:string|undefined,
      ax:number,
      ay:number,
      ownParts:Box[],
      extent:{left:number,right:number,top:number,bottom:number},
      followed:boolean,
      stop?:Stop,
      trainId?:string,
    ) {
      const prev=memory.get(key);
      ctx.font=stop?'bold 12px system-ui':'600 12px system-ui';
      const variants:string[]=caption
        ? (prev && !prev.full && !followed && perfNow-prev.changedAt<500 ? [''] : [caption,''])
        : [''];
      const gap=stop?5:6;
      const maxTether=stop?18:22;

      for (const text of variants) {
        const icons=20*lines.length;
        const width=icons+(text ? 14+ctx.measureText(text).width : 2);
        const all=candidates(ax,ay,extent,width,w,gap);
        // Prefer the previous slot so labels do not jump while moving.
        const order=prev ? [all[prev.slot],...all.filter(c=>c.slot!==prev.slot)] : all;
        const tiers=stop ? [true,false] : [false];

        for (const avoidStreets of tiers) {
          const fit=order.find(c=>{
            const area={left:c.left,right:c.left+width,top:c.top,bottom:c.top+pillHeight};
            if (area.left<4 || area.top<4 || area.right>w-4 || area.bottom>h-4) return false;
            if (overlapsAny(area,ownParts,2)) return false;
            if (!followed && minDistanceToParts(area,ownParts)>maxTether) return false;
            if (overlapsAny(area,uiBoxes,4)) {
              if (!followed) return false;
            }
            if (followed) return !overlapsAny(area,uiBoxes,2);
            if (overlapsAny(area,labelBoxes,labelPad)) return false;
            if (overlapsAny(area,vehicleBoxes,3)) return false;
            if (avoidStreets && hitsStreet(`${key}:${c.slot}:${text?1:0}`,area)) return false;
            return true;
          });
          if (!fit) continue;
          const area={left:fit.left,right:fit.left+width,top:fit.top,bottom:fit.top+pillHeight};
          labelBoxes.push(area);
          const isFull=Boolean(text);
          const changed=!prev || prev.slot!==fit.slot || prev.full!==isFull;
          memory.set(key,{
            slot:fit.slot,
            full:isFull,
            seenAt:perfNow,
            changedAt:changed ? perfNow : prev.changedAt,
          });
          nextPlaced.push({
            key,lines,text,width,slot:fit.slot,side:fit.side,
            dx:fit.left-ax,dy:fit.top-ay,area,ax,ay,stop,trainId,
          });
          return;
        }
      }
      // Last-resort guarantee: a followed train always keeps its label, even if UI chrome is tight.
      if (followed) {
        const text=caption ?? '';
        const icons=20*lines.length;
        const width=icons+(text ? 14+ctx.measureText(text).width : 2);
        const all=candidates(ax,ay,extent,width,w,gap);
        const fit=all.find(c=>{
          const area={left:c.left,right:c.left+width,top:c.top,bottom:c.top+pillHeight};
          return area.left>=4 && area.top>=4 && area.right<=w-4 && area.bottom<=h-4 && !overlapsAny(area,ownParts,1);
        }) ?? all[0];
        const left=Math.max(4,Math.min(w-width-4,fit.left));
        const top=Math.max(4,Math.min(h-pillHeight-4,fit.top));
        const area={left,right:left+width,top,bottom:top+pillHeight};
        labelBoxes.push(area);
        nextPlaced.push({
          key,lines,text,width,slot:fit.slot,side:fit.side,
          dx:left-ax,dy:top-ay,area,ax,ay,trainId,
        });
      }
    }

    const selected=trains.find(t=>t.v.id===following);
    if (selected) {
      const {v,fp}=selected;
      const extent=localExtent(fp.parts,fp.cx,fp.cy,fp.box);
      place('t:'+v.id,[v.line],trainCaption(v,now),fp.cx,fp.cy,fp.parts,extent,true,undefined,v.id);
    }

    for (const stop of stationList) {
      const [lng,lat]=stop.point;
      const {x,y}=map.project([lng,lat]);
      if (x<0 || x>w || y<0 || y>h) continue;
      const dot={left:x-10,right:x+10,top:y-10,bottom:y+10};
      place('s:'+stop.name,stop.lines,shortName(stop.name),x,y,[dot],dot,false,stop);
    }

    for (const {v,fp} of trains) {
      if (v.id===following) continue;
      const extent=localExtent(fp.parts,fp.cx,fp.cy,fp.box);
      place('t:'+v.id,[v.line],models && zoom>=13 ? trainCaption(v,now) : undefined,fp.cx,fp.cy,fp.parts,extent,false,undefined,v.id);
    }

    // Prune stale memory entries so departed trains do not accumulate.
    for (const [k,m] of memory) if (perfNow-m.seenAt>15000) memory.delete(k);

    placed=nextPlaced;
    paint(placed,w,h);
  }

  function at(x:number,y:number) {
    return hits.find(({area:b})=>x>=b.left && x<=b.right && y>=b.top && y<=b.bottom)?.stop;
  }

  return {draw,at,clear,destroy};
}
