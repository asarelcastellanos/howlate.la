import { test, expect } from '@playwright/test';
import { busLines, countVehicles, findLines, layerRoutes, layers, linesSummary, railLines } from '../src/layers';
import type { Vehicle } from '../src/live';

const found = (query: string) => findLines(query).map(r => r.line);

test('every line sits in one layer, rail first', () => {
  expect(layers.flatMap(l => l.lines).sort()).toEqual(layerRoutes.map(r => r.line).sort());
  expect(layers.map(l => l.lines).slice(0, 3)).toEqual([['A', 'B', 'C', 'D', 'E', 'K'], ['G', 'J'], ['720', '754', '761']]);
  expect(layerRoutes.slice(0, 6).every(r => r.rail)).toBe(true);
});

test('search puts exact line numbers first and reads streets, letters and combined lines', () => {
  expect(found('20')[0]).toBe('20');
  expect(found('Bus 720')).toEqual(['720']);
  expect(found('a line')[0]).toBe('A');
  expect(found('48')[0]).toBe('10/48');
  expect(found('7').slice(0, 3)).not.toContain('217');
  expect(found('wilshire')).toEqual(expect.arrayContaining(['20', '720']));
  expect(found('  ')).toEqual([]);
  expect(found('no-such-route-9999')).toEqual([]);
});

test('the closed bar names what is on the map', () => {
  const all = layerRoutes.map(r => r.line);
  expect(linesSummary(new Set(all))).toBe('');
  expect(linesSummary(new Set())).toBe('No lines');
  expect(linesSummary(new Set(['A']))).toBe('A Line');
  expect(linesSummary(new Set(['10/48']))).toBe('Line 10/48');
  expect(linesSummary(new Set(railLines))).toBe('Rail only');
  expect(linesSummary(new Set(busLines))).toBe('Buses only');
  expect(linesSummary(new Set(['J', 'G']))).toBe('Busways only');
  expect(linesSummary(new Set(['A', '20']))).toBe(`2 of ${all.length} lines`);
});

test('vehicles count toward their own layer', () => {
  const fleet = [['A', true], ['G', false], ['720', false], ['20', false], ['10/48', false]]
    .map(([line, rail]) => ({ line, rail }) as Vehicle);
  expect(countVehicles(fleet)).toEqual({ rail: 1, busways: 1, rapid: 1, local: 2 });
});
