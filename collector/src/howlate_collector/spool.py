"""The file being written to disk, and its journey from open to shippable.

Nothing here knows about websockets. This module owns the spool directory and
the rules about what may be found in it; record.py owns the connections and
decides when to rotate.

A file passes through four names, and which name it wears is the only
conversation the recorder and the uploader ever have:

    vehicle_positions-<ts>.jsonl.partial     being written to right now
    vehicle_positions-<ts>.jsonl.raw         finished, waiting to be compressed
    vehicle_positions-<ts>.jsonl.gz.partial  being compressed right now
    vehicle_positions-<ts>.jsonl.gz          done, and the uploader's to take

There is no lock and no shared state, only renames, which are atomic within a
directory. A file is therefore never visible in a half-finished condition, and
either process can be killed at any instant without confusing the other.

Compression happens here rather than in the uploader because raw JSONL is
roughly ten times larger than gzipped JSONL against 26 GB of free disk.
Compressing every five-minute file stretches an outage's local spool buffer
from days to months.
"""

import gzip
import json
import logging
import os
import shutil
import time
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import IO

logger = logging.getLogger("howlate_collector.spool")

# Relative on purpose. systemd sets WorkingDirectory to /var/lib/howlate, so
# this resolves there on the VM and to ./data in the repository when run by hand.
DATA_DIR = Path("data")

PREFIX = "vehicle_positions"


def utc_now() -> datetime:
    return datetime.now(UTC)


def stamp(moment: datetime) -> str:
    """2026-08-16T02:06:55.787401Z"""
    return moment.isoformat().replace("+00:00", "Z")


def _fsync_dir(directory: Path) -> None:
    """Flush directory metadata so a rename survives sudden power loss."""
    try:
        fd = os.open(directory, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def compress(raw: Path) -> Path:
    """Compress a finished file, replacing it with a .gz.

    The source is deleted last, after the result is fsynced and atomically in
    place. Any crash then leaves either a source to redo or a finished result,
    never neither. The obvious order loses five minutes of already-safe data.

    Streamed rather than read whole: multi-megabyte files on a 1 GB machine.
    """
    building = raw.with_suffix(".gz.partial")
    finished = raw.with_suffix(".gz")

    with raw.open("rb") as source, building.open("wb") as out_fh:
        with gzip.GzipFile(fileobj=out_fh, mode="wb", compresslevel=6) as target:
            shutil.copyfileobj(source, target, 1024 * 1024)
        out_fh.flush()
        os.fsync(out_fh.fileno())

    os.replace(building, finished)
    _fsync_dir(finished.parent)
    raw.unlink()
    return finished


def one_line(message: str | bytes) -> str:
    """Keep single-line JSON payloads byte-for-byte; compact only if needed.

    Normal Metro frames are single-line UTF-8 JSON strings and take the fast
    path without decoding. If Metro ever sends a binary frame or pretty-printed
    JSON containing newlines, compacting prevents a broken JSONL line.

    Raises ValueError for a message no line can hold: one that is not UTF-8, or
    that has line breaks in it and is not JSON.
    """
    text = message.decode("utf-8") if isinstance(message, bytes) else message
    if "\n" not in text and "\r" not in text:
        return text
    return json.dumps(json.loads(text), separators=(",", ":"))


class RotatingFile:
    """The one file currently being written to, replaced on a fixed interval."""

    def __init__(self, directory: Path, rotate_seconds: float):
        self.directory = directory
        self.rotate_seconds = rotate_seconds
        self.directory.mkdir(parents=True, exist_ok=True)
        self._file: IO[str] | None = None
        self._path: Path | None = None
        self._opened_monotonic: float | None = None
        self._lines = 0
        self._by_agency: Counter[str] = Counter()

    def _next_path(self) -> Path:
        """Pick a timestamped .jsonl.partial name that does not collide with any stage.

        A rapid restart or backward NTP step within the same second would
        otherwise truncate an existing file. Advancing by one second until all
        four lifecycle names are free keeps the exact filename pattern expected
        by upload.py while guaranteeing exclusive creation.
        """
        moment = utc_now()
        while True:
            stem = f"{PREFIX}-{moment.strftime('%Y%m%dT%H%M%SZ')}.jsonl"
            candidates = (
                self.directory / f"{stem}.partial",
                self.directory / f"{stem}.raw",
                self.directory / f"{stem}.gz.partial",
                self.directory / f"{stem}.gz",
            )
            if not any(p.exists() for p in candidates):
                return candidates[0]
            moment += timedelta(seconds=1)

    def _open(self) -> None:
        # Opened lazily, on the first message rather than on a clock, so a feed
        # that is down leaves no trail of empty files behind. The cost is that
        # silence produces no file and therefore nothing to rotate, which means
        # nothing here can notice it. record.py keeps that watch instead.
        self._path = self._next_path()
        self._file = self._path.open("x", encoding="utf-8")
        self._opened_monotonic = time.monotonic()
        self._lines = 0
        self._by_agency = Counter()

    def write(self, agency: str, message: str | bytes, source: str = "") -> None:
        """Append one message from one feed.

        `source` is named on the line only when the message did not come from
        Metro's websocket, so the archive can tell the two apart later.

        Spliced in as text, never decoded and re-encoded on the fast path, so
        what lands on disk is byte for byte what Metro sent.

        No await in here, nor in close(). That is what makes them atomic against
        each other while both feeds write, and why there is no lock. Adding one
        would let the two feeds interleave inside a single line.
        """
        payload = one_line(message)
        if self._file is None:
            self._open()
        assert self._file is not None

        origin = f'"source":"{source}",' if source else ""
        self._file.write(
            f'{{"received_at":"{stamp(utc_now())}","agency":"{agency}",{origin}"payload":{payload}}}\n'
        )
        # Per line, so a hard kill loses nothing already accepted. Cheap enough
        # to be worth it at ~60 reports a second on average.
        self._file.flush()
        self._lines += 1
        self._by_agency[agency] += 1

    def due(self) -> bool:
        if self._file is None or self._opened_monotonic is None:
            return False
        # Monotonic clock: a backward NTP step must never stall rotation.
        return (time.monotonic() - self._opened_monotonic) >= self.rotate_seconds

    def close(self) -> tuple[Path | None, Counter[str]]:
        """Finish the open file and hand it on to be compressed.

        Returns None if nothing was written. The per-feed counts are how the
        caller notices one feed going silent while the other carries on.
        """
        if self._file is None or self._path is None:
            return None, Counter()

        fh = self._file
        path = self._path
        self._file = None
        self._path = None
        self._opened_monotonic = None
        counted = self._by_agency

        try:
            fh.flush()
            os.fsync(fh.fileno())
        finally:
            fh.close()

        if self._lines == 0:
            path.unlink(missing_ok=True)
            return None, counted

        finished = path.with_suffix(".raw")
        os.replace(path, finished)
        _fsync_dir(finished.parent)
        return finished, counted


def recover_orphans(directory: Path) -> None:
    """Pick up whatever a crash left behind, resuming each file where it stopped.

    Safe to run twice: only one recorder ever holds this directory.
    """
    for path in sorted(directory.glob(f"{PREFIX}-*.jsonl.partial")):
        if path.stat().st_size == 0:
            path.unlink()
            continue
        os.replace(path, path.with_suffix(".raw"))
        _fsync_dir(directory)
        logger.warning("recovered %s from an unclean shutdown", path.name)

    # A compression that never finished. Its source is still on disk, because
    # compress() deletes that last, so the half-built result is simply discarded.
    for path in sorted(directory.glob(f"{PREFIX}-*.jsonl.gz.partial")):
        path.unlink()
        logger.warning("discarded %s, an unfinished compression", path.name)

    for path in sorted(directory.glob(f"{PREFIX}-*.jsonl.raw")):
        if path.with_suffix(".gz").exists():
            # Killed in the one instant between the result landing and the
            # source being removed. The work is done; finish the tidying.
            path.unlink()
            continue
        compress(path)
        logger.warning("compressed %s, left over from an unclean shutdown", path.name)
