import names from '../routeNames.json' with { type: 'json' };
import routes from '../routes.json' with { type: 'json' };

export const pages = [
  { href:'/routes', title:'Routes' },
  { href:'/commute', title:'Commute' },
  { href:'/data', title:'Data & Methods' },
  { href:'/about', title:'About' }
];

export const lineLabel = (line:string) => /^[A-Z]$/.test(line) ? line + ' Line' : 'Line ' + line;

// The names include event shuttles, which the site does not list.
const listed = new Set(routes.map(route => route.line));
// Combined lines share the published route ID, which can be either number.
const linePages = Object.entries(names).filter(([,route]) => listed.has(route.badge)).map(([id,route]) => ({
  line:route.badge, href:'/routes/' + id, title:lineLabel(route.badge)
}));
const links = new Map(linePages.map(item => [item.line, item.href]));
export const routeHref = (line:string) => links.get(line)!;

export function previewPage(path:string) {
  return pages.find(item=>item.href===path) ?? linePages.find(item=>item.href===path);
}
