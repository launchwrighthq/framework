from typing import Any

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets import AwsSecretsManagerDriver, AwsSsmDriver

from ...support.stub_cloud import REGION, STATIC_CREDENTIALS, StubCloud

STUB = "http://stub.test"


def _ssm(cloud: StubCloud, **cfg: Any) -> AwsSsmDriver:
    return AwsSsmDriver({"region": REGION, "endpoint": STUB, **cfg}, client=cloud.client())


@pytest.mark.parametrize(
    ("cfg", "code", "key"),
    [
        ({"accessKeyId": "AKIDFIXTURESTATIC001"}, "secrets.aws.credentials", "secretAccessKey"),
        ({}, "secrets.aws.credentials", "accessKeyId"),
        ({**STATIC_CREDENTIALS, "region": None}, "secrets.aws.region", "region"),
    ],
)
def test_refuses_a_config_without_keys_or_region_and_names_the_key(
    cfg: dict[str, Any], code: str, key: str
) -> None:
    with pytest.raises(LaunchwrightError) as info:
        AwsSsmDriver({"region": REGION, **cfg})
    assert (info.value.code, info.value.context["key"]) == (code, key)


async def test_names_the_key_and_the_aws_error_and_never_a_value() -> None:
    cloud = StubCloud({"DB_PASSWORD": "fixture-password-1"})
    cloud.aws_failure = "AccessDeniedException"
    driver = _ssm(cloud, **STATIC_CREDENTIALS)
    with pytest.raises(LaunchwrightError) as info:
        await driver.get("DB_PASSWORD")
    assert info.value.code == "secrets.aws-ssm.get"
    assert info.value.message == 'aws-ssm: get of "DB_PASSWORD" failed (AccessDeniedException)'
    assert len(cloud.requests) == 1


async def test_tries_a_throttled_call_max_attempts_times() -> None:
    cloud = StubCloud({})
    cloud.aws_failure = "ThrottlingException"
    driver = _ssm(cloud, maxAttempts=2, **STATIC_CREDENTIALS)
    with pytest.raises(LaunchwrightError) as info:
        await driver.list("")
    assert info.value.code == "secrets.aws-ssm.list"
    assert len(cloud.requests) == 2


async def test_signs_with_the_session_token_and_the_service_of_the_driver() -> None:
    cloud = StubCloud({"myapp/A": "1"})
    cfg = {"region": REGION, "endpoint": STUB, "prefix": "myapp/", **STATIC_CREDENTIALS}
    cfg["sessionToken"] = "fixture-session"
    driver = AwsSecretsManagerDriver(cfg, client=cloud.client())
    assert await driver.get("A") == "1"
    request = cloud.requests[0]
    assert request.headers["x-amz-security-token"] == "fixture-session"
    assert f"/{REGION}/secretsmanager/aws4_request" in request.headers["authorization"]
    assert "x-amz-security-token" in request.headers["authorization"]


async def test_sends_each_request_with_the_timeout_seconds_of_the_config() -> None:
    cloud = StubCloud({"A": "1"})
    driver = _ssm(cloud, timeoutSeconds=42, **STATIC_CREDENTIALS)
    assert await driver.get("A") == "1"
    timeout = cloud.requests[0].extensions["timeout"]
    assert timeout == {"connect": 42.0, "read": 42.0, "write": 42.0, "pool": 42.0}
