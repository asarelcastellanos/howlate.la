import data from './mapData.json' with {type:'json'};
import routes from './routes.json' with {type:'json'};
import type { Vehicle } from './live';
import { heading, position, matchTrack } from './motion';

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
    level:stop.rail ? '' : 'Road service'};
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
export function railSections(data:import('geojson').GeoJSON) {
  // Bin short runs for per-frame carriage lookups at portal boundaries.
  const cells=new Map<string,number[][][]>();
  const cell=(n:number)=>Math.floor(n*400);
  const sections=new Map<number[][],{tunnel:boolean,lines:string}>();
  if (data.type==='FeatureCollection') for(const {geometry,properties} of data.features) {
    if (geometry.type!=='LineString' || !properties) continue;
    for (let i=1;i<geometry.coordinates.length;i++) {
      const a=geometry.coordinates[i-1],b=geometry.coordinates[i];
      const points=[a,b];
      sections.set(points,{tunnel:properties.kind==='tunnel',lines:properties.lines});
      for (let x=cell(Math.min(a[0],b[0])-.0003);x<=cell(Math.max(a[0],b[0])+.0003);x++) {
        for (let y=cell(Math.min(a[1],b[1])-.0003);y<=cell(Math.max(a[1],b[1])+.0003);y++) {
          for (const line of properties.lines) {
            const key=line+x+','+y;
            const paths=cells.get(key) ?? [];
            paths.push(points);
            cells.set(key,paths);
          }
        }
      }
    }
  }
  return (line:string,point:number[],radius=3)=>{
    const nearest=matchTrack(cells.get(line+cell(point[0])+','+cell(point[1])) ?? [],point,radius);
    return nearest && sections.get(nearest.track.points);
  };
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
    level: 'Road service',
  };
}
