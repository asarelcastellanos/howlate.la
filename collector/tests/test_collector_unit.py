"""Unit tests for spool, upload, timetable, routes, live, log, and record error handling.

Run with:  .venv/bin/python collector/tests/test_collector_unit.py

Uses only the standard library unittest module because the collector CI job
installs collector/ alone without pytest.
"""

from __future__ import annotations

import asyncio
import errno
import gzip
import io
import json
import logging
import os
import stat
import sys
import tempfile
import unittest
import zipfile
from collections import Counter
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from howlate_collector import live, log, record, routes, spool, timetable, upload


def _make_zip(members: dict[str, str]) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in members.items():
            zf.writestr(name, content)
    return buf.getvalue()


class FakeBlob:
    def __init__(self, name: str, updated: datetime | None = None, metadata: dict | None = None):
        self.name = name
        self.updated = updated or datetime.now(UTC)
        self.metadata = metadata
        self.uploaded_from: Path | None = None
        self.uploaded_bytes: bytes | None = None
        self.content_type: str | None = None
        self.timeout: int | None = None
        self.fail_with: Exception | None = None

    def upload_from_filename(
        self, path: Path, content_type: str | None = None, timeout: int | None = None
    ) -> None:
        if self.fail_with:
            raise self.fail_with
        self.uploaded_from = Path(path)
        self.content_type = content_type
        self.timeout = timeout

    def upload_from_string(
        self, data: bytes, content_type: str | None = None, timeout: int | None = None
    ) -> None:
        if self.fail_with:
            raise self.fail_with
        self.uploaded_bytes = data
        self.content_type = content_type
        self.timeout = timeout


class FakeBucket:
    def __init__(self, existing: list[FakeBlob] | None = None):
        self.existing = list(existing or [])
        self.blobs: dict[str, FakeBlob] = {}
        self.fail_targets: dict[str, Exception] = {}

    def list_blobs(self, prefix: str = "") -> list[FakeBlob]:
        return [b for b in self.existing if b.name.startswith(prefix)]

    def blob(self, name: str) -> FakeBlob:
        b = FakeBlob(name)
        if name in self.fail_targets:
            b.fail_with = self.fail_targets[name]
        self.blobs[name] = b
        return b


class SpoolTests(unittest.TestCase):
    def test_write_close_compress_roundtrip_and_newline_compaction(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            rf = spool.RotatingFile(d, rotate_seconds=60)
            self.assertFalse(rf.due())
            rf.write("LACMTA", '{"id":1}')
            rf.write("LACMTA_Rail", b'{\n  "id": 2\n}')
            raw, counted = rf.close()
            self.assertIsNotNone(raw)
            assert raw is not None
            self.assertEqual(counted["LACMTA"], 1)
            self.assertEqual(counted["LACMTA_Rail"], 1)
            self.assertEqual(raw.suffix, ".raw")

            gz = spool.compress(raw)
            self.assertFalse(raw.exists())
            self.assertTrue(gz.exists())
            lines = gzip.decompress(gz.read_bytes()).decode("utf-8").splitlines()
            self.assertEqual(len(lines), 2)
            records = [json.loads(line) for line in lines]
            self.assertEqual(records[0]["payload"], {"id": 1})
            self.assertEqual(records[1]["payload"], {"id": 2})

    def test_compress_keeps_the_source_when_the_directory_cannot_be_flushed(self) -> None:
        flush = os.fsync

        def failing(fd: int) -> None:
            if stat.S_ISDIR(os.fstat(fd).st_mode):
                raise OSError(errno.EIO, "Input/output error")
            flush(fd)

        with tempfile.TemporaryDirectory() as tmp:
            raw = Path(tmp) / "vehicle_positions-20261201T000001Z.jsonl.raw"
            raw.write_text('{"a":1}\n', encoding="utf-8")
            with patch.object(spool.os, "fsync", failing), self.assertRaises(OSError):
                spool.compress(raw)
            self.assertTrue(raw.exists())

    def test_same_second_restart_never_clobbers_existing_file(self) -> None:
        fixed = datetime(2026, 12, 1, 12, 0, 0, tzinfo=UTC)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(spool, "utc_now", return_value=fixed),
        ):
            d = Path(tmp)
            rf1 = spool.RotatingFile(d, rotate_seconds=60)
            rf1.write("LACMTA", '{"n":1}')
            raw1, _ = rf1.close()
            assert raw1 is not None

            rf2 = spool.RotatingFile(d, rotate_seconds=60)
            rf2.write("LACMTA", '{"n":2}')
            raw2, _ = rf2.close()
            assert raw2 is not None

            self.assertNotEqual(raw1.name, raw2.name)
            self.assertTrue(raw1.exists())
            self.assertTrue(raw2.exists())

    def test_recover_orphans_handles_all_four_crash_states(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            empty_partial = d / "vehicle_positions-20261201T000001Z.jsonl.partial"
            empty_partial.write_text("", encoding="utf-8")

            nonempty_partial = d / "vehicle_positions-20261201T000002Z.jsonl.partial"
            nonempty_partial.write_text('{"a":1}\n', encoding="utf-8")

            half_gz = d / "vehicle_positions-20261201T000003Z.jsonl.gz.partial"
            half_gz.write_bytes(b"partial")

            raw_with_gz = d / "vehicle_positions-20261201T000004Z.jsonl.raw"
            raw_with_gz.write_text('{"b":2}\n', encoding="utf-8")
            done_gz = d / "vehicle_positions-20261201T000004Z.jsonl.gz"
            done_gz.write_bytes(gzip.compress(b'{"b":2}\n'))

            spool.recover_orphans(d)

            self.assertFalse(empty_partial.exists())
            self.assertFalse(nonempty_partial.exists())
            self.assertTrue((d / "vehicle_positions-20261201T000002Z.jsonl.gz").exists())
            self.assertFalse(half_gz.exists())
            self.assertFalse(raw_with_gz.exists())
            self.assertTrue(done_gz.exists())


class UploadTests(unittest.TestCase):
    def test_destination_partitions_by_utc_date_and_hour(self) -> None:
        path = Path("vehicle_positions-20261201T140500Z.jsonl.gz")
        self.assertEqual(
            upload.destination(path),
            "vehicle_positions/dt=2026-12-01/hh=14/vehicle_positions-20261201T140500Z.jsonl.gz",
        )
        for bad in (
            "vehicle_positions-badname.jsonl.gz",
            "junk-vehicle_positions-20261201T140500Z.jsonl.gz",
        ):
            with self.assertRaises(ValueError):
                upload.destination(Path(bad))

    def test_sweep_skips_poison_pill_and_circuit_breaks_on_gcs_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            # Alphabetically: badname < 20261201T000001Z < 20261201T000002Z < 20261201T000003Z
            poison = d / "vehicle_positions-000bad.jsonl.gz"
            f1 = d / "vehicle_positions-20261201T000001Z.jsonl.gz"
            f2 = d / "vehicle_positions-20261201T000002Z.jsonl.gz"
            f3 = d / "vehicle_positions-20261201T000003Z.jsonl.gz"
            partial = d / "vehicle_positions-20261201T000004Z.jsonl.partial"
            for p in (poison, f1, f2, f3, partial):
                p.write_bytes(b"data")

            bucket = FakeBucket()
            bucket.fail_targets[upload.destination(f2)] = RuntimeError("503 unavailable")

            res = upload.sweep(bucket, d)
            self.assertEqual(res.skipped, 1)
            self.assertEqual(res.uploaded, 1)
            self.assertTrue(res.failed)
            self.assertEqual(res.remaining, 2)
            # f1 uploaded & deleted; f2 failed & retained; f3 never attempted (circuit breaker)
            self.assertFalse(f1.exists())
            self.assertTrue(f2.exists())
            self.assertTrue(f3.exists())
            self.assertTrue(partial.exists())
            self.assertNotIn(upload.destination(f3), bucket.blobs)

    def test_sweep_respects_stop_signal_mid_backlog(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            f1 = d / "vehicle_positions-20261201T000001Z.jsonl.gz"
            f2 = d / "vehicle_positions-20261201T000002Z.jsonl.gz"
            f1.write_bytes(b"a")
            f2.write_bytes(b"b")
            bucket = FakeBucket()

            calls = 0

            def should_stop() -> bool:
                nonlocal calls
                calls += 1
                return calls > 1

            res = upload.sweep(bucket, d, should_stop=should_stop)
            self.assertEqual(res.uploaded, 1)
            self.assertFalse(res.failed)
            self.assertEqual(res.remaining, 1)
            self.assertTrue(f2.exists())


class RoutesAndTimetableTests(unittest.TestCase):
    def test_routes_parsing_drift_and_invariants(self) -> None:
        archive = _make_zip(
            {"routes.txt": "\ufeffroute_id,route_short_name\n720-13196,720\n2-13196,2\n,\n"}
        )
        codes = routes.codes_from_timetable(archive)
        self.assertEqual(codes, ["2", "720"])
        self.assertEqual(routes.drift(["2", "720", "901"], ["2", "4"]), (["720", "901"], ["4"]))
        self.assertEqual(routes.drift(["2", "720"], ["2", "720"]), ([], []))
        self.assertIn("LACMTA/vehicle_positions/2,720", routes.feed_url("LACMTA", ["2", "720"]))
        self.assertEqual(len(routes.BUS_ROUTES), len(set(routes.BUS_ROUTES)))
        self.assertEqual(len(routes.RAIL_ROUTES), len(set(routes.RAIL_ROUTES)))
        self.assertTrue(routes.EVENT_ONLY.issubset(set(routes.BUS_ROUTES)))
        self.assertEqual(set(routes.SWIFTLY_AGENCIES), set(routes.FEEDS))
        self.assertIn("/lametro/", routes.swiftly_url("LACMTA"))
        self.assertIn("/lametro-rail/", routes.swiftly_url("LACMTA_Rail"))

    def test_clean_etag_and_latest_saved_metadata_isolation(self) -> None:
        self.assertEqual(timetable.clean_etag('W/"abc123"'), "abc123")
        self.assertEqual(timetable.clean_etag(None), "")
        now = datetime.now(UTC)
        bucket = FakeBucket(
            [
                FakeBlob(
                    "gtfs/gtfs_bus-2026-12-01-old.zip",
                    now - timedelta(hours=2),
                    {"source_etag": "old"},
                ),
                FakeBlob(
                    "gtfs/gtfs_bus-2026-12-01-new.zip",
                    now - timedelta(hours=1),
                    {"source_etag": "new"},
                ),
                FakeBlob("gtfs/gtfs_rail-2026-12-01-rail.zip", now, {"source_etag": "rail"}),
            ]
        )
        self.assertEqual(
            timetable.latest_saved_metadata(bucket, "gtfs_bus").get("source_etag"), "new"
        )
        self.assertEqual(
            timetable.latest_saved_metadata(bucket, "gtfs_rail").get("source_etag"), "rail"
        )

    def test_snapshot_304_skips_upload_and_preserves_unresolved_drift(self) -> None:
        bucket = FakeBucket(
            [
                FakeBlob(
                    "gtfs/gtfs_rail-2026-12-01-aaa.zip",
                    metadata={"source_etag": "etag123", "route_codes": "801,802"},
                )
            ]
        )
        resp = MagicMock(status_code=304, headers={})
        with patch.object(timetable, "_get_with_retry", return_value=resp) as get_mock:
            self.assertFalse(
                timetable.snapshot(bucket, "gtfs_rail", "https://example/rail.zip", ["801", "802"])
            )
            self.assertTrue(
                timetable.snapshot(bucket, "gtfs_rail", "https://example/rail.zip", ["801"])
            )
        self.assertEqual(bucket.blobs, {})
        self.assertEqual(get_mock.call_args.kwargs["headers"], {"If-None-Match": '"etag123"'})

    def test_snapshot_304_does_not_repeat_the_alarm_for_a_line_that_left(self) -> None:
        bucket = FakeBucket(
            [
                FakeBlob(
                    "gtfs/gtfs_bus-2026-12-13-aaa.zip",
                    metadata={"source_etag": "etag123", "route_codes": "2,4"},
                )
            ]
        )
        resp = MagicMock(status_code=304, headers={})
        with patch.object(timetable, "_get_with_retry", return_value=resp):
            self.assertFalse(
                timetable.snapshot(bucket, "gtfs_bus", "https://example/bus.zip", ["2", "4", "9"])
            )

    def test_snapshot_uploads_and_detects_drift_and_dedups_by_sha256(self) -> None:
        archive = _make_zip({"routes.txt": "route_id\n801-1\n802-1\n"})
        resp = MagicMock(status_code=200, headers={}, content=archive)
        resp.raise_for_status = MagicMock()
        bucket = FakeBucket()

        with patch.object(timetable, "_get_with_retry", return_value=resp):
            drifted = timetable.snapshot(bucket, "gtfs_rail", "https://example/rail.zip", ["801"])
        self.assertTrue(drifted)
        self.assertEqual(len(bucket.blobs), 1)
        saved = next(iter(bucket.blobs.values()))
        self.assertTrue(saved.metadata and saved.metadata["source_sha256"])

        # Second run with no ETag and identical SHA-256 skips upload, while still
        # flagging drift until routes.py catches up.
        bucket2 = FakeBucket([saved])
        with patch.object(timetable, "_get_with_retry", return_value=resp):
            self.assertTrue(
                timetable.snapshot(bucket2, "gtfs_rail", "https://example/rail.zip", ["801"])
            )
            self.assertFalse(
                timetable.snapshot(bucket2, "gtfs_rail", "https://example/rail.zip", ["801", "802"])
            )
        self.assertEqual(bucket2.blobs, {})

    def test_snapshot_rejects_corrupt_or_empty_zip(self) -> None:
        for bad_content, exc_type in (
            (b"not a zip", zipfile.BadZipFile),
            (_make_zip({"routes.txt": "route_id\n"}), ValueError),
        ):
            resp = MagicMock(status_code=200, headers={}, content=bad_content)
            resp.raise_for_status = MagicMock()
            bucket = FakeBucket()
            with patch.object(timetable, "_get_with_retry", return_value=resp):
                with self.assertRaises(exc_type):
                    timetable.snapshot(bucket, "gtfs_rail", "https://example/rail.zip", ["801"])
            self.assertEqual(bucket.blobs, {})

    def test_get_with_retry_retries_5xx_and_returns_4xx_immediately(self) -> None:
        r500 = MagicMock(status_code=503)
        r500.raise_for_status.side_effect = timetable.requests.HTTPError("503")
        r200 = MagicMock(status_code=200)
        with (
            patch.object(timetable.requests, "get", side_effect=[r500, r200]) as get_mock,
            patch.object(timetable.time, "sleep"),
        ):
            self.assertIs(timetable._get_with_retry("https://example/zip"), r200)
            self.assertEqual(get_mock.call_count, 2)
            r500.close.assert_called_once()

        r404 = MagicMock(status_code=404)
        with patch.object(timetable.requests, "get", return_value=r404) as get_mock:
            self.assertIs(timetable._get_with_retry("https://example/zip"), r404)
            self.assertEqual(get_mock.call_count, 1)

    def test_timetable_main_exit_codes_and_combined_failure_with_drift(self) -> None:
        for effects, expected_code, expected_text in (
            ([False, False], None, "timetables ok"),
            ([True, False], timetable.DRIFTED, "route drift detected: gtfs_bus"),
            (
                [True, RuntimeError("boom")],
                1,
                "timetable fetch failed: gtfs_rail; route drift detected: gtfs_bus",
            ),
        ):
            with (
                patch.object(timetable.log, "configure"),
                patch.object(timetable.storage, "Client"),
                patch.object(timetable, "snapshot", side_effect=effects),
                patch.object(timetable, "heartbeat") as hb,
            ):
                if expected_code is None:
                    timetable.main()
                    hb.assert_called_once_with(True, expected_text)
                else:
                    with self.assertRaises(SystemExit) as cm:
                        timetable.main()
                    self.assertEqual(cm.exception.code, expected_code)
                    hb.assert_called_once_with(False, expected_text)


def _report(vehicle: str, stamp: float, longitude: float, route: str = "720") -> str:
    return json.dumps(
        {
            "route_code": route,
            "vehicle": {
                "timestamp": str(int(stamp)),
                "vehicle": {"id": vehicle},
                "position": {"longitude": longitude, "latitude": 34.05},
                "trip": {"tripId": "t1", "directionId": 1},
            },
        }
    )


class LiveTests(unittest.TestCase):
    NOW = 1_798_280_000.0

    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)
        self.spool = spool.RotatingFile(self.dir, rotate_seconds=60)
        self.fleet = live.Fleet(self.dir)

    def seen(self, now: float = NOW) -> dict[int, float]:
        return {row[0]: row[3] for row in self.fleet.snapshot(now)}

    def test_row_layout_newest_report_wins_and_normalizes_ids(self) -> None:
        self.assertEqual(self.fleet.snapshot(self.NOW), [])
        # Int and string forms of the same vehicle id must collapse to one entry.
        self.spool.write("LACMTA", _report("5816", self.NOW - 10, -118.25))
        as_int = json.loads(_report("5816", self.NOW - 5, -118.26))
        as_int["vehicle"]["vehicle"]["id"] = 5816
        self.spool.write("LACMTA", json.dumps(as_int))
        self.spool.write("LACMTA", _report("5816", self.NOW - 20, -118.99))
        # Null or empty route_code / vehicle id are ignored rather than stringified to "None".
        for bad_route, bad_id in ((None, "5817"), ("", "5817"), ("720", None), ("720", "")):
            bad = json.loads(_report("5817", self.NOW - 5, -118.3))
            bad["route_code"] = bad_route
            bad["vehicle"]["vehicle"]["id"] = bad_id
            self.spool.write("LACMTA", json.dumps(bad))
        rows = self.fleet.snapshot(self.NOW)
        self.assertEqual(rows, [[1, "720", int(self.NOW - 5), -118.26, 34.05, 1, "t1"]])

    def test_a_vehicle_keeps_its_number_and_leaves_after_a_minute(self) -> None:
        self.spool.write("LACMTA", _report("b1", self.NOW, -118.1))
        self.spool.write("LACMTA", _report("b2", self.NOW - 50, -118.2))
        self.assertEqual(self.seen(), {1: -118.1, 2: -118.2})
        self.assertEqual(self.seen(self.NOW + 30), {1: -118.1})
        self.spool.write("LACMTA", _report("b2", self.NOW + 40, -118.3))
        self.assertEqual(self.seen(self.NOW + 40), {1: -118.1, 2: -118.3})

    def test_unusable_and_far_future_lines_are_passed_over(self) -> None:
        self.spool.write("LACMTA", '{"vehicle":{"timestamp":"soon"}}')
        self.spool.write("LACMTA", '{"vehicle":null}')
        self.spool.write("LACMTA", _report("b1", self.NOW + 600, -118.1))
        self.spool.write("LACMTA", _report("b2", self.NOW, -118.2))
        odd = json.loads(_report("b3", self.NOW, -118.3))
        odd["vehicle"]["trip"] = "t1"
        self.spool.write("LACMTA", json.dumps(odd))
        self.assertEqual(self.seen(), {1: -118.2})

    def test_a_half_written_line_is_read_once_it_is_whole(self) -> None:
        path = self.dir / f"{spool.PREFIX}-20261226T000000Z.jsonl.partial"
        line = f'{{"payload":{_report("b1", self.NOW, -118.1)}}}\n'
        path.write_text(line[:40])
        self.assertEqual(self.seen(), {})
        path.write_text(line)
        self.assertEqual(self.seen(), {1: -118.1})

    def test_reports_written_just_before_rotation_are_not_lost(self) -> None:
        for compressed in (False, True):
            with self.subTest(compressed=compressed):
                self.setUp()
                self.spool.write("LACMTA", _report("b1", self.NOW - 9, -118.1))
                self.assertEqual(self.seen(), {1: -118.1})
                self.spool.write("LACMTA", _report("b2", self.NOW - 1, -118.2))
                finished, _ = self.spool.close()
                assert finished is not None
                if compressed:
                    spool.compress(finished)
                self.spool.write("LACMTA", _report("b3", self.NOW, -118.3))
                self.assertEqual(self.seen(), {1: -118.1, 2: -118.2, 3: -118.3})

    def test_reading_leaves_the_spool_as_it_was(self) -> None:
        self.spool.write("LACMTA", _report("b1", self.NOW, -118.1))
        before = {path.name: path.read_bytes() for path in self.dir.iterdir()}
        self.fleet.snapshot(self.NOW)
        self.assertEqual({path.name: path.read_bytes() for path in self.dir.iterdir()}, before)

    def test_send_is_authorized_and_a_refusal_raises(self) -> None:
        session = MagicMock()
        session.put.return_value.status_code = 204
        rows = [[1, "720", 1, -118.1, 34.05, 1, "t1"]]
        with (
            patch.object(live, "LIVE_URL", "https://map.test"),
            patch.object(live, "LIVE_TOKEN", "secret"),
        ):
            live.send(session, rows)
            sent = session.put.call_args
            self.assertEqual(sent.args, ("https://map.test",))
            self.assertEqual(json.loads(gzip.decompress(sent.kwargs["data"])), rows)
            self.assertEqual(sent.kwargs["headers"]["Authorization"], "Bearer secret")
            self.assertFalse(sent.kwargs["allow_redirects"])
            for status in (200, 302, 401, 500):
                session.put.return_value.status_code = status
                with self.assertRaises(live.requests.HTTPError):
                    live.send(session, rows)

    def test_without_an_address_it_exits_quietly(self) -> None:
        with (
            patch.object(live, "LIVE_URL", ""),
            patch.object(live.log, "configure"),
            patch.object(live, "Fleet") as fleet,
        ):
            live.main()
            fleet.assert_not_called()

    def pings(
        self,
        sends: int,
        rows: list[list[object]],
        status: int = 204,
        ping_error: Exception | None = None,
        url: str = "https://hc.test/live",
    ) -> MagicMock:
        """Run the sender for this many sends on a clock that sleeping moves forward."""
        clock = [0.0]
        handlers: dict[int, Any] = {}
        sent = 0

        def send(*_: object) -> None:
            nonlocal sent
            sent += 1
            if sent == sends:
                handlers[live.signal.SIGTERM]()
            if status != 204:
                raise live.requests.HTTPError(str(status))

        with (
            patch.object(live, "LIVE_URL", "https://map.test"),
            patch.object(live, "LIVE_TOKEN", "secret"),
            patch.object(live, "HEARTBEAT_URL", url),
            patch.object(live.log, "configure"),
            patch.object(live.signal, "signal", side_effect=handlers.__setitem__),
            patch.object(live, "Fleet") as fleet,
            patch.object(live, "send", side_effect=send),
            patch.object(live, "time") as time,
            patch.object(live.requests, "post") as post,
        ):
            fleet.return_value.snapshot.return_value = rows
            time.monotonic.side_effect = lambda: clock[0]
            time.sleep.side_effect = lambda seconds: clock.__setitem__(0, clock[0] + seconds)
            post.return_value.raise_for_status.side_effect = ping_error
            live.main()
        # A sender that gave up early would also have pinged less.
        self.assertEqual(sent, sends)
        return post

    ROWS: list[list[object]] = [[1, "720", 1, -118.1, 34.05, 1, "t1"]]

    def test_heartbeat_once_every_five_minutes_while_vehicles_reach_the_map(self) -> None:
        # Sends are 10 seconds apart, so the 31st is the first one 300 seconds after the first.
        self.assertEqual(self.pings(30, self.ROWS).call_count, 1)
        post = self.pings(31, self.ROWS)
        self.assertEqual(post.call_count, 2)
        self.assertEqual(post.call_args.args, ("https://hc.test/live",))
        self.assertEqual(post.call_args.kwargs["data"], b"vehicles=1")

    def test_no_heartbeat_when_no_vehicles_reach_the_map_or_unconfigured(self) -> None:
        self.pings(31, []).assert_not_called()
        self.pings(5, self.ROWS, status=500).assert_not_called()
        self.pings(3, self.ROWS, url="").assert_not_called()

    def test_a_heartbeat_that_fails_does_not_stop_the_sender_and_retries(self) -> None:
        post = self.pings(3, self.ROWS, ping_error=live.requests.HTTPError("503"))
        # Because the failed ping does not advance pinged, each subsequent healthy send retries.
        self.assertEqual(post.call_count, 3)


class RecordErrorHandlingTests(unittest.TestCase):
    def test_spool_oserror_is_not_swallowed_as_network_error(self) -> None:
        class BrokenSpool:
            def write(self, agency: str, message: str | bytes) -> None:
                raise OSError(28, "No space left on device")

        class FakeSocket:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                return None

            async def recv(self) -> str:
                return '{"ok":1}'

        async def run() -> None:
            stopping = asyncio.Event()
            with patch.object(record.websockets, "connect", return_value=FakeSocket()):
                await asyncio.wait_for(
                    record.feed(
                        "LACMTA",
                        ["720"],
                        BrokenSpool(),  # type: ignore[arg-type]
                        stopping,
                        record.Seen(),
                        Counter(),
                    ),
                    timeout=5,
                )

        with self.assertRaises(record.SpoolWriteError):
            asyncio.run(run())

    def test_log_configure_formats_and_ignores_invalid_level(self) -> None:
        root = logging.getLogger("howlate_collector")
        saved_handlers, saved_level, saved_propagate = (
            list(root.handlers),
            root.level,
            root.propagate,
        )
        try:
            with patch.dict(
                os.environ,
                {"HOWLATE_LOG_FORMAT": "json", "HOWLATE_LOG_LEVEL": "getLogger"},
                clear=False,
            ):
                configured = log.configure("upload")
                self.assertEqual(root.level, logging.INFO)
                formatter = root.handlers[0].formatter
                assert formatter is not None
                rec = configured.makeRecord(
                    "howlate_collector.upload", logging.INFO, "", 0, "ok", (), None
                )
                parsed = json.loads(formatter.format(rec))
                self.assertEqual(
                    (parsed["service"], parsed["level"], parsed["msg"]), ("upload", "INFO", "ok")
                )
        finally:
            root.handlers = saved_handlers
            root.setLevel(saved_level)
            root.propagate = saved_propagate

    def test_all_collector_loggers_sit_under_howlate_collector_namespace(self) -> None:
        # When run via `python -m howlate_collector.record`, __name__ is "__main__",
        # so module loggers must name howlate_collector.* explicitly to reach log.configure().
        for mod in (record, upload, timetable, spool, live):
            self.assertTrue(
                mod.logger.name.startswith("howlate_collector."),
                f"{mod} logger {mod.logger.name!r} would miss log.configure()",
            )


if __name__ == "__main__":
    suite = unittest.defaultTestLoader.loadTestsFromModule(sys.modules[__name__])
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
