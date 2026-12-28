"""The rules arrivals.py follows, checked on a day small enough to work by hand.

Every expected value below comes from the table in fixture_day.py, not from
running the code. If one of these fails, either the code changed what it
measures or the fixture is wrong, and both are worth knowing before a backfill.
"""

from datetime import datetime

import pytest
from fixture_day import SERVICE_DATE, build_raw, build_timetable, local, run_day

from howlate_pipeline import arrivals


@pytest.fixture(scope="module")
def con(tmp_path_factory):
    """Run the real pipeline steps on the fixture day, once for every test."""
    return run_day(tmp_path_factory.mktemp("day"))


@pytest.fixture(scope="module")
def result(con):
    result = con.sql("""
        SELECT trip_id, stop_sequence, source, delay_seconds,
               epoch(scheduled_time) AS scheduled, epoch(actual_time) AS actual,
               is_origin, is_terminus, vehicle_id, epoch(departure_time) AS departure
        FROM arrivals
    """).fetchall()
    return result


@pytest.fixture(scope="module")
def rows(result):
    """The same rows keyed by trip and stop. Duplicates collapse here, which is
    why the row count is checked on `result` instead."""
    keys = [
        "source", "delay", "scheduled", "actual",
        "is_origin", "is_terminus", "vehicle", "departure",
    ]  # fmt: skip
    return {(trip, seq): dict(zip(keys, rest, strict=True)) for trip, seq, *rest in result}


def at(moment: datetime) -> int:
    return int(moment.timestamp())


def test_every_scheduled_stop_has_exactly_one_row(result, rows):
    assert len(result) == 8
    assert sorted(rows) == [
        ("T1", 1), ("T1", 2), ("T1", 3), ("T1", 4), ("T2", 1), ("T2", 2),
        ("T3", 1), ("T3", 2),
    ]  # fmt: skip


def test_first_stop_is_the_last_stopped_at_and_a_departure(rows):
    # Arrived to wait at 07:50, left at 08:01:30. Scheduled to arrive at 07:58
    # and leave at 08:00; the delay is measured from the departure.
    stop = rows[("T1", 1)]
    assert stop["source"] == "origin_departure"
    assert stop["actual"] == at(local(18, 8, 1, 30))
    assert stop["delay"] == 90


def test_mid_route_arrival_is_the_first_stopped_at(rows):
    # The 08:11 approach and the 08:12:30 dwell are both ignored, and the delay
    # is measured from the 08:10 arrival, not the 08:11 departure.
    stop = rows[("T1", 2)]
    assert stop["source"] == "stopped_at"
    assert stop["actual"] == at(local(18, 8, 12))
    assert stop["delay"] == 120


def test_only_approaches_uses_the_last_one(rows):
    stop = rows[("T1", 3)]
    assert stop["source"] == "approach"
    assert stop["actual"] == at(local(18, 8, 21))
    assert stop["delay"] == 120  # from the 08:19 arrival, not the 08:20 departure


def test_a_stop_nobody_saw_still_has_a_row(rows):
    stop = rows[("T1", 4)]
    assert stop["source"] == "none"
    assert stop["delay"] is None
    assert stop["actual"] is None
    assert stop["is_terminus"]


def test_a_time_past_24_00_lands_on_the_next_calendar_day(rows):
    # "25:30:00" on the 18th is 01:30 on the 19th, not 01:30 on the 18th.
    stop = rows[("T2", 2)]
    assert stop["scheduled"] == at(local(19, 1, 30))
    assert stop["delay"] == 180


def test_a_trip_crossing_midnight_is_read_from_the_next_partition(rows):
    # Every T2 report is after 00:00 UTC on the 19th, so they live only in
    # dt=2026-08-19. Reading the service date's own partition alone would
    # leave T2 unobserved.
    assert rows[("T2", 1)]["delay"] == 60
    assert rows[("T2", 2)]["source"] == "stopped_at"


def test_reports_from_the_previous_service_day_are_ignored(rows):
    # The 17th's T1 reported stop 2 at 00:05 on the 18th, before this day's T1
    # reached it. Counting it would make the arrival eight hours early.
    assert rows[("T1", 2)]["actual"] == at(local(18, 8, 12))


def test_reports_from_the_next_service_day_are_ignored(rows):
    # The 19th's T1 stopped at D, which this day's T1 never reported. Counting
    # it would turn an unobserved stop into one a day late.
    assert rows[("T1", 4)]["source"] == "none"


def test_partitions_cover_the_day_either_side():
    assert arrivals.partitions(SERVICE_DATE) == ["2026-08-17", "2026-08-18", "2026-08-19"]


def test_local_files_reads_only_those_partitions(tmp_path):
    raw = build_raw(tmp_path)
    stray = tmp_path / "vehicle_positions" / "dt=2026-08-25" / "hh=00" / "x.jsonl.gz"
    stray.parent.mkdir(parents=True)
    stray.write_bytes(b"")
    found = arrivals.local_files(raw, SERVICE_DATE)
    assert found
    assert not any("dt=2026-08-25" in path for path in found)


def test_vehicle_is_the_one_whose_report_set_the_time(rows):
    assert rows[("T1", 1)]["vehicle"] == "5816"
    assert rows[("T1", 2)]["vehicle"] == "5816"
    assert rows[("T1", 4)]["vehicle"] is None


def test_a_vehicle_change_partway_follows_the_new_vehicle(rows):
    # 5900 took over T1 before stop 3, and its approach set that stop's time.
    assert rows[("T1", 3)]["vehicle"] == "5900"


def test_two_vehicles_in_the_same_second_resolve_the_same_way_every_time(rows):
    assert rows[("T2", 2)]["vehicle"] == "6001"


def test_departure_is_the_arriving_vehicles_own_last_stopped_at(rows):
    assert rows[("T1", 1)]["departure"] == at(local(18, 8, 1, 30))
    assert rows[("T1", 2)]["departure"] == at(local(18, 8, 12, 30))
    # A bus that stopped only once has that one report as its departure.
    assert rows[("T2", 2)]["departure"] == at(local(19, 1, 33))


def test_a_later_bus_at_the_same_stop_does_not_take_the_row(rows):
    # 5000 stopped at B at 08:20, after 5816 arrived. The arrival, the vehicle
    # and the departure all stay 5816's.
    stop = rows[("T1", 2)]
    assert stop["vehicle"] == "5816"
    assert stop["actual"] == at(local(18, 8, 12))
    assert stop["departure"] == at(local(18, 8, 12, 30))


def test_the_origin_vehicle_is_the_one_that_left(rows):
    # 5999 laid over first; 6001 left at 23:51 and is the departure.
    stop = rows[("T2", 1)]
    assert stop["vehicle"] == "6001"
    assert stop["actual"] == at(local(18, 23, 51))
    assert stop["departure"] == at(local(18, 23, 51))


def test_no_departure_where_the_vehicle_never_reported_stopping(rows):
    assert rows[("T1", 3)]["departure"] is None
    assert rows[("T1", 4)]["departure"] is None


def with_idless_reports(tmp_path, reports):
    """The fixture day with extra reports that carry no vehicle id."""
    con = arrivals.connect()
    files = arrivals.local_files(build_raw(tmp_path / "raw"), SERVICE_DATE)
    arrivals.load_observations(con, files, SERVICE_DATE)
    for trip, seq, stop, status, moment in reports:
        con.execute(
            "INSERT INTO observations BY NAME SELECT 'LACMTA' AS agency, ? AS service_date, "
            "? AS trip_id, ? AS status, ? AS stop_sequence, ? AS stop_id, "
            "NULL AS vehicle_id, ? AS ts",
            [SERVICE_DATE, trip, status, seq, stop, at(moment)],
        )
    arrivals.load_schedule(con, {"LACMTA": build_timetable(tmp_path / "gtfs_bus")}, SERVICE_DATE)
    arrivals.match(con, SERVICE_DATE)
    return con


def row(con, trip, seq):
    return con.sql(
        "SELECT epoch(actual_time), vehicle_id, epoch(departure_time) FROM arrivals "
        f"WHERE trip_id = '{trip}' AND stop_sequence = {seq}"
    ).fetchall()[0]


def test_an_idless_report_that_sets_the_time_leaves_the_vehicle_unknown(tmp_path):
    con = with_idless_reports(tmp_path, [
        # The last approach to C: sets C's time, which was 5900's 08:21.
        ("T1", 3, "C", "IN_TRANSIT_TO", local(18, 8, 22)),
        # A STOPPED_AT at B before 5816's 08:12: the new arrival.
        ("T1", 2, "B", "STOPPED_AT", local(18, 8, 11, 30)),
        # The last STOPPED_AT at T2's origin, after 6001's 23:51: the departure.
        ("T2", 1, "E", "STOPPED_AT", local(18, 23, 52)),
    ])  # fmt: skip
    assert row(con, "T1", 3)[:2] == (at(local(18, 8, 22)), None)
    # Mid-route, the arriving bus has no id, so its departure cannot be told
    # apart from another bus's and is left empty.
    assert row(con, "T1", 2) == (at(local(18, 8, 11, 30)), None, None)
    assert row(con, "T2", 1) == (at(local(18, 23, 52)), None, at(local(18, 23, 52)))


@pytest.fixture(scope="module")
def trips(con):
    names = ["trip_id", "reports", "first_seen", "last_seen", "vehicles", "vehicle_id",
             "stops_scheduled", "stops_observed"]  # fmt: skip
    found = con.sql("""
        SELECT trip_id, reports, epoch(first_seen), epoch(last_seen), vehicles,
               vehicle_id, stops_scheduled, stops_observed
        FROM trips
    """).fetchall()
    return {row[0]: dict(zip(names, row, strict=True)) for row in found}


def test_one_trips_row_per_scheduled_trip(trips):
    assert sorted(trips) == ["T1", "T2", "T3"]


def test_a_trip_with_no_reports_shows_as_never_seen(trips):
    t3 = trips["T3"]
    assert t3["reports"] == 0
    assert t3["first_seen"] is None
    assert t3["vehicle_id"] is None
    assert (t3["stops_scheduled"], t3["stops_observed"]) == (2, 0)


def test_a_partly_observed_trip_counts_its_observed_stops(trips):
    # T1: stops 1 to 3 observed, stop 4 never. The 17th's and 19th's T1
    # reports belong to other days and are not counted.
    t1 = trips["T1"]
    assert (t1["stops_scheduled"], t1["stops_observed"]) == (4, 3)
    assert t1["reports"] == 9
    assert t1["first_seen"] == at(local(18, 7, 50))
    assert t1["last_seen"] == at(local(18, 8, 21))


def test_trip_vehicles_count_every_vehicle_that_carried_it(trips):
    # T1: 5816, 5900, and 5000 at stop 2. T2: 5999, 6001 and 6002.
    assert trips["T1"]["vehicles"] == 3
    assert trips["T2"]["vehicles"] == 3


def test_a_trips_vehicle_is_the_first_to_report_not_the_lowest_id(trips):
    # 5000 has the lowest id on T1 but reported last; 5816 reported first.
    assert trips["T1"]["vehicle_id"] == "5816"
    assert trips["T2"]["vehicle_id"] == "5999"


def test_a_trip_whose_first_report_has_no_id_names_no_vehicle(tmp_path):
    con = with_idless_reports(tmp_path, [("T1", 1, "A", "STOPPED_AT", local(18, 7, 45))])
    arrivals.trips(con)
    first_seen, vehicle = con.sql(
        "SELECT epoch(first_seen), vehicle_id FROM trips WHERE trip_id = 'T1'"
    ).fetchall()[0]
    assert first_seen == at(local(18, 7, 45))
    assert vehicle is None


def test_every_trip_in_trips_txt_is_listed_with_whether_its_service_runs(tmp_path):
    con = arrivals.connect()
    timetable = build_timetable(tmp_path / "gtfs_bus", later_service=True)
    arrivals.load_schedule(con, {"LACMTA": timetable}, SERVICE_DATE)
    listed = con.sql(
        "SELECT agency, trip_id, service_active FROM listed_trips ORDER BY trip_id"
    ).fetchall()
    assert listed == [
        ("LACMTA", "T1", True), ("LACMTA", "T2", True), ("LACMTA", "T3", True),
        ("LACMTA", "T9", False),
    ]  # fmt: skip
    # The route and the later-start flag come with it. Only T9's service starts
    # after the 18th.
    assert con.sql(
        "SELECT trip_id, route_id, service_later FROM listed_trips ORDER BY trip_id"
    ).fetchall() == [
        ("T1", "720-13201", False), ("T2", "720-13201", False), ("T3", "720-13201", False),
        ("T9", "720-13201", True),
    ]  # fmt: skip
    # Listing a trip never schedules it.
    assert con.sql("SELECT count(*) FROM scheduled WHERE trip_id = 'T9'").fetchone() == (0,)


def test_two_source_swiftly_and_duplicate_reports_grade_identically(tmp_path):
    import gzip
    import json
    from pathlib import Path

    raw = build_raw(tmp_path / "raw")
    tt = build_timetable(tmp_path / "gtfs_bus")

    # Baseline grading from the original fixture.
    base_con = arrivals.connect()
    arrivals.load_schedule(base_con, {"LACMTA": tt}, SERVICE_DATE)
    arrivals.load_observations(base_con, arrivals.local_files(raw, SERVICE_DATE), SERVICE_DATE)
    arrivals.match(base_con, SERVICE_DATE)
    query = (
        "SELECT trip_id, stop_sequence, source, delay_seconds, epoch(actual_time), vehicle_id "
        "FROM arrivals ORDER BY trip_id, stop_sequence"
    )
    baseline = base_con.sql(query).fetchall()
    base_con.close()

    # Duplicate every line with "source":"swiftly", as two-source recording can produce.
    dup_raw = tmp_path / "dup_raw"
    for src in arrivals.local_files(raw, SERVICE_DATE):
        src_path = Path(src)
        dest = dup_raw / src_path.relative_to(raw)
        dest.parent.mkdir(parents=True, exist_ok=True)
        lines = gzip.decompress(src_path.read_bytes()).decode("utf-8").splitlines()
        out_lines = []
        for line in lines:
            out_lines.append(line)
            obj = json.loads(line)
            obj["source"] = "swiftly"
            out_lines.append(json.dumps(obj, separators=(",", ":")))
        dest.write_bytes(gzip.compress(("\n".join(out_lines) + "\n").encode("utf-8")))

    dup_con = arrivals.connect()
    arrivals.load_schedule(dup_con, {"LACMTA": tt}, SERVICE_DATE)
    arrivals.load_observations(dup_con, arrivals.local_files(dup_raw, SERVICE_DATE), SERVICE_DATE)
    arrivals.match(dup_con, SERVICE_DATE)
    assert dup_con.sql(query).fetchall() == baseline
    dup_con.close()
