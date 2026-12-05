"""The command names of a ``sh -c`` script, for the process guard of the integration tier.

The tokenizer is conservative: it never runs the script, and a word it cannot read as a command
name stays in the result, so the guard refuses it.
"""

from __future__ import annotations

import re
import shlex

from launchwright.kernel import LaunchwrightError

# Words after which the next word is a command again.
PREFIX_WORDS = frozenset(("if", "then", "else", "elif", "do", "while", "until", "!", "{"))
# Keywords and builtins: the rest of the simple command holds arguments, not a command.
NO_COMMAND_WORDS = frozenset(
    (
        *("for", "select", "fi", "done", "}", "set", "export", "unset", "local", "cd", "pwd"),
        *("[", "[[", "test", "true", "false", ":", "echo", "printf", "read", "exit", "return"),
        *("shift", "wait", "umask"),
    )
)
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
OPERATOR_CHARS = frozenset("();<>|&")


def _tokens(script: str) -> list[str]:
    # A line ends a command: the ";" after each newline also survives a comment, which shlex reads
    # up to and with the newline.
    text = script.replace("\\\n", " ").replace("\n", "\n;")
    lexer = shlex.shlex(text, posix=True, punctuation_chars=True)
    lexer.wordchars += "$[]{}!:@%+,^"
    try:
        return list(lexer)
    except ValueError as error:
        raise LaunchwrightError(
            "testing.process",
            f"Test started the shell script {script!r}, which the process guard cannot read "
            f"({error}). Close each quote.",
        ) from error


class _Scan:
    def __init__(self) -> None:
        self.commands: list[str] = []
        self.expect = True
        self.skip_next = False
        self.backtick = False
        self.case_depth = 0
        self.case_head = False
        self.pattern = False

    def operator(self, token: str) -> None:
        if "(" in token:
            self.expect = True
        elif ")" in token:
            self.expect = False
        elif "<" in token or ">" in token:
            self.skip_next = True
        else:
            self.expect = True
            self.pattern = self.case_depth > 0 and token.startswith(";;")

    def in_pattern(self, token: str) -> None:
        if ")" in token:
            self.pattern, self.expect = False, True
        elif token == "esac":
            self.pattern, self.expect, self.case_depth = False, False, self.case_depth - 1

    def word(self, token: str) -> None:
        if self.case_head:
            self.case_head, self.pattern = token != "in", token == "in"
            return
        if not self.expect or token in PREFIX_WORDS or ASSIGNMENT.match(token):
            return
        self.expect = False
        if token == "case":
            self.case_depth, self.case_head = self.case_depth + 1, True
        elif token == "esac":
            self.case_depth -= 1
        elif token not in NO_COMMAND_WORDS:
            self.commands.append(token)

    def backquote(self) -> None:
        if self.backtick:
            self.backtick, self.expect = False, False
            return
        if self.expect:
            self.commands.append("`")
        self.backtick, self.expect = True, True

    def feed(self, token: str) -> None:
        if self.pattern:
            self.in_pattern(token)
        elif self.skip_next:
            self.skip_next = False
        elif token == "`":
            self.backquote()
        elif set(token) <= OPERATOR_CHARS:
            self.operator(token)
        else:
            self.word(token)


def script_commands(script: str) -> list[str]:
    """The first word of each simple command of ``script`` that is no keyword, builtin or
    assignment. A word with ``$`` or a backquote stays as it is: no one can resolve it."""
    scan = _Scan()
    for token in _tokens(script):
        scan.feed(token)
    return scan.commands
