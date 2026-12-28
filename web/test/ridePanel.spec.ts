import { darkBadgeInk } from '../src/badge';
import { test, expect, type Page } from '@playwright/test';
import type { Timetable } from '../src/arrivals';
import {
  buildRideView,
  createTimetableLoader,
  formatCountdown,
  formatLaTime,
  formatLateness,
  vehicleKind,
} from '../src/ridePanel';
import { advance, matchTrack } from '../src/motion';

// Five stops along 5th/Wilshire in Downtown LA (matching Bus 20 near [-118.2482, 34.04289]).
const busTable: Timetable = {
  stops: [
    ['5th / Wall', -11824620, 3404289],
    ['5th / Main', -11824820, 3404289],
    ['5th / Hill', -11825020, 3404289],
    ['5th / Grand', -11825220, 3404289],
    ['Wilshire / Figueroa', -11825420, 3404289],
    ['Wilshire / Alvarado', -11825620, 3404289],
  ],
  patterns: [[0, 1, 2, 3, 4, 5]],
  timings: [[0, 600, 600, 600, 600, 600]],
  trips: {
    lateTrip: [0, 8 * 3600],
    waitTrip: [0, 8 * 3600 + 1800],
  },
};

const at = (iso: string) => Date.parse(iso);

test('lateness wording, waiting, countdowns and badge contrast', () => {
  const baseCalls = [
    { name: 'First', scheduled: at('2026-12-28T08:00:00-08:00'), expected: at('2026-12-28T08:00:00-08:00') },
    { name: 'Second', scheduled: at('2026-12-28T08:10:00-08:00'), expected: at('2026-12-28T08:10:00-08:00') },
  ];
  expect(formatLateness({ calls: baseCalls, next: 1, progress: 0.5, late: 0, waiting: false })).toEqual({
    text: 'On time',
    tone: 'ontime',
  });
  expect(formatLateness({ calls: baseCalls, next: 1, progress: 0.5, late: 59, waiting: false })).toEqual({
    text: 'On time',
    tone: 'ontime',
  });
  expect(formatLateness({ calls: baseCalls, next: 1, progress: 0.5, late: 240, waiting: false })).toEqual({
    text: '4 min late',
    tone: 'late',
  });
  expect(formatLateness({ calls: baseCalls, next: 1, progress: 0.5, late: -120, waiting: false })).toEqual({
    text: '2 min early',
    tone: 'early',
  });
  expect(formatLateness({ calls: baseCalls, next: 0, progress: 0, late: 0, waiting: true })).toEqual({
    text: 'Waiting to depart · 8:00 AM',
    tone: 'waiting',
  });
  expect(formatLaTime(at('2026-12-28T08:05:00-08:00'))).toBe('8:05 AM');
  expect(formatCountdown(at('2026-12-28T08:05:00-08:00'), at('2026-12-28T08:05:00-08:00'))).toBe('Due');
  expect(formatCountdown(at('2026-12-28T08:09:00-08:00'), at('2026-12-28T08:05:00-08:00'))).toBe('4 min');
  expect(vehicleKind('A', true)).toBe('Train');
  expect(vehicleKind('720', false)).toBe('Rapid');
  expect(vehicleKind('20', false)).toBe('Local');
  expect(vehicleKind('G', false)).toBe('Busway');
  expect(darkBadgeInk('A')).toBe(false);
  expect(darkBadgeInk('E')).toBe(true);
  expect(darkBadgeInk('720')).toBe(false);
  expect(darkBadgeInk('20')).toBe(false);
});

test('timetable loader caches successes and retries failures on the next open', async () => {
  let calls = 0;
  const loader = createTimetableLoader(async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 503 });
    return new Response(JSON.stringify(busTable), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  expect(await loader.load('20')).toBeUndefined();
  expect(loader.cached('20')).toBeUndefined();
  expect(await loader.load('20')).toEqual(busTable);
  expect(loader.cached('20')).toEqual(busTable);
  expect(await loader.load('20')).toEqual(busTable);
  expect(calls).toBe(2);
});

test('buildRideView exposes scheduled time only when expected differs by a minute or more', () => {
  const time = at('2026-12-28T08:13:00-08:00');
  const point = [-118.2482, 34.04289];
  const motion = advance(matchTrack([[[-118.2462, 34.04289], [-118.2562, 34.04289]]], point)!, time, time)!;
  const vehicle = {
    id: '22',
    line: '20',
    rail: false,
    color: '#E87722',
    direction: 1 as const,
    trip: 'lateTrip',
    point,
    time,
    motion,
  };
  const view = buildRideView(vehicle, { name: 'Bus 20', description: 'Westbound · Wilshire Blvd', level: '' }, busTable, false, time);
  expect(view.lateness).toEqual({ text: '3 min late', tone: 'late' });
  expect(view.title).toBe('To Wilshire / Alvarado');
  // Passed stops show only their scheduled time, never an estimated time or strikethrough.
  expect(view.calls[0].passed).toBe(true);
  expect(view.calls[0].expectedText).toBe('8:00 AM');
  expect(view.calls[0].showScheduled).toBe(false);
  expect(view.calls[1].passed).toBe(true);
  expect(view.calls[1].expectedText).toBe('8:10 AM');
  expect(view.calls[1].showScheduled).toBe(false);
  // Upcoming stops show expected time and quieter scheduled time when differing by >= 1 min.
  expect(view.calls[2].showScheduled).toBe(true);
  expect(view.calls[2].expectedText).toBe('8:23 AM');
  expect(view.calls[2].scheduledText).toBe('8:20 AM');
});

test.describe('ride panel in browser', () => {
  test.skip(!process.env.VITE_POSITIONS_URL, 'Requires a build configured for snapshots');

  async function clickVehicle(page: Page, lon: number, lat: number, centered = false) {
    const canvas = page.locator('canvas.maplibregl-canvas');
    const box = (await canvas.boundingBox())!;
    const mercator = (y: number) => Math.asinh(Math.tan((y * Math.PI) / 180)) / (2 * Math.PI);
    const scale = 512 * 2 ** 14;
    const position = centered
      ? { x: box.width / 2, y: box.height / 2 }
      : {
          x: box.width / 2 + ((lon + 118.25) * scale) / 360,
          y: box.height / 2 + (mercator(34.05) - mercator(lat)) * scale,
        };
    await expect(async () => {
      await canvas.click({ position });
      await expect(page.locator('.ride-panel')).toBeVisible({ timeout: 600 });
    }).toPass({ timeout: 6000 });
  }

  test('lazy loads timetable on open, shows lateness, next stops, whole line, and dismisses with focus return', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const fixedTime = at('2026-12-28T08:13:00-08:00');
    await page.clock.setFixedTime(fixedTime);
    const tripRequests: string[] = [];
    await page.route('**/trips/*.json', route => {
      tripRequests.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: busTable });
    });
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', fixedTime / 1000, -118.2482, 34.04289, 1, 'lateTrip']] }),
    );

    await page.goto('/#map');
    await expect(page.locator('.map')).toHaveAttribute('data-vehicles', '1', { timeout: 10000 });
    // No timetable is requested before a vehicle is opened.
    expect(tripRequests).toEqual([]);

    await clickVehicle(page, -118.2482, 34.04289);
    const panel = page.locator('.ride-panel');
    await expect(panel.getByRole('heading', { level: 2 })).toHaveText('To Wilshire / Alvarado');
    await expect(panel).toContainText('Bus 20 · Local');
    await expect(panel).toContainText('3 min late');
    await expect(panel).toContainText('5th / Hill');
    await expect(panel).toContainText('8:23 AM');
    await expect(panel).toContainText('Scheduled 8:20 AM');
    await expect(panel.locator('.ride-countdown')).toHaveText('10 min');
    await expect(panel.locator('.ride-stops li')).toHaveCount(3);
    expect(tripRequests).toEqual(['/trips/20.json']);

    // Whole line expands to all 6 stops with passed stops quiet, showing scheduled time only.
    const wholeBtn = panel.getByRole('button', { name: 'Whole line' });
    await wholeBtn.click();
    await expect(wholeBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(panel.locator('.ride-stops li')).toHaveCount(6);
    const passedItems = panel.locator('.ride-stops li.passed');
    await expect(passedItems).toHaveCount(2);
    await expect(passedItems.nth(0)).toContainText('8:00 AM');
    await expect(passedItems.nth(0)).not.toContainText('8:03 AM');
    await expect(passedItems.nth(0).locator('.ride-scheduled')).toHaveCount(0);
    await expect(passedItems.nth(1)).toContainText('8:10 AM');
    await expect(passedItems.nth(1).locator('.ride-scheduled')).toHaveCount(0);
    await wholeBtn.click();
    await expect(wholeBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(panel.locator('.ride-stops li')).toHaveCount(3);

    // Escape dismisses and returns focus to the map canvas.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.locator('canvas.maplibregl-canvas')).toBeFocused();

    // Reopening the same line uses the cached timetable without another request.
    await clickVehicle(page, -118.2482, 34.04289, true);
    await expect(panel).toContainText('3 min late');
    expect(tripRequests).toEqual(['/trips/20.json']);

    // Close button also dismisses and returns focus to the map canvas.
    await panel.getByRole('button', { name: 'Dismiss details' }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.locator('canvas.maplibregl-canvas')).toBeFocused();
  });

  test('waiting vehicle shows Waiting to depart with departure time and no lateness', async ({ page }) => {
    const fixedTime = at('2026-12-28T08:20:00-08:00');
    await page.clock.setFixedTime(fixedTime);
    const waitTable: Timetable = {
      ...busTable,
      stops: [
        ['5th / Main', -11824820, 3404289],
        ['5th / Hill', -11825020, 3404289],
        ['5th / Grand', -11825220, 3404289],
      ],
      patterns: [[0, 1, 2]],
      timings: [[0, 600, 600]],
      trips: { waitTrip: [0, 8 * 3600 + 1800] },
    };
    await page.route('**/trips/20.json', route => route.fulfill({ json: waitTable }));
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', fixedTime / 1000, -118.2482, 34.04289, 1, 'waitTrip']] }),
    );
    const stamp = fixedTime / 1000;
    await page.goto(`/#map=20;v=-118.2482,34.04289,15,0,0,0;t=20,waitTrip,${stamp},0`);
    const panel = page.locator('.ride-panel');
    await expect(panel).toBeVisible({ timeout: 10000 });
    await expect(panel).toContainText('Waiting to depart · 8:30 AM');
    await expect(panel).not.toContainText('early');
    await expect(panel).not.toContainText('late');
    await expect(panel).not.toContainText('On time');
  });

  test('unknown trip shows plain unavailable message without guessing', async ({ page }) => {
    const fixedTime = at('2026-12-28T08:13:00-08:00');
    await page.clock.setFixedTime(fixedTime);
    await page.route('**/trips/20.json', route => route.fulfill({ json: busTable }));
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', fixedTime / 1000, -118.2482, 34.04289, 1, 'unknownTrip']] }),
    );
    const stamp = fixedTime / 1000;
    await page.goto(`/#map=20;v=-118.2482,34.04289,15,0,0,0;t=20,unknownTrip,${stamp},0`);
    const panel = page.locator('.ride-panel');
    await expect(panel).toBeVisible({ timeout: 10000 });
    await expect(panel).toContainText('Stop times are not available for this trip.');
    await expect(panel).not.toContainText('Road service');
    await expect(panel.locator('.ride-meta')).toHaveCount(0);
    await expect(panel.locator('.ride-stops')).toHaveCount(0);
  });

  test('failed timetable download shows unavailable message, keeps map working, and retries on next open', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const fixedTime = at('2026-12-28T08:13:00-08:00');
    await page.clock.setFixedTime(fixedTime);
    let requests = 0;
    await page.route('**/trips/20.json', route => {
      requests++;
      if (requests === 1) return route.abort();
      return route.fulfill({ json: busTable });
    });
    await page.route('**/positions.json*', route =>
      route.fulfill({ json: [[22, '20', fixedTime / 1000, -118.2482, 34.04289, 1, 'lateTrip']] }),
    );

    await page.goto('/#map');
    await expect(page.locator('.map')).toHaveAttribute('data-vehicles', '1', { timeout: 10000 });
    await clickVehicle(page, -118.2482, 34.04289);
    const panel = page.locator('.ride-panel');
    await expect(panel).toContainText('Stop times are not available for this trip.');
    expect(requests).toBe(1);

    // Dismiss and open again: retries once and loads stop times.
    await panel.getByRole('button', { name: 'Dismiss details' }).click();
    await expect(panel).toHaveCount(0);
    await clickVehicle(page, -118.2482, 34.04289, true);
    await expect(panel).toContainText('3 min late');
    expect(requests).toBe(2);
  });
});
