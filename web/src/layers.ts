import { badgeColor, darkBadgeInk } from './badge';
import busColors from './busColors.json' with { type: 'json' };
import { formatCorridor } from './details';
import type { Vehicle } from './live';
import routes from './routes.json' with { type: 'json' };

export type LayerId = 'rail' | 'busways' | 'rapid' | 'local';
export type LayerRoute = {
  line: string;
  rail: boolean;
  color: string;
  darkInk: boolean;
  layer: LayerId;
  name: string;
  subtitle: string;
  search: string;
};

export const layerOf = (route: { line: string; rail: boolean }): LayerId =>
  route.rail ? 'rail'
  : route.line in busColors.busways ? 'busways'
  : busColors.rapidLines.includes(route.line) ? 'rapid'
  : 'local';

const order: LayerId[] = ['rail', 'busways', 'rapid', 'local'];

export const layerRoutes: LayerRoute[] = routes
  .map(({ line, rail, color, description }) => {
    const name = /^[A-Z]$/.test(line) ? `${line} Line` : `Line ${line}`;
    const subtitle = rail ? name : formatCorridor(line);
    return {
      line, rail, name, subtitle,
      color: badgeColor(color),
      darkInk: darkBadgeInk(line),
      layer: layerOf({ line, rail }),
      search: `${name} ${rail ? '' : `bus ${line}`} ${description} ${subtitle}`.toLowerCase(),
    };
  })
  .sort((a, b) => order.indexOf(a.layer) - order.indexOf(b.layer) || (a.rail ? a.line.localeCompare(b.line) : 0));

const linesIn = (id: LayerId) => layerRoutes.filter(r => r.layer === id).map(r => r.line);

export const layers = [
  { id: 'rail', label: 'Rail', singular: 'train', plural: 'trains', lines: linesIn('rail') },
  { id: 'busways', label: 'Busways', singular: 'bus', plural: 'buses', lines: linesIn('busways') },
  { id: 'rapid', label: 'Rapid', singular: 'bus', plural: 'buses', lines: linesIn('rapid') },
  { id: 'local', label: 'Local', singular: 'bus', plural: 'buses', lines: linesIn('local') },
] satisfies { id: LayerId; label: string; singular: string; plural: string; lines: string[] }[];

export const railLines = linesIn('rail');
export const busLines = layerRoutes.filter(r => !r.rail).map(r => r.line);

// Line numbers that match come first, exact ones ahead of ones that only start the same.
export function findLines(query: string) {
  const text = query.trim().toLowerCase();
  if (!text) return [];
  const number = text.replace(/^(?:line|bus)\s+|\s+line$/g, '');
  const rank = (route: LayerRoute) => {
    const parts = [route.line.toLowerCase(), ...route.line.toLowerCase().split('/')];
    if (parts.includes(number)) return 0;
    if (parts.some(part => part.startsWith(number))) return 1;
    return route.search.includes(text) || route.search.includes(number) ? 2 : 3;
  };
  const ranked = layerRoutes.map(route => ({ route, rank: rank(route) }));
  return [0, 1, 2].flatMap(wanted => ranked.filter(r => r.rank === wanted).map(r => r.route));
}

export const shows = (active: Set<string>, lines: string[]) =>
  active.size === lines.length && lines.every(line => active.has(line));

// What the closed bar says about the lines on the map. Empty when every line is on.
export function linesSummary(active: Set<string>) {
  if (active.size === layerRoutes.length) return '';
  if (active.size === 0) return 'No lines';
  if (active.size === 1) return layerRoutes.find(r => active.has(r.line))?.name ?? '';
  if (shows(active, railLines)) return 'Rail only';
  if (shows(active, busLines)) return 'Buses only';
  const layer = layers.find(l => shows(active, l.lines));
  return layer ? `${layer.label} only` : `${active.size} of ${layerRoutes.length} lines`;
}

export function countVehicles(fleet: Vehicle[]) {
  const counts: Record<LayerId, number> = { rail: 0, busways: 0, rapid: 0, local: 0 };
  for (const vehicle of fleet) counts[layerOf(vehicle)]++;
  return counts;
}
