"""Stream a compact fleet snapshot from the collector's open spool for local previews."""

import json
import time
from pathlib import Path

fleet = {}
ids = {}
current = None
offset = 0
while True:
    now = time.time()
    path = max(Path("/var/lib/howlate/data").glob("vehicle_positions-*.jsonl.partial"), default=None)
    if path and path != current:
        current, offset = path, 0
    if path:
        try:
            with path.open("rb") as spool:
                spool.seek(offset)
                for row in spool:
                    if not row.endswith(b"\n"):
                        break
                    offset += len(row)
                    try:
                        payload = json.loads(row)["payload"]
                        vehicle = payload["vehicle"]
                        stamp = int(vehicle["timestamp"])
                        if stamp < now - 60 or stamp > now + 5:
                            continue
                        code = str(payload["route_code"])
                        key = (code, vehicle["vehicle"]["id"])
                        ident = ids.setdefault(key, len(ids) + 1)
                        point = vehicle["position"]
                        if ident not in fleet or stamp > fleet[ident][2]:
                            fleet[ident] = [ident, code, stamp, point["longitude"], point["latitude"],
                                            vehicle.get("trip", {}).get("directionId")]
                    except (KeyError, ValueError, TypeError):
                        continue
        except FileNotFoundError:
            pass  # Rotation can rename the file between listing and opening.
    fleet = {i: fix for i, fix in fleet.items() if fix[2] >= now - 60}
    print(json.dumps(list(fleet.values()), separators=(",", ":")), flush=True)
    time.sleep(10)
