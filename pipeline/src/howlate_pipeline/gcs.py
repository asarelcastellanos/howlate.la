"""Retry and timeout wrappers for Cloud Storage object operations.

`google-cloud-storage` does not retry non-conditional uploads or deletes by
default on transient 5xx or connection errors, and sets no overall timeout.
Real `storage.Blob` instances receive DEFAULT_RETRY and explicit timeouts here;
lightweight test fakes without those keyword arguments still work unchanged.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from google.cloud import storage
from google.cloud.storage.retry import DEFAULT_RETRY

TIMEOUT_SECONDS = 120


def upload_file(blob: Any, path: Path, *, content_type: str) -> None:
    if isinstance(blob, storage.Blob):
        blob.upload_from_filename(
            path, content_type=content_type, timeout=TIMEOUT_SECONDS, retry=DEFAULT_RETRY
        )
    else:
        blob.upload_from_filename(path, content_type=content_type)


def download_file(blob: Any, target: Path) -> None:
    if isinstance(blob, storage.Blob):
        blob.download_to_filename(target, timeout=TIMEOUT_SECONDS, retry=DEFAULT_RETRY)
    else:
        blob.download_to_filename(target)


def download_bytes(blob: Any) -> bytes:
    if isinstance(blob, storage.Blob):
        return blob.download_as_bytes(timeout=TIMEOUT_SECONDS, retry=DEFAULT_RETRY)
    return blob.download_as_bytes()


def delete_blob(blob: Any) -> None:
    if isinstance(blob, storage.Blob):
        blob.delete(timeout=TIMEOUT_SECONDS, retry=DEFAULT_RETRY)
    else:
        blob.delete()
