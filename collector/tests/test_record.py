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
import math
import shutil
import sys
import tempfile
import threading
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

import websockets
from websockets.asyncio.server import serve

from howlate_collector import record, routes
from howlate_collector.spool import RotatingFile

# Names no vehicle, so the recorder cannot tell one of these from another.
MESSAGE = '{"vehicle":{"trip":{"tripId":"1"}}}'


def websocket_report(vehicle: str, stamp: int) -> str:
    """One report as Metro's websocket sends it."""
    return json.dumps(
        {
            "id": vehicle,
            "vehicle": {
                "trip": {"tripId": "1"},
                "timestamp": str(stamp),
                "vehicle": {"id": vehicle},
            },
        }
    )


class Server:
    """A stand-in for Metro, which can be told to stop talking.

    `connections` is the count that matters: reconnecting is the only externally
    visible thing the recorder does when it decides a socket is dead.

    `reports` is the seconds between reports. With it, vehicles 5816 and 7000
    report in turn, counting up from 1, and each report is sent twice with the
    one before it repeated in between, as Metro repeats them. Without it, the
    same MESSAGE is sent over and over.

    `opening` is sent first on every connection, as it is given.
    """

    def __init__(
        self,
        *,
        burst: int,
        then_silent: bool = False,
        closes: bool = False,
        reports: float = 0,
        opening: tuple[str | bytes, ...] = (),
    ):
        self.opening = opening
        self.burst = burst
        self.then_silent = then_silent
        self.closes = closes
        self.reports = reports
        self.connections = 0
        self._server = None

    async def handle(self, socket):
        self.connections += 1
        try:
            for message in self.opening:
                await socket.send(message)

            for _ in range(self.burst):
                await socket.send(MESSAGE)
                await asyncio.sleep(0.05)

            if self.closes:
                return

            if self.then_silent:
                # Open, healthy, and saying nothing. The library answers pings
                # underneath this, which is precisely why the recorder cannot
                # rely on the library to notice.
                #
                # Waiting on the close rather than on a future that never
                # resolves: this handler has to end when the recorder gives up,
                # or the server cannot be shut down at the end of the test.
                await socket.wait_closed()
            elif self.reports:
                stamp = 0
                while True:
                    stamp += 1
                    for sent in (stamp, max(stamp - 1, 1), stamp):
                        for vehicle in ("5816", "7000"):
                            await socket.send(websocket_report(vehicle, sent))
                    await asyncio.sleep(self.reports)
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


def recorded(spool: RotatingFile) -> list[dict]:
    """Close the spool's file and return the lines it held."""
    finished, _ = spool.close()
    return [json.loads(line) for line in finished.read_text().splitlines()] if finished else []


async def run_feed(server: Server, seconds: float, spool: RotatingFile) -> None:
    """Point the recorder at the local server and let it run for a while."""
    original = routes.feed_url
    routes.feed_url = lambda agency, codes: f"ws://127.0.0.1:{server.port}"
    stopping = asyncio.Event()
    task = asyncio.create_task(record.feed("LACMTA", [], spool, stopping, record.Seen(), Counter()))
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


async def test_socket_closed_at_once_is_retried_more_slowly(spool: RotatingFile) -> None:
    """A server that accepts a connection and closes it has not started working.

    Metro did exactly that from 24 December 2026. A connection that delivers
    before it closes is another matter, and is still replaced within a second.
    """
    async with Server(burst=0, closes=True) as closing:
        await run_feed(closing, seconds=8, spool=spool)
    async with Server(burst=1, closes=True) as delivering:
        await run_feed(delivering, seconds=4.5, spool=spool)

    # Waits of 1s, 2s and 4s put the fourth connection before 8s and the fifth
    # after it. A wait of 1s every time is seven connections or more.
    assert closing.connections <= 5, (
        f"a server closing every connection was asked {closing.connections} times in 8s"
    )
    # A wait of 1s every time is four connections in 4.5s. Waits that kept
    # growing would be three.
    assert delivering.connections >= 4, (
        f"a feed that delivers and drops was reconnected only {delivering.connections} times"
    )


async def run_feed_alone(server: Server, seconds: float) -> list[dict]:
    """Run one websocket task into a spool of its own and return what was recorded."""
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=3600)
        await run_feed(server, seconds, spool)
        return recorded(spool)
    finally:
        shutil.rmtree(directory, ignore_errors=True)


async def test_message_no_line_can_hold_is_passed_over() -> None:
    """A message the archive cannot hold costs neither the connection nor the next report.

    The third is a report in an encoding the archive does not write. Counted
    as written, it would keep the same report out when it came readable.
    """
    report = websocket_report("9000", 1)
    opening = (
        "<html>\n502 Bad Gateway\n</html>",
        b"\xff\xfe\x00\x01",
        report.encode("utf-16"),
        report,
    )
    async with Server(burst=0, opening=opening, reports=0.1) as server:
        lines = await run_feed_alone(server, seconds=2)

    assert server.connections == 1, (
        f"a message no line can hold cost the connection: {server.connections} connections"
    )
    assert stamps_of(lines, "9000") == ["1"], (
        f"expected the readable report once, got {stamps_of(lines, '9000')}"
    )
    assert len(stamps_of(lines, "7000")) >= 5, "the reports after it were not recorded"


async def test_vehicles_with_no_name_are_not_taken_for_each_other() -> None:
    """Two vehicles with an empty id and the same timestamp are still two reports."""
    opening = tuple(
        json.dumps({"id": named, "vehicle": {"trip": {"tripId": trip}, "timestamp": "100"}})
        for trip, named in (("1", ""), ("2", ""), ("3", None), ("4", None))
    )
    async with Server(burst=0, opening=opening, then_silent=True) as server:
        lines = await run_feed_alone(server, seconds=0.5)

    trips = sorted(line["payload"]["vehicle"]["trip"]["tripId"] for line in lines)
    assert trips == ["1", "2", "3", "4"], f"a report with no vehicle named was dropped: {trips}"


async def test_total_silence_raises_the_alarm() -> None:
    """Nothing arriving from either feed has to reach the outside world.

    The spool opens a file on the first message, so total silence produces no
    file, nothing falls due, and the rotator's ordinary path never runs. This is
    the case that ran for sixteen hours without a word.
    """
    pings = await run_rotator((5, ()))

    assert pings.sent.count("/fail") >= 2, (
        f"expected a repeating alarm during total silence, got {pings.sent}"
    )


async def test_alarm_stays_quiet_while_data_flows() -> None:
    """The same alarm must never fire while files are being written."""
    pings = await run_rotator((3, SOURCES))

    assert "/fail" not in pings.sent, f"alarmed while data was flowing: {pings.sent}"
    assert pings.sent.count("") >= 2, f"expected ordinary heartbeats, got {pings.sent}"
    assert set(pings.bodies) == {""}, f"named a source that was delivering: {pings.bodies}"


async def test_one_quiet_source_is_reported_once() -> None:
    """A source that stops while the other still records its feed raises the alarm once.

    Raised with every file, it would hold the watcher down for as long as the
    source stayed away, and the other source failing then would raise nothing.
    Once is once for each time it stops: back and then away again is a new alarm.
    """
    quiet = "LACMTA_Rail websocket"
    others = tuple(source for source in SOURCES if source != quiet)
    pings = await run_rotator((3, others), (2, SOURCES), (3.5, others))

    alarms = [file for file, sent in enumerate(pings.sent) if sent == "/fail"]
    assert len(alarms) == 2, f"expected one alarm each time the source stopped: {pings.sent}"
    alarm, again = alarms
    assert pings.bodies[alarm] == f"stalled ({record.SILENT_FILES} files): {quiet}", (
        f"the alarm did not name the source that stopped: {pings.bodies[alarm]}"
    )
    assert alarm == record.SILENT_FILES - 1, f"alarmed after {alarm + 1} files"
    assert pings.bodies[alarm + 1] == f"still nothing new from {quiet}", (
        f"the heartbeat after the alarm did not say the source was still away: {pings.bodies}"
    )
    assert "" in pings.bodies[alarm + 1 : again], (
        f"a source delivering again was still named: {pings.bodies}"
    )
    assert pings.bodies[again] == pings.bodies[alarm], (
        f"the second alarm did not name the source: {pings.bodies[again]}"
    )


async def test_alarm_the_watcher_did_not_get_is_raised_again() -> None:
    """A source's alarm is sent once, so the once has to be one that arrived."""
    quiet = "LACMTA_Rail websocket"
    others = tuple(source for source in SOURCES if source != quiet)
    pings = await run_rotator((4.5, others), lost=1)

    first = record.SILENT_FILES - 1
    assert len(pings.sent) >= first + 3, f"too few files to tell: {pings.sent}"
    assert pings.sent[first : first + 2] == ["/fail", "/fail"], (
        f"an alarm that did not arrive was not sent again: {pings.sent}"
    )
    assert pings.sent.count("/fail") == 2, f"an alarm that arrived was sent again: {pings.sent}"
    assert pings.bodies[first + 2] == f"still nothing new from {quiet}", (
        f"the heartbeat after the alarm did not say the source was still away: {pings.bodies}"
    )


async def test_feed_stopping_after_one_of_its_sources_raises_the_alarm_again() -> None:
    """The alarm for a source must not use up the one for the feed it belongs to."""
    without_websocket = tuple(source for source in SOURCES if source != "LACMTA_Rail websocket")
    bus = tuple(source for source in SOURCES if source.startswith("LACMTA "))
    pings = await run_rotator((3, without_websocket), (4, bus))

    assert pings.sent[-2:] == ["/fail", "/fail"], (
        f"a feed with nothing written was not reported with every file: {pings.sent}"
    )
    assert pings.bodies[-1] == (
        f"stalled ({record.SILENT_FILES} files): "
        "LACMTA_Rail, LACMTA_Rail websocket, LACMTA_Rail Swiftly"
    ), f"the alarm did not name the feed and both its sources: {pings.bodies[-1]}"


ON_A_TRIP = ["5816", "6001", "6002"]


def swiftly_body(timestamp: int, reporting: int = 3, answer: int = 0) -> bytes:
    """What Swiftly answers with: the whole fleet in one body.

    The first vehicle is on a trip. The second is parked with no trip and the
    last has nothing at all, and neither may reach the archive. The third and
    fourth are on trips that name no route, one by leaving the field out and one
    by sending null. Only the first `reporting` of the three on a trip carry
    `timestamp`; the rest stay at zero. The last two are on trips and have no id,
    one by an empty entity id and one by a null vehicle id. Neither may reach the
    archive, and neither may cost the poll its other vehicles.

    `answer` goes into the first vehicle's bearing and its entity id, so one
    answer can differ from the last in both without any vehicle having reported.
    """
    stamps = [str(timestamp if place < reporting else 0) for place in range(3)]
    return json.dumps(
        {
            "header": {"gtfsRealtimeVersion": "2.0"},
            "entity": [
                {
                    "id": f"{answer}-5816",
                    "vehicle": {
                        "trip": {"tripId": "1", "routeId": "108-13207"},
                        "position": {"bearing": answer},
                        "timestamp": stamps[0],
                        "vehicle": {"id": "5816"},
                    },
                },
                {"id": "5900", "vehicle": {"vehicle": {"id": "5900"}}},
                {
                    "id": "6001",
                    "vehicle": {
                        "trip": {"tripId": "2"},
                        "timestamp": stamps[1],
                        "vehicle": {"id": "6001"},
                    },
                },
                {
                    "id": "6002",
                    "vehicle": {
                        "trip": {"tripId": "3", "routeId": None},
                        "timestamp": stamps[2],
                        "vehicle": {"id": "6002"},
                    },
                },
                {"id": "6100", "vehicle": None},
                {"id": "", "vehicle": {"trip": {"tripId": "4"}, "timestamp": stamps[0]}},
                {
                    "vehicle": {
                        "trip": {"tripId": "5"},
                        "timestamp": stamps[0],
                        "vehicle": {"id": None},
                    }
                },
            ],
        }
    ).encode()


class Swiftly:
    """A stand-in for Swiftly, counting the polls it receives for each feed.

    `script` is the timestamp each answer carries, repeated from the start when
    it runs out; None is an answer with no vehicles in it. The default is a
    fleet that never reports. Without a script, `reporting` vehicles report
    between every pair of polls.

    Every answer differs from the one before in its text, whatever it reports.

    `first` is the statuses to answer the first requests with, before `status`.
    A 429 is cut off before its body is complete, and a 302 points back here.
    `delay` is how long a good answer takes.
    """

    def __init__(
        self,
        *,
        status: int = 200,
        first: tuple[int, ...] = (),
        script: tuple[int | None, ...] = (0,),
        reporting: int = 0,
        delay: float = 0,
    ):
        self.polls = 0
        self.asked: Counter[str] = Counter()
        self.keys = set()
        counting = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                with counting:
                    outer.polls += 1
                    poll = outer.polls
                    outer.asked[self.path.strip("/")] += 1
                    outer.keys.add(self.headers.get("Authorization"))
                answer = first[poll - 1] if poll <= len(first) else status
                if answer == 200:
                    time.sleep(delay)
                self.send_response(answer)
                self.send_header("Content-Type", "application/json")
                if answer == 429:
                    self.send_header("Content-Length", "50")
                    self.end_headers()
                    self.wfile.write(b'{"errorCode":429')
                    return
                if answer == 302:
                    self.send_header("Location", self.path)
                self.end_headers()
                stamp = poll if reporting else script[(poll - 1) % len(script)]
                if stamp is None:
                    self.wfile.write(b'{"entity": []}')
                else:
                    self.wfile.write(swiftly_body(stamp, reporting or 3, answer=poll))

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


def new_budget(started: float) -> record.SwiftlyBudget:
    """A budget with no refusal left behind by the test before."""
    record.SWIFTLY_REFUSED_FILE.unlink(missing_ok=True)
    return record.SwiftlyBudget(started)


def running_budget() -> record.SwiftlyBudget:
    """The budget of a recorder that has been running for longer than a window."""
    return new_budget(time.monotonic() - record.SWIFTLY_WINDOW_SECONDS)


async def run_swiftly(
    server: Swiftly,
    seconds: float,
    agencies: tuple[str, ...] = ("LACMTA",),
    websocket: Server | None = None,
    rotate_seconds: float = 3600,
    budget: record.SwiftlyBudget | None = None,
    fresh: Counter[str] | None = None,
) -> list[dict]:
    """Run the Swiftly tasks against the local server and return what was recorded.

    With `websocket`, each feed's websocket task runs beside its Swiftly task
    and shares what has been written, as it does in the recorder. Without `budget`,
    the recorder has been running for longer than a window. With a short
    `rotate_seconds` the rotator runs too, and the lines it has already closed
    are not returned. `fresh` is left holding what each source delivered.
    """
    originals = routes.swiftly_url, routes.feed_url
    routes.swiftly_url = lambda agency: f"{server.url}/{agency}"
    stopping = asyncio.Event()
    directory = Path(tempfile.mkdtemp())
    try:
        spool = RotatingFile(directory, rotate_seconds=rotate_seconds)
        budget = budget or running_budget()
        written = {agency: record.Seen() for agency in agencies}
        if fresh is None:
            fresh = Counter()
        tasks = [
            asyncio.create_task(
                record.swiftly(agency, spool, stopping, written[agency], fresh, budget)
            )
            for agency in agencies
        ]
        if websocket:
            routes.feed_url = lambda agency, codes: f"ws://127.0.0.1:{websocket.port}"
            tasks += [
                asyncio.create_task(
                    record.feed(agency, [], spool, stopping, written[agency], fresh)
                )
                for agency in agencies
            ]
        if rotate_seconds < 3600:
            tasks.append(asyncio.create_task(record.rotator(spool, stopping, fresh)))
        await asyncio.sleep(seconds)
        stopping.set()
        await asyncio.wait_for(asyncio.gather(*tasks), timeout=5)
        return recorded(spool)
    finally:
        routes.swiftly_url, routes.feed_url = originals
        shutil.rmtree(directory, ignore_errors=True)


class Pings:
    """Catches what the recorder would send to the monitoring service.

    The first `lost` alarms are caught and then reported as not having arrived.
    """

    def __init__(self, lost: int = 0) -> None:
        self.lost = lost

    def __enter__(self) -> Pings:
        self.original = record.heartbeat
        self.sent: list[str] = []
        self.bodies: list[str] = []

        async def capture(suffix: str = "", body: str = "") -> bool:
            self.sent.append(suffix)
            self.bodies.append(body)
            if suffix == "/fail" and self.lost:
                self.lost -= 1
                return False
            return True

        record.heartbeat = capture
        return self

    def __exit__(self, *_):
        record.heartbeat = self.original


SOURCES = ("LACMTA websocket", "LACMTA Swiftly", "LACMTA_Rail websocket", "LACMTA_Rail Swiftly")


async def run_rotator(*phases: tuple[float, tuple[str, ...]], lost: int = 0) -> Pings:
    """Run the rotator through one phase after another and return what it sent.

    A phase is how long it lasts and the sources that deliver throughout it. A
    feed is written to while either of its sources delivers. The first `lost`
    alarms do not arrive.
    """
    fresh: Counter[str] = Counter()
    stopping = asyncio.Event()
    directory = Path(tempfile.mkdtemp())
    with Pings(lost) as pings:
        try:
            spool = RotatingFile(directory, rotate_seconds=0.5)
            task = asyncio.create_task(record.rotator(spool, stopping, fresh))
            for seconds, delivering in phases:
                until = time.monotonic() + seconds
                while time.monotonic() < until:
                    for source in delivering:
                        spool.write(source.split()[0], MESSAGE)
                        fresh[source] += 1
                    await asyncio.sleep(0.05)
            stopping.set()
            await asyncio.wait_for(task, timeout=5)
        finally:
            shutil.rmtree(directory, ignore_errors=True)
    return pings


def vehicle_of(line: dict) -> str | None:
    return (line["payload"]["vehicle"].get("vehicle") or {}).get("id")


def stamps_of(lines: list[dict], vehicle: str) -> list[str]:
    return [
        line["payload"]["vehicle"]["timestamp"] for line in lines if vehicle_of(line) == vehicle
    ]


async def test_swiftly_records_each_report_once() -> None:
    """A poll returns the whole fleet, and a vehicle that has not reported is not news."""
    with Swiftly() as unchanged:
        lines = await run_swiftly(unchanged, seconds=1.5)

    assert unchanged.polls >= 2, f"expected repeated polls, got {unchanged.polls}"
    assert unchanged.keys == {"test-key"}, f"key not sent as Authorization: {unchanged.keys}"
    assert all(line.get("source") == "swiftly" for line in lines), "lines not marked as Swiftly's"
    assert all(vehicle_of(line) for line in lines), "a vehicle with no id was written"
    assert sorted(vehicle_of(line) for line in lines) == ON_A_TRIP, (
        "expected each vehicle on a trip once, however many polls returned it"
    )
    by_vehicle = {vehicle_of(line): line["payload"] for line in lines}
    assert by_vehicle["5816"]["vehicle"]["trip"]["tripId"] == "1"
    assert by_vehicle["5816"]["route_code"] == "108", "route_code not derived as Metro derives it"
    assert "route_code" not in by_vehicle["6001"], "invented a route_code for a trip with no route"
    assert "route_code" not in by_vehicle["6002"], "invented a route_code for a null route"

    with Swiftly(reporting=3) as reporting:
        lines = await run_swiftly(reporting, seconds=1.5)

    stamps = stamps_of(lines, "5816")
    assert len(stamps) >= 2, f"expected a line for each new report, got {stamps}"
    assert stamps == [str(poll) for poll in range(1, len(stamps) + 1)], (
        f"a report was missed or written twice: {stamps}"
    )


async def test_report_already_written_is_not_news() -> None:
    """Swiftly handing back older answers in turn with newer ones has delivered nothing.

    Taken for news, it would keep the alarms quiet for as long as it went on,
    while nothing new was being recorded.
    """
    with Swiftly(script=(1, None, 1, 2, 1, 2)) as server:
        lines = await run_swiftly(server, seconds=2)

    assert server.polls >= 6, f"the script did not run its course: {server.polls} polls"
    assert stamps_of(lines, "5816") == ["1", "2"], (
        f"a report already written was written again: {stamps_of(lines, '5816')}"
    )


async def test_slow_answer_does_not_stretch_the_interval() -> None:
    """The interval is the budget's arithmetic, so it runs from the send, not the answer."""
    interval = record.SWIFTLY_POLL_SECONDS
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(interval, 0.4)
    try:
        with Swiftly(reporting=3, delay=0.25) as server:
            await run_swiftly(server, seconds=3.8)
    finally:
        record.SWIFTLY_POLL_SECONDS = interval

    # Every 0.4s from 0.4s is nine. Counted from each answer it would be five.
    assert server.polls >= 7, f"slow answers stretched the interval: {server.polls} polls"


def sources(lines: list[dict]) -> list[str]:
    """Where each recorded line came from, in the order they were written."""
    return [line.get("source", "websocket") for line in lines]


async def test_report_from_both_sources_is_written_once() -> None:
    """Whichever source brings a report first writes it, and the other's copy is passed over.

    Vehicle 5816 is on both. The websocket has its first reports first and
    Swiftly is ahead by the end, so each has to give way to the other.
    """
    fresh: Counter[str] = Counter()
    async with Server(burst=0, reports=0.3) as websocket:
        with Swiftly(reporting=3) as server:
            lines = await run_swiftly(server, seconds=2.3, websocket=websocket, fresh=fresh)

    reports = [(vehicle_of(line), line["payload"]["vehicle"]["timestamp"]) for line in lines]
    assert len(set(reports)) == len(reports), f"a report was written twice: {reports}"
    assert len(lines) < sum(fresh.values()), f"no report came from both sources: {fresh}"

    shared = [line for line in lines if vehicle_of(line) == "5816"]
    stamps = sorted(int(stamp) for stamp in stamps_of(shared, "5816"))
    assert stamps == list(range(1, len(stamps) + 1)), f"a report was missed: {stamps}"
    assert set(sources(shared)) == {"websocket", "swiftly"}, (
        f"one source wrote every shared report: {sources(shared)}"
    )
    for vehicle, only in (("7000", "websocket"), ("6001", "swiftly")):
        wrote = set(sources([line for line in lines if vehicle_of(line) == vehicle]))
        assert wrote == {only}, f"vehicle {vehicle} is only on {only}, but was written by {wrote}"

    # The websocket sent each of its reports three times. One more is allowed
    # for a stop that fell between the two vehicles of its last round.
    sent = 2 * len(stamps_of(lines, "7000"))
    assert fresh["LACMTA websocket"] <= sent + 1, (
        f"repeats counted as the websocket delivering: {fresh['LACMTA websocket']} of {sent} reports"
    )


async def test_stopped_source_does_not_hold_the_other_back() -> None:
    """Each source writes whatever the other has not, so one stopping costs only its own reports."""
    unnamed = json.loads(MESSAGE)

    fresh: Counter[str] = Counter()
    async with Server(burst=1, reports=0.1) as websocket:
        with Swiftly() as frozen:
            lines = await run_swiftly(frozen, seconds=2, websocket=websocket, fresh=fresh)

    assert frozen.polls >= 3, f"expected repeated polls, got {frozen.polls}"
    assert fresh["LACMTA Swiftly"] == len(ON_A_TRIP), (
        f"a Swiftly with nothing new was counted as delivering: {fresh['LACMTA Swiftly']} reports"
    )

    assert unnamed in [line["payload"] for line in lines], (
        "a message that names no vehicle was dropped"
    )
    reports = [line for line in lines if line["payload"] != unnamed]
    assert "swiftly" in sources(reports), "Swiftly's first poll was not recorded"
    assert len(stamps_of(reports, "7000")) >= 10, (
        "the websocket was held back by a Swiftly with nothing new"
    )

    async with Server(burst=3, then_silent=True) as silent:
        with Swiftly(reporting=3) as server:
            lines = await run_swiftly(server, seconds=2, websocket=silent)

    reports = [line for line in lines if line["payload"] != unnamed]
    assert len(stamps_of(reports, "5816")) >= 5, "Swiftly was held back by a silent websocket"


async def test_no_alarm_while_both_sources_deliver() -> None:
    """The recorder's own tasks have to count what they deliver, or every source looks stopped."""
    agencies = ("LACMTA", "LACMTA_Rail")
    async with Server(burst=0, reports=0.1) as websocket:
        with Pings() as pings, Swiftly(reporting=3) as server:
            await run_swiftly(
                server, seconds=3, agencies=agencies, websocket=websocket, rotate_seconds=0.5
            )

    assert len(pings.sent) > record.SILENT_FILES, f"too few files to tell: {pings.sent}"
    assert set(pings.sent) == {""}, f"alarmed while both sources delivered: {pings.bodies}"
    assert set(pings.bodies) == {""}, f"named a source that was delivering: {pings.bodies}"


async def test_stale_swiftly_with_no_websocket_raises_the_alarm() -> None:
    """Repeats written as if they were reports would keep every alarm quiet forever."""
    agencies = ("LACMTA", "LACMTA_Rail")
    with Pings() as pings, Swiftly() as server:
        await run_swiftly(server, seconds=5, agencies=agencies, rotate_seconds=1)

    assert server.polls >= 10, f"expected Swiftly to keep being polled, got {server.polls}"
    # Both feeds, so it is the silence that is noticed and not one feed missing.
    assert any("either feed" in body for body in pings.bodies), (
        f"a Swiftly with nothing new did not raise the silence alarm: {pings.bodies}"
    )


async def test_refusal_keeps_every_feed_away() -> None:
    """A 429 means Swiftly has counted too many, so neither feed may ask again yet.

    The stand-in cuts its refusals short, so this also shows that a refusal is
    recognised without its body.
    """
    agencies = ("LACMTA", "LACMTA_Rail")
    with Pings() as pings, Swiftly(status=429) as server:
        lines = await run_swiftly(server, seconds=1.5, agencies=agencies)

    # Both feeds can have their first request in flight before either is refused.
    assert server.polls <= 2, f"kept asking after a refusal: {server.polls} polls"
    assert pings.sent == ["/fail"], f"expected one alarm for one refusal, got {pings.sent}"
    assert lines == []
    assert record.SWIFTLY_REFUSED_FILE.exists(), "the refusal was not left for a restart to find"


async def test_answer_in_flight_at_a_refusal_is_recorded() -> None:
    """One feed is refused while the other's request is already on its way.

    That answer is the last one coming, and it is recorded.
    """
    agencies = ("LACMTA", "LACMTA_Rail")
    with Pings(), Swiftly(first=(429,), reporting=3, delay=0.3) as server:
        lines = await run_swiftly(server, seconds=1.5, agencies=agencies)

    assert server.polls == 2, f"expected one poll from each feed, got {server.polls}"
    assert lines, "the answer already on its way was thrown away"


async def test_polling_resumes_slower_after_a_refusal() -> None:
    """Staying away is not giving up: polling comes back, at half speed for a window."""
    stay = record.SWIFTLY_REFUSED_SECONDS
    record.SWIFTLY_REFUSED_SECONDS = 0.3
    try:
        with Pings(), Swiftly(first=(429,), reporting=3) as server:
            lines = await run_swiftly(server, seconds=3)
    finally:
        record.SWIFTLY_REFUSED_SECONDS = stay

    # One refused at 0.2s, then every 0.4s from 0.5s: eight. At full speed, fourteen.
    assert lines, "nothing was recorded after the stay ended"
    assert 5 <= server.polls <= 10, f"expected about 8 polls at half speed, got {server.polls}"


async def test_failed_poll_is_not_a_refusal() -> None:
    """A 500 is Swiftly having a bad moment, and the next poll is the remedy."""
    with Pings() as pings, Swiftly(first=(500,), reporting=3) as server:
        lines = await run_swiftly(server, seconds=1.5)

    assert server.polls >= 3, f"polling stopped after a failed poll: {server.polls} polls"
    assert lines, "nothing was recorded after a failed poll"
    assert pings.sent == [], f"a failed poll raised the alarm: {pings.sent}"


async def test_redirect_is_not_followed() -> None:
    """Following one would send Swiftly a request the budget never counted."""
    with Pings() as pings, Swiftly(status=302) as server:
        lines = await run_swiftly(server, seconds=1.1)

    # Every 0.2s from 0.2s is five. Followed, each would be thirty or more.
    assert server.polls <= 6, f"redirects were followed: {server.polls} requests"
    assert lines == []
    assert pings.sent == [], f"a redirect raised the alarm: {pings.sent}"


async def test_first_poll_waits_one_interval() -> None:
    """A recorder that keeps restarting must not ask more often than one that keeps running."""
    interval = record.SWIFTLY_POLL_SECONDS
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(interval, 1.0)
    try:
        with Swiftly() as server:
            await run_swiftly(server, seconds=0.8)
            early = server.polls
            await run_swiftly(server, seconds=1.4)
            once = server.polls

            # A start after the stay a refusal earned, with the slow window still running.
            refused = new_budget(0)
            refused.refused(0)
            refused.remember(record.SWIFTLY_REFUSED_SECONDS)
            await run_swiftly(server, seconds=1.4, budget=record.SwiftlyBudget(time.monotonic()))
    finally:
        record.SWIFTLY_POLL_SECONDS = interval

    assert early == 0, f"polled {early} times before one interval had passed"
    assert once == 1, f"expected one poll once the interval had passed: {once}"
    assert server.polls == once, "the first poll at half speed did not wait two intervals"


async def test_polls_are_counted_against_the_budget() -> None:
    """The budget only protects anything if every request is charged to it."""
    budget = record.SWIFTLY_BUDGET
    record.SWIFTLY_BUDGET = 3
    try:
        with Swiftly(reporting=3) as server:
            await run_swiftly(server, seconds=1.5)
    finally:
        record.SWIFTLY_BUDGET = budget

    assert server.polls == 3, f"expected polling to stop at the budget of 3: {server.polls}"


async def test_rechecks_stop_at_their_allowance() -> None:
    """A poll just ahead of the bus batch is looked at again, but not without end.

    Rechecks without a limit filled the whole budget in six and a half minutes
    of an unchanged fleet, and left both feeds unable to poll for nine more.
    """
    agencies = ("LACMTA", "LACMTA_Rail")
    interval, recheck, allowed = (
        record.SWIFTLY_POLL_SECONDS,
        record.SWIFTLY_RECHECK_SECONDS,
        record.SWIFTLY_RECHECKS,
    )
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(interval, 1.0)
    record.SWIFTLY_RECHECK_SECONDS = {"LACMTA": 0.1}
    record.SWIFTLY_RECHECKS = 3
    try:
        # One of the three vehicles reports between polls, then two of them.
        with Swiftly(reporting=1) as minority:
            await run_swiftly(minority, seconds=3.7, agencies=agencies)
        with Swiftly(reporting=2) as majority:
            await run_swiftly(majority, seconds=3.7, agencies=agencies)
    finally:
        record.SWIFTLY_POLL_SECONDS = interval
        record.SWIFTLY_RECHECK_SECONDS = recheck
        record.SWIFTLY_RECHECKS = allowed

    # Bus polls at 1s, where everything is new, and at 2s. Rechecks follow at
    # 2.1s, 2.2s and 2.3s, which spends the allowance, and the next poll is at
    # 3.3s. Rail polls at 1s, 2s and 3s.
    assert minority.asked["LACMTA"] == 6, f"expected 3 polls and 3 rechecks: {minority.asked}"
    assert minority.asked["LACMTA_Rail"] == 3, f"rail is not rechecked: {minority.asked}"
    assert majority.asked["LACMTA"] == 3, (
        f"a fleet that mostly reported was rechecked: {majority.asked}"
    )


class FullDisk:
    """A spool whose disk has filled."""

    def write(self, *_, **__) -> None:
        raise OSError(28, "No space left on device")


async def test_full_disk_stops_the_recorder_from_swiftly_too() -> None:
    """A write that fails must take the recorder down, not be retried as a bad poll."""
    originals = routes.swiftly_url
    stopping = asyncio.Event()
    try:
        with Swiftly() as server:
            routes.swiftly_url = lambda agency: server.url
            task = record.swiftly(
                "LACMTA",
                FullDisk(),  # type: ignore[arg-type]
                stopping,
                record.Seen(),
                Counter(),
                running_budget(),
            )
            try:
                await asyncio.wait_for(task, timeout=3)
            except record.SpoolWriteError:
                return
            except TimeoutError:
                pass
    finally:
        stopping.set()
        routes.swiftly_url = originals
    raise AssertionError("a failed write was swallowed and polling carried on")


def test_budget_holds_requests_to_the_window() -> None:
    """Swiftly counts per 15 minutes, so the 177th request waits for the first to age out."""
    budget = new_budget(0)
    for second in range(record.SWIFTLY_BUDGET):
        assert budget.wait(second) == 0, f"request {second + 1} was held back"
        budget.sent(second)

    now = record.SWIFTLY_BUDGET
    assert budget.wait(now) == record.SWIFTLY_WINDOW_SECONDS - now
    assert budget.wait(record.SWIFTLY_WINDOW_SECONDS) == 0


def test_plan_fits_the_budget(intervals: dict[str, float]) -> None:
    """The ordinary polls and every recheck must fit the budget with nothing waiting."""
    ordinary = sum(
        math.ceil(record.SWIFTLY_WINDOW_SECONDS / seconds) for seconds in intervals.values()
    )
    assert ordinary + record.SWIFTLY_RECHECKS <= record.SWIFTLY_BUDGET, (
        f"{ordinary} polls and {record.SWIFTLY_RECHECKS} rechecks exceed the budget"
    )


def test_rechecks_have_their_own_allowance() -> None:
    window = record.SWIFTLY_WINDOW_SECONDS
    budget = new_budget(0)
    assert not budget.recheck(window - 1), "rechecked before a window had passed since the start"

    granted = [budget.recheck(window + second) for second in range(record.SWIFTLY_RECHECKS + 5)]
    assert granted.count(True) == record.SWIFTLY_RECHECKS, f"allowed {granted.count(True)} rechecks"
    assert budget.recheck(2 * window), "the allowance did not come back"

    budget.refused(5000)
    assert not budget.recheck(5060 + window - 1), "rechecked while polling at half speed"
    assert budget.recheck(5060 + window)


def test_refusal_backs_off_and_recovers() -> None:
    """One refusal is a minute away and a slow window. Each one inside it doubles the stay."""
    budget = new_budget(0)
    assert budget.refused(1000) == 60
    assert budget.wait(1000) == 60
    assert budget.refused(1001) == 0, "the other feed's refusal counted as a second one"
    assert budget.wait(1060) == 0
    assert budget.slowed(1060 + 899)
    assert not budget.slowed(1060 + 900)

    now, stays = 1100.0, []
    for _ in range(5):
        stays.append(budget.refused(now))
        now += stays[-1]
    assert stays == [120, 240, 480, 900, 900], f"expected doubling up to a full window: {stays}"
    assert budget.refused(now + 900) == 60, "a clean window did not reset the stay"


def test_refusal_is_remembered_across_a_restart() -> None:
    """A restart must not send the request Swiftly asked not to get, nor forget to go slowly."""
    before = new_budget(0)
    before.refused(1000)
    before.remember(1000)

    during = record.SwiftlyBudget(0)
    assert 55 < during.wait(0) <= 60, "a restart inside the stay forgot it"
    assert during.slowed(60 + 890), "a restart forgot to go slowly afterwards"
    assert during.refused(100) == 120, "a restart forgot the stay the next refusal earns"

    # The same refusal found a minute later, once the stay is over but not the slow window.
    before.remember(1000 + 60)
    after = record.SwiftlyBudget(0)
    assert after.wait(0) == 0, "a restart after the stay kept staying away"
    assert after.slowed(890), "a restart after the stay forgot to go slowly"

    # A refusal long over, and files no refusal could have written.
    for damaged in (
        f"{time.time() - 5} 120",
        "1e99 120",
        f"{time.time() + 30} 99999",
        "nonsense",
        "",
    ):
        record.SWIFTLY_REFUSED_FILE.write_text(damaged)
        budget = record.SwiftlyBudget(0)
        assert budget.wait(0) == 0, f"stayed away on the word of {damaged!r}"
        assert not budget.slowed(0), f"went slowly on the word of {damaged!r}"
    record.SWIFTLY_REFUSED_FILE.unlink()


def test_report_is_known_the_same_from_either_source() -> None:
    """A number from one source and the same in text from the other are one report."""
    as_text = {"id": "5816", "vehicle": {"vehicle": {"id": "5816"}, "timestamp": "100"}}
    as_numbers = {"id": "another", "vehicle": {"vehicle": {"id": 5816}, "timestamp": 100}}
    assert record.known_by(as_text) == record.known_by(as_numbers) == ("5816", "100")

    by_entity = {"id": "5816", "vehicle": {"timestamp": "100"}}
    assert record.known_by(by_entity) == ("5816", "100"), "the entity's id was not used"
    zero = {"id": "another", "vehicle": {"vehicle": {"id": 0}, "timestamp": "100"}}
    assert record.known_by(zero) == ("0", "100"), "a vehicle id of zero was taken for none"

    stamped = {"timestamp": "100"}
    for unnamed in (
        {"id": "", "vehicle": stamped},
        {"id": None, "vehicle": stamped},
        {"vehicle": stamped},
        {"id": "", "vehicle": {"vehicle": {"id": ""}, "timestamp": "100"}},
    ):
        try:
            known = record.known_by(unnamed)
        except KeyError:
            continue
        raise AssertionError(f"a report that names no vehicle was known as {known}")


def test_report_is_known_while_it_is_among_the_last_few() -> None:
    """A repeat is told from a new report for as long as the report is remembered."""
    seen = record.Seen()
    assert seen.add("5816", "1"), "a first report was not new"
    assert not seen.add("5816", "1"), "a repeat was taken for a new report"
    assert seen.add("6001", "1"), "one vehicle's report hid another's"

    for later in range(2, record.REMEMBERED + 1):
        seen.add("5816", str(later))
    assert not seen.add("5816", "1"), "a report among the last few was forgotten"
    seen.add("5816", "one more")
    assert seen.add("5816", "1"), "more reports were remembered than REMEMBERED"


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
    orig_key, orig_poll, orig_recheck, orig_file = (
        record.SWIFTLY_API_KEY,
        record.SWIFTLY_POLL_SECONDS,
        record.SWIFTLY_RECHECK_SECONDS,
        record.SWIFTLY_REFUSED_FILE,
    )
    record.SWIFTLY_API_KEY = "test-key"
    record.SWIFTLY_POLL_SECONDS = dict.fromkeys(orig_poll, 0.2)
    # Off except in the test of it, so the other tests count ordinary polls.
    record.SWIFTLY_RECHECK_SECONDS = {}

    directory = Path(tempfile.mkdtemp())
    spool = RotatingFile(directory, rotate_seconds=3600)
    record.SWIFTLY_REFUSED_FILE = directory / "swiftly-refused"

    tests = [
        ("a silent socket is replaced", test_silent_socket_is_replaced(spool)),
        ("a delivering socket is left alone", test_delivering_socket_is_left_alone(spool)),
        (
            "a socket closed at once is retried more slowly",
            test_socket_closed_at_once_is_retried_more_slowly(spool),
        ),
        (
            "a message no line can hold is passed over",
            test_message_no_line_can_hold_is_passed_over(),
        ),
        (
            "vehicles with no name are not taken for each other",
            test_vehicles_with_no_name_are_not_taken_for_each_other(),
        ),
        ("total silence raises the alarm", test_total_silence_raises_the_alarm()),
        ("no alarm while data flows", test_alarm_stays_quiet_while_data_flows()),
        ("one quiet source is reported once", test_one_quiet_source_is_reported_once()),
        (
            "an alarm the watcher did not get is raised again",
            test_alarm_the_watcher_did_not_get_is_raised_again(),
        ),
        (
            "a feed stopping after one of its sources raises the alarm again",
            test_feed_stopping_after_one_of_its_sources_raises_the_alarm_again(),
        ),
        ("Swiftly records each report once", test_swiftly_records_each_report_once()),
        ("a report already written is not news", test_report_already_written_is_not_news()),
        (
            "a slow answer does not stretch the interval",
            test_slow_answer_does_not_stretch_the_interval(),
        ),
        (
            "a report from both sources is written once",
            test_report_from_both_sources_is_written_once(),
        ),
        (
            "a stopped source does not hold the other back",
            test_stopped_source_does_not_hold_the_other_back(),
        ),
        ("no alarm while both sources deliver", test_no_alarm_while_both_sources_deliver()),
        (
            "a stale Swiftly with no websocket raises the alarm",
            test_stale_swiftly_with_no_websocket_raises_the_alarm(),
        ),
        ("a refusal keeps every feed away", test_refusal_keeps_every_feed_away()),
        (
            "an answer in flight at a refusal is recorded",
            test_answer_in_flight_at_a_refusal_is_recorded(),
        ),
        ("polling resumes slower after a refusal", test_polling_resumes_slower_after_a_refusal()),
        ("a failed poll is not a refusal", test_failed_poll_is_not_a_refusal()),
        ("a redirect is not followed", test_redirect_is_not_followed()),
        ("the first poll waits one interval", test_first_poll_waits_one_interval()),
        ("polls are counted against the budget", test_polls_are_counted_against_the_budget()),
        ("rechecks stop at their allowance", test_rechecks_stop_at_their_allowance()),
        (
            "a full disk stops the recorder from Swiftly too",
            test_full_disk_stops_the_recorder_from_swiftly_too(),
        ),
    ]
    checks = [
        (
            "a report is known the same from either source",
            test_report_is_known_the_same_from_either_source,
        ),
        (
            "a report is known while it is among the last few",
            test_report_is_known_while_it_is_among_the_last_few,
        ),
        ("one quiet feed is still named", test_stalled_feeds_still_names_one_quiet_feed),
        ("the budget holds requests to the window", test_budget_holds_requests_to_the_window),
        ("the plan fits the budget", lambda: test_plan_fits_the_budget(orig_poll)),
        ("rechecks have their own allowance", test_rechecks_have_their_own_allowance),
        ("a refusal backs off and recovers", test_refusal_backs_off_and_recovers),
        ("a refusal is remembered across a restart", test_refusal_is_remembered_across_a_restart),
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
        record.SWIFTLY_REFUSED_FILE = orig_file
        shutil.rmtree(directory, ignore_errors=True)

    total = len(tests) + len(checks)
    print(f"\n{total - failures}/{total} passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
