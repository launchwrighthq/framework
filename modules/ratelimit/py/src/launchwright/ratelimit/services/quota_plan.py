"""The windows of a quota reserve: each item, its parent chain and the limit of each quota.

The TS twin is ``services/quota-plan.mts``. Both give the same lines and the same error codes.
"""

from __future__ import annotations

import inspect
import math
import re
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from launchwright.kernel import Clock, LaunchwrightError, SystemClock
from launchwright.ratelimit.drivers.store.database import TABLE_NAME
from launchwright.ratelimit.settings import QuotaSettings, RatelimitSettings

ConfigRead = Callable[[str, "QuotaItem"], object]
"""Reads one key of dynamic config for one item. ``item.scope`` holds its config scope ids."""

KeyRead = Callable[[str], object]
"""A reader of the key alone, such as ``ConfigReader.get``. It sees no item and no scope."""

VAR = re.compile(r"\{([a-zA-Z0-9_]+)\}")


@dataclass(frozen=True)
class QuotaTables:
    """The physical table names, from the table maps ``db.tables.ratelimit`` and ``.queue``.

    ``effects`` is the effect ledger of ``queue``, which the sweep reads when it exists.
    """

    windows: str = "ratelimit_quota_windows"
    reservations: str = "ratelimit_reservations"
    effects: str = "queue_effects"

    def __post_init__(self) -> None:
        for name in (self.windows, self.reservations, self.effects):
            if not TABLE_NAME.match(name):
                raise LaunchwrightError(
                    "ratelimit.quota.table",
                    f'"{name}" is not a table name.',
                    context={"table": name},
                )


@dataclass(frozen=True)
class QuotaItem:
    """One hold of a reserve: ``cost`` of quota ``policy`` for ``subject`` on its local day.

    ``vars`` fill the ``{name}`` parts of a config limit key. ``parent_subjects`` gives the
    subject of a parent quota by quota name; the default is ``subject``. ``scope`` gives the id of
    each config scope of the limit read, for example ``{"tenant": "t1", "account": "a1"}``.
    """

    policy: str
    subject: str
    cost: int = 1
    tz: str = "UTC"
    vars: Mapping[str, str] = field(default_factory=dict)
    parent_subjects: Mapping[str, str] = field(default_factory=dict)
    scope: Mapping[str, str] = field(default_factory=dict)

    @classmethod
    def of(cls, value: QuotaItem | Mapping[str, object]) -> QuotaItem:
        """An item from a mapping with snake or camel case keys, as ``options.quota`` gives it."""
        if isinstance(value, QuotaItem):
            return value
        cost = value.get("cost", 1)
        tz = value.get("tz") or "UTC"
        return cls(
            policy=str(value["policy"]),
            subject=str(value["subject"]),
            cost=cost if isinstance(cost, int) else 0,
            tz=str(tz),
            vars=_texts(value.get("vars")),
            parent_subjects=_texts(value.get("parent_subjects", value.get("parentSubjects"))),
            scope=_texts(value.get("scope")),
        )


QuotaInput = QuotaItem | Mapping[str, object]


@dataclass(frozen=True)
class QuotaLine:
    """One window of a reserve. The SQL takes the local day of ``tz`` at the reserve time."""

    policy: str
    subject: str
    tz: str
    cost: int
    limit: int
    hold_seconds: int


class Quotas:
    """The quotas of ``ratelimit.quotas``. ``plan`` gives the windows that a reserve holds."""

    def __init__(
        self,
        settings: RatelimitSettings,
        *,
        read_config: ConfigRead | KeyRead | None = None,
        clock: Clock | None = None,
        tables: QuotaTables | None = None,
    ) -> None:
        self.settings = settings
        self.tables = tables or QuotaTables()
        self._read_config = None if read_config is None else _item_read(read_config)
        self._clock = clock or SystemClock()

    def now(self) -> datetime:
        return self._clock.now()

    def quota(self, name: str) -> QuotaSettings:
        found = self.settings.quotas.get(name)
        if found is None:
            raise LaunchwrightError(
                "ratelimit.quota.unknown",
                f'No quota "{name}". Add it to ratelimit.quotas.',
                context={"quota": name},
            )
        return found

    def plan(self, items: Iterable[QuotaInput]) -> list[QuotaLine]:
        """Each quota and its parents, with the costs of one quota and subject summed."""
        lines: dict[tuple[str, str], QuotaLine] = {}
        for item in map(QuotaItem.of, items):
            for line in self._chain(item, _cost(item), check_tz(item.tz)):
                seen = lines.get((line.policy, line.subject))
                if seen is not None and seen.tz != line.tz:
                    raise LaunchwrightError(
                        "ratelimit.quota.tz",
                        f'One reserve names two time zones for quota "{line.policy}" and one '
                        "subject.",
                        context={"quota": line.policy},
                    )
                cost = line.cost + (0 if seen is None else seen.cost)
                limit = line.limit if seen is None else seen.limit
                lines[(line.policy, line.subject)] = QuotaLine(
                    line.policy, line.subject, line.tz, cost, limit, line.hold_seconds
                )
        if not lines:
            raise LaunchwrightError(
                "ratelimit.quota.empty", "A quota reserve needs at least one item."
            )
        return list(lines.values())

    def limit(self, name: str, quota: QuotaSettings, item: QuotaItem) -> int:
        """The number of the settings, or the value of the config key that ``read_config`` reads
        for ``item``. A fraction rounds down."""
        if isinstance(quota.limit, int):
            return quota.limit
        key = limit_key(quota.limit.config, item.vars, name)
        value = None if self._read_config is None else self._read_config(key, item)
        if isinstance(value, bool) or not isinstance(value, int | float) or not value >= 0:
            raise LaunchwrightError(
                "ratelimit.quota.limit",
                f'Quota "{name}" reads its limit from config key "{key}", which holds no number '
                "of 0 or more.",
                context={"quota": name, "key": key},
            )
        if math.isinf(value):
            raise LaunchwrightError(
                "ratelimit.quota.limit",
                f'Config key "{key}" of quota "{name}" holds no finite number.',
                context={"quota": name, "key": key},
            )
        return math.floor(value)

    def _chain(self, item: QuotaItem, cost: int, tz: str) -> Iterable[QuotaLine]:
        chain: set[str] = set()
        name: str | None = item.policy
        while name is not None:
            if name in chain:
                raise LaunchwrightError(
                    "ratelimit.quota.loop",
                    f'The parents of quota "{item.policy}" loop through "{name}".',
                    context={"quota": item.policy},
                )
            chain.add(name)
            q = self.quota(name)
            subject = item.subject if name == item.policy else item.parent_subjects.get(name)
            limit = self.limit(name, q, item)
            yield QuotaLine(name, subject or item.subject, tz, cost, limit, q.hold_seconds)
            name = q.parent


def _item_read(read: ConfigRead | KeyRead) -> ConfigRead:
    """``read`` itself when it takes the key and the item, else a reader that drops the item."""
    try:
        inspect.signature(read).bind("key", None)
    except TypeError:
        key_read: KeyRead = read  # type: ignore[assignment]
        return lambda key, _item: key_read(key)
    return read  # type: ignore[return-value]


def limit_key(template: str, vars: Mapping[str, str], quota: str) -> str:
    """The key of a config limit with each ``{name}`` part filled from ``vars``."""

    def fill(m: re.Match[str]) -> str:
        value = vars.get(m.group(1))
        if value is None:
            raise LaunchwrightError(
                "ratelimit.quota.vars",
                f'Quota "{quota}" needs var "{m.group(1)}" for its limit key "{template}".',
                context={"quota": quota, "var": m.group(1)},
            )
        return value

    return VAR.sub(fill, template)


def check_tz(tz: str) -> str:
    """``tz`` when it is an IANA time zone. Raises ``ratelimit.quota.tz``."""
    try:
        ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError) as error:
        raise LaunchwrightError(
            "ratelimit.quota.tz", f'"{tz}" is not an IANA time zone.', context={"tz": tz}
        ) from error
    return tz


def _cost(item: QuotaItem) -> int:
    if isinstance(item.cost, bool) or item.cost < 1:
        raise LaunchwrightError(
            "ratelimit.cost", f"A quota hold costs a positive integer, not {item.cost}."
        )
    return item.cost


def _texts(value: object) -> dict[str, str]:
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise LaunchwrightError("ratelimit.quota.item", "A quota item map must be a mapping.")
    return {str(k): str(v) for k, v in value.items()}
