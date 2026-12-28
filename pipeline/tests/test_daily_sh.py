"""The daily.sh checks that must agree with the Python ones, and its prompts.

`daily.sh` deploys the job, so it is never run here. The address check is a
function in the script, extracted and run on its own with `bash -c` and compared
with `r2.is_https_address` on the same values, because a value the script lets
through and Python refuses fails every daily run after the copy.
"""

import re
import subprocess
from pathlib import Path

import pytest

from howlate_pipeline import r2

SCRIPT = Path(__file__).resolve().parents[1] / "deploy" / "daily.sh"

pytestmark = pytest.mark.skipif(
    not (SCRIPT.parent.parent / "pyproject.toml").is_file(),
    reason="not a pipeline checkout, as in the container job",
)

GOOD = [
    "https://data.howlate.la",
    "https://Data.HowLate.la",
    "https://pub-0123456789abcdef.r2.dev",
    "https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com",
    "https://a-b.example.com",
    "https://1.example.com",
    "https://a.b.c.d.e",
    "https://example.1a",
    "https://a.co",
]
BAD = [
    "https://data.howlate.la:443",
    "https://host?x=1",
    "https://host#f",
    "https://user:pw@host",
    "https://data.howlate.la/",
    "https://data.howlate.la/site",
    "http://data.howlate.la",
    "https://a b.la",
    "https://a,b.la",
    "https://a_b.la",
    "https://exämple.com",
    "https://",
    "https://[::1]",
    "data.howlate.la",
    "",
    "https://data.howlate.la ",
    " https://data.howlate.la",
    "https://data.howlate.la\n",
    "https://ho\nst",
    "HTTPS://host",
    "https://.",
    "https://-",
    "https://a..b",
    "https://a.com.",
    "https://localhost",
    "https://1.2.3.4",
    "https://a.com.1",
    "https://.a.com",
    "https://-a.com",
    "https://a-.com",
    "https://a.-com",
    "https://a.com-",
]


def function_text(name: str) -> str:
    text = SCRIPT.read_text()
    match = re.search(rf"^{name}\(\) \{{\n.*?^\}}\n", text, re.S | re.M)
    assert match, f"{name}() is not defined in daily.sh"
    return match.group(0)


def shell_results(values: list[str], locale: str = "C") -> list[bool]:
    driver = (
        function_text("is_https_address")
        + '\nfor v in "$@"; do is_https_address "$v" && echo 1 || echo 0; done'
    )
    done = subprocess.run(
        ["bash", "-c", driver, "_", *values],
        env={"PATH": "/usr/bin:/bin", "LC_ALL": locale},
        capture_output=True,
        text=True,
        check=True,
    )
    lines = done.stdout.splitlines()
    assert len(lines) == len(values)
    return [line == "1" for line in lines]


def test_shell_and_python_address_checks_agree_across_locales():
    cases = [*GOOD, *BAD]
    expected = [True] * len(GOOD) + [False] * len(BAD)
    py = [r2.is_https_address(v) for v in cases]
    sh_c = shell_results(cases, "C")
    sh_utf8 = shell_results(cases, "en_US.UTF-8")
    for value, want, got_py, got_c, got_u in zip(cases, expected, py, sh_c, sh_utf8, strict=True):
        assert (got_py, got_c, got_u) == (want, want, want), value


def test_all_deploy_scripts_parse():
    scripts = sorted(SCRIPT.parent.glob("*.sh"))
    assert len(scripts) >= 4
    for path in scripts:
        subprocess.run(["bash", "-n", str(path)], check=True)


# Each file states when the daily job runs. `yesterday()` assumes the run is
# after the last bus report, which was 06:12 in the measured days, so a doc that
# still says 05:00 describes a run that would grade an incomplete day.
HOUR_STATEMENTS = [
    "README.md",
    "deploy/daily.sh",
    "src/howlate_pipeline/r2.py",
]


def test_the_scheduled_hour_is_the_hour_every_doc_states():
    pipeline_root = SCRIPT.parents[1]
    (minute, hour) = re.search(r'--schedule "(\d+) (\d+) \* \* \*"', SCRIPT.read_text()).groups()
    assert (minute, hour) == ("0", "8")
    for name in HOUR_STATEMENTS:
        found = re.findall(
            r"\b(\d\d):00 (?:Pacific|America/Los_Angeles)", (pipeline_root / name).read_text()
        )
        assert found and set(found) == {f"{int(hour):02d}"}, name
