"""``ForwardGuard``: the forward actor check of a sync FastAPI app.

FastAPI runs a sync dependency in its thread pool. ``require`` reads the leaves through the
session of the route, so a savepoint test fixture sees the same rows as the route. Needs the
``rbac`` extra: ``launchwright-http[rbac]``.
"""

from collections.abc import Callable
from typing import Annotated, Any

from fastapi import Depends, Request
from launchwright.http.services.actor import (
    check_scope,
    forbidden,
    forward_key,
    verify_request,
)
from launchwright.http.services.forward import ForwardActor, check_key
from launchwright.http.settings import HttpSettings
from launchwright.kernel import Clock
from launchwright.rbac import RbacTables, SyncRbacReader, check_leaf
from pydantic import SecretStr


class ForwardGuard:
    """Sync dependencies for the routes behind a Node forward route.

    ``key`` is the forward key, 32 characters or more, else ``http.forward.key``. ``clock``
    gives the time of the age check. ``tables`` are the ``RbacTables`` of the project, default
    the ``rbac_<key>`` names.
    """

    def __init__(
        self, key: str | SecretStr, clock: Clock, *, tables: RbacTables | None = None
    ) -> None:
        plain = key.get_secret_value() if isinstance(key, SecretStr) else key
        check_key(plain)
        self._key = plain
        self._clock = clock
        self._tables = tables

    @classmethod
    def from_settings(
        cls, settings: HttpSettings, clock: Clock, *, tables: RbacTables | None = None
    ) -> "ForwardGuard":
        """The guard of ``http.forward.key``. Raises ``http.forward.unconfigured`` with no
        ``forward`` section and ``http.forward.key`` when the key is not set."""
        return cls(forward_key(settings.forward), clock, tables=tables)

    def actor(self, request: Request) -> ForwardActor:
        """A sync dependency: the signed actor of the request, as ``current_actor`` gives it."""
        return verify_request(request, self._key, self._clock.now().timestamp())

    def require(self, permission: str, session: Callable[..., Any]) -> Callable[..., ForwardActor]:
        """A sync dependency that gives the actor when it holds ``permission``.

        ``session`` is the dependency that gives the ``Session`` or ``Connection`` of the route.
        Raises ``rbac.permission.malformed`` at once for a string that is not ``area.verb``. The
        dependency raises 401 as ``actor`` does, 403 ``http.scope.missing`` for an API key
        without the scope, and 403 ``rbac.forbidden`` when ``SyncRbacReader.can`` is false.
        """
        check_leaf(permission)

        def holds(request: Request, db: Annotated[Any, Depends(session)]) -> ForwardActor:
            actor = self.actor(request)
            check_scope(actor, permission)
            if not SyncRbacReader(db, self._tables).can(actor.user_id, permission, actor.tenant_id):
                raise forbidden(permission)
            return actor

        return holds
