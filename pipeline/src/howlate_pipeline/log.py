"""Structured logging for the pipeline.

Zero third-party dependencies so requirements.lock stays untouched. Emits
Cloud-Logging-compatible JSON lines (with `severity`, `message`, `job`, and
structured fields) when running on Cloud Run (CLOUD_RUN_JOB or K_SERVICE set)
or when HOWLATE_LOG_FORMAT=json, and concise human-readable lines locally.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from datetime import UTC, datetime
from typing import Any


class _Formatter(logging.Formatter):
    def __init__(self, job: str, as_json: bool) -> None:
        super().__init__()
        self._job = job
        self._as_json = as_json

    def format(self, record: logging.LogRecord) -> str:
        ts = datetime.fromtimestamp(record.created, tz=UTC).isoformat().replace("+00:00", "Z")
        msg = record.getMessage()
        fields: dict[str, Any] = getattr(record, "fields", None) or {}
        if self._as_json:
            payload: dict[str, Any] = {
                "timestamp": ts,
                "severity": record.levelname,
                "job": self._job,
                "message": msg,
                **fields,
            }
            if record.exc_info:
                payload["exception"] = self.formatException(record.exc_info)
            return json.dumps(payload, separators=(",", ":"), default=str)

        suffix = "".join(f" {k}={v}" for k, v in fields.items())
        line = f"{ts} {record.levelname:<7} [{self._job}] {msg}{suffix}"
        if record.exc_info:
            line = f"{line}\n{self.formatException(record.exc_info)}"
        return line


def configure(job: str) -> logging.Logger:
    """Configure logging for one pipeline invocation and return its logger."""
    fmt = os.environ.get("HOWLATE_LOG_FORMAT", "").strip().lower()
    in_cloud_run = bool(os.environ.get("CLOUD_RUN_JOB") or os.environ.get("K_SERVICE"))
    as_json = fmt == "json" or (fmt == "" and in_cloud_run)

    level_name = os.environ.get("HOWLATE_LOG_LEVEL", "INFO").strip().upper()
    level = getattr(logging, level_name, logging.INFO)

    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(_Formatter(job, as_json=as_json))

    root = logging.getLogger("howlate_pipeline")
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)
    root.propagate = False
    return logging.getLogger(f"howlate_pipeline.{job}")
