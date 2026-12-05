"""The guarded moves of an effect store, run from every state, for the checks against
contracts/jobs/effects.json."""

from __future__ import annotations

import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from launchwright.queue import EffectStore
from launchwright.queue.services.effects import EFFECT_STATES
from launchwright.queue.services.ledger import submit_sources

ROOT = Path(__file__).parents[5]
CONTRACT: dict[str, Any] = json.loads((ROOT / "contracts/jobs/effects.json").read_text())
NAME = "report.push"


@dataclass(frozen=True)
class Seeded:
    """A store with a running job of ``owner`` and, unless the state is None, one effect row."""

    store: EffectStore
    effect_id: str
    job_id: str
    owner: str
    key: str


type Seed = Callable[[str | None], Awaitable[Seeded]]
type Move = Callable[[Seeded], Awaitable[bool]]


def contract_pairs(*by: str) -> set[tuple[str | None, str]]:
    """The (from, to) pairs of the transitions that the actors ``by`` make."""
    return {(t["from"], t["to"]) for t in CONTRACT["x-transitions"] if t["by"] in by}


def _submit(policy: str) -> Move:
    async def move(s: Seeded) -> bool:
        allowed = submit_sources(policy)
        store = s.store
        found = await store.submit(s.effect_id, s.job_id, s.owner, NAME, s.key, policy, {}, allowed)
        return found is not None

    return move


async def _confirm(s: Seeded) -> bool:
    return await s.store.confirm(s.effect_id, "{}")


async def _fail(s: Seeded) -> bool:
    return await s.store.fail(s.effect_id, "refused")


async def _settle_failed(s: Seeded) -> bool:
    return await s.store.fail(s.effect_id, "not done", source="uncertain")


async def _uncertain(s: Seeded) -> bool:
    return await s.store.uncertain(s.effect_id, "timeout")


MOVES: list[Move] = [
    _submit("reconcile"),
    _submit("idempotent"),
    _confirm,
    _fail,
    _settle_failed,
    _uncertain,
]


async def observed_pairs(seed: Seed) -> set[tuple[str | None, str]]:
    """Each (from, to) pair that a move of ``MOVES`` makes from a fresh row in each state."""
    found: set[tuple[str | None, str]] = set()
    for state in [None, *EFFECT_STATES]:
        for move in MOVES:
            seeded = await seed(state)
            if await move(seeded):
                row = await seeded.store.get(NAME, seeded.key)
                assert row is not None
                found.add((state, row.state))
    return found
