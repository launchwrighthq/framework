import base64

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets.services.sealed_keys import (
    DEFAULT_KEY_ID,
    key_id_of,
    key_ring,
    keys_from_env,
    sealed_text,
    split_sealed,
)

KEY = base64.b64encode(bytes([1]) * 32).decode()
KEY_2 = base64.b64encode(bytes([3]) * 32).decode()
INDEX = bytes([2]) * 32


@pytest.mark.parametrize(
    ("sealed", "kid"),
    [
        ("v1.AAAA", DEFAULT_KEY_ID),
        ("v2.k2026.AAAA", "k2026"),
        ("v2.default.AAAA", DEFAULT_KEY_ID),
        ("v1.a.b.c", None),
        ("v2.AAAA", None),
        ("v2.bad id.AAAA", None),
        ("legacy:AAAA", None),
    ],
)
def test_reads_the_key_id_of_a_value(sealed: str, kid: str | None) -> None:
    assert key_id_of(sealed) == kid


def test_writes_v1_for_the_default_key_id() -> None:
    assert sealed_text(DEFAULT_KEY_ID, "AAAA") == "v1.AAAA"
    assert sealed_text("k2", "AAAA") == "v2.k2.AAAA"
    assert split_sealed("v2.k2.AAAA") == ("k2", "AAAA")


def test_defaults_current_and_derive_to_the_only_key() -> None:
    ring = key_ring(None, {"k1": KEY}, None, None, INDEX)
    assert (ring.current, ring.derive) == ("k1", "k1")


def test_defaults_derive_to_the_default_key_after_a_new_key_id() -> None:
    ring = key_ring(KEY, {"k2": KEY_2}, "k2", None, INDEX)
    assert (ring.current, ring.derive) == ("k2", DEFAULT_KEY_ID)


def test_defaults_current_to_the_default_key_as_the_ts_key_ring_does() -> None:
    ring = key_ring(KEY, {"k2": KEY_2}, None, None, INDEX)
    assert (ring.current, ring.derive) == (DEFAULT_KEY_ID, DEFAULT_KEY_ID)


def test_reads_each_key_from_the_env_key_that_keys_names() -> None:
    assert keys_from_env({"k2026": "SEAL_KEY_2026"}, {"SEAL_KEY_2026": KEY}) == {"k2026": KEY}


@pytest.mark.parametrize("environ", [{}, {"SEAL_KEY_2026": ""}])
def test_names_the_env_key_of_a_missing_key(environ: dict[str, str]) -> None:
    with pytest.raises(LaunchwrightError) as info:
        keys_from_env({"k2026": "SEAL_KEY_2026"}, environ)
    assert info.value.code == "secrets.sealed.key"
    assert info.value.context == {"key": "keys.k2026"}
    assert info.value.message == "the env key SEAL_KEY_2026 of key id k2026 is not set"


@pytest.mark.parametrize(
    ("key", "keys", "current", "derive", "named"),
    [
        (None, None, None, None, "key"),
        (None, {"k1": KEY, "k2": KEY_2}, None, "k1", "current"),
        (None, {"k1": KEY, "k2": KEY_2}, "k2", None, "deriveKey"),
        (None, {"k1": KEY}, "k9", None, "current"),
        (None, {"k1": KEY}, None, "k9", "deriveKey"),
        (KEY, {"default": KEY_2}, None, None, "keys.default"),
        (None, {"bad.id": KEY}, None, None, "keys.bad.id"),
        (None, {"k1": "c2hvcnQ="}, None, None, "keys.k1"),
        (None, {"k1": base64.b64encode(INDEX).decode()}, None, None, "indexKey"),
    ],
)
def test_refuses_a_bad_ring_and_names_the_setting(
    key: str | None,
    keys: dict[str, str] | None,
    current: str | None,
    derive: str | None,
    named: str,
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        key_ring(key, keys, current, derive, INDEX)
    assert info.value.code == "secrets.sealed.key"
    assert info.value.context == {"key": named}
    assert KEY not in info.value.message
