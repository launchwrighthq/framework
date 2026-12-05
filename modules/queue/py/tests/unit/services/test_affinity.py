"""The affinity of a worker: one value, a set, or a function called before each claim."""

from __future__ import annotations

from launchwright.queue.services.affinity import WorkerAffinity, claim_affinity


def test_keeps_a_string_as_one_value() -> None:
    assert (claim_affinity("host-12"), claim_affinity(None)) == ("host-12", None)


def test_gives_a_set_as_a_sorted_list_without_repeats() -> None:
    assert claim_affinity(["h2", "h1", "h2"]) == ["h1", "h2"]


def test_calls_the_function_at_each_read() -> None:
    hosts: list[list[str]] = [["h1"]]
    affinity = WorkerAffinity(lambda: hosts[0])
    first = affinity.current()
    hosts[0] = ["h2", "h3"]
    assert (first, affinity.current()) == (["h1"], ["h2", "h3"])
