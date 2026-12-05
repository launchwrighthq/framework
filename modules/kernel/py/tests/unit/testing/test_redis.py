import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import redis_test_url

URL = "redis://127.0.0.1:56379"


def test_uses_index_worker_minus_1() -> None:
    assert redis_test_url({"LW_TEST_REDIS_URL": URL, "PYTEST_XDIST_WORKER": "gw0"}) == f"{URL}/0"
    assert redis_test_url({"LW_TEST_REDIS_URL": URL, "VITEST_POOL_ID": "16"}) == f"{URL}/15"


def test_refuses_a_worker_past_the_16_redis_databases() -> None:
    with pytest.raises(LaunchwrightError, match="16"):
        redis_test_url({"LW_TEST_REDIS_URL": URL, "PYTEST_XDIST_WORKER": "gw16"})


def test_fails_with_testing_services_without_lw_test_redis_url() -> None:
    with pytest.raises(LaunchwrightError, match="lw test") as raised:
        redis_test_url({"PYTEST_XDIST_WORKER": "gw0"})
    assert raised.value.code == "testing.services"
