# Data contract schemas

Strict JSON Schema (draft 2020-12) definitions for every JSON file published by
the pipeline under `gs://howlate-derived/site/` and Cloudflare R2
(`https://data.howlate.la`).

| Schema | Published file | Contents |
| --- | --- | --- |
| `current.schema.json` | `site/current.json` | Atomic pointer (`run`, `prefix`, `files`, `previous`). |
| `status.schema.json` | `status.json` | Network totals, coverage, estimated arrivals, date range. |
| `index.schema.json` | `index.json` | Every bus and rail line with headline delay and on-time metrics. |
| `line.schema.json` | `lines/<line>.json` | Per-direction hour-of-week profile and per-stop daypart cells. |
| `network.schema.json` | `network.json` | Network-wide, bus, and rail hour-of-week profiles, plus bus and rail delays for the latest seven service dates. |
| `health.schema.json` | `health.json` | Rolling 14-day grading status and newest day's invariant checks. |
| `commute/index.schema.json` | `commute/index.json` | Index of 56-day commute route slices and window bounds. |
| `commute/stops.schema.json` | `commute/stops.json` | Bus stop coordinates and names (`[stop_id, name, lat, lon]`). |
| `commute/slice.schema.json` | `commute/<line>-<dir>-<day_type>.json` | Delta-encoded observed and scheduled travel times per trip pattern. |

## Enforcement

- **CI (`pipeline/tests/test_contract.py`):** Validates every built site and
  commute file against its schema, and mutates every object (renaming and adding
  fields) to prove `additionalProperties: false` catches drift.
- **Runtime (`pipeline/src/howlate_pipeline/validate.py`):** Runs a
  zero-dependency structural check before `aggregate.upload()` so malformed
  output aborts before touching GCS or R2.
