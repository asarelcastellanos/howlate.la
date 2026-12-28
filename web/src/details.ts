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

// These describe infrastructure, not GPS altitude. See README for coverage.
function level(lines:string[], [x,y]:number[], rail:boolean) {
  if (!rail) return 'Road service';
  if (lines.includes('B') || lines.includes('D')) return 'Underground';
  if (lines.includes('A') || lines.includes('E')) {
    if (x>=-118.259 && x<=-118.2386 && y>=34.0483 && y<=34.056) return 'Underground';
    if (Math.hypot((x+118.266118)*92300,(y-34.040735)*110930)<120) return 'Street level';
  }
  return 'Level unverified';
}

export function stopInfo(stop:Stop) {
  return {name:stop.name,description:(stop.rail?'Rail station':'Bus stop')+' · '+stop.lines.join(', '),
    level:level(stop.lines,stop.point,stop.rail)};
}

// Match the displayed position against the same ways used to draw the map.
// A crossing in plan view does not imply shared track.
export function railSections(data:import('geojson').GeoJSON) {
  const byLine=new Map<string,number[][][]>();
  const sections=new Map<number[][],{tunnel:boolean,lines:string}>();
  if (data.type==='FeatureCollection') for(const {geometry,properties} of data.features) {
    if (geometry.type!=='LineString' || !properties) continue;
    const points=geometry.coordinates;
    sections.set(points,{tunnel:properties.kind==='tunnel',lines:properties.lines});
    for(const line of properties.lines) {
      const paths=byLine.get(line) ?? [];
      paths.push(points);
      byLine.set(line,paths);
    }
  }
  return (line:string,point:number[])=>{
    const nearest=matchTrack(byLine.get(line) ?? [],point,3);
    return nearest && sections.get(nearest.track.points);
  };
}

export function vehicleInfo(v:Vehicle,now=Infinity,sectionAt?:ReturnType<typeof railSections>) {
  const degrees = heading(v.motion,now);
  const compass = ['North','Northeast','East','Southeast','South','Southwest','West','Northwest'];
  const direction = v.direction === undefined ? 'Direction unavailable' :
    compass[Math.round(degrees/45)%8]+'bound';
  if (v.rail) {
    const point=position(v.motion,now);
    const section=sectionAt?.(v.line,point);
    const other=section?.lines.replace(v.line,'');
    const where=section?.tunnel ? 'Underground' : level([v.line],point,true);
    const targets:Record<string,string> = data.targets;
    const key = v.line + v.direction;
    const target = v.direction === undefined ? undefined : (targets[key] ?? railFallbacks[key]);
    return {
      name: v.line + ' Line',
      description: direction + (target ? ' · Toward ' + target : ''),
      level: other ? (where==='Level unverified' ? '' : where+' · ')+'Shares track with '+other+' Line' : where,
    };
  }
  const corridor = formatCorridor(v.line);
  return {
    name: v.line === 'G' || v.line === 'J' ? v.line + ' Line' : 'Bus ' + v.line,
    description: corridor ? direction + ' · ' + corridor : direction,
    level: 'Road service',
  };
}
