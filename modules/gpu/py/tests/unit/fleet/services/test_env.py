"""The env policy of an untrusted host with the join keys."""

from __future__ import annotations

from launchwright.gpu.fleet import (
    BROKER_TOKEN,
    BROKER_URL,
    HOST_ID,
    JOIN_KEY,
    JOIN_SERVER,
    UNTRUSTED_ALLOWLIST,
    apply_env_policy,
)

BASE = {
    BROKER_URL: "https://broker.example.test",
    BROKER_TOKEN: "lwb.h1.secret",
    HOST_ID: "h1",
}
JOIN = {JOIN_KEY: "fake-join-key-1", JOIN_SERVER: "https://join.example.test"}


def test_allows_the_broker_keys_and_the_join_keys_only() -> None:
    assert sorted(UNTRUSTED_ALLOWLIST) == sorted(
        [BROKER_URL, BROKER_TOKEN, HOST_ID, JOIN_KEY, JOIN_SERVER]
    )


def test_keeps_the_join_keys_of_an_untrusted_host() -> None:
    kept = apply_env_policy({**BASE, **JOIN}, "untrusted")
    assert kept.env == {**BASE, **JOIN}
    assert kept.stripped == ()


def test_strips_each_other_key_beside_the_join_keys() -> None:
    extra = {"LW_JOIN_CREDENTIAL": "tskey-client-kTEST-notARealSecret", "HF_TOKEN": "hf-not-real"}
    kept = apply_env_policy({**BASE, **JOIN, **extra}, "untrusted")
    assert kept.env == {**BASE, **JOIN}
    assert kept.stripped == ("HF_TOKEN", "LW_JOIN_CREDENTIAL")
