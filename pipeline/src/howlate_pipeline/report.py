"""The checks that run every time, and the numbers they are checked against.

These are the point of the job, not decoration. The ranges below come from
measured service days across the whole network, so a day that falls outside one
is saying something changed: Metro's feed, the timetable, or this code. Without
them a broken join still produces a plausible-looking median and nothing
anywhere says otherwise.

A check that fails is printed and the run carries on. The output is still worth
having, and a job that refuses to write anything because one line looks odd
would lose a day of results to protect nothing.
"""

import json
from pathlib import Path

import duckdb

from howlate_pipeline import RAIL_AGENCY, railmatch
from howlate_pipeline.gtfs import line_code
from howlate_pipeline.railmatch import FIT_MARGIN, FIT_SECONDS, MIN_RUN_STOPS

# A stop a vehicle reported at, as opposed to one placed between two reports. The
# coverage numbers and the silent-lines check count only these, so a bug that
# stopped the feed reaching a line cannot be hidden by estimates around it.
SEEN = "source NOT IN ('none', 'interpolated')"

# Ranges, not points, because real days differ: weekends run less service and
# holidays run almost none.
EXPECTED = {
    # Counts an observation on a trip that every timetable copy lists only under a
    # service starting after the day as matched, so only a trip in no timetable,
    # or one under an expired or removed service, can fail it. The raw join_rate
    # stays in the stats. On some days a few hundred rail trips are listed only
    # that way.
    "matched_rate": (
        99.9,
        100.0,
        "observations matching a scheduled stop, or a trip listed only under a later-start service",
    ),
    # The network-wide cap on matched_rate's exemption. If a calendar or
    # service-selection bug marked most of a day's services later-start, nearly
    # every observation would count as explained and matched_rate would pass. It
    # was under 1% on the worst day measured and 0 on most. 5% leaves headroom
    # and still fails a day where most of the network is hidden. It does not see
    # a part of the network that is small against the whole, because rail is
    # about 4% of observations and one rail line less than that. explained_lines
    # covers that.
    "explained_pct": (
        0.0,
        5.0,
        "observations on trips listed only under a later-start service",
    ),
    "stop_id_match": (99.9, 100.0, "reported stop_id agreeing with the timetable"),
    "coverage": (
        55.0,
        90.0,
        "scheduled stops with a timed arrival, not counting interpolated ones",
    ),
    # Wide because the feed itself has changed: the share rose from under 60% to
    # about 75% when it began sending more STOPPED_AT records, and coverage rose
    # with it, so a high value is not a break.
    "stopped_pct": (35.0, 90.0, "of those, timed from a STOPPED_AT record"),
    "median_delay_min": (-1.0, 6.0, "median delay, mid-route"),
    "absurd_pct": (0.0, 0.5, "delays beyond an hour"),
    "early_pct": (0.0, 2.0, "mid-route arrivals over 5 min early"),
    # On the days checked, every timed arrival named a vehicle and about 98% of
    # scheduled trips were seen. The trips range is wider, to allow for weekends
    # and holidays.
    "vehicle_known": (99.9, 100.0, "timed arrivals naming a vehicle"),
    "trips_seen": (90.0, 100.0, "scheduled trips with any report"),
    # The highest share, on any one rail line with MIN_LINE_RUNS or more judged
    # runs, of runs that fit another trip of the line much better than the trip
    # they reported (see rail_misfits). Per line because a network-wide share
    # dilutes: one bad line can read over 20% while all rail reads 5%. Over 48
    # measured days the highest line was a median 2.6%. 42 days stayed at or under
    # 9% and 6 were over 10%, the worst at 24%, so 10 is where the measured days
    # stop being close to each other. Trips listed only under a later-start
    # service have no timetable to fit, and explained_pct counts those (#177).
    "rail_misfit_pct": (
        0.0,
        10.0,
        "rail runs that fit another trip's timetable much better than their reported trip, "
        "on the worst line",
    ),
}


# Stadium shuttles that the bus timetable schedules on some days and the vehicle
# feed never reports. A subset of EVENT_ONLY in
# collector/src/howlate_collector/routes.py (9, 22 and 694 to 697), copied here
# because the two packages install separately and neither may import the other.
# A test reads the collector's file and fails if this set holds a line that the
# collector's does not.
#
# Only the lines that are silent on every day they are scheduled are exempt.
# Over 85 graded days, lines 9 and 22 were scheduled on 24 and had no timed stop
# on any of them, which failed the silent-lines check every time. Whether Metro
# ran them on those days is not established.
#
# Lines 694 to 697 stay under the check. Line 697 has a timed arrival on most of
# its trips when it runs, so a silent 697 would be an outage that exempting it
# would hide. Lines 694 to 696 were not scheduled on any of those days.
EVENT_ONLY = frozenset({"9", "22"})


def summarise(
    con: duckdb.DuckDBPyConnection, rail: list[tuple[str, int, int]] | None = None
) -> dict[str, float]:
    """Every headline number for the day, in one pass over the joined table."""
    row = con.sql(f"""
        SELECT
          count(*)                                                  AS scheduled_stops,
          count(*) FILTER (WHERE {SEEN})                            AS measured,
          count(*) FILTER (WHERE source = 'interpolated')           AS interpolated,
          count(*) FILTER (WHERE source = 'stopped_at')            AS stopped,
          count(*) FILTER (WHERE source = 'approach')              AS approached,
          count(*) FILTER (WHERE is_terminus AND source = 'stopped_at') AS terminus_stopped,
          count(*) FILTER (WHERE is_terminus AND source = 'approach')   AS terminus_approach,
          count(DISTINCT trip_id)                                   AS trips,
          count(DISTINCT line)                                      AS lines,
          median(delay_seconds) FILTER (WHERE NOT is_origin)        AS median_delay,
          quantile_cont(delay_seconds, 0.75) FILTER (WHERE NOT is_origin) AS p75,
          quantile_cont(delay_seconds, 0.95) FILTER (WHERE NOT is_origin) AS p95,
          quantile_cont(delay_seconds, 0.99) FILTER (WHERE NOT is_origin) AS p99,
          count(*) FILTER (WHERE abs(delay_seconds) > 3600)         AS absurd,
          count(*) FILTER (WHERE NOT is_origin AND delay_seconds < -300) AS early,
          count(*) FILTER (WHERE delay_seconds IS NOT NULL)         AS with_delay
        FROM arrivals
    """).fetchone()

    keys = [
        "scheduled_stops",
        "measured",
        "interpolated",
        "stopped",
        "approached",
        "terminus_stopped",
        "terminus_approach",
        "trips",
        "lines",
        "median_delay",
        "p75",
        "p95",
        "p99",
        "absurd",
        "early",
        "with_delay",
    ]
    assert row is not None
    stats = dict(zip(keys, row, strict=True))

    # Observations are counted from the observation side, not the joined side: a
    # report that only ever looked at rows that joined could never notice one
    # that did not.
    obs = con.sql("""
        SELECT count(*) AS total,
               count(*) FILTER (WHERE s.trip_id IS NOT NULL) AS joined,
               count(*) FILTER (WHERE s.stop_id = o.reported_stop_id) AS stop_match,
               count(*) FILTER (WHERE o.distinct_stop_ids > 1) AS ambiguous
        FROM observed o
        LEFT JOIN scheduled s
          ON s.agency = o.agency AND s.trip_id = o.trip_id
         AND s.stop_sequence = o.stop_sequence
    """).fetchone()
    assert obs is not None
    stats |= dict(zip(["observations", "joined", "stop_match", "ambiguous"], obs, strict=True))

    explained = explained_unmatched(con)
    stats["explained"] = sum(observations for _, observations, _ in explained)
    stats["explained_trips"] = sum(trips for _, _, trips in explained)

    stats["join_rate"] = (
        100 * stats["joined"] / stats["observations"] if stats["observations"] else 0
    )
    stats["matched_rate"] = (
        100 * (stats["joined"] + stats["explained"]) / stats["observations"]
        if stats["observations"]
        else 0
    )
    stats["explained_pct"] = (
        100 * stats["explained"] / stats["observations"] if stats["observations"] else 0
    )
    stats["stop_id_match"] = 100 * stats["stop_match"] / stats["joined"] if stats["joined"] else 0
    stats["coverage"] = (
        100 * stats["measured"] / stats["scheduled_stops"] if stats["scheduled_stops"] else 0
    )
    stats["interpolated_pct"] = pct(stats["interpolated"], stats["scheduled_stops"])
    stats["stopped_pct"] = (
        100 * stats["stopped"] / stats["scheduled_stops"] if stats["scheduled_stops"] else 0
    )
    stats["median_delay_min"] = (stats["median_delay"] or 0) / 60
    stats["absurd_pct"] = 100 * stats["absurd"] / stats["with_delay"] if stats["with_delay"] else 0
    stats |= dict(
        zip(
            ["timed", "timed_with_vehicle"],
            con.sql("""
                SELECT count(*) FILTER (WHERE actual_time IS NOT NULL),
                       count(*) FILTER (WHERE actual_time IS NOT NULL AND vehicle_id IS NOT NULL)
                FROM arrivals
            """).fetchall()[0],
            strict=True,
        )
    )
    stats["vehicle_known"] = (
        100 * stats["timed_with_vehicle"] / stats["timed"] if stats["timed"] else 0
    )
    trips_total, trips_seen = con.sql(
        "SELECT count(*), count(*) FILTER (WHERE reports > 0) FROM trips"
    ).fetchall()[0]
    stats["trips_seen"] = 100 * trips_seen / trips_total if trips_total else 0
    stats["early_pct"] = 100 * stats["early"] / stats["with_delay"] if stats["with_delay"] else 0
    if rail is None:
        rail = rail_misfits(con)
    stats["rail_misfit_pct"] = max(
        (pct(misfits, runs) for _, runs, misfits in rail if runs >= MIN_LINE_RUNS), default=0.0
    )
    return stats


ADVISORY_NOTE = "advisory while the rail matcher is off, so a failure here does not fail the day"

EXPLAINED_NOTE = (
    "These trips are in every timetable copy that lists them only under a service whose "
    "start date is after this date, so they have no scheduled stops to grade against "
    "and stay ungraded."
)

# One row per trip: its route, and whether it is explained. A trip any copy
# lists under a running service is a real join failure, so it is not explained
# however another copy lists it. An expired service, a wrong weekday, a
# calendar_dates removal and a service with no calendar row are not explained
# either, because only a later start date has been measured as a cause.
_TRIP_LISTING = """
    SELECT agency, trip_id, min(route_id) AS route_id,
           NOT bool_or(service_active) AND bool_and(service_later) AS explained
    FROM listed_trips GROUP BY agency, trip_id
"""


def explained_unmatched(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """Observations on trips that no copy lists under a running service, only later-start.

    Per feed: observations, and distinct trips. Every listing of the trip is
    in trips.txt under a service whose start_date is after today, so it has no
    row in `scheduled` and the observation cannot join. A trip in no copy read
    is not counted here, and neither is a stop the timetable lacks on a trip
    that does run today, or a trip under an expired or removed service.
    """
    return con.sql(f"""
        SELECT o.agency, count(*) AS observations, count(DISTINCT o.trip_id) AS trips
        FROM observed o
        JOIN ({_TRIP_LISTING}) l
          ON l.agency = o.agency AND l.trip_id = o.trip_id AND l.explained
        GROUP BY o.agency ORDER BY o.agency
    """).fetchall()


# Fewest observed trips on a line before it can fail explained_lines. Without a
# floor, a line with one stray report on a later-start trip would fail the day.
# The 5 is a judgment, not a measurement. On the days measured, each line with
# explained trips also had matched trips beside them, which is what keeps the
# check passing.
MIN_LINE_TRIPS = 5


def fully_explained_lines(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """Lines with at least MIN_LINE_TRIPS observed trips, every one of them explained.

    A line is hidden when nothing the vehicles reported on it was graded, and
    neither explained_pct nor matched_rate can see that for a small line. The
    line is the trip's route_id through `gtfs.line_code`, counted per feed. A
    trip in no timetable copy has no route here and is left to matched_rate.
    """
    by_route = con.sql(f"""
        SELECT l.agency, l.route_id, count(*) AS trips,
               count(*) FILTER (WHERE l.explained) AS explained
        FROM (SELECT DISTINCT agency, trip_id FROM observed) o
        JOIN ({_TRIP_LISTING}) l ON l.agency = o.agency AND l.trip_id = o.trip_id
        GROUP BY l.agency, l.route_id
    """).fetchall()
    totals: dict[tuple[str, str], list[int]] = {}
    for agency, route_id, trips, explained in by_route:
        counts = totals.setdefault((agency, line_code(route_id)), [0, 0])
        counts[0] += trips
        counts[1] += explained
    return sorted(
        (agency, line, trips)
        for (agency, line), (trips, explained) in totals.items()
        if trips >= MIN_LINE_TRIPS and trips == explained
    )


# Fewest judged runs on a line before it can fail the check. Lines have 60 to 459
# judged runs on a normal day, and had 24 to 52 on a day when half of the
# archive's files were missing. Below 30, one run is over 3%.
MIN_LINE_RUNS = 30


def rail_misfits(con: duckdb.DuckDBPyConnection) -> list[tuple[str, int, int]]:
    """For each rail line, the runs judged and how many fit another trip much better.

    A run is one vehicle on one trip_id of `observations`, which is the trip the
    grader used. With the matcher on, a run `arrivals.match_rail_runs` moved to
    its fitted trip is judged on that trip and a run it dropped is not judged, so
    a day when the feed labels trains with the wrong ids fails only for the runs
    the matcher trusted. Its miss against a trip is the
    median, over the stops it was timed at, of the seconds between its first
    STOPPED_AT and the trip's scheduled arrival. The run is a misfit when another
    trip on the same route and direction, scheduled at every stop the run was timed
    at, has a miss of at most FIT_SECONDS and the reported trip's miss is at least
    FIT_MARGIN worse. Only runs timed at MIN_RUN_STOPS or more non-origin stops are
    judged, and a run on a trip with no scheduled stops cannot be, so a later-start
    trip is left to explained_pct. The line is the judged trip's route_id.

    A failing `rail_misfit_pct` is advisory while `railmatch.ENABLED` is False
    (see `binding`): it shows as failed here and in the saved report but does not
    fail the day.
    """
    return con.execute(
        """
        WITH timed AS (
            SELECT o.vehicle_id, o.trip_id, s.stop_id, s.route_id, s.direction_id,
                   min(o.ts) AS ts
            FROM observations o
            JOIN scheduled s
              ON s.agency = o.agency AND s.trip_id = o.trip_id
             AND s.stop_sequence = o.stop_sequence
            WHERE o.agency = ? AND o.status = 'STOPPED_AT'
              AND o.vehicle_id IS NOT NULL AND NOT s.is_origin
            GROUP BY ALL
        ),
        runs AS (
            SELECT vehicle_id, trip_id, count(*) AS stops
            FROM timed GROUP BY ALL HAVING count(*) >= ?
        ),
        fits AS (
            SELECT t.vehicle_id, t.trip_id, t.route_id, c.trip_id AS fitted,
                   median(abs(t.ts - c.scheduled_arrival)) AS miss
            FROM timed t
            JOIN runs r USING (vehicle_id, trip_id)
            JOIN scheduled c
              ON c.agency = ? AND c.route_id = t.route_id AND c.direction_id = t.direction_id
             AND c.stop_id = t.stop_id AND NOT c.is_origin
            GROUP BY t.vehicle_id, t.trip_id, t.route_id, c.trip_id, r.stops
            HAVING count(*) = r.stops
        ),
        judged AS (
            SELECT route_id,
                   min(miss) FILTER (WHERE fitted = trip_id) AS reported,
                   min(miss) FILTER (WHERE fitted <> trip_id) AS other
            FROM fits GROUP BY vehicle_id, trip_id, route_id
        )
        SELECT route_id, count(*),
               count(*) FILTER (WHERE other <= ? AND reported - other >= ?)
        FROM judged GROUP BY route_id ORDER BY route_id
        """,
        [RAIL_AGENCY, MIN_RUN_STOPS, RAIL_AGENCY, FIT_SECONDS, FIT_MARGIN],
    ).fetchall()


def rail_matching(con: duckdb.DuckDBPyConnection) -> list[tuple[str, int, int, int]]:
    """For each rail line, the runs trusted, matched by position, and left ungraded.

    Empty when the matcher is off or the day had no rail runs.
    """
    return con.sql("""
        SELECT line, count(*) FILTER (WHERE outcome = 'trusted'),
               count(*) FILTER (WHERE outcome = 'matched'),
               count(*) FILTER (WHERE outcome = 'ungraded')
        FROM rail_runs GROUP BY line ORDER BY line
    """).fetchall()


def notes(stats: dict) -> list[str]:
    """One plain sentence for each thing on this day that explains a number."""
    return [EXPLAINED_NOTE] if stats["explained"] else []


def by_agency(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """Scheduled stops and lines per feed.

    Worth its own check because a whole feed can disappear without any other
    number looking wrong. Choosing the wrong rail timetable once deleted all six
    rail lines while coverage, delay and stop_id agreement all stayed green, and
    only the join rate dipped, which reads like a data problem rather than a
    missing feed.
    """
    return con.sql(f"""
        SELECT agency, count(DISTINCT line) AS lines, count(*) AS scheduled_stops,
               count(*) FILTER (WHERE {SEEN}) AS measured,
               count(*) FILTER (WHERE source = 'interpolated') AS interpolated
        FROM arrivals GROUP BY agency ORDER BY agency
    """).fetchall()


def _never_seen(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    return con.sql(f"""
        SELECT agency, line, count(*) AS scheduled_stops
        FROM arrivals GROUP BY agency, line
        HAVING count(*) FILTER (WHERE {SEEN}) = 0
        -- Ties broken by name, so the saved report is the same on every run.
        ORDER BY scheduled_stops DESC, agency, line
    """).fetchall()


def silent_lines(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """Lines the timetable ran today that nothing was ever seen on.

    A line that does not run today has no scheduled stops and so cannot appear
    here. Lines 9 and 22 are the exception: the timetable schedules them on
    days the feed never reports them, so they are left out and listed by
    silent_event_lines instead. Every other silent line, including the other
    shuttles, is a fault.
    """
    return [row for row in _never_seen(con) if row[1] not in EVENT_ONLY]


def silent_event_lines(con: duckdb.DuckDBPyConnection) -> list[tuple]:
    """Exempt event-only lines (9 and 22) that were scheduled today and never seen.

    Informational only. Nothing was measured on these, and a day where they
    were never seen does not say whether Metro ran them.
    """
    return [row for row in _never_seen(con) if row[1] in EVENT_ONLY]


def pct(part: float, whole: float) -> float:
    return 100 * part / whole if whole else 0.0


def minutes(seconds: float | None) -> str:
    """A delay in minutes, or n/a for a day with nothing timed mid-route."""
    return "n/a" if seconds is None else f"{seconds / 60:+.1f}"


def show(con: duckdb.DuckDBPyConnection, service_date: str) -> bool:
    """Print the report. Returns True if everything was within expectations."""
    return print_document(document(con, service_date), service_date)


def print_document(doc: dict, service_date: str | None = None) -> bool:
    """Print a precomputed report document. Returns True if every binding check passed."""
    s = doc["stats"]
    label_date = service_date or doc["service_date"].replace("-", "")

    print(
        f"\n  {label_date}: {s['lines']} lines, {s['trips']:,} trips, "
        f"{s['scheduled_stops']:,} scheduled stops"
    )
    print(
        f"  timed {s['measured']:,} ({s['coverage']:.1f}%): "
        f"{s['stopped']:,} from a stop record, "
        f"{s['approached']:,} recovered from the approach "
        f"(+{pct(s['approached'], s['scheduled_stops']):.1f} points, of which "
        f"{s['terminus_approach']:,} are trip termini), "
        f"{s['scheduled_stops'] - s['measured']:,} never seen"
    )
    print(
        f"  of those never seen, {s['interpolated']:,} bus stops were placed between two "
        f"reports ({s['interpolated_pct']:.1f}% of scheduled stops), so "
        f"{s['measured'] + s['interpolated']:,} have a delay "
        f"({pct(s['measured'] + s['interpolated'], s['scheduled_stops']):.1f}%)"
    )
    print(
        f"  delay mid-route: median {minutes(s['median_delay'])} | p75 {minutes(s['p75'])} "
        f"| p95 {minutes(s['p95'])} | p99 {minutes(s['p99'])} min"
    )

    print()
    for row in doc["agencies"]:
        print(
            f"  {row['agency']:<12} {row['lines']:>4} lines  {row['scheduled_stops']:>8,} scheduled  "
            f"{row['measured']:>8,} measured ({pct(row['measured'], row['scheduled_stops']):.1f}%)  "
            f"{row['interpolated']:>8,} interpolated ({pct(row['interpolated'], row['scheduled_stops']):.1f}%)"
        )

    if s["explained"]:
        print()
        print(
            "  explained: "
            + ", ".join(
                f"{row['agency']} {row['observations']:,} observations on {row['trips']:,} trips"
                for row in doc["explained_unmatched"]
            )
        )
        for note in doc["notes"]:
            print(f"  {note}")

    print()
    found = doc["checks"]
    for check in found:
        mark = "ok  " if check["ok"] else "CHECK"
        if check["kind"] == "range":
            print(
                f"  {mark} {check['value']:8.2f}  {check['label']} "
                f"(expect {check['low']} to {check['high']})"
            )
        else:
            print(f"  {mark} {check['value']:8,}  {check['label']} (expect {check['expect']})")
        if not binding(check) and not check["ok"]:
            print(f"          {ADVISORY_NOTE}")
    for row in doc["silent_lines"][:10]:
        print(
            f"          {row['agency']} {row['line']}: "
            f"{row['scheduled_stops']:,} scheduled stops, nothing observed"
        )
    for row in doc["silent_event_lines"]:
        print(
            f"          info {row['agency']} {row['line']}: event-only line, "
            f"{row['scheduled_stops']:,} scheduled stops, nothing observed, not checked"
        )
    for row in doc["rail_matching"]:
        print(
            f"          {RAIL_AGENCY} {row['line']}: {row['trusted']:,} runs graded on their reported trip, "
            f"{row['matched']:,} matched by position, {row['ungraded']:,} left ungraded"
        )
    limit = EXPECTED["rail_misfit_pct"][1]
    for row in doc["rail_misfits"]:
        if row["runs"] >= MIN_LINE_RUNS and pct(row["misfits"], row["runs"]) > limit:
            print(
                f"          {RAIL_AGENCY} {row['line']}: {row['misfits']:,} of {row['runs']:,} "
                f"runs fit another trip better"
            )
    return bool(doc["ok"])


def binding(check: dict) -> bool:
    """Whether a failure of this check fails the day.

    `rail_misfit_pct` judges the trip ids the feed reported while the rail matcher
    is off. On a day when a route runs as separate pieces it can read 20% against
    the 10% limit, and nothing in the pipeline can fix that cause. It is reported
    and saved but does not fail the day. Turning the matcher on makes it binding
    again.
    """
    return railmatch.ENABLED or check["name"] != "rail_misfit_pct"


def day_ok(found: list[dict]) -> bool:
    """Whether every binding check passed."""
    return all(check["ok"] for check in found if binding(check))


def checks(con: duckdb.DuckDBPyConnection, s: dict) -> list[dict]:
    """Every check, with its value and whether it passed.

    One list feeds both the printed report and the saved one, so the two
    cannot disagree about what passed.
    """
    found = [
        {
            "name": key,
            "kind": "range",
            "label": label,
            "value": s[key],
            "low": low,
            "high": high,
            "ok": low <= s[key] <= high,
        }
        for key, (low, high, label) in EXPECTED.items()
    ]

    # Two absolutes rather than ranges. Both were exactly zero across a full day
    # and neither can move without something real having changed.
    #
    # The terminus one is specifically about STOPPED_AT. Vehicles stop reporting a
    # trip before finishing it, so its last stop has produced none on the days
    # checked; the approach records do reach it, which is what makes the arrival
    # there measurable. The check stays because a STOPPED_AT appearing there would
    # mean the feed had changed.
    for name, label in (
        ("terminus_stopped", "STOPPED_AT records on a trip's final stop"),
        ("ambiguous", "stop_sequence values reporting two different stop_ids"),
    ):
        found.append(
            {"name": name, "kind": "count", "label": label, "value": s[name], "expect": 0,
             "ok": s[name] == 0}
        )  # fmt: skip

    feeds = by_agency(con)
    found.append(
        {
            "name": "feeds",
            "kind": "count",
            "label": "feeds contributing scheduled stops",
            "value": len(feeds),
            "expect": 2,
            "ok": len(feeds) == 2 and all(stops > 0 for _, _, stops, _, _ in feeds),
        }
    )

    silent = silent_lines(con)
    found.append(
        {
            "name": "silent_lines",
            "kind": "count",
            "label": "lines scheduled today but never seen",
            "value": len(silent),
            "expect": 0,
            "ok": not silent,
        }
    )

    hidden = fully_explained_lines(con)
    found.append(
        {
            "name": "explained_lines",
            "kind": "count",
            "label": "lines whose observed trips are all explained",
            "value": len(hidden),
            "expect": 0,
            "ok": not hidden,
        }
    )
    return found


def document(con: duckdb.DuckDBPyConnection, service_date: str) -> dict:
    """The whole report as data, for saving beside the day's Parquet.

    The site's behind-the-scenes page will read these, and the backfill treats a
    saved report as the sign that a day finished, because it is written last.
    No wall-clock time goes in, so regrading an unchanged day writes the same
    bytes.
    """
    rail = rail_misfits(con)
    s = summarise(con, rail)
    found = checks(con, s)
    return {
        "service_date": f"{service_date[:4]}-{service_date[4:6]}-{service_date[6:]}",
        "stats": s,
        "agencies": [
            {
                "agency": agency,
                "lines": lines,
                "scheduled_stops": stops,
                "measured": measured,
                "interpolated": interpolated,
            }
            for agency, lines, stops, measured, interpolated in by_agency(con)
        ],
        "silent_lines": [
            {"agency": agency, "line": line, "scheduled_stops": stops}
            for agency, line, stops in silent_lines(con)
        ],
        "silent_event_lines": [
            {"agency": agency, "line": line, "scheduled_stops": stops}
            for agency, line, stops in silent_event_lines(con)
        ],
        "rail_misfits": [
            {"line": line, "runs": runs, "misfits": misfits} for line, runs, misfits in rail
        ],
        "rail_matching": [
            {"line": line, "trusted": trusted, "matched": matched, "ungraded": ungraded}
            for line, trusted, matched, ungraded in rail_matching(con)
        ],
        "explained_unmatched": [
            {"agency": agency, "observations": observations, "trips": trips}
            for agency, observations, trips in explained_unmatched(con)
        ],
        "notes": notes(s),
        "checks": found,
        "ok": day_ok(found),
    }


def save(document: dict, path: Path) -> Path:
    """Write one report as sorted, compact JSON.

    Written beside the target and renamed, because a report on disk is what
    marks a day done when nothing is uploaded, and a half-written one must not.
    """
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(path.name + ".partial")
    partial.write_text(json.dumps(document, sort_keys=True, separators=(",", ":")) + "\n")
    partial.replace(path)
    return path
