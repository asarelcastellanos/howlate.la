"""Tests for the two rules that keep the recorder honest about being alive.

Run with:  .venv/bin/python collector/tests/test_record.py

These run against a real websocket server on localhost rather than a mock,
because the failure being tested is one that every mock would have passed. On 21
August 2026 Metro served a socket that was open, answered every keepalive ping,
and delivered nothing for sixteen hours. Nothing was broken in any way a fake
connection object could express: the bug was that the recorder believed a
connection instead of watching for data. So the server here is the real thing,
behaving exactly as Metro's did.

The clocks are shortened from minutes to seconds. The quantity being tested is
"does it give up on a quiet socket", not how long it waits first.
"""

import asyncio
import json
import shutil
import sys
import tempfile
import threading
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import websockets
from websockets.asyncio.server import serve

from howlate_collector import record, routes
from howlate_collector.spool import RotatingFile

MESSAGE = '{"vehicle":{"trip":{"tripId":"1"}}}'


class Server:
    """A stand-in for Metro, which can be told to stop talking.

    `connections` is the count that matters: reconnecting is the only externally
    visible thing the recorder does when it decides a socket is dead.
    """

    def __init__(self, *, burst: int, then_silent: bool):
        self.burst = burst
        self.then_silent = then_silent
        self.connections = 0
        self._server = None

    async def handle(self, socket):
        self.connections += 1
        try:
            for _ in range(self.burst):
                await socket.send(MESSAGE)
                await asyncio.sleep(0.05)

            if self.then_silent:
                # Open, healthy, and saying nothing. The library answers pings
                # underneath this, which is precisely why the recorder cannot
                # rely on the library to notice.
                #
                # Waiting on the close rather than on a future that never
                # resolves: this handler has to end when the recorder gives up,
                # or the server cannot be shut down at the end of the test.
                await socket.wait_closed()
            else:
                while True:
                    await socket.send(MESSAGE)
                    await asyncio.sleep(0.05)
        except websockets.ConnectionClosed:
            pass

    async def __aenter__(self):
        self._server = await serve(self.handle, "127.0.0.1", 0)
        self.port = self._server.sockets[0].getsockname()[1]
        return self

    async def __aexit__(self, *_):
        self._server.close()
        await self._server.wait_closed()


async def run_feed(
    server: Server, seconds: float, spool: RotatingFile, delivered: dict[str, float] | None = None
) -> None:
    """Point the recorder at the local server and let it run for a while.

    Without `delivered`, Swiftly has never delivered, so the websocket is written.
    """
    original = routes.feed_url
    routes.feed_url = lambda agency, codes: f"ws://127.0.0.1:{server.port}"
    stopping = asyncio.Event()
    delivered = delivered or {"LACMTA": float("-inf")}
    task = asyncio.create_task(record.feed("LACMTA", [], spool, stopping, delivered))
    try:
        await asyncio.sleep(seconds)
    finally:
        stopping.set()
        await asyncio.wait_for(task, timeout=5)
        routes.feed_url = original


async def test_silent_socket_is_replaced(spool: RotatingFile) -> None:
    """The 21 August failure: connected, then nothing. It must not be tolerated."""
    async with Server(burst=3, then_silent=True) as server:
        await run_feed(server, seconds=5, spool=spool)

    # STALE_SECONDS is 1s here, so five seconds is room for several reconnects.
    # One connection means the recorder sat on a dead socket, which is the bug.
    assert server.connections >= 3, (
        f"expected repeated reconnects to a silent server, got {server.connections} connection(s)"
    )


async def test_delivering_socket_is_left_alone(spool: RotatingFile) -> None:
    """The false positive that would matter more than the bug.

    A watchdog that reconnects a working feed drops messages every time it
    fires. Metro's quietest measured five minutes still held 135 rail messages,
    so a feed that is delivering at all must be left completely alone.
    """
    async with Server(burst=0, then_silent=False) as server:
        await run_feed(server, seconds=5, spool=spool)

    assert server.connections == 1, (
        f"a feed delivering steadily was reconnected {server.connections} times"
    )


async def test_total_silence_raises_the_alarm() -> None:
    """Nothing arriving from either feed has to reach the outside world.

    The spool opens a file on the first message, so total silence produces no
    file, nothing falls due, and the rotator's ordinary path never runs. This is
    the case that ran for sixteen hours without a word.
    """
    pings = []
    original = record.heartbeat

    async def capture(suffix: str = "", body: str = "") -> None:
        pings.append(suffix)

    record.heartbeat = capture
    stopping = asyncio.Event()
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=1)
        task = asyncio.create_task(record.rotator(spool, stopping))
        await asyncio.sleep(5)
        stopping.set()
        await asyncio.wait_for(task, timeout=5)
    finally:
        record.heartbeat = original
        shutil.rmtree(directory, ignore_errors=True)

    assert pings.count("/fail") >= 2, (
        f"expected a repeating alarm during total silence, got {pings}"
    )


async def test_alarm_stays_quiet_while_data_flows() -> None:
    """The same alarm must never fire while files are being written."""
    pings = []
    original = record.heartbeat

    async def capture(suffix: str = "", body: str = "") -> None:
        pings.append(suffix)

    record.heartbeat = capture
    stopping = asyncio.Event()
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=1)

        async def write_steadily():
            while not stopping.is_set():
                spool.write("LACMTA", MESSAGE)
                spool.write("LACMTA_Rail", MESSAGE)
                await asyncio.sleep(0.05)

        writer = asyncio.create_task(write_steadily())
        task = asyncio.create_task(record.rotator(spool, stopping))
        await asyncio.sleep(5)
        stopping.set()
        await asyncio.wait_for(task, timeout=5)
        await asyncio.wait_for(writer, timeout=5)
    finally:
        record.heartbeat = original
        shutil.rmtree(directory, ignore_errors=True)

    assert "/fail" not in pings, f"alarmed while data was flowing: {pings}"
    assert pings.count("") >= 2, f"expected ordinary heartbeats, got {pings}"


def swiftly_body(timestamp: int) -> bytes:
    """What Swiftly answers with: the whole fleet in one body.

    The first vehicle is on a trip. The second is parked with no trip, and must
    not reach the archive. The third is on a trip that names no route.
    """
    return json.dumps(
        {
            "header": {"gtfsRealtimeVersion": "2.0"},
            "entity": [
                {
                    "id": "5816",
                    "vehicle": {
                        "trip": {"tripId": "1", "routeId": "108-13207"},
                        "timestamp": str(timestamp),
                        "vehicle": {"id": "5816"},
                    },
                },
                {"id": "5900", "vehicle": {"vehicle": {"id": "5900"}}},
                {
                    "id": "6001",
                    "vehicle": {
                        "trip": {"tripId": "2"},
                        "timestamp": str(timestamp),
                        "vehicle": {"id": "6001"},
                    },
                },
            ],
        }
    ).encode()


class Swiftly:
    """A stand-in for Swiftly, counting the polls it receives.

    `reporting` decides whether the fleet reports between polls. When it does
    not, every poll returns the same body, as Swiftly does between rebuilds.
    """

    def __init__(self, *, status: int = 200, reporting: bool = False):
        self.polls = 0
        self.keys = set()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                outer.polls += 1
                outer.keys.add(self.headers.get("Authorization"))
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(swiftly_body(outer.polls if reporting else 0))

            def log_message(self, *_):
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self._server.server_address[1]}"

    def __enter__(self):
        threading.Thread(target=self._server.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *_):
        self._server.shutdown()
        self._server.server_close()


async def run_swiftly(server: Swiftly, seconds: float, agencies=("LACMTA",)) -> list[dict]:
    """Run the Swiftly tasks against the local server and return what they recorded."""
    original = routes.swiftly_url
    routes.swiftly_url = lambda agency: server.url
    stopping = asyncio.Event()
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=3600)
        budget = record.SwiftlyBudget()
        delivered = dict.fromkeys(agencies, float("-inf"))
        tasks = [
            asyncio.create_task(record.swiftly(agency, spool, stopping, delivered, budget))
            for agency in agencies
        ]
        await asyncio.sleep(seconds)
        stopping.set()
        await asyncio.wait_for(asyncio.gather(*tasks), timeout=5)
        finished, _ = spool.close()
        return [json.loads(line) for line in finished.read_text().splitlines()] if finished else []
    finally:
        routes.swiftly_url = original
        shutil.rmtree(directory, ignore_errors=True)


async def test_swiftly_is_recorded_whatever_the_websocket_does() -> None:
    """23 December 2026: Metro's websocket sent nothing for a day while Swiftly kept serving."""
    with Swiftly() as server:
        lines = await run_swiftly(server, seconds=1.5)

    assert server.polls >= 2, f"expected repeated polls, got {server.polls}"
    assert server.keys == {"test-key"}, f"key not sent as the Authorization header: {server.keys}"
    assert lines, "nothing recorded from Swiftly"
    assert all(line["source"] == "swiftly" for line in lines), "lines not marked as Swiftly's"
    by_vehicle = {line["payload"]["id"]: line["payload"] for line in lines}
    assert set(by_vehicle) == {"5816", "6001"}, "expected only the vehicles on a trip"
    assert by_vehicle["5816"]["vehicle"]["trip"]["tripId"] == "1"
    assert by_vehicle["5816"]["route_code"] == "108", "route_code not derived as Metro derives it"
    assert "route_code" not in by_vehicle["6001"], "invented a route_code for a trip with no route"


async def test_websocket_is_recorded_only_while_swiftly_is_silent() -> None:
    """Both carry the same reports, so writing both would double the archive."""
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=3600)

        # A time still ahead of the clock stands for Swiftly delivering throughout.
        delivering = {"LACMTA": record.time.monotonic() + 3600}
        async with Server(burst=0, then_silent=False) as server:
            await run_feed(server, seconds=1, spool=spool, delivered=delivering)
        finished, _ = spool.close()
        assert finished is None, "the websocket was written while Swiftly was delivering"

        async with Server(burst=0, then_silent=False) as server:
            await run_feed(server, seconds=1, spool=spool)
        _, counted = spool.close()
        assert counted["LACMTA"] > 0, "the websocket was not written while Swiftly was silent"
    finally:
        shutil.rmtree(directory, ignore_errors=True)


async def test_refusal_keeps_every_feed_away() -> None:
    """A 429 means Swiftly has counted too many, so neither feed may ask again yet."""
    pings = []
    original = record.heartbeat

    async def capture(suffix: str = "", body: str = "") -> None:
        pings.append(suffix)

    record.heartbeat = capture
    try:
        with Swiftly(status=429) as server:
            lines = await run_swiftly(server, seconds=1.5, agencies=("LACMTA", "LACMTA_Rail"))
    finally:
        record.heartbeat = original

    # Both feeds can have their first request in flight before either is refused.
    assert server.polls <= 2, f"kept asking after a refusal: {server.polls} polls"
    assert pings == ["/fail"], f"expected one alarm for one refusal, got {pings}"
    assert lines == []


async def test_unchanged_fleet_is_looked_at_again_sooner() -> None:
    """A poll that lands just ahead of the bus batch must not wait a whole interval."""
    interval, recheck = record.SWIFTLY_POLL_SECONDS, record.SWIFTLY_RECHECK_SECONDS
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(interval, 1.0)
    record.SWIFTLY_RECHECK_SECONDS = {"LACMTA": 0.1}
    try:
        with Swiftly() as unchanged:
            await run_swiftly(unchanged, seconds=2.5)
        with Swiftly(reporting=True) as reporting:
            await run_swiftly(reporting, seconds=2.5)
    finally:
        record.SWIFTLY_POLL_SECONDS, record.SWIFTLY_RECHECK_SECONDS = interval, recheck

    assert unchanged.polls >= 5, f"an unchanged fleet was polled only {unchanged.polls} times"
    assert reporting.polls <= 3, f"a reporting fleet was rechecked: {reporting.polls} polls"


def test_budget_holds_requests_to_the_window() -> None:
    """The count Swiftly keeps is per 15 minutes, so the 177th request waits for the first to age out."""
    budget = record.SwiftlyBudget()
    for second in range(record.SWIFTLY_BUDGET):
        assert budget.wait(second) == 0, f"request {second + 1} was held back"
        budget.sent(second)

    now = record.SWIFTLY_BUDGET
    assert budget.wait(now) == record.SWIFTLY_WINDOW_SECONDS - now
    assert budget.wait(record.SWIFTLY_WINDOW_SECONDS) == 0


def test_intervals_fit_the_budget(intervals: dict[str, float]) -> None:
    """Polls that ask for more than the budget run late.

    Ten are left over: the rechecks measured at 8 per window, and they stop
    while fewer than two requests of room remain.
    """
    planned = sum(record.SWIFTLY_WINDOW_SECONDS / seconds for seconds in intervals.values())
    assert planned <= record.SWIFTLY_BUDGET - 10, (
        f"the intervals ask for {planned:.0f} of {record.SWIFTLY_BUDGET} requests per window"
    )


def test_refusal_backs_off_and_recovers() -> None:
    """One refusal is a minute away and a slow window. A second inside it doubles the stay."""
    budget = record.SwiftlyBudget()
    assert budget.refused(1000) == 60
    assert budget.wait(1000) == 60
    assert budget.refused(1001) == 0, "the other feed's refusal counted as a second one"
    assert budget.wait(1060) == 0
    assert budget.slowed(1060 + 899)
    assert not budget.slowed(1060 + 900)

    assert budget.refused(1100) == 120
    assert budget.refused(1100 + 120 + 900) == 60, "a clean window did not reset the stay"


def test_stalled_feeds_still_names_one_quiet_feed() -> None:
    """The older check, which catches one feed dying while the other carries on."""
    silent = Counter()
    agencies = ["LACMTA", "LACMTA_Rail"]
    counted = Counter({"LACMTA": 50_000})

    for _ in range(record.SILENT_FILES - 1):
        assert record.stalled_feeds(silent, counted, agencies) == []
    assert record.stalled_feeds(silent, counted, agencies) == ["LACMTA_Rail"]

    # And a single message clears it, so a reconnection is not an outage.
    assert record.stalled_feeds(silent, Counter({"LACMTA": 1, "LACMTA_Rail": 1}), agencies) == []


async def main() -> int:
    # Minutes in production, seconds here. Restored in finally.
    orig_check, orig_stale, orig_alarm = (
        record.CHECK_SECONDS,
        record.STALE_SECONDS,
        record.ALARM_SECONDS,
    )
    record.CHECK_SECONDS = 0.1
    record.STALE_SECONDS = 1
    record.ALARM_SECONDS = 2
    orig_key, orig_poll, orig_recheck = (
        record.SWIFTLY_API_KEY,
        record.SWIFTLY_POLL_SECONDS,
        record.SWIFTLY_RECHECK_SECONDS,
    )
    record.SWIFTLY_API_KEY = "test-key"
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(orig_poll, 0.2)
    # Off except in the test of it, so the other tests count ordinary polls.
    record.SWIFTLY_RECHECK_SECONDS = {}

    directory = Path(tempfile.mkdtemp())
    spool = RotatingFile(directory, rotate_seconds=3600)

    tests = [
        ("a silent socket is replaced", test_silent_socket_is_replaced(spool)),
        ("a delivering socket is left alone", test_delivering_socket_is_left_alone(spool)),
        ("total silence raises the alarm", test_total_silence_raises_the_alarm()),
        ("no alarm while data flows", test_alarm_stays_quiet_while_data_flows()),
        (
            "Swiftly is recorded whatever the websocket does",
            test_swiftly_is_recorded_whatever_the_websocket_does(),
        ),
        (
            "the websocket is recorded only while Swiftly is silent",
            test_websocket_is_recorded_only_while_swiftly_is_silent(),
        ),
        ("a refusal keeps every feed away", test_refusal_keeps_every_feed_away()),
        (
            "an unchanged fleet is looked at again sooner",
            test_unchanged_fleet_is_looked_at_again_sooner(),
        ),
    ]
    checks = [
        ("one quiet feed is still named", test_stalled_feeds_still_names_one_quiet_feed),
        ("the budget holds requests to the window", test_budget_holds_requests_to_the_window),
        ("the intervals fit the budget", lambda: test_intervals_fit_the_budget(orig_poll)),
        ("a refusal backs off and recovers", test_refusal_backs_off_and_recovers),
    ]

    failures = 0
    try:
        for name, coroutine in tests:
            try:
                # Bounded, because the thing being tested is a recorder that once
                # waited sixteen hours for a message. A test of that must fail
                # rather than join it.
                await asyncio.wait_for(coroutine, timeout=20)
                print(f"  ok    {name}")
            except AssertionError as error:
                failures += 1
                print(f"  FAIL  {name}\n          {error}")
            except TimeoutError:
                failures += 1
                print(f"  FAIL  {name}\n          hung, gave up after 20s")

        for name, check in checks:
            try:
                check()
                print(f"  ok    {name}")
            except AssertionError as error:
                failures += 1
                print(f"  FAIL  {name}\n          {error}")
    finally:
        spool.close()
        record.CHECK_SECONDS = orig_check
        record.STALE_SECONDS = orig_stale
        record.ALARM_SECONDS = orig_alarm
        record.SWIFTLY_API_KEY = orig_key
        record.SWIFTLY_POLL_SECONDS = orig_poll
        record.SWIFTLY_RECHECK_SECONDS = orig_recheck
        shutil.rmtree(directory, ignore_errors=True)

    total = len(tests) + len(checks)
    print(f"\n{total - failures}/{total} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
