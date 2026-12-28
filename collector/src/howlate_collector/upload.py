"""Ships finished files out of the spool directory and into Cloud Storage.

Run it with:  .venv/bin/python -m howlate_collector.upload
Stop it with: Ctrl-C

record.py writes and compresses; this only ever moves what is already finished.
They never call each other and share nothing but the spool directory, so an
unreachable bucket cannot interrupt collection: files simply pile up on disk and
this drains them when it can.

Its own process rather than a thread inside the recorder, because a hung TLS
handshake or an expired credential should not be able to stall a socket read.
That separation is the reason collection never depends on upload succeeding.
"""

import logging
import os
import re
import shutil
import signal
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import requests
from google.cloud import storage

from howlate_collector import BUCKET, log
from howlate_collector.spool import DATA_DIR, PREFIX

logger = logging.getLogger("howlate_collector.upload")

# How often to look for newly finished files when healthy.
SWEEP_SECONDS = 30

# Cap exponential backoff during a Cloud Storage outage so recovery is prompt
# without hammering a failing endpoint with hundreds of queued files.
MAX_BACKOFF_SECONDS = 300

# Explicit per-object upload timeout so a hung socket cannot freeze the process.
UPLOAD_TIMEOUT_SECONDS = 120

# Alert when spool filesystem usage crosses this threshold, well before ENOSPC.
DISK_WARN_PCT = 80.0

# Optional dead-man's-switch URL for the uploader. Unset, monitoring is a no-op.
HEARTBEAT_URL = os.environ.get("HOWLATE_UPLOAD_HEARTBEAT_URL", "")

NAME_PATTERN = re.compile(rf"^{PREFIX}-(\d{{8}})T(\d{{2}})\d{{4}}Z\.jsonl\.gz$")


@dataclass
class SweepResult:
    uploaded: int = 0
    skipped: int = 0
    failed: bool = False
    remaining: int = 0


def destination(path: Path) -> str:
    """Where this file belongs in the bucket.

    Partitioned dt=YYYY-MM-DD/hh=HH so that reading a single day later touches
    only that day's files instead of scanning the archive.

    The partition is a UTC day, taken from the recorder's own clock. Service
    days in Los Angeles are not UTC days, so anything reading these back has to
    span three UTC partitions to cover one service day.
    """
    match = NAME_PATTERN.fullmatch(path.name)
    if not match:
        raise ValueError(f"unexpected filename: {path.name}")

    day, hour = match.group(1), match.group(2)
    dt = f"{day[:4]}-{day[4:6]}-{day[6:]}"
    return f"{PREFIX}/dt={dt}/hh={hour}/{path.name}"


def upload_one(bucket: Any, path: Path) -> bool:
    """Upload one file and remove it. Returns False and keeps it on failure.

    Handed to the library as a filename so it streams, rather than read into
    memory first: the collector runs on a one gigabyte machine.
    """
    target = destination(path)

    try:
        bucket.blob(target).upload_from_filename(
            path, content_type="application/gzip", timeout=UPLOAD_TIMEOUT_SECONDS
        )
    except Exception as error:
        logger.error("failed %s: %s: %s", path.name, type(error).__name__, error)
        return False

    # Deleted only once the upload has actually returned. A file kept after a
    # failed upload costs disk; a file deleted before a confirmed one is gone.
    path.unlink()
    logger.info("uploaded %s", target)
    return True


def sweep(
    bucket: Any,
    directory: Path = DATA_DIR,
    should_stop: Callable[[], bool] = lambda: False,
) -> SweepResult:
    """Drain finished .jsonl.gz files oldest-first.

    Stops early on a stop signal (so SIGTERM finishes cleanly within systemd's
    TimeoutStopSec) or on a GCS upload failure (circuit breaker: don't hammer
    hundreds of queued files against an unreachable bucket). Malformed filenames
    are logged and skipped rather than crash-looping the uploader.
    """
    result = SweepResult()
    files = sorted(directory.glob(f"{PREFIX}-*.jsonl.gz"))
    for index, path in enumerate(files):
        if should_stop():
            result.remaining = len(files) - index
            return result
        try:
            destination(path)
        except ValueError as error:
            logger.error("skipping poison-pill file: %s", error)
            result.skipped += 1
            continue

        if upload_one(bucket, path):
            result.uploaded += 1
        else:
            result.failed = True
            result.remaining = len(files) - index
            return result

    return result


def disk_used_pct(directory: Path) -> float:
    usage = shutil.disk_usage(directory)
    if usage.total == 0:
        return 0.0
    return 100.0 * (usage.total - usage.free) / usage.total


def heartbeat(ok: bool, body: str = "") -> None:
    """Ping the uploader's dead-man's-switch if configured. Failures are logged only."""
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
        logger.warning("upload heartbeat failed (%s), continuing anyway", type(error).__name__)


def main() -> None:
    log.configure("upload")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    bucket = storage.Client().bucket(BUCKET)

    stopping = False

    def stop(*_: object) -> None:
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    logger.info("watching %s/ for finished files, uploading to gs://%s", DATA_DIR, BUCKET)

    backoff = SWEEP_SECONDS
    while not stopping:
        result = sweep(bucket, DATA_DIR, should_stop=lambda: stopping)
        if stopping:
            break
        used_pct = disk_used_pct(DATA_DIR)

        if result.failed:
            backoff = min(backoff * 2, MAX_BACKOFF_SECONDS)
            msg = (
                f"upload failed; {result.remaining} queued, disk {used_pct:.1f}% used, "
                f"retrying in {backoff}s"
            )
            logger.warning("%s", msg)
            heartbeat(False, msg)
        elif used_pct >= DISK_WARN_PCT:
            backoff = SWEEP_SECONDS
            msg = f"spool disk {used_pct:.1f}% used (threshold {DISK_WARN_PCT:.0f}%)"
            logger.error("%s", msg)
            heartbeat(False, msg)
        else:
            backoff = SWEEP_SECONDS
            heartbeat(True, f"uploaded={result.uploaded} disk={used_pct:.1f}%")

        # Slept in short slices so a stop signal is noticed promptly rather than
        # up to several minutes later.
        for _ in range(backoff):
            if stopping:
                break
            time.sleep(1)

    logger.info("stopped uploader")


if __name__ == "__main__":
    main()
