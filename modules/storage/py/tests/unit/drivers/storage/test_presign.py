"""Presign parity: the URLs of fixtures/presign/cases.json come from the TS drivers.

The Python drivers must give the same URLs for the same config, key, time and credentials.
"""

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import botocore.auth
import pytest
from launchwright.storage import LocalStorageDriver, S3StorageDriver, verify_local_signature

FIXTURE: dict[str, Any] = json.loads(
    (Path(__file__).resolve().parents[5] / "fixtures" / "presign" / "cases.json").read_text()
)
NOW = datetime.fromisoformat(FIXTURE["now"].replace("Z", "+00:00"))
SECRET: str = FIXTURE["localSigningKey"]


@pytest.fixture
def fixed_time(monkeypatch: pytest.MonkeyPatch) -> None:
    # botocore reads the signing time here; it has no option for a fixed time.
    monkeypatch.setattr(botocore.auth, "get_current_datetime", lambda: NOW.replace(tzinfo=None))


@pytest.mark.parametrize("case", FIXTURE["s3"], ids=[c["name"] for c in FIXTURE["s3"]])
def test_s3_presign_equals_ts(case: dict[str, Any], fixed_time: None) -> None:
    driver = S3StorageDriver({**case["config"], **FIXTURE["credentials"]})
    url = driver.presign(
        case["key"],
        method=case["method"],
        expires_in=case["expiresIn"],
        content_type=case.get("contentType"),
    )
    assert url == case["url"]


@pytest.mark.parametrize("case", FIXTURE["local"], ids=[c["name"] for c in FIXTURE["local"]])
def test_local_presign_equals_ts(case: dict[str, Any], tmp_path: Path) -> None:
    driver = LocalStorageDriver(
        {"root": str(tmp_path), "baseUrl": case["baseUrl"], "signingKey": SECRET}, clock=lambda: NOW
    )
    url = driver.presign(
        case["key"],
        method=case["method"],
        expires_in=case["expiresIn"],
        content_type=case.get("contentType"),
    )
    assert url == case["url"]


def test_verify_accepts_a_ts_url_and_refuses_changes() -> None:
    get, put = FIXTURE["local"]
    grant = verify_local_signature(get["url"], get["key"], secret=SECRET, now=NOW)
    assert grant is not None
    assert grant.method == "GET"
    assert grant.expires_at == NOW + timedelta(seconds=900)
    put_grant = verify_local_signature(put["url"], put["key"], secret=SECRET, method="PUT", now=NOW)
    assert put_grant is not None
    assert put_grant.content_type == "image/svg+xml"

    later = NOW + timedelta(seconds=901)
    assert verify_local_signature(get["url"], get["key"], secret=SECRET, now=later) is None
    assert verify_local_signature(get["url"], "t1/other.jpg", secret=SECRET, now=NOW) is None
    assert (
        verify_local_signature(get["url"], get["key"], secret=SECRET, method="PUT", now=NOW) is None
    )
    assert verify_local_signature(get["url"], get["key"], secret=SECRET + "x", now=NOW) is None
    as_put = get["url"].replace("X-Lw-Method=GET", "X-Lw-Method=PUT")
    assert verify_local_signature(as_put, get["key"], secret=SECRET, now=NOW) is None
    other_type = put["url"].replace("image%2Fsvg%2Bxml", "text%2Fhtml")
    assert verify_local_signature(other_type, put["key"], secret=SECRET, now=NOW) is None


def test_driver_verify_round_trip(tmp_path: Path) -> None:
    driver = LocalStorageDriver(
        {"root": str(tmp_path), "baseUrl": "http://x.test/s", "signingKey": SECRET},
        clock=lambda: datetime.now(UTC),
    )
    url = driver.presign("t1/a.txt", method="GET", expires_in=60)
    grant = driver.verify(url, "t1/a.txt")
    assert grant is not None
    assert grant.key == "t1/a.txt"
    assert driver.verify(url, "t1/b.txt") is None
