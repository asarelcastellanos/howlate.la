# Deploying the collector

Operational runbook for `howlate-collector`. For code architecture, start at
`collector/src/howlate_collector/__init__.py`.

## Machine and paths

| Setting | Value |
| --- | --- |
| Instance | `howlate-collector`, `us-west1-b` (`e2-micro`, 2 shared vCPU, 1 GB RAM) |
| Disk | 30 GB `pd-standard` (~26 GB free, months of compressed spool buffer) |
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
   HOWLATE_LIVE_URL=https://<site>/positions.json
   HOWLATE_LIVE_TOKEN=<the site's INGEST_TOKEN>
   HOWLATE_LIVE_HEARTBEAT_URL=https://hc-ping.com/<live-uuid>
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
ls /var/lib/howlate/data | wc -l    # near 1 (the active .partial file, and swiftly-refused after a 429)
df -h /                             # flat
```

Healthy recorder output names both feeds and finishes a compressed file every 5
minutes:

```
2026-12-27T05:57:49.455174Z INFO    [record] [LACMTA_Rail] connected
2026-12-27T05:57:49.458550Z INFO    [record] [LACMTA] connected
2026-12-27T06:02:49.123456Z INFO    [record] finished vehicle_positions-20261227T055749Z.jsonl.gz (LACMTA=15263, LACMTA_Rail=2022), new reports: LACMTA websocket=15074, LACMTA Swiftly=15175, LACMTA_Rail websocket=1910, LACMTA_Rail Swiftly=955
```

The first two counts are the lines written for each feed. The rest are the
reports each source delivered that it had not delivered before, whichever
source wrote them. The counts shown are what an average 5 minutes held when
the 24 hours from 00:17 UTC on 27 December 2026 were run through the recorder's
filter.

## Troubleshooting

- **`howlate-timetable` failed, exit 2 (or timetable heartbeat `/fail`):** Metro
  added or dropped routes. Refresh `collector/src/howlate_collector/routes.py`
  with `.venv/bin/python -m howlate_collector.routes`, commit, and redeploy. Do
  not just clear the unit: new routes go unrecorded until redeployed.
- **`howlate-timetable` failed, exit 1:** Transient download error; retries on
  the next 6-hour timer tick.
- **Recorder heartbeat `/fail`:** Either both feeds were silent for 10 minutes,
  one feed missed 3 consecutive 5-minute files, one source of a feed delivered
  nothing new in 3 consecutive files, Swiftly refused a request, or a local
  disk write failed (`SpoolWriteError`). Check `journalctl -u howlate-record`.
- **Recorder heartbeat went silent:** The VM or `howlate-record` is down.
- **`nothing new from ... in 3 files, raising the alarm`:** The names are feeds
  (`LACMTA_Rail`) and sources (`LACMTA_Rail websocket`, `LACMTA_Rail Swiftly`).
  A feed is named when nothing was written for it, and the heartbeat reports
  `/fail` with every file until it returns. A source is named when it has
  delivered no report it had not delivered before, whether or not its feed is
  still written. Swiftly answering every poll with reports it has already
  delivered counts as delivering nothing. A source away while the feed's other
  source still records it is reported `/fail` once, and again with the next
  file if that ping did not arrive. The heartbeats after it succeed and carry
  `still nothing new from ...` in their body, so the check goes back to up
  while the source is still away, and the other source failing later raises an
  alarm of its own. One exception: a second source that stops in the file
  right after the first is reported while the check is still down, so it
  sends no notification of its own and is named in the heartbeats that follow.
  `... is delivering again` in the log marks the return. While the websocket is
  away the archive holds what Swiftly delivers, which was 47.2% of train
  reports and 99.4% of bus reports over 24 hours from 00:17 UTC on 27 December
  2026. While Swiftly is away it holds what the websocket delivers, 94.5% and
  98.8%.
- **How the two sources are recorded:** Both are written, each report once,
  from whichever source delivers it first. Lines from Swiftly carry
  `"source":"swiftly"` in the archive and lines from the websocket carry no
  `source`. The recorder remembers the last 8 reports of each vehicle, so a
  report that arrives again after 8 newer ones, or after a restart, can be
  written a second time. Run through the same filter, the 24 hours from 00:17
  UTC on 27 December 2026 had no report written twice and none missed. A
  websocket message that names no vehicle is written as it arrives. One that
  no line can hold, because it is not UTF-8 or has line breaks and is not JSON,
  is passed over, and the log says `passing over messages no line can hold`
  once for that connection. A vehicle Swiftly sends with no id is left out, and
  the log says `left out N vehicles with no id`.
  Without `HOWLATE_SWIFTLY_API_KEY` only the websocket is recorded, and an
  outage of it goes unrecorded.
- **`Swiftly refused a request (429), staying away for 60s`:** Swiftly counted
  more requests than it allows, and the recorder heartbeat reports `/fail`.
  Both feeds stop polling for the time named, and the websocket keeps being
  recorded. Polling then runs at half speed for 15 minutes.
  Each further refusal in that time doubles the stay, up to 15 minutes. The
  refusal is kept in `data/swiftly-refused` and survives a restart. Check that
  nothing else is using the key.
- **`Swiftly poll failed`:** One request failed for a reason other than a 429.
  The next poll runs at its ordinary time.
- **`connected but silent for 5 min, reconnecting`:** Expected watchdog behavior
  when Metro serves a silent socket.
- **`lost connection (...), retrying in ...s`:** Metro's websocket refused or
  closed a connection. The wait doubles from 1 second to 60, give or take a
  fifth, and returns to 1 second only once a message arrives, so a websocket
  that is down is asked about once a minute per feed. The text in brackets is
  the reason given.
- **`send failed (...)` from `howlate-live`:** The live map did not take the
  positions. The wait doubles up to 5 minutes and the next send carries current
  positions. Collection is unaffected. To turn it off, remove `HOWLATE_LIVE_URL`
  from `/etc/howlate/env` and run `sudo systemctl restart howlate-live`.
- **Live heartbeat went silent:** No vehicles reached the live map. The sender
  pings every 5 minutes, and only after a send that carried at least one
  vehicle, so silence means `howlate-live` is down, its sends are failing, or
  the spool holds nothing from the last minute. It never reports `/fail`.
  Check `journalctl -u howlate-live` and the recorder heartbeat.
- **Spool growing or upload heartbeat `/fail`:** GCS uploads failed or disk
  crossed 80%. Collection continues with months of local buffer while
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
  `ReadWritePaths=/var/lib/howlate` on `howlate-record` and `howlate-upload`.
  `howlate-live` and `howlate-timetable` leave out `ReadWritePaths`, so the
  spool is read-only to them.
- Memory caps: `MemoryMax=512M` + `OOMScoreAdjust=-500` on `howlate-record`,
  `MemoryMax=256M` on `howlate-upload` and `howlate-timetable`,
  `MemoryMax=128M` + `OOMScoreAdjust=500` on `howlate-live`, and
  `SystemMaxUse=500M` on `journald`.
- `/etc/howlate/env` is `root:root` mode `0600`, read by systemd before dropping
  privileges.
