"""Turns the raw archive into how late each vehicle actually was.

One row per scheduled stop: where a vehicle was supposed to be, when it actually
got there, and the difference. Runs once a day over the previous service day.

    gtfs.py      picks the timetable that was in force, and reads it
    arrivals.py  matches observations to scheduled stops, computes the delay
    railmatch.py position-based rail trip matcher (currently disabled)
    report.py    the sanity checks, printed on every run
    aggregate.py builds daily JSON datasets and publishes them to GCS
    commute.py   builds 56-day bus commute lookup slices
    labels.py    route, direction, and stop names from GTFS
    health.py    builds health.json from recent daily reports
    validate.py  runtime checks on built JSON before publish
    r2.py        copies published runs to Cloudflare R2 and probes freshness
    backfill.py  grades ranges of service days, skipping days already done
    gcs.py       retry/timeout wrappers for Cloud Storage calls
    log.py       structured logging for Cloud Run and local runs
    __main__.py  the command line

Nothing here writes to the raw bucket. The archive is append-only and this reads
it; a bug in the analysis must never be able to damage the collection.
"""

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

# The bucket the collector writes to. Read-only from here.
RAW_BUCKET = "howlate-raw"

# Where this package's own output goes. Kept apart from the raw archive so that
# nothing here can ever write into the one set of files that cannot be rebuilt.
# Everything in this bucket is derived and can be thrown away and recomputed.
DERIVED_BUCKET = "howlate-derived"

# Every scheduled time in GTFS is an offset from noon minus twelve hours on the
# service day, in local time (see gtfs.day_base), so every conversion in this
# package goes through this zone and never through the machine's own.
ZONE = "America/Los_Angeles"


def pacific_today(now: datetime | None = None) -> date:
    """The calendar date in Los Angeles. The one place a date is read from the clock.

    Cloud Run's clock is UTC, which is a day ahead of Los Angeles from 16:00 to
    24:00 Pacific, so the machine's own date is never the service day. `now` is
    for tests and must be timezone-aware.
    """
    return (now or datetime.now(UTC)).astimezone(ZoneInfo(ZONE)).date()


BUS_AGENCY = "LACMTA"
RAIL_AGENCY = "LACMTA_Rail"
