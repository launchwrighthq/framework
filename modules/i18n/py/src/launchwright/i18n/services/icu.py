"""A small ICU MessageFormat: the subset that the TS side (``intl-messageformat``) shares.

Supported: ``{arg}``, ``{n, number}`` with no style, ``integer`` or ``percent``,
``{n, plural, ...}`` with ``offset:``, ``=N`` and ``#``, ``{n, selectordinal, ...}``,
``{x, select, ...}``, and the ICU apostrophe rules. Plural categories and number symbols come
from CLDR through ``babel``. Numbers round half away from zero, as ``Intl.NumberFormat`` does.
Date, time, number skeletons and rich-text tags are not supported and raise
``i18n.icu.unsupported``. ``fixtures/icu-cases.json`` holds the cases that both sides pass.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from functools import cache

from babel import Locale, UnknownLocaleError
from babel.numbers import format_decimal, format_percent
from launchwright.kernel import LaunchwrightError

Value = str | int | float | bool | None


@dataclass(frozen=True)
class Arg:
    name: str


@dataclass(frozen=True)
class NumberArg:
    name: str
    style: str | None


@dataclass(frozen=True)
class Pound:
    pass


@dataclass(frozen=True)
class Choice:
    """A ``plural``, ``selectordinal`` or ``select`` argument."""

    name: str
    kind: str
    options: dict[str, list[Node]] = field(default_factory=dict)
    offset: int = 0


Node = str | Arg | NumberArg | Pound | Choice

# The digit zero of each non-Latin numbering system that CLDR uses as a locale default.
_ZERO: dict[str, int] = {
    "arab": 0x0660,
    "arabext": 0x06F0,
    "beng": 0x09E6,
    "deva": 0x0966,
    "gujr": 0x0AE6,
    "guru": 0x0A66,
    "knda": 0x0CE6,
    "mlym": 0x0D66,
    "mymr": 0x1040,
    "orya": 0x0B66,
    "tamldec": 0x0BE6,
    "telu": 0x0C66,
    "thai": 0x0E50,
    "tibt": 0x0F20,
    "laoo": 0x0ED0,
    "khmr": 0x17E0,
}


class IcuSyntaxError(LaunchwrightError):
    """A message that the parser refuses."""


class _Parser:
    def __init__(self, text: str) -> None:
        self.text = text
        self.i = 0

    def fail(self, reason: str) -> IcuSyntaxError:
        return IcuSyntaxError(
            "i18n.message.invalid",
            f"{reason} at offset {self.i}",
            context={"offset": self.i},
        )

    def peek(self, ahead: int = 0) -> str:
        at = self.i + ahead
        return self.text[at] if at < len(self.text) else ""

    def skip_space(self) -> None:
        while self.peek().isspace():
            self.i += 1

    def word(self) -> str:
        start = self.i
        while self.peek() and not self.peek().isspace() and self.peek() not in "{},":
            self.i += 1
        return self.text[start : self.i]

    def message(self, *, in_plural: bool, nested: bool) -> list[Node]:
        nodes: list[Node] = []
        buf: list[str] = []

        def flush() -> None:
            if buf:
                nodes.append("".join(buf))
                buf.clear()

        while self.i < len(self.text):
            c = self.peek()
            if c == "{":
                flush()
                nodes.append(self.argument())
            elif c == "}":
                if nested:
                    break
                raise self.fail("unmatched '}'")
            elif c == "#" and in_plural:
                flush()
                nodes.append(Pound())
                self.i += 1
            elif c == "'":
                buf.append(self.apostrophe(in_plural))
            elif c == "<" and (self.peek(1).isalpha() or self.peek(1) == "/"):
                raise IcuSyntaxError(
                    "i18n.icu.unsupported",
                    "rich-text tags are not supported in Python messages",
                    context={"offset": self.i},
                )
            else:
                buf.append(c)
                self.i += 1
        flush()
        return nodes

    def apostrophe(self, in_plural: bool) -> str:
        nxt = self.peek(1)
        if nxt == "'":
            self.i += 2
            return "'"
        if nxt in ("{", "}", "<", ">") or (nxt == "#" and in_plural):
            self.i += 1
            out: list[str] = []
            while self.i < len(self.text):
                c = self.peek()
                if c == "'":
                    if self.peek(1) == "'":
                        out.append("'")
                        self.i += 2
                        continue
                    self.i += 1
                    break
                out.append(c)
                self.i += 1
            return "".join(out)
        self.i += 1
        return "'"

    def expect(self, char: str) -> None:
        if self.peek() != char:
            raise self.fail(f"expected '{char}'")
        self.i += 1

    def argument(self) -> Node:
        self.expect("{")
        self.skip_space()
        name = self.word()
        if not name:
            raise self.fail("empty argument name")
        self.skip_space()
        if self.peek() == "}":
            self.i += 1
            return Arg(name)
        self.expect(",")
        self.skip_space()
        kind = self.word()
        self.skip_space()
        if kind == "number":
            style: str | None = None
            if self.peek() == ",":
                self.i += 1
                start = self.i
                while self.peek() and self.peek() != "}":
                    self.i += 1
                style = self.text[start : self.i].strip()
                if style not in ("integer", "percent"):
                    raise IcuSyntaxError(
                        "i18n.icu.unsupported",
                        f"number style '{style}' is not supported in Python messages",
                        context={"offset": start},
                    )
            self.expect("}")
            return NumberArg(name, style)
        if kind in ("plural", "selectordinal", "select"):
            self.expect(",")
            return self.choice(name, kind)
        if kind in ("date", "time", "duration", "spellout", "ordinal"):
            raise IcuSyntaxError(
                "i18n.icu.unsupported",
                f"argument type '{kind}' is not supported in Python messages",
                context={"offset": self.i},
            )
        raise self.fail(f"unknown argument type '{kind}'")

    def choice(self, name: str, kind: str) -> Choice:
        options: dict[str, list[Node]] = {}
        offset = 0
        self.skip_space()
        if kind != "select" and self.text.startswith("offset:", self.i):
            self.i += len("offset:")
            self.skip_space()
            raw = self.word()
            if not raw.isdigit():
                raise self.fail("offset must be a whole number")
            offset = int(raw)
        while True:
            self.skip_space()
            if self.peek() == "}":
                self.i += 1
                break
            if not self.peek():
                raise self.fail(f"unterminated {kind}")
            selector = self.word()
            if not selector:
                raise self.fail(f"expected a {kind} selector")
            if selector in options:
                raise self.fail(f"duplicate selector '{selector}'")
            self.skip_space()
            self.expect("{")
            options[selector] = self.message(in_plural=kind != "select", nested=True)
            self.expect("}")
        if "other" not in options:
            raise self.fail(f"{kind} needs an 'other' option")
        return Choice(name, kind, options, offset)


@cache
def parse(text: str) -> tuple[Node, ...]:
    """Parse a message. Raises ``IcuSyntaxError`` (code ``i18n.message.invalid``)."""
    return tuple(_Parser(text).message(in_plural=False, nested=False))


@cache
def babel_locale(tag: str) -> Locale:
    """The babel locale of a BCP 47 tag, else of its base language."""
    for candidate in (tag, tag.split("-")[0]):
        try:
            return Locale.parse(candidate, sep="-")
        except (UnknownLocaleError, ValueError) as error:
            last = error
    raise LaunchwrightError(
        "i18n.locale.unknown", f"no CLDR data for locale {tag}", context={"locale": tag}
    ) from last


def _js_number(value: float | int | Decimal) -> Decimal:
    if isinstance(value, float) and value.is_integer():
        return Decimal(int(value))
    return Decimal(str(value))


def _js_string(value: Value) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _digits(locale: Locale, text: str) -> str:
    zero = _ZERO.get(locale.default_numbering_system)
    if zero is None:
        return text
    return "".join(chr(zero + ord(c) - 48) if "0" <= c <= "9" else c for c in text)


def format_number(tag: str, value: float | int | Decimal, style: str | None = None) -> str:
    """Format a number as ``Intl.NumberFormat`` does for ``{n, number[, style]}``."""
    loc = babel_locale(tag)
    number = _js_number(value)
    if style == "percent":
        scaled = (number * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP)
        text = format_percent(scaled / 100, locale=loc, numbering_system="default")
    else:
        step = Decimal(1) if style == "integer" else Decimal("0.001")
        rounded = number.quantize(step, rounding=ROUND_HALF_UP)
        text = format_decimal(rounded, locale=loc, numbering_system="default")
    return _digits(loc, text)


def _number(name: str, values: Mapping[str, Value]) -> float | int:
    value = values[name]
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise LaunchwrightError(
            "i18n.message.format",
            f"argument {name} must be a number",
            context={"argument": name},
        )
    return value


def _render(
    nodes: tuple[Node, ...] | list[Node], tag: str, values: Mapping[str, Value], pound: str | None
) -> str:
    out: list[str] = []
    for node in nodes:
        if isinstance(node, str):
            out.append(node)
            continue
        if isinstance(node, Pound):
            out.append(pound or "#")
            continue
        if node.name not in values:
            raise LaunchwrightError(
                "i18n.message.format",
                f"the message needs a value for {node.name}",
                context={"argument": node.name},
            )
        if isinstance(node, Arg):
            out.append(_js_string(values[node.name]))
        elif isinstance(node, NumberArg):
            out.append(format_number(tag, _number(node.name, values), node.style))
        elif node.kind == "select":
            branch = node.options.get(_js_string(values[node.name]), node.options["other"])
            out.append(_render(branch, tag, values, pound))
        else:
            out.append(_render_plural(node, tag, values))
    return "".join(out)


def _render_plural(node: Choice, tag: str, values: Mapping[str, Value]) -> str:
    value = _number(node.name, values)
    exact = node.options.get(f"={_js_string(value)}")
    shifted = _js_number(value) - node.offset
    pound = format_number(tag, shifted)
    if exact is not None:
        return _render(exact, tag, values, pound)
    loc = babel_locale(tag)
    category = (
        loc.ordinal_form(shifted) if node.kind == "selectordinal" else loc.plural_form(shifted)
    )
    return _render(node.options.get(category, node.options["other"]), tag, values, pound)


def format_message(tag: str, message: str, values: Mapping[str, Value] | None = None) -> str:
    """Format an ICU message for a BCP 47 locale."""
    return _render(parse(message), tag, values or {}, None)


def syntax_error(message: str) -> str | None:
    """The parse error of a message, or None when it is valid."""
    try:
        parse(message)
    except IcuSyntaxError as error:
        return error.message
    return None
