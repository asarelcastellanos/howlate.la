import colors from './busColors.json' with { type: 'json' };

const busways: Record<string, string> = colors.busways;

export function busColor(line: string) {
  return busways[line] ?? (colors.rapidLines.includes(line) ? colors.rapid : colors.local);
}

const serviceColors = [colors.local, colors.rapid, ...Object.values(busways)];

export function stopColors(lines: string[]) {
  const served = lines.map(busColor);
  return serviceColors.filter(color => served.includes(color));
}
