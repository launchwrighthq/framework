"""The order in which the scopes of a config key win (setting ``config.precedence``)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

from launchwright.config.services.registry import BUILTIN_SCOPES, SCOPE_NAME
from launchwright.kernel import LaunchwrightError


@dataclass(frozen=True)
class Precedence:
    """``order`` holds every scope, the winner first. ``custom`` holds the custom scopes."""

    order: tuple[str, ...]
    custom: tuple[str, ...]


def _invalid(message: str, precedence: Sequence[str]) -> LaunchwrightError:
    return LaunchwrightError(
        "config.precedence.invalid", message, context={"precedence": list(precedence)}
    )


def _check_custom(scopes: Sequence[str]) -> None:
    for scope in scopes:
        if scope in BUILTIN_SCOPES:
            raise LaunchwrightError(
                "config.scope.invalid",
                f'The config scope "{scope}" is built in, so it cannot be a custom scope. '
                "Remove it from config.scopes, or give the custom scope another name",
                context={"scope": scope},
            )
        if not SCOPE_NAME.match(scope):
            raise LaunchwrightError(
                "config.scope.invalid",
                f'The custom config scope "{scope}" must be a lower case name '
                f"(pattern {SCOPE_NAME.pattern})",
                context={"scope": scope},
            )


def resolve_precedence(scopes: Sequence[str], precedence: Sequence[str] | None) -> Precedence:
    """The precedence of the custom ``scopes`` and the setting ``precedence``.

    No ``precedence`` gives the order of TS: machine, the custom scopes, tenant, environment,
    global.
    A ``precedence`` names ``machine``, ``global`` last, and each custom scope once. The custom
    scopes are its names other than the built-in ones, and they must equal ``scopes`` when
    ``scopes`` is not empty. ``tenant`` and ``environment`` are optional: a missing one comes just
    before global, tenant first.
    """
    _check_custom(scopes)
    if precedence is None:
        return Precedence(("machine", *scopes, "tenant", "environment", "global"), tuple(scopes))
    order = list(precedence)
    _check_custom([s for s in order if s not in BUILTIN_SCOPES])
    if len(order) != len(dict.fromkeys(order)):
        raise _invalid("config.precedence names a scope twice.", order)
    if "machine" not in order or order[-1] != "global":
        raise _invalid('config.precedence must name "machine" and end with "global".', order)
    custom = tuple(s for s in order if s not in BUILTIN_SCOPES)
    if scopes and sorted(scopes) != sorted(custom):
        raise _invalid(
            f"config.precedence names the custom scopes {', '.join(custom) or 'none'}, "
            f"and config.scopes names {', '.join(scopes)}.",
            order,
        )
    if "environment" not in order:
        order.insert(-1, "environment")
    if "tenant" not in order:
        order.insert(-2 if order[-2] == "environment" else -1, "tenant")
    return Precedence(tuple(order), custom)
