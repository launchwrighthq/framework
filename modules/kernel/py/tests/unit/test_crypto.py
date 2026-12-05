import base64
import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import hmac_base64, hmac_hex, safe_equal

CASES_FILE = Path(__file__).parents[3] / "fixtures" / "shared-helpers.cases.json"


@pytest.mark.parametrize(
    ("a", "b", "expected"),
    [
        ("secret", "secret", True),
        (b"secret", b"secret", True),
        ("secret", b"secret", True),
        ("secret", "secreT", False),
        ("secret", "secret-longer", False),
        ("", "", True),
    ],
)
def test_safe_equal(a: str | bytes, b: str | bytes, expected: bool) -> None:
    assert safe_equal(a, b) is expected


def _cases(name: str) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = json.loads(CASES_FILE.read_text(encoding="utf-8"))[name]
    return cases


@pytest.mark.parametrize("case", _cases("hmacHex"), ids=lambda c: c["key"])
def test_hmac_hex_gives_the_digest_of_the_shared_vectors(case: dict[str, Any]) -> None:
    assert hmac_hex(case["key"], case["parts"]) == case["hex"]


@pytest.mark.parametrize("case", _cases("hmacBase64"), ids=lambda c: c["keyBase64"])
def test_hmac_base64_gives_the_digest_of_the_shared_vectors(case: dict[str, Any]) -> None:
    key = base64.b64decode(case["keyBase64"])
    assert hmac_base64(key, case["parts"]) == case["base64"]


def test_hmac_hex_signs_one_part_and_bytes_parts_alike() -> None:
    assert hmac_hex("k", "a.b") == hmac_hex(b"k", [b"a.", "b"])
