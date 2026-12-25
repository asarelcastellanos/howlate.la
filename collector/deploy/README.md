# Deploying the collector

Operational runbook for `howlate-collector`. For code architecture, start at
`collector/src/howlate_collector/__init__.py`.

## Machine and paths

| Setting | Value |
| --- | --- |
| Instance | `howlate-collector`, `us-west1-b` (`e2-micro`, 2 shared vCPU, 1 GB RAM) |
| Disk | 30 GB `pd-standard` (~26 GB free, ~3 weeks compressed spool buffer) |
| Bucket | `gs://howlate-raw` (`us-west1`, append-only) |
| Code & venv | `/opt/howlate/repo`, `/opt/howlate/python` (Python 3.14), `/opt/howlate/venv` |
| Spool | `/var/lib/howlate/data` |
| Secrets | `/etc/howlate/env` (`root:root`, mode `0600`) |

One `e2-micro` with a 30 GB disk in `us-west1` sits inside Google Cloud's
Always Free compute allowance.

## Prerequisites

1. **Attached VM service account** with write access to `gs://howlate-raw` (no
   key files on disk).
2. **`/etc/howlate/env`** (optional; unset URLs disable that unit's external
   heartbeat):
   ```bash
   HOWLATE_HEARTBEAT_URL=https://hc-ping.com/<record-uuid>
   HOWLATE_UPLOAD_HEARTBEAT_URL=https://hc-ping.com/<upload-uuid>
   HOWLATE_TIMETABLE_HEARTBEAT_URL=https://hc-ping.com/<timetable-uuid>
   HOWLATE_SWIFTLY_API_KEY=<key>
   ```

## Deploying

`setup.sh` is idempotent: it installs `uv` and Python 3.14, rebuilds
`/opt/howlate/venv`, caps `journald` at 500 MB, installs the systemd units, and
restarts them cleanly via `SIGTERM`.

```bash
gcloud compute ssh howlate-collector --zone=us-west1-b --command="
  sudo git -C /opt/howlate/repo fetch origin &&
  sudo git -C /opt/howlate/repo reset --hard origin/main &&
  sudo bash /opt/howlate/repo/collector/deploy/setup.sh
"
```

## Verifying

```bash
sudo journalctl -u howlate-record -n 20 --no-pager
sudo journalctl -u howlate-upload -n 10 --no-pager
ls /var/lib/howlate/data | wc -l    # near 1 (only the active .partial file)
df -h /                             # flat
```

Healthy recorder output names both feeds and finishes a compressed file every 5
minutes:

```
2026-12-14T05:57:49.455174Z INFO    [record] [LACMTA_Rail] connected
2026-12-14T05:57:49.458550Z INFO    [record] [LACMTA] connected
2026-12-14T06:02:49.123456Z INFO    [record] finished vehicle_positions-20261214T055749Z.jsonl.gz (LACMTA=45018, LACMTA_Rail=4333)
```

## Troubleshooting

- **`howlate-timetable` failed, exit 2 (or timetable heartbeat `/fail`):** Metro
  added or dropped routes. Refresh `collector/src/howlate_collector/routes.py`
  with `.venv/bin/python -m howlate_collector.routes`, commit, and redeploy. Do
  not just clear the unit: new routes go unrecorded until redeployed.
- **`howlate-timetable` failed, exit 1:** Transient download error; retries on
  the next 6-hour timer tick.
- **Recorder heartbeat `/fail`:** Either both feeds were silent for 10 minutes,
  one feed missed 3 consecutive 5-minute files, Swiftly refused a request, or a
  local disk write failed (`SpoolWriteError`). Check
  `journalctl -u howlate-record`.
- **Recorder heartbeat went silent:** The VM or `howlate-record` is down.
- **`nothing new from Swiftly in 60s, recording from the websocket`:** Swiftly
  stopped delivering that feed, and the recorder is writing Metro's websocket
  for it until Swiftly delivers again. Lines from Swiftly carry
  `"source":"swiftly"` in the archive and lines from the websocket carry no
  `source`. Without `HOWLATE_SWIFTLY_API_KEY` only the websocket is recorded,
  and an outage of it goes unrecorded.
- **`Swiftly refused a request (429), staying away for 60s`:** Swiftly counted
  more requests than it allows, and the recorder heartbeat reports `/fail`.
  Both feeds stop polling for the time named, then poll at half speed for 15
  minutes. A second refusal in that time doubles the stay, up to 15 minutes.
  Check that nothing else is using the key.
- **`Swiftly poll failed`:** One request failed for a reason other than a 429.
  The next poll runs at its ordinary time.
- **`connected but silent for 5 min, reconnecting`:** Expected watchdog behavior
  when Metro serves a silent socket.
- **Spool growing or upload heartbeat `/fail`:** GCS uploads failed or disk
  crossed 80%. Collection continues with ~3 weeks of local buffer while
  `upload.py` circuit-breaks and backs off up to 5 minutes. Check
  `journalctl -u howlate-upload`.

## Cold storage lifecycle

`raw-lifecycle.json` moves `vehicle_positions/` to Coldline after 30 days and
Archive after 365 days, leaves `gtfs/` on Standard, and never deletes objects.
Validate before applying:

```bash
.venv/bin/python collector/tests/test_lifecycle.py && \
  gcloud storage buckets update gs://howlate-raw --lifecycle-file=collector/deploy/raw-lifecycle.json
```

## Security and resource limits

- No static GCP keys; authenticates via the attached VM service account.
- Runs as system user `howlate` (no login shell) with `NoNewPrivileges=true`,
  `ProtectSystem=strict`, `ProtectHome=true`, `PrivateTmp=true`, and
  `ReadWritePaths=/var/lib/howlate`.
- Memory caps: `MemoryMax=512M` + `OOMScoreAdjust=-500` on `howlate-record`,
  `MemoryMax=256M` on `howlate-upload` and `howlate-timetable`, and
  `SystemMaxUse=500M` on `journald`.
- `/etc/howlate/env` is `root:root` mode `0600`, read by systemd before dropping
  privileges.
