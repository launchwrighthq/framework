"""The built-in rotation plan ``launchwright.secrets:ROTATE``."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace

from .reseal import Context, PlanEntry, Reader, ResealColumn, Row
from .sealed_box import SealedBox


def framework_reader(box: SealedBox, context: Context) -> Reader:
    """A reader that opens the framework layout with any key of the ring, under ``context(row)``."""

    def read(value: str, row: Row) -> str:
        return box.open(value, context(row))

    return read


@dataclass(frozen=True)
class RotatePlan:
    """Takes the columns of a project plan and reads each value with ``framework_reader``.

    A value with the current key id is skipped, so a run after a change of ``current`` seals only
    the values of the earlier key ids.
    """

    def columns(self, base: Sequence[PlanEntry], box: SealedBox) -> list[PlanEntry]:
        """The entries of ``base``. Each ``ResealTable`` entry stays as it is."""
        return [
            replace(c, read=framework_reader(box, c.context)) if isinstance(c, ResealColumn) else c
            for c in base
        ]


ROTATE = RotatePlan()
