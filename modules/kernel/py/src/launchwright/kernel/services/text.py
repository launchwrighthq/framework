"""Text helpers: the message of an error and HTML escaping."""

from __future__ import annotations

_HTML_ESCAPES = str.maketrans({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})


def message_of(err: object) -> str:
    """The message of ``err``, as ``messageOf`` gives on the TS side.

    An exception with an empty message gives its class name, so a log line never ends empty.
    """
    if isinstance(err, BaseException):
        return str(err) or type(err).__name__
    return str(err)


def escape_html(text: str) -> str:
    """``text`` with the five characters ``& < > " '`` escaped, as ``escapeHtml`` on the TS side."""
    return text.translate(_HTML_ESCAPES)
