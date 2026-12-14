"""The data contract. The files `aggregate` writes must match pipeline/schemas.

The site reads these files and nothing else, so a field renamed here without the
schema changing would break the site with no error on the pipeline side. The
schemas are strict in both directions, so a rename fails twice: the new name is
not allowed and the old one is missing.
"""

import copy
import json
from pathlib import Path

import pytest
import test_ontime
import test_write
from fixture_day import SERVICE_DATE, run_day
from test_health import rail_failing_day, three_days

from howlate_pipeline import DERIVED_BUCKET, aggregate, arrivals, commute, health, labels, railmatch

ROOT = Path(__file__).resolve().parents[1]
if not (ROOT / "pyproject.toml").is_file():
    # The container job mounts only pipeline/tests, at /tests, so neither the
    # schemas nor jsonschema are there. The checkout job has both. In a checkout
    # the folder must exist, so a moved or deleted schemas/ fails below.
    pytest.skip("not a pipeline checkout, as in the container job", allow_module_level=True)

from jsonschema import Draft202012Validator  # noqa: E402

SCHEMAS = ROOT / "schemas"
RUN = "20261116T130339Z-ef4438"


def validator(kind: str) -> Draft202012Validator:
    schema = json.loads((SCHEMAS / f"{kind}.schema.json").read_text())
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def kind_of(name: str) -> str:
    """The schema a file is checked against, from its path under the site."""
    return "line" if name.startswith("lines/") else name.removesuffix(".json")


def build(root: Path, *, name_stops: bool = True) -> Path:
    """The site `aggregate` builds from the fixture day, written under `root`."""
    con = run_day(root / "day")
    arrivals.write(con, root / "out", SERVICE_DATE)
    graded = arrivals.connect()
    first, last, days = aggregate.load(graded, root / "out" / "arrivals" / arrivals.VERSION)
    # run_day builds its timetable in this folder.
    catalogue = labels.load(graded, {"LACMTA": root / "day" / "gtfs_bus"})
    if not name_stops:
        # What a stop missing from the timetable's stop list looks like.
        catalogue["stops"].clear()
    site = root / "site"
    # Three saved reports on and before the fixture day, so recent and checks
    # have objects in them for the rename test to break.
    reports = three_days(root / "out" / "reports" / arrivals.VERSION)
    aggregate.build(graded, catalogue, site, first, last, days, reports=reports)
    return site


@pytest.fixture(scope="module")
def site(tmp_path_factory) -> Path:
    return build(tmp_path_factory.mktemp("named"))


@pytest.fixture(scope="module")
def nameless_site(tmp_path_factory) -> Path:
    return build(tmp_path_factory.mktemp("nameless"), name_stops=False)


@pytest.fixture(scope="module")
def pointer(site) -> dict:
    """site/current.json as `upload` publishes it. Two runs, so previous is not empty."""
    client = test_write.FakeClient([])
    test_write.publish(client, site, run="20261115T130434Z-e4dc48")
    test_write.publish(client, site, run=RUN)
    return json.loads(client.store[(DERIVED_BUCKET, aggregate.POINTER)])


def documents(site: Path, pointer: dict) -> dict[str, dict]:
    """One produced document of each kind, keyed by the kind of schema it answers to."""
    written = {path.relative_to(site).as_posix(): path for path in sorted(site.rglob("*.json"))}
    return {
        "index": json.loads(written["index.json"].read_text()),
        "status": json.loads(written["status.json"].read_text()),
        "line": json.loads(written["lines/720.json"].read_text()),
        "network": json.loads(written["network.json"].read_text()),
        "health": json.loads(written["health.json"].read_text()),
        Path(aggregate.POINTER).stem: pointer,
    }


def objects(node, path=()):
    """The path to every object in a document, the root included."""
    if isinstance(node, dict):
        yield path
        for key, value in node.items():
            yield from objects(value, (*path, key))
    elif isinstance(node, list):
        for position, value in enumerate(node):
            yield from objects(value, (*path, position))


def at(document, path):
    for step in path:
        document = document[step]
    return document


def missing_schemas(names: list[str]) -> set[str]:
    """The kinds of these files that have no schema."""
    have = {path.name.removesuffix(".schema.json") for path in SCHEMAS.glob("*.schema.json")}
    return {kind_of(name) for name in names} - have


def test_every_file_aggregate_writes_validates(site, pointer):
    names = sorted(path.relative_to(site).as_posix() for path in site.rglob("*.json"))
    assert names == ["health.json", "index.json", "lines/720.json", "network.json", "status.json"]
    for name in names:
        document = json.loads((site / name).read_text())
        errors = [error.message for error in validator(kind_of(name)).iter_errors(document)]
        assert not errors, f"{name}: {errors[:3]}"

    errors = [error.message for error in validator("current").iter_errors(pointer)]
    assert not errors, f"{aggregate.POINTER}: {errors[:3]}"
    assert pointer["previous"] == ["20261115T130434Z-e4dc48"]
    assert pointer["files"] == len(names)


def test_health_names_the_same_last_day_as_status_and_lists_the_reports(site):
    health = json.loads((site / "health.json").read_text())
    status = json.loads((site / "status.json").read_text())
    assert health["last_day"] == status["last_day"] == health["recent"][0]["service_date"]
    assert [day["ok"] for day in health["recent"]] == [True, False, True]


def test_health_validates_when_the_report_for_last_day_is_unreadable(tmp_path):
    """recent starts at an older day and checks is empty, and the schema allows both."""
    reports = three_days(tmp_path)
    (reports / "service_date=2026-08-18" / "report.json").write_text("{")
    document = health.document(reports, "2026-08-18", 3)
    assert document["checks"] == []
    assert document["recent"][0]["service_date"] == "2026-08-17"
    assert not list(validator("health").iter_errors(document))


@pytest.mark.parametrize("enabled", [False, True])
def test_health_validates_with_a_failing_rail_check_advisory_or_binding(
    tmp_path, monkeypatch, enabled
):
    monkeypatch.setattr(railmatch, "ENABLED", enabled)
    document = health.document(rail_failing_day(tmp_path), "2026-08-18", 1)
    assert not list(validator("health").iter_errors(document))


def test_the_schema_rejects_an_advisory_flag_that_is_false(tmp_path, monkeypatch):
    monkeypatch.setattr(railmatch, "ENABLED", False)
    document = health.document(rail_failing_day(tmp_path), "2026-08-18", 1)
    document["checks"][-1]["advisory"] = False
    assert list(validator("health").iter_errors(document))


def test_a_site_with_rail_and_two_directions_validates(tmp_path):
    """The fixture is bus only, so this one has rail and every number filled in."""
    _, site = test_ontime.build_three_lines(tmp_path)
    names = sorted(path.relative_to(site).as_posix() for path in site.rglob("*.json"))
    assert names == ["health.json", "index.json", "lines/720.json", "lines/754.json",
                     "lines/801.json", "network.json", "status.json"]  # fmt: skip
    for name in names:
        document = json.loads((site / name).read_text())
        errors = [error.message for error in validator(kind_of(name)).iter_errors(document)]
        assert not errors, f"{name}: {errors[:3]}"


def test_a_stop_missing_from_the_timetable_validates_with_null_coordinates(nameless_site):
    document = json.loads((nameless_site / "lines" / "720.json").read_text())
    stops = [stop for direction in document["directions"] for stop in direction["stops"]]
    assert stops
    assert all(stop["lat"] is None and stop["lon"] is None for stop in stops)
    assert not list(validator("line").iter_errors(document))


@pytest.mark.parametrize("kind", ["index", "status", "line", "network", "health", "current"])
def test_renaming_or_adding_a_field_fails_validation(site, pointer, kind):
    document = documents(site, pointer)[kind]
    check = validator(kind)
    assert not list(check.iter_errors(document))

    survivors = []
    for path in objects(document):
        for key in list(at(document, path)):
            renamed = copy.deepcopy(document)
            target = at(renamed, path)
            target[f"{key}_renamed"] = target.pop(key)
            if not list(check.iter_errors(renamed)):
                survivors.append(("renamed", path, key))

        extra = copy.deepcopy(document)
        at(extra, path)["extra_field"] = 1
        if not list(check.iter_errors(extra)):
            survivors.append(("added", path, "extra_field"))
    assert not survivors


def test_every_file_kind_has_a_schema_and_every_schema_a_file_kind(site):
    names = [path.relative_to(site).as_posix() for path in site.rglob("*.json")]
    names.append(Path(aggregate.POINTER).name)
    assert not missing_schemas(names)

    on_disk = {path.name.removesuffix(".schema.json") for path in SCHEMAS.glob("*.schema.json")}
    assert on_disk == {kind_of(name) for name in names}, (
        "a schema describes no file aggregate writes"
    )


def test_a_new_output_file_without_a_schema_is_caught():
    assert missing_schemas(["index.json", "lines/1.json", "leaderboard.json"]) == {"leaderboard"}


def test_every_commute_file_matches_commute_schemas(tmp_path):
    con = run_day(tmp_path / "day")
    arrivals.write(con, tmp_path / "out", SERVICE_DATE)
    graded = arrivals.connect()
    try:
        arrivals_dir = tmp_path / "out" / "arrivals" / arrivals.VERSION
        catalogue = labels.load(graded, {"LACMTA": tmp_path / "day" / "gtfs_bus"})
        site = tmp_path / "site"
        names, over, _ = commute.build(
            graded, arrivals_dir, SERVICE_DATE, {SERVICE_DATE: "weekday"}, catalogue, site
        )
    finally:
        graded.close()

    assert not over
    assert "commute/index.json" in names
    assert "commute/stops.json" in names
    slices = [n for n in names if n not in ("commute/index.json", "commute/stops.json")]
    assert slices == ["commute/720-0-weekday.json"]

    commute_schemas = SCHEMAS / "commute"
    for name in names:
        if name == "commute/index.json":
            schema_name = "index.schema.json"
        elif name == "commute/stops.json":
            schema_name = "stops.schema.json"
        else:
            schema_name = "slice.schema.json"
        schema = json.loads((commute_schemas / schema_name).read_text())
        Draft202012Validator.check_schema(schema)
        check = Draft202012Validator(schema)
        doc = json.loads((site / name).read_text())
        errors = [e.message for e in check.iter_errors(doc)]
        assert not errors, f"{name}: {errors[:3]}"

        # Verify strict schema rejects renamed or extra keys on every object.
        if isinstance(doc, dict):
            for path in objects(doc):
                for key in list(at(doc, path)):
                    renamed = copy.deepcopy(doc)
                    target = at(renamed, path)
                    target[f"{key}_renamed"] = target.pop(key)
                    assert list(check.iter_errors(renamed)), (name, "renamed", path, key)
                extra = copy.deepcopy(doc)
                at(extra, path)["extra_field"] = 1
                assert list(check.iter_errors(extra)), (name, "added", path)
