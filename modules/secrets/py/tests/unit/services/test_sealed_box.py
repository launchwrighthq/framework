import base64
import hashlib
import hmac
import json
import os
import re
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets import SealedBox

VECTORS = Path(__file__).resolve().parents[4] / "fixtures" / "sealed-box" / "vectors.json"
KEY = base64.b64encode(bytes([1]) * 32).decode()
INDEX_KEY = base64.b64encode(bytes([2]) * 32).decode()
BOX = SealedBox(KEY, INDEX_KEY)
FORMAT = re.compile(r"^v1\.[A-Za-z0-9_-]+$")


def _load() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(VECTORS.read_text("utf-8"))
    return data


def _vectors_box(data: dict[str, Any]) -> SealedBox:
    return SealedBox(data["key"], data["indexKey"])


def _keyed_box(data: dict[str, Any]) -> SealedBox:
    keyed = data["keyed"]
    kid = keyed["kid"]
    return SealedBox(data["key"], data["indexKey"], keys={kid: keyed["key"]}, current=kid)


def _sealed_vectors(box: SealedBox, inputs: list[dict[str, str]]) -> list[dict[str, str]]:
    return [
        {
            **item,
            "sealed": box.seal(item["plain"], item["aad"]),
            "blindIndex": box.blind_index(item["plain"]),
        }
        for item in inputs
    ]


if os.environ.get("LW_TEST_WRITE_VECTORS") == "1":
    # Writes new `py` vectors, sealed by this Python code. The TS tests open them.
    _data = _load()
    _data["py"] = _sealed_vectors(_vectors_box(_data), _data["inputs"])
    _data["keyed"]["py"] = _sealed_vectors(_keyed_box(_data), _data["inputs"])
    VECTORS.write_text(json.dumps(_data, indent=2, ensure_ascii=False) + "\n", "utf-8")


def _open_fails(sealed: str, aad: str, box: SealedBox = BOX) -> None:
    with pytest.raises(LaunchwrightError) as info:
        box.open(sealed, aad)
    assert info.value.code == "secrets.sealed.open"


def test_seal_format_and_round_trip() -> None:
    sealed = BOX.seal("alice@example.com", "users.email:42")
    assert FORMAT.match(sealed)
    raw = base64.urlsafe_b64decode(sealed[3:] + "=" * (-len(sealed[3:]) % 4))
    assert len(raw) == 12 + len("alice@example.com") + 16
    assert BOX.open(sealed, "users.email:42") == "alice@example.com"


def test_new_nonce_per_seal() -> None:
    assert BOX.seal("same", "aad") != BOX.seal("same", "aad")


def test_empty_and_unicode() -> None:
    assert BOX.open(BOX.seal("", "a"), "a") == ""
    assert BOX.open(BOX.seal("Grüße, 世界 🔐", "a"), "a") == "Grüße, 世界 🔐"


def test_refuses_wrong_aad_key_tamper_prefix_and_short() -> None:
    sealed = BOX.seal("value", "users.email:42")
    _open_fails(sealed, "users.email:43")
    _open_fails(sealed, "users.email:42", SealedBox(bytes([3]) * 32, INDEX_KEY))
    raw = bytearray(base64.urlsafe_b64decode(sealed[3:] + "=" * (-len(sealed[3:]) % 4)))
    raw[14] ^= 1
    _open_fails("v1." + base64.urlsafe_b64encode(bytes(raw)).decode().rstrip("="), "users.email:42")
    _open_fails("v2." + sealed[3:], "users.email:42")
    _open_fails("v1.AAAA", "users.email:42")
    _open_fails("v1.not+base64url/", "users.email:42")


def test_open_error_hides_the_plain_value() -> None:
    sealed = BOX.seal("plain-value-to-hide", "a")
    with pytest.raises(LaunchwrightError) as info:
        BOX.open(sealed, "b")
    assert "plain-value-to-hide" not in str(info.value)


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def test_refuses_each_foreign_four_part_v1_layout_with_secrets_sealed_foreign() -> None:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = bytes([7]) * 12
    sealed = AESGCM(bytes([1]) * 32).encrypt(nonce, b"JBSWY3DPEHPK3PXP", None)
    body, tag = sealed[:-16], sealed[-16:]
    for value in (
        f"v1.{_b64url(nonce)}.{_b64url(tag)}.{_b64url(body)}",
        f"v1.{_b64url(nonce)}.{_b64url(body)}.{_b64url(tag)}",
    ):
        with pytest.raises(LaunchwrightError) as info:
            BOX.open(value, "integrations.api_token:42")
        assert info.value.code == "secrets.sealed.foreign"


def test_blind_index_uses_the_index_key() -> None:
    expected = hmac.new(bytes([2]) * 32, b"alice@example.com", hashlib.sha256).hexdigest()
    assert BOX.blind_index("alice@example.com") == expected
    assert re.fullmatch(r"[0-9a-f]{64}", expected)


def test_key_checks() -> None:
    with pytest.raises(LaunchwrightError) as short:
        SealedBox(base64.b64encode(bytes(16)).decode(), INDEX_KEY)
    assert short.value.context == {"key": "key"}
    with pytest.raises(LaunchwrightError) as same:
        SealedBox(KEY, KEY)
    assert same.value.context == {"key": "indexKey"}
    with pytest.raises(LaunchwrightError):
        SealedBox("not base64 !!", INDEX_KEY)


def test_accepts_base64url_keys_and_bytes() -> None:
    url_key = base64.urlsafe_b64encode(bytes([0xFB]) * 32).decode().rstrip("=")
    a = SealedBox(url_key, bytes([2]) * 32)
    b = SealedBox(base64.b64encode(bytes([0xFB]) * 32).decode(), INDEX_KEY)
    assert b.open(a.seal("x", "y"), "y") == "x"


def test_generate_key() -> None:
    assert len(base64.b64decode(SealedBox.generate_key())) == 32


@pytest.mark.parametrize("origin", ["ts", "py"])
def test_opens_vectors_shared_with_ts(origin: str) -> None:
    data = _load()
    box = _vectors_box(data)
    vectors = data[origin]
    assert [{"plain": v["plain"], "aad": v["aad"]} for v in vectors] == data["inputs"]
    for v in vectors:
        assert FORMAT.match(v["sealed"])
        assert box.open(v["sealed"], v["aad"]) == v["plain"]
        assert box.blind_index(v["plain"]) == v["blindIndex"]


def test_ts_vector_does_not_open_with_another_aad() -> None:
    data = _load()
    v = data["ts"][0]
    _open_fails(v["sealed"], v["aad"] + "x", _vectors_box(data))


ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
SYMBOLS = "%+-.:=@_"


def test_derives_the_secret_of_a_fixed_derivation() -> None:
    assert BOX.derive("service:mail-relay", ALNUM, 10) == "E93UTAcTqz"
    classes = (ALNUM[:26], ALNUM[26:52], ALNUM[52:], SYMBOLS)
    assert BOX.derive("admin:host-1", ALNUM + SYMBOLS, 20, classes=classes) == (
        "RT+WTS%zWpNxpY2I__t9"
    )


def test_derives_the_same_secret_for_the_same_subject() -> None:
    first = BOX.derive("service:a", ALNUM, 32)
    assert BOX.derive("service:a", ALNUM, 32) == first
    assert BOX.derive("service:b", ALNUM, 32) != first
    assert set(first) <= set(ALNUM)


def test_derives_a_secret_with_one_character_of_each_class() -> None:
    secret = BOX.derive("pin:7", "0123456789ab", 4, classes=("ab", "0123456789"))
    assert any(c in "ab" for c in secret)
    assert any(c.isdigit() for c in secret)


@pytest.mark.parametrize(
    ("subject", "alphabet", "length", "classes"),
    [
        ("", ALNUM, 8, ()),
        ("s", "a", 8, ()),
        ("s", "aab", 8, ()),
        ("s", ALNUM, 0, ()),
        ("s", ALNUM, 8, ("!",)),
        ("s", ALNUM, 1, ("a", "b")),
    ],
)
def test_refuses_a_derivation_with_bad_input(
    subject: str, alphabet: str, length: int, classes: tuple[str, ...]
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        BOX.derive(subject, alphabet, length, classes=classes)
    assert info.value.code == "secrets.sealed.derive"


KEY_2 = base64.b64encode(bytes([3]) * 32).decode()
RING = SealedBox(KEY, INDEX_KEY, keys={"k2": KEY_2}, current="k2")


def test_seals_with_the_key_id_of_the_current_key() -> None:
    sealed = RING.seal("alice", "users.email:42")
    assert re.match(r"^v2\.k2\.[A-Za-z0-9_-]+$", sealed)
    assert RING.current_key_id == "k2"
    assert RING.is_current(sealed)
    assert RING.open(sealed, "users.email:42") == "alice"


def test_opens_a_v1_value_with_the_default_key_id() -> None:
    sealed = BOX.seal("alice", "users.email:42")
    assert RING.key_ids == {"default", "k2"}
    assert not RING.is_current(sealed)
    assert RING.open(sealed, "users.email:42") == "alice"


def test_refuses_a_value_whose_key_id_has_no_key_with_secrets_sealed_unknown_key() -> None:
    sealed = RING.seal("alice", "a")
    for value, box in [(sealed, BOX), (sealed.replace("v2.k2.", "v2.k1."), RING)]:
        with pytest.raises(LaunchwrightError) as info:
            box.open(value, "a")
        assert info.value.code == "secrets.sealed.unknown_key"
        assert info.value.context == {"keyId": value.split(".")[1]}


@pytest.mark.parametrize("origin", ["ts", "py"])
def test_opens_keyed_vectors_shared_with_ts_in_the_v2_layout(origin: str) -> None:
    data = _load()
    vectors = data["keyed"][origin]
    assert [{"plain": v["plain"], "aad": v["aad"]} for v in vectors] == data["inputs"]
    box = _keyed_box(data)
    for v in vectors:
        assert v["sealed"].startswith(f"v2.{data['keyed']['kid']}.")
        assert box.open(v["sealed"], v["aad"]) == v["plain"]


def test_refuses_a_value_moved_to_another_key_id() -> None:
    body = RING.seal("alice", "a").removeprefix("v2.k2.")
    _open_fails("v1." + body, "a", RING)


def test_derives_with_the_derive_key_and_not_the_current_key() -> None:
    assert RING.derive("pin:device-7", "0123456789", 6) == BOX.derive(
        "pin:device-7", "0123456789", 6
    )
    other = SealedBox(KEY, INDEX_KEY, keys={"k2": KEY_2}, current="k2", derive_key="k2")
    assert other.derive("pin:device-7", "0123456789", 6) != BOX.derive(
        "pin:device-7", "0123456789", 6
    )


DERIVE = VECTORS.with_name("derive.json")


def test_derives_the_bytes_of_the_vectors_shared_with_ts() -> None:
    data = json.loads(DERIVE.read_text("utf-8"))
    box = SealedBox(data["key"], INDEX_KEY)
    for case in data["bytes"]:
        assert box.derive_bytes(case["subject"], case["length"]).hex() == case["hex"]


def test_derives_stable_bytes_per_subject_under_the_bytes_label() -> None:
    first = BOX.derive_bytes("hmac:webhook", 40)
    assert BOX.derive_bytes("hmac:webhook", 40) == first
    assert BOX.derive_bytes("hmac:webhook", 16) == first[:16]
    assert BOX.derive_bytes("hmac:other", 40) != first
    raw = base64.b64decode(KEY)
    block = hmac.new(raw, b"hmac:webhook" + bytes(4), hashlib.sha256).digest()
    assert first[:32] != block


def test_derives_bytes_with_the_derive_key_and_not_the_current_key() -> None:
    assert RING.derive_bytes("aes:7", 32) == BOX.derive_bytes("aes:7", 32)


@pytest.mark.parametrize(
    ("subject", "length"), [("", 32), ("aes:7", 0), ("aes:7", 8161), ("aes:7", 1.5)]
)
def test_refuses_a_byte_derivation_with_bad_input(subject: str, length: Any) -> None:
    with pytest.raises(LaunchwrightError) as info:
        BOX.derive_bytes(subject, length)
    assert info.value.code == "secrets.sealed.derive"


def test_seals_without_an_index_key_and_refuses_a_blind_index() -> None:
    box = SealedBox(KEY)
    assert box.open(box.seal("x", "a"), "a") == "x"
    with pytest.raises(LaunchwrightError) as info:
        box.blind_index("alice@example.com")
    assert info.value.code == "secrets.sealed.no_index"
