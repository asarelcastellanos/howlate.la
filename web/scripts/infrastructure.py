"""Build street-level map data from the Southern California OSM PBF.

Run from web with Python, osmium and shapely 2 installed.
"""

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import osmium
from shapely import LineString, Point, Polygon, STRtree, affinity, box, unary_union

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


def track_point(x, y):
    # The same rounding as corridors.py, so vehicle paths and drawn tracks share points.
    return [round((x / 92300 - 118) * 1e6) / 1e6, round((y / 110930 + 34) * 1e6) / 1e6]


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

structures = []
roofs = []


def add(shape, lines, kind, **props):
    if shape.is_empty:
        return
    if shape.geom_type.startswith("Multi"):
        for part in shape.geoms:
            add(part, lines, kind, **props)
        return
    coords = [[lnglat(x, y) for x, y in shape.exterior.coords]]
    coords.extend([[lnglat(x, y) for x, y in hole.coords] for hole in shape.interiors])
    structures.append(
        dict(
            type="Feature",
            properties=dict(lines=lines, kind=kind, **props),
            geometry=dict(type="Polygon", coordinates=coords),
        )
    )


# Pair tracks at each transition, keeping the actual rail alignment intact.
mouths = defaultdict(dict)
bores = defaultdict(list)
for path, lines, underground in tracks:
    for start, inside in [(0, 1), (-1, -2)]:
        mouths[path.coords[start]][underground] = (path.coords[inside], lines)
    if underground:
        bores[lines].append(path)

# A continuous dark casing over both tracks. Close narrow seams between
# adjacent bores, leaving widely separated subway alignments independent.
for lines, paths in bores.items():
    shell = unary_union([p.buffer(2.4, cap_style="flat") for p in paths])
    shell = shell.buffer(1.6).buffer(-1.6).simplify(0.12)
    add(shell, lines, "cutaway", base=0, height=5.9, color="#20374a")

transitions = {p: ends[True] for p, ends in mouths.items() if len(ends) == 2}
rails = STRtree([path for path, _, _ in tracks])


def portal(point, direction, lines, half):
    x, y = point
    lon, _ = lnglat(x, y)
    trench = lines == "CK" or (lines == "E" and -118.285 < lon < -118.279)
    length = 4 if trench else 9
    depth = 4 if trench else 9
    # Measure actual curves on both sides of the opening, not just the
    # spacing at the portal. Keep the supports beyond the full ballast bed.
    near = rails.query(Point(point), predicate="dwithin", distance=16)
    bounds = box(-length, -half - 3, depth, half + 3)
    for i in near:
        path, served, _ = tracks[i]
        if not set(served).intersection(lines):
            continue
        local_path = affinity.rotate(
            affinity.translate(path, -x, -y), -direction, origin=(0, 0), use_radians=True
        ).intersection(bounds)
        if not local_path.is_empty:
            _, south, _, north = local_path.bounds
            half = max(half, max(-south, north) + 2.65)

    def slab(x1, x2, y1, y2, base, height, color, kind="wall"):
        radius = min(0.22, abs(x2 - x1) * 0.46, abs(y2 - y1) * 0.46)
        shape = box(x1, y1, x2, y2).buffer(-radius).buffer(radius, quad_segs=4)
        shape = affinity.rotate(shape, direction, origin=(0, 0), use_radians=True)
        add(affinity.translate(shape, x, y), lines, kind, base=base, height=height, color=color)

    for sign in [-1, 1]:
        edge = half * sign
        slab(-length, 0.3, edge, edge + 0.42 * sign, 0, 0.94, "#697f8a")
        slab(-length, 0.3, edge - 0.05 * sign, edge + 0.47 * sign, 0.94, 1.07, "#dae2e3")
        slab(0, depth, edge, edge + 0.62 * sign, 0, 4.48, "#465d6b")
        slab(-0.46, 1.2, edge - 0.16 * sign, edge + 0.82 * sign, 0, 4.51, "#c7d2d6")
        slab(-0.49, -0.44, edge + 0.06 * sign, edge + 0.58 * sign, 0.18, 4.48, "#233948")
        slab(-0.53, -0.48, edge + 0.22 * sign, edge + 0.40 * sign, 0.45, 4.42, "#ffe1a0")
    roof = affinity.rotate(
        box(-0.62, -half - 0.8, depth, half + 0.8), direction, origin=(0, 0), use_radians=True
    )
    roof = affinity.translate(roof, x, y)
    roofs.append(
        dict(
            lines=lines,
            portal=True,
            vault=[
                *lnglat(roof.centroid.x, roof.centroid.y),
                direction,
                depth + 0.62,
                2 * half + 1.6,
                4.45,
                2.35,
                0.56,
            ],
        )
    )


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
            (
                w
                for w in [3.1, 2.7, 2.45, 2.2, 1.95, 1.7, 1.5, 1.3]
                if interior.covers(footprint(x, 12, w))
            ),
            None,
        )
        if not covered or width is None:
            continue
        span = 12.8 if interior.covers(footprint(x, 12.8, width)) else 12
        for dx in (-4, 4):
            post = footprint(x + dx, 0.35, 0.48).buffer(-0.16).buffer(0.16, quad_segs=4)
            add(post, lines, "canopy", base=1, height=4.98, color="#344c5c")
            add(
                footprint(x + dx, 0.24, width * 0.82),
                lines,
                "canopy",
                base=4.46,
                height=4.68,
                color="#607986",
            )
        roof = footprint(x, span, width)
        vault = [*lnglat(roof.centroid.x, roof.centroid.y), angle, span, width, 4.58, 0.4, 0.18]
        roofs.append(dict(lines=lines, vault=vault))


for platform, lines, covered in platforms:
    draw_platform(platform, lines, covered)


def write(name, data):
    Path("static", name).write_text(json.dumps(data, separators=(",", ":")) + "\n")


def tunnel_labels(paths, portals):
    # Keep the words clear of each tunnel mouth, and skip runs too short to hold them.
    mouths = unary_union([Point(p).buffer(55) for p in portals])
    for path, lines in paths:
        clear = path.difference(mouths)
        for run in getattr(clear, "geoms", [clear]):
            if run.length >= 25:
                yield run, lines


# Tracks load with the map. Structures wait for street level.
write(
    "rail-tracks.json",
    dict(
        type="FeatureCollection",
        features=[
            dict(
                type="Feature",
                properties=dict(lines=lines, kind=kind),
                geometry=dict(
                    type="LineString", coordinates=[track_point(x, y) for x, y in path.coords]
                ),
            )
            for path, lines, kind in [
                *[(path, lines, "tunnel" if tunnel else "track") for path, lines, tunnel in tracks],
                *[
                    (run, lines, "label")
                    for run, lines in tunnel_labels(
                        [(path, lines) for path, lines, tunnel in tracks if tunnel],
                        [local(*r["vault"][:2]) for r in roofs if r.get("portal")],
                    )
                ],
            ]
        ],
    ),
)
write("rail-structures.json", dict(type="FeatureCollection", features=structures, roofs=roofs))


def furniture(bearing, shelter, bench, side):
    # One number a stop, in the order of bus-stops.json. The site unpacks it in infrastructure.ts.
    return bearing << 4 | bool(shelter) << 3 | bool(bench) << 2 | side + 1


# Associate amenities only with a nearby mapped stop, never across an intersection.
tree = STRtree([s[0] for s in stops])
streets = STRtree(roads)
bus = json.loads(Path("static/bus-stops.json").read_text())
x = y = 0
points = []
for dx, dy in zip(bus["x"], bus["y"], strict=True):
    x += dx
    y += dy
    points.append(Point(local(x / 1e5, y / 1e5)))

# Reserve the widest rendered footprint, including clearance at wider zooms.
# Opposite curbs have opposite normals, independent of OSM way direction.
obstacles = STRtree([p for p, _, _ in platforms] + [t for t, _, tunnel in tracks if not tunnel])
poles = STRtree(points)
reserved = {}
amenities = []
for i, point in enumerate(points):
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
    neighbors = poles.query(point, predicate="dwithin", distance=48)
    if any(j in reserved and point.distance(points[j]) < 3.4 for j in neighbors) or len(
        obstacles.query(point, predicate="dwithin", distance=1.7)
    ):
        amenities.append(furniture(bearing, 0, 0, 0))
        continue
    reserved[i] = point
    side = 1
    if shelter or bench:
        for side in (1, -1):
            # Union of layouts at scales 1 through 4.25, with a safety margin.
            end = 22.5 if shelter else 17
            area = box(1.15, -0.25, end, 8.8)
            area = affinity.scale(area, xfact=side, origin=(0, 0))
            area = affinity.translate(
                affinity.rotate(area, bearing, origin=(0, 0)), point.x, point.y
            )
            if len(obstacles.query(area, predicate="intersects")):
                continue
            if any(
                j != i
                and (
                    area.distance(points[j]) < 1.65
                    or (j in reserved and area.intersects(reserved[j]))
                )
                for j in neighbors
            ):
                continue
            reserved[i] = area
            break
        else:
            shelter = bench = False
    amenities.append(furniture(bearing, shelter, bench, side))
write("stop-furniture.json", amenities)
