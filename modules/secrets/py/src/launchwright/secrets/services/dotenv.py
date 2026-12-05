"""A dotenv parser, the twin of ``services/dotenv.mts``. An error names the file and the line,
never a value."""

from __future__ import annotations

import re

from launchwright.kernel import LaunchwrightError

_KEY = re.compile(r"(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*")
_ESCAPES = {"n": "\n", "r": "\r", "t": "\t", '"': '"', "\\": "\\", "$": "$"}
_TAIL = re.compile(r"\s*(#.*)?")


def _parse_error(file: str, line: int, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "secrets.dotenv.parse", f"{file}:{line}: {reason}", context={"file": file, "line": line}
    )


def _single(rest: str, key: str, file: str, line: int) -> str:
    end = rest.find("'", 1)
    if end < 0:
        raise _parse_error(file, line, f"the value of {key} has no closing quote")
    if not _TAIL.fullmatch(rest[end + 1 :]):
        raise _parse_error(file, line, f"unexpected text after the value of {key}")
    return rest[1:end]


def _double(lines: list[str], i: int, rest: str, key: str, file: str) -> tuple[str, int]:
    """The value of a double-quoted key and the index of its last line."""
    line_no = i + 1
    value: list[str] = []
    pos = 1
    while True:
        if pos >= len(rest):
            i += 1
            if i >= len(lines):
                raise _parse_error(file, line_no, f"the value of {key} has no closing quote")
            value.append("\n")
            rest, pos = lines[i], 0
            continue
        ch = rest[pos]
        if ch == '"':
            break
        if ch == "\\" and pos + 1 < len(rest):
            nxt = rest[pos + 1]
            value.append(_ESCAPES.get(nxt, f"\\{nxt}"))
            pos += 2
            continue
        value.append(ch)
        pos += 1
    if not _TAIL.fullmatch(rest[pos + 1 :]):
        raise _parse_error(file, line_no, f"unexpected text after the value of {key}")
    return "".join(value), i


def parse_dotenv(text: str, file: str = "<text>") -> dict[str, str]:
    """Parse dotenv text into keys and values, with the grammar of the TS ``parseDotenv``.

    It accepts ``KEY=value``, ``export KEY=value``, comment lines, ``# comments`` after an
    unquoted value, single quotes (literal) and double quotes (with the escapes \\n \\r \\t \\"
    \\\\ \\$, and line breaks inside the quotes). A later line of a key wins.
    """
    out: dict[str, str] = {}
    lines = re.split(r"\r?\n", text.removeprefix("\ufeff"))
    i = 0
    while i < len(lines):
        line = lines[i].lstrip()
        if line and not line.startswith("#"):
            match = _KEY.match(line)
            if match is None:
                raise _parse_error(file, i + 1, "expected KEY=value")
            key, rest = match[1], line[match.end() :]
            if rest.startswith("'"):
                out[key] = _single(rest, key, file, i + 1)
            elif rest.startswith('"'):
                out[key], i = _double(lines, i, rest, key, file)
            else:
                hash_at = re.search(r"\s#", rest)
                out[key] = (rest[: hash_at.start()] if hash_at else rest).strip()
        i += 1
    return out
