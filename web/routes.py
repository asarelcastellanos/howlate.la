"""Run with Python 3 and Shapely 2: python routes.py rail.zip bus.zip."""

import csv
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

from shapely import LineString, Point, box, get_parts


def rows(feed, name):
    with feed.open(name + ".txt") as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))


def downtown(feed, shapes):
    # Clip a little beyond the view so shifted strokes still reach the edge.
    bounds = box(-118.2696, 34.0364, -118.2373, 34.061)
    tracks = {}
    for route in rows(feed, "routes"):
        letter = route["route_long_name"].split()[1]
        if letter not in "ABDE":
            continue
        directions = {}
        for direction in ("0", "1"):
            candidates = []
            for points in shapes[route["route_id"]][direction]:
                candidates.extend((part for part in get_parts(LineString(points).intersection(bounds)) if not part.is_empty))
            # Small disconnected pieces near Little Tokyo leave the illustration.
            path = max(candidates, key=lambda part: part.length)
            directions[direction] = list(path.coords)
        tracks[letter] = directions
    stations = []
    for stop in rows(feed, "stops"):
        if stop["location_type"] != "1":
            continue
        point = [float(stop["stop_lon"]), float(stop["stop_lat"])]
        if bounds.contains(Point(point)):
            stations.append(dict(id=stop["stop_id"], point=point))
    Path("src/tracks.json").write_text(json.dumps(dict(tracks=tracks, stations=stations)) + "\n")


def downtown_buses(features):
    bounds = box(-118.271, 34.035, -118.236, 34.062)
    buses = {}
    for feature in features:
        if feature["properties"]["rail"]:
            continue
        paths = {}
        for points in feature["geometry"]["coordinates"]:
            for part in get_parts(LineString(points).intersection(bounds)):
                if part.length:
                    path = tuple((round(x,5), round(y,5)) for x,y in part.coords)
                    paths[path] = None
        if paths:
            buses[feature["properties"]["line"]] = list(paths)
    Path("src/buses.json").write_text(json.dumps(buses, separators=(",", ":")) + "\n")


def routes(path, rail):
    with zipfile.ZipFile(path) as feed:
        shapes = defaultdict(list)
        for row in rows(feed, "shapes"):
            shapes[row["shape_id"]].append(
                (int(row["shape_pt_sequence"]), float(row["shape_pt_lat"]), float(row["shape_pt_lon"]))
            )
        trips = defaultdict(set)
        directions = defaultdict(dict)
        for trip in rows(feed, "trips"):
            trips[trip["route_id"]].add(trip["shape_id"])
            if rail:
                directions[trip["route_id"]][trip["shape_id"]] = trip["direction_id"]
        if rail:
            active = defaultdict(lambda: defaultdict(list))
            for code, variants in directions.items():
                for key, direction in sorted(variants.items()):
                    active[code][direction].append([(lon, lat) for _, lat, lon in sorted(shapes[key])])
            downtown(feed, active)
        for route in rows(feed, "routes"):
            code = route["route_id"]
            name = route["route_long_name"]
            line = name.split()[1] if rail else route["route_short_name"]
            line = line or {"901": "G", "910": "J"}.get(code.split("-")[0])
            if not line or not trips[code]:
                continue
            paths = []
            for key in sorted(trips[code]):
                points = [(lon, lat) for _, lat, lon in sorted(shapes[key])]
                if rail:
                    paths.append(points)
                    continue
                curve = LineString(points).simplify(0.00008, preserve_topology=False)
                paths.append([[round(x, 5), round(y, 5)] for x, y in curve.coords])
            yield dict(line=line, rail=rail, color="#" + (route["route_color"] or "FC4C02"),
                       description=route["route_desc"] or name, paths=paths)


if __name__ == "__main__":
    network = [*routes(sys.argv[1], True), *routes(sys.argv[2], False)]
    features = []
    for route in network:
        paths = route.pop("paths")
        features.append(dict(type="Feature", properties=route,
                             geometry=dict(type="MultiLineString", coordinates=paths)))
    downtown_buses(features)
    collection = dict(type="FeatureCollection", features=features)
    Path("static/network.geojson").write_text(json.dumps(collection, separators=(",", ":")) + "\n")
    Path("src/routes.json").write_text(json.dumps(network, indent=2) + "\n")
