import order from '../../../stopOrder.json';
import names from '../names.json';
import routes from '../../../routes.json';
import { busColor } from '../../../busColor';
import type { PageServerLoad } from './$types';

export const prerender = true;
export const entries = () => Object.keys(names).map(line => ({line}));
type Entry = { badge:string; to:string[]; via:string; ends?:string };
export const load: PageServerLoad = ({params:{line}}) => {
  const entry = (names as Record<string, Entry>)[line];
  const badge = entry?.badge ?? line;
  const route = routes.find(r => r.line === badge);
  return { line, patterns:order[line as keyof typeof order] ?? [], to:entry?.to ?? [], via:entry?.via ?? '', ends:entry?.ends, name:/^[A-Z]$/.test(badge) ? badge+' Line' : 'Line '+badge,
    r:{ line:badge, rail:route?.rail ?? false, color:route?.color ?? busColor(badge) } };
};
