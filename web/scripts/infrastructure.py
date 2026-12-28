"""Build street-level map data from the Southern California OSM PBF.

Run from web with Python, osmium and shapely 2 installed.
"""

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import osmium
from shapely import LineString, Point, Polygon, STRtree, affinity, box

pbf = sys.argv[1]
members = defaultdict(set)
for rel in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(
    osmium.filter.TagFilter(("route", "light_rail"), ("route", "subway"))
):
    line = rel.tags.get("ref")
    if rel.tags.get("network") == "Metro Rail" and line in {"A", "B", "C", "D", "E", "K"}:
        for member in rel.members:
            if member.type == "w":
                members[member.ref].add(line)


def local(x, y):
    return ((x + 118) * 92300, (y - 34) * 110930)


def lnglat(x, y):
    return [round(x / 92300 - 118, 7), round(y / 110930 + 34, 7)]


roads, stops, tracks, platforms = [], [], [], []
highways = {
    "primary",
    "secondary",
    "tertiary",
    "residential",
    "unclassified",
    "service",
    "trunk",
    "bus_stop",
}
tags = [("highway", h) for h in highways] + [
    ("railway", r) for r in ("light_rail", "subway", "platform")
]
for obj in osmium.FileProcessor(pbf).with_locations().with_filter(osmium.filter.TagFilter(*tags)):
    t = obj.tags
    if obj.is_node() and t.get("highway") == "bus_stop":
        stops.append(
            (
                Point(local(obj.location.lon, obj.location.lat)),
                t.get("shelter") == "yes",
                t.get("bench") == "yes",
            )
        )
    if not obj.is_way() or len(obj.nodes) < 2:
        continue
    if obj.id not in members and not (
        -119 < obj.nodes[0].lon < -117.5 and 33.5 < obj.nodes[0].lat < 34.5
    ):
        continue
    points = [local(n.lon, n.lat) for n in obj.nodes]
    if obj.id not in members:
        if t.get("highway") in highways:
            roads.append(LineString(points))
        continue
    lines = "".join(sorted(members[obj.id]))
    underground = t.get("tunnel") in {"yes", "-1"} or t.get("location") == "underground"
    if t.get("railway") == "platform":
        if points[0] == points[-1] and len(points) >= 4 and not underground:
            platforms.append(
                (
                    Polygon(points).buffer(0),
                    lines,
                    t.get("covered") == "yes" or t.get("shelter") == "yes",
                )
            )
    else:
        tracks.append((LineString(points), lines, underground))

features = []


def add(shape, lines, kind, **props):
    if shape.is_empty:
        return
    if shape.geom_type.startswith("Multi"):
        for part in shape.geoms:
            add(part, lines, kind, **props)
        return
    if shape.geom_type == "Polygon":
        coords = [[lnglat(x, y) for x, y in shape.exterior.coords]]
    else:
        coords = [lnglat(x, y) for x, y in shape.coords]
    features.append(
        dict(
            type="Feature",
            properties=dict(lines=lines, kind=kind, **props),
            geometry=dict(type=shape.geom_type, coordinates=coords),
        )
    )


for path, lines, underground in tracks:
    add(path, lines, "tunnel" if underground else "track")


# A transition needs both a tunnel and open track at the same node. Pair
# parallel tracks before drawing the headwall to avoid a post in the gauge.
mouths = defaultdict(dict)
for path, lines, underground in tracks:
    for start, inside in [(0, 1), (-1, -2)]:
        mouths[path.coords[start]][underground] = (path.coords[inside], lines)
    if underground:
        add(
            path.simplify(0.15).buffer(1.95, cap_style="flat", join_style="mitre"),
            lines,
            "cutaway",
            base=0,
            height=5.6,
            color="#6594ab",
        )

transitions = {p: ends[True] for p, ends in mouths.items() if len(ends) == 2}


def portal(point, direction, lines, half):
    x, y = point
    lon, lat = lnglat(x, y)
    # The airport trench and Expo/USC have short, intermittently covered spans.
    trench = lines == "CK" or (lines == "E" and -118.285 < lon < -118.279)
    length = 5 if trench else 14 if lines == "K" else 10
    depth = 1.4 if trench else 2.6

    def slab(x1, x2, y1, y2, base, height, color, kind="wall"):
        shape = affinity.rotate(box(x1, y1, x2, y2), direction, origin=(0, 0), use_radians=True)
        add(affinity.translate(shape, x, y), lines, kind, base=base, height=height, color=color)

    for sign in [-1, 1]:
        edge = half * sign
        slab(0, depth, edge, edge + 0.55 * sign, 0, 5.9, "#8e999f")
        for i in range(4):
            h = 5.6 - i * 1.4
            start = -length * (i + 1) / 4
            end = -length * i / 4
            slab(start, end, edge, edge + 0.42 * sign, 0, h, "#b3babc")
            slab(start, end, edge - 0.04 * sign, edge + 0.46 * sign, h, h + 0.13, "#e3e6e3")
        slab(0.12, depth, edge, edge - 0.12 * sign, 0, 5.68, "#344653")
        slab(-0.1, 0.05, edge, edge + 0.42 * sign, 3.9, 4.14, "#ffce68")
    slab(0, depth, -half - 0.58, half + 0.58, 5.6, 6.3, "#c5cbcc", "portal")
    slab(-0.08, 0.02, -half, half, 5.52, 5.73, "#344653")
    slab(-0.1, depth + 0.1, -half - 0.65, half + 0.65, 6.3, 6.46, "#eef0ed")


while transitions:
    p, (inside, lines) = transitions.popitem()
    angle = math.atan2(inside[1] - p[1], inside[0] - p[0])
    candidates = [
        q
        for q, (r, other_lines) in transitions.items()
        if other_lines == lines
        and math.dist(p, q) < 9
        and math.cos(angle - math.atan2(r[1] - q[1], r[0] - q[0])) > 0.95
    ]
    if candidates:
        q = min(candidates, key=lambda q: math.dist(p, q))
        transitions.pop(q)
        portal(((p[0] + q[0]) / 2, (p[1] + q[1]) / 2), angle, lines, 2.15 + math.dist(p, q) / 2)
    else:
        portal(p, angle, lines, 2.15)

rails = STRtree([path for path, _, _ in tracks])


def draw_platform(platform, lines, covered):
    if platform.geom_type != "Polygon" or platform.area < 15:
        return
    add(platform, lines, "deck", base=0, height=1, color="#d1cbc0")
    # Only the platform edges facing a track get tactile strips.
    nearby = rails.query(platform, predicate="dwithin", distance=3)
    for i in nearby:
        path, served, _ = tracks[i]
        if not set(lines).intersection(served):
            continue
        edge = platform.difference(platform.buffer(-0.47)).intersection(path.buffer(2.45))
        if edge.area > 1:
            add(edge, lines, "edge", base=1, height=1.06, color="#ffcb38")
    # Approximate canopy bays along the long axis, clipped to the platform.
    rect = list(platform.minimum_rotated_rectangle.exterior.coords)
    a, b = max(zip(rect, rect[1:], strict=False), key=lambda pair: math.dist(*pair))
    angle = math.atan2(b[1] - a[1], b[0] - a[0])
    center = platform.centroid

    def footprint(x, length, width):
        shape = Polygon(
            [(x + u * length / 2, v * width / 2) for u, v in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
        )
        shape = affinity.translate(
            affinity.rotate(shape, angle, origin=(0, 0), use_radians=True),
            center.x,
            center.y,
        )
        return shape

    # Keep a clear walking strip on both sides. Skip a whole bay on a
    # tapered platform instead of clipping its roof or losing a support.
    interior = platform.buffer(-0.85)
    for x in (-14, 0, 14):
        width = next(
            (w for w in [2.7, 2.2, 1.7, 1.3] if interior.covers(footprint(x, 12, w))), None
        )
        if not covered or width is None:
            continue
        for dx in (-4, 4):
            add(footprint(x + dx, 0.35, 0.48), lines, "canopy", base=1, height=4.3, color="#384756")
        for length, depth, base, height, color in [
            (12, width, 4.3, 4.55, "#606f7b"),
            (11.7, width - 0.25, 4.55, 4.68, "#e4e9ea"),
            (11.7, 0.42, 4.68, 4.78, "#9eacb3"),
        ]:
            add(footprint(x, length, depth), lines, "canopy", base=base, height=height, color=color)


for platform, lines, covered in platforms:
    draw_platform(platform, lines, covered)


def write(name, data):
    Path("static", name).write_text(json.dumps(data, separators=(",", ":")) + "\n")


write("rail-infrastructure.json", dict(type="FeatureCollection", features=features))
# Associate amenities only with a nearby mapped stop, never across an intersection.
tree = STRtree([s[0] for s in stops])
streets = STRtree(roads)
bus = json.loads(Path("static/bus-stops.json").read_text())
x = y = 0
points = {}
for dx, dy in zip(bus["x"], bus["y"], strict=True):
    x += dx
    y += dy
    points[f"{x},{y}"] = Point(local(x / 1e5, y / 1e5))

# Reserve the widest rendered footprint, including clearance at wider zooms.
# Opposite curbs have opposite normals, independent of OSM way direction.
obstacles = STRtree([p for p, _, _ in platforms] + [t for t, _, tunnel in tracks if not tunnel])
points_list = list(points.values())
poles = STRtree(points_list)
reserved = {}
amenities = {}
for i, (key, point) in enumerate(points.items()):
    stop, shelter, bench = stops[tree.nearest(point)]
    if point.distance(stop) > 10:
        shelter = bench = False
    road = roads[streets.nearest(point)]
    d = road.project(point)
    a, b = [road.interpolate(max(0, d + v)) for v in [-4, 4]]
    angle = math.atan2(b.y - a.y, b.x - a.x)
    if (point.x - a.x) * -math.sin(angle) + (point.y - a.y) * math.cos(angle) < 0:
        angle += math.pi
    bearing = round(math.degrees(angle)) % 360
    neighbors = poles.query(point, predicate="dwithin", distance=22)
    if any(j in reserved and point.distance(points_list[j]) < 1.6 for j in neighbors) or len(
        obstacles.query(point, predicate="dwithin", distance=0.8)
    ):
        amenities[key] = [bearing, 0, 0, 0]
        continue
    reserved[i] = point
    side = 1
    if shelter or bench:
        for side in (1, -1):
            # Union of layouts at scales 1 through 1.65, with a safety margin.
            end = 8.7 if shelter else 7.2
            area = box(1.15, -0.25, end, 3.7)
            area = affinity.scale(area, xfact=side, origin=(0, 0))
            area = affinity.translate(
                affinity.rotate(area, bearing, origin=(0, 0)), point.x, point.y
            )
            if len(obstacles.query(area, predicate="intersects")):
                continue
            if any(
                j != i
                and (
                    area.distance(points_list[j]) < 0.85
                    or (j in reserved and area.intersects(reserved[j]))
                )
                for j in neighbors
            ):
                continue
            reserved[i] = area
            break
        else:
            shelter = bench = False
    amenities[key] = [bearing, int(shelter), int(bench), side]
write("stop-furniture.json", amenities)
