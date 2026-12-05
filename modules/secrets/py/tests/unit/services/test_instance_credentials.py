from __future__ import annotations

import httpx
import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets.services.instance_credentials import (
    InstanceCredentialOptions,
    InstanceMetadata,
)

from ...support.stub_cloud import ECS_RELATIVE_URI

STUB = "http://stub.test"
ECS_TOKEN = "fixture-ecs-auth-token"


def _metadata(handler: httpx.MockTransport) -> InstanceMetadata:
    options = InstanceCredentialOptions(
        source="ecs",
        imds_endpoint=STUB,
        ecs_endpoint=STUB,
        timeout=1.0,
        ecs_relative_uri=ECS_RELATIVE_URI,
        ecs_auth_token=ECS_TOKEN,
    )
    return InstanceMetadata(options, httpx.AsyncClient(transport=handler))


async def test_refuses_a_redirect_of_the_ecs_endpoint_without_following_it() -> None:
    sent: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(302, headers={"location": "http://elsewhere.test/creds"})

    with pytest.raises(LaunchwrightError) as info:
        await _metadata(httpx.MockTransport(answer)).raw_credentials()
    assert info.value.code == "secrets.instance.credentials"
    assert "HTTP 302" in info.value.message
    assert [str(r.url) for r in sent] == [f"{STUB}{ECS_RELATIVE_URI}"]


async def test_names_the_call_when_the_endpoint_does_not_answer() -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(LaunchwrightError) as info:
        await _metadata(httpx.MockTransport(answer)).raw_credentials()
    assert info.value.code == "secrets.instance.credentials"
    assert info.value.message == f"instance: ECS credentials at {STUB}{ECS_RELATIVE_URI} failed"
    assert ECS_TOKEN not in str(info.value.context)
