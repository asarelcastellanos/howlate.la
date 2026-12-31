"""Tests for runtime site validation, structured logging, and GCS retry wrappers."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from unittest.mock import MagicMock

import pytest
from fixture_day import SERVICE_DATE, run_day
from google.cloud import storage
from google.cloud.storage.retry import DEFAULT_RETRY

from howlate_pipeline import __main__ as cli
from howlate_pipeline import aggregate, arrivals, commute, gcs, labels, log, validate


def _build_full_site(tmp_path: Path) -> tuple[Path, list[str]]:
    con = run_day(tmp_path / "day")
    arrivals.write(con, tmp_path / "out", SERVICE_DATE)
    graded = arrivals.connect()
    try:
        arrivals_dir = tmp_path / "out" / "arrivals" / arrivals.VERSION
        first, last, days = aggregate.load(graded, arrivals_dir)
        catalogue = labels.load(graded, {"LACMTA": tmp_path / "day" / "gtfs_bus"})
        site = tmp_path / "site"
        _, names = aggregate.build(
            graded, catalogue, site, first, last, days, aggregate.reports_beside(arrivals_dir)
        )
        commute_names, _, _ = commute.build(
            graded, arrivals_dir, SERVICE_DATE, {SERVICE_DATE: "weekday"}, catalogue, site
        )
    finally:
        graded.close()
    return site, sorted(names + commute_names)


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"service_date": SERVICE_DATE}, "weekly service dates"),
        ({"bus": {"n": 2, "est": 0, "sched": 1, "med": 0}}, "daily arrival counts"),
        ({"bus": {"n": 1, "est": 2, "sched": 3, "med": 0}}, "daily arrival counts"),
        ({"rail": {"n": 0, "est": 0, "sched": 1, "med": 0}}, "daily median"),
        ({"bus": {"n": 1, "est": 0, "sched": 1, "med": None}}, "daily median"),
    ],
)
def test_reject_invalid_week(tmp_path, change, message):
    site, names = _build_full_site(tmp_path)
    path = site / "network.json"
    network = json.loads(path.read_text())
    network["week"][0].update(change)
    path.write_text(json.dumps(network))
    with pytest.raises(ValueError, match=message):
        validate.site_output(site, names)


def test_graded_parquet_reaches_the_validated_week(tmp_path):
    """The week the site reads agrees with the graded rows and the run's own totals."""
    site, names = _build_full_site(tmp_path)
    validate.site_output(site, names)
    network = json.loads((site / "network.json").read_text())
    status = json.loads((site / "status.json").read_text())
    newest = network["week"][-1]
    assert newest["service_date"] == status["last_day"]
    # One graded day, so its bus figures are the whole run's.
    assert newest["bus"]["n"] == status["measured_arrivals"] > 0
    assert newest["bus"]["sched"] == status["scheduled_stops"]
    assert newest["bus"]["est"] == status["estimated_arrivals"]
    assert newest["bus"]["med"] == network["bus"]["all"]["med"]
    assert all(day["bus"]["med"] is None for day in network["week"][:-1])


def test_validate_site_output_accepts_full_site_and_commute(tmp_path):
    site, names = _build_full_site(tmp_path)
    assert "commute/720-0-weekday.json" in names
    validate.site_output(site, names)


@pytest.mark.parametrize("bad_cov", [150.0, -1.0, None, True, "50"])
def test_validate_rejects_bad_coverage_pct(tmp_path, bad_cov):
    site, names = _build_full_site(tmp_path)
    status_path = site / "status.json"
    doc = json.loads(status_path.read_text())
    doc["coverage_pct"] = bad_cov
    status_path.write_text(json.dumps(doc))
    with pytest.raises(ValueError, match="coverage_pct"):
        validate.site_output(site, names)


def test_validate_rejects_non_finite_float_and_missing_schema_keys(tmp_path):
    site, names = _build_full_site(tmp_path)
    line_path = site / "lines" / "720.json"
    original_line = line_path.read_text()

    line_path.write_text(original_line.replace('"pct5":', '"pct5":Infinity,"x":', 1))
    with pytest.raises(ValueError, match="non-finite"):
        validate.site_output(site, names)

    doc = json.loads(original_line)
    del doc["mode"]
    line_path.write_text(json.dumps(doc))
    with pytest.raises(ValueError, match="mode"):
        validate.site_output(site, names)

    line_path.write_text(original_line)
    status_path = site / "status.json"
    sdoc = json.loads(status_path.read_text())
    del sdoc["estimated_arrivals"]
    status_path.write_text(json.dumps(sdoc))
    with pytest.raises(ValueError, match="estimated_arrivals"):
        validate.site_output(site, names)


def test_validate_rejects_missing_required_file_and_commute_key(tmp_path):
    site, names = _build_full_site(tmp_path)
    for req in ("health.json", "commute/index.json", "commute/stops.json"):
        with pytest.raises(ValueError, match="missing required file"):
            validate.site_output(site, [n for n in names if n != req])

    slice_path = site / "commute" / "720-0-weekday.json"
    doc = json.loads(slice_path.read_text())
    del doc["patterns"]
    slice_path.write_text(json.dumps(doc))
    with pytest.raises(ValueError, match="patterns"):
        validate.site_output(site, names)


def test_build_site_aborts_before_upload_when_validation_fails(tmp_path, monkeypatch):
    con = run_day(tmp_path / "day")
    arrivals.write(con, tmp_path / "out", SERVICE_DATE)
    arrivals_dir = tmp_path / "out" / "arrivals" / arrivals.VERSION

    uploaded = []
    monkeypatch.setattr(aggregate, "upload", lambda *a, **kw: uploaded.append(1) or (0, ""))
    monkeypatch.setattr(
        validate, "site_output", lambda *a, **kw: (_ for _ in ()).throw(ValueError("bad shape"))
    )

    with pytest.raises(ValueError, match="bad shape"):
        cli.build_site(
            cli.Bucket(),
            arrivals_dir,
            cache=tmp_path / "cache",
            out=tmp_path / "site",
            timetables={"LACMTA": tmp_path / "day" / "gtfs_bus"},
            upload=True,
        )
    assert uploaded == []


def test_structured_logging_json_and_text_formats(monkeypatch, capsys):
    try:
        monkeypatch.setenv("HOWLATE_LOG_FORMAT", "json")
        logger = log.configure("daily")
        logger.info("hello", extra={"fields": {"service_date": "2026-12-01"}})
        record = json.loads(capsys.readouterr().err.strip())
        assert record["severity"] == "INFO"
        assert record["job"] == "daily"
        assert record["message"] == "hello"
        assert record["service_date"] == "2026-12-01"

        monkeypatch.setenv("HOWLATE_LOG_FORMAT", "text")
        logger = log.configure("daily")
        try:
            raise RuntimeError("boom")
        except RuntimeError:
            logger.exception("failed", extra={"fields": {"day": "20261201"}})
        err = capsys.readouterr().err
        assert "[daily] failed day=20261201" in err and "RuntimeError: boom" in err
    finally:
        logging.getLogger("howlate_pipeline").handlers.clear()


def test_labels_readable_rail_lines_and_stop_coord_cleaning(tmp_path):
    assert labels.readable("DOWNTOWN LA VIA UCLA AND USC") == "Downtown LA via UCLA And USC"
    assert labels.readable("LAX - CBD NB") == "LAX - CBD NB"
    (tmp_path / "routes.txt").write_text(
        "route_id,route_short_name,route_long_name,route_desc\n801-1,,Metro A Line,IGNORED\n"
    )
    (tmp_path / "stops.txt").write_text(
        "stop_id,stop_name,stop_lat,stop_lon\n"
        "S1,Union Station, 34.056 , -118.234 \n"
        "S2,Bad Coords,not-a-num,-118.2\n"
    )
    con = arrivals.connect()
    try:
        rail = labels.lines(con, tmp_path, "LACMTA_Rail")
        assert rail == {"801": {"label": "Metro A Line", "via": "", "mode": "rail"}}
        stops = labels.stops(con, tmp_path)
        assert stops == {"S1": {"name": "Union Station", "lat": 34.056, "lon": -118.234}}
    finally:
        con.close()


def test_gcs_wrappers_pass_default_retry_and_timeout_to_real_blob(tmp_path):
    blob = MagicMock(spec=storage.Blob)
    blob.download_as_bytes.return_value = b"{}"
    p = tmp_path / "f.json"
    p.write_text("{}")

    gcs.upload_file(blob, p, content_type="application/json")
    blob.upload_from_filename.assert_called_once_with(
        p, content_type="application/json", timeout=gcs.TIMEOUT_SECONDS, retry=DEFAULT_RETRY
    )

    gcs.download_file(blob, p)
    blob.download_to_filename.assert_called_once_with(
        p, timeout=gcs.TIMEOUT_SECONDS, retry=DEFAULT_RETRY
    )

    assert gcs.download_bytes(blob) == b"{}"
    blob.download_as_bytes.assert_called_once_with(timeout=gcs.TIMEOUT_SECONDS, retry=DEFAULT_RETRY)

    gcs.delete_blob(blob)
    blob.delete.assert_called_once_with(timeout=gcs.TIMEOUT_SECONDS, retry=DEFAULT_RETRY)
