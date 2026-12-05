from pathlib import Path

import httpx
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing import recorded_http

REFUND = Path(__file__).parents[4] / "fixtures" / "http" / "example" / "refund-partial.json"


def test_answers_the_exchanges_in_order() -> None:
    client = httpx.Client(transport=recorded_http(REFUND))
    created = client.post(
        "https://api.example.com/v1/refunds",
        content="charge=ch_1&amount=500",
        headers={"content-type": "application/x-www-form-urlencoded"},
    )
    fetched = client.get("https://api.example.com/v1/refunds/re_1")
    assert (created.status_code, created.json()) == (200, {"id": "re_1", "status": "succeeded"})
    assert created.headers["content-type"] == "application/json"
    assert fetched.json() == {"id": "re_1", "status": "succeeded", "amount": 500}


async def test_answers_an_async_client() -> None:
    async with httpx.AsyncClient(transport=recorded_http(str(REFUND))) as client:
        await client.post("https://api.example.com/v1/refunds", content="charge=ch_1&amount=500")
        fetched = await client.get("https://api.example.com/v1/refunds/re_1")
    assert fetched.json()["amount"] == 500


def test_fails_an_unmatched_request_with_the_closest_recorded_request() -> None:
    client = httpx.Client(transport=recorded_http(REFUND))
    with pytest.raises(LaunchwrightError) as caught:
        client.get("https://api.example.com/v1/refunds/re_2")
    assert caught.value.code == "testing.http"
    assert "GET https://api.example.com/v1/refunds/re_2" in caught.value.message
    assert "closest: GET https://api.example.com/v1/refunds/re_1" in caught.value.message


def test_fails_a_request_whose_body_differs_from_the_recording() -> None:
    client = httpx.Client(transport=recorded_http(REFUND))
    with pytest.raises(LaunchwrightError) as caught:
        client.post("https://api.example.com/v1/refunds", content="charge=ch_1&amount=900")
    assert "closest: POST https://api.example.com/v1/refunds" in caught.value.message


def test_counts_the_unused_exchanges_with_remaining() -> None:
    transport = recorded_http(REFUND)
    client = httpx.Client(transport=transport)
    assert transport.remaining() == 2
    client.post("https://api.example.com/v1/refunds", content="charge=ch_1&amount=500")
    assert transport.remaining() == 1


def test_refuses_a_file_of_another_format(tmp_path: Path) -> None:
    file = tmp_path / "old.json"
    file.write_text('{"format": 2, "driver": "x", "recorded": "2026-11-11", "exchanges": []}')
    with pytest.raises(LaunchwrightError) as caught:
        recorded_http(file)
    assert caught.value.code == "testing.http"
    assert "format 1" in caught.value.message
