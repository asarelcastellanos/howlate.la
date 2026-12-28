# Analysis scripts

One-off measurement and verification scripts for the raw archive and graded
Parquet outputs. None of these write to `gs://howlate-raw` or production site
prefixes.

| Script | Purpose |
| --- | --- |
| `count_positions.py` | Count raw vehicle position records for a service day. |
| `hash_day.py` | Grade one day and emit order-independent column hashes to compare two git refs. |
| `hide_and_compare.py` | Measure bus stop interpolation error by hiding observed stops and comparing estimates (run directly with `grade`/`summarise` subcommands and `--raw-dir`, not via `backfill-vm.sh --script`). |
| `rail_runs.py` | Rebuild rail vehicle runs from lat/lon and classify reported `trip_id` mismatches. |
| `rail_hide_and_compare.py` | Validate position-based rail matching accuracy on trusted rail runs. |
| `rail_regrade.py` | Compare a service day graded with `railmatch.ENABLED` off vs on (no upload). |
| `commute_build.py` | Run a full 56-day commute build and report file counts, sizes, time, and peak memory. |
| `commute_check.py` | Cross-check delta-encoded commute files against raw graded arrivals. |
| `commute_sizing.py` | Measure commute file size distributions across grouping strategies. |

## Running against the archive

Run archive scripts on the in-region Spot VM (free GCS reads) rather than from a
laptop:

```bash
bash pipeline/deploy/backfill-vm.sh --script pipeline/scripts/<name>.py \
  <git-ref> <first-day> <last-day>
```

Outputs upload under `gs://howlate-derived/logs/scripts/<name>/<run-id>/<day>/`.
