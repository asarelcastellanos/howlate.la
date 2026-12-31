import colors from '../busColors.json';
import names from '../routeNames.json';
import routes from '../routes.json';

const byLine = new Map(Object.values(names).map(item => [item.badge, item]));
export const modes = ['Rail', 'Busway', 'Bus'];
export const normalize = (value:string) => value.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
export const searchKey = (query:string) => normalize(query).replace(/^(line|bus) | line$/g,'');
export const routeTitle = (route:typeof routes[number]) => {
  const name = byLine.get(route.line);
  if (!name) return route.description;
  // A loop has no two ends to join, so its title is written out.
  return 'ends' in name ? name.ends : name.to.join(' – ');
};
const entries = routes.map(route => {
  const title = routeTitle(route);
  const name = byLine.get(route.line);
  const via = name?.via ?? '';
  const mode = route.rail ? 'Rail' : route.line in colors.busways ? 'Busway' : 'Bus';
  return {route, mode, title, via, text:normalize([title, ...name?.to ?? [], via, route.description].join(' '))};
}).sort((a,b) => modes.indexOf(a.mode)-modes.indexOf(b.mode) || a.route.line.localeCompare(b.route.line,'en',{numeric:true}));

export function findRoutes(query:string,filter='All') {
  const key = searchKey(query);
  const words = key.split(' ');
  return entries.filter(({route,mode,text}) => {
    if (filter !== 'All' && mode !== filter) return false;
    if (!key) return !query.trim();
    const line = normalize(route.line);
    if (line === key || line.split(' ').includes(key)) return true;
    if (/^\d+$/.test(key)) return line.split(' ').some(part => part.startsWith(key));
    return key.length > 1 && words.every(word => text.includes(word));
  });
}
