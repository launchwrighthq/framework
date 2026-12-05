"""Python verifies the deliveries that the TS sender signs."""

import base64
import json
import subprocess
import time
from pathlib import Path
from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.webhooks import lw_signature, verify_inbound

ROOT = Path(__file__).parents[5]
SCRIPT = ROOT / "modules" / "webhooks" / "ts" / "tests" / "support" / "cross.mts"
SECRET = "lwsec_cross-language"
BODIES = [
    b'{"id":"e1","type":"order.paid","created_at":"2026-11-11T12:00:00.000Z","data":{"n":1}}',
    '{ "note": "café ☃",\n  "data": [1, 2.50, null] }'.encode(),
    b"",
]


def _node(stdin: Any, *args: str) -> Any:
    run = subprocess.run(
        ["node", "--import", "tsx", str(SCRIPT), *args],
        cwd=ROOT,
        input=json.dumps(stdin),
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
    )
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout.strip().splitlines()[-1])


def _b64(body: bytes) -> str:
    return base64.b64encode(body).decode("ascii")


def test_ts_signs_and_python_verifies() -> None:
    now = int(time.time())
    headers = _node(
        [
            {"secret": SECRET, "timestamp": now, "deliveryId": "del-ts", "body": _b64(body)}
            for body in BODIES
        ],
        "sign",
    )
    for body, header in zip(BODIES, headers, strict=True):
        sent = {"Lw-Signature": header, "Lw-Delivery": "del-ts"}
        out = verify_inbound(body, sent, lw_signature(SECRET), now=now)
        assert (out.id, out.timestamp, out.body) == ("del-ts", now, body)
        replay = {"Lw-Signature": header, "Lw-Delivery": "del-other"}
        with pytest.raises(LaunchwrightError) as caught:
            verify_inbound(body, replay, lw_signature(SECRET), now=now)
        assert caught.value.code == "webhooks.inbound.signature"
