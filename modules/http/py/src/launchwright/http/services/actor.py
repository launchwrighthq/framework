"""FastAPI dependencies for the routes behind a Node forward route.

The app must come from ``create_app``: the dependencies read the request scope of its container.
A sync app takes ``ForwardGuard`` of ``launchwright.http.services.guard``. Needs the ``rbac``
extra: ``launchwright-http[rbac]``.
"""

from collections.abc import Awaitable, Callable

from fastapi import Request
from launchwright.http.services.app import request_container
from launchwright.http.services.errors import HttpError
from launchwright.http.services.forward import (
    ACTOR_HEADER,
    SIGNATURE_HEADER,
    ForwardActor,
    verify_actor,
)
from launchwright.http.settings import ForwardSettings, HttpSettings
from launchwright.kernel import Clock, LaunchwrightError
from launchwright.rbac import RbacReader, check_leaf

STATE_KEY = "lw_forward_actor"
"""The ``request.state`` attribute that keeps the actor of the request after one check."""


def request_target(request: Request) -> str:
    """The path with the query as the request line holds it, not decoded."""
    raw = request.scope.get("raw_path")
    path = raw.decode("latin-1") if isinstance(raw, bytes) else request.url.path
    query = request.scope.get("query_string", b"").decode("latin-1")
    return f"{path}?{query}" if query else path


def forward_key(forward: ForwardSettings | None) -> str:
    """The forward key of the settings. Raises ``http.forward.unconfigured`` with no ``forward``
    section and ``http.forward.key`` when the section has no key. Neither message holds a value."""
    if forward is None:
        raise LaunchwrightError(
            "http.forward.unconfigured", "set http.forward.key to accept forwarded requests"
        )
    if forward.key is None:
        raise LaunchwrightError(
            "http.forward.key",
            "http.forward.key is not set; give this process the forward key in its env slice",
        )
    return forward.key.get_secret_value()


def verify_request(request: Request, key: str, now: float) -> ForwardActor:
    """The signed actor of ``request``, kept on ``request.state``: a second call reuses it."""
    known = getattr(request.state, STATE_KEY, None)
    if isinstance(known, ForwardActor):
        return known
    actor = verify_actor(
        key,
        request.method,
        request_target(request),
        request.headers.get(ACTOR_HEADER),
        request.headers.get(SIGNATURE_HEADER),
        now,
    )
    setattr(request.state, STATE_KEY, actor)
    return actor


def check_scope(actor: ForwardActor, permission: str) -> None:
    """Raise ``HttpError`` 403 ``http.scope.missing`` when the actor is an API key whose scopes
    do not hold ``permission``. An actor with no scopes passes to the RBAC check."""
    if actor.scopes is not None and permission not in actor.scopes:
        raise HttpError(
            403,
            "http.scope.missing",
            f"this key lacks the scope {permission}",
            context={"permission": permission},
        )


def forbidden(permission: str) -> HttpError:
    """The 403 ``rbac.forbidden`` answer for an actor without ``permission``."""
    return HttpError(
        403,
        "rbac.forbidden",
        f"the permission {permission} is required",
        context={"permission": permission},
    )


async def current_actor(request: Request) -> ForwardActor:
    """The signed actor of the request. One check per request: a second call reuses it.

    Raises ``HttpError`` 401 for a missing, forged, malformed or old actor,
    ``http.forward.unconfigured`` when the ``http.forward`` section is absent, and
    ``http.forward.key`` when ``http.forward.key`` is not set.
    """
    known = getattr(request.state, STATE_KEY, None)
    if isinstance(known, ForwardActor):
        return known
    container = request_container(request)
    key = forward_key((await container.get(HttpSettings)).forward)
    now = (await container.get(Clock)).now().timestamp()
    return verify_request(request, key, now)


def require(permission: str) -> Callable[[Request], Awaitable[ForwardActor]]:
    """A dependency that gives the actor when it holds ``permission``, through ``RbacReader``.

    Raises ``rbac.permission.malformed`` at once for a string that is not ``area.verb``. The
    dependency raises 401 as ``current_actor`` does, ``HttpError`` 403 ``http.scope.missing``
    for an API key without the scope, and 403 ``rbac.forbidden`` when the actor does not hold
    the leaf in its tenant.
    """
    check_leaf(permission)

    async def holds(request: Request) -> ForwardActor:
        actor = await current_actor(request)
        check_scope(actor, permission)
        reader = await request_container(request).get(RbacReader)
        if not await reader.can(actor.user_id, permission, actor.tenant_id):
            raise forbidden(permission)
        return actor

    return holds
