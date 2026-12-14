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


def test_validate_rejects_non_finite_float(tmp_path):
    site, names = _build_full_site(tmp_path)
    line_path = site / "lines" / "720.json"
    text = line_path.read_text().replace('"pct5":', '"pct5":NaN,"x":', 1)
    line_path.write_text(text)
    with pytest.raises(ValueError, match="non-finite"):
        validate.site_output(site, names)


def test_validate_rejects_missing_required_file_and_commute_key(tmp_path):
    site, names = _build_full_site(tmp_path)
    with pytest.raises(ValueError, match="missing required file"):
        validate.site_output(site, [n for n in names if n != "health.json"])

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


def test_structured_logging_json_format_cleans_up_handlers(monkeypatch, capsys):
    monkeypatch.setenv("HOWLATE_LOG_FORMAT", "json")
    try:
        logger = log.configure("daily")
        logger.info("hello", extra={"fields": {"service_date": "2026-12-01"}})
        record = json.loads(capsys.readouterr().err.strip())
        assert record["severity"] == "INFO"
        assert record["job"] == "daily"
        assert record["message"] == "hello"
        assert record["service_date"] == "2026-12-01"
    finally:
        logging.getLogger("howlate_pipeline").handlers.clear()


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
