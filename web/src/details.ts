import data from './mapData.json' with {type:'json'};
import routes from './routes.json' with {type:'json'};
import type { Vehicle } from './live';
import { heading, position, project } from './motion';
import type { Tracks } from './infrastructure';

export type Stop = { point: number[]; name: string; lines: string[]; rail: boolean };

const routeDescriptions = new Map(routes.map(r => [r.line, r.description]));
const railFallbacks: Record<string, string> = {
  A0: 'Pomona / APU',
  C0: 'LAX / Aviation',
};
const brtCorridors: Record<string, string> = {
  G: 'Chatsworth – North Hollywood',
  J: 'El Monte – Harbor Gateway / San Pedro',
};
const tokens: Record<string, string> = {
  LA: 'LA', LAX: 'LAX', UCLA: 'UCLA', USC: 'USC', CSUN: 'CSUN', BRT: 'BRT',
  DTLA: 'Downtown LA', DTWN: 'Downtown', DTW: 'Downtown', WLA: 'West LA',
  SBAY: 'South Bay', BL: 'Blvd', AV: 'Ave', STA: 'Station', CTR: 'Center',
  FWY: 'Fwy', HOSP: 'Hospital', MED: 'Med', TC: 'Transit Center',
  VIA: 'via', W: 'West', E: 'East', N: 'North', S: 'South',
};

export function formatCorridor(line: string) {
  if (brtCorridors[line]) return brtCorridors[line];
  const raw = routeDescriptions.get(line) ?? '';
  if (!raw) return '';
  return raw
    .replace(/\s*-\s*/g, ' – ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[A-Za-z]+/g, word => {
      const upper = word.toUpperCase();
      if (tokens[upper]) return tokens[upper];
      return upper[0] + upper.slice(1).toLowerCase();
    });
}

type SectionAt = ReturnType<typeof railSections>;

// The level comes from the mapped track, not GPS altitude. Until that track is known there is no level to show.
const levelName = (tunnel:boolean) => tunnel ? 'Underground' : 'Above ground';

export function stopInfo(stop:Stop,sectionAt?:SectionAt) {
  const info = {name:stop.name,description:(stop.rail?'Rail station':'Bus stop')+' · '+stop.lines.join(', '),
    level:''};
  if (!stop.rail) return info;
  const levels = new Map<string,string[]>();
  for (const line of stop.lines) {
    // Every B and D station is underground, and some sit too far from the mapped track to match it.
    const tunnel = line==='B' || line==='D' || sectionAt?.(line,stop.point,50)?.tunnel;
    if (tunnel===undefined) return info;
    levels.set(levelName(tunnel),[...levels.get(levelName(tunnel)) ?? [],line]);
  }
  info.level = levels.size===1 ? [...levels.keys()][0]
    : [...levels].map(([name,lines])=>lines.join(', ')+' '+name.toLowerCase()).join(' · ');
  return info;
}

// Match the displayed position against the same ways used to draw the map.
// A crossing in plan view does not imply shared track.
export function railSections({features}:Tracks) {
  type Section = {tunnel:boolean,lines:string};
  type Run = {a:number[],b:number[],section:Section};
  // Bin short runs for per-frame carriage lookups at portal boundaries.
  const cells=new Map<string,Run[]>();
  const cell=(n:number)=>Math.floor(n*400);
  // Wider than the widest lookup below, so the right run is always in the point's own cell.
  const reach=.0006;
  for (const {geometry:{coordinates},properties:{kind,lines}} of features) {
    if (kind==='label') continue;
    const section={tunnel:kind==='tunnel',lines};
    for (let i=1;i<coordinates.length;i++) {
      const a=coordinates[i-1],b=coordinates[i],run={a,b,section};
      for (let x=cell(Math.min(a[0],b[0])-reach);x<=cell(Math.max(a[0],b[0])+reach);x++) {
        for (let y=cell(Math.min(a[1],b[1])-reach);y<=cell(Math.max(a[1],b[1])+reach);y++) {
          for (const line of lines) {
            const key=line+x+','+y;
            const runs=cells.get(key);
            if (runs) runs.push(run);
            else cells.set(key,[run]);
          }
        }
      }
    }
  }
  return (line:string,point:number[],radius:3|26|50=3)=>{
    let best:Section|undefined, error=radius**2;
    for (const {a,b,section} of cells.get(line+cell(point[0])+','+cell(point[1])) ?? []) {
      const {squared}=project(point,a,b);
      if (squared>error) continue;
      error=squared;
      best=section;
    }
    return best;
  };
}

// Locate the portal along each carriage, in mesh-local metres.
export function tunnelMask(sectionAt:SectionAt|undefined,line:string,point:number[],heading:number,scale:number):[number,number] {
  if (!sectionAt) return [0,-1];
  const rad=heading*Math.PI/180;
  const inside=(d:number)=>!!sectionAt(line,[point[0]+d*scale*Math.sin(rad)/92300,
    point[1]+d*scale*Math.cos(rad)/110930])?.tunnel;
  const back=inside(-9),front=inside(9);
  if (back===front) return [0,back?1:-1];
  let lo=-9,hi=9;
  for(let i=0;i<7;i++) {
    const mid=(lo+hi)/2;
    if (inside(mid)===back) lo=mid; else hi=mid;
  }
  const sign=front?1:-1;
  return [sign,-sign*(lo+hi)/2];
}

export function vehicleInfo(v:Vehicle,now=Infinity,sectionAt?:SectionAt) {
  const degrees = heading(v.motion,now);
  const compass = ['North','Northeast','East','Southeast','South','Southwest','West','Northwest'];
  const direction = v.direction === undefined ? 'Direction unavailable' :
    compass[Math.round(degrees/45)%8]+'bound';
  if (v.rail) {
    const point=position(v.motion,now);
    const section=sectionAt?.(v.line,point);
    const other=section?.lines.replace(v.line,'');
    const where=section ? levelName(section.tunnel) : '';
    const targets:Record<string,string> = data.targets;
    const key = v.line + v.direction;
    const target = v.direction === undefined ? undefined : (targets[key] ?? railFallbacks[key]);
    return {
      name: v.line + ' Line',
      description: direction + (target ? ' · Toward ' + target : ''),
      level: other ? where+' · Shares track with '+other+' Line' : where,
    };
  }
  const corridor = formatCorridor(v.line);
  return {
    name: v.line === 'G' || v.line === 'J' ? v.line + ' Line' : 'Bus ' + v.line,
    description: corridor ? direction + ' · ' + corridor : direction,
    level: '',
  };
}
