"""Run in web with Python 3: python3 scripts/trips.py rail.zip bus.zip.

Writes static/trips/<line>.json, one timetable per line. src/arrivals.ts reads
this layout. Trips that share a stop order and running times share one entry,
so a trip is only a reference to them and its start time.

Also writes src/stationLegs.json: for each rail line, two indexes into
src/stations.json and the usual seconds between those stations. src/coast.ts
reads it.
"""

import csv
import io
import json
import shutil
import sys
import zipfile
from collections import Counter, defaultdict
from itertools import pairwise
from math import hypot
from pathlib import Path
from statistics import median

OUT = Path("static/trips")
BUSWAYS = {"901": "G", "910": "J"}


def rows(feed, name):
    with feed.open(name + ".txt") as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))


def seconds(clock):
    hours, minutes, rest = map(int, clock.split(":"))
    return hours * 3600 + minutes * 60 + rest


def index(seen, key):
    return seen.setdefault(key, len(seen))


def timetable(trips, places):
    """Seconds count from the start of the service day and can pass 24 hours."""
    stops, patterns, timings, starts = {}, {}, {}, {}
    for trip, calls in sorted(trips.items()):
        calls.sort()
        pattern = index(patterns, tuple(index(stops, places[stop]) for _, stop, _ in calls))
        times = [time for _, _, time in calls]
        gaps = tuple(b - a for a, b in pairwise(times))
        starts[trip] = [index(timings, (pattern, gaps)), times[0]]
    return dict(
        stops=list(stops),
        patterns=list(patterns),
        timings=[[pattern, *gaps] for pattern, gaps in timings],
        trips=starts,
    )


def lines(path, rail, shown):
    with zipfile.ZipFile(path) as feed:
        names = {}
        for route in rows(feed, "routes"):
            code = route["route_id"]
            line = route["route_long_name"].split()[1] if rail else route["route_short_name"]
            line = line or BUSWAYS.get(code.split("-")[0])
            if line in shown:
                names[code] = line
        places = {
            stop["stop_id"]: (
                stop["stop_name"],
                round(float(stop["stop_lon"]) * 1e5),
                round(float(stop["stop_lat"]) * 1e5),
            )
            for stop in rows(feed, "stops")
        }
        line_of = {
            trip["trip_id"]: names[trip["route_id"]]
            for trip in rows(feed, "trips")
            if trip["route_id"] in names
        }
        trips = defaultdict(lambda: defaultdict(list))
        for call in rows(feed, "stop_times"):
            line = line_of.get(call["trip_id"])
            if line:
                trips[line][call["trip_id"]].append(
                    (int(call["stop_sequence"]), call["stop_id"], seconds(call["departure_time"]))
                )
        for line, calls in trips.items():
            yield line, timetable(calls, places)


def station_legs(line, table, stations):
    """Medians over every trip, both directions together."""
    served = [i for i, station in enumerate(stations) if line in station["lines"]]

    def nearest(stop):
        _, x, y = stop
        return min(
            served,
            key=lambda i: hypot(
                (stations[i]["point"][0] - x / 1e5) * 92300,
                (stations[i]["point"][1] - y / 1e5) * 110930,
            ),
        )

    station_of = [nearest(stop) for stop in table["stops"]]
    trips = Counter(timing for timing, _ in table["trips"].values())
    legs = defaultdict(list)
    for timing, (pattern, *gaps) in enumerate(table["timings"]):
        calls = [station_of[stop] for stop in table["patterns"][pattern]]
        for a, b, gap in zip(calls, calls[1:], gaps, strict=False):
            if a != b:
                legs[min(a, b), max(a, b)] += [gap] * trips[timing]
    return [[a, b, round(median(gaps))] for (a, b), gaps in sorted(legs.items())]


if __name__ == "__main__":
    routes = json.loads(Path("src/routes.json").read_text())
    shown = {route["line"] for route in routes}
    tables = [*lines(sys.argv[1], True, shown), *lines(sys.argv[2], False, shown)]
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir()
    for line, table in tables:
        name = line.replace("/", "-") + ".json"
        (OUT / name).write_text(json.dumps(table, separators=(",", ":")) + "\n")
    stations = json.loads(Path("src/stations.json").read_text())
    rail = {route["line"] for route in routes if route["rail"]}
    legs = {line: station_legs(line, table, stations) for line, table in tables if line in rail}
    packed = json.dumps(legs, separators=(",", ":"), sort_keys=True)
    Path("src/stationLegs.json").write_text(packed + "\n")
