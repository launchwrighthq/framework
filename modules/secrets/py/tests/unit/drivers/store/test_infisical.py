import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.secrets import InfisicalSecretsDriver

from ....support.stub_cloud import INFISICAL, StubCloud

STUB = "http://stub.test"


async def test_does_not_follow_a_redirect_and_names_the_status() -> None:
    cloud = StubCloud({"API_TOKEN": "fixture-token-2"})
    cloud.infisical_redirect = "http://elsewhere.test"
    driver = InfisicalSecretsDriver({"siteUrl": STUB, **INFISICAL}, client=cloud.client())
    with pytest.raises(LaunchwrightError) as info:
        await driver.get("API_TOKEN")
    assert info.value.code == "secrets.infisical.get"
    reason = "redirect HTTP 302, not followed"
    assert info.value.message == f'infisical: get of "API_TOKEN" failed ({reason})'
    assert [r.url.host for r in cloud.requests] == ["stub.test", "stub.test"]


async def test_logs_in_once_for_two_calls() -> None:
    cloud = StubCloud({"API_TOKEN": "fixture-token-2"})
    driver = InfisicalSecretsDriver({"siteUrl": STUB, **INFISICAL}, client=cloud.client())
    await driver.get("API_TOKEN")
    await driver.list("API_")
    logins = [r for r in cloud.requests if r.url.path.endswith("/universal-auth/login")]
    assert len(logins) == 1
