"""Who acts: one shape for rbac, audit, approvals, auth and api, the same as ``Actor`` in TS."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, get_args

Via = Literal["session", "api-key", "mcp", "system"]
VIAS: tuple[str, ...] = get_args(Via)


@dataclass(frozen=True)
class Actor:
    """Who acts. During impersonation, ``user_id`` is the impersonated user and
    ``impersonator_id`` is the real user. ``scopes`` are the leaves that a key or token may use;
    None gives every leaf of the user."""

    user_id: str
    tenant_id: str
    via: Via | None = None
    impersonator_id: str | None = None
    scopes: tuple[str, ...] | None = None
