"""Run with Python 3 and Shapely 2: python routes.py rail.zip bus.zip."""

import csv
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

from shapely import LineString


def rows(feed, name):
    with feed.open(name + ".txt") as stream:
        yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))


def routes(path, rail):
    with zipfile.ZipFile(path) as feed:
        shapes = defaultdict(list)
        for row in rows(feed, "shapes"):
            shapes[row["shape_id"]].append(
                (int(row["shape_pt_sequence"]), float(row["shape_pt_lat"]), float(row["shape_pt_lon"]))
            )
        trips = defaultdict(set)
        for trip in rows(feed, "trips"):
            trips[trip["route_id"]].add(trip["shape_id"])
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
    collection = dict(type="FeatureCollection", features=features)
    Path("static/network.geojson").write_text(json.dumps(collection, separators=(",", ":")) + "\n")
    Path("src/routes.json").write_text(json.dumps(network, indent=2) + "\n")
