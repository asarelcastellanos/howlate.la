"""The backfill-vm.sh checks that decide what the VM is allowed to run.

The script creates a VM, so it is never run for real here. A stand-in `gcloud`
on the PATH records its arguments, which shows what the script would have
created without calling Google.
"""

import re
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "deploy" / "backfill-vm.sh"

pytestmark = pytest.mark.skipif(
    not (SCRIPT.parent.parent / "pyproject.toml").is_file(),
    reason="not a pipeline checkout, as in the container job",
)

GOOD = [
    "pipeline/scripts/count_positions.py",
    "pipeline/scripts/sub/dir/a.py",
]
BAD = [
    "pipeline/scripts/count_positions.sh",
    "pipeline/scripts/count_positions.py.txt",
    "pipeline/scripts/",
    "scripts/count_positions.py",
    "collector/src/howlate_collector/record.py",
    "pipeline_other/a.py",
    "/pipeline/scripts/a.py",
    "pipeline/../collector/a.py",
    "pipeline/a,b.py",
    "pipeline/...py",
    "pipeline/.py",
    "pipeline/scripts/.hidden.py",
    "pipeline/my script.py",
    "",
]


def function_text(name: str) -> str:
    match = re.search(rf"^{name}\(\) \{{\n.*?^\}}\n", SCRIPT.read_text(), re.S | re.M)
    assert match, f"{name}() is not defined in backfill-vm.sh"
    return match.group(0)


def test_valid_script_path_accepts_only_pipeline_python_files():
    cases = [*GOOD, *BAD]
    expected = [True] * len(GOOD) + [False] * len(BAD)
    driver = (
        function_text("valid_script_path")
        + '\nfor v in "$@"; do valid_script_path "$v" && echo 1 || echo 0; done'
    )
    done = subprocess.run(
        ["bash", "-c", driver, "_", *cases],
        capture_output=True,
        text=True,
        check=True,
    )
    results = [line == "1" for line in done.stdout.splitlines()]
    for value, want, got in zip(cases, expected, results, strict=True):
        assert got is want, value


def run_with_fake_gcloud(
    tmp_path: Path, *args: str, gcloud_body: str = ""
) -> tuple[int, list[str], str]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir(exist_ok=True)
    record = tmp_path / "calls"
    fake = bin_dir / "gcloud"
    fake.write_text(f'#!/bin/sh\nprintf \'%s\\n\' "$*" >>"{record}"\n{gcloud_body}\n')
    fake.chmod(0o755)
    done = subprocess.run(
        ["bash", str(SCRIPT), *args],
        env={"PATH": f"{bin_dir}:/usr/bin:/bin", "TMPDIR": str(tmp_path)},
        capture_output=True,
        text=True,
        check=False,
    )
    calls = record.read_text().splitlines() if record.exists() else []
    return done.returncode, calls, done.stderr


def test_a_bad_script_path_stops_before_any_gcloud_call(tmp_path):
    code, calls, _ = run_with_fake_gcloud(
        tmp_path, "--script", "collector/a.py", "main", "2026-11-01", "2026-11-02"
    )
    assert (code, calls) == (1, [])


def test_the_three_argument_call_still_creates_the_backfill_vm(tmp_path):
    code, calls, stderr = run_with_fake_gcloud(
        tmp_path, "feat/count-positions", "2026-11-01", "2026-11-02"
    )
    assert code == 0, stderr
    create = next(c for c in calls if c.startswith("compute instances create"))
    assert (
        "--metadata howlate-ref=feat/count-positions,howlate-first=2026-11-01,howlate-last=2026-11-02 "
        in create
    )
    assert "howlate-script" not in create
    assert any(c.startswith("scheduler jobs describe howlate-daily") for c in calls)


def test_powered_off_vm_inspects_backfill_logs_not_scripts_prefix(tmp_path):
    gcloud_body = (
        'case "$*" in\n'
        '  "compute instances describe "*) echo TERMINATED ;;\n'
        '  "storage ls "*) echo gs://howlate-derived/logs/backfill-20261101.log ;;\n'
        "esac"
    )
    code, calls, stderr = run_with_fake_gcloud(
        tmp_path, "main", "2026-11-01", "2026-11-02", gcloud_body=gcloud_body
    )
    assert code == 0, stderr
    ls_calls = [c for c in calls if c.startswith("storage ls ")]
    assert ls_calls and all("logs/backfill-*.log" in c for c in ls_calls)


def test_a_run_id_that_could_escape_the_prefix_stops_before_any_gcloud_call(tmp_path):
    code, calls, _ = run_with_fake_gcloud(
        tmp_path, "--script", "pipeline/a.py", "--run", "../x", "main", "2026-11-01", "2026-11-02"
    )
    assert (code, calls) == (1, [])
