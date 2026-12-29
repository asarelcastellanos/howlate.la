import { matchTrack, type Guess, type Sample } from './motion';
import stations from './stations.json' with { type: 'json' };
import stationLegs from './stationLegs.json' with { type: 'json' };

// `speed` is what the timetable allows on the way in from the station before, in metres per second.
type Station = { name: string; at: number; speed: number };

const known = new WeakMap<number[][], Station[]>();

// The stations a line serves, in order, by distance along one of its tracks.
export function stationsAlong(points: number[][], line: string) {
  let along = known.get(points);
  if (along) return along;
  const legs: Record<string, number[][]> = stationLegs;
  const seconds = new Map(legs[line]?.flatMap(([a, b, time]) => [[`${a} ${b}`, time], [`${b} ${a}`, time]] as const));
  const found = stations
    .flatMap((station, index) => {
      const match = station.lines.includes(line) && matchTrack([points], station.point, 150);
      return match ? [{ index, name: station.name, at: match.distance }] : [];
    })
    .sort((a, b) => a.at - b.at);
  along = found.map(({ index, name, at }, i) => {
    const time = i && seconds.get(`${found[i - 1].index} ${index}`);
    // Scheduled times include about 20 seconds at the platform.
    const speed = time ? (at - found[i - 1].at) / Math.max(20, time - 20) : 12;
    return { name, at, speed: believable(speed) };
  });
  known.set(points, along);
  return along;
}

const believable = (speed: number) => Math.max(3, Math.min(25, speed));
// Metres per second each second a train sheds as it comes into a station.
const braking = .8;
// A report this near a station is a train at its platform.
const platform = 40;

// Where a train probably is around its reports, while the next one is late or before a second one
// lands. It runs at its own speed evened out with the scheduled one, and brakes into the station
// ahead. Only a report takes it out of a station again.
export function guessTrain(stations: Station[]): Guess {
  return {
    before({ time, distance }) {
      const next = stations.findIndex(station => station.at > distance - platform);
      if (next < 1 || stations[next].at - distance < platform) return [];
      const { speed } = stations[next];
      const start = Math.max(stations[next - 1].at + 1, distance - speed * 40);
      return start < distance ? [{ time: time - (distance - start) / speed * 1000, distance: start }] : [];
    },
    after({ time, distance }, speed) {
      if (speed !== undefined && speed < 1) return [];
      // A moving train just short of a station still rolls up to it.
      const short = speed === undefined ? platform : 5;
      if (stations.some(({ at }) => distance > at - short && distance < at + platform)) return [];
      const next = stations.find(station => station.at > distance);
      if (!next) return [];
      const cruise = believable(speed === undefined ? next.speed : (speed + next.speed) / 2);
      const brake = Math.min(next.at - distance, cruise ** 2 / (2 * braking));
      const slowing = time + (next.at - distance - brake) / cruise * 1000;
      const samples: Sample[] = slowing > time ? [{ time: slowing, distance: next.at - brake }] : [];
      for (let i = 1; i <= 6; i++) {
        samples.push({ time: slowing + 2 * brake / cruise * 1000 * i / 6, distance: next.at - brake * (1 - i / 6) ** 2 });
      }
      return samples;
    },
  };
}

// A bus can meet a light or a stop anywhere, so it only rolls to a gentle halt.
export const guessBus: Guess = {
  before: () => [],
  after: ({ time, distance }, speed = 0) => speed < 1 ? [] :
    [1, 2, 4, 7, 11, 16].map(t => ({ time: time + t * 1000, distance: distance + speed * 5 * (1 - Math.exp(-t / 5)) })),
};
