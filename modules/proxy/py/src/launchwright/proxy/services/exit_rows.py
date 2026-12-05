"""One ``proxy.exits`` row and its endpoint. The password reaches the row only sealed."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Protocol, cast

from launchwright.kernel import LaunchwrightError
from launchwright.proxy.drivers.proxy.contract import Proxy, ProxyScheme
from pydantic import SecretStr


class SecretBox(Protocol):
    """The part of the ``secrets`` sealed box that the pool uses. ``SealedBox`` of
    ``launchwright-secrets`` fits it."""

    def seal(self, plain: str, aad: str) -> str: ...

    def open(self, sealed: str, aad: str) -> str: ...


@dataclass(frozen=True)
class ExitRow:
    """A ``proxy.exits`` row. ``secret`` is the sealed password, never the plain one."""

    id: str
    profile: str
    driver: str
    plan: str | None
    external_id: str
    scheme: str
    host: str
    port: int
    exit_ip: str | None
    country: str | None
    username: str | None
    secret: str | None = None
    valid: bool = True
    expires_at: datetime | None = None
    revision: int = 1
    last_seen_at: datetime | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None

    @classmethod
    def of(cls, row: Mapping[Any, Any]) -> ExitRow:
        return cls(**{name: row[name] for name in cls.__dataclass_fields__})

    def __repr__(self) -> str:
        return f"ExitRow({self.id}, valid={self.valid}, revision={self.revision})"


def exit_id_of(profile: str, external_id: str) -> str:
    """The row id of an exit: ``<profile>:<external_id>``."""
    return f"{profile}:{external_id}"


def secret_aad(exit_id: str) -> str:
    """The AAD of a sealed secret, so a sealed value that moves to another row does not open."""
    return f"proxy.exits.secret:{exit_id}"


def open_secret(row: ExitRow, box: SecretBox) -> str | None:
    """The plain password of a row. Raise ``proxy.exit.sealed`` when the sealed value does not
    open."""
    if row.secret is None:
        return None
    try:
        return box.open(row.secret, secret_aad(row.id))
    except LaunchwrightError as e:
        raise LaunchwrightError(
            "proxy.exit.sealed",
            "The sealed secret of a proxy exit does not open; check secrets.sealed.key",
            context={"profile": row.profile, "exit": row.id},
        ) from e


def endpoint_of(row: ExitRow, box: SecretBox) -> Proxy:
    """The endpoint of a row, with the opened password."""
    password = open_secret(row, box)
    return Proxy(
        id=row.external_id,
        profile=row.profile,
        driver=row.driver,
        scheme=cast(ProxyScheme, row.scheme),
        host=row.host,
        port=row.port,
        username=row.username,
        password=SecretStr(password) if password is not None else None,
        country=row.country,
        exit_ip=row.exit_ip,
    )


def endpoint_changed(row: ExitRow, proxy: Proxy, box: SecretBox) -> bool:
    """True when the endpoint or the secret of ``row`` differs from ``proxy``."""
    return (
        row.scheme != proxy.scheme
        or row.host != proxy.host
        or row.port != proxy.port
        or row.username != proxy.username
        or open_secret(row, box) != proxy.secret()
    )


def values_of(
    proxy: Proxy,
    box: SecretBox,
    *,
    now: datetime,
    plan: str | None = None,
    expires_at: datetime | None = None,
) -> dict[str, Any]:
    """The row values of an endpoint, the password sealed."""
    exit_id = exit_id_of(proxy.profile, proxy.id)
    secret = proxy.secret()
    return {
        "id": exit_id,
        "profile": proxy.profile,
        "driver": proxy.driver,
        "plan": plan,
        "external_id": proxy.id,
        "scheme": proxy.scheme,
        "host": proxy.host,
        "port": proxy.port,
        "exit_ip": proxy.exit_ip,
        "country": proxy.country,
        "username": proxy.username,
        "secret": None if secret is None else box.seal(secret, secret_aad(exit_id)),
        "valid": True,
        "expires_at": expires_at,
        "last_seen_at": now,
        "updated_at": now,
    }
