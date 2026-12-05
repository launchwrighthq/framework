"""The actor and the tenant of a row that no user and no tenant own. TS twin: ``system.mts``."""

from __future__ import annotations

from dataclasses import fields
from typing import Self

from launchwright.kernel import Actor as KernelActor
from launchwright.kernel import LaunchwrightError

SYSTEM_TENANT_ID = "00000000-0000-0000-0000-000000000000"
"""The tenant of a row that belongs to no tenant: the nil UUID."""


class Actor(KernelActor):
    """The kernel ``Actor`` with the factory ``system``. It adds no field.

    It equals a kernel ``Actor`` with the same fields, and hashes the same.
    """

    __hash__ = KernelActor.__hash__

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, KernelActor):
            return NotImplemented
        return all(getattr(self, f.name) == getattr(other, f.name) for f in fields(KernelActor))

    @classmethod
    def system(cls, name: str) -> Self:
        """The actor of a job or a command named ``name``.

        User id ``system:<name>``, tenant ``SYSTEM_TENANT_ID`` and channel ``system``. An empty
        name raises ``audit.record.invalid``.
        """
        if not isinstance(name, str) or not name.strip():
            raise LaunchwrightError(
                "audit.record.invalid",
                "A system actor needs a non-empty name.",
                context={"field": "name"},
            )
        return cls(user_id=f"system:{name}", tenant_id=SYSTEM_TENANT_ID, via="system")
