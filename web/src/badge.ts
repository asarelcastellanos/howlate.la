import busColors from './busColors.json' with { type: 'json' };

export function badgeColor(color: string) {
  if (color === busColors.local) return '#BF5600';
  if (color === busColors.busways.G) return '#CC3F02';
  return color;
}

export function darkBadgeInk(line: string) {
  return ['C', 'E', 'J', 'K'].includes(line);
}

export function badgeInk(line: string) {
  return darkBadgeInk(line) ? '#1c2025' : '#ffffff';
}
