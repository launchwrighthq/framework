"""The facts of a store error that are safe to log. The TS twin is ``services/facts.mts``.

A driver message can hold the SQL parameters or the command arguments, and so a bucket key with
an email or an address. These facts never do.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class ErrorFacts:
    error_class: str
    error_code: str | None


def error_facts(error: BaseException) -> ErrorFacts:
    """The class name and the code (a SQLSTATE, an errno) of the deepest cause of ``error``."""
    current: BaseException = error
    for _ in range(5):
        inner = getattr(current, "orig", None) or current.__cause__
        if not isinstance(inner, BaseException):
            break
        current = inner
    code: object = getattr(current, "sqlstate", None) or getattr(current, "pgcode", None)
    errno = getattr(current, "errno", None)
    if code is None and isinstance(errno, int):
        code = str(errno)
    return ErrorFacts(type(current).__name__, code if isinstance(code, str) else None)


def facts_text(error: BaseException) -> str:
    """A short text of the facts for an error message: ``UndefinedTable 42P01``."""
    f = error_facts(error)
    return f.error_class if f.error_code is None else f"{f.error_class} {f.error_code}"
