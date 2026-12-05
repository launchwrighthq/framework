"""The dishka provider of launchwright-llm."""

from __future__ import annotations

from collections.abc import Mapping
from pathlib import Path
from typing import Any

from dishka import Scope, provide
from launchwright.kernel import BootError, Clock, Provider, Settings

from .services.concurrency import ConcurrencyCap, SlotCache
from .services.ledger import PostgresLedger
from .services.manager import KeyResolver, LlmManager
from .services.policies import (
    AnswerCheck,
    ChainWalk,
    FailoverPolicy,
    LlmPolicies,
    default_answer_check,
    default_chain_walk,
    default_failover,
)
from .services.prices import PostgresPrices
from .services.profiles import DriverFactories
from .services.prompt_store import PostgresPromptOverrides
from .services.prompts import Library
from .settings import LlmSettings


def _table(db: Mapping[str, Any], key: str, default: str) -> str:
    name = ((db.get("tables") or {}).get("llm") or {}).get(key)
    return name if isinstance(name, str) else default


def build_ledger(
    settings: Settings, clock: Clock | None = None
) -> tuple[PostgresLedger, PostgresPrices] | None:
    """The ledger of ``llm_calls`` and the price table, or None when ``llm.ledger.enabled`` is
    false or ``db.url`` is not set. ai-media writes the rows of its calls through it too."""
    cfg = settings.section("llm", LlmSettings)
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    url = db.get("url")
    if not cfg.ledger.enabled or not isinstance(url, str):
        return None
    return (
        PostgresLedger(url, _table(db, "calls", "llm_calls")),
        PostgresPrices(url, _table(db, "prices", "llm_prices"), cfg.prices.cache_ms, clock),
    )


def build_manager(
    settings: Settings,
    *,
    keys: KeyResolver | None = None,
    cache: SlotCache | None = None,
    drivers: Mapping[str, DriverFactories] | None = None,
    clock: Clock | None = None,
    policies: LlmPolicies | None = None,
) -> LlmManager:
    """The service from the shared settings: section ``llm``, and ``db.url`` and ``db.tables.llm``
    for the ledger, the prices and the prompt overrides. ``drivers`` are the product drivers by
    name; each goes through ``LlmManager.extend``. ``clock`` is the time source of the manager
    and of the price and prompt caches. ``policies`` replace the failover, answer check and chain
    walk decisions."""
    cfg = settings.section("llm", LlmSettings)
    db: Mapping[str, Any] = settings.get("db", {}) or {}
    url = db.get("url") if isinstance(db.get("url"), str) else None
    if (cfg.ledger.enabled or cfg.prompts.overrides) and url is None:
        key = "llm.ledger.enabled" if cfg.ledger.enabled else "llm.prompts.overrides"
        raise BootError(
            "llm.config",
            f'key "{key}" needs db.url, and it is not set',
            module="llm",
            key=key,
            env_file=settings.env_file,
        )
    prompts_dir = cfg.prompts.dir
    if prompts_dir is not None and not Path(prompts_dir).is_dir():
        raise BootError(
            "llm.config",
            f'key "llm.prompts.dir" names folder "{prompts_dir}", which does not exist',
            module="llm",
            key="llm.prompts.dir",
            env_file=settings.env_file,
        )
    prices = (
        PostgresPrices(url, _table(db, "prices", "llm_prices"), cfg.prices.cache_ms, clock)
        if url
        else None
    )
    manager = LlmManager(
        cfg,
        keys=keys,
        ledger=PostgresLedger(url, _table(db, "calls", "llm_calls"))
        if url and cfg.ledger.enabled
        else None,
        prices=prices.price_for if prices else None,
        cap=ConcurrencyCap(cache, wait_ms=cfg.concurrency.wait_ms, poll_ms=cfg.concurrency.poll_ms)
        if cache is not None
        else None,
        prompts=Library(Path(prompts_dir)) if prompts_dir else None,
        overrides=PostgresPromptOverrides(
            url, _table(db, "prompts", "llm_prompts"), cfg.prompts.cache_ms, clock
        )
        if url and cfg.prompts.overrides
        else None,
        env_file=settings.env_file,
        clock=clock,
        policies=policies,
    )
    for name, factories in (drivers or {}).items():
        manager.extend(name, factories)
    return manager


class LlmProvider(Provider):
    """Provides the ``LlmManager`` at APP scope. Boot checks every profile, chain and prompt file.

    ``keys`` reads an API key by its reference, for example from ``launchwright.secrets``.
    ``cache`` is a cache manager for the concurrency cap, such as
    ``launchwright.cache.CacheManager``. ``drivers`` are the product drivers by name, so that boot
    checks a profile that names one.

    ``FailoverPolicy``, ``AnswerCheck`` and ``ChainWalk`` are provided with their defaults. A
    project provider after this one in the list provides its own to replace one.
    """

    name = "llm"
    section = "llm"
    settings_model = LlmSettings
    scope = Scope.APP

    def __init__(
        self,
        keys: KeyResolver | None = None,
        cache: SlotCache | None = None,
        drivers: Mapping[str, DriverFactories] | None = None,
    ) -> None:
        super().__init__()
        self.keys = keys
        self.cache = cache
        self.drivers = dict(drivers or {})

    def boot(self, settings: Settings) -> None:
        build_manager(
            settings, keys=self.keys, cache=self.cache, drivers=self.drivers
        ).check_drivers()

    @provide
    def failover(self) -> FailoverPolicy:
        return default_failover

    @provide
    def answer_check(self) -> AnswerCheck:
        return default_answer_check

    @provide
    def chain_walk(self) -> ChainWalk:
        return default_chain_walk

    @provide
    def manager(
        self,
        settings: Settings,
        clock: Clock,
        failover: FailoverPolicy,
        answer_check: AnswerCheck,
        chain_walk: ChainWalk,
    ) -> LlmManager:
        return build_manager(
            settings,
            keys=self.keys,
            cache=self.cache,
            drivers=self.drivers,
            clock=clock,
            policies=LlmPolicies(failover, answer_check, chain_walk),
        )
