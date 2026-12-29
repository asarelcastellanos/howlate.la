import { test, expect } from '@playwright/test';
import { guessBus, guessTrain, stationsAlong } from '../src/coast';
import { trainCaption } from '../src/trainLabels';
import type { Vehicle } from '../src/live';
import { advance, guessed, matchTrack, offset, playing, type Guess, type Motion } from '../src/motion';

// A straight track with stations 1, 2 and 3 kilometres along it. Playback runs 30 seconds behind.
const track = [[-118.3, 34], [-118.25, 34]];
const at = (meters: number) => matchTrack([track], [-118.3 + meters / 92300, 34])!;
const train = guessTrain([1000, 2000, 3000].map(meters => ({ name: String(meters), at: meters, speed: 15 })));
const report = (meters: number, second: number, old?: Motion, guess: Guess = train, now = second) =>
  advance(at(meters), second * 1000, now * 1000, old, 30, true, guess)!;
const shown = (motion: Motion, second: number) => offset(motion, (second + 30) * 1000);

test('a train with a late report runs on, slows and stops at the next station', () => {
  const motion = report(1300, 10, report(1150, 0));
  const steps = [...Array(50)].map((_, i) => shown(motion, 11 + i) - shown(motion, 10 + i));
  expect(steps[0]).toBeCloseTo(15, 0);
  expect(Math.min(...steps)).toBeGreaterThanOrEqual(0);
  expect(shown(motion, 40)).toBeGreaterThan(1650);
  expect(shown(motion, 60)).toBeLessThanOrEqual(2000);
  expect(shown(motion, 200)).toBeCloseTo(2000, 3);
  expect(playing(motion, 50_000)).toBe(true);
  // Reduced motion has no use for a guess.
  expect(offset(motion, Infinity)).toBeCloseTo(1300, 3);
});

test('only a report takes a train out of a station', () => {
  expect(shown(report(1000, 10, report(1000, 0)), 60)).toBeCloseTo(1000, 3);
  // One that has just pulled in stays too, even if it stopped a little past the marker.
  for (const arrived of [1000, 1020]) expect(shown(report(arrived, 10, report(850, 0)), 60)).toBeCloseTo(arrived, 3);
  expect(shown(report(1010, 0), 60)).toBeCloseTo(1010, 3);
});

test('the first report of a train already shows it on its way', () => {
  const motion = report(1500, 0);
  expect(shown(motion, -20)).toBeCloseTo(1200, 0);
  expect(shown(motion, -60)).toBeCloseTo(1001, 0);
  expect(shown(motion, 0)).toBeCloseTo(1500, 3);
  expect(shown(motion, 10)).toBeCloseTo(1650, 0);
  // A train first seen at a platform did not have to arrive just now.
  expect(playing(report(1000, 0), 20_000)).toBe(false);
});

test('a late report never makes a vehicle jump, whether the guess ran ahead or fell behind', () => {
  const guessedAt = shown(report(1300, 10, report(1150, 0)), 30);
  for (const reality of [1400, 1590, 1750]) {
    // The report for second 25 lands when playback has reached second 30.
    const next = report(reality, 25, report(1300, 10, report(1150, 0)), train, 60);
    expect(shown(next, 30)).toBeCloseTo(guessedAt, 3);
    let last = guessedAt;
    for (let second = 30.1; second < 60; second += .1) {
      const here = shown(next, second);
      expect(here).toBeGreaterThanOrEqual(last - 1e-6);
      expect(here - last).toBeLessThan(4.6);
      last = here;
    }
  }
});

test('a guess far beyond the next report is dropped', () => {
  const motion = report(1300, 20, report(1050, 0));
  expect(shown(motion, 70) - 1350).toBeGreaterThan(400);
  const next = report(1350, 60, motion, train, 100);
  expect(shown(next, 70)).toBeLessThan(1600);
});

test('a vehicle without a direction follows its reports both ways', () => {
  const plain = (meters: number, second: number, old?: Motion, now = second) =>
    advance(at(meters), second * 1000, now * 1000, old, 28, false, guessBus)!;
  // Longer than the distance at which a guess is dropped, but nothing here is a guess.
  const long = plain(1000, 21, plain(1450, 0));
  expect(shown(long, 0)).toBeCloseTo(1450, 3);
  expect(shown(long, 10)).toBeGreaterThan(1200);
  // It stops while playback is still on its way there.
  const stopped = plain(800, 20, plain(800, 10, plain(1000, 0)), 35);
  expect(shown(stopped, 5)).toBeCloseTo(900, 3);
  expect(shown(stopped, 30)).toBeCloseTo(800, 3);
});

test('a bus with a late report rolls to a halt instead of stopping dead', () => {
  const motion = report(100, 10, report(0, 0, undefined, guessBus), guessBus);
  expect(shown(motion, 12) - 100).toBeGreaterThan(10);
  expect(shown(motion, 60) - 100).toBeLessThan(50);
  expect(playing(motion, 80_000)).toBe(false);
  expect(playing(report(100, 0, undefined, guessBus), 5_000)).toBe(false);
});

test('scheduled speeds come from the timetable of each line', () => {
  const pico = [-118.266118, 34.040735];
  const [first] = stationsAlong([[pico[0] - .01, pico[1]], pico], 'E');
  expect(first).toMatchObject({ name: 'Pico Station', speed: 12 });
  // Westlake / MacArthur Park to Wilshire / Vermont on the B Line, both ways.
  const stops = [[-118.27487, 34.05628], [-118.29017, 34.06238]];
  for (const points of [stops, [...stops].reverse()]) {
    const along = stationsAlong(points, 'B');
    expect(along).toHaveLength(2);
    expect(along[1].speed).toBeGreaterThan(8);
    expect(along[1].speed).toBeLessThan(25);
  }
});

test('a caption says a train is at a station only after a report from there', () => {
  const pico = [-118.266118, 34.040735];
  const path = [[pico[0] - .004, pico[1]], pico, [pico[0] + .004, pico[1]]];
  const fix = (x: number, second: number, old?: Motion) =>
    advance(matchTrack([path], [x, pico[1]])!, second * 1000, second * 1000, old, 30, true, guessTrain(stationsAlong(path, 'E')))!;
  const moving = fix(pico[0] - .0015, 10, fix(pico[0] - .003, 0));
  const vehicle: Vehicle = { id: '1', line: 'E', color: '', rail: true, direction: 0, time: 10_000, point: pico, motion: moving };
  expect(guessed(moving, 90_000)).toBe(true);
  expect(trainCaption(vehicle, 90_000)).toBe('Next: Pico, 0.1 mi');
  expect(trainCaption({ ...vehicle, motion: fix(pico[0], 25, moving) }, 90_000)).toBe('At Pico');
});
