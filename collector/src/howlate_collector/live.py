"""Sends the newest position of every vehicle to the live map.

Run it with:  .venv/bin/python -m howlate_collector.live
Stop it with: Ctrl-C

record.py writes; this only ever reads what it has written. They share nothing
but the spool directory, so a live map that is slow, down or misconfigured
cannot cost the archive a single record. It is its own process for the same
reason upload.py is.

Nothing here asks Swiftly or Metro for anything, so it spends none of the
request budget. It opens spool files for reading only, and never renames or
removes one.

Unset, HOWLATE_LIVE_URL or HOWLATE_LIVE_TOKEN turns this off and the collector
runs as it did before. HOWLATE_LIVE_HEARTBEAT_URL is optional: with it, an alarm
goes off when vehicles stop reaching the map.
"""

import gzip
import json
import logging
import os
import signal
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import requests

from howlate_collector import log
from howlate_collector.spool import DATA_DIR, PREFIX

logger = logging.getLogger("howlate_collector.live")

# Buses report as one batch every 10 to 11 seconds, so sending more often would
# mostly send the same positions again.
SEND_SECONDS = 10

# The map drops a position after a minute, so an older one is not worth sending.
FRESH_SECONDS = 60

# How far ahead of this clock a report may be before it is taken for a bad one.
AHEAD_SECONDS = 5

# Together these stay under SEND_SECONDS, so one stuck send delays only itself.
SEND_TIMEOUT = (3, 5)

MAX_BACKOFF_SECONDS = 300

LIVE_URL = os.environ.get("HOWLATE_LIVE_URL", "")
# Effectively a password: whoever holds it can put vehicles on the map.
LIVE_TOKEN = os.environ.get("HOWLATE_LIVE_TOKEN", "")

# Optional dead-man's-switch URL for the sender. Unset, monitoring is a no-op.
HEARTBEAT_URL = os.environ.get("HOWLATE_LIVE_HEARTBEAT_URL", "")

# A ping says vehicles reached the map, and silence is the alarm. There is no
# /fail, so one refused send does not raise it. As often as the recorder pings.
HEARTBEAT_SECONDS = 300


class Fleet:
    """Every vehicle's newest position, read from the spool as it grows."""

    def __init__(self, directory: Path):
        self.directory = directory
        self._newest: dict[tuple[str, str], list[Any]] = {}
        # Small numbers in place of vehicle ids: shorter to send, and all the
        # map needs is to tell one vehicle from another.
        self._numbers: dict[tuple[str, str], int] = {}
        self._path: Path | None = None
        self._offset = 0

    def _absorb(self, lines: Iterable[bytes], now: float) -> int:
        """Take in complete lines, returning the bytes read.

        The recorder may be partway through the last line. It is left for the
        next read, because half a line is not JSON.
        """
        read = 0
        for line in lines:
            if not line.endswith(b"\n"):
                break
            read += len(line)
            try:
                payload = json.loads(line)["payload"]
                vehicle = payload["vehicle"]
                stamp = int(vehicle["timestamp"])
                if not now - FRESH_SECONDS <= stamp <= now + AHEAD_SECONDS:
                    continue
                raw_code = payload["route_code"]
                raw_id = vehicle["vehicle"]["id"]
                if raw_code is None or raw_id is None:
                    continue
                code, vid = str(raw_code), str(raw_id)
                if not code or not vid:
                    continue
                key = (code, vid)
                if key in self._newest and self._newest[key][2] >= stamp:
                    continue
                trip = vehicle.get("trip") or {}
                self._newest[key] = [
                    self._numbers.setdefault(key, len(self._numbers) + 1),
                    code,
                    stamp,
                    round(vehicle["position"]["longitude"], 5),
                    round(vehicle["position"]["latitude"], 5),
                    trip.get("directionId"),
                    trip.get("tripId"),
                ]
            except AttributeError, KeyError, TypeError, ValueError:
                continue
        return read

    def _finish(self, now: float) -> None:
        """Read what reached the followed file after the last look at it.

        The recorder closes a file every five minutes and it changes name twice
        within seconds. Whatever it is called now, it holds the same lines.
        """
        assert self._path is not None
        for suffix, opener in ((".raw", open), (".gz", gzip.open)):
            try:
                with opener(self._path.with_suffix(suffix), "rb") as spool:
                    spool.seek(self._offset)
                    self._absorb(spool, now)
                return
            except FileNotFoundError:
                continue

    def snapshot(self, now: float) -> list[list[Any]]:
        """Every vehicle heard from in the last minute."""
        path = max(self.directory.glob(f"{PREFIX}-*.jsonl.partial"), default=None)
        if path != self._path:
            if self._path:
                self._finish(now)
            self._path, self._offset = path, 0
        if path:
            try:
                with path.open("rb") as spool:
                    spool.seek(self._offset)
                    self._offset += self._absorb(spool, now)
            except FileNotFoundError:
                pass  # Closed between listing and opening. The next look finishes it.
        self._newest = {
            key: row for key, row in self._newest.items() if row[2] >= now - FRESH_SECONDS
        }
        return list(self._newest.values())


def send(session: requests.Session, rows: list[list[Any]]) -> None:
    """Replace the live map's positions with these. Raises if they did not arrive."""
    body = gzip.compress(json.dumps(rows, separators=(",", ":")).encode())
    response = session.put(
        LIVE_URL,
        data=body,
        headers={"Authorization": f"Bearer {LIVE_TOKEN}", "Content-Encoding": "gzip"},
        timeout=SEND_TIMEOUT,
        # A redirect would carry the token to wherever it points.
        allow_redirects=False,
    )
    if response.status_code != 204:
        raise requests.HTTPError(f"{response.status_code} from the live map")


def heartbeat(body: str) -> bool:
    """Ping the sender's dead-man's-switch if configured. Failures are logged only."""
    if not HEARTBEAT_URL:
        return False
    try:
        # A slow ping holds up the next send, so it gets the same short limits.
        response = requests.post(HEARTBEAT_URL, data=body.encode("utf-8"), timeout=SEND_TIMEOUT)
        response.raise_for_status()
    except requests.RequestException as error:
        logger.warning("live heartbeat failed (%s), continuing anyway", type(error).__name__)
        return False
    return True


def main() -> None:
    log.configure("live")
    if not LIVE_URL or not LIVE_TOKEN:
        logger.info("HOWLATE_LIVE_URL or HOWLATE_LIVE_TOKEN is not set, nothing to do")
        return

    stopping = False

    def stop(*_: object) -> None:
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)

    fleet = Fleet(DATA_DIR)
    failures = 0
    wait = SEND_SECONDS
    pinged = float("-inf")
    logger.info("sending positions every %ds", SEND_SECONDS)

    with requests.Session() as session:
        while not stopping:
            started = time.monotonic()
            # Read even while sends are failing, so the first one through is current.
            rows = fleet.snapshot(time.time())
            try:
                send(session, rows)
                if failures:
                    logger.info("sending again after %d failures, %d vehicles", failures, len(rows))
                failures = 0
                wait = SEND_SECONDS
                # An empty list arrives just as well, and leaves the map with nothing on it.
                if rows and started - pinged >= HEARTBEAT_SECONDS:
                    if heartbeat(f"vehicles={len(rows)}"):
                        pinged = started
            except requests.RequestException as error:
                failures += 1
                wait = min(wait * 2, MAX_BACKOFF_SECONDS)
                logger.warning("send failed (%s), retrying in %ds", type(error).__name__, wait)

            while not stopping and time.monotonic() - started < wait:
                time.sleep(0.5)

    logger.info("stopped live sender")


if __name__ == "__main__":
    main()
