"""Saves Metro's timetables whenever they change, and notices when lines change.

Run it with:  .venv/bin/python -m howlate_collector.timetable

Runs a few times a day under a systemd timer. Unlike the recorder this is not a
long-running process: it checks, acts if needed, and exits. Its exit status is
the signal, so systemd shows a failed unit rather than burying it in a log.

Metro publishes two timetables, buses at 22 MB and rail at 1.4 MB. Neither
changes often, so the check is cheap: send a conditional GET with
If-None-Match against the newest saved ETag, receive 304 Not Modified when
unchanged, and fall back to SHA-256 deduplication if upstream omits ETag.

Every version is kept under its own name and never overwritten, because Metro
revises schedules and the same trip can be given a different scheduled time.
Measuring August's buses against September's timetable would produce numbers
that are wrong with nothing to show anything was amiss.

A changed timetable is also the only warning that Metro has added or dropped a
line, so each new one has its line list compared against routes.py.
"""

import hashlib
import io
import logging
import os
import re
import sys
import time
import zipfile
from datetime import UTC, datetime
from typing import Any

import requests
from google.cloud import storage

from howlate_collector import BUCKET, log, routes

logger = logging.getLogger("howlate_collector.timetable")

PREFIX = "gtfs"

# Each timetable is saved under its own name and compared only against earlier
# copies of itself.
FEEDS = [
    ("gtfs_bus", routes.BUS_TIMETABLE, routes.BUS_ROUTES),
    ("gtfs_rail", routes.RAIL_TIMETABLE, routes.RAIL_ROUTES),
]

# Exit status when the timetables saved fine but the lines no longer match the
# ones the recorder subscribes to. Distinct from 1 so that a red unit does not
# imply the download failed.
DRIFTED = 2

HTTP_RETRIES = 3
HTTP_BACKOFF_SECONDS = 2.0

# Optional dead-man's-switch URL for timetable checks & route drift alerts.
HEARTBEAT_URL = os.environ.get("HOWLATE_TIMETABLE_HEARTBEAT_URL", "")


def clean_etag(raw: str | None) -> str:
    """ETags arrive quoted, sometimes behind a W/ weak-comparison prefix."""
    return re.sub(r'^W/|"', "", (raw or "").strip())


def latest_saved_metadata(bucket: Any, feed: str) -> dict[str, str]:
    """Metadata of the newest saved copy of this one timetable, if any.

    Scoped to a single feed. Listing all of gtfs/ and taking the last name works
    only while one timetable is saved there: gtfs_rail sorts after gtfs_bus, so
    the bus check would start comparing itself against rail's fingerprint, never
    match, and re-download 22 MB every few hours forever.

    Newest by upload time rather than by name, because the name carries only the
    date and eight characters of the fingerprint, so two revisions in one day
    would otherwise be ordered by whichever fingerprint sorted higher.
    """
    blobs = list(bucket.list_blobs(prefix=f"{PREFIX}/{feed}-"))
    if not blobs:
        return {}

    return dict(max(blobs, key=lambda blob: blob.updated).metadata or {})


def _get_with_retry(
    url: str, *, headers: dict[str, str] | None = None, timeout: int = 600
) -> requests.Response:
    """GET with retries on transient 5xx and transport errors."""
    last_error: Exception | None = None
    for attempt in range(HTTP_RETRIES):
        try:
            response = requests.get(url, headers=headers or {}, timeout=timeout)
            if response.status_code >= 500:
                try:
                    response.raise_for_status()
                finally:
                    response.close()
            return response
        except requests.RequestException as error:
            last_error = error
            if attempt + 1 >= HTTP_RETRIES:
                break
            delay = HTTP_BACKOFF_SECONDS * (2**attempt)
            logger.warning(
                "GET %s failed (%s), retrying in %.1fs", url, type(error).__name__, delay
            )
            time.sleep(delay)
    assert last_error is not None
    raise last_error


def _validate_archive(archive: bytes) -> list[str]:
    """Verify full zip integrity and return non-empty route codes."""
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        bad_member = bundle.testzip()
        if bad_member is not None:
            raise ValueError(f"corrupt zip member: {bad_member}")
    published = routes.codes_from_timetable(archive)
    if not published:
        raise ValueError("timetable archive contains no route codes")
    return published


def report_drift(feed: str, published: list[str], recorded: list[str]) -> bool:
    """Compare a timetable's lines against the ones we subscribe to."""
    added, gone = routes.drift(published, recorded)
    if not added and not gone:
        logger.info("%s: %d lines, unchanged", feed, len(published))
        return False

    if added:
        logger.warning("%s: NEW lines, not being recorded: %s", feed, ", ".join(added))
    if gone:
        logger.warning("%s: lines no longer published: %s", feed, ", ".join(gone))
    logger.warning(
        "%s: refresh with '.venv/bin/python -m howlate_collector.routes', then redeploy", feed
    )
    return True


def _saved_drift(feed: str, prev_meta: dict[str, str], recorded: list[str]) -> bool:
    """Re-check for unrecorded lines in the saved timetable when it is unchanged.

    Without this, the alarm for a new line would clear on the next 304 six hours
    later and leave the line unrecorded until Metro published again. A line that
    left the timetable is reported once, when it leaves. Nothing goes unrecorded
    by it, and an event-only line such as 9 or 22 can come back.
    """
    saved_codes = [c for c in prev_meta.get("route_codes", "").split(",") if c]
    added, _ = routes.drift(saved_codes, recorded)
    if not added:
        return False
    return report_drift(feed, saved_codes, recorded)


def snapshot(bucket: Any, feed: str, source: str, recorded: list[str]) -> bool:
    """Save this timetable if it changed. Returns True if its lines drifted.

    Uses conditional GET with If-None-Match so checking and downloading are a
    single atomic request (no HEAD->GET ETag TOCTOU race). Falls back to
    SHA-256 comparison when upstream omits an ETag header.
    """
    prev_meta = latest_saved_metadata(bucket, feed)
    previous_etag = prev_meta.get("source_etag") or ""
    previous_sha = prev_meta.get("source_sha256") or ""

    headers = {"If-None-Match": f'"{previous_etag}"'} if previous_etag else {}
    response = _get_with_retry(source, headers=headers, timeout=600)
    if response.status_code == 304:
        logger.info("%s: unchanged since last check (%s), nothing to do", feed, previous_etag[:8])
        return _saved_drift(feed, prev_meta, recorded)
    response.raise_for_status()

    etag = clean_etag(response.headers.get("ETag"))
    if etag and etag == previous_etag:
        logger.info("%s: unchanged since last check (%s), nothing to do", feed, etag[:8])
        return _saved_drift(feed, prev_meta, recorded)

    content = response.content
    sha256 = hashlib.sha256(content).hexdigest()
    if previous_sha and sha256 == previous_sha:
        logger.info("%s: unchanged content (sha256 %s), nothing to do", feed, sha256[:8])
        return _saved_drift(feed, prev_meta, recorded)

    published = _validate_archive(content)

    fingerprint = (etag or sha256)[:8]
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    name = f"{PREFIX}/{feed}-{today}-{fingerprint}.zip"

    blob = bucket.blob(name)
    # The full ETag and SHA-256 are stored beside the file so the next run can
    # compare against them without depending on how the name is spelled. The
    # line list is stored too, so the archive records which lines each timetable
    # described without anyone having to open the zip.
    blob.metadata = {
        "source_etag": etag,
        "source_sha256": sha256,
        "source_url": source,
        "fetched_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "route_codes": ",".join(published),
    }
    blob.upload_from_string(content, content_type="application/zip", timeout=120)

    logger.info("%s: saved gs://%s/%s (%.1f MB)", feed, BUCKET, name, len(content) / 1e6)

    return report_drift(feed, published, recorded)


def heartbeat(ok: bool, body: str = "") -> None:
    """Ping the timetable dead-man's-switch if configured."""
    if not HEARTBEAT_URL:
        return
    url = HEARTBEAT_URL if ok else f"{HEARTBEAT_URL}/fail"
    try:
        if body:
            response = requests.post(url, data=body.encode("utf-8"), timeout=10)
        else:
            response = requests.get(url, timeout=10)
        response.raise_for_status()
    except Exception as error:
        logger.warning("timetable heartbeat failed (%s)", type(error).__name__)


def main() -> None:
    log.configure("timetable")
    bucket = storage.Client().bucket(BUCKET)

    failed: list[str] = []
    drifted: list[str] = []
    for feed, source, recorded in FEEDS:
        # One timetable failing must not stop the other being checked.
        try:
            if snapshot(bucket, feed, source, recorded):
                drifted.append(feed)
        except Exception as error:
            logger.error("%s: failed: %s: %s", feed, type(error).__name__, error)
            failed.append(feed)

    if failed:
        msg = f"timetable fetch failed: {', '.join(failed)}"
        if drifted:
            msg = f"{msg}; route drift detected: {', '.join(drifted)}"
        heartbeat(False, msg)
        sys.exit(1)
    if drifted:
        heartbeat(False, f"route drift detected: {', '.join(drifted)}")
        sys.exit(DRIFTED)
    heartbeat(True, "timetables ok")


if __name__ == "__main__":
    main()
