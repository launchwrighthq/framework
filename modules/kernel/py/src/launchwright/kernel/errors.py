"""Framework errors. Every framework error carries a stable code."""

from __future__ import annotations

from typing import Any


class LaunchwrightError(Exception):
    """An error with a stable code and a context. Chain the cause with ``raise ... from e``."""

    def __init__(self, code: str, message: str, *, context: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.context: dict[str, Any] = dict(context or {})


class BootError(LaunchwrightError):
    """A boot failure. The message names the module, the key and the env file."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        module: str | None = None,
        key: str | None = None,
        env_file: str | None = None,
        context: dict[str, Any] | None = None,
    ) -> None:
        located = [
            f"{label} {value}"
            for label, value in (("module", module), ("key", key), ("env file", env_file))
            if value is not None
        ]
        full = f"{message} ({', '.join(located)})" if located else message
        super().__init__(code, full, context=context)
        self.reason = message
        self.module = module
        self.key = key
        self.env_file = env_file

    def locate(self, *, module: str | None = None, env_file: str | None = None) -> BootError:
        """Return a copy of the same type that fills the module and env file where this error has
        none."""
        return type(self)(
            self.code,
            self.reason,
            module=self.module or module,
            key=self.key,
            env_file=self.env_file or env_file,
            context=self.context,
        )


class MissingKeyError(BootError):
    """A driver factory read a config key that the entry does not set (a ``KeyError``)."""
