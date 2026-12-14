"""The backfill's promises: each day once, resumable, and one bad day stops nothing.

`grade`, `is_done` and `after_day` are fakes here. A day becomes done when its
fake grade finishes, the way a report landing in the bucket does for real.
"""

import pytest

from howlate_pipeline import backfill

DAYS = ["20260818", "20260819", "20260820", "20260821"]


class Archive:
    """Which days are done, and every call made, in order."""

    def __init__(self, done=(), codes=None, raises=None):
        self.done = set(done)
        self.codes = codes or {}
        self.raises = raises or {}
        self.graded: list[str] = []
        self.finished: list[str] = []

    def grade(self, day: str) -> int:
        self.graded.append(day)
        if day in self.raises:
            raise self.raises[day]
        self.done.add(day)
        return self.codes.get(day, 0)

    def is_done(self, day: str) -> bool:
        return day in self.done

    def after_day(self, day: str) -> None:
        self.finished.append(day)

    def run(self):
        return backfill.run(DAYS, self.grade, self.is_done, self.after_day, log=lambda _: None)


def test_days_between_is_inclusive_and_crosses_months():
    assert backfill.days_between("2026-08-30", "2026-09-02") == [
        "20260830", "20260831", "20260901", "20260902",
    ]  # fmt: skip
    assert backfill.days_between("20260818", "20260818") == ["20260818"]


def test_a_reversed_range_is_refused():
    with pytest.raises(SystemExit):
        backfill.days_between("2026-09-02", "2026-08-30")


def test_every_day_is_graded_once_in_order():
    archive = Archive()
    result = archive.run()
    assert archive.graded == DAYS
    assert result["passed"] == DAYS
    assert backfill.exit_code(result) == 0


def test_days_already_done_are_skipped():
    archive = Archive(done=["20260818", "20260820"])
    result = archive.run()
    assert archive.graded == ["20260819", "20260821"]
    assert result["skipped"] == ["20260818", "20260820"]


def test_a_killed_run_resumes_at_the_day_it_was_in():
    # Killed while grading the 20th, as a reclaimed Spot VM would be.
    archive = Archive(raises={"20260820": KeyboardInterrupt()})
    with pytest.raises(KeyboardInterrupt):
        archive.run()
    assert archive.graded == ["20260818", "20260819", "20260820"]

    del archive.raises["20260820"]
    archive.graded.clear()
    archive.run()
    # Only the interrupted day and the ones after it run again.
    assert archive.graded == ["20260820", "20260821"]


def test_an_error_on_one_day_does_not_stop_the_rest():
    archive = Archive(raises={"20260819": RuntimeError("no raw files")})
    result = archive.run()
    assert archive.graded == DAYS
    assert result["errors"] == ["20260819"]
    assert "20260819" not in archive.done  # left for the next run
    assert backfill.exit_code(result) == 1


def test_a_systemexit_from_a_day_is_caught_too():
    # gtfs.prepare raises SystemExit when no timetable covers a day.
    archive = Archive(raises={"20260819": SystemExit("no timetable")})
    result = archive.run()
    assert result["errors"] == ["20260819"]
    assert archive.graded == DAYS


def test_failed_checks_are_written_and_reported():
    archive = Archive(codes={"20260820": 2})
    result = archive.run()
    assert result["checks_failed"] == ["20260820"]
    assert "20260820" in archive.done
    assert backfill.exit_code(result) == 2


def test_cleanup_runs_after_every_attempted_day_even_a_failed_one():
    # Rule "Cache": so a run where every day fails cannot fill the disk.
    archive = Archive(done=["20260818"], raises={"20260819": RuntimeError("boom")})
    archive.run()
    assert archive.finished == ["20260819", "20260820", "20260821"]


def test_a_run_where_every_day_fails_keeps_cleaning_up():
    archive = Archive(raises={day: PermissionError("cannot write") for day in DAYS})
    result = archive.run()
    assert result["errors"] == DAYS
    assert archive.finished == DAYS


def test_pruning_drops_only_the_partition_no_later_day_reads(tmp_path):
    for day in ["2026-08-17", "2026-08-18", "2026-08-19"]:
        (tmp_path / "vehicle_positions" / f"dt={day}").mkdir(parents=True)
    (tmp_path / "gtfs").mkdir()

    backfill.prune_cache(tmp_path, "20260818")

    left = sorted(p.name for p in (tmp_path / "vehicle_positions").iterdir())
    # The 19th still needs the 18th and 19th partitions.
    assert left == ["dt=2026-08-18", "dt=2026-08-19"]
    assert (tmp_path / "gtfs").exists()


def test_pruning_drops_every_older_partition_left_behind(tmp_path):
    # A run that skipped done days, or an earlier separate run, can leave
    # older partitions. All of them go once a later day is graded.
    for day in ["2026-08-10", "2026-08-12", "2026-08-17", "2026-08-18", "2026-08-19"]:
        (tmp_path / "vehicle_positions" / f"dt={day}").mkdir(parents=True)
    backfill.prune_cache(tmp_path, "20260818")
    left = sorted(p.name for p in (tmp_path / "vehicle_positions").iterdir())
    assert left == ["dt=2026-08-18", "dt=2026-08-19"]


def test_pruning_an_empty_cache_is_harmless(tmp_path):
    backfill.prune_cache(tmp_path, "20260818")


def test_clear_raw_cache_removes_all_raw_partitions_and_keeps_gtfs(tmp_path):
    raw = tmp_path / "vehicle_positions" / "dt=2026-08-18"
    gtfs_dir = tmp_path / "gtfs" / "gtfs_bus-2026-08-18"
    raw.mkdir(parents=True)
    gtfs_dir.mkdir(parents=True)
    (raw / "part.jsonl.gz").write_bytes(b"x")

    backfill.clear_raw_cache(tmp_path)
    assert not (tmp_path / "vehicle_positions").exists()
    assert gtfs_dir.exists()
    # Calling again when already absent is a no-op.
    backfill.clear_raw_cache(tmp_path)


def test_a_failing_done_check_does_not_stop_the_rest():
    archive = Archive()

    def flaky(day):
        if day == "20260819":
            raise ConnectionError("bucket unreachable")
        return archive.is_done(day)

    result = backfill.run(DAYS, archive.grade, flaky, archive.after_day, log=lambda _: None)
    assert result["errors"] == ["20260819"]
    assert archive.graded == ["20260818", "20260820", "20260821"]


def test_a_failing_cleanup_keeps_the_days_result_and_does_not_stop_the_rest():
    archive = Archive(codes={"20260819": 2})

    def cleanup(day):
        if day == "20260819":
            raise OSError("disk")

    result = backfill.run(DAYS, archive.grade, archive.is_done, cleanup, log=lambda _: None)
    # The 19th was graded and saved; its failed checks are still reported, and
    # the cleanup failure is reported on its own.
    assert result["checks_failed"] == ["20260819"]
    assert result["cleanup_failed"] == ["20260819"]
    assert result["errors"] == []
    assert archive.graded == DAYS
    assert backfill.exit_code(result) == 1


def test_an_interrupt_during_a_grade_is_not_swallowed_by_cleanup():
    archive = Archive(raises={"20260819": KeyboardInterrupt()})

    def cleanup(day):
        raise OSError("disk")

    with pytest.raises(KeyboardInterrupt):
        backfill.run(DAYS, archive.grade, archive.is_done, cleanup, log=lambda _: None)


def test_a_day_not_yet_complete_is_refused_before_anything_runs(monkeypatch):
    import argparse

    from howlate_pipeline import __main__ as cli

    monkeypatch.setattr(cli, "yesterday", lambda: "20261107")
    # Refused before any client is made, so no credentials are needed here.
    monkeypatch.setattr(cli.storage, "Client", lambda: pytest.fail("made a client"))
    args = argparse.Namespace(last="2026-11-08", first="2026-11-01")
    with pytest.raises(SystemExit):
        cli.run_backfill(args)


def test_arrivals_refuses_an_incomplete_day_too(monkeypatch):
    import argparse

    from howlate_pipeline import __main__ as cli

    monkeypatch.setattr(cli, "yesterday", lambda: "20261107")
    monkeypatch.setattr(cli, "grade_day", lambda *a, **k: pytest.fail("graded"))
    # Refused before any client is made, so no credentials are needed.
    monkeypatch.setattr(cli.storage, "Client", lambda: pytest.fail("made a client"))
    with pytest.raises(SystemExit):
        cli.run_arrivals(argparse.Namespace(service_date="2026-11-08"))


@pytest.mark.parametrize(
    "text", ["2026-1-12", "2026-11-2", "2026-1112", "202611-12", "26-11-12", ""]
)
def test_loose_dates_are_refused(text):
    # Rule "Dates": "2026-1-12" once read as 2 November.
    with pytest.raises(SystemExit):
        backfill.parse_day(text)


def test_an_impossible_date_is_refused():
    with pytest.raises(SystemExit):
        backfill.parse_day("2026-02-30")


def test_both_strict_forms_mean_the_same_day():
    assert backfill.parse_day("2026-11-12") == backfill.parse_day("20261112")
    assert backfill.days_between("2026-11-12", "20261113") == ["20261112", "20261113"]


def test_arrivals_grades_the_normalised_day(monkeypatch):
    import argparse

    from howlate_pipeline import __main__ as cli

    graded = []
    monkeypatch.setattr(cli, "yesterday", lambda: "20261107")
    monkeypatch.setattr(cli.storage, "Client", lambda: None)
    monkeypatch.setattr(cli, "grade_day", lambda client, day, **kwargs: graded.append(day) or 0)
    args = argparse.Namespace(service_date="20261102", cache=None, out=None, raw_dir=None, gtfs_dir=None,
                              no_upload=True, allow_egress=False)  # fmt: skip
    cli.run_arrivals(args)
    # The bucket path is built from this, so it is always the same form.
    assert graded == ["20261102"]
    args.service_date = "2026-11-02"
    cli.run_arrivals(args)
    assert graded == ["20261102", "20261102"]


def test_a_partition_that_cannot_be_deleted_is_reported(tmp_path, monkeypatch):
    # Rule "Cache": a stray file where a partition directory should be cannot
    # be removed by rmtree. The real cleanup must say so, not stay quiet.
    root = tmp_path / "vehicle_positions"
    root.mkdir()
    (root / "dt=2026-08-01").write_text("not a directory")
    # Older partitions beside it must still go, whatever order they are read in.
    for day in ["2026-07-30", "2026-08-02", "2026-08-17"]:
        (root / f"dt={day}").mkdir()
    # Read the stray entry first, so a cleanup that stops at its first error
    # would leave every directory behind it.
    real_iterdir = type(root).iterdir
    monkeypatch.setattr(
        type(root),
        "iterdir",
        lambda self: sorted(real_iterdir(self), key=lambda p: (p.is_dir(), p.name)),
    )
    archive = Archive()
    result = backfill.run(
        ["20260818"], archive.grade, archive.is_done,
        lambda day: backfill.prune_cache(tmp_path, day), log=lambda _: None,
    )  # fmt: skip
    assert result["passed"] == ["20260818"]
    assert result["cleanup_failed"] == ["20260818"]
    assert backfill.exit_code(result) == 1
    assert sorted(p.name for p in root.iterdir()) == ["dt=2026-08-01"]


def test_one_stuck_file_does_not_keep_the_rest_of_its_partition(tmp_path):
    # A read-only hour directory: its file cannot be removed by a normal user.
    partition = tmp_path / "vehicle_positions" / "dt=2026-08-17"
    for hour in range(4):
        (partition / f"hh={hour:02d}").mkdir(parents=True)
        (partition / f"hh={hour:02d}" / "file.jsonl.gz").write_text("x")
    locked = partition / "hh=01"
    locked.chmod(0o500)
    try:
        with pytest.raises(OSError, match="dt=2026-08-17: .*ermission denied"):
            backfill.prune_cache(tmp_path, "20260818")
        assert sorted(p.name for p in partition.iterdir()) == ["hh=01"]
    finally:
        locked.chmod(0o700)


def test_fullwidth_digits_are_not_a_day():
    with pytest.raises(SystemExit):
        backfill.parse_day("\uff12\uff10\uff12\uff16\uff11\uff11\uff10\uff12")


class FakeClient:
    def __init__(self, names):
        self.names = set(names)

    def bucket(self, name):
        assert name == "howlate-derived"
        return self

    def blob(self, name):
        names = self.names

        class Blob:
            def exists(self):
                return name in names

        return Blob()


def test_done_means_the_report_is_in_the_bucket():
    # Rule "Done", against the code the command runs, with the exact name
    # the upload writes.
    from howlate_pipeline import __main__ as cli
    from howlate_pipeline import arrivals

    name = arrivals.partition("reports", "20260818") + "report.json"
    assert name == "reports/v2/service_date=2026-08-18/report.json"
    is_done = cli.report_exists(lambda: FakeClient([name]), None, upload=True)
    assert is_done("20260818") is True
    # Tables without a report are not a finished day.
    tables = FakeClient(["arrivals/v2/service_date=2026-08-19/part-0.parquet"])
    assert cli.report_exists(lambda: tables, None, upload=True)("20260819") is False


def test_done_without_upload_means_the_report_is_on_disk(tmp_path):
    from howlate_pipeline import __main__ as cli

    is_done = cli.report_exists(None, tmp_path, upload=False)
    assert is_done("20260818") is False
    path = tmp_path / cli.report_path("20260818")
    path.parent.mkdir(parents=True)
    path.write_text("{}")
    assert is_done("20260818") is True


def test_a_regrade_killed_while_writing_leaves_no_local_report(tmp_path, monkeypatch):
    # Rule "Done" without uploading: the old report must be gone before any
    # table is touched, or a killed regrade would still look finished.
    from fixture_day import build_raw, build_timetable

    from howlate_pipeline import __main__ as cli

    raw = build_raw(tmp_path / "raw")
    timetable = build_timetable(tmp_path / "gtfs_bus")
    out = tmp_path / "out"
    old = out / cli.report_path("20260818")
    old.parent.mkdir(parents=True)
    old.write_text('{"old": true}')

    def killed(*args):
        raise KeyboardInterrupt

    monkeypatch.setattr(cli.arrivals, "write", killed)
    with pytest.raises(KeyboardInterrupt):
        cli.grade_day(
            lambda: pytest.fail("made a client"),
            "20260818",
            cache=tmp_path / "cache",
            out=out,
            raw_dir=raw,
            timetables={"LACMTA": timetable},
            upload=False,
        )
    assert not old.exists()


def test_a_bad_from_date_is_reported_before_anything_runs(monkeypatch):
    import argparse

    from howlate_pipeline import __main__ as cli

    monkeypatch.setattr(cli, "yesterday", lambda: "20261107")
    monkeypatch.setattr(cli.storage, "Client", lambda: pytest.fail("made a client"))
    with pytest.raises(SystemExit, match="not a day"):
        cli.run_backfill(argparse.Namespace(first="2026-1-12", last="2026-11-01"))


def test_an_egress_refusal_stops_the_whole_range_after_one_listing(monkeypatch, tmp_path):
    from howlate_pipeline import arrivals

    monkeypatch.setattr(arrivals, "inside_google_cloud", lambda: False)

    class Blob:
        name = "vehicle_positions/dt=2026-08-18/hh=15/x.jsonl.gz"
        size = 2**30

    class Client:
        listings = 0

        def list_blobs(self, bucket, prefix):
            Client.listings += 1
            return [Blob()] if prefix.endswith("dt=2026-08-18/") else []

    client = Client()
    graded = []

    def grade(day):
        graded.append(day)
        arrivals.fetch_raw(client, day, tmp_path)
        return 0

    with pytest.raises(SystemExit) as refused:
        backfill.run(DAYS[:3], grade, lambda day: False, lambda day: None)
    assert refused.value.code != 0
    assert str(refused.value).startswith("refusing to download 1 raw files")
    assert graded == [DAYS[0]]
    assert Client.listings == 3
