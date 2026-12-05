"""One pagination convention for list services: ``page`` counts from 1 and ``pageSize`` runs from 1
to a limit.

TS twin: ``services/page.mts``.
"""

from __future__ import annotations

from typing import Any, NamedTuple

import sqlalchemy as sa
from launchwright.kernel import LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field

PAGE_SIZE_DEFAULT = 25
"""The page size when the caller gives none."""
PAGE_SIZE_MAX = 200
"""The largest page size, unless a list sets its own ``max_size``."""


class PageInput(BaseModel):
    """The page input of a list: ``page`` (default 1) and ``pageSize`` (default 25, at most 200)."""

    model_config = ConfigDict(populate_by_name=True, frozen=True)

    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=PAGE_SIZE_DEFAULT, ge=1, le=PAGE_SIZE_MAX, alias="pageSize")


class PageWindow(NamedTuple):
    limit: int
    offset: int


def page_window(
    page: int = 1, page_size: int = PAGE_SIZE_DEFAULT, *, max_size: int = PAGE_SIZE_MAX
) -> PageWindow:
    """The limit and the offset of one page, after the check.

    Raises ``db.page.invalid`` for a page below 1 or a page size outside 1 to ``max_size``.
    """
    integers = all(isinstance(n, int) and not isinstance(n, bool) for n in (page, page_size))
    if not integers or page < 1 or not 1 <= page_size <= max_size:
        raise LaunchwrightError(
            "db.page.invalid",
            f"a page is an integer of 1 or more, with a page size from 1 to {max_size}",
            context={"page": page, "pageSize": page_size, "max": max_size},
        )
    return PageWindow(limit=page_size, offset=(page - 1) * page_size)


def paged(
    select: sa.Select[Any], page: PageInput, *, max_size: int = PAGE_SIZE_MAX
) -> sa.Select[Any]:
    """``select`` limited to one page. Raises ``db.page.invalid`` as ``page_window`` does."""
    window = page_window(page.page, page.page_size, max_size=max_size)
    return select.limit(window.limit).offset(window.offset)
