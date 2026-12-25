"""Records Metro's two live feeds, from Swiftly and from Metro's websocket.

Run it with:  .venv/bin/python -m howlate_collector.record
Stop it with: Ctrl-C

routes.py says which lines to ask for, spool.py owns the file being written to.
This module owns the connections, the clock, and the heartbeat. It never talks
to Cloud Storage; upload.py picks up from the spool directory on its own.

Three tasks run side by side: one per feed holding Metro's websocket open, plus
a rotator holding the clock. With a Swiftly key set there is a fourth and fifth,
one per feed, which poll Swiftly for the same vehicles. Swiftly is then what
gets recorded, and a feed's websocket is recorded only while Swiftly is
delivering nothing for it.
Rotation is a separate task rather than something the feeds do between messages,
because a file must keep closing on schedule even while a connection is down. A
feed that cannot reconnect must not be able to strand the data the other feed is
still writing.

Everything here judges a feed by what it delivers, never by whether it is
connected. A socket that is open and quiet is treated as broken and replaced,
and silence from both feeds at once raises the alarm on its own rather than
waiting for a file that will never be written. Both rules exist because the
opposite was assumed once and cost a day of collection.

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
from collections import Counter, deque

import requests
import websockets

from howlate_collector import log, routes
from howlate_collector.spool import DATA_DIR, RotatingFile, compress, recover_orphans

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

# How many files in a row one feed may contribute nothing to before it is
# treated as broken rather than merely quiet. Three files is fifteen minutes,
# far longer than any reconnection.
SILENT_FILES = 3

# A monitoring service, pinged once per finished file. Unset, the recorder
# behaves identically and simply goes unwatched. Kept in the environment because
# the URL is effectively a password.
HEARTBEAT_URL = os.environ.get("HOWLATE_HEARTBEAT_URL", "")

# Swiftly is where Metro's websocket gets its data, and it has stayed up while
# the websocket was down for a day. Unset, the recorder never polls it and
# records the websocket alone.
SWIFTLY_API_KEY = os.environ.get("HOWLATE_SWIFTLY_API_KEY", "")

# How long Swiftly may deliver nothing new for a feed before that feed's
# websocket is recorded in its place. Far shorter than STALE_SECONDS because
# being wrong here costs a few duplicate records, where waiting costs minutes
# nobody can get back.
WEBSOCKET_AFTER_SECONDS: float = 60

# Swiftly allows 180 requests per 15 minutes, counted across both feeds and
# every endpoint together. Four are left unspent, because a request that waits
# for room here is only late, and one Swiftly has to refuse should not be sent.
SWIFTLY_WINDOW_SECONDS: float = 15 * 60
SWIFTLY_BUDGET = 176

# Seconds between polls of each feed, measured against 15 minutes of every
# rebuild Swiftly published on 24 December 2026. Buses report as one batch every
# 10 to 11 seconds, so 10 seconds with the recheck below kept 98.9% of their
# reports in 98 requests. Trains report one at a time about every 5 seconds, so
# no interval the budget affords keeps them all: 13 seconds kept 47.7% of their
# reports and 99.4% of their stops in 69 requests.
SWIFTLY_POLL_SECONDS: dict[str, float] = {routes.BUS_AGENCY: 10, routes.RAIL_AGENCY: 13}

# How soon to look again when a poll shows under half the fleet has reported
# since the poll before, which means it landed just ahead of the batch. Buses
# only: trains do not report as a batch, and the recheck kept nothing more of
# them in the same measurement.
SWIFTLY_RECHECK_SECONDS = {routes.BUS_AGENCY: 2.5}

# How long every feed stays away from Swiftly after it refuses one request.
SWIFTLY_REFUSED_SECONDS: float = 60


async def heartbeat(suffix: str = "", body: str = "") -> None:
    """Report in, so that silence from this machine is itself an alarm.

    Nothing inside a process can notice its own absence, or that it is still
    connected to a feed which quietly stopped sending. An outside watcher that
    expects a ping every five minutes can notice both.

    Failures are swallowed. A missed ping is worth an alert; it is not worth
    interrupting collection over.
    """
    if not HEARTBEAT_URL:
        return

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


class SpoolWriteError(OSError):
    """Raised when writing a received frame to local disk fails (e.g. ENOSPC).

    Kept distinct from network errors so feed() does not swallow disk exhaustion
    as a WebSocket disconnect and silently reconnect in a loop.
    """


async def feed(
    agency: str,
    codes: list[str],
    spool: RotatingFile,
    stopping: asyncio.Event,
    delivered: dict[str, float],
) -> None:
    """Keep one feed connected and delivering, and write what Swiftly is not covering.

    `delivered` holds when Swiftly last delivered something new for each feed.
    While that is recent the websocket stands by: still connected and still
    watched, so it is ready the moment Swiftly stops, but not written, because
    it carries the same reports and would double the archive.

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
    standing_by = False

    # Connections drop: Metro restarts, a socket goes idle at 4am. Any of those
    # would otherwise be the end of a month-long collection.
    while not stopping.is_set():
        try:
            # close_timeout defaults to ten seconds, spent politely waiting for
            # Metro to acknowledge a disconnect it never acknowledges. We are
            # only ever reading, so there is nothing to lose by not waiting.
            async with websockets.connect(url, close_timeout=1) as socket:
                logger.info("[%s] connected", agency)
                backoff = 1.0
                last_message = time.monotonic()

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
                    covered = last_message - delivered[agency] < WEBSOCKET_AFTER_SECONDS
                    if covered != standing_by:
                        standing_by = covered
                        if covered:
                            logger.info("[%s] Swiftly delivering, websocket standing by", agency)
                        else:
                            logger.warning(
                                "[%s] nothing new from Swiftly in %.0fs, recording from the websocket",
                                agency,
                                WEBSOCKET_AFTER_SECONDS,
                            )
                    if covered:
                        continue
                    try:
                        spool.write(agency, message)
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
                "[%s] lost connection (%s), retrying in %.1fs",
                agency,
                type(error).__name__,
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
    for the full window after that polls at half speed with no rechecks. A
    refusal during that time doubles the stay, up to a full window.

    No await in here, which is what lets two feeds share it without a lock.
    """

    def __init__(self) -> None:
        self._sent: deque[float] = deque()
        self._resume = 0.0
        self._slow_until = 0.0
        self._stay = SWIFTLY_REFUSED_SECONDS

    def spare(self, now: float) -> int:
        """How many more requests fit in the window ending now."""
        while self._sent and now - self._sent[0] >= SWIFTLY_WINDOW_SECONDS:
            self._sent.popleft()
        return SWIFTLY_BUDGET - len(self._sent)

    def wait(self, now: float) -> float:
        """Seconds until a request may be sent. Zero means one may go now."""
        if now < self._resume:
            return self._resume - now
        if self.spare(now) > 0:
            return 0.0
        return self._sent[0] + SWIFTLY_WINDOW_SECONDS - now

    def sent(self, now: float) -> None:
        self._sent.append(now)

    def slowed(self, now: float) -> bool:
        return now < self._slow_until

    def refused(self, now: float) -> float:
        """Stay away from Swiftly, and return for how long.

        Zero when already staying away. Both feeds can have a request in flight
        when the first is refused, and the second refusal is the same event.
        """
        if now < self._resume:
            return 0.0
        if not self.slowed(now):
            self._stay = SWIFTLY_REFUSED_SECONDS
        stay = self._stay
        self._resume = now + stay
        self._slow_until = self._resume + SWIFTLY_WINDOW_SECONDS
        self._stay = min(stay * 2, SWIFTLY_WINDOW_SECONDS)
        return stay


def fetch_swiftly(url: str) -> dict[str, str]:
    """One poll of Swiftly: every vehicle on a trip, as its own message, by vehicle.

    Swiftly answers with the whole fleet at once, where the websocket sends one
    vehicle per message. Splitting it here gives the archive the same line per
    vehicle either way, so nothing downstream needs to know which it is reading.
    Vehicles with no trip are left out, as the websocket leaves them out. Each
    message gets the `route_code` Metro adds to its own, which is the routeId up
    to the first dash, so both sources put the same fields in the archive. A
    trip with no routeId is recorded without one rather than dropped.
    """
    response = requests.get(url, headers={"Authorization": SWIFTLY_API_KEY}, timeout=10)
    if response.status_code == 429:
        raise SwiftlyRefused
    response.raise_for_status()
    messages: dict[str, str] = {}
    for entity in response.json().get("entity", []):
        trip = entity.get("vehicle", {}).get("trip")
        if trip is None:
            continue
        if "routeId" in trip:
            entity["route_code"] = trip["routeId"].split("-")[0]
        messages[entity["id"]] = json.dumps(entity, separators=(",", ":"))
    return messages


async def swiftly(
    agency: str,
    spool: RotatingFile,
    stopping: asyncio.Event,
    delivered: dict[str, float],
    budget: SwiftlyBudget,
) -> None:
    """Record one feed from Swiftly, on a clock both feeds share a budget for.

    A poll returns every vehicle's newest report, so a vehicle that has not
    reported since the poll before comes back unchanged. `delivered` is told
    only when something has changed, which is how feed() knows the websocket is
    not needed. A poll that succeeds and brings nothing new is Swiftly
    connected, not Swiftly working.
    """
    url = routes.swiftly_url(agency)
    latest: dict[str, str] = {}
    # The budget's count starts empty with the process while Swiftly's does not,
    # so the first poll waits a whole interval. A recorder that keeps restarting
    # then asks no more often than one that keeps running.
    due = time.monotonic() + SWIFTLY_POLL_SECONDS[agency]

    while not stopping.is_set():
        now = time.monotonic()
        wait = max(due - now, budget.wait(now))
        if wait > 0:
            await asyncio.sleep(min(wait, CHECK_SECONDS))
            continue

        budget.sent(now)
        slowed = budget.slowed(now)
        # From when this poll was sent, not from when it came back, so a slow
        # answer does not stretch the interval.
        due = now + SWIFTLY_POLL_SECONDS[agency] * (2 if slowed else 1)

        try:
            messages = await asyncio.to_thread(fetch_swiftly, url)
        except SwiftlyRefused:
            stay = budget.refused(time.monotonic())
            if stay:
                logger.error("Swiftly refused a request (429), staying away for %.0fs", stay)
                await heartbeat("/fail", f"Swiftly refused a request (429), away {stay:.0f}s")
            continue
        except Exception as error:
            logger.warning("[%s] Swiftly poll failed (%s: %s)", agency, type(error).__name__, error)
            continue

        try:
            for message in messages.values():
                spool.write(agency, message, source="swiftly")
        except OSError as error:
            raise SpoolWriteError(error.errno, f"spool write failed: {error}") from error

        changed = sum(message != latest.get(vehicle) for vehicle, message in messages.items())
        latest = messages
        if changed:
            delivered[agency] = time.monotonic()

        recheck = SWIFTLY_RECHECK_SECONDS.get(agency)
        # Rechecks spend only what the ordinary polls leave over, so a feed
        # that has stopped changing cannot take the other feed's requests.
        if (
            recheck
            and changed * 2 < len(messages)
            and not slowed
            and budget.spare(time.monotonic()) > len(routes.FEEDS)
        ):
            due = now + recheck


def stalled_feeds(silent: Counter[str], counted: Counter[str], agencies: list[str]) -> list[str]:
    """Tally one finished file against the silence counters, naming any feed now stalled.

    Only ever called for a file that had something in it, so at least one feed
    is known alive. A feed contributing nothing to such a file is therefore
    silent while another is delivering, which is a fault rather than a quiet
    hour. Both feeds silent together is a different fault, and the rotator
    catches that one, because no file is produced at all for it to appear in.

    Mutates `silent`, which is the caller's memory across files.
    """
    for agency in agencies:
        silent[agency] = 0 if counted.get(agency) else silent[agency] + 1
    return [agency for agency in agencies if silent[agency] >= SILENT_FILES]


async def rotator(spool: RotatingFile, stopping: asyncio.Event) -> None:
    """Close, compress and hand over the open file every ROTATE_SECONDS.

    Also the only thing that notices total silence. The spool opens a file on
    the first message rather than on a clock, so when nothing is arriving there
    is no file, nothing ever falls due, and every line below is skipped. That is
    what made sixteen missing hours look exactly like a working recorder with
    nothing to say.
    """
    agencies = list(routes.FEEDS)
    silent: Counter[str] = Counter()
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

        # In a thread because compressing fifty megabytes takes a couple of
        # seconds, and doing it here would stall both feeds for that long.
        shipped = await asyncio.to_thread(compress, finished)
        tally = ", ".join(f"{name}={count}" for name, count in sorted(counted.items()))
        logger.info("finished %s (%s)", shipped.name, tally)

        stalled = stalled_feeds(silent, counted, agencies)
        if stalled:
            # Deliberately not gating the ordinary heartbeat on both feeds being
            # healthy: a thirty-second rail reconnect would then raise an alarm.
            logger.error(
                "nothing from %s in %d files, raising the alarm",
                ", ".join(stalled),
                SILENT_FILES,
            )
            await heartbeat("/fail", f"stalled feeds ({SILENT_FILES} files): {', '.join(stalled)}")
        else:
            # After compressing, not before, so a heartbeat means the whole
            # chain worked rather than just the socket. A compressor that had
            # started failing would otherwise stay invisible until the disk
            # filled.
            await heartbeat()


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

    # Swiftly has delivered nothing yet, so the websocket is recorded until it does.
    delivered = dict.fromkeys(routes.FEEDS, float("-inf"))
    budget = SwiftlyBudget()

    try:
        # Each feed swallows its own network errors, so anything reaching here
        # is a bug or local disk failure (SpoolWriteError). Letting it take the
        # group down and be restarted is the right answer; limping along
        # half-connected, quietly recording half the network, is not.
        async with asyncio.TaskGroup() as group:
            for agency, (codes, _) in routes.FEEDS.items():
                group.create_task(feed(agency, codes, spool, stopping, delivered))
                if SWIFTLY_API_KEY:
                    group.create_task(swiftly(agency, spool, stopping, delivered, budget))
            group.create_task(rotator(spool, stopping))
    except BaseException as error:
        if not isinstance(error, (KeyboardInterrupt, asyncio.CancelledError)):
            logger.critical("recorder aborted: %s", error)
            await heartbeat("/fail", f"recorder crashed: {type(error).__name__}: {error}")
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
