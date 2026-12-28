"""Group parallel Metro bus shapes into one corridor for the all-routes map."""

import json
import math
from pathlib import Path

from shapely import LineString, MultiLineString, STRtree, line_merge


def segments():
    for route in json.loads(Path("static/network.json").read_text()):
        if route["rail"]:
            continue
        scale = 10 ** route["places"]
        for path in route["paths"]:
            x = y = 0
            points = []
            for dx, dy in zip(path[::2], path[1::2], strict=True):
                x += dx
                y += dy
                points.append((x * 92300 / scale, y * 110930 / scale))
            if len(points) < 2:
                continue
            path = LineString(points).simplify(2).segmentize(22)
            points = list(path.coords)
            for a, b in zip(points, points[1:], strict=False):
                if a != b:
                    yield LineString([a, b])


def heading(segment):
    (x, y), (u, v) = segment.coords
    return math.atan2(v - y, u - x)


# Prefer long straight runs. Nearby cross streets must stay separate.
edges = sorted(segments(), key=lambda e: -e.length)
index = STRtree(edges)
angles = [heading(e) for e in edges]
kept = set()
paths = []
for i, edge in enumerate(edges):
    middle = edge.centroid
    neighbors = index.query(middle, predicate="dwithin", distance=13)
    for j in neighbors:
        if (
            j in kept
            and abs(math.sin(angles[i] - angles[j])) < 0.18
            and 0 < edges[j].project(middle, normalized=True) < 1
        ):
            break
    else:
        kept.add(i)
        paths.append(edge)

merged = line_merge(MultiLineString(paths))
lines = []
for line in merged.geoms:
    coords = [[round(x / 92300, 6), round(y / 110930, 6)] for x, y in line.simplify(1).coords]
    lines.append(coords)
Path("static/bus-corridors.json").write_text(
    json.dumps(dict(type="MultiLineString", coordinates=lines), separators=(",", ":")) + "\n"
)
