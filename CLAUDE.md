# HowLate

Records where LA Metro's buses and trains actually are, grades every scheduled
stop against the timetable, and publishes the resulting JSON datasets to
Cloudflare R2 (`data.howlate.la`).

## Layout

```
collector/   Runs on the VM. Holds Metro's two live feeds open and writes
             everything to gs://howlate-raw. The only part where a failure
             loses data for good.
pipeline/    Runs elsewhere. Reads the raw archive, writes graded arrivals and
             published JSON to gs://howlate-derived and Cloudflare R2.
docs/        Short Architecture Decision Records (ADRs).
```

Each package installs on its own. Never add a pipeline dependency to
`collector/pyproject.toml`, because that puts it on the collector VM.

## Commands

```bash
python3.14 -m venv .venv
.venv/bin/pip install -e collector -e "pipeline[test]" ruff==0.17.4 mypy==2.4.1
.venv/bin/python collector/tests/test_collector_unit.py
.venv/bin/python collector/tests/test_lifecycle.py
.venv/bin/python collector/tests/test_record.py
.venv/bin/python -m pytest pipeline/tests -q
.venv/bin/ruff check .
.venv/bin/ruff format --check .
.venv/bin/mypy --ignore-missing-imports --python-version 3.14 collector/src pipeline/src
```

## Rules that protect the data

- The raw archive is append-only. Nothing outside `collector/` writes to
  `gs://howlate-raw`, and nothing anywhere deletes from it.
- Everything in `gs://howlate-derived` can be rebuilt from the raw archive, so
  it is safe to overwrite. A rerun of one day must replace only that day.
- Every scheduled time goes through `America/Los_Angeles` and the service day,
  never the machine's clock or the UTC day.
- Comments explain why, with the measurement that justified the choice. Keep
  that style when editing.

## Rules that protect the bill

- Never download the raw archive to a laptop, a CI runner, or any machine
  outside Google Cloud. Cloud Storage charges $0.12 per GiB for it, plus $0.02
  per GB for days older than 30 days. In November 2026, three days of local
  `arrivals` and `backfill` runs cost $22.60 in a project that costs about $2 a
  month.
- This covers `arrivals` and `backfill` without `--raw-dir`, and
  `gcloud storage cp`, `gcloud storage rsync`, and `gsutil` on
  `gs://howlate-raw`.
- Grading that needs the archive runs on the backfill VM, which reads for free.
  Use `pipeline/deploy/backfill-vm.sh`.
- The pipeline refuses these downloads outside Google Cloud. Never pass
  `--allow-egress`. Only the owner uses it, by hand. If a task seems to need
  it, stop and ask the owner.
- Local work uses the fixture days in `pipeline/tests/` or raw files the owner
  already holds, with `--raw-dir` and `--no-upload`.
- The decision is recorded in
  `docs/adr/0001-refuse-raw-downloads-outside-google-cloud.md`.

## How work ships

- Use conventional git branch names (`feat/`, `fix/`, `refactor/`, `chore/`,
  `docs/`, `test/`). Do not use version numbers in branch names.
- Never commit or push directly to `main`. Open a PR to `main` and merge only
  with the owner's approval.
- Write commit subjects in the imperative at 50 characters or fewer, with a 1 to
  5 bullet body explaining what changed and why. Add no AI attribution to
  commits, PRs, issues, or docs.
- Project review rules are in `REVIEW.md`.
