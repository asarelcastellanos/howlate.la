import colors from './busColors.json' with { type: 'json' };

const busways: Record<string, string> = colors.busways;

export function busColor(line: string) {
  return busways[line] ?? (colors.rapidLines.includes(line) ? colors.rapid : colors.local);
}
