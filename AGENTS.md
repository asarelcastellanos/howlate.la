# HowLate

Collects LA Metro live vehicle positions and GTFS timetables, grades scheduled
stops in DuckDB, and publishes daily JSON datasets to `gs://howlate-derived`
and Cloudflare R2 (`data.howlate.la`). A static site shows the vehicles live.

## Layout

- `collector/`: Runs on the `e2-micro` VM; writes to `gs://howlate-raw`. Never
  add pipeline dependencies to `collector/pyproject.toml`.
- `pipeline/`: Runs on Cloud Run and Spot backfill VMs; reads `gs://howlate-raw`,
  writes Parquet and JSON to `gs://howlate-derived` and R2.
- `web/`: SvelteKit site on Cloudflare Pages, deployed by hand. See
  `web/README.md`. CI runs typecheck, both homepage builds, and the offline specs
  (`credits`, `site`, `positions`, `data`, `home`); run the full Playwright suite
  locally before a PR that touches the map or UI.

## Commands

```bash
python3.14 -m venv .venv
.venv/bin/pip install -e collector -e "pipeline[test]" ruff==0.17.4 mypy==2.4.1
.venv/bin/python collector/tests/test_collector_unit.py
.venv/bin/python collector/tests/test_lifecycle.py
.venv/bin/python collector/tests/test_record.py
.venv/bin/python -m pytest pipeline/tests -q
.venv/bin/ruff check . && .venv/bin/ruff format --check .
.venv/bin/mypy --ignore-missing-imports --python-version 3.14 collector/src pipeline/src
```

From `web/`, with Node 24 or newer:

```bash
npm ci
npm run check
VITE_POSITIONS_URL=/ npm run build && VITE_POSITIONS_URL=/ npm test
```

## Non-negotiable rules

- **Append-only raw archive:** Nothing outside `collector/` writes to
  `gs://howlate-raw`, and nothing anywhere deletes from it.
- **Idempotent derived data:** Everything in `gs://howlate-derived` is
  reproducible; rerunning one service day must replace only that day.
- **Timezones:** Every scheduled time uses `America/Los_Angeles` and the
  service day, never UTC day or host clock.
- **No off-GCP raw downloads:** Never download `gs://howlate-raw`
  outside Google Cloud (`$0.12/GiB` egress) and never pass `--allow-egress`.
  Use `pipeline/deploy/backfill-vm.sh` for archive runs, or fixtures with
  `--raw-dir --no-upload` locally.
- **Shipping:** Use conventional branch names (`feat/`, `fix/`, `chore/`,
  `docs/`, `refactor/`, `test/`), open a PR to `main`, and merge only with
  owner approval. Project review rules are in `REVIEW.md`.
- **Public docs:** Anyone can read this repository. Write docs and code comments
  for an outside reader: explain how things work, keep figures approximate, and
  leave out one-day measurements, dated status, and project history.
