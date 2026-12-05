"""Settings section ``proxy`` of launchwright-proxy. Keys take snake or camel case.

The section is the same ``proxy`` section that the TS side reads. A number field also takes a
numeric string, because an env key gives a string.
"""

from __future__ import annotations

import re
from typing import Annotated, Any, Self

from launchwright.kernel import SectionModel
from pydantic import (
    AfterValidator,
    ConfigDict,
    Field,
    ValidationError,
    model_validator,
)
from pydantic.alias_generators import to_camel
from pydantic_core import InitErrorDetails, PydanticCustomError

#: The chain value that means no proxy.
DIRECT = "direct"
#: Names that no profile may take: ``direct`` is a chain value, ``TASK`` is an env key part.
RESERVED_PROFILES = frozenset({DIRECT, "task"})
PROFILE_NAME = re.compile(r"[a-z0-9_]{1,64}")
TASK_NAME = re.compile(r"[A-Za-z0-9_.:-]{1,100}")

_CONFIG = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")

#: The longest fault or ban reason that the pool stores, in characters: the default of
#: ``proxy.reasonMax``.
REASON_MAX = 500


def _country(value: str) -> str:
    if not re.fullmatch(r"[A-Za-z]{2}", value):
        raise ValueError("is not an ISO 3166-1 alpha-2 code")
    return value.upper()


Country = Annotated[str, AfterValidator(_country)]


class ProfileSettings(SectionModel):
    """One profile: the driver kind and the fields of that driver. Boot checks the fields."""

    model_config = ConfigDict(extra="allow")

    driver: str = Field(min_length=1)

    def fields(self) -> dict[str, Any]:
        """The driver fields, with the keys as given."""
        return dict(self.model_extra or {})

    def __repr_args__(self) -> list[tuple[str | None, Any]]:
        # The fields hold API keys and passwords, so repr and str name the driver only.
        return [("driver", self.driver)]


class TaskSettings(SectionModel):
    """One task. A string is the short form of ``{chain}``."""

    model_config = _CONFIG

    chain: str = Field(min_length=1)
    #: False: no candidate gives None, and the caller dials direct.
    required: bool = True
    #: The most live assignments of this task on one exit.
    max_per_exit: int | None = Field(default=None, ge=1)
    #: The target country when the caller passes none. Default: ``defaultCountry``.
    country: Country | None = None
    #: True: no nearest-country fallback.
    strict_country: bool = False

    @model_validator(mode="before")
    @classmethod
    def _short(cls, data: Any) -> Any:
        return {"chain": data} if isinstance(data, str) else data


class SyncSettings(SectionModel):
    model_config = _CONFIG

    every_ms: int = Field(default=1_800_000, ge=1_000)


def chain_links(chain: str) -> list[str]:
    """The links of a chain, left first: ``a|b`` gives ``['a', 'b']``."""
    return [link.strip() for link in chain.split("|")]


def _chain_problem(chain: str, profiles: set[str]) -> str | None:
    links = chain_links(chain)
    if "" in links:
        return f'has an empty link in "{chain}"'
    if DIRECT in links:
        return None if len(links) == 1 else f'mixes "{DIRECT}" with profiles in "{chain}"'
    unknown = next((link for link in links if link not in profiles), None)
    if unknown is not None:
        return f'names profile "{unknown}", which proxy.profiles does not declare'
    twice = next((link for i, link in enumerate(links) if link in links[:i]), None)
    if twice is not None:
        return f'names profile "{twice}" twice'
    return None


def _issue(loc: tuple[str, ...], message: str, value: object) -> InitErrorDetails:
    return InitErrorDetails(
        type=PydanticCustomError("proxy_config", "{problem}", {"problem": message}),
        loc=loc,
        input=value,
    )


class ProxySettings(SectionModel):
    """Section ``proxy``: ``profiles.<name>`` holds one account or plan, ``tasks.<task>`` the
    chain of profiles of one kind of traffic, ``fallback`` the chain of a task without an entry.
    An error names its key, for example ``proxy.tasks.<task>`` or ``proxy.profiles.<name>``."""

    model_config = _CONFIG

    profiles: dict[str, ProfileSettings] = {}
    tasks: dict[str, TaskSettings] = {}
    fallback: str | None = Field(default=None, min_length=1)
    default_country: Country | None = None
    #: How long a profile is skipped after a PROVIDER fault, in milliseconds.
    cooldown_ms: int = Field(default=60_000, ge=0)
    #: The longest fault or ban reason that the pool stores and logs, in characters.
    reason_max: int = Field(default=REASON_MAX, gt=0)
    sync: SyncSettings = SyncSettings()

    @model_validator(mode="after")
    def _names_and_chains(self) -> Self:
        issues: list[InitErrorDetails] = []
        for name in self.profiles:
            if not PROFILE_NAME.fullmatch(name):
                bad_name = "is not a profile name (lower case letters, digits and _)"
                issues.append(_issue(("profiles", name), bad_name, name))
            elif name in RESERVED_PROFILES:
                issues.append(_issue(("profiles", name), "is a reserved name", name))
        names = set(self.profiles)
        for task, entry in self.tasks.items():
            if not TASK_NAME.fullmatch(task):
                issues.append(_issue(("tasks", task), "is not a task name", task))
                continue
            problem = _chain_problem(entry.chain, names)
            if problem is not None:
                issues.append(_issue(("tasks", task), problem, entry.chain))
        if self.fallback is not None:
            problem = _chain_problem(self.fallback, names)
            if problem is not None:
                issues.append(_issue(("fallback",), problem, self.fallback))
        if issues:
            raise ValidationError.from_exception_data(type(self).__name__, issues)
        return self
