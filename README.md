# HowLate

Records where LA Metro's buses and trains actually are, grades every scheduled
stop against the timetable, and publishes daily reliability JSON datasets to
Cloudflare R2 (`data.howlate.la`).

LA Metro broadcasts live GPS positions for every vehicle every six to seven
seconds, and trip planners discard each reading once the bus passes. HowLate
keeps an append-only archive of every update and grades each service day against
the timetable that was in force that day.

## How it works

```
LA Metro feeds (Swiftly API + 2 WebSockets + GTFS zips)
  |
  v
collector/ (e2-micro VM, 4 systemd units, filesystem queue)
  |  append-only .jsonl.gz every 5 min + versioned GTFS snapshots
  v
gs://howlate-raw (Nearline/Coldline lifecycle, never deleted)
  |  in-region read only (egress guard blocks off-GCP downloads)
  v
pipeline/ (Cloud Run Job at 08:00 PT + Spot backfill VM, DuckDB SQL)
  |  grades 3 UTC partitions -> LA service day -> Parquet + report.json
  |  builds line, network, health, and 56-day commute JSONs + validates
  v
gs://howlate-derived -> Cloudflare R2 (data.howlate.la) + live HTTP probe
```

1. **Collect (`collector/`):** Four isolated systemd units run on a 1 GB
   `e2-micro` VM. `record.py` polls Swiftly for bus and rail under one request
   budget, holds Metro's two WebSockets open, writes each report once from
   whichever source delivers it first, rotates and gzips every 5 minutes, and
   watches for a source that goes quiet. `upload.py` streams finished
   `.jsonl.gz` files to `gs://howlate-raw` with circuit breaking and backoff.
   `timetable.py` snapshots GTFS zips every 6 hours and alerts when Metro adds
   or drops a route. `live.py` reads the spool every 10 seconds and sends each
   vehicle's newest position to the live map.
2. **Grade (`pipeline/`):** Every morning at 08:00 Pacific, a Cloud Run Job
   reads three UTC partitions per service day, picks the matching GTFS snapshot,
   joins observations to scheduled stops in DuckDB, interpolates skipped bus
   stops, and writes versioned Parquet plus a `report.json` quality check.
3. **Publish (`pipeline/`):** The job aggregates graded Parquet into strict
   schema-checked JSON under an immutable `site/runs/<run>/` prefix, swaps
   `site/current.json` with GCS optimistic concurrency control, mirrors the run
   to Cloudflare R2, and probes the live public URL for freshness.

## By the numbers

| Metric | Value |
| --- | --- |
| Lines watched | 120 (114 bus routes, 6 rail lines), since 18 August 2026 |
| Ingestion rate | ~400 updates/sec peak, ~25M records/day |
| Archive growth | ~1.2 GB/day gzipped (from ~15 GB raw text) |
| Daily grading | ~881,000 scheduled stops/day across ~14,600 trips |
| Running cost | ~$1.50/month (mostly GCS storage; VM sits in GCP free tier) |

## Repository layout

```
collector/    Always-on VM recorder, uploader, timetable fetcher, live sender, systemd units
pipeline/     DuckDB grading, aggregation, commute builder, R2 publisher, schemas
```

See [collector/deploy/README.md](collector/deploy/README.md) and
[pipeline/README.md](pipeline/README.md) for deployment and operational details.

## Data notice

Vehicle positions and GTFS timetables are published by LA Metro for developers.
HowLate is not affiliated with LA Metro.

## License

The code is released under the [MIT License](LICENSE).
