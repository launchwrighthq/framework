"""The profiles of the llm service, the driver factories by driver name, and the built driver of
each profile."""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from ..drivers.chat.contract import STREAM, ChatDriver
from .errors import LlmError
from .profiles import DriverFactories, Profile, builtin_drivers
from .routing import RouteLink

type KeyResolver = Callable[[str], Awaitable[str | None]]


@dataclass
class PreparedLink:
    """A link that can run: its profile, model and driver."""

    profile: Profile
    model: str
    driver: Any


@dataclass
class FailedLink:
    """A link that cannot run, with the reason."""

    profile: Profile | None
    model: str
    err: LlmError


class ProfileDrivers:
    def __init__(self, profiles: dict[str, Profile], keys: KeyResolver | None) -> None:
        self.profiles = profiles
        self._keys = keys
        self._factories = builtin_drivers()
        self._built: dict[str, dict[str, Any]] = {}

    def extend(self, driver: str, factories: DriverFactories) -> None:
        """Adds or replaces a driver. Profiles that name it build it at their next call."""
        self._factories[driver] = factories
        for name, p in self.profiles.items():
            if p.driver == driver:
                self._built.pop(name, None)

    def knows(self, driver: str) -> bool:
        return driver in self._factories

    def known(self) -> list[str]:
        return list(self._factories)

    def drivers_of(self, p: Profile) -> dict[str, Any]:
        """The drivers of a profile, built once. Raises ``config`` for a driver it does not know."""
        if p.name not in self._built:
            f = self._factories.get(p.driver)
            if f is None:
                raise LlmError(
                    "config",
                    f'Profile "{p.name}" names driver "{p.driver}", which is not known.',
                    profile=p.name,
                    driver=p.driver,
                )
            self._built[p.name] = {"chat": f.chat(p)} if f.chat is not None else {}
        return self._built[p.name]

    def chat_driver(self, profile: str) -> ChatDriver | None:
        p = self.profiles.get(profile)
        return None if p is None else self.drivers_of(p).get("chat")

    async def api_key_of(self, p: Profile) -> str | None:
        """The API key of a profile, read now. None for a profile without ``key_ref``."""
        if not p.key_ref:
            return None
        if self._keys is None:
            raise LlmError(
                "config",
                f'Profile "{p.name}" has keyRef but no key resolver is set.',
                profile=p.name,
                driver=p.driver,
            )
        key = await self._keys(p.key_ref)
        if not key:
            raise LlmError(
                "config",
                f'The secrets store has no value for key reference "{p.key_ref}"'
                f' of profile "{p.name}".',
                profile=p.name,
                driver=p.driver,
            )
        return key

    def prepare(self, link: RouteLink, streaming: bool = False) -> PreparedLink | FailedLink:
        """The profile, model and chat driver of one link, or the reason the link cannot run. A
        stream needs a driver that supports it."""
        p = self.profiles.get(link.profile)
        if p is None:
            err = LlmError(
                "config", f'Profile "{link.profile}" is not configured.', profile=link.profile
            )
            return FailedLink(None, link.model or "", err)
        model = link.model or p.default_model
        driver = self.drivers_of(p).get("chat")
        if streaming and driver is not None and not driver.supports(STREAM):
            driver = None
        if driver is None:
            reason = f'Driver "{p.driver}" has no chat support.'
            err = LlmError("unsupported", reason, profile=p.name, driver=p.driver)
            return FailedLink(p, model or "", err)
        if not model:
            reason = f'Profile "{p.name}" has no chat model.'
            return FailedLink(p, "", LlmError("config", reason, profile=p.name, driver=p.driver))
        return PreparedLink(p, model, driver)
