# Pipeline

Turns the raw vehicle-position archive (`gs://howlate-raw`) into graded daily
Parquet tables and published JSON datasets (`gs://howlate-derived` and
Cloudflare R2).

## Commands

```bash
python -m howlate_pipeline arrivals --service-date YYYY-MM-DD
python -m howlate_pipeline aggregate --from-bucket
python -m howlate_pipeline backfill --from YYYY-MM-DD --to YYYY-MM-DD
python -m howlate_pipeline daily
python -m howlate_pipeline publish-r2 [--run <run-id>]
```

- `arrivals` grades one LA service day (reading 3 UTC partitions) into versioned
  Parquet plus `report.json`. Safe to rerun: replaces only that date.
- `aggregate` summarizes all finished days of layout `v2` into JSON files plus
  56-day `commute/` slices, validates them, and publishes atomically under
  `site/runs/<run-id>/` before swapping `site/current.json` with
  `if_generation_match`.
- `backfill` runs `arrivals` over a date range, skipping days whose
  `report.json` already exists.
- `daily` runs on Cloud Run every morning at **08:00 Pacific**: catches up the
  last 7 days through yesterday, clears raw cache, runs `aggregate`, copies to
  R2, probes the public URL, and pings the heartbeat.
- Local runs use `--raw-dir`, `--gtfs-dir`, and `--no-upload`.

## Storage layout

```
gs://howlate-raw/
  vehicle_positions/dt=YYYY-MM-DD/hh=HH/vehicle_positions-<ts>.jsonl.gz
  gtfs/gtfs_{bus,rail}-<date>-<fingerprint>.zip

gs://howlate-derived/
  arrivals/v2/service_date=YYYY-MM-DD/part-0.parquet
  trips/v2/service_date=YYYY-MM-DD/part-0.parquet
  reports/v2/service_date=YYYY-MM-DD/report.json       # commit marker (written last)
  site/runs/<UTC>-<hex>/{index,status,network,health}.json
  site/runs/<UTC>-<hex>/lines/<line>.json
  site/runs/<UTC>-<hex>/commute/{index,stops,<line>-<dir>-<day_type>}.json
  site/current.json                                    # atomic pointer (keeps 3 runs)
```

## Egress guard and backfill VM

Outside Google Cloud, `arrivals`, `backfill`, and `daily` refuse to download
uncached raw vehicle positions from `gs://howlate-raw` to prevent $0.12/GiB
egress charges.

Run archive backfills or one-off analysis scripts in-region on a temporary Spot
VM (free GCS reads, Python 3.14, hashed `requirements.lock`):

```bash
bash pipeline/deploy/backfill-vm.sh <git-ref> <first-day> <last-day>
bash pipeline/deploy/backfill-vm.sh --script pipeline/scripts/count_positions.py \
  <git-ref> <first-day> <last-day>
```

Delete the powered-off VM after each run so its disk does not keep billing:

```bash
gcloud compute instances delete howlate-backfill --zone us-west1-b
```

## Grading, quality checks, and rail matching

- Every scheduled stop gets one row, whether observed or not, so coverage is
  measured accurately. Trip origins are marked `is_origin` and excluded from
  arrival delay aggregates; final stops fall back to the last approach report;
  unobserved mid-route bus stops are linearly interpolated (`source =
  'interpolated'`) and tracked via `est` / `estimated_arrivals`.
- On-time is `-60s` to `+300s` (inclusive) at every scheduled stop.
- Each graded day writes `report.json` with statistical checks (`matched_rate`,
  `coverage`, `explained_pct`, `explained_lines`, `rail_misfit_pct`, `feeds`,
  `silent_lines`, `absurd_pct`). Binding check failures exit `2` while still
  saving the day; `health.json` publishes the newest 14 days.
- Position-based rail matching (`railmatch.py`) is switched off
  (`railmatch.ENABLED = False`), so `rail_misfit_pct` is advisory.

## Data contract and commute slices

Every published JSON shape has a strict draft 2020-12 JSON Schema in
`pipeline/schemas/` (`index`, `status`, `line`, `network`, `health`, `current`,
and `commute/{index,stops,slice}`), enforced by
`pipeline/tests/test_contract.py` (including rename and extra-key mutations).

The `week` array in `network.json` covers seven Los Angeles service dates
through `status.last_day`. Each date reports bus and rail separately. The median
uses measured arrivals, including estimates, and excludes trip origins. Positive
seconds mean late. A null median means no measurements. Scheduled counts remain
available for untimed stops, so `n` over `sched` is the day's coverage, and
`est` is the part of `n` that is estimated. Missing dates have zero counts.

Before `aggregate.upload()` runs in production, `validate.py` performs a
zero-dependency structural check (required keys, types, finite floats, coverage
bounds), and commute slices are
gated on the 450 KB gzipped size limit, safe filenames, and non-empty day types.
Any failure aborts upload and skips the R2 copy, leaving the previous valid run
live.

## Publishing to Cloudflare R2

`daily` mirrors the current run from `gs://howlate-derived` to R2 (`howlate`,
served via `https://data.howlate.la` with zero egress), swaps
`site/current.json` last, prunes old runs (skipping prune if reading the old R2
pointer fails with a transport/5xx error), and runs an external HTTP probe
checking that `last_day` is within 3 days of today in Los Angeles.

| Environment variable | Purpose |
| --- | --- |
| `R2_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` |
| `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | R2 API token with write access |
| `R2_BUCKET` | Optional, defaults to `howlate` |
| `R2_REQUIRED` | Non-falsy value fails `daily` if R2 or public URL settings are missing |
| `R2_PUBLIC_URL` | `https://data.howlate.la` for the post-publish external freshness probe |

CORS rules live in `pipeline/deploy/r2-cors.json` and
`pipeline/deploy/r2-cors.wrangler.json`.

## Runtime hardening and observability

- **Structured logging (`log.py`):** `__main__.py` logs lifecycle events to
  stderr as Cloud-Logging-compatible JSON on Cloud Run (`CLOUD_RUN_JOB` /
  `K_SERVICE` or `HOWLATE_LOG_FORMAT=json`) and readable lines locally.
- **GCS retries (`gcs.py`):** Blob downloads, uploads, and deletes use
  `DEFAULT_RETRY` with a 120s timeout; `aggregate.upload()` uploads site files
  with an 8-worker thread pool before swapping `site/current.json`.
- **Memory and atomicity:** `daily` calls `backfill.clear_raw_cache()` before
  `build_site()` to free ~2 GB on Cloud Run's 16 GiB `tmpfs`. Parquet and JSON
  write to `.partial` before atomic replace; DuckDB connections close in
  `finally:`.
- **Heartbeats:** `heartbeat()` makes up to 3 attempts on delivery errors;
  callers redact URLs, `gs://`/`s3://` paths, and emails from error bodies
  before sending pings.
