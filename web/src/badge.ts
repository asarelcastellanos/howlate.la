// Metro's service icons at https://www.metro.net/riding/schedules/ use
// slightly different B and K fills from the route data used on the map.
export function badgeColor(route: { line: string; color: string }) {
  if (route.line === 'B') return '#E3131B';
  if (route.line === 'K') return '#E96BB0';
  return route.color;
}

export function darkBadgeInk(line: string) {
  return ['E', 'J', 'K'].includes(line);
}
