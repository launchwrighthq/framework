"""The parent-death hook of the subprocess spawner, without a child process."""

from __future__ import annotations

import threading

from launchwright.gpu.agent.services.process import die_with_agent


def test_gives_no_parent_death_hook_off_the_main_thread() -> None:
    """Linux sends the signal when the forking thread ends, so a short thread must not set it."""
    hooks: list[object] = []
    thread = threading.Thread(target=lambda: hooks.append(die_with_agent()))
    thread.start()
    thread.join()
    assert hooks == [None]
