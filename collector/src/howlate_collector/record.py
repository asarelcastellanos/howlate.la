"""Records Metro's two live feeds, from Swiftly and from Metro's websocket.

Run it with:  .venv/bin/python -m howlate_collector.record
Stop it with: Ctrl-C

routes.py says which lines to ask for, spool.py owns the file being written to.
This module owns the connections, the clock, and the heartbeat. It never talks
to Cloud Storage; upload.py picks up from the spool directory on its own.

Three tasks run side by side: one per feed holding Metro's websocket open, plus
a rotator holding the clock. With a Swiftly key set there is a fourth and fifth,
one per feed, which poll Swiftly for the same vehicles. Both sources are then
recorded, and a report both deliver is written once, from whichever delivers it
first. Neither holds everything. Across 24 hours from 00:17 UTC on 27 December
2026, of the reports either source delivered, Swiftly had 99.4% of the buses'
and the websocket 98.8%. Of the trains', Swiftly had 47.2% and the websocket
94.5%.
Rotation is a separate task rather than something the feeds do between messages,
because a file must keep closing on schedule even while a connection is down. A
feed that cannot reconnect must not be able to strand the data the other feed is
still writing.

Everything here judges a feed by what it delivers, never by whether it is
connected. A socket that is open and quiet is treated as broken and replaced,
and silence from both feeds at once raises the alarm on its own rather than
waiting for a file that will never be written. Both rules exist because the
opposite was assumed once and cost a day of collection. A source is judged the
same way, by the reports it delivers that it had not delivered before.

The thing worth knowing about this process is that it is the only part of
HowLate where a failure costs something permanent. Everything downstream reads
an archive that already exists and can be re-run. A minute not recorded here is
gone. Almost every decision in this file follows from that.
"""

import asyncio
import json
import logging
import os
import random
import signal
import time
from collections import Counter, defaultdict, deque

import requests
import websockets

from howlate_collector import log, routes
from howlate_collector.spool import DATA_DIR, RotatingFile, compress, one_line, recover_orphans

logger = logging.getLogger("howlate_collector.record")

ROTATE_SECONDS = 5 * 60

# How long to wait for a message before waking up anyway. Metro sends in bursts
# with a few seconds of quiet between them, so a message arriving cannot be
# relied on to drive anything. This doubles as how long it takes to notice a
# stop signal, which is why it is one second and not ten: waiting ten seconds
# for Ctrl-C is miserable.
CHECK_SECONDS: float = 1

# How long a connected feed may deliver nothing before its socket is treated as
# dead and replaced. Both feeds send around the clock: across the first 1,422
# files there was not one in which either feed contributed zero records, and the
# quietest five minutes ever recorded still held 13,396 bus and 135 rail
# messages, at 3am and 2am respectively. So five minutes of silence is already
# far outside anything Metro has ever done, while being several times longer
# than the slowest reconnection.
STALE_SECONDS: float = 5 * 60

# How long nothing at all may reach the spool before the alarm goes up. Longer
# than STALE_SECONDS on purpose, so a feed that goes quiet gets one reconnection
# to fix itself before anybody is woken.
ALARM_SECONDS: float = 10 * 60

# How many files in a row one feed, or one source of a feed, may contribute
# nothing to before it is treated as broken rather than merely quiet. Three
# files is fifteen minutes, far longer than any reconnection.
SILENT_FILES = 3

# A monitoring service, pinged once per finished file. Unset, the recorder
# behaves identically and simply goes unwatched. Kept in the environment because
# the URL is effectively a password.
HEARTBEAT_URL = os.environ.get("HOWLATE_HEARTBEAT_URL", "")

# Swiftly is where Metro's websocket gets its data, and it has stayed up while
# the websocket was down for a day. Unset, the recorder never polls it and
# records the websocket alone.
SWIFTLY_API_KEY = os.environ.get("HOWLATE_SWIFTLY_API_KEY", "")

# Swiftly allows 180 requests per 15 minutes, counted across both feeds and
# every endpoint together. Four are left unspent, because a request that waits
# for room here is only late, and one Swiftly has to refuse should not be sent.
SWIFTLY_WINDOW_SECONDS: float = 15 * 60
SWIFTLY_BUDGET = 176

# Seconds between polls of each feed, measured against 15 minutes of every
# rebuild Swiftly published on 24 December 2026. Buses report as one batch every
# 10 to 11 seconds, so 10 seconds with the recheck below, repeated until a poll
# found the batch, kept 98.9% of their reports in 98 requests. Trains report one
# at a time about every 5 seconds, so no interval the budget affords keeps them
# all: 13 seconds kept 47.7% of their reports and 99.4% of their stops in 69
# requests.
SWIFTLY_POLL_SECONDS: dict[str, float] = {routes.BUS_AGENCY: 10, routes.RAIL_AGENCY: 13}

# How soon to look again when a poll shows under half the fleet has reported
# since the poll before, which means it landed just ahead of the batch. Buses
# only: trains do not report as a batch, and the recheck kept nothing more of
# them in the same measurement.
SWIFTLY_RECHECK_SECONDS = {routes.BUS_AGENCY: 2.5}

# How many rechecks one window may hold; the measurement used about 8. The ordinary
# polls take 160 of the budget, so ten leave room to spare.
SWIFTLY_RECHECKS = 10

# How many of a vehicle's reports are remembered, to tell a new report from one
# already delivered or already written. One would do if Swiftly answered as a
# single server and Metro sent each report once. Swiftly has counted requests
# as several, and one of those falling behind would hand back older reports in
# turn with the newer. Metro repeats a report after sending newer ones: run
# through `known_by` and `Seen` with 2 remembered, the 24 hours from 00:17 UTC
# on 27 December 2026 had 177 bus reports and 721 train reports written twice.
# With 4, 8 or 16 none was written twice and none was missed, so 8 is twice
# what that day needed.
REMEMBERED = 8

# How long every feed stays away from Swiftly after it refuses one request.
SWIFTLY_REFUSED_SECONDS: float = 60

# Where a refusal is kept for a restart to find. In the spool directory because
# it is the one place the recorder may write, and under a name nothing there
# collects.
SWIFTLY_REFUSED_FILE = DATA_DIR / "swiftly-refused"


async def heartbeat(suffix: str = "", body: str = "") -> bool:
    """Report in, so that silence from this machine is itself an alarm.

    Nothing inside a process can notice its own absence, or that it is still
    connected to a feed which quietly stopped sending. An outside watcher that
    expects a ping every five minutes can notice both.

    Failures are swallowed. A missed ping is worth an alert; it is not worth
    interrupting collection over. Returns whether the ping arrived, for an
    alarm that is raised only once. With no watcher set that is True, because
    there is nobody to tell again.
    """
    if not HEARTBEAT_URL:
        return True

    def _send() -> None:
        if body:
            response = requests.post(HEARTBEAT_URL + suffix, data=body.encode("utf-8"), timeout=10)
        else:
            response = requests.get(HEARTBEAT_URL + suffix, timeout=10)
        response.raise_for_status()

    try:
        await asyncio.to_thread(_send)
    except Exception as error:
        logger.warning("heartbeat failed (%s), continuing anyway", type(error).__name__)
        return False
    return True


class SpoolWriteError(OSError):
    """Raised when writing a received frame to local disk fails (e.g. ENOSPC).

    Kept distinct from network errors so feed() does not swallow disk exhaustion
    as a WebSocket disconnect and silently reconnect in a loop.
    """


def known_by(entity: dict) -> tuple[str, str]:
    """The vehicle and timestamp a report is known by, whichever source sent it.

    A vehicle is known by the id it carries, which is the one the pipeline
    reads, and by the entity's id only when it carries none. Raises KeyError
    when it has neither: two vehicles with no name are not one vehicle, and
    known by the same empty name the second's report would pass for a repeat
    of the first's.
    """
    vehicle = entity.get("vehicle") or {}
    for named in ((vehicle.get("vehicle") or {}).get("id"), entity.get("id")):
        if named is not None and named != "":
            return str(named), str(vehicle.get("timestamp"))
    raise KeyError("id")


class Seen:
    """The last few reports of each vehicle, to tell a new report from a repeat."""

    def __init__(self) -> None:
        self._stamps: defaultdict[str, deque[str]] = defaultdict(lambda: deque(maxlen=REMEMBERED))

    def add(self, vehicle: str, stamp: str) -> bool:
        """Remember a report, and say whether it was new."""
        stamps = self._stamps[vehicle]
        if stamp in stamps:
            return False
        stamps.append(stamp)
        return True


async def feed(
    agency: str,
    codes: list[str],
    spool: RotatingFile,
    stopping: asyncio.Event,
    written: Seen,
    fresh: Counter[str],
) -> None:
    """Keep one feed's websocket connected and delivering, and write each report once.

    Metro sends a report more than once, 3.07 times for a bus and 2.06 for a
    train on average over 24 hours from 00:17 UTC on 27 December 2026, and
    Swiftly brings most of them too. A report this websocket has already sent
    is passed over. One it has not sent is counted in `fresh`, which is how the
    rotator knows this source is working, and is written unless `written` shows
    Swiftly got it to the archive first. `written` is shared with this feed's
    Swiftly task.

    A JSON message that cannot be read as a report, or that names no vehicle, is
    written as it arrived. The archive is better off holding a line nothing can
    name than missing it. A message no line can hold is passed over, and the
    connection kept for the reports that follow it. A report is read from the
    line that will be written, so one that cannot be written is never counted
    as written.

    One of these per feed, each holding its own backoff, so a rail connection
    that is flapping never delays the buses reconnecting.

    Connected is not the same as working, and the difference cost a day. On 21
    August 2026 Metro's server errored, came back a minute later, accepted both
    subscriptions and then sent nothing for sixteen hours without ever closing
    the socket. Every layer below this one was satisfied: the TCP connection was
    open, and the server answered each keepalive ping, so the library had no
    reason to raise anything. Only this function knows that a feed which is not
    delivering is not working, whichever side has stopped.
    """
    url = routes.feed_url(agency, codes)
    backoff = 1.0
    delivered = Seen()

    # Connections drop: Metro restarts, a socket goes idle at 4am. Any of those
    # would otherwise be the end of a month-long collection.
    while not stopping.is_set():
        try:
            # close_timeout defaults to ten seconds, spent politely waiting for
            # Metro to acknowledge a disconnect it never acknowledges. We are
            # only ever reading, so there is nothing to lose by not waiting.
            async with websockets.connect(url, close_timeout=1) as socket:
                logger.info("[%s] connected", agency)
                last_message = time.monotonic()
                passed_over = False

                while not stopping.is_set():
                    try:
                        message = await asyncio.wait_for(socket.recv(), timeout=CHECK_SECONDS)
                    except TimeoutError:
                        quiet = time.monotonic() - last_message
                        if quiet < STALE_SECONDS:
                            continue
                        # Leaving the block closes the socket, and the loop above
                        # opens a new one immediately. No backoff: this is not a
                        # server refusing connections, it is one handing out a
                        # connection that does not work, and the next one may.
                        logger.warning(
                            "[%s] connected but silent for %.0f min, reconnecting",
                            agency,
                            quiet / 60,
                        )
                        break

                    last_message = time.monotonic()
                    # Only a message shows the server is working again. From 24
                    # December 2026 Metro accepted every connection and closed
                    # it at once, and starting over on each connection had both
                    # feeds asking about 2,500 times an hour between them.
                    backoff = 1.0
                    try:
                        line = one_line(message)
                    except ValueError as error:
                        # Said once for each connection. A server that sent
                        # nothing else would otherwise fill the journal.
                        if not passed_over:
                            logger.warning(
                                "[%s] passing over messages no line can hold (%s)",
                                agency,
                                type(error).__name__,
                            )
                            passed_over = True
                        continue
                    try:
                        decoded = json.loads(line)
                    except ValueError as error:
                        # A single-line non-JSON frame (e.g. a proxy error or
                        # empty string) would produce a corrupt JSONL record.
                        if not passed_over:
                            logger.warning(
                                "[%s] passing over messages no line can hold (%s)",
                                agency,
                                type(error).__name__,
                            )
                            passed_over = True
                        continue
                    try:
                        report = known_by(decoded)
                    except KeyError, TypeError, AttributeError:
                        report = None
                    if report is not None:
                        if not delivered.add(*report):
                            continue
                        fresh[f"{agency} websocket"] += 1
                        if not written.add(*report):
                            continue
                    try:
                        spool.write(agency, line)
                    except OSError as error:
                        raise SpoolWriteError(
                            error.errno, f"spool write failed: {error}"
                        ) from error

        except asyncio.CancelledError, SpoolWriteError:
            raise
        except Exception as error:
            if stopping.is_set():
                break
            # Small jitter keeps bus and rail feeds from reconnecting in lockstep.
            delay = backoff * random.uniform(0.8, 1.2)
            logger.warning(
                "[%s] lost connection (%s: %s), retrying in %.1fs",
                agency,
                type(error).__name__,
                error,
                delay,
            )

            deadline = time.monotonic() + delay
            while time.monotonic() < deadline and not stopping.is_set():
                await asyncio.sleep(min(1.0, max(0.05, deadline - time.monotonic())))

            # Back off so a long outage does not hammer Metro, but cap it so
            # recovery is never more than a minute away.
            backoff = min(backoff * 2, 60.0)


class SwiftlyRefused(Exception):
    """Swiftly answered 429: it has counted more requests than it allows."""


class SwiftlyBudget:
    """The one count of requests to Swiftly, shared by both feeds.

    Shared because Swiftly counts them together: on 24 December 2026 requests
    for the rail feed alone ran over the limit, and the requests it refused were
    for the bus feed.

    A refusal means Swiftly's count and this one disagree, and Swiftly's is the
    one that matters. So every feed stays away for SWIFTLY_REFUSED_SECONDS, and
    for the full window after that polls at half speed with no rechecks. Each
    further refusal during that time doubles the stay, up to a full window.

    `started` is when the process did. What an earlier process sent is not
    known, so there are no rechecks until a window has passed: the ordinary
    polls of two processes cannot exceed the budget between them, and their
    rechecks could. A refusal the earlier process was answering for is known,
    because it wrote it down, and this one starts by taking it up.

    No await in here, which is what lets two feeds share it without a lock.
    """

    def __init__(self, started: float) -> None:
        self._sent: deque[float] = deque()
        self._rechecks: deque[float] = deque()
        self._recheck_from = started + SWIFTLY_WINDOW_SECONDS
        self._resume = 0.0
        self._slow_until = 0.0
        self._stay = SWIFTLY_REFUSED_SECONDS
        self._recall(started)

    def wait(self, now: float) -> float:
        """Seconds until a request may be sent. Zero means one may go now."""
        if now < self._resume:
            return self._resume - now
        while self._sent and now - self._sent[0] >= SWIFTLY_WINDOW_SECONDS:
            self._sent.popleft()
        if len(self._sent) < SWIFTLY_BUDGET:
            return 0.0
        return self._sent[0] + SWIFTLY_WINDOW_SECONDS - now

    def sent(self, now: float) -> None:
        self._sent.append(now)

    def away(self, now: float) -> bool:
        return now < self._resume

    def slowed(self, now: float) -> bool:
        return now < self._slow_until

    def recheck(self, now: float) -> bool:
        """Whether a recheck may follow the poll just made. One that may is counted.

        Rechecks have an allowance of their own. Drawn from the shared count, a
        feed that had stopped changing would recheck until the count was full
        and leave both feeds unable to poll for the rest of the window.
        """
        while self._rechecks and now - self._rechecks[0] >= SWIFTLY_WINDOW_SECONDS:
            self._rechecks.popleft()
        if now < self._recheck_from or self.slowed(now) or len(self._rechecks) >= SWIFTLY_RECHECKS:
            return False
        self._rechecks.append(now)
        return True

    def refused(self, now: float) -> float:
        """Stay away from Swiftly, and return for how long.

        Zero when already staying away. Both feeds can have a request in flight
        when the first is refused, and the second refusal is the same event.
        """
        if self.away(now):
            return 0.0
        if not self.slowed(now):
            self._stay = SWIFTLY_REFUSED_SECONDS
        stay = self._stay
        self._resume = now + stay
        self._slow_until = self._resume + SWIFTLY_WINDOW_SECONDS
        self._stay = min(stay * 2, SWIFTLY_WINDOW_SECONDS)
        return stay

    def remember(self, now: float) -> None:
        """Leave the refusal being answered for where the next process will find it.

        A restart would otherwise forget that Swiftly asked to be left alone and
        ask again within seconds. Kept as the wall-clock end of the slow window
        and the stay the next refusal earns. Failing to write it is not worth
        stopping for.
        """
        try:
            SWIFTLY_REFUSED_FILE.write_text(f"{time.time() + self._slow_until - now} {self._stay}")
        except OSError as error:
            logger.warning("could not remember the Swiftly refusal (%s)", error)

    def _recall(self, now: float) -> None:
        """Take up a refusal an earlier process was answering for.

        A file that is damaged, or names a time further off than any refusal can
        reach, is ignored: the recorder staying away from Swiftly on the word of
        a bad file would cost more than the refusal it was guarding against. The
        furthest is a stay of one window and the slow window after it, and a
        minute more is allowed for a clock set back between the two processes.
        """
        try:
            slow_until, stay = (float(part) for part in SWIFTLY_REFUSED_FILE.read_text().split())
        except OSError, ValueError:
            return
        slow_for = slow_until - time.time()
        longest = SWIFTLY_WINDOW_SECONDS
        if not (0 < slow_for <= 2 * longest + 60 and SWIFTLY_REFUSED_SECONDS <= stay <= longest):
            return
        self._slow_until = now + slow_for
        self._resume = self._slow_until - SWIFTLY_WINDOW_SECONDS
        self._stay = stay
        if self.away(now):
            logger.warning(
                "Swiftly refused a request before this start, staying away %.0fs more",
                self._resume - now,
            )


def fetch_swiftly(url: str) -> dict[str, tuple[str, str]]:
    """One poll of Swiftly: every vehicle on a trip, by vehicle.

    Each is the report's timestamp and the message to write.

    Swiftly answers with the whole fleet at once, where the websocket sends one
    vehicle per message. Splitting it here gives the archive the same line per
    vehicle either way, so nothing downstream needs to know which it is reading.
    Vehicles with no trip are left out, as the websocket leaves them out. Each
    message gets the `route_code` Metro adds to its own, which is the routeId up
    to the first dash, so both sources put the same fields in the archive. A
    trip that names no route is recorded without one rather than dropped.

    A vehicle with no id is left out and logged. A poll returns every vehicle
    whether or not it has reported again, so with no name to tell its new
    report from its last, the same line would be written with every poll. Not
    one of the 4,645,345 lines recorded from Swiftly over 24 hours from 00:17
    UTC on 27 December 2026 lacked an id.
    """
    # The status is read before the body, so a refusal cut off part way is still
    # a refusal. No redirect is followed, because each one is a request to
    # Swiftly that the budget did not count.
    with requests.get(
        url,
        headers={"Authorization": SWIFTLY_API_KEY},
        timeout=10,
        stream=True,
        allow_redirects=False,
    ) as response:
        if response.status_code == 429:
            raise SwiftlyRefused
        if response.status_code != 200:
            raise requests.HTTPError(f"{response.status_code} from Swiftly")
        entities = response.json().get("entity") or []

    reports: dict[str, tuple[str, str]] = {}
    unnamed = 0
    for entity in entities:
        vehicle = entity.get("vehicle") or {}
        trip = vehicle.get("trip")
        if trip is None:
            continue
        route = trip.get("routeId")
        if route:
            entity["route_code"] = route.split("-")[0]
        try:
            named, stamp = known_by(entity)
        except KeyError:
            unnamed += 1
            continue
        reports[named] = (stamp, json.dumps(entity, separators=(",", ":")))
    if unnamed:
        logger.warning("left out %d vehicles with no id in the answer from %s", unnamed, url)
    return reports


async def swiftly(
    agency: str,
    spool: RotatingFile,
    stopping: asyncio.Event,
    written: Seen,
    fresh: Counter[str],
    budget: SwiftlyBudget,
) -> None:
    """Record one feed from Swiftly, each report once.

    A poll returns every vehicle's newest report, so a vehicle that has not
    reported since the poll before comes back unchanged. Only a report Swiftly
    has not delivered before is counted in `fresh`, and it is written unless
    `written` shows the websocket got it to the archive first. `written` is
    shared with this feed's websocket task. That keeps repeats out of the
    archive, and it means a Swiftly that answers with nothing new counts for
    nothing: the rotator sees a source that has stopped, and if the websocket
    is down too it sees the silence. Counted regardless, a frozen Swiftly would
    look like a working one for as long as it stayed frozen.

    A report is known by its vehicle and timestamp. Across 82 five-minute files
    from 08:00 to 12:59 UTC on 21 and 22 December 2026, no two lines with the
    same vehicle and timestamp differed, and the quietest file still held 39
    distinct rail reports and 1,871 distinct bus reports. So nothing is lost by
    it, and an ordinary night is not mistaken for a frozen feed. A report with
    no timestamp is written the first time and not again: the pipeline cannot
    place one in time, and a fleet of them should look like the fault it is.
    """
    url = routes.swiftly_url(agency)
    delivered = Seen()

    def interval(now: float) -> float:
        return SWIFTLY_POLL_SECONDS[agency] * (2 if budget.slowed(now) else 1)

    # The budget's count starts empty with the process while Swiftly's does not,
    # so the first poll waits a whole interval. A recorder that keeps restarting
    # then asks no more often than one that keeps running.
    started = time.monotonic()
    due = started + interval(started)

    while not stopping.is_set():
        now = time.monotonic()
        wait = max(due - now, budget.wait(now))
        if wait > 0:
            await asyncio.sleep(min(wait, CHECK_SECONDS))
            continue

        budget.sent(now)
        # From when this poll was sent, not from when it came back, so a slow
        # answer does not stretch the interval.
        due = now + interval(now)

        try:
            reports = await asyncio.to_thread(fetch_swiftly, url)
        except SwiftlyRefused:
            refused = time.monotonic()
            stay = budget.refused(refused)
            if stay:
                budget.remember(refused)
                logger.error("Swiftly refused a request (429), staying away for %.0fs", stay)
                await heartbeat("/fail", f"Swiftly refused a request (429), away {stay:.0f}s")
            continue
        except Exception as error:
            logger.warning("[%s] Swiftly poll failed (%s: %s)", agency, type(error).__name__, error)
            continue

        new = 0
        try:
            for vehicle, (stamp, message) in reports.items():
                if not delivered.add(vehicle, stamp):
                    continue
                new += 1
                if written.add(vehicle, stamp):
                    spool.write(agency, message, source="swiftly")
        except OSError as error:
            raise SpoolWriteError(error.errno, f"spool write failed: {error}") from error
        fresh[f"{agency} Swiftly"] += new

        recheck = SWIFTLY_RECHECK_SECONDS.get(agency)
        if recheck and new * 2 < len(reports) and budget.recheck(time.monotonic()):
            due = now + recheck


def stalled_feeds(silent: Counter[str], counted: Counter[str], names: list[str]) -> list[str]:
    """Tally one finished file against the silence counters, naming any feed now stalled.

    Only ever called for a file that had something in it, so at least one feed
    is known alive. A feed contributing nothing to such a file is therefore
    silent while another is delivering, which is a fault rather than a quiet
    hour. Both feeds silent together is a different fault, and the rotator
    catches that one, because no file is produced at all for it to appear in.

    The rotator asks the same of each source of a feed, by the reports it
    delivered that it had not delivered before.

    Mutates `silent`, which is the caller's memory across files.
    """
    for name in names:
        silent[name] = 0 if counted.get(name) else silent[name] + 1
    return [name for name in names if silent[name] >= SILENT_FILES]


async def rotator(spool: RotatingFile, stopping: asyncio.Event, fresh: Counter[str]) -> None:
    """Close, compress and hand over the open file every ROTATE_SECONDS.

    Also the only thing that notices total silence. The spool opens a file on
    the first message rather than on a clock, so when nothing is arriving there
    is no file, nothing ever falls due, and every line below is skipped. That is
    what made sixteen missing hours look exactly like a working recorder with
    nothing to say.

    `fresh` is how many reports each source has delivered since the last file
    that it had not delivered before. It is emptied here with each file.
    """
    agencies = list(routes.FEEDS)
    recorded = ("websocket", "Swiftly") if SWIFTLY_API_KEY else ("websocket",)
    sources = [f"{agency} {source}" for agency in agencies for source in recorded]
    silent: Counter[str] = Counter()
    alarmed: set[str] = set()
    last_delivery = time.monotonic()

    while not stopping.is_set():
        await asyncio.sleep(CHECK_SECONDS)
        if not spool.due():
            if time.monotonic() - last_delivery >= ALARM_SECONDS:
                logger.error(
                    "nothing from either feed in %d min, raising the alarm",
                    int(ALARM_SECONDS // 60),
                )
                await heartbeat(
                    "/fail", f"no messages from either feed in {int(ALARM_SECONDS // 60)}m"
                )
                # Reset, so a long outage reports every ALARM_SECONDS rather
                # than once. A watcher hearing nothing further cannot tell a
                # continuing outage from a recovery it missed.
                last_delivery = time.monotonic()
            continue

        finished, counted = spool.close()
        last_delivery = time.monotonic()
        if finished is None:
            continue
        # Taken with the file, before anything is awaited, so that both count
        # the same five minutes.
        delivered = Counter(fresh)
        fresh.clear()

        # In a thread because compressing a five-minute file can stall the loop
        # if run inline while both feeds are reading.
        shipped = await asyncio.to_thread(compress, finished)
        tally = ", ".join(f"{name}={count}" for name, count in sorted(counted.items()))
        new = ", ".join(f"{source}={delivered[source]}" for source in sources)
        logger.info("finished %s (%s), new reports: %s", shipped.name, tally, new)

        stalled = stalled_feeds(silent, counted, agencies)
        quiet = stalled_feeds(silent, delivered, sources)
        for source in sorted(alarmed.difference(quiet)):
            logger.info("%s is delivering again", source)
        alarmed.intersection_update(quiet)
        unannounced = [source for source in quiet if source not in alarmed]
        # A feed with nothing written is reported with every file. A source
        # that has stopped while the other still records its feed is reported
        # once: the watcher then goes back to up, so the other source failing
        # later raises an alarm of its own instead of adding to one already up.
        if stalled or unannounced:
            # Deliberately not gating the ordinary heartbeat on both feeds being
            # healthy: a thirty-second rail reconnect would then raise an alarm.
            names = ", ".join(stalled + quiet)
            logger.error("nothing new from %s in %d files, raising the alarm", names, SILENT_FILES)
            # Counted as raised only when the watcher got it. A source's alarm
            # is sent once, so one lost on the way has to be sent again.
            if await heartbeat("/fail", f"stalled ({SILENT_FILES} files): {names}"):
                alarmed.update(unannounced)
        else:
            # After compressing, not before, so a heartbeat means the whole
            # chain worked rather than just the socket. A compressor that had
            # started failing would otherwise stay invisible until the disk
            # filled.
            await heartbeat(body=f"still nothing new from {', '.join(quiet)}" if quiet else "")


async def record() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    recover_orphans(DATA_DIR)

    spool = RotatingFile(DATA_DIR, ROTATE_SECONDS)

    # Ctrl-C sends SIGINT, a service manager sends SIGTERM, and Python turns
    # neither into anything asyncio.wait_for reliably breaks out of. Both set a
    # flag the loops above check instead.
    stopping = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stopping.set)

    listed = ", ".join(f"{len(codes)} {agency}" for agency, (codes, _) in routes.FEEDS.items())
    logger.info("recording %s to %s/ (rotate=%ds)", listed, DATA_DIR, ROTATE_SECONDS)
    if not SWIFTLY_API_KEY:
        logger.warning("no HOWLATE_SWIFTLY_API_KEY, a websocket outage will go unrecorded")

    # What has been written for each feed, shared by its two sources so that a
    # report both deliver is written once.
    written = {agency: Seen() for agency in routes.FEEDS}
    fresh: Counter[str] = Counter()
    budget = SwiftlyBudget(time.monotonic()) if SWIFTLY_API_KEY else None

    try:
        # Each feed swallows its own network errors, so anything reaching here
        # is a bug or local disk failure (SpoolWriteError). Letting it take the
        # group down and be restarted is the right answer; limping along
        # half-connected, quietly recording half the network, is not.
        async with asyncio.TaskGroup() as group:
            for agency, (codes, _) in routes.FEEDS.items():
                group.create_task(feed(agency, codes, spool, stopping, written[agency], fresh))
                if budget is not None:
                    group.create_task(
                        swiftly(agency, spool, stopping, written[agency], fresh, budget)
                    )
            group.create_task(rotator(spool, stopping, fresh))
    except BaseException as error:
        if not isinstance(error, (KeyboardInterrupt, asyncio.CancelledError)):
            cause = error.exceptions[0] if isinstance(error, BaseExceptionGroup) else error
            logger.critical("recorder aborted: %s: %s", type(cause).__name__, cause)
            await heartbeat("/fail", f"recorder crashed: {type(cause).__name__}: {cause}")
        raise
    finally:
        # Runs on a stop signal and on any error, so the file in progress is
        # finished rather than left looking like it is still being written.
        # Compressed inline: there may be no loop left to await a thread on.
        logger.info("stopping recorder")
        try:
            finished, _ = spool.close()
            if finished is not None:
                compress(finished)
        except OSError as error:
            # Keep the original failure visible; recover_orphans() will pick up
            # the .raw file once disk space is restored.
            logger.error("shutdown flush/compress failed: %s", error)


def main() -> None:
    log.configure("record")
    asyncio.run(record())


if __name__ == "__main__":
    main()
