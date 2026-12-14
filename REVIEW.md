# Review rules

Project-specific checks for PRs in `howlate.la`.

## What failure looks like here

- **Lost collection:** The collector stops writing, strands a file in spool, or
  drops a feed without alerting. Cannot be recovered.
- **Silent wrong delays:** Wrong service day, wrong scheduled stop, or wrong
  GTFS revision produces plausible-looking medians.
- **Overstated coverage:** Low-count metrics look robust, or unobserved
  scheduled stops disappear from counts.
- **Damaged reruns:** Regrading one day alters another day or leaves stale
  Parquet files that double-count.
- **Raw archive writes/deletes:** Anything outside `collector/` writes to or
  deletes from `gs://howlate-raw` (applies to review/verification commands too).

## Risk tiers

| Tier | Scope | Depth |
| --- | --- | --- |
| **High** | `collector/`, `.github/workflows/`, IAM/permissions, bucket lifecycle, Parquet layout, anything deleting stored data | Deep; owner reads the diff before merge |
| **Medium** | `pipeline/` logic, `aggregate`/`commute` output, schemas and data contract | Standard |
| **Low** | Docs and comments | Quick |

## Specific checks

- **Container test mount:** The `container` CI job mounts only `pipeline/tests`
  at `/tests`. Tests reading outside `pipeline/tests` must skip only when the
  parent directory is absent, never compute a parent path that may not exist,
  and fail if a file in a present directory is missing.
- **Claims in docs/comments:** Every number, sample vs. whole-day count, and
  claim ("all", "every", "always", "never") must match the code and data.
