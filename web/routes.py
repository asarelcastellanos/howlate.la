"""Run with Python 3 and Shapely 2: python routes.py rail.zip bus.zip."""

import csv
import io
import json
import sys
import zipfile
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

from shapely import LineString

BUS_COLORS = json.loads(Path("src/busColors.json").read_text())


def bus_color(line):
    service = "rapid" if line in BUS_COLORS["rapidLines"] else "local"
    return BUS_COLORS["busways"].get(line, BUS_COLORS[service])


def rows(feed, name):
    with feed.open(name + ".txt") as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))


def stop_data(feed, lines, rail):
    stops = {s["stop_id"]: s for s in rows(feed, "stops")}
    trips = {
        t["trip_id"]: (lines[t["route_id"]], int(t["direction_id"]))
        for t in rows(feed, "trips")
        if t["route_id"] in lines
    }
    served = defaultdict(set)
    destinations = defaultdict(set)
    for row in rows(feed, "stop_times"):
        trip = trips.get(row["trip_id"])
        if not trip:
            continue
        stop = stops[row["stop_id"]]
        served[stop["parent_station"] or row["stop_id"]].add(trip[0])
        if row["destination_code"]:
            destinations[trip].add(row["destination_code"])
    result = []
    for key, services in sorted(served.items()):
        stop = stops[key]
        result.append(
            dict(
                point=[float(stop["stop_lon"]), float(stop["stop_lat"])],
                name=stop["stop_name"],
                lines=sorted(services),
                rail=rail,
            )
        )
    targets = (
        {
            line + str(direction): next(iter(names))
            for (line, direction), names in destinations.items()
            if len(names) == 1
        }
        if rail
        else {}
    )
    return result, targets


def stop_order(feed):
    """Stops in the order vehicles reach them, by line number and direction.

    The first list is the trip pattern through the busiest stops. Each later list
    holds the stops only another pattern serves, such as a branch. Sorting all of
    a line's stops by sequence number would shuffle its branches together.
    """
    trips = {
        t["trip_id"]: (t["route_id"].split("-")[0], int(t["direction_id"]))
        for t in rows(feed, "trips")
    }
    visits = defaultdict(list)
    for row in rows(feed, "stop_times"):
        visits[row["trip_id"]].append((int(row["stop_sequence"]), row["stop_id"]))
    patterns = defaultdict(Counter)
    for trip, stops in visits.items():
        patterns[trips[trip]][tuple(stop for _, stop in sorted(stops))] += 1
    order = defaultdict(lambda: [[], []])
    for (line, direction), counts in sorted(patterns.items()):
        weight = Counter()
        for pattern, runs in counts.items():
            for stop in set(pattern):
                weight[stop] += runs
        seen = set()
        while seen != weight.keys():
            best = max(sorted(counts), key=lambda p: sum(weight[s] for s in set(p) - seen))
            order[line][direction].append([s for s in dict.fromkeys(best) if s not in seen])
            seen.update(best)
    return order


def write(name, data):
    Path(name).write_text(json.dumps(data, separators=(",", ":")) + "\n")


def compact_stops(stops):
    """Pack bus stops into columns. src/stopIndex.ts reads this layout.

    Stops are ordered by name. Coordinates are 1e-5 degrees. Coordinates and
    name indexes hold the difference from the stop before.
    """
    stops = sorted(stops, key=lambda s: (s["name"], s["point"]))
    lines = sorted({line for s in stops for line in s["lines"]})
    served = sorted({tuple(s["lines"]) for s in stops})
    names = sorted({s["name"] for s in stops})
    line_index = {line: i for i, line in enumerate(lines)}
    served_index = {group: i for i, group in enumerate(served)}
    name_index = {name: i for i, name in enumerate(names)}
    columns = dict(x=[], y=[], n=[], s=[])
    last = [0, 0, 0]
    for stop in stops:
        row = [
            round(stop["point"][0] * 1e5),
            round(stop["point"][1] * 1e5),
            name_index[stop["name"]],
        ]
        for key, value, previous in zip("xyn", row, last, strict=True):
            columns[key].append(value - previous)
        columns["s"].append(served_index[tuple(stop["lines"])])
        last = row
    return dict(
        lines=lines,
        served=[[line_index[line] for line in group] for group in served],
        names=names,
        **columns,
    )


def compact_network(features):
    """Pack route shapes as integers. src/network.ts restores the GeoJSON.

    Each route keeps the decimal places of its most precise coordinate, so
    dividing by 10**places returns the exact feed value. A path lists x and y
    in turn, each as the difference from the point before.
    """
    routes = []
    for feature in features:
        paths = feature["geometry"]["coordinates"]
        numbers = [Decimal(repr(value)) for path in paths for point in path for value in point]
        places = max(-number.as_tuple().exponent for number in numbers)
        packed = []
        for path in paths:
            flat = []
            last = [0, 0]
            for point in path:
                scaled = [int(Decimal(repr(value)).scaleb(places)) for value in point]
                flat.extend(value - previous for value, previous in zip(scaled, last, strict=True))
                last = scaled
            packed.append(flat)
        route = feature["properties"]
        routes.append(
            dict(
                line=route["line"],
                rail=route["rail"],
                color=route["color"],
                places=places,
                paths=packed,
            )
        )
    return routes


def map_details(stops, targets, directions):
    write("src/stations.json", [s for s in stops if s["rail"]])
    write("static/bus-stops.json", compact_stops([s for s in stops if not s["rail"]]))
    write("src/mapData.json", dict(targets=targets, directions=directions))


def routes(path, rail, stops, targets, path_directions, order):
    with zipfile.ZipFile(path) as feed:
        shapes = defaultdict(list)
        for row in rows(feed, "shapes"):
            shapes[row["shape_id"]].append(
                (
                    int(row["shape_pt_sequence"]),
                    float(row["shape_pt_lat"]),
                    float(row["shape_pt_lon"]),
                )
            )
        trips = defaultdict(set)
        directions = defaultdict(dict)
        for trip in rows(feed, "trips"):
            trips[trip["route_id"]].add(trip["shape_id"])
            directions[trip["route_id"]][trip["shape_id"]] = trip["direction_id"]
        lines = {}
        for route in rows(feed, "routes"):
            code = route["route_id"]
            name = route["route_long_name"]
            line = name.split()[1] if rail else route["route_short_name"]
            line = line or {"901": "G", "910": "J"}.get(code.split("-")[0])
            if not line or not trips[code]:
                continue
            lines[code] = line
            path_directions[line] = [int(directions[code][key]) for key in sorted(trips[code])]
            paths = []
            for key in sorted(trips[code]):
                points = [(lon, lat) for _, lat, lon in sorted(shapes[key])]
                if rail:
                    paths.append(points)
                    continue
                curve = LineString(points).simplify(0.00008, preserve_topology=False)
                paths.append([[round(x, 5), round(y, 5)] for x, y in curve.coords])
            yield dict(
                line=line,
                rail=rail,
                color="#" + route["route_color"] if rail else bus_color(line),
                description=route["route_desc"] or name,
                paths=paths,
            )
        locations, names = stop_data(feed, lines, rail)
        stops.extend(locations)
        targets.update(names)
        order.update(stop_order(feed))


if __name__ == "__main__":
    stops, targets, directions, order = [], {}, {}, {}
    network = [
        *routes(sys.argv[1], True, stops, targets, directions, order),
        *routes(sys.argv[2], False, stops, targets, directions, order),
    ]
    features = []
    for route in network:
        paths = route.pop("paths")
        features.append(
            dict(
                type="Feature",
                properties=route,
                geometry=dict(type="MultiLineString", coordinates=paths),
            )
        )
    map_details(stops, targets, directions)
    write("src/stopOrder.json", order)
    write("static/network.json", compact_network(features))
    Path("src/routes.json").write_text(json.dumps(network, indent=2) + "\n")
