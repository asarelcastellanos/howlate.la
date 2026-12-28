"""Matches what the vehicles did against what the timetable said they would.

Produces one row per scheduled stop, whether or not anything was seen there.
Rows with no observation are kept deliberately: a stop nobody watched is a fact
about the day, and dropping it would quietly turn 881,000 scheduled stops into
433,000 and make coverage impossible to measure afterwards.

Three things here are not obvious and all three were measured, not assumed.

**The service day is not the UTC day.** Reading only dt=2026-08-18 finds 19.8M
records for that service day. Adding dt=2026-08-19 finds 27.9M. Nearly a third of
every day sits in the next partition, so three partitions are read and the
service date on each record decides what it belongs to.

**The first stop of a trip is a layover, not an arrival.** 86% of observations at
stop_sequence 1 look more than five minutes early, against 0.4% everywhere else.
That is a bus parked at its terminal announcing the trip it has not started. The
first STOPPED_AT there is when it arrived to wait; the last one is when it left.
So the origin is measured as a departure and marked as one.

**The last stop of a trip is timed from an approach report, not a stop.** A
vehicle stops reporting a trip before it finishes, so a stopped report at the
final stop is almost never there. The #133 analysis of the arrivals through
2026-11-15 found the final stop timed from the last approach report in 84% of
rail trips and 64% of bus trips. That time is an estimate. The report expects no
stopped records at the final stop and fails its check if one appears, so a
change in the feed's behaviour shows up as a surprise rather than as data.
"""

import functools
import glob as globlib
import http.client
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import duckdb
from google.cloud import storage

from howlate_pipeline import (
    BUS_AGENCY,
    DERIVED_BUCKET,
    RAIL_AGENCY,
    RAW_BUCKET,
    gcs,
    gtfs,
    railmatch,
)

POSITIONS = "vehicle_positions"

# Every field the analysis needs, pulled out of Metro's message by path rather
# than by letting the reader infer a schema. The payload has optional members
# (bearing appears only when the vehicle is moving) and inference across 43
# million records would be both slower and free to change shape between days.
EXTRACT = """
SELECT
  json_extract_string(j, '$.agency')                           AS agency,
  json_extract_string(j, '$.payload.vehicle.trip.startDate')   AS service_date,
  json_extract_string(j, '$.payload.vehicle.trip.tripId')      AS trip_id,
  json_extract_string(j, '$.payload.vehicle.currentStatus')    AS status,
  CAST(json_extract_string(j, '$.payload.vehicle.currentStopSequence') AS INTEGER) AS stop_sequence,
  json_extract_string(j, '$.payload.vehicle.stopId')           AS stop_id,
  json_extract_string(j, '$.payload.vehicle.vehicle.id')       AS vehicle_id,
  CAST(json_extract_string(j, '$.payload.vehicle.timestamp') AS BIGINT) AS ts,
  CAST(json_extract_string(j, '$.payload.vehicle.position.latitude') AS DOUBLE)  AS lat,
  CAST(json_extract_string(j, '$.payload.vehicle.position.longitude') AS DOUBLE) AS lon,
  -- Rail only. The matcher trusts a reported id only when startTime agrees with it,
  -- and routeId breaks ties between routes on shared track. Bus strings would add memory.
  CASE WHEN json_extract_string(j, '$.agency') = 'LACMTA_Rail'
       THEN json_extract_string(j, '$.payload.vehicle.trip.startTime') END AS start_time,
  CASE WHEN json_extract_string(j, '$.agency') = 'LACMTA_Rail'
       THEN json_extract_string(j, '$.payload.vehicle.trip.routeId') END AS route_id
FROM read_json_objects(?) t(j)
"""


def connect() -> duckdb.DuckDBPyConnection:
    """A connection that knows how to read a GTFS clock.

    GTFS writes times as an offset from the service day rather than as a wall
    clock, and lets them run past 24:00:00 so a trip that leaves at half past
    midnight belongs to the day it started. Parsing it as a time would either
    fail on "25:30:00" or, worse, quietly wrap it to 01:30 and move a late-night
    trip to the wrong end of the day.
    """
    con = duckdb.connect()
    # On Cloud Run the disk is memory, shared with the raw cache, so DuckDB's
    # own share and where it spills are set from the job, not left at 80% of
    # the whole limit. Escape single quotes before interpolating into SET.
    if limit := os.environ.get("HOWLATE_DUCKDB_MEMORY_LIMIT"):
        escaped = limit.replace("'", "''")
        con.execute(f"SET memory_limit = '{escaped}'")
    if spill := os.environ.get("HOWLATE_DUCKDB_TEMP_DIRECTORY"):
        escaped = spill.replace("'", "''")
        con.execute(f"SET temp_directory = '{escaped}'")
    con.execute("""
        CREATE OR REPLACE MACRO epoch_offset(t) AS
            CAST(split_part(t, ':', 1) AS BIGINT) * 3600
          + CAST(split_part(t, ':', 2) AS BIGINT) * 60
          + CAST(split_part(t, ':', 3) AS BIGINT)
    """)
    return con


def partitions(service_date: str) -> list[str]:
    """The UTC partitions that can hold a local service day: the day either side.

    Generous on purpose. Reading a partition that turns out to hold nothing for
    this service date costs a few seconds; missing one loses an evening without
    saying so.
    """
    day = datetime.strptime(service_date, "%Y%m%d")
    return [(day + timedelta(days=offset)).strftime("%Y-%m-%d") for offset in (-1, 0, 1)]


METADATA_URL = "http://metadata.google.internal/computeMetadata/v1/project/project-id"
EGRESS_DOLLARS_PER_GIB = 0.12
METADATA_ATTEMPTS = 3
METADATA_TIMEOUT_SECONDS = 2


@functools.cache
def inside_google_cloud() -> bool:
    """Whether this runs on Google Cloud, as on Cloud Run and Compute Engine.

    A Cloud Run job sets CLOUD_RUN_JOB, which Google's container contract
    documents, so that variable answers at once with no network call. The
    contract page (docs.cloud.google.com/run/docs/container-contract, read
    2026-11-24) lists specific metadata keys and not the root, and does not say
    the response header is sent on Cloud Run, so the daily job is recognised by
    its variable and not by the probe. Elsewhere the probe asks for the
    project-id key, which is documented on both Cloud Run and Compute Engine.

    Only the Metadata-Flavor: Google response header counts, so a stray host
    that answers on that name is not mistaken for Google. Asked once per
    process. A wrong "outside" fails the daily job, and a wrong "inside" lets a
    paid download through. A cold start can answer slowly once, so a timeout or
    a dropped connection gets up to 3 attempts, 6 seconds at most on a laptop.
    An answer without the header is final and is not retried.
    """
    if os.environ.get("CLOUD_RUN_JOB"):
        return True
    request = urllib.request.Request(METADATA_URL, headers={"Metadata-Flavor": "Google"})
    for _ in range(METADATA_ATTEMPTS):
        try:
            with urllib.request.urlopen(request, timeout=METADATA_TIMEOUT_SECONDS) as response:
                return response.headers.get("Metadata-Flavor") == "Google"
        except OSError, http.client.HTTPException:
            continue
    return False


class EgressRefused(SystemExit):
    """A SystemExit that `backfill.run` lets through, since every later day would refuse too."""


def refuse_egress(missing: list[storage.Blob]) -> None:
    """Exit before the first byte when the machine would pay to read the archive.

    Between 2026-11-16 and 2026-11-18 runs on a laptop downloaded 259 GiB, which
    cost $19.11 in internet egress and $3.49 in Coldline retrieval. The same
    runs on the backfill VM cost $0.51.
    """
    gib = sum(blob.size or 0 for blob in missing) / 2**30
    raise EgressRefused(
        f"refusing to download {len(missing)} raw files ({gib:.1f} GiB) from "
        f"gs://{RAW_BUCKET} outside Google Cloud. Internet egress would cost about "
        f"${gib * EGRESS_DOLLARS_PER_GIB:.2f} at ${EGRESS_DOLLARS_PER_GIB:.2f} per GiB. "
        "The read is free on the backfill VM, so run "
        "`bash pipeline/deploy/backfill-vm.sh`. "
        "To download here anyway, add --allow-egress."
    )


def fetch_raw(
    client: storage.Client, service_date: str, cache: Path, allow_egress: bool = False
) -> list[str]:
    """Download the raw files for the window, skipping any already held.

    Objects are immutable once written, so a name already on disk is the right
    contents and never needs re-fetching. That makes a rerun of the same day cost
    nothing and makes iterating on the SQL bearable.
    """
    wanted = []
    for date in partitions(service_date):
        for blob in client.list_blobs(RAW_BUCKET, prefix=f"{POSITIONS}/dt={date}/"):
            wanted.append(blob)

    missing = [b for b in wanted if not (cache / b.name).exists()]
    print(
        f"  raw: {len(wanted)} files across {len(partitions(service_date))} partitions, "
        f"{len(missing)} to download"
    )

    if missing and not allow_egress and not inside_google_cloud():
        refuse_egress(missing)

    def pull(blob: storage.Blob) -> None:
        target = cache / blob.name
        target.parent.mkdir(parents=True, exist_ok=True)
        # Write beside the target and rename, so an interrupted run cannot leave
        # a half-written file that the next run trusts because the name exists.
        partial = target.with_suffix(".partial")
        gcs.download_file(blob, partial)
        partial.rename(target)

    if missing:
        with ThreadPoolExecutor(max_workers=16) as pool:
            list(pool.map(pull, missing))

    return [str(cache / b.name) for b in wanted]


def local_files(directory: Path, service_date: str) -> list[str]:
    """The same window, from a directory already holding the archive's layout.

    Matches only the three dt= partitions. A looser glob that swept up whatever
    .jsonl.gz it found would still produce a correct answer, because records
    carry their own service date, but it would read the entire archive to do it
    and get slower every day the collector runs.
    """
    found = []
    for date in partitions(service_date):
        found += globlib.glob(str(directory / f"**/dt={date}/**/*.jsonl.gz"), recursive=True)
    return sorted(set(found))


def load_observations(con: duckdb.DuckDBPyConnection, files: list[str], service_date: str) -> None:
    """Every position report belonging to this service day.

    Filtered while reading rather than after. Three partitions hold about 43
    million records and only two thirds of them belong to the day being
    measured, so materialising the lot first would cost memory to hold rows that
    are about to be thrown away.
    """
    con.execute(
        f"""
        CREATE OR REPLACE TABLE observations AS
        SELECT * FROM ({EXTRACT}) WHERE service_date = ?
          AND trip_id IS NOT NULL AND stop_sequence IS NOT NULL AND ts IS NOT NULL
    """,
        [files, service_date],
    )


def observed_trip_ids(con: duckdb.DuckDBPyConnection) -> dict[str, set[str]]:
    """The distinct trip_ids the vehicles reported, by agency.

    What `gtfs.prepare` measures each timetable copy against, so it reads the
    same table the grading does and a trip counts here exactly when it would
    produce an observation there.
    """
    found: dict[str, set[str]] = {}
    for agency, trip_id in con.execute(
        "SELECT DISTINCT agency, trip_id FROM observations"
    ).fetchall():
        found.setdefault(agency, set()).add(trip_id)
    return found


def list_trips(
    con: duckdb.DuckDBPyConnection, agency: str, directory: Path, service_date: str
) -> None:
    """Record every trip_id one timetable copy lists, with its route and service state.

    `service_active` is whether the service runs today. `service_later` is
    whether its calendar start_date is after today, which is the only reason
    for a trip with no running service that the report treats as explained.
    Reads trips.txt only, never stop_times.txt, so a feed that lists thousands
    of future trips costs one small scan.
    """
    active = sorted(gtfs.active_services(directory, service_date))
    later = sorted(gtfs.later_start_services(directory, service_date))
    con.execute(
        """
        INSERT INTO listed_trips
        SELECT ?, trip_id, min(route_id),
               bool_or(list_contains(?::VARCHAR[], service_id)),
               bool_or(list_contains(?::VARCHAR[], service_id))
        FROM read_csv(?, all_varchar = true) GROUP BY trip_id
    """,
        [agency, active, later, str(directory / "trips.txt")],
    )


def load_schedule(
    con: duckdb.DuckDBPyConnection,
    directories: dict[str, Path],
    service_date: str,
    also_read: dict[str, list[Path]] | None = None,
) -> None:
    """Every stop every running trip was scheduled to make, from both feeds.

    Also records every trip_id each timetable lists, under any service, in
    `listed_trips`, for the chosen copy and for the other copies in `also_read`.
    A trip under a service that is not running today gets no scheduled stops, so
    without that record an observation on it is indistinguishable from one on a
    trip no timetable has ever heard of. The record also says whether the
    service starts after today, which the report needs to tell a later-start
    trip from an expired one. Only the chosen copy is graded against.
    """
    base = gtfs.day_base(service_date)

    con.execute(
        "CREATE OR REPLACE TABLE scheduled (agency VARCHAR, line VARCHAR, "
        "route_id VARCHAR, direction_id INTEGER, trip_id VARCHAR, stop_id VARCHAR, "
        "stop_sequence INTEGER, scheduled_arrival BIGINT, scheduled_departure BIGINT, "
        "is_origin BOOLEAN, is_terminus BOOLEAN, stop_lat DOUBLE, stop_lon DOUBLE)"
    )
    con.execute(
        "CREATE OR REPLACE TABLE listed_trips "
        "(agency VARCHAR, trip_id VARCHAR, route_id VARCHAR, "
        "service_active BOOLEAN, service_later BOOLEAN)"
    )
    con.execute(
        "CREATE OR REPLACE TABLE rail_runs (line VARCHAR, vehicle_id VARCHAR, "
        "run_start BIGINT, run_end BIGINT, reported_trip VARCHAR, trip_id VARCHAR, "
        "outcome VARCHAR)"
    )

    for agency, directory in directories.items():
        services = sorted(gtfs.active_services(directory, service_date))
        con.execute(
            "CREATE OR REPLACE TEMP TABLE active AS SELECT unnest(?) AS service_id", [services]
        )

        for copy in dict.fromkeys([directory, *(also_read or {}).get(agency, [])]):
            list_trips(con, agency, copy, service_date)

        # GTFS times run past 24:00:00 for trips that cross midnight, so they are
        # read as an offset from the day's base instant and never as a clock.
        con.execute(
            f"""
            INSERT INTO scheduled
            WITH stops AS (
                SELECT
                  t.route_id,
                  CAST(t.direction_id AS INTEGER) AS direction_id,
                  st.trip_id,
                  st.stop_id,
                  CAST(st.stop_sequence AS INTEGER) AS stop_sequence,
                  {base} + epoch_offset(st.arrival_time)   AS scheduled_arrival,
                  {base} + epoch_offset(st.departure_time) AS scheduled_departure,
                  TRY_CAST(p.stop_lat AS DOUBLE) AS stop_lat,
                  TRY_CAST(p.stop_lon AS DOUBLE) AS stop_lon
                FROM read_csv(?, all_varchar = true) st
                JOIN read_csv(?, all_varchar = true) t USING (trip_id)
                JOIN active a ON a.service_id = t.service_id
                LEFT JOIN read_csv(?, all_varchar = true) p ON p.stop_id = st.stop_id
            )
            SELECT
              ? AS agency,
              split_part(route_id, '-', 1) AS line,
              route_id, direction_id, trip_id, stop_id, stop_sequence,
              scheduled_arrival, scheduled_departure,
              stop_sequence = min(stop_sequence) OVER (PARTITION BY trip_id) AS is_origin,
              stop_sequence = max(stop_sequence) OVER (PARTITION BY trip_id) AS is_terminus,
              stop_lat, stop_lon
            FROM stops
        """,
            [
                str(directory / "stop_times.txt"),
                str(directory / "trips.txt"),
                str(directory / "stops.txt"),
                agency,
            ],
        )


def match_rail_runs(
    con: duckdb.DuckDBPyConnection, directories: dict[str, Path], service_date: str
) -> None:
    """Grade each rail run on the trip it ran, not always on the trip it reported.

    Runs after `load_schedule` and before `match`, and rewrites the rail rows of
    `observations`. A trusted run keeps its rows as they are. A matched run's
    rows move to the fitted trip, each at the stop that trip schedules at the
    row's stop_id, and a row at a stop the fitted trip lacks is dropped. Every
    other rail row is dropped, because no run vouches for its trip id. The
    outcome of each run goes in `rail_runs`, and the rows that moved are marked
    `matched` by `match`.

    On 2026-11-13 route 801 reported the trip it ran in 15% of runs (#177), so
    grading its reported ids read as a delay of half an hour or more.
    """
    directory = directories.get(RAIL_AGENCY)
    if directory is None or not railmatch.ENABLED:
        return
    base = int(gtfs.day_base(service_date))
    trips, coords, _ = railmatch.load_timetable([directory], service_date)
    routes = railmatch.build_routes(trips, coords)
    rows = con.execute(
        "SELECT DISTINCT vehicle_id, ts, lat, lon, trip_id, start_time, route_id FROM observations "
        "WHERE agency = ? AND vehicle_id IS NOT NULL ORDER BY vehicle_id, ts",
        [RAIL_AGENCY],
    ).fetchall()
    decided = railmatch.decide(rows, trips, routes, base)

    con.execute(
        "CREATE OR REPLACE TEMP TABLE rail_segments (vehicle_id VARCHAR, lo BIGINT, hi BIGINT, "
        "status VARCHAR, outcome VARCHAR, trip_id VARCHAR)"
    )
    con.executemany(
        "INSERT INTO rail_segments VALUES (?, ?, ?, ?, ?, ?)",
        [seg for group in decided.values() for seg in railmatch.segments(group)],
    )
    con.executemany(
        "INSERT INTO rail_runs VALUES (?, ?, ?, ?, ?, ?, ?)",
        [
            (
                d.run["route"],
                d.vehicle,
                d.run["start"],
                d.run["end"],
                d.reported,
                d.trip.trip_id if d.trip else None,
                d.outcome,
            )
            for group in decided.values()
            for d in group
        ],
    )
    con.execute(
        """
        CREATE OR REPLACE TEMP TABLE rail_rows AS
        SELECT o.* EXCLUDE (trip_id, stop_sequence),
               CASE WHEN s.outcome = 'matched' THEN s.trip_id ELSE o.trip_id END AS trip_id,
               CASE WHEN s.outcome = 'matched' THEN c.stop_sequence ELSE o.stop_sequence END
                 AS stop_sequence
        FROM observations o
        JOIN rail_segments s
          ON s.vehicle_id = o.vehicle_id AND o.ts BETWEEN s.lo AND s.hi
         AND (s.status IS NULL OR s.status = o.status)
        LEFT JOIN (SELECT trip_id, stop_id, min(stop_sequence) AS stop_sequence
                   FROM scheduled WHERE agency = ? GROUP BY trip_id, stop_id) c
          ON c.trip_id = s.trip_id AND c.stop_id = o.stop_id
        WHERE o.agency = ? AND (s.outcome = 'trusted'
                                OR (s.outcome = 'matched' AND c.stop_sequence IS NOT NULL))
    """,
        [RAIL_AGENCY, RAIL_AGENCY],
    )
    con.execute("DELETE FROM observations WHERE agency = ?", [RAIL_AGENCY])
    con.execute("INSERT INTO observations BY NAME SELECT * FROM rail_rows")
    con.execute("DROP TABLE rail_rows")
    con.execute("DROP TABLE rail_segments")


def match(con: duckdb.DuckDBPyConnection, service_date: str) -> None:
    """Join the two, and work out how late each vehicle was.

    Mid-route the arrival is the FIRST time the vehicle said it was stopped
    there; a bus that dwells reports the same stop repeatedly and the rider cares
    when it pulled in. At the origin it is the LAST, because that is departure,
    and the vehicle has been sitting there announcing the trip since long before.

    Where the vehicle never said it stopped, the last moment it said it was
    heading there is used instead, and marked `approach`. Only about half of all
    scheduled stops produce a STOPPED_AT, because a bus with nobody waiting rolls
    straight past and has nothing to report, so throwing those away would discard
    a fifth of the network's arrivals for no reason.

    That estimator was checked against 42,313 stops where a real STOPPED_AT also
    existed, so its answer could be compared with the truth: median error **+7
    seconds**, p90 +26s, 90.5% inside half a minute.

    The +7s bias is deliberately left uncorrected. It was measured on stops where
    the bus actually stopped, and these are stops where it did not, so the
    correction cannot be shown to apply. `source` records which rows these are,
    which leaves the choice open to anyone who later measures it properly.

    Origins are excluded from this. The last approach to stop 1 is the vehicle
    arriving at the terminal to wait, which is not the departure being measured.
    """
    con.execute("""
        CREATE OR REPLACE TABLE observed AS
        -- Each vehicle's own story at each stop first, so that a vehicle and
        -- the times credited to it always come from the same bus. A trip can
        -- be claimed by two vehicles at once, or swap vehicles at a stop.
        WITH per_vehicle AS (
            SELECT
              agency, trip_id, stop_sequence, vehicle_id,
              min(ts) FILTER (WHERE status = 'STOPPED_AT')    AS first_stopped,
              max(ts) FILTER (WHERE status = 'STOPPED_AT')    AS last_stopped,
              max(ts) FILTER (WHERE status = 'IN_TRANSIT_TO') AS last_approach
            FROM observations
            GROUP BY agency, trip_id, stop_sequence, vehicle_id
        ),
        chosen AS (
            -- The _null variants keep a report with no vehicle id in the
            -- running, so a missing id shows up as a missing id rather than
            -- as another vehicle's. Same-second ties go by id: the lowest for
            -- a first report, the highest for a last one.
            SELECT
              agency, trip_id, stop_sequence,
              min(first_stopped)  AS first_stopped,
              max(last_stopped)   AS last_stopped,
              max(last_approach)  AS last_approach,
              arg_min_null(vehicle_id, {'t': first_stopped, 'v': vehicle_id})
                FILTER (WHERE first_stopped IS NOT NULL) AS first_stopped_vehicle,
              -- When the vehicle that arrived first left: its own last
              -- STOPPED_AT, not the last one by any vehicle.
              arg_min_null(last_stopped, {'t': first_stopped, 'v': vehicle_id})
                FILTER (WHERE first_stopped IS NOT NULL) AS first_vehicle_left,
              arg_max_null(vehicle_id, {'t': last_stopped, 'v': vehicle_id})
                FILTER (WHERE last_stopped IS NOT NULL)  AS last_stopped_vehicle,
              arg_max_null(vehicle_id, {'t': last_approach, 'v': vehicle_id})
                FILTER (WHERE last_approach IS NOT NULL) AS last_approach_vehicle
            FROM per_vehicle
            GROUP BY agency, trip_id, stop_sequence
        ),
        reported AS (
            SELECT
              agency, trip_id, stop_sequence,
              count(*) FILTER (WHERE status = 'IN_TRANSIT_TO') > 0 AS in_transit_seen,
              count(DISTINCT stop_id) AS distinct_stop_ids,
              -- min, not any_value: any_value differs between runs when a
              -- stop reported two stop_ids, and report.py compares this.
              min(stop_id)            AS reported_stop_id
            FROM observations
            GROUP BY agency, trip_id, stop_sequence
        )
        SELECT * FROM chosen JOIN reported USING (agency, trip_id, stop_sequence)
    """)

    con.execute(f"""
        CREATE OR REPLACE TABLE arrivals AS
        SELECT
          DATE '{service_date[:4]}-{service_date[4:6]}-{service_date[6:]}' AS service_date,
          s.agency, s.line, s.route_id, s.direction_id, s.trip_id,
          s.stop_id, s.stop_sequence,
          to_timestamp(s.scheduled_arrival)   AS scheduled_time,
          CASE
            WHEN s.is_origin THEN to_timestamp(o.last_stopped)
            WHEN o.first_stopped IS NOT NULL THEN to_timestamp(o.first_stopped)
            ELSE to_timestamp(o.last_approach)
          END AS actual_time,
          CASE
            WHEN s.is_origin AND o.last_stopped IS NOT NULL
              THEN CAST(o.last_stopped - s.scheduled_departure AS INTEGER)
            WHEN NOT s.is_origin AND o.first_stopped IS NOT NULL
              THEN CAST(o.first_stopped - s.scheduled_arrival AS INTEGER)
            WHEN NOT s.is_origin AND o.last_approach IS NOT NULL
              THEN CAST(o.last_approach - s.scheduled_arrival AS INTEGER)
          END AS delay_seconds,
          CASE
            WHEN s.is_origin AND o.last_stopped IS NOT NULL      THEN 'origin_departure'
            WHEN NOT s.is_origin AND o.first_stopped IS NOT NULL THEN 'stopped_at'
            WHEN NOT s.is_origin AND o.last_approach IS NOT NULL THEN 'approach'
            ELSE 'none'
          END AS source,
          -- The vehicle whose report set actual_time. A trip can change
          -- vehicles partway, so this can differ from stop to stop.
          CASE
            WHEN s.is_origin THEN o.last_stopped_vehicle
            WHEN o.first_stopped IS NOT NULL THEN o.first_stopped_vehicle
            ELSE o.last_approach_vehicle
          END AS vehicle_id,
          -- When that same vehicle left: its own last STOPPED_AT there. At
          -- the origin that is the departure already measured. Empty when it
          -- never reported stopping, which is about half of all stops.
          -- Mid-route with no vehicle id there is no way to tell one id-less
          -- bus from another, so the departure is left empty rather than
          -- guessed.
          to_timestamp(CASE
            WHEN s.is_origin THEN o.last_stopped
            WHEN o.first_stopped_vehicle IS NULL THEN NULL
            ELSE o.first_vehicle_left
          END) AS departure_time,
          coalesce(o.in_transit_seen, false) AS in_transit_seen,
          s.is_origin, s.is_terminus,
          o.reported_stop_id,
          o.distinct_stop_ids
        FROM scheduled s
        LEFT JOIN observed o
          ON  o.agency = s.agency
          AND o.trip_id = s.trip_id
          AND o.stop_sequence = s.stop_sequence
    """)
    # A row graded through a matched run says so. `match_rail_runs` records the run's vehicle
    # and graded trip, and the vehicle that timed the stop is on the row.
    con.execute(
        """
        UPDATE arrivals SET source = 'matched'
        FROM (SELECT DISTINCT vehicle_id, trip_id FROM rail_runs WHERE outcome = 'matched') m
        WHERE arrivals.agency = ? AND arrivals.vehicle_id = m.vehicle_id
          AND arrivals.trip_id = m.trip_id
          AND arrivals.source IN ('origin_departure', 'stopped_at', 'approach')
    """,
        [RAIL_AGENCY],
    )


# Metres in a degree at Los Angeles. Longitude shrinks with the cosine of the
# latitude, and the bus network spans 33.7 to 34.8 degrees, where that moves it
# by 1.4 percent, so each stop's own latitude is used.
METRES_PER_DEGREE_LAT = 110574.0
METRES_PER_DEGREE_LON = 111320.0

# The most seconds allowed between the two reports around a skipped stop. Over
# the seven days 2026-11-10 to 2026-11-16, each of the 3,108,520 bus stops with a
# real STOPPED_AT report was hidden in turn and placed from the reports around it
# (pipeline/scripts/hide_and_compare.py). The closest match to a stop the bus
# never stopped at is one where it waited 10 seconds or less. With reports 300 s
# apart or less, 1,180,150 such stops were placed at a median 2 s early, 90% of
# errors were within 28 s, and 3.0% landed on the other side of the on-time
# window, 18,535 falling out and 17,062 falling in. Allowing 450 s
# raises that to 3.9% and 600 s to 4.0%. Reports 450 to 600 s apart flip 16% of
# stops and past 600 s 23%. Those stops are left `none`. Gaps up to 300 s are 88%
# of the skipped stops that have a report on each side, on 10, 12 and 14
# November, so the limit gives up the rest.
MAX_GAP = 300


def interpolate(con: duckdb.DuckDBPyConnection, max_gap: int = MAX_GAP) -> None:
    """Time the bus stops the feed never reported, from the reports either side.

    A stop is skipped when the feed has no report at its stop_sequence, not even
    an approach. The bus still passed it, and where it was in the report before
    and the report after says when. Each report is placed on the trip's stops by
    its latitude and longitude, and the stop is timed by how far along it sits
    between the last report before it and the first one after.

    Only bus. Rail trip ids and start times are not reliable enough to pair two
    reports. Both reports must come from one vehicle and be at most `max_gap`
    seconds apart, and the stop must lie between them along the route. A stop
    with no report on one side, such as one before a vehicle's first report or
    after its last, stays `none`, because there is nothing to place it between.

    Rows that qualify get source `interpolated`, with the delay and the vehicle
    of the two reports. Run after `match`. Distances are straight lines between
    consecutive stops, which are consistent along one trip even where the road
    bends, and only the share of the way matters here.
    """
    lat = METRES_PER_DEGREE_LAT
    lon = METRES_PER_DEGREE_LON
    con.execute(
        f"""
        CREATE OR REPLACE TEMP TABLE trip_stops AS
        WITH ordered AS (
            SELECT trip_id, stop_sequence, stop_lat AS lat, stop_lon AS lon,
                   row_number() OVER (PARTITION BY trip_id ORDER BY stop_sequence) AS idx
            FROM scheduled
            WHERE agency = ? AND stop_lat IS NOT NULL AND stop_lon IS NOT NULL
        ),
        stepped AS (
            SELECT *, lag(lat) OVER w AS prev_lat, lag(lon) OVER w AS prev_lon
            FROM ordered WINDOW w AS (PARTITION BY trip_id ORDER BY idx)
        )
        SELECT trip_id, stop_sequence, idx, lat, lon,
               sum(CASE WHEN prev_lat IS NULL THEN 0 ELSE sqrt(
                     power((lat - prev_lat) * {lat}, 2)
                   + power((lon - prev_lon) * {lon} * cos(radians(lat)), 2)) END)
                 OVER (PARTITION BY trip_id ORDER BY idx) AS along
        FROM stepped
    """,
        [BUS_AGENCY],
    )

    # Every report, placed as a distance along its trip. The feed repeats a
    # report on each poll until the vehicle sends a new one, so DISTINCT first.
    # A report names the stop it is heading for or standing at, so it sits on
    # one of the few segments around that stop. Searching only those keeps a
    # route that doubles back from placing a report on its other pass.
    con.execute(
        f"""
        CREATE OR REPLACE TEMP TABLE placed AS
        WITH reports AS (
            SELECT DISTINCT trip_id, vehicle_id, ts, stop_sequence, lat, lon
            FROM observations
            WHERE agency = ? AND vehicle_id IS NOT NULL
              AND lat IS NOT NULL AND lon IS NOT NULL
        ),
        candidates AS (
            SELECT r.trip_id, r.vehicle_id, r.ts, r.lat AS rlat, r.lon AS rlon, k.idx AS idx_k,
                   a.along AS a_along, b.along AS b_along,
                   (r.lon - a.lon) * {lon} * cos(radians(a.lat)) AS px,
                   (r.lat - a.lat) * {lat} AS py,
                   (b.lon - a.lon) * {lon} * cos(radians(a.lat)) AS vx,
                   (b.lat - a.lat) * {lat} AS vy
            FROM reports r
            JOIN trip_stops k ON k.trip_id = r.trip_id AND k.stop_sequence = r.stop_sequence
            JOIN trip_stops a ON a.trip_id = r.trip_id AND a.idx BETWEEN k.idx - 3 AND k.idx + 1
            JOIN trip_stops b ON b.trip_id = r.trip_id AND b.idx = a.idx + 1
        ),
        projected AS (
            SELECT *,
                   CASE WHEN vx * vx + vy * vy = 0 THEN 0
                        ELSE least(1, greatest(0, (px * vx + py * vy) / (vx * vx + vy * vy)))
                   END AS t
            FROM candidates
        )
        SELECT trip_id, vehicle_id, ts, idx_k,
               arg_min(a_along + t * (b_along - a_along),
                       {{'miss': power(px - t * vx, 2) + power(py - t * vy, 2),
                         'at': a_along + t * (b_along - a_along)}}) AS along
        FROM projected
        GROUP BY trip_id, vehicle_id, ts, idx_k, rlat, rlon
    """,
        [BUS_AGENCY],
    )

    # Per vehicle and stop index, the first and last report there. The running
    # window then gives, for any stop, the latest report at a lower index and the
    # earliest at a higher one.
    con.execute("""
        CREATE OR REPLACE TEMP TABLE per_stop AS
        SELECT trip_id, vehicle_id, idx_k AS k,
               min(ts) AS first_ts, arg_min(along, {'t': ts, 'a': along}) AS first_along,
               max(ts) AS last_ts,  arg_max(along, {'t': ts, 'a': along}) AS last_along
        FROM placed GROUP BY trip_id, vehicle_id, idx_k
    """)
    con.execute("""
        CREATE OR REPLACE TEMP TABLE before_stop AS
        SELECT trip_id, vehicle_id, k,
               max(last_ts) OVER w AS ts, arg_max(last_along, {'t': last_ts, 'a': last_along}) OVER w AS along
        FROM per_stop
        WINDOW w AS (PARTITION BY trip_id, vehicle_id ORDER BY k
                     ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    """)
    con.execute("""
        CREATE OR REPLACE TEMP TABLE after_stop AS
        SELECT trip_id, vehicle_id, k,
               min(first_ts) OVER w AS ts, arg_min(first_along, {'t': first_ts, 'a': first_along}) OVER w AS along
        FROM per_stop
        WINDOW w AS (PARTITION BY trip_id, vehicle_id ORDER BY k
                     ROWS BETWEEN CURRENT ROW AND UNBOUNDED FOLLOWING)
    """)
    con.execute(
        """
        CREATE OR REPLACE TEMP TABLE estimates AS
        WITH skipped AS (
            SELECT a.trip_id, a.stop_sequence, t.idx, t.along
            FROM arrivals a JOIN trip_stops t USING (trip_id, stop_sequence)
            WHERE a.agency = ? AND a.source = 'none' AND NOT a.is_origin
        ),
        bracketed AS (
            SELECT s.trip_id, s.stop_sequence, v.vehicle_id, s.along AS stop_along,
                   p.ts AS ts_before, p.along AS along_before,
                   n.ts AS ts_after, n.along AS along_after
            FROM skipped s
            JOIN (SELECT DISTINCT trip_id, vehicle_id FROM per_stop) v USING (trip_id)
            ASOF JOIN before_stop p
              ON p.trip_id = s.trip_id AND p.vehicle_id = v.vehicle_id AND s.idx > p.k
            ASOF JOIN after_stop n
              ON n.trip_id = s.trip_id AND n.vehicle_id = v.vehicle_id AND s.idx < n.k
        )
        SELECT trip_id, stop_sequence,
               arg_min(vehicle_id, {'gap': ts_after - ts_before, 'v': vehicle_id}) AS vehicle_id,
               arg_min(CAST(round(ts_before + (stop_along - along_before)
                                  / (along_after - along_before) * (ts_after - ts_before)) AS BIGINT),
                       {'gap': ts_after - ts_before, 'v': vehicle_id}) AS actual
        FROM bracketed
        WHERE ts_before < ts_after AND ts_after - ts_before <= ?
          AND along_before < along_after
          AND along_before <= stop_along AND stop_along <= along_after
        GROUP BY trip_id, stop_sequence
    """,
        [BUS_AGENCY, max_gap],
    )
    con.execute(
        """
        UPDATE arrivals
        SET actual_time = to_timestamp(e.actual),
            delay_seconds = CAST(e.actual - epoch(arrivals.scheduled_time) AS INTEGER),
            source = 'interpolated',
            vehicle_id = e.vehicle_id
        FROM estimates e
        WHERE arrivals.agency = ?
          AND arrivals.trip_id = e.trip_id AND arrivals.stop_sequence = e.stop_sequence
          AND arrivals.source = 'none'
    """,
        [BUS_AGENCY],
    )
    for name in ("trip_stops", "placed", "per_stop", "before_stop", "after_stop", "estimates"):
        con.execute(f"DROP TABLE {name}")


def trips(con: duckdb.DuckDBPyConnection) -> None:
    """One row per scheduled trip: whether it was seen, when, and by what.

    Metro marks every trip SCHEDULED and never flags a cancellation, so a trip
    that did not run looks exactly like one that ran with its tracker off. This
    table records what was seen and leaves that judgement to later. It counts
    every report for the trip, including ones at stop sequences the timetable
    does not list, because a vehicle that reported at all was there.

    Run after match(), which builds the arrivals rows counted here.
    """
    con.execute("""
        CREATE OR REPLACE TABLE trips AS
        WITH seen AS (
            SELECT agency, trip_id,
                   count(*)                   AS reports,
                   min(ts)                    AS first_ts,
                   max(ts)                    AS last_ts,
                   count(DISTINCT vehicle_id) AS vehicles,
                   -- The vehicle that reported first, ties broken by id so a
                   -- rerun agrees. _null keeps an id-less first report as
                   -- unknown instead of naming a later vehicle.
                   arg_min_null(vehicle_id, {'t': ts, 'v': vehicle_id}) AS first_vehicle
            FROM observations
            GROUP BY agency, trip_id
        ),
        planned AS (
            SELECT service_date, agency, line, route_id, direction_id, trip_id,
                   min(scheduled_time)                       AS scheduled_start,
                   max(scheduled_time)                       AS scheduled_end,
                   count(*)                                  AS stops_scheduled,
                   -- Seen by a vehicle. A stop placed between two reports was
                   -- not seen, so it is not counted here.
                   count(*) FILTER (WHERE source NOT IN ('none', 'interpolated'))
                                                             AS stops_observed
            FROM arrivals
            GROUP BY service_date, agency, line, route_id, direction_id, trip_id
        )
        SELECT p.*,
               coalesce(s.reports, 0)        AS reports,
               to_timestamp(s.first_ts)      AS first_seen,
               to_timestamp(s.last_ts)       AS last_seen,
               coalesce(s.vehicles, 0)       AS vehicles,
               s.first_vehicle               AS vehicle_id
        FROM planned p
        LEFT JOIN seen s USING (agency, trip_id)
    """)


# The layout version of everything written below. Bumped when a column is added
# or changes meaning, so a reader never mixes days written by different code.
# v1 lives at arrivals/service_date=... and is left where it is; v2 adds
# vehicle_id and departure_time to arrivals, and the trips table.
VERSION = "v2"

# What each table writes, and the order its rows go in. Sorted so a rerun over
# the same input writes the same rows in the same order.
TABLES = {
    "arrivals": """
        SELECT service_date, agency, line, route_id, direction_id, trip_id,
               stop_id, stop_sequence, scheduled_time, actual_time,
               delay_seconds, source, vehicle_id, departure_time,
               in_transit_seen, is_origin, is_terminus
        FROM arrivals ORDER BY agency, line, trip_id, stop_sequence
    """,
    "trips": """
        SELECT service_date, agency, line, route_id, direction_id, trip_id,
               scheduled_start, scheduled_end, stops_scheduled, stops_observed,
               reports, first_seen, last_seen, vehicles, vehicle_id
        FROM trips ORDER BY agency, line, trip_id
    """,
}


def partition(table: str, service_date: str) -> str:
    """Where one table's day lives, relative to the output root or the bucket.

    The trailing slash keeps a bucket prefix from matching any longer name
    that happens to start the same way, such as a stray `...-18-old/`.
    """
    stamp = f"{service_date[:4]}-{service_date[4:6]}-{service_date[6:]}"
    return f"{table}/{VERSION}/service_date={stamp}/"


def write(con: duckdb.DuckDBPyConnection, out: Path, service_date: str) -> dict[str, Path]:
    """Write the day's arrivals and trips, replacing whatever was there before.

    One date in, one partition per table out, and a rerun replaces only that
    partition. That property is what makes it safe to schedule this before it
    is perfect: any day can be recomputed later without touching any other day.
    """
    written = {}
    for table, query in TABLES.items():
        target = out / partition(table, service_date)
        if target.exists():
            for stale in target.glob("*.parquet"):
                stale.unlink()
        target.mkdir(parents=True, exist_ok=True)

        path = target / "part-0.parquet"
        partial = target / "part-0.parquet.partial"
        con.execute(f"COPY ({query}) TO ? (FORMAT parquet, COMPRESSION zstd)", [str(partial)])
        partial.replace(path)
        written[table] = path
    return written


def upload(client: storage.Client, written: dict[str, Path], service_date: str) -> list[str]:
    """Put one day's partitions in the derived bucket, replacing that day only.

    Anything already under the date's prefix is deleted first. Without that, a
    rerun that produced a different number of files would leave the old extras
    behind and every later read would silently double-count the overlap.

    Tables go up in the order given, and the report last. Before anything is
    deleted, the day's old report is removed, so with one writer per day a
    report in the bucket always sits beside complete tables: a regrade that
    dies partway leaves no report, and the next run grades the day again. Two
    processes grading the same day at once could still interleave, so the
    daily job and a backfill must not cover the same day at the same time.
    """
    bucket = client.bucket(DERIVED_BUCKET)
    if "reports" in written:
        for old in client.list_blobs(DERIVED_BUCKET, prefix=partition("reports", service_date)):
            gcs.delete_blob(old)
    uploaded = []
    for table, path in written.items():
        prefix = partition(table, service_date)
        for stale in client.list_blobs(DERIVED_BUCKET, prefix=prefix):
            gcs.delete_blob(stale)

        blob = bucket.blob(prefix + path.name)
        kind = "application/json" if path.suffix == ".json" else "application/vnd.apache.parquet"
        gcs.upload_file(blob, path, content_type=kind)
        uploaded.append(f"gs://{DERIVED_BUCKET}/{blob.name}")
    return uploaded
