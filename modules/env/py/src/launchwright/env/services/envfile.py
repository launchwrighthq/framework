"""Plain env files: the KEY=value lines. It mirrors ``parseEnvText`` of ``envfile.mts``.

Nothing here prints or logs a value, and an error names the file, never a value.
"""

from __future__ import annotations

import re
from pathlib import Path

from launchwright.kernel import LaunchwrightError

KEY_LINE = re.compile(r"(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)")
DOUBLE_ESCAPE = re.compile(r'\\([n"\\$])')
DOUBLE_ESCAPES = {"n": "\n", '"': '"', "\\": "\\", "$": "$"}


def _unquote(raw: str) -> str:
    """A single-quoted value is literal. A double-quoted one has the escapes \\n \\" \\\\ \\$."""
    first = raw[:1]
    if len(raw) < 2 or first not in ('"', "'") or not raw.endswith(first):
        return raw
    inner = raw[1:-1]
    if first == "'":
        return inner
    return DOUBLE_ESCAPE.sub(lambda match: DOUBLE_ESCAPES[match[1]], inner)


def parse_env_text(text: str) -> dict[str, str]:
    """The KEY=value lines of an env file. A later line of a key wins. Other lines are skipped."""
    out: dict[str, str] = {}
    for line in re.split(r"\r?\n", text):
        match = KEY_LINE.fullmatch(line)
        if match is not None:
            out[match[1]] = _unquote(match[2])
    return out


def read_env_file(path: Path, *, required: bool = False) -> dict[str, str]:
    """The values of the env file at ``path``. A missing file gives no values.

    Raises ``env.file.missing`` for a missing file when ``required`` is true, and
    ``env.file.read`` for any other read error.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError as error:
        if not required:
            return {}
        raise LaunchwrightError(
            "env.file.missing",
            f"env file {path} is missing: a named environment needs its env file",
            context={"file": str(path)},
        ) from error
    except (OSError, UnicodeDecodeError) as error:
        raise LaunchwrightError(
            "env.file.read", f"cannot read env file {path}", context={"file": str(path)}
        ) from error
    return parse_env_text(text)
