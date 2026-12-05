import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.kernel.testing import lane_number, worker_number


def test_reads_the_vitest_pool_id_as_the_worker_number() -> None:
    assert worker_number({"VITEST_POOL_ID": "3"}) == 3


def test_adds_one_to_the_xdist_worker_index() -> None:
    assert worker_number({"PYTEST_XDIST_WORKER": "gw0"}) == 1
    assert worker_number({"PYTEST_XDIST_WORKER": "gw15"}) == 16


def test_gives_worker_1_outside_a_worker_pool() -> None:
    assert worker_number({}) == 1


def test_refuses_a_worker_id_that_is_not_a_number() -> None:
    with pytest.raises(LaunchwrightError, match="PYTEST_XDIST_WORKER"):
        worker_number({"PYTEST_XDIST_WORKER": "master"})


def test_gives_lane_0_when_lw_test_lane_is_unset_or_empty() -> None:
    assert lane_number({}) == 0
    assert lane_number({"LW_TEST_LANE": ""}) == 0


def test_reads_the_lane_that_lw_test_sets() -> None:
    assert lane_number({"LW_TEST_LANE": "0"}) == 0
    assert lane_number({"LW_TEST_LANE": "12"}) == 12


@pytest.mark.parametrize("lane", ["x", "-1", "01", "1.5", " 1"])
def test_refuses_a_malformed_lane_with_testing_lane(lane: str) -> None:
    with pytest.raises(LaunchwrightError, match="LW_TEST_LANE") as caught:
        lane_number({"LW_TEST_LANE": lane})
    assert caught.value.code == "testing.lane"
