from pathlib import Path

from launchwright.testing.services.lanes import take_lane

LIVE = 101
OTHER = 202
DEAD = 303


def _alive(pid: int) -> bool:
    return pid != DEAD


def test_gives_lane_0_to_the_first_run_and_writes_its_pid(tmp_path: Path) -> None:
    lane = take_lane(tmp_path, pid=LIVE, alive=_alive)
    assert lane.number == 0
    assert (tmp_path / "0.lock").read_text() == str(LIVE)


def test_gives_lane_1_to_a_second_run_while_lane_0_is_held(tmp_path: Path) -> None:
    take_lane(tmp_path, pid=LIVE, alive=_alive)
    assert take_lane(tmp_path, pid=OTHER, alive=_alive).number == 1


def test_takes_over_the_lock_of_a_process_that_ended(tmp_path: Path) -> None:
    (tmp_path / "0.lock").write_text(str(DEAD))
    lane = take_lane(tmp_path, pid=LIVE, alive=_alive)
    assert lane.number == 0
    assert (tmp_path / "0.lock").read_text() == str(LIVE)


def test_frees_the_lane_on_release_for_the_next_run(tmp_path: Path) -> None:
    take_lane(tmp_path, pid=LIVE, alive=_alive).release()
    assert not (tmp_path / "0.lock").exists()
    assert take_lane(tmp_path, pid=OTHER, alive=_alive).number == 0


def test_skips_a_lane_that_another_run_takes_over_right_now(tmp_path: Path) -> None:
    (tmp_path / "0.lock").write_text(str(DEAD))
    (tmp_path / "0.takeover").write_text(str(OTHER))
    assert take_lane(tmp_path, pid=LIVE, alive=_alive).number == 1


def test_makes_the_lock_folder_when_it_is_missing(tmp_path: Path) -> None:
    assert take_lane(tmp_path / "lanes", pid=LIVE, alive=_alive).number == 0
