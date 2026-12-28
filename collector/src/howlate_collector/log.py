"""Structured logging for the collector processes.

Zero external dependencies: uses the standard library `logging` module so the
collector VM stays minimal. Defaults to concise key=value lines for journald;
set HOWLATE_LOG_FORMAT=json for JSON-lines output.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import UTC, datetime
from typing import Any


class _Formatter(logging.Formatter):
    def __init__(self, service: str, as_json: bool) -> None:
        super().__init__()
        self._service = service
        self._as_json = as_json

    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=UTC).isoformat().replace("+00:00", "Z")
        msg = record.getMessage()
        fields: dict[str, Any] = getattr(record, "fields", None) or {}
        if self._as_json:
            payload: dict[str, Any] = {
                "ts": ts,
                "level": record.levelname,
                "service": self._service,
                "msg": msg,
                **fields,
            }
            if record.exc_info:
                payload["exc"] = self.formatException(record.exc_info)
            return json.dumps(payload, separators=(",", ":"), default=str)

        suffix = "".join(f" {k}={v}" for k, v in fields.items())
        line = f"{ts} {record.levelname:<7} [{self._service}] {msg}{suffix}"
        if record.exc_info:
            line = f"{line}\n{self.formatException(record.exc_info)}"
        return line


def configure(service: str) -> logging.Logger:
    """Configure logging for the howlate_collector package and return a service logger."""
    as_json = os.environ.get("HOWLATE_LOG_FORMAT", "").strip().lower() == "json"
    level_name = os.environ.get("HOWLATE_LOG_LEVEL", "INFO").strip().upper()
    level = logging.getLevelNamesMapping().get(level_name, logging.INFO)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(_Formatter(service, as_json=as_json))

    root = logging.getLogger("howlate_collector")
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)
    root.propagate = False
    return logging.getLogger(f"howlate_collector.{service}")
