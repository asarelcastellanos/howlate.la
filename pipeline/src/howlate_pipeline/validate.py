"""Lightweight, zero-dependency runtime validation for built site JSON files.

Runs in production right before aggregate.upload() so corrupt payloads (NaN/Inf
values, missing required keys, broken shapes) abort publish before anything
reaches Cloud Storage or R2. Full JSON Schema validation against pipeline/schemas/
runs in pytest via jsonschema; this module keeps jsonschema out of the runtime
container lockfile.
"""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any


def _reject_non_finite(value: Any, path: str) -> None:
    if isinstance(value, float) and not math.isfinite(value):
        raise ValueError(f"{path}: non-finite float {value!r}")
    if isinstance(value, dict):
        for k, v in value.items():
            _reject_non_finite(v, f"{path}.{k}")
    elif isinstance(value, list):
        for i, v in enumerate(value):
            _reject_non_finite(v, f"{path}[{i}]")


def _require_keys(doc: Any, keys: tuple[str, ...], name: str) -> dict[str, Any]:
    if not isinstance(doc, dict):
        raise ValueError(f"{name}: expected JSON object, got {type(doc).__name__}")
    missing = [k for k in keys if k not in doc]
    if missing:
        raise ValueError(f"{name}: missing required key(s): {', '.join(missing)}")
    return doc


def _load(out: Path, name: str) -> Any:
    path = out / name
    if not path.exists():
        raise ValueError(f"{name}: expected file is missing")
    doc = json.loads(path.read_text(encoding="utf-8"))
    _reject_non_finite(doc, name)
    return doc


def site_output(out: Path, names: list[str]) -> None:
    """Validate built site files on disk before uploading to GCS/R2.

    Raises ValueError naming the first contract violation found.
    """
    required_top = (
        "index.json",
        "status.json",
        "network.json",
        "health.json",
        "commute/index.json",
        "commute/stops.json",
    )
    for req in required_top:
        if req not in names:
            raise ValueError(f"site build missing required file: {req}")

    idx = _require_keys(
        _load(out, "index.json"), ("first_day", "last_day", "days", "lines"), "index.json"
    )
    if not isinstance(idx["lines"], list):
        raise ValueError("index.json: 'lines' must be a list")

    status = _require_keys(
        _load(out, "status.json"),
        (
            "first_day",
            "last_day",
            "days",
            "scheduled_stops",
            "measured_arrivals",
            "estimated_arrivals",
            "coverage_pct",
            "lines",
            "trips",
        ),
        "status.json",
    )
    cov = status["coverage_pct"]
    if isinstance(cov, bool) or not isinstance(cov, (int, float)) or not (0.0 <= cov <= 100.0):
        raise ValueError(f"status.json: coverage_pct out of range: {cov!r}")

    network = _require_keys(
        _load(out, "network.json"), ("network", "bus", "rail", "week"), "network.json"
    )
    week = network["week"]
    if not isinstance(week, list) or len(week) != 7:
        raise ValueError("network.json: expected seven service dates")
    end = date.fromisoformat(status["last_day"])
    for i, row in enumerate(week):
        _require_keys(row, ("service_date", "bus", "rail"), "network.json")
        if row["service_date"] != (end - timedelta(days=6 - i)).isoformat():
            raise ValueError("network.json: inconsistent weekly service dates")
        for mode in ("bus", "rail"):
            stats = _require_keys(row[mode], ("n", "est", "sched", "med"), "network.json")
            if not (
                all(type(stats[key]) is int for key in ("n", "est", "sched"))
                and 0 <= stats["est"] <= stats["n"] <= stats["sched"]
            ):
                raise ValueError("network.json: invalid daily arrival counts")
            if not (type(stats["med"]) is int if stats["n"] else stats["med"] is None):
                raise ValueError("network.json: invalid daily median")
    _require_keys(
        _load(out, "health.json"),
        ("last_day", "days", "recent", "checks"),
        "health.json",
    )

    for name in names:
        if name.startswith("lines/") and name.endswith(".json"):
            doc = _require_keys(
                _load(out, name),
                (
                    "line",
                    "agency",
                    "label",
                    "via",
                    "mode",
                    "first_day",
                    "last_day",
                    "days",
                    "directions",
                ),
                name,
            )
            if not isinstance(doc["directions"], list):
                raise ValueError(f"{name}: 'directions' must be a list")
        elif name == "commute/index.json":
            doc = _require_keys(
                _load(out, name),
                ("first_day", "last_day", "days", "unit", "stops", "files"),
                name,
            )
            if not isinstance(doc["files"], list):
                raise ValueError(f"{name}: 'files' must be a list")
        elif name == "commute/stops.json":
            doc = _load(out, name)
            if not isinstance(doc, list):
                raise ValueError(f"{name}: expected JSON array")
        elif name.startswith("commute/") and name.endswith(".json"):
            _require_keys(
                _load(out, name),
                ("line", "direction", "day_type", "days", "stops", "patterns"),
                name,
            )
