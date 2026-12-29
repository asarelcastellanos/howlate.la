import { busColor } from './busColor';
import type { Box, VehicleFootprint } from './trainLabels';
import type { Map as LibreMap, MercatorCoordinate } from 'maplibre-gl';

export type VehiclePose = {
  id:string;
  selected:boolean;
  zoom:number;
  origin: MercatorCoordinate;
  heading: number;
  line: string;
  alpha: number;
  distance: number;
  scale: number;
  reduced: boolean;
  rail?: string;
  cars?: {origin:MercatorCoordinate,heading:number,mask:[number,number]}[];
};

type Vec3 = [number,number,number];
type RingSpec = { z:number; w:number; l:number; r:number; x?:number; y?:number };

function rgbOf(color:number):Vec3 {
  if(color===-1) return [-1,0,0]; // Instance paint
  return [(color>>16)/255, ((color>>8)&255)/255, (color&255)/255];
}

function norm(x:number,y:number,z:number):Vec3 {
  const m=Math.hypot(x,y,z) || 1;
  return [x/m,y/m,z/m];
}

function crossNorm(a:Vec3,b:Vec3,c:Vec3):Vec3 {
  const ux=b[0]-a[0], uy=b[1]-a[1], uz=b[2]-a[2];
  const vx=c[0]-a[0], vy=c[1]-a[1], vz=c[2]-a[2];
  return norm(uy*vz-uz*vy, uz*vx-ux*vz, ux*vy-uy*vx);
}

type MeshKind = 'train'|'bus'|'sign';

// Neighboring faces repeat most corners. Keep each once, so the GPU shades it once.
function weld(source:number[]) {
  const data=new Float32Array(source);
  // Zero and minus zero are the same corner but differ bit by bit.
  for(let i=0;i<data.length;i++) data[i]+=0;
  const bits=new Uint32Array(data.buffer);
  const index=new Uint16Array(data.length/12);
  const mask=2**Math.ceil(Math.log2(index.length*2+1))-1;
  const table=new Int32Array(mask+1).fill(-1);
  let count=0;
  for(let v=0;v<index.length;v++) {
    let hash=0;
    for(let k=0;k<12;k++) hash=Math.imul(hash^bits[v*12+k],0x9e3779b1)^hash>>>15;
    let slot=hash&mask;
    const same=(other:number)=>{
      for(let k=0;k<12;k++) if(bits[other*12+k]!==bits[v*12+k]) return false;
      return true;
    };
    while(table[slot]>=0 && !same(table[slot])) slot=(slot+1)&mask;
    if(table[slot]<0) {
      table[slot]=count;
      data.copyWithin(count*12,v*12,v*12+12);
      count++;
    }
    index[v]=table[slot];
  }
  return {data:data.subarray(0,count*12),index};
}

// Local coordinates in metres. X points right, Y toward the windshield, Z up.
// Vertex layout (12 floats): point(3), normal(3), color(4), meta(axleTag, gloss).
function buildMesh(kind:MeshKind,line='') {
  const shadowVerts:number[]=[];
  const bodyVerts:number[]=[];
  // Zero marks the sprung body, 100 the fixed chassis, otherwise the wheel axle Y.
  let axleTag=100;

  function pushVert(target:number[],p:Vec3,n:Vec3,rgb:Vec3,a:number,gloss:number) {
    target.push(p[0],p[1],p[2], n[0],n[1],n[2], rgb[0],rgb[1],rgb[2],a, axleTag,gloss);
  }

  function quadSmooth(
    a:Vec3,b:Vec3,c:Vec3,d:Vec3,
    na:Vec3,nb:Vec3,nc:Vec3,nd:Vec3,
    color:number,gloss=.25,alpha=1,target=bodyVerts
  ) {
    const rgb=rgbOf(color);
    pushVert(target,a,na,rgb,alpha,gloss);
    pushVert(target,b,nb,rgb,alpha,gloss);
    pushVert(target,c,nc,rgb,alpha,gloss);
    pushVert(target,c,nc,rgb,alpha,gloss);
    pushVert(target,d,nd,rgb,alpha,gloss);
    pushVert(target,a,na,rgb,alpha,gloss);
  }

  function quadFlat(a:Vec3,b:Vec3,c:Vec3,d:Vec3,color:number,gloss=.25,n?:Vec3) {
    const fn=n ?? crossNorm(a,b,c);
    quadSmooth(a,b,c,d,fn,fn,fn,fn,color,gloss);
  }

  function triSmooth(a:Vec3,b:Vec3,c:Vec3,na:Vec3,nb:Vec3,nc:Vec3,color:number,gloss=.25) {
    const rgb=rgbOf(color);
    pushVert(bodyVerts,a,na,rgb,1,gloss);
    pushVert(bodyVerts,b,nb,rgb,1,gloss);
    pushVert(bodyVerts,c,nc,rgb,1,gloss);
  }

  function box(x:number,y:number,z:number,w:number,l:number,h:number,color:number,gloss=.25) {
    const x0=x-w/2, x1=x+w/2, y0=y-l/2, y1=y+l/2, z0=z, z1=z+h;
    quadFlat([x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1],color,gloss,[0,0,1]);
    quadFlat([x0,y1,z0],[x1,y1,z0],[x1,y0,z0],[x0,y0,z0],color,gloss,[0,0,-1]);
    quadFlat([x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1],color,gloss,[0,-1,0]);
    quadFlat([x1,y0,z0],[x1,y1,z0],[x1,y1,z1],[x1,y0,z1],color,gloss,[1,0,0]);
    quadFlat([x1,y1,z0],[x0,y1,z0],[x0,y1,z1],[x1,y1,z1],color,gloss,[0,1,0]);
    quadFlat([x0,y1,z0],[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],color,gloss,[-1,0,0]);
  }

  function insetSide(x:number,side:number,y:number,z:number,width:number,height:number,color:number,gloss=.25) {
    const a=y-width/2, b=y+width/2;
    const n:Vec3=[side,0,0];
    if(side>0) quadFlat([x,a,z],[x,b,z],[x,b,z+height],[x,a,z+height],color,gloss,n);
    else quadFlat([x,b,z],[x,a,z],[x,a,z+height],[x,b,z+height],color,gloss,n);
  }

  // Generate a smooth rounded-rectangle perimeter with exact outward 2D normals.
  function roundedPerimeter(w:number,l:number,r:number,xShift:number,yShift:number,segs:number) {
    const rad=Math.min(r,w/2-1e-4,l/2-1e-4);
    const hx=w/2-rad, hy=l/2-rad;
    const corners:[number,number,number][]=[
      [ hx, -hy, -Math.PI/2],
      [ hx,  hy,  0],
      [-hx,  hy,  Math.PI/2],
      [-hx, -hy,  Math.PI],
    ];
    const pts:{x:number,y:number,nx:number,ny:number}[]=[];
    for(const [cx,cy,start] of corners) {
      for(let i=0;i<=segs;i++) {
        const t=start+(i/segs)*(Math.PI/2);
        const nx=Math.cos(t), ny=Math.sin(t);
        pts.push({x:cx+xShift+rad*nx, y:cy+yShift+rad*ny, nx, ny});
      }
    }
    return pts;
  }

  // Smooth loft across stacked rounded-rectangle rings with continuous C1 normals.
  function loft(rings:RingSpec[],color:number,gloss=.3,capTop=true,capBottom=false,segs=6) {
    const perims=rings.map(r=>roundedPerimeter(r.w,r.l,r.r,r.x ?? 0,r.y ?? 0,segs));
    const nPts=perims[0].length;
    const normals:Vec3[][]=rings.map((_,ri)=>{
      const p=perims[ri];
      const prev=ri>0 ? ri-1 : ri;
      const next=ri<rings.length-1 ? ri+1 : ri;
      const dz=rings[next].z-rings[prev].z;
      return p.map((pt,pi)=>{
        const dr=(perims[next][pi].x-perims[prev][pi].x)*pt.nx+(perims[next][pi].y-perims[prev][pi].y)*pt.ny;
        // Normal perpendicular to profile tangent (dr, dz) pointing outward.
        const outMag=dz, zMag=-dr;
        return norm(pt.nx*outMag, pt.ny*outMag, zMag);
      });
    });

    for(let ri=0;ri<rings.length-1;ri++) {
      const aRow=perims[ri], bRow=perims[ri+1];
      const naRow=normals[ri], nbRow=normals[ri+1];
      const za=rings[ri].z, zb=rings[ri+1].z;
      for(let pi=0;pi<nPts;pi++) {
        const pj=(pi+1)%nPts;
        quadSmooth(
          [aRow[pi].x,aRow[pi].y,za], [aRow[pj].x,aRow[pj].y,za],
          [bRow[pj].x,bRow[pj].y,zb], [bRow[pi].x,bRow[pi].y,zb],
          naRow[pi], naRow[pj], nbRow[pj], nbRow[pi],
          color, gloss
        );
      }
    }

    if(capTop) {
      const top=rings[rings.length-1], row=perims[rings.length-1];
      const center:Vec3=[top.x ?? 0,top.y ?? 0,top.z];
      const up:Vec3=[0,0,1];
      for(let pi=0;pi<nPts;pi++) {
        const pj=(pi+1)%nPts;
        triSmooth(center,[row[pi].x,row[pi].y,top.z],[row[pj].x,row[pj].y,top.z],up,up,up,color,gloss);
      }
    }
    if(capBottom) {
      const bot=rings[0], row=perims[0];
      const center:Vec3=[bot.x ?? 0,bot.y ?? 0,bot.z];
      const dn:Vec3=[0,0,-1];
      for(let pi=0;pi<nPts;pi++) {
        const pj=(pi+1)%nPts;
        triSmooth(center,[row[pj].x,row[pj].y,bot.z],[row[pi].x,row[pi].y,bot.z],dn,dn,dn,color,gloss);
      }
    }
  }

  // Soft feathered pill contact shadow directly on the street surface.
  function contactShadow(w:number,l:number,r:number) {
    axleTag=100;
    const segs=8;
    const inner=roundedPerimeter(w*.78,l*.88,r*.8,0,0,segs);
    const mid=roundedPerimeter(w*1.02,l*1.01,r*1.05,0,0,segs);
    const outer=roundedPerimeter(w+0.78,l+0.78,r+0.39,0,0,segs);
    const z=.015, up:Vec3=[0,0,1], rgb=rgbOf(0x131b24);
    const n=inner.length;
    // Solid inner core
    for(let i=0;i<n;i++) {
      const j=(i+1)%n;
      pushVert(shadowVerts,[0,0,z],up,rgb,.34,-1);
      pushVert(shadowVerts,[inner[i].x,inner[i].y,z],up,rgb,.32,-1);
      pushVert(shadowVerts,[inner[j].x,inner[j].y,z],up,rgb,.32,-1);
    }
    // Inner -> mid -> outer feather rings
    for(const [aRow,bRow,aAlpha,bAlpha] of [[inner,mid,.32,.16],[mid,outer,.16,0]] as const) {
      for(let i=0;i<n;i++) {
        const j=(i+1)%n;
        pushVert(shadowVerts,[aRow[i].x,aRow[i].y,z],up,rgb,aAlpha,-1);
        pushVert(shadowVerts,[aRow[j].x,aRow[j].y,z],up,rgb,aAlpha,-1);
        pushVert(shadowVerts,[bRow[j].x,bRow[j].y,z],up,rgb,bAlpha,-1);
        pushVert(shadowVerts,[bRow[j].x,bRow[j].y,z],up,rgb,bAlpha,-1);
        pushVert(shadowVerts,[bRow[i].x,bRow[i].y,z],up,rgb,bAlpha,-1);
        pushVert(shadowVerts,[aRow[i].x,aRow[i].y,z],up,rgb,aAlpha,-1);
      }
    }
  }

  // Sculpted 3D wheel with rounded rubber tire, recessed alloy dish,
  // 5 tapered spokes, and a recessed wheelhouse + fender flare.
  function busWheel(side:number,axle:number) {
    const zc=.52;
    const tireColor=0x1a222b, treadColor=0x131920, rimColor=0xcbd3db, dishColor=0x8d9aa6, hubColor=0x566473;
    const archColor=0x15202b, wellColor=0x0d131a;

    // Recessed dark wheel well + smooth rounded fender flare on the sprung body.
    axleTag=0;
    const archSegs=16;
    const bx=side*1.283;
    for(let i=0;i<archSegs;i++) {
      const t0=(i/archSegs)*Math.PI, t1=((i+1)/archSegs)*Math.PI;
      const c0=Math.cos(t0), s0=Math.sin(t0), c1=Math.cos(t1), s1=Math.sin(t1);
      // Dark semicircular backing behind the wheel so the wheelhouse has real depth.
      triSmooth(
        [bx,axle,zc],
        [bx,axle+.56*c0,zc+.56*s0],
        [bx,axle+.56*c1,zc+.56*s1],
        [side,0,0],[side,0,0],[side,0,0],wellColor,0
      );
      // Rounded 3D fender lip framing the arch.
      const rIn=.55, rMid=.60, rOut=.64;
      const xIn=side*1.285, xMid=side*1.325, xOut=side*1.285;
      const nIn=norm(side*.35,-c0*.9,-s0*.9), nIn1=norm(side*.35,-c1*.9,-s1*.9);
      const nMid=norm(side*.95,c0*.3,s0*.3), nMid1=norm(side*.95,c1*.3,s1*.3);
      const nOut=norm(side*.45,c0*.88,s0*.88), nOut1=norm(side*.45,c1*.88,s1*.88);
      quadSmooth(
        [xIn,axle+rIn*c0,zc+rIn*s0],[xIn,axle+rIn*c1,zc+rIn*s1],
        [xMid,axle+rMid*c1,zc+rMid*s1],[xMid,axle+rMid*c0,zc+rMid*s0],
        nIn,nIn1,nMid1,nMid,archColor,.18
      );
      quadSmooth(
        [xMid,axle+rMid*c0,zc+rMid*s0],[xMid,axle+rMid*c1,zc+rMid*s1],
        [xOut,axle+rOut*c1,zc+rOut*s1],[xOut,axle+rOut*c0,zc+rOut*s0],
        nMid,nMid1,nOut1,nOut,archColor,.18
      );
    }

    // Rotating 3D tire + alloy rim + 5 sculpted spokes.
    axleTag=axle;
    const segs=24;
    // Profile along cross-section: [xOffsetFromCenter, radius, normalOutX, normalRad, color, gloss]
    const profile:[number,number,number,number,number,number][]=[
      [0.98, .50, -0.25,  0.97, treadColor, 0.05], // inner tread edge
      [1.24, .51,  0.15,  0.99, treadColor, 0.05], // outer tread shoulder
      [1.30, .485, 0.70,  0.71, tireColor,  0.08], // curved rubber shoulder
      [1.32, .42,  0.98,  0.18, tireColor,  0.08], // outer sidewall bulge
      [1.305,.31,  0.96, -0.28, tireColor,  0.10], // tire bead
      [1.315,.29,  0.92,  0.38, rimColor,   0.70], // alloy rim lip
      [1.27, .26,  0.70, -0.71, rimColor,   0.70], // recessed rim barrel
      [1.255,.15,  0.96, -0.26, dishColor,  0.55], // concave dish
      [1.31, .11,  0.85,  0.52, hubColor,   0.60], // raised center hub bevel
      [1.325,.08,  1.00,  0.00, hubColor,   0.60], // hub face
    ];

    for(let k=0;k<profile.length-1;k++) {
      const [x0,r0,nx0,nr0,col,gloss]=profile[k];
      const [x1,r1,nx1,nr1]=profile[k+1];
      for(let i=0;i<segs;i++) {
        const a0=(i/segs)*Math.PI*2, a1=((i+1)/segs)*Math.PI*2;
        const s0=Math.sin(a0), c0=Math.cos(a0), s1=Math.sin(a1), c1=Math.cos(a1);
        const p00:Vec3=[side*x0, axle+r0*s0, zc+r0*c0];
        const p01:Vec3=[side*x0, axle+r0*s1, zc+r0*c1];
        const p11:Vec3=[side*x1, axle+r1*s1, zc+r1*c1];
        const p10:Vec3=[side*x1, axle+r1*s0, zc+r1*c0];
        const n00=norm(side*nx0, nr0*s0, nr0*c0);
        const n01=norm(side*nx0, nr0*s1, nr0*c1);
        const n11=norm(side*nx1, nr1*s1, nr1*c1);
        const n10=norm(side*nx1, nr1*s0, nr1*c0);
        quadSmooth(p00,p01,p11,p10,n00,n01,n11,n10,col,gloss);
      }
    }
    // Center hub cap disc
    const hx=side*1.325, hn:Vec3=[side,0,0];
    for(let i=0;i<16;i++) {
      const a0=(i/16)*Math.PI*2, a1=((i+1)/16)*Math.PI*2;
      triSmooth([hx,axle,zc],[hx,axle+.08*Math.sin(a0),zc+.08*Math.cos(a0)],[hx,axle+.08*Math.sin(a1),zc+.08*Math.cos(a1)],hn,hn,hn,hubColor,.6);
    }
    // 5 sculpted radial spokes inside the rim dish
    for(let s=0;s<5;s++) {
      const a=(s/5)*Math.PI*2;
      const sa=Math.sin(a), ca=Math.cos(a);
      const ty=ca, tz=-sa; // tangent perpendicular to spoke
      const rIn=.10, rOut=.27, wIn=.036, wOut=.024;
      const xFace=side*1.302, xBack=side*1.265;
      const p0:Vec3=[xFace,axle+rIn*sa-wIn*ty,zc+rIn*ca-wIn*tz];
      const p1:Vec3=[xFace,axle+rIn*sa+wIn*ty,zc+rIn*ca+wIn*tz];
      const p2:Vec3=[xFace,axle+rOut*sa+wOut*ty,zc+rOut*ca+wOut*tz];
      const p3:Vec3=[xFace,axle+rOut*sa-wOut*ty,zc+rOut*ca-wOut*tz];
      const q0:Vec3=[xBack,p0[1],p0[2]], q1:Vec3=[xBack,p1[1],p1[2]], q2:Vec3=[xBack,p2[1],p2[2]], q3:Vec3=[xBack,p3[1],p3[2]];
      quadFlat(p0,p1,p2,p3,rimColor,.72,[side,0,0]);
      quadFlat(q0,p0,p3,q3,dishColor,.55,norm(side*.3,-ty,-tz));
      quadFlat(p1,q1,q2,p2,dishColor,.55,norm(side*.3,ty,tz));
    }
  }

  // Smooth rail steel wheelset visible in bogie cutouts.
  function railWheel(side:number,axle:number) {
    axleTag=100;
    const zc=.38, r=.36, segs=24;
    const xOut=side*1.30, xIn=side*1.12;
    const steel=0x52606d, tread=0x2a333c;
    const nOut:Vec3=[side,0,0];
    for(let i=0;i<segs;i++) {
      const a0=(i/segs)*Math.PI*2, a1=((i+1)/segs)*Math.PI*2;
      const s0=Math.sin(a0), c0=Math.cos(a0), s1=Math.sin(a1), c1=Math.cos(a1);
      triSmooth([xOut,axle,zc],[xOut,axle+r*s0,zc+r*c0],[xOut,axle+r*s1,zc+r*c1],nOut,nOut,nOut,steel,.5);
      quadSmooth(
        [xOut,axle+r*s0,zc+r*c0],[xOut,axle+r*s1,zc+r*c1],
        [xIn,axle+r*s1,zc+r*c1],[xIn,axle+r*s0,zc+r*c0],
        norm(0,s0,c0),norm(0,s1,c1),norm(0,s1,c1),norm(0,s0,c0),tread,.3
      );
    }
  }

  function finish() {
    const shadow=weld(shadowVerts), body=weld(bodyVerts);
    const first=shadow.data.length/12;
    const data=new Float32Array(shadow.data.length+body.data.length);
    data.set(shadow.data);
    data.set(body.data,shadow.data.length);
    const index=new Uint16Array(shadow.index.length+body.index.length);
    index.set(shadow.index);
    body.index.forEach((v,i)=>{ index[shadow.index.length+i]=first+v; });
    return {data,index,shadowCount:shadow.index.length,bodyCount:body.index.length};
  }

  if(kind==='sign') {
    axleTag=0;
    const digits:Record<string,string>={
      '0':'75557','1':'26227','2':'71747','3':'71717','4':'55711','5':'74717',
      '6':'74757','7':'71111','8':'75757','9':'75717','J':'11157','G':'74457'
    };
    const label=line.split('/')[0];
    for(let i=0;i<label.length;i++){
      const glyph=digits[label[i]];
      if(!glyph) continue;
      for(let r=0;r<5;r++) for(let c=0;c<3;c++) {
        if(Number(glyph[r]) & (4>>c)) {
          // Rear LED sign + front header sign
          box((i-(label.length-1)/2)*.48+(c-1)*.12,-6.03,2.50-r*.12,.102,.025,.102,0xffcf50,0);
          box((i-(label.length-1)/2)*.38+(c-1)*.095,5.94,2.82-r*.095,.082,.025,.082,0xffcf50,0);
        }
      }
    }
    return finish();
  }

  const paint=-1;
  const glass=0x506778, trim=0x16212c, roof=0xf4f5f2;

  if(kind==='train') {
    const stripe=paint;
    const silver=0xdce2e6, windowCol=0x506778;
    contactShadow(3.05,18.0,.6);
    // Undercarriage & bogies
    axleTag=100;
    loft([
      {z:.30,w:2.38,l:15.8,r:.22},
      {z:.86,w:2.52,l:16.2,r:.22},
    ],trim,.15,false,true,4);
    for(const sign of [-1,1]) {
      for(const side of [-1,1]) {
        // Rounded bogie side beam + two smooth steel wheelsets per truck
        loft([
          {z:.32,w:.22,l:3.16,r:.08,x:side*1.32,y:sign*5.85},
          {z:.78,w:.24,l:3.22,r:.08,x:side*1.32,y:sign*5.85},
        ],0x1f2b36,.25,true,true,4);
        railWheel(side,sign*5.85-0.95);
        railWheel(side,sign*5.85+0.95);
      }
    }

    // Sprung smooth rounded stainless-steel railcar shell
    axleTag=0;
    // Lower skirt and painted body with rounded corners
    loft([
      {z:.80,w:2.82,l:17.34,r:.28},
      {z:.94,w:2.94,l:17.52,r:.30},
      {z:1.49,w:2.94,l:17.54,r:.30},
    ],stripe,.45,false,true,6);
    // Route-colored waist stripe (flush smooth band)
    loft([
      {z:1.49,w:2.97,l:17.56,r:.30},
      {z:1.83,w:2.97,l:17.56,r:.30},
    ],stripe,.35,false,false,6);
    // Tinted panoramic window band with sleek gloss
    loft([
      {z:1.83,w:2.98,l:17.56,r:.30},
      {z:3.26,w:2.94,l:17.46,r:.30},
    ],windowCol,.88,false,false,6);
    // Upper painted header into smooth 4-sided curved roof crown
    loft([
      {z:3.26,w:2.94,l:17.46,r:.30},
      {z:3.62,w:2.92,l:17.42,r:.30},
    ],stripe,.45,false,false,6);
    loft([
      {z:3.62,w:2.92,l:17.42,r:.30},
      {z:3.72,w:2.84,l:17.28,r:.32},
      {z:3.83,w:2.68,l:17.04,r:.34},
      {z:3.93,w:2.44,l:16.72,r:.36},
      {z:3.99,w:2.14,l:16.36,r:.36},
    ],stripe,.4,true,false,6);

    // Smooth beveled rooftop HVAC fairings
    for(const sign of [-1,1]) {
      const hy=sign*4.8;
      loft([
        {z:3.98,w:1.92,l:4.5,r:.26,y:hy},
        {z:4.14,w:1.72,l:4.22,r:.24,y:hy},
      ],0xd4dce1,.35,true,false,5);
      loft([
        {z:4.14,w:1.30,l:2.45,r:.16,y:hy},
        {z:4.18,w:1.22,l:2.35,r:.15,y:hy},
      ],0xb2c0ca,.25,true,false,4);

      // End cab gangway, destination brow, headlights/taillights
      loft([
        {z:1.02,w:1.58,l:.30,r:.12,y:sign*8.84},
        {z:3.44,w:1.52,l:.26,r:.12,y:sign*8.82},
      ],trim,.2,true,true,4);
      box(0,sign*8.99,1.22,1.02,.05,2.0,silver,.45);
      box(0,sign*9.02,1.94,.82,.04,1.06,windowCol,.9);
      box(0,sign*8.76,3.28,2.24,.10,.26,stripe,.35);
      for(const side of [-1,1]) {
        box(side*1.04,sign*8.76,2.94,.30,.12,.15,sign<0?0xff5546:0xfff4c1,.6);
        box(side*1.04,sign*8.79,1.18,.42,.16,.24,sign<0?0xff3037:0xfff4c1,.6);
      }

      // Side windows, continuous lower sill stripe, and flush twin doors
      insetSide(sign*1.485,sign,0,1.04,16.8,.16,stripe,.35);
      for(let i=0;i<11;i++) {
        insetSide(sign*1.495,sign,(i-5)*1.52,1.98,1.38,1.12,0x2c4459,.92);
      }
      for(const dy of [-6.1,0,6.1]) {
        box(sign*1.49,dy,.90,.06,1.76,2.44,trim,.25);
        for(const leaf of [-.42,.42]) {
          box(sign*1.525,dy+leaf,.95,.035,.79,2.36,silver,.48);
          insetSide(sign*1.55,sign,dy+leaf,1.14,.76,.26,stripe,.35);
          insetSide(sign*1.55,sign,dy+leaf,1.92,.56,1.12,windowCol,.92);
        }
      }
    }
    return finish();
  }

  // Soft elliptical contact shadow under bus
  contactShadow(2.75,12.25,.52);

  // Fixed underbody chassis
  axleTag=100;
  loft([
    {z:.30,w:2.28,l:11.6,r:.26},
    {z:.56,w:2.42,l:11.86,r:.26},
  ],trim,.15,false,true,5);

  // Sprung sleek rounded New Flyer Xcelsior-style bus shell
  axleTag=0;
  // Lower body with gently tucked rocker panel and rounded vertical corners
  loft([
    {z:.54,w:2.42,l:11.86,r:.28},
    {z:.68,w:2.54,l:12.02,r:.30},
    {z:1.58,w:2.55,l:12.04,r:.30},
  ],paint,.35,false,true,6);
  // Tinted wrap-around glass beltline with slight aerodynamic front rake
  loft([
    {z:1.58,w:2.55,l:12.04,r:.30,y:0},
    {z:2.84,w:2.52,l:11.90,r:.30,y:-.07},
  ],glass,.92,false,false,6);
  // Upper paint brow
  loft([
    {z:2.84,w:2.52,l:11.90,r:.30,y:-.07},
    {z:3.12,w:2.48,l:11.82,r:.30,y:-.10},
  ],paint,.35,false,false,6);
  // Smooth 4-sided curved white roof crown
  loft([
    {z:3.12,w:2.48,l:11.82,r:.30,y:-.10},
    {z:3.21,w:2.40,l:11.68,r:.32,y:-.12},
    {z:3.30,w:2.24,l:11.44,r:.34,y:-.14},
    {z:3.37,w:2.02,l:11.14,r:.34,y:-.15},
    {z:3.41,w:1.78,l:10.80,r:.34,y:-.15},
  ],paint,.42,true,false,6);

  // Aerodynamic beveled rooftop CNG / HVAC pod
  loft([
    {z:3.40,w:1.86,l:6.8,r:.36,y:.55},
    {z:3.50,w:1.74,l:6.55,r:.34,y:.52},
    {z:3.56,w:1.52,l:6.15,r:.30,y:.48},
  ],0xdce2e6,.38,true,false,6);

  // Smooth rounded front and rear bumpers
  loft([
    {z:.35,w:2.50,l:12.16,r:.32},
    {z:.54,w:2.56,l:12.20,r:.32},
  ],trim,.22,true,true,6);

  for(const side of [-1,1]) {
    // Glossy flush side windows & crisp white Metro belt stripe
    for(let i=0;i<8;i++) {
      insetSide(side*1.278,side,-5.05+i*1.42,1.65,1.32,1.12,0x2b4358,.94);
    }
    insetSide(side*1.280,side,0,1.32,11.35,.15,roof,.4);
    insetSide(side*1.280,side,-5.20,.78,.84,.36,0x8f3f1d,.2);

    // Sculpted 3D wheels & smooth wheel arches
    for(const axle of [-3.6,3.8]) busWheel(side,axle);

    // Taillight housings, headlights, marker lights, and side mirrors
    axleTag=0;
    box(side*1.02,-6.03,.76,.26,.08,.76,trim,.25);
    for(const z of [.86,1.12,1.38]) box(side*1.02,-6.075,z,.18,.045,.15,z>1.3?0xffc448:0xff2732,.6);
    box(side*.92,6.04,.86,.42,.08,.16,0xfff7de,.7);
    box(side*.92,-6.00,2.94,.24,.06,.09,0xd92523,.6);
    // Side mirror arm & rounded housing
    box(side*1.36,5.64,2.40,.34,.07,.07,trim,.25);
    loft([
      {z:1.96,w:.14,l:.22,r:.05,x:side*1.52,y:5.64},
      {z:2.46,w:.14,l:.22,r:.05,x:side*1.52,y:5.64},
    ],trim,.35,true,true,4);
  }

  // Curbside split glass doors
  for(const y of [-.55,5.0]) {
    box(1.275,y,.58,.06,1.20,2.22,trim,.25);
    for(const leaf of [-.27,.27]) insetSide(1.312,1,y+leaf,.80,.45,1.84,0x37536b,.92);
    insetSide(1.312,1,y,.62,1.06,.09,0xffbe51,.35);
  }

  // Rear engine grille, license plate, and glowing LED route number display
  box(0,-6.03,.98,1.42,.06,.48,trim,.2);
  for(const z of [1.06,1.27]) box(0,-6.065,z,1.26,.04,.08,0x536270,.3);
  box(0,-6.065,.64,.54,.04,.18,roof,.35);
  box(0,-5.98,1.86,1.76,.06,.82,0x091018,.8);
  return finish();
}

export function suspension() {
  let previous=NaN, moved=0, last=0, phase=0;
  return (distance:number,rail:boolean,reduced:boolean,now:number)=>{
    if (rail || reduced) {
      previous=NaN;
      phase=0;
      return reduced ? 0 : .035*Math.sin(distance*.28);
    }
    // Keep the idle phase when driving resumes. Cap gaps after a hidden tab.
    // Low-power drawing repeats a pose between updates, so wait before calling the bus stopped.
    if (distance!==previous) moved=now;
    else if (now-moved>150) phase+=Math.min(now-last,100)*Math.PI/500;
    previous=distance;
    last=now;
    return .058*Math.sin(distance*.68+phase);
  };
}

// Test the projected box of each carriage, including the roof in a tilted view.
export function hitsCar(m:Float32Array,rail:boolean,x:number,y:number,width:number,height:number) {
  const corners:number[][]=[];
  for(const z of [0,rail?4.3:3.8]) for(const b of [-1,1]) for(const a of [-1,1]) {
    const u=a*(rail?1.55:1.35), v=b*(rail?9:6.2);
    const clip=(i:number)=>m[i]*u+m[i+4]*v+m[i+8]*z+m[i+12];
    corners.push([(1+clip(0)/clip(3))*width/2-x,(1-clip(1)/clip(3))*height/2-y]);
  }
  // A point outside the convex hull lies beyond a supporting edge.
  for(const [ax,ay] of corners) for(const [bx,by] of corners) {
    const dx=bx-ax,dy=by-ay;
    if(ax*dy-ay*dx < -5*Math.hypot(dx,dy) &&
      corners.every(([cx,cy])=>dx*(cy-ay)-dy*(cx-ax)>=-1e-6)) return false;
  }
  return true;
}

// Vehicles draw on their own canvas over the map. While the camera rests they can move
// without the map drawing every street and building again.
export function vehicleView(map:LibreMap,poses:()=>VehiclePose[]) {
  let program:WebGLProgram;
  // Per instance: clip transform, tunnel mask, suspension, heading, RGBA and outline.
  const stride=28;
  let outline:WebGLUniformLocation|null;
  const lift=suspension();
  type Mesh={buffer:WebGLBuffer,index:WebGLBuffer,shadowCount:number,bodyCount:number,line:string};
  type Batch={mesh:Mesh,vao:WebGLVertexArrayObject,instances:WebGLBuffer,data:Float32Array<ArrayBuffer>,count:number,edged:number};
  const meshes=new Map<MeshKind,Mesh>();
  // Drawn in this order, so the followed vehicle and its sign end up on top.
  const order=['train','bus','followed-train','followed-bus','sign'] as const;
  type BatchKey=typeof order[number];
  const batches=new Map<BatchKey,Batch>();
  // Entries are reused from frame to frame. Only the first `seen` belong to this one.
  const hits:{id:string,rail:boolean,m:Float32Array,radius:number}[]=[];
  let seen=0;
  let width=0,height=0,railPriority=0;
  const paints=new Map<string,Vec3>();
  function paintOf(color:string) {
    let rgb=paints.get(color);
    if(!rgb) paints.set(color,rgb=rgbOf(parseInt(color.slice(1),16)));
    return rgb;
  }
  function pick(x:number,y:number) {
    let best=Infinity,id;
    for(let i=0;i<seen;i++) {
      const hit=hits[i], m=hit.m;
      const distance=Math.hypot((1+m[12]/m[15])*width/2-x,(1-m[13]/m[15])*height/2-y);
      const score=distance-(hit.rail?railPriority:0);
      if(score<best && distance<hit.radius+5 && hitsCar(m,hit.rail,x,y,width,height)) {
        best=score;
        id=hit.id;
      }
    }
    return id;
  }
  const canvas=document.createElement('canvas');
  canvas.className='vehicle-models';
  canvas.hidden=true;
  canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  const context=canvas.getContext('webgl2',{antialias:true});
  if(!context) throw new Error('No WebGL2 for vehicles');
  const gl=context;

  function meshFor(kind:MeshKind,line:string) {
    let mesh=meshes.get(kind);
    if(mesh?.line===line) return mesh;
    const built=buildMesh(kind,line);
    mesh=Object.assign(mesh ?? {buffer:gl.createBuffer()!,index:gl.createBuffer()!},
      {shadowCount:built.shadowCount,bodyCount:built.bodyCount,line});
    // An index buffer binds to the current vertex array. Leave the last batch's alone.
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER,mesh.buffer);
    gl.bufferData(gl.ARRAY_BUFFER,built.data,gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.index);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,built.index,gl.STATIC_DRAW);
    meshes.set(kind,mesh);
    return mesh;
  }
  function batchFor(key:BatchKey,line='') {
    // Only the followed bus shows its route number.
    const mesh=meshFor(key==='sign' ? 'sign' : key.endsWith('train') ? 'train' : 'bus',line);
    let batch=batches.get(key);
    if(!batch) {
      const vao=gl.createVertexArray()!,instances=gl.createBuffer()!;
      gl.bindVertexArray(vao);
      function attributes(buffer:WebGLBuffer,start:number,sizes:number[],length:number) {
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
        let offset=0;
        sizes.forEach((size,i)=>{
          gl.enableVertexAttribArray(start+i);
          gl.vertexAttribPointer(start+i,size,gl.FLOAT,false,length*4,offset*4);
          gl.vertexAttribDivisor(start+i,start?1:0);
          offset+=size;
        });
      }
      attributes(mesh.buffer,0,[3,3,4,2],12);
      attributes(instances,4,[4,4,4,4,2,2,2,4,2],stride);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,mesh.index);
      batch={mesh,vao,instances,data:new Float32Array(stride*16),count:0,edged:0};
      batches.set(key,batch);
    }
    return batch;
  }
  // Room for one more vehicle. The ones that need an outline stay at the front, so that pass can stop early.
  function place(batch:Batch,edge:boolean) {
    if((batch.count+1)*stride>batch.data.length) {
      const grown=new Float32Array(batch.data.length*2);
      grown.set(batch.data);
      batch.data=grown;
    }
    let slot=batch.count++;
    if(edge) {
      batch.data.copyWithin(slot*stride,batch.edged*stride,(batch.edged+1)*stride);
      slot=batch.edged++;
    }
    return slot*stride;
  }

  function setup() {
    program=gl.createProgram()!;
    function compile(type:number,source:string){
      const shader=gl.createShader(type)!;
      gl.shaderSource(shader,source);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader error');
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    compile(gl.VERTEX_SHADER,`#version 300 es
      layout(location=0) in vec3 point;
      layout(location=1) in vec3 normal;
      layout(location=2) in vec4 color;
      layout(location=3) in vec2 meta;
      layout(location=4) in mat4 transform;
      layout(location=8) in vec2 mask;
      layout(location=9) in vec2 ride;
      layout(location=10) in vec2 dir;
      layout(location=11) in vec4 tint;
      layout(location=12) in vec2 rim;
      uniform bool outline;
      out vec3 route;
      out float cover;

      out vec3 vNormal;
      out vec4 vColor;
      out float vGloss;
      void main(){
        cover=dot(mask,vec2(point.y,1.0));
        vec3 p=point;
        vec3 n=normal;
        float axle=meta.x;
        if(axle==0.0) {
          p.z+=ride.y;
        } else if(axle<100.0) {
          vec2 pivot=vec2(axle,.52);
          float c=cos(ride.x), s=sin(ride.x);
          mat2 rot=mat2(c,-s,s,c);
          p.yz=pivot+rot*(p.yz-pivot);
          n.yz=rot*n.yz;
        }
        // Rotate local normal into world (East, North, Up) for consistent daylight shading.
        vNormal=normalize(vec3(n.x*dir.x+n.y*dir.y, -n.x*dir.y+n.y*dir.x, n.z));
        route=tint.rgb;
        vColor=vec4(color.r<0.?route:color.rgb,color.a*tint.a);
        vGloss=meta.y;
        if(outline) {
          if(rim.y>0.) cover=1.;
          p.xy+=sign(p.xy)*rim.x;
          p.z+=sign(p.z-1.8)*rim.x;
        }
        gl_Position=transform*vec4(p,1.0);
        // Keep vehicles in front of translucent buildings while
        // preserving depth between their surfaces and articulated cars.
        gl_Position.z=mix(-gl_Position.w,gl_Position.z,rim.y>0.?0.12:0.18+min(rim.y,0.)*.03);
      }`);
    compile(gl.FRAGMENT_SHADER,`#version 300 es
      precision mediump float;
      in vec3 vNormal;
      in vec4 vColor;
      in float vGloss;
      in float cover;
      in vec3 route;
      uniform bool outline;
      out vec4 pixel;
      void main(){
        float a=vColor.a;
        if(outline) {
          if(cover<0. || vGloss<0.) discard;
          pixel=vec4(a);
          return;
        }
        if(vGloss<-0.5) {
          pixel=vec4(vColor.rgb*a,a);
          return;
        }
        vec3 n=normalize(vNormal);
        vec3 sun=normalize(vec3(0.45,-0.55,0.70));
        vec3 fill=normalize(vec3(-0.6,0.4,0.45));
        float diff=max(dot(n,sun),0.0);
        float bounce=max(dot(n,fill),0.0);
        float hemi=n.z*0.5+0.5;
        vec3 ambient=mix(vec3(0.62,0.65,0.70),vec3(0.95,0.97,1.00),hemi);
        vec3 lit=vColor.rgb*(ambient*0.72 + vec3(1.0,0.98,0.94)*diff*0.36 + vec3(0.84,0.90,0.98)*bounce*0.14);
        if(distance(vColor.rgb,route)<.001) lit=mix(lit,route,.77);
        if(vGloss>.8) lit=mix(lit,vColor.rgb,.6);
        vec3 viewDir=normalize(vec3(0.0,-0.45,0.89));
        vec3 halfVec=normalize(sun+viewDir);
        float spec=pow(max(dot(n,halfVec),0.0),28.0)*vGloss*0.28;
        lit=min(lit+vec3(spec),vec3(1.0));
        float under=smoothstep(-.16,.16,cover);
        float value=dot(lit,vec3(.21,.72,.07));
        vec3 xray=mix(route*.33,route,value);
        xray+=vec3(.13,.17,.19)*abs(n.z);
        if(value>.78) xray=mix(xray,vec3(.95,1.,1.),.36);
        if(max(vColor.r,max(vColor.g,vColor.b))-min(vColor.r,min(vColor.g,vColor.b))>.32) xray=route;
        a*=1.-.16*under;
        pixel=vec4(mix(lit,xray,under)*a,a);
      }`);
    gl.linkProgram(program);
    outline=gl.getUniformLocation(program,"outline");
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Vehicle shader failed');
  }
  setup();
  // A phone can take the graphics context back while the page is in the background.
  canvas.addEventListener('webglcontextlost',event=>event.preventDefault());
  canvas.addEventListener('webglcontextrestored',()=>{
    batches.clear();
    meshes.clear();
    setup();
    draw();
  });

  function resize() {
    const {width:w,height:h}=map.getCanvas();
    canvas.width=w;
    canvas.height=h;
    gl.viewport(0,0,w,h);
    width=w/map.getPixelRatio();
    height=h/map.getPixelRatio();
  }
  map.on('resize',resize);
  resize();
  map.getCanvas().after(canvas);

  // The map's own projection, noted each time the map draws.
  let matrix:ArrayLike<number>|undefined;
  map.addLayer({id:'vehicle-model',type:'custom',renderingMode:'3d',
    render(_,{defaultProjectionData:{mainMatrix}}) { matrix=Float64Array.from(mainMatrix); }});

  function draw() {
    seen=0;
    if(canvas.hidden || !matrix || gl.isContextLost()) return;
    const m=matrix;
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const vehicles=poses();
    if(!vehicles.length) return;
    for(const batch of batches.values()) batch.count=batch.edged=0;
    gl.useProgram(program);
    railPriority=Math.min(50,Math.max(0,19-vehicles[0].zoom)*10);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    for(const vehicle of vehicles) {
      const rail=!!vehicle.rail;
      const rgb=paintOf(vehicle.rail || busColor(vehicle.line));
      const key:BatchKey=vehicle.selected ? rail?'followed-train':'followed-bus' : rail?'train':'bus';
      for(const car of vehicle.cars ?? [vehicle]) {
        const hit=hits[seen] ??= {id:'',rail:false,m:new Float32Array(16),radius:0};
        const transform=hit.m;
        // Combine the world translation in double precision before sending local vertices to WebGL.
        const {x,y}=car.origin, scale=car.origin.meterInMercatorCoordinateUnits()*vehicle.scale;
        const a=car.heading*Math.PI/180, ca=Math.cos(a), sa=Math.sin(a);
        const c=ca*scale, s=sa*scale;
        for(let i=0;i<4;i++) {
          transform[i]=(m[i]*c+m[4+i]*s);
          transform[4+i]=m[i]*s-m[4+i]*c;
          transform[8+i]=m[8+i]*scale;
          transform[12+i]=m[12+i]+m[i]*x+m[4+i]*y;
        }
        const w=transform[15];
        const unit=scale*Math.hypot(m[0],m[4])*width/(2*w);
        const radius=unit*(rail?12:9);
        if(w<=0 || (Math.abs(transform[12]/w)-1)*width>2*radius ||
          (Math.abs(transform[13]/w)-1)*height>2*radius) continue;
        seen++;
        hit.id=vehicle.id;
        hit.rail=rail;
        hit.radius=radius;
        const d=vehicle.distance;
        const mask='mask' in car?car.mask:[0,-1];
        const bounce=vehicle.selected ? lift(d,rail,vehicle.reduced,performance.now()) :
          vehicle.reduced?0:rail?.035*Math.sin(d*.28):.058*Math.sin(d*.68);
        const batch=batchFor(key);
        const at=place(batch,vehicle.selected || mask[0]!==0 || mask[1]>0), {data}=batch;
        data.set(transform,at);
        data.set(mask,at+16);
        data[at+18]=d/.51;
        data[at+19]=bounce;
        data[at+20]=ca;
        data[at+21]=sa;
        data.set(rgb,at+22);
        data[at+25]=vehicle.alpha;
        data[at+26]=(vehicle.selected?2:1.25)/unit;
        data[at+27]=vehicle.selected?1:rail?-1:0;
        if(vehicle.selected && !rail) {
          const sign=batchFor('sign',vehicle.line);
          sign.data.set(data.subarray(at,at+stride),place(sign,false));
        }
      }
    }
    for(const key of order) {
      const batch=batches.get(key);
      if(!batch?.count) continue;
      const {mesh:{shadowCount,bodyCount},vao,instances,data,count,edged}=batch;
      const body=shadowCount*2;
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER,instances);
      gl.bufferData(gl.ARRAY_BUFFER,data,gl.STREAM_DRAW,0,count*stride);
      if(edged) {
        gl.depthMask(false);
        gl.uniform1i(outline,1);
        gl.drawElementsInstanced(gl.TRIANGLES,bodyCount,gl.UNSIGNED_SHORT,body,edged);
        gl.uniform1i(outline,0);
      }
      if(shadowCount) {
        gl.depthMask(false);
        gl.drawElementsInstanced(gl.TRIANGLES,shadowCount,gl.UNSIGNED_SHORT,0,count);
      }
      gl.depthMask(true);
      gl.drawElementsInstanced(gl.TRIANGLES,bodyCount,gl.UNSIGNED_SHORT,body,count);
    }
    gl.bindVertexArray(null);
  }

  // Screen boxes along each vehicle, so a diagonal train does not claim an empty square.
  function footprints() {
    const result=new Map<string,VehicleFootprint>();
    for(let i=0;i<seen;i++) {
      const {id,rail,m}=hits[i];
      const halfW=rail?1.55:1.35, topZ=rail?4.3:3.8;
      const box={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
      const parts:Box[]=[];
      for(const [v0,v1] of rail ? [[-9,-3],[-3,3],[3,9]] : [[-6.2,0],[0,6.2]]) {
        const part={left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity};
        let ahead=true;
        for(const z of [0,topZ]) for(const v of [v0,v1]) for(const u of [-halfW,halfW]) {
          const w=m[3]*u+m[7]*v+m[11]*z+m[15];
          if(w<=0) { ahead=false; continue; }
          grow(part,(1+(m[0]*u+m[4]*v+m[8]*z+m[12])/w)*width/2,(1-(m[1]*u+m[5]*v+m[9]*z+m[13])/w)*height/2);
        }
        if(!ahead) continue;
        parts.push(part);
        grow(box,part.left,part.top);
        grow(box,part.right,part.bottom);
      }
      if(!parts.length) continue;
      const other=result.get(id);
      if(other) {
        other.parts.push(...parts);
        grow(other.box,box.left,box.top);
        grow(other.box,box.right,box.bottom);
        continue;
      }
      const [cx,cy]=center(id)!;
      result.set(id,{box,parts,cx,cy});
    }
    return result;
  }
  function grow(box:Box,x:number,y:number) {
    box.left=Math.min(box.left,x);
    box.right=Math.max(box.right,x);
    box.top=Math.min(box.top,y);
    box.bottom=Math.max(box.bottom,y);
  }
  // The middle of a vehicle on screen, halfway up. A train's two cars share one.
  function center(id:string):[number,number]|undefined {
    let x=0,y=0,cars=0;
    for(let i=0;i<seen;i++) {
      const {id:other,rail,m}=hits[i];
      if(other!==id) continue;
      const z=rail?2.15:1.9, w=m[11]*z+m[15];
      x+=(1+(m[8]*z+m[12])/w)*width/2;
      y+=(1-(m[9]*z+m[13])/w)*height/2;
      cars++;
    }
    return cars ? [x/cars,y/cars] : undefined;
  }

  return {draw,pick,footprints,center,show(shown:boolean) { canvas.hidden=!shown; }};
}
