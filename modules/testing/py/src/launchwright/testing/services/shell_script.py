"""The command names of a ``sh -c`` script, for the process guard of the integration tier.

The tokenizer is conservative: it never runs the script, and a word it cannot read as a command
name stays in the result, so the guard refuses it. It does not read a command substitution inside
double quotes or inside a heredoc body.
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
        *("shift", "wait", "umask", "break", "continue", "declare", "typeset", "readonly", "let"),
        *("shopt", "getopts", "hash", "type", "times", "ulimit", "alias", "unalias", "kill"),
        *("jobs", "bg", "fg", "disown", "pushd", "popd", "dirs", "mapfile", "readarray"),
    )
)
# Words that run the command after them. ``command`` and ``exec`` never run a function.
RUN_WORDS = frozenset(("exec", "command", "builtin", "time"))
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=")
OPERATOR_CHARS = frozenset("();<>|&")
# The parts of a script that decide where a heredoc starts: a quoted or commented "<<" starts none.
HEREDOC_PARTS = re.compile(
    r"""\\. | '[^']*' | "(?:\\.|[^"\\])*" | (?<![^\s;|&()])\#[^\n]* | <<< | \n
    | <<(?P<dash>-?)[ \t]*(?P<word>(?:\\.|'[^']*'|"[^"]*"|[^\s;|&<>()'"\\])+)""",
    re.DOTALL | re.VERBOSE,
)


def _bodies_end(script: str, start: int, heredocs: list[tuple[bool, str]]) -> int | None:
    """The offset after the last body of ``heredocs``, or ``None`` when a body has no end line."""
    lines = script[start:].splitlines(keepends=True)
    read = 0
    for tabs, delimiter in heredocs:
        while True:
            if read == len(lines):
                return None
            line = lines[read].rstrip("\n")
            read += 1
            if (line.lstrip("\t") if tabs else line) == delimiter:
                break
    return start + sum(len(line) for line in lines[:read])


def _without_heredocs(script: str) -> str:
    """``script`` without its heredoc bodies. A body with no end line stays."""
    kept: list[str] = []
    heredocs: list[tuple[bool, str]] = []
    start = pos = 0
    while part := HEREDOC_PARTS.search(script, pos):
        pos = part.end()
        if part["word"]:
            heredocs.append((part["dash"] == "-", "".join(shlex.split(part["word"]))))
        elif part[0] == "\n" and heredocs:
            end = _bodies_end(script, pos, heredocs)
            heredocs = []
            if end is not None:
                kept.append(script[start:pos])
                start = pos = end
    return "".join((*kept, script[start:]))


def _tokens(script: str) -> list[str]:
    # A line ends a command: the ";" after each newline also survives a comment, which shlex reads
    # up to and with the newline.
    text = _without_heredocs(script).replace("\\\n", " ").replace("\n", "\n;")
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
        # Each command name, and True when a function of that name cannot answer it.
        self.commands: list[tuple[str, bool]] = []
        self.functions: set[str] = set()
        self.expect = True
        self.skip_next = False
        self.backtick = False
        self.case_depth = 0
        self.case_head = False
        self.pattern = False
        # The word of RUN_WORDS before the command, and "function" or "trap" before its operand.
        self.runner = ""
        self.operand_of = ""

    def operator(self, token: str, after_command: bool) -> None:
        self.operand_of = ""
        if token == "()" and after_command:
            self.functions.add(self.commands.pop()[0])
            self.expect = True
        elif "(" in token:
            self.expect = True
        elif ")" in token:
            self.expect = False
        elif "<" in token or ">" in token:
            self.skip_next = True
            if after_command and self.commands[-1][0].isdigit():
                self.commands.pop()
                self.expect = True
        else:
            self.expect, self.runner = True, ""
            self.pattern = self.case_depth > 0 and token.startswith(";;")

    def in_pattern(self, token: str) -> None:
        if ")" in token:
            self.pattern, self.expect = False, True
        elif token == "esac":
            self.pattern, self.expect, self.case_depth = False, False, self.case_depth - 1

    def operand(self, token: str) -> None:
        word, self.operand_of = self.operand_of, ""
        if word == "function":
            self.functions.add(token)
            self.expect = True
        elif token == "--":
            self.operand_of = word
        elif not token.startswith("-"):
            action = _scan(token)
            self.commands += action.commands
            self.functions |= action.functions

    def word(self, token: str) -> None:
        if self.case_head:
            self.case_head, self.pattern = token != "in", token == "in"
        elif self.operand_of:
            self.operand(token)
        elif not self.expect or token in PREFIX_WORDS or ASSIGNMENT.match(token):
            return
        elif token in RUN_WORDS:
            self.runner = token
        elif not (self.runner and token == "-p"):
            self.command(token)

    def command(self, token: str) -> None:
        self.expect = False
        runner, self.runner = self.runner, ""
        if token in ("function", "trap"):
            self.operand_of = token
        elif token == "case":
            self.case_depth, self.case_head = self.case_depth + 1, True
        elif token == "esac":
            self.case_depth -= 1
        elif runner == "command" and token in ("-v", "-V"):
            return
        elif token not in NO_COMMAND_WORDS:
            self.commands.append((token, runner in ("command", "exec")))

    def backquote(self) -> None:
        if self.backtick:
            self.backtick, self.expect = False, False
            return
        if self.expect:
            self.commands.append(("`", True))
        self.backtick, self.expect = True, True

    def feed(self, token: str, after_command: bool) -> None:
        if self.pattern:
            self.in_pattern(token)
        elif self.skip_next:
            self.skip_next = False
        elif token == "`":
            self.backquote()
        elif token and set(token) <= OPERATOR_CHARS:
            self.operator(token, after_command)
        else:
            self.word(token)


def _scan(script: str) -> _Scan:
    scan = _Scan()
    after_command = False
    for token in _tokens(script):
        before = len(scan.commands)
        scan.feed(token, after_command)
        after_command = len(scan.commands) > before
    return scan


def script_commands(script: str) -> list[str]:
    """The first word of each simple command of ``script`` that is no keyword, builtin, assignment
    or function of the script. A word with ``$`` or a backquote stays as it is: no one can resolve
    it."""
    scan = _scan(script)
    return [name for name, direct in scan.commands if direct or name not in scan.functions]
