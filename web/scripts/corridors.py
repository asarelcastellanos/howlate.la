"""Match Metro's ordered trips to directed streets and rail ways before publishing."""

import json
import math
import sys
from collections import defaultdict
from heapq import heappop, heappush
from itertools import pairwise
from pathlib import Path

import osmium


def local(x, y):
    return complex((x + 118) * 92300, (y - 34) * 110930)


def decode(route):
    scale = 10 ** route["places"]
    for path in route["paths"]:
        x = y = 0
        points = []
        for dx, dy in zip(path[::2], path[1::2], strict=True):
            x += dx
            y += dy
            points.append(local(x / scale, y / scale))
        yield points


def encode(points):
    path = []
    x = y = 0
    for point in points:
        u = round((point.real / 92300 - 118) * 1e7)
        v = round((point.imag / 110930 + 34) * 1e7)
        if (u, v) != (x, y):
            path.extend([u - x, v - y])
            x, y = u, v
    return path


def rail_path(ways, start):
    # OSM transit relations list ways in travel order, but each way's own
    # node order can face either direction. Join only at shared endpoints.
    points = []
    for way in ways:
        previous = points[-1] if points else start
        if abs(previous - way[-1]) < abs(previous - way[0]):
            way = way[::-1]
        if points and points[-1] != way[0]:
            raise ValueError(f"Disconnected track near {previous}")
        points.extend(way[1:] if points else way)
    return points


def cell(point):
    return math.floor(point.real / 100), math.floor(point.imag / 100)


def samples(points, step):
    yield points[0]
    for a, b in pairwise(points):
        count = max(1, math.ceil(abs(b - a) / step))
        for k in range(1, count + 1):
            yield a + (b - a) * k / count


class Streets:
    def __init__(self):
        self.positions = {}
        self.edges = defaultdict(list)
        self.cells = defaultdict(list)
        self.intermediate = set()
        self.served = defaultdict(set)

    def node(self, key, point):
        if key not in self.positions:
            self.positions[key] = point
            self.cells[cell(point)].append(key)

    def add(self, way, lines):
        tags = way.tags
        one = tags.get("oneway", "yes" if tags.get("junction") == "roundabout" else "no")
        one = tags.get("oneway:bus", tags.get("oneway:psv", one))
        if tags.get("busway", "").startswith("opposite"):
            one = "no"
        for first, last in pairwise(way.nodes):
            a, b = local(first.lon, first.lat), local(last.lon, last.lat)
            if a == b:
                continue
            # Intermediate nodes give long straight streets matching anchors,
            # but never connect parallel streets, flyovers or crossing ways.
            self.node(first.ref, a)
            self.node(last.ref, b)
            count = math.ceil(abs(b - a) / 18)
            previous = first.ref
            for j in range(1, count + 1):
                key = last.ref
                if j < count:
                    key = -1 - len(self.intermediate)
                    self.intermediate.add(key)
                    self.node(key, a + (b - a) * j / count)
                if lines:
                    self.served[previous].update(lines)
                    self.served[key].update(lines)
                if one != "-1":
                    self.edges[previous].append((key, lines))
                if one not in ("yes", "1", "true"):
                    self.edges[key].append((previous, lines))
                previous = key

    def nearby(self, point):
        x, y = cell(point)
        for i in range(x - 1, x + 2):
            for j in range(y - 1, y + 2):
                for key in self.cells.get((i, j), ()):
                    if abs(self.positions[key] - point) < 25:
                        yield key

    def match(self, points, line):
        # Each checkpoint retains several possible approaches. The next
        # junction can resolve which side of a median the trip is using.
        anchors = list(samples(points, 85))
        states = {}
        for node in self.nearby(points[0]):
            states[node] = (abs(self.positions[node] - points[0]) * 4, (node, None))
        unmatched = (points[0], None)
        missing = 0
        for a, b in pairwise(anchors):
            span = abs(b - a)
            if span < 0.1:
                continue
            heading = (b - a) / span
            queue = [(cost, node) for node, (cost, _) in states.items()]
            queue.sort()
            ends = {}
            while queue:
                cost, node = heappop(queue)
                if states[node][0] != cost:
                    continue
                if cost > span * 2.7 + 80:
                    break
                here = self.positions[node]
                gap = abs(here - b)
                if gap < 23 or (gap < 52 and line in self.served.get(node, ())):
                    ends[node] = (cost + gap * 3, states[node][1])
                for other, lines in self.edges.get(node, ()):
                    there = self.positions[other]
                    delta = there - here
                    offset = (there - a) / heading
                    limit = 60 if line in lines else 35
                    if (
                        abs(offset.imag) > limit
                        or offset.real < -limit
                        or offset.real > span + limit
                    ):
                        continue
                    weight = (
                        1 + abs(offset.imag) * 0.03
                        if line in lines
                        else 1.65 + abs(offset.imag) * 0.065
                    )
                    score = cost + abs(delta) * weight
                    if score < states.get(other, (math.inf,))[0]:
                        states[other] = (score, (other, states[node][1]))
                        heappush(queue, (score, other))
            if ends:
                best = min(c for c, _ in ends.values())
                states = {k: (c - best, p) for k, (c, p) in ends.items() if c <= best + 38}
            else:
                # Preserve the scheduled shape across unmapped or disconnected
                # road segments rather than inventing a detour.
                missing += span
                prior = min(states.values(), key=lambda s: s[0])[1] if states else unmatched
                states = {
                    k: (abs(self.positions[k] - b) * 3, (k, (b, prior))) for k in self.nearby(b)
                }
                unmatched = (b, prior)
        tail = min(states.values(), key=lambda s: s[0])[1] if states else unmatched
        result = []
        while tail:
            key, tail = tail
            if isinstance(key, complex):
                result.append(key)
            elif key not in self.intermediate or not result or not tail:
                result.append(self.positions[key])
        result.reverse()
        return (result if len(set(result)) > 1 else points), missing


# Encode each stretch between junctions once. Opposite trips use a negative
# index to traverse the same arc backwards, without moving the centerline.
def pack(output):
    neighbors = defaultdict(set)
    ends = set()
    for paths in output.values():
        for path in paths:
            ends.update((path[0], path[-1]))
            for a, b in pairwise(path):
                neighbors[a].add(b)
                neighbors[b].add(a)
    junctions = ends | {p for p, n in neighbors.items() if len(n) != 2}
    indices = {}
    arcs = []

    def split(path):
        start = 0
        for i in range(1, len(path)):
            if path[i] not in junctions:
                continue
            arc = tuple(path[start : i + 1])
            start = i
            if arc[::-1] in indices:
                yield -indices[arc[::-1]]
            else:
                if arc not in indices:
                    arcs.append(encode(arc))
                    indices[arc] = len(arcs)
                yield indices[arc]

    paths = {k: [list(split(p)) for p in ps] for k, ps in output.items()}
    return dict(arcs=arcs, paths=paths)


def build(pbf):
    raw = json.loads(Path("static/network.json").read_text())
    routes = {r["line"]: list(decode(r)) for r in raw}
    refs = {ref: r["line"] for r in raw for ref in r["line"].split("/")}
    transit = defaultdict(set)
    rail = defaultdict(list)
    for rel in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(
        osmium.filter.TagFilter(("route", "bus"), ("route", "light_rail"), ("route", "subway"))
    ):
        if rel.tags.get("network") not in (
            "Metro Local",
            "Metro Rapid",
            "Metro Express",
            "Metro Rail",
        ):
            continue
        line = refs.get(rel.tags.get("ref"))
        if not line:
            continue
        ids = [
            m.ref
            for m in rel.members
            if m.type == "w" and not m.role.startswith(("platform", "stop"))
        ]
        if rel.tags.get("route") == "bus":
            for key in ids:
                transit[key].add(line)
        else:
            rail[line].append(ids)
    needed = {i for paths in rail.values() for path in paths for i in path}
    tracks = {}
    streets = Streets()
    area = set()
    for line, paths in routes.items():
        if line in rail:
            continue
        for path in paths:
            for point in samples(path, 75):
                x, y = cell(point)
                area.update((i, j) for i in range(x - 1, x + 2) for j in range(y - 1, y + 2))
    types = (
        "busway",
        "primary",
        "secondary",
        "tertiary",
        "trunk",
        "motorway",
        "residential",
        "unclassified",
        "service",
        "living_street",
    )
    highways = set(types) | {kind + "_link" for kind in types}
    for way in (
        osmium.FileProcessor(pbf)
        .with_locations()
        .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        .with_filter(osmium.filter.KeyFilter("highway", "railway"))
    ):
        if way.id in needed:
            tracks[way.id] = [local(n.lon, n.lat) for n in way.nodes]
        elif way.id in transit or (
            way.tags.get("highway") in highways
            and len(way.nodes)
            and cell(local(way.nodes[0].lon, way.nodes[0].lat)) in area
            and way.tags.get("access") != "private"
        ):
            streets.add(way, transit.get(way.id, ()))
    print("Street graph", len(streets.positions), flush=True)
    output = {}
    for line, paths in routes.items():
        if line in rail:
            variants = rail[line]

            def distance(ids, start=paths[0][0]):
                return min(abs(start - end) for end in (tracks[ids[0]][0], tracks[ids[0]][-1]))

            matched = [
                rail_path([tracks[i] for i in ids], path[0])
                for ids, path in zip(sorted(variants, key=distance), paths, strict=True)
            ]
        else:
            matched = []
            missing = 0
            for path in paths:
                result, lost = streets.match(path, line)
                missing += lost
                matched.append(result)
            print(
                line,
                round(missing),
                round(sum(sum(abs(a - b) for a, b in pairwise(path)) for path in paths)),
                flush=True,
            )
        output[line] = [[p[0], *(b for a, b in pairwise(p) if a != b)] for p in matched]
    Path("static/aligned-network.json").write_text(
        json.dumps(pack(output), separators=(",", ":")) + "\n"
    )


if __name__ == "__main__":
    build(sys.argv[1])
