# Collector

Always-on ingestion package that runs on `howlate-collector` (1 GB `e2-micro`
VM) and writes Metro's live vehicle positions and GTFS timetables to the
append-only archive `gs://howlate-raw`.

## Processes

Four independent systemd units share no memory or IPC, only atomic filename
transitions in `/var/lib/howlate/data/`:

| Module | Schedule | Role |
| --- | --- | --- |
| `record.py` | Continuous | Polls Swiftly for bus (`LACMTA`) and rail (`LACMTA_Rail`) under one shared request budget and stays away after a 429; holds both WebSockets open and detects silent sockets (5 min); writes each report once, from whichever source delivers it first (the last 8 per vehicle are remembered); alarms once when a source delivers nothing new in 3 files; rotates and gzips every 5 min with `fsync()` + `os.replace()`. |
| `upload.py` | Continuous | Streams finished `*.jsonl.gz` files oldest-first to `gs://howlate-raw`, unlinking locally only after GCS confirms. Circuit-breaks and backs off on outages; alerts on failures or disk >= 80%. |
| `timetable.py` | Every 6h | Conditional `GET` (`If-None-Match` + SHA-256 fallback) of Metro's bus/rail GTFS zips, validates with `testzip()`, saves new revisions, and exits `2` on route drift against `routes.py`. |
| `live.py` | Continuous (10s) | Reads the spool, never writes to it, and sends every vehicle's newest position from the last minute to the live map. Makes no request to Swiftly or Metro. Does nothing until `HOWLATE_LIVE_URL` and `HOWLATE_LIVE_TOKEN` are set. |

Shared helpers: `routes.py` (subscribed route list and drift detection),
`spool.py` (file lifecycle and crash recovery), and `log.py` (structured
logging).

## Spool handoff

```
.jsonl.partial  (writing) -> .jsonl.raw  (closed) -> .jsonl.gz.partial  (gzipping) -> .jsonl.gz  (upload.py takes)
```

`collector/pyproject.toml` keeps only 3 runtime dependencies (`websockets`,
`google-cloud-storage`, `requests`) so pipeline libraries never land on the VM.

## Tests

```bash
.venv/bin/python collector/tests/test_collector_unit.py
.venv/bin/python collector/tests/test_lifecycle.py
.venv/bin/python collector/tests/test_record.py
```

For VM setup, systemd units, and troubleshooting, see
[deploy/README.md](deploy/README.md).
