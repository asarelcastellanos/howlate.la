import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { serviceDay, tripStatus, type Timetable } from '../src/arrivals';
import routes from '../src/routes.json' with { type:'json' };

// Three stops about 922 m apart on one street, ten minutes between each.
const table:Timetable = {
  stops:[['First',-11825000,3405000],['Second',-11824001,3405000],['Third',-11823002,3405000]],
  patterns:[[0,1,2]],
  timings:[[0,600,600]],
  trips:{morning:[0,8*3600],night:[0,24*3600+1800]},
};
const at = (iso:string)=>Date.parse(iso);

test('a vehicle halfway between stops reports its next stop and delay',()=>{
  // Due halfway to the second stop at 8:05.
  const status = tripStatus(table,'morning',[-118.245005,34.05],at('2026-12-28T08:08:00-08:00'))!;
  expect(status.next).toBe(1);
  expect(status.progress).toBeCloseTo(.5,2);
  expect(status.late).toBeCloseTo(180,0);
  expect(status.waiting).toBe(false);
  expect(status.calls.map(call=>call.name)).toEqual(['First','Second','Third']);
  expect(status.calls[1].scheduled).toBe(at('2026-12-28T08:10:00-08:00'));
  expect(Math.abs(status.calls[2].expected-at('2026-12-28T08:23:00-08:00'))).toBeLessThan(1000);
});

test('a vehicle parked at its first stop is waiting, not early',()=>{
  const status = tripStatus(table,'morning',[-118.2499,34.05],at('2026-12-28T07:40:00-08:00'))!;
  expect(status).toMatchObject({waiting:true,late:0,next:0});
  const leaving = tripStatus(table,'morning',[-118.25,34.05],at('2026-12-28T08:04:00-08:00'))!;
  expect(leaving.waiting).toBe(false);
  expect(leaving.late).toBeCloseTo(240,0);
});

test('a trip after midnight belongs to the day before',()=>{
  const status = tripStatus(table,'night',[-118.24001,34.05],at('2026-12-29T00:41:00-08:00'))!;
  expect(status.calls[0].scheduled).toBe(at('2026-12-29T00:30:00-08:00'));
  expect(status.late).toBeCloseTo(60,0);
});

test('service days start 12 hours before noon when the clocks change',()=>{
  expect(serviceDay(at('2026-12-28T15:00:00-08:00'))).toBe(at('2026-12-28T00:00:00-08:00'));
  // Clocks go forward on 14 March 2027 and back on 7 November 2027.
  expect(serviceDay(at('2027-03-14T15:00:00-07:00'))).toBe(at('2027-03-14T00:00:00-07:00'));
  expect(serviceDay(at('2027-11-07T15:00:00-08:00'))).toBe(at('2027-11-07T00:00:00-08:00'));
});

test('unknown trips and reports away from the route give no status',()=>{
  const time = at('2026-12-28T08:08:00-08:00');
  expect(tripStatus(table,'missing',[-118.245,34.05],time)).toBeUndefined();
  expect(tripStatus(table,'constructor',[-118.245,34.05],time)).toBeUndefined();
  expect(tripStatus(table,'morning',[-118.245,34.07],time)).toBeUndefined();
  expect(tripStatus(table,'morning',[-118.245,34.05],at('2026-12-28T13:00:00-08:00'))).toBeUndefined();
});

test('every line has a timetable whose references resolve',()=>{
  const folder = new URL('../static/trips/',import.meta.url);
  expect(readdirSync(folder).sort()).toEqual(routes.map(route=>route.line.replace('/','-')+'.json').sort());
  for (const file of readdirSync(folder)) {
    const {stops,patterns,timings,trips}:Timetable = JSON.parse(readFileSync(new URL(file,folder),'utf8'));
    expect(patterns.flat().every(i=>i<stops.length)).toBe(true);
    expect(timings.every(([pattern,...gaps])=>gaps.length===patterns[pattern].length-1)).toBe(true);
    expect(Object.values(trips).every(([timing])=>timing<timings.length)).toBe(true);
    expect(Object.keys(trips).length).toBeGreaterThan(0);
  }
});

test('track may bend away from the line between two distant stops',()=>{
  const long:Timetable = {
    stops:[['First',-11825000,3405000],['Second',-11820000,3405000]],
    patterns:[[0,1]],timings:[[0,600]],trips:{morning:[0,8*3600]},
  };
  const time = at('2026-12-28T08:05:00-08:00');
  // The stops are about 4.6 km apart, and the vehicle is about 670 m, then 1.7 km, to one side.
  expect(tripStatus(long,'morning',[-118.225,34.056],time)?.next).toBe(1);
  expect(tripStatus(long,'morning',[-118.225,34.065],time)).toBeUndefined();
  // The same 670 m between stops 922 m apart is other work.
  expect(tripStatus(table,'morning',[-118.245,34.056],time)).toBeUndefined();
});
