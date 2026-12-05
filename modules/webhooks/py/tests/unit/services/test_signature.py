"""The shared signature cases of fixtures/signatures/vectors.json. TS checks the same file."""

import base64
import json
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.webhooks import (
    InboundVerifier,
    hmac_sha256_hex,
    lw_signature,
    standard_webhooks,
    verify_inbound,
)

FIXTURES = Path(__file__).parents[4] / "fixtures"
VECTORS: list[dict[str, Any]] = json.loads((FIXTURES / "signatures" / "vectors.json").read_text())[
    "vectors"
]


def verifier_of(v: dict[str, Any]) -> InboundVerifier:
    if v["scheme"] == "lw":
        return lw_signature(v["secret"])
    if v["scheme"] == "standard":
        return standard_webhooks(v["secret"])
    return hmac_sha256_hex(v.get("header", ""), v["secret"], id_header=v.get("idHeader"))


def run(v: dict[str, Any]) -> dict[str, Any]:
    try:
        out = verify_inbound(
            base64.b64decode(v["body"]), v["headers"], verifier_of(v), now=v["nowSec"]
        )
    except LaunchwrightError as error:
        return {"ok": False, "code": error.code}
    return {"ok": True, "id": out.id, "timestamp": out.timestamp, "dedupeKey": out.dedupe_key}


def test_has_cases() -> None:
    assert len(VECTORS) > 5


@pytest.mark.parametrize("vector", VECTORS, ids=[v["name"] for v in VECTORS])
def test_shared_case(vector: dict[str, Any]) -> None:
    assert run(vector) == vector["expect"]
