import data from './mapData.json' with {type:'json'};
import type { Vehicle } from './live';
import { project } from './projection';
import { heading, position } from './motion';

export type Stop = typeof data.stops[number];
export const localStops = data.stops.map(stop=>({...stop,...project(stop.point)}));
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

export function vehicleInfo(v:Vehicle,now=Infinity) {
  const targets:Record<string,string> = data.targets;
  const target = targets[v.line+v.direction];
  const degrees = heading(v.motion,now);
  const compass = ['North','Northeast','East','Southeast','South','Southwest','West','Northwest'];
  const direction = v.direction === undefined ? 'Direction unavailable' :
    compass[Math.round(degrees/45)%8]+'bound';
  return {name:v.rail?v.line+' Line':'Bus '+v.line,
    description:direction+(target?' · Toward '+target:''),
    level:level([v.line],position(v.motion,now),v.rail)};
}
