import { tripStatus, type Timetable, type TripStatus } from './arrivals';
import busColors from './busColors.json' with { type: 'json' };
import type { Vehicle } from './live';

export type VehicleKind = 'Train' | 'Busway' | 'Rapid' | 'Local';
export type LatenessTone = 'ontime' | 'late' | 'early' | 'waiting';

export type RideCall = {
  index: number;
  name: string;
  expectedText: string;
  scheduledText: string;
  showScheduled: boolean;
  countdown: string;
  passed: boolean;
  isNext: boolean;
  point?: [number, number];
};

export type RideView = {
  line: string;
  color: string;
  rail: boolean;
  darkInk: boolean;
  kind: VehicleKind;
  title: string;
  subtitle: string;
  level: string;
  loading: boolean;
  unavailable: boolean;
  status?: TripStatus;
  lateness?: { text: string; tone: LatenessTone };
  leg?: { from: string; to: string; progress: number };
  calls: RideCall[];
};

const laClock = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  hour: 'numeric',
  minute: '2-digit',
});

export function formatLaTime(ms: number) {
  return laClock.format(ms);
}

export function timetableUrl(line: string) {
  return '/trips/' + line.replace('/', '-') + '.json';
}

export function vehicleKind(line: string, rail: boolean): VehicleKind {
  if (rail) return 'Train';
  if (line === 'G' || line === 'J') return 'Busway';
  if (busColors.rapidLines.includes(line)) return 'Rapid';
  return 'Local';
}

export function darkBadgeInk(line: string, rail: boolean) {
  if (rail) return !['A', 'B', 'D'].includes(line);
  return !busColors.rapidLines.includes(line);
}

export function formatLateness(status: TripStatus): { text: string; tone: LatenessTone } {
  if (status.waiting) {
    return {
      text: 'Waiting to depart · ' + formatLaTime(status.calls[0].scheduled),
      tone: 'waiting',
    };
  }
  // Within 60 seconds of schedule counts as on time, matching the 1-minute threshold for showing scheduled times.
  if (Math.abs(status.late) < 60) return { text: 'On time', tone: 'ontime' };
  const mins = Math.round(Math.abs(status.late) / 60);
  return status.late > 0
    ? { text: `${mins} min late`, tone: 'late' }
    : { text: `${mins} min early`, tone: 'early' };
}

export function formatCountdown(expectedMs: number, nowMs: number) {
  const mins = Math.round((expectedMs - nowMs) / 60000);
  if (mins <= 0) return 'Due';
  return `${mins} min`;
}

function isTimetable(value: unknown): value is Timetable {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return Array.isArray(t.stops) && Array.isArray(t.patterns) && Array.isArray(t.timings) &&
    !!t.trips && typeof t.trips === 'object';
}

export function createTimetableLoader(fetcher: typeof fetch = fetch) {
  const cache = new Map<string, Timetable>();
  const pending = new Map<string, Promise<Timetable | undefined>>();

  function cached(line: string) {
    return cache.get(line);
  }

  function load(line: string, signal?: AbortSignal): Promise<Timetable | undefined> {
    const hit = cache.get(line);
    if (hit) return Promise.resolve(hit);
    const active = pending.get(line);
    if (active) return active;

    const timeout = AbortSignal.timeout(10000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const req = fetcher(timetableUrl(line), { signal: combined })
      .then(async res => {
        if (!res.ok) return undefined;
        const parsed: unknown = await res.json();
        if (!isTimetable(parsed)) return undefined;
        cache.set(line, parsed);
        return parsed;
      })
      .catch(() => undefined)
      .finally(() => {
        pending.delete(line);
      });
    pending.set(line, req);
    return req;
  }

  return { cached, load };
}

function stopPoints(table: Timetable, trip: string): [number, number][] | undefined {
  const entry = Object.hasOwn(table.trips, trip) ? table.trips[trip] : undefined;
  if (!entry) return undefined;
  const pattern = table.timings[entry[0]]?.[0];
  const indices = table.patterns[pattern];
  if (!indices) return undefined;
  return indices.map(i => {
    const [, x, y] = table.stops[i];
    return [x / 1e5, y / 1e5];
  });
}

export function buildRideView(
  vehicle: Vehicle,
  info: { name: string; description: string; level: string },
  table: Timetable | undefined,
  loading: boolean,
  nowMs: number,
): RideView {
  const kind = vehicleKind(vehicle.line, vehicle.rail);
  const darkInk = darkBadgeInk(vehicle.line, vehicle.rail);
  const status = table && vehicle.trip
    ? tripStatus(table, vehicle.trip, vehicle.point, vehicle.time)
    : undefined;

  let title = info.name;
  let subtitle = `${kind} · ${info.description}`;
  if (status && status.calls.length > 0) {
    title = 'To ' + status.calls[status.calls.length - 1].name;
    subtitle = `${info.name} · ${kind}`;
  } else if (vehicle.rail && info.description.includes(' · Toward ')) {
    const [dir, dest] = info.description.split(' · Toward ');
    title = 'To ' + dest;
    subtitle = `${info.name} · ${kind} · ${dir}`;
  }

  const points = status && table && vehicle.trip ? stopPoints(table, vehicle.trip) : undefined;
  const calls: RideCall[] = status
    ? status.calls.map((call, index) => {
        const passed = index < status.next;
        const scheduledText = formatLaTime(call.scheduled);
        return {
          index,
          name: call.name,
          expectedText: passed ? scheduledText : formatLaTime(call.expected),
          scheduledText,
          showScheduled: !passed && !status.waiting && Math.abs(call.expected - call.scheduled) >= 60000,
          countdown: index === status.next ? formatCountdown(call.expected, nowMs) : '',
          passed,
          isNext: index === status.next,
          point: points?.[index],
        };
      })
    : [];

  let leg: RideView['leg'];
  if (status && status.calls.length > 0) {
    if (status.waiting) {
      leg = {
        from: status.calls[0].name,
        to: status.calls[1]?.name ?? status.calls[0].name,
        progress: 0,
      };
    } else {
      const prevIdx = Math.max(0, status.next - 1);
      leg = {
        from: status.calls[prevIdx].name,
        to: status.calls[status.next].name,
        progress: Math.max(0, Math.min(1, status.progress)),
      };
    }
  }

  return {
    line: vehicle.line,
    color: vehicle.color,
    rail: vehicle.rail,
    darkInk,
    kind,
    title,
    subtitle,
    level: info.level,
    loading: loading && !status,
    unavailable: !loading && !status,
    status,
    lateness: status ? formatLateness(status) : undefined,
    leg,
    calls,
  };
}
