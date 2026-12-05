"""The registry of Postgres advisory lock classes: ``fixtures/lock-classes.json`` of the module.

TS twin: ``services/lock-classes.mts``. Both read the same file, so a TS and a Python process
take the same number for one class.
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping
from pathlib import Path
from types import MappingProxyType

from launchwright.kernel import LaunchwrightError, module_fixture

_NAME = re.compile(r"^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$")
_INT4_MAX = 2_147_483_647


def _invalid(message: str, context: dict[str, object]) -> LaunchwrightError:
    return LaunchwrightError("db.lock.invalid", message, context=context)


def check_lock_classes(raw: object) -> Mapping[str, int]:
    """Checks a parsed registry and returns it read-only.

    Raises ``db.lock.invalid`` for a bad name or number, and ``db.lock.duplicate`` when two
    classes share one number.
    """
    if not isinstance(raw, dict):
        raise _invalid("the lock registry must be a JSON object", {"type": type(raw).__name__})
    owners: dict[int, str] = {}
    for name, value in raw.items():
        if not isinstance(name, str) or not _NAME.match(name):
            raise _invalid(f"the lock class name {name} is not <module>.<purpose>", {"name": name})
        if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= _INT4_MAX:
            raise _invalid(
                f"the lock class {name} needs an integer from 1 to {_INT4_MAX}",
                {"name": name, "value": value},
            )
        owner = owners.get(value)
        if owner is not None:
            raise LaunchwrightError(
                "db.lock.duplicate",
                f"the lock classes {owner} and {name} share the number {value}",
                context={"number": value, "classes": [owner, name]},
            )
        owners[value] = name
    return MappingProxyType(dict(raw))


def read_lock_classes(file: Path | None = None) -> Mapping[str, int]:
    """Reads and checks the registry file. Raises ``db.lock.read`` for a missing or bad file."""
    path = file if file is not None else module_fixture("launchwright.db", "lock-classes.json")
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise LaunchwrightError(
            "db.lock.read", f"cannot read the lock registry {path}", context={"file": str(path)}
        ) from error
    return check_lock_classes(raw)


LOCK_CLASSES: Mapping[str, int] = read_lock_classes()
"""Every advisory lock class of the framework. Each module takes its lock numbers from here."""


def lock_class(name: str) -> int:
    """The number of lock class ``name``. Raises ``db.lock.unknown`` for an unknown name."""
    value = LOCK_CLASSES.get(name)
    if value is None:
        raise LaunchwrightError(
            "db.lock.unknown", f"the lock registry holds no class {name}", context={"name": name}
        )
    return value
