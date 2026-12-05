"""A project replaces the claim filter of the pool with a dishka provider, with no subclass."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

import pytest
from dishka import AsyncContainer, Scope, provide
from launchwright.db import DbProvider
from launchwright.db.testing import CommittedDb
from launchwright.kernel import Clock, Provider, make_container
from launchwright.proxy import (
    Candidate,
    ClaimContext,
    ClaimFilter,
    ProxyModuleProvider,
    ProxyPool,
    default_claim_filter,
)
from launchwright.secrets import SealedBox, SecretsProvider
from sqlalchemy.ext.asyncio import AsyncEngine

from ...support.pool import insert_exit

PROXY = {"profiles": {"dc": {"driver": "fake"}}, "tasks": {"crawl": {"chain": "dc"}}}


def not_exit_a(candidate: Candidate, ctx: ClaimContext) -> bool:
    return candidate.exit_id != "dc:a" and default_claim_filter(candidate, ctx)


class SkipExitA(Provider):
    name = "app"
    requires = ("proxy",)
    scope = Scope.APP

    @provide
    def claim_filter(self) -> ClaimFilter:
        return not_exit_a


@pytest.fixture
async def opened() -> AsyncIterator[list[AsyncContainer]]:
    containers: list[AsyncContainer] = []
    yield containers
    for c in containers:
        await c.close()


async def pool_of(
    db: CommittedDb, opened: list[AsyncContainer], *extra: Provider
) -> tuple[AsyncContainer, ProxyPool]:
    keys = {"key": SealedBox.generate_key(), "indexKey": SealedBox.generate_key()}
    settings: dict[str, Any] = {
        "db": {"url": db.url},
        "secrets": {"sealed": keys},
        "proxy": PROXY,
    }
    providers = [DbProvider(), SecretsProvider(), ProxyModuleProvider(), *extra]
    container = make_container(providers, settings, announce=False)
    opened.append(container)
    box, now = await container.get(SealedBox), (await container.get(Clock)).now()
    for name, ip in (("a", "198.51.100.1"), ("b", "203.0.113.1")):
        await insert_exit(db.engine, box, now, profile="dc", id=name, country="US", ip=ip)
    return container, await container.get(ProxyPool)


async def test_provides_the_default_filter_that_claims_the_first_ranked_exit(
    pool_db: AsyncEngine, committed_db: CommittedDb, opened: list[AsyncContainer]
) -> None:
    container, pool = await pool_of(committed_db, opened)
    assert await container.get(ClaimFilter) is default_claim_filter
    assigned = await pool.assign("h1", "crawl")
    assert assigned is not None
    assert assigned.exit_id == "dc:a"


async def test_takes_a_project_filter_that_keeps_the_holder_off_an_exit(
    pool_db: AsyncEngine, committed_db: CommittedDb, opened: list[AsyncContainer]
) -> None:
    _, pool = await pool_of(committed_db, opened, SkipExitA())
    assigned = await pool.assign("h1", "crawl")
    assert assigned is not None
    assert assigned.exit_id == "dc:b"
