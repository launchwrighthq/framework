"""Feature flags: the same answers as TS on the shared fixture, and reads through ConfigReader."""

import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.config import (
    ConfigReader,
    FlagActor,
    flag_bucket,
    flag_on,
    parse_config_document,
)
from launchwright.db import create_engine
from launchwright.kernel import LaunchwrightError

FIXTURE = json.loads(
    (Path(__file__).parents[4] / "fixtures" / "flags" / "rollout.json").read_text(encoding="utf-8")
)
KEY = FIXTURE["key"]


def test_known_buckets() -> None:
    # printf 'feed.new_ranking:user-0' | sha256sum  ->  e3f16581...  ->  8193
    assert flag_bucket(KEY, "user-0") == 8193
    assert flag_bucket(KEY, "ünï-3-用户") == 481


def test_every_subject_of_the_shared_fixture_agrees_with_ts() -> None:
    subjects: list[dict[str, Any]] = FIXTURE["subjects"]
    assert len(subjects) == 1000
    value = {"enabled": True, "rollout": {"by": "user", "percent": FIXTURE["percent"]}}
    for s in subjects:
        assert flag_bucket(KEY, s["id"]) == s["bucket"], s["id"]
        assert flag_on(KEY, value, FlagActor(user_id=s["id"])) is s["on"], s["id"]


def test_rules() -> None:
    allow = {"enabled": True, "rollout": {"allow": ["t-1", "u-1"]}}
    assert flag_on(KEY, allow, FlagActor(user_id="u-1", tenant_id="t-9"))
    assert flag_on(KEY, allow, FlagActor(user_id="u-9", tenant_id="t-1"))
    assert not flag_on(KEY, allow, FlagActor(user_id="u-9", tenant_id="t-9"))
    assert not flag_on(KEY, {"enabled": False}, FlagActor(user_id="u"))
    assert flag_on(KEY, {"enabled": True}, FlagActor())
    by_tenant = {"enabled": True, "rollout": {"by": "tenant", "percent": 100}}
    assert not flag_on(KEY, by_tenant, FlagActor(user_id="u"))
    assert flag_on(KEY, by_tenant, FlagActor(tenant_id="t"))


def offline_reader() -> ConfigReader:
    """A reader that never refreshes: every key has its default."""
    engine = create_engine("postgresql://lw:lw@127.0.0.1:1/none")
    return ConfigReader(engine, parse_config_document(FIXTURE["document"]), machine_id="m1")


def test_defaults_without_rows() -> None:
    flags = offline_reader().flags
    assert not flags.enabled("billing.beta", FlagActor(tenant_id="t1"))
    assert flags.enabled("feed.pilot", FlagActor(tenant_id="tenant-pilot"))
    assert not flags.enabled("feed.pilot", FlagActor(user_id="user-1"))
    on = [s["id"] for s in FIXTURE["subjects"] if s["on"]]
    assert all(flags.enabled(KEY, FlagActor(user_id=i)) for i in on)
    with pytest.raises(LaunchwrightError) as caught:
        flags.enabled("feed.nope")
    assert caught.value.code == "config.key.unknown"
