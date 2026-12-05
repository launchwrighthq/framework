"""One driver object per profile. Boot builds each, so a bad field fails boot with its
key."""

from __future__ import annotations

from collections.abc import Callable, Mapping

from launchwright.kernel import BootError, LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import ProxyProvider
from launchwright.proxy.drivers.proxy.dataimpulse import DataImpulseProxyProvider
from launchwright.proxy.drivers.proxy.fake import FakeProxyProvider
from launchwright.proxy.drivers.proxy.iproyal import IpRoyalProxyProvider
from launchwright.proxy.drivers.proxy.mobile import MobileProxyProvider
from launchwright.proxy.drivers.proxy.webshare import WebshareProxyProvider
from launchwright.proxy.services.leases import Clock
from launchwright.proxy.settings import ProfileSettings
from pydantic import ValidationError

#: Builds the driver of one profile: ``factory(fields, profile=<name>, now=<clock>)``.
type ProfileFactory = Callable[..., ProxyProvider]


def _built_in() -> dict[str, ProfileFactory]:
    return {
        "webshare": WebshareProxyProvider,
        "dataimpulse": DataImpulseProxyProvider,
        "iproyal": IpRoyalProxyProvider,
        "mobile": MobileProxyProvider,
        "fake": FakeProxyProvider,
    }


def _field_of(error: BaseException) -> str | None:
    """The field that a driver config error names: the first pydantic error location."""
    seen: BaseException | None = error
    for _ in range(5):
        if seen is None:
            return None
        if isinstance(seen, LaunchwrightError) and isinstance(seen.context.get("key"), str):
            return str(seen.context["key"])
        if isinstance(seen, ValidationError) and seen.errors():
            return ".".join(str(part) for part in seen.errors()[0]["loc"])
        seen = seen.__cause__
    return None


def _config_error(profile: str, driver: str, error: BaseException) -> LaunchwrightError:
    key = _field_of(error)
    errors = (
        [
            {"key": ".".join(str(p) for p in item["loc"]), "msg": item["msg"]}
            for item in error.errors(include_input=False, include_url=False)
        ]
        if isinstance(error, ValidationError)
        else []
    )
    return LaunchwrightError(
        "proxy.profile.config",
        f'Cannot build proxy profile "{profile}" (driver "{driver}"): '
        + (f'field "{key}" is missing or invalid' if key else "the fields are invalid"),
        context={
            "profile": profile,
            "driver": driver,
            **({"key": key} if key else {}),
            **({"errors": errors} if errors else {}),
        },
    )


class ProxyProfiles:
    """The driver objects of the profiles, built once each. ``extend`` adds a driver kind."""

    def __init__(self, profiles: Mapping[str, ProfileSettings], now: Clock) -> None:
        self._profiles = dict(profiles)
        self._now = now
        self._factories: dict[str, ProfileFactory] = _built_in()
        self._built: dict[str, ProxyProvider] = {}

    def names(self) -> list[str]:
        return list(self._profiles)

    def driver_of(self, profile: str) -> str:
        """The driver kind of a profile."""
        return self._config(profile).driver

    def extend(self, driver: str, factory: ProfileFactory) -> None:
        """Add or replace the factory of a driver kind. The built profiles of that kind drop."""
        self._factories[driver] = factory
        for name, cfg in self._profiles.items():
            if cfg.driver == driver:
                self._built.pop(name, None)

    def get(self, profile: str) -> ProxyProvider:
        """The driver of a profile. Raise ``proxy.profile.unknown``, ``proxy.driver.unknown`` or
        ``proxy.profile.config`` with the bad field in ``context['key']``."""
        built = self._built.get(profile)
        if built is not None:
            return built
        cfg = self._config(profile)
        factory = self._factories.get(cfg.driver)
        if factory is None:
            known = ", ".join(self._factories)
            raise LaunchwrightError(
                "proxy.driver.unknown",
                f'Proxy profile "{profile}" names driver "{cfg.driver}", which is not known '
                f"(known: {known})",
                context={"profile": profile, "driver": cfg.driver, "key": "driver"},
            )
        try:
            built = factory(cfg.fields(), profile=profile, now=self._now)
        except ValidationError as e:
            # The pydantic text holds the input values, and a field can be a password. The
            # context keeps the locations and the messages only.
            raise _config_error(profile, cfg.driver, e) from None
        except LaunchwrightError as e:
            raise _config_error(profile, cfg.driver, e) from e
        self._built[profile] = built
        return built

    def is_inventory(self, profile: str) -> bool:
        """True for a profile whose driver lists its exits: a sync writes them."""
        return self.get(profile).supports("inventory")

    def check(self, env_file: str | None = None) -> None:
        """Build every profile. Raise ``BootError`` with key ``proxy.profiles.<name>.<field>``."""
        for name in self.names():
            try:
                self.get(name)
            except LaunchwrightError as e:
                field = e.context.get("key")
                key = f"proxy.profiles.{name}" + (f".{field}" if isinstance(field, str) else "")
                raise BootError(
                    e.code,
                    f'key "{key}" is missing or invalid ({e.message})',
                    module="proxy",
                    key=key,
                    env_file=env_file,
                ) from e

    async def aclose(self) -> None:
        """Close every built driver that holds a client."""
        for driver in list(self._built.values()):
            close = getattr(driver, "aclose", None)
            if close is not None:
                await close()

    def _config(self, profile: str) -> ProfileSettings:
        cfg = self._profiles.get(profile)
        if cfg is None:
            raise LaunchwrightError(
                "proxy.profile.unknown",
                f'No proxy profile named "{profile}" in proxy.profiles',
                context={"profile": profile},
            )
        return cfg
