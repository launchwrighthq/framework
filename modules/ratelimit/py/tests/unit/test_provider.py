"""The provider: a quota with a config limit reads the ConfigReader of the config module."""

import pytest
from dishka import Provider as DishkaProvider
from dishka import Scope, provide
from dishka.exceptions import NoFactoryError
from launchwright.config import ConfigReader
from launchwright.config.services.reader import parse_config_document
from launchwright.db import DbProvider
from launchwright.kernel import BootError, KernelProvider, make_container
from launchwright.ratelimit import Quotas, RateLimiter, RatelimitProvider, provider
from sqlalchemy.ext.asyncio import create_async_engine

SECTION = {
    "quotas": {
        "exports.daily": {"window": "day", "limit": {"config": "hard_limit.{format}.exports"}}
    }
}
DOCUMENT = {
    "version": 1,
    "entries": [
        {
            "key": "hard_limit.xlsx.exports",
            "module": "app",
            "scope": "global",
            "schema": {"type": "integer"},
            "default": 7,
            "summary": "The daily export limit of xlsx files.",
        }
    ],
}


class FakeConfig(DishkaProvider):
    scope = Scope.APP

    @provide
    def reader(self) -> ConfigReader:
        engine = create_async_engine("postgresql+psycopg://lw@127.0.0.1:1/none")
        return ConfigReader(engine, parse_config_document(DOCUMENT), machine_id="m1")


async def test_the_provided_quotas_read_a_config_limit() -> None:
    container = make_container(
        [KernelProvider(), FakeConfig(), RatelimitProvider()],
        {"ratelimit": SECTION},
        announce=False,
    )
    quotas = await container.get(Quotas)
    lines = quotas.plan([{"policy": "exports.daily", "subject": "a", "vars": {"format": "xlsx"}}])
    assert [line.limit for line in lines] == [7]
    await container.close()


def test_boot_names_the_limit_key_when_the_config_module_is_missing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(provider, "_config_installed", lambda: False)
    with pytest.raises(BootError) as info:
        make_container([KernelProvider(), RatelimitProvider()], {"ratelimit": SECTION})
    assert info.value.code == "ratelimit.boot"
    assert "ratelimit.quotas.exports.daily.limit" in str(info.value)


def test_the_container_fails_to_build_without_a_config_reader() -> None:
    with pytest.raises(NoFactoryError) as info:
        make_container([KernelProvider(), RatelimitProvider()], {"ratelimit": SECTION})
    assert "ConfigReader" in str(info.value)


DB = {"db": {"url": "postgresql+psycopg://lw@127.0.0.1:1/none"}}
DEPLOYED = {"kernel": {"deployedEnvs": ["production"]}}
PRODUCTION = ".env.production"


async def test_the_default_store_is_database_when_db_is_bound() -> None:
    container = make_container(
        [KernelProvider(), DbProvider(), RatelimitProvider()], DB, announce=False
    )
    limiter = await container.get(RateLimiter)
    assert limiter.stores.config.default == "database"
    await container.close()


async def test_the_default_store_is_memory_without_db() -> None:
    container = make_container([KernelProvider(), RatelimitProvider()], {}, announce=False)
    limiter = await container.get(RateLimiter)
    assert limiter.stores.config.default == "memory"
    await container.close()


def test_a_deployed_env_refuses_the_memory_store_with_its_key() -> None:
    settings = {**DEPLOYED, "ratelimit": {"store": "memory"}}
    with pytest.raises(BootError) as info:
        make_container(
            [KernelProvider(), RatelimitProvider()],
            settings,
            env_file=PRODUCTION,
            announce=False,
        )
    err = info.value
    assert (err.code, err.module, err.key, err.env_file) == (
        "kernel.driver.local",
        "ratelimit",
        "ratelimit.store",
        PRODUCTION,
    )


async def test_a_deployed_env_boots_with_the_default_database_store() -> None:
    container = make_container(
        [KernelProvider(), DbProvider(), RatelimitProvider()],
        {**DEPLOYED, **DB},
        env_file=PRODUCTION,
        announce=False,
    )
    limiter = await container.get(RateLimiter)
    assert limiter.stores.config.default == "database"
    await container.close()
