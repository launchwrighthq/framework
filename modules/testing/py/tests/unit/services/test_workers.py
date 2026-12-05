import math

import pytest
from launchwright.kernel import LaunchwrightError
from launchwright.testing import WorkerReport, worker_count
from launchwright.testing.services.workers import cgroup_headroom

GIB = 1024**3
NO_QUOTA = "max 100000"
NO_CGROUP = ""


@pytest.mark.parametrize(
    ("cpus", "memory", "cpu_max", "environ", "workers"),
    [
        (16, 12 * GIB, NO_QUOTA, {}, 5),
        (16, 12 * GIB, NO_QUOTA, {"DEVBOX_TOKENS": "4"}, 4),
        (16, 12 * GIB, NO_QUOTA, {"LW_TEST_WORKERS": "0"}, 1),
        (16, 64 * GIB, "400000 100000", {}, 3),
        (64, 256 * GIB, NO_QUOTA, {}, 16),
        (2, 3 * GIB, NO_QUOTA, {}, 1),
    ],
)
def test_takes_the_smallest_of_cpus_memory_cap_and_overrides(
    cpus: int, memory: int, cpu_max: str, environ: dict[str, str], workers: int
) -> None:
    report = worker_count(
        cpus=cpus,
        mem_available=memory,
        cpu_max=cpu_max,
        cgroup_memory=NO_CGROUP,
        environ=environ,
    )
    assert report.workers == workers


def test_reports_each_input_of_the_count() -> None:
    report = worker_count(
        cpus=16,
        mem_available=12 * GIB,
        cpu_max="400000 100000",
        cgroup_memory=NO_CGROUP,
        environ={"LW_TEST_WORKERS": "8", "DEVBOX_TOKENS": "6"},
    )
    assert report == WorkerReport(workers=3, cpus=4, memory=12 * GIB, cap=16, env=8, devbox=6)


def test_rounds_a_fractional_cgroup_quota_down() -> None:
    report = worker_count(
        cpus=16,
        mem_available=64 * GIB,
        cpu_max="250000 100000",
        cgroup_memory=NO_CGROUP,
        environ={},
    )
    assert (report.cpus, report.workers) == (2, 1)


def test_keeps_one_cpu_for_a_quota_below_one() -> None:
    report = worker_count(
        cpus=16,
        mem_available=64 * GIB,
        cpu_max="50000 100000",
        cgroup_memory=NO_CGROUP,
        environ={},
    )
    assert (report.cpus, report.workers) == (1, 1)


def test_limits_the_cpus_to_the_lowest_quota_of_the_parent_cgroups_as_the_ts_side_does() -> None:
    report = worker_count(
        cpus=16,
        mem_available=64 * GIB,
        cpu_max="max 100000\n400000 100000\n800000 100000\nmax 100000",
        cgroup_memory=NO_CGROUP,
        environ={},
    )
    assert (report.cpus, report.workers) == (4, 3)


def test_ignores_a_cgroup_without_a_quota() -> None:
    report = worker_count(
        cpus=8, mem_available=64 * GIB, cpu_max="max 100000", cgroup_memory=NO_CGROUP, environ={}
    )
    assert (report.cpus, report.workers) == (8, 7)


def test_refuses_a_worker_override_that_is_not_a_number() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        worker_count(
            cpus=8,
            mem_available=64 * GIB,
            cpu_max=NO_QUOTA,
            cgroup_memory=NO_CGROUP,
            environ={"LW_TEST_WORKERS": "many"},
        )
    assert caught.value.code == "testing.env"
    assert "LW_TEST_WORKERS" in caught.value.message


def test_sizes_the_memory_term_by_a_cgroup_headroom_below_mem_available() -> None:
    high, current = 16 * GIB, 4 * GIB
    report = worker_count(
        cpus=16,
        mem_available=32 * GIB,
        cpu_max=NO_QUOTA,
        cgroup_memory=f"{high} max {current} 0",
        environ={},
    )
    assert report.memory == high - current
    assert report.workers == math.floor((high - current - 4 * GIB) / (1.5 * GIB))


@pytest.mark.parametrize("cgroup_memory", [NO_CGROUP, f"max max {GIB} 0"])
def test_keeps_mem_available_when_the_process_has_no_cgroup_memory_limit(
    cgroup_memory: str,
) -> None:
    mem_available = 12 * GIB
    report = worker_count(
        cpus=16,
        mem_available=mem_available,
        cpu_max=NO_QUOTA,
        cgroup_memory=cgroup_memory,
        environ={},
    )
    expected = math.floor((mem_available - 4 * GIB) / (1.5 * GIB))
    assert (report.memory, report.workers) == (mem_available, expected)


def test_subtracts_memory_current_from_the_lower_of_memory_high_and_memory_max() -> None:
    assert cgroup_headroom(f"{20 * GIB} {24 * GIB} {5 * GIB} 0") == 15 * GIB
    assert cgroup_headroom(f"max {8 * GIB} {GIB} 0") == 7 * GIB


def test_keeps_the_headroom_of_a_level_whose_memory_is_mostly_inactive_page_cache() -> None:
    high, current, inactive_file = 16 * GIB, 20 * GIB, 14 * GIB
    headroom = cgroup_headroom(f"{high} max {current} {inactive_file}")
    assert headroom == high - (current - inactive_file)


def test_counts_no_negative_use_when_inactive_file_exceeds_memory_current() -> None:
    assert cgroup_headroom(f"{10 * GIB} max {GIB} {2 * GIB}") == 10 * GIB


def test_ignores_a_cgroup_level_where_both_memory_limits_are_max() -> None:
    assert cgroup_headroom(f"max max {GIB} 0\n{10 * GIB} max {2 * GIB} 0") == 8 * GIB
    assert cgroup_headroom(f"max max {GIB} 0") is None


def test_takes_a_parent_memory_limit_that_is_lower_than_the_limit_of_the_child() -> None:
    assert cgroup_headroom(f"{30 * GIB} max {2 * GIB} 0\n{24 * GIB} max {20 * GIB} 0") == 4 * GIB


def test_gives_zero_headroom_for_a_cgroup_above_its_memory_high() -> None:
    assert cgroup_headroom(f"{GIB} max {2 * GIB} 0") == 0


def test_gives_no_headroom_when_the_process_has_no_cgroup() -> None:
    assert cgroup_headroom(NO_CGROUP) is None


def test_refuses_a_memory_line_that_is_not_four_cgroup_values() -> None:
    with pytest.raises(LaunchwrightError) as caught:
        cgroup_headroom(f"max max {GIB}")
    assert caught.value.code == "testing.host"
