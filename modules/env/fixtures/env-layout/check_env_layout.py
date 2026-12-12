#!/usr/bin/env python3
"""Check every `.env*` file directly in each DIR against the env-file layout rule L1 to L7.

Usage: check_env_layout.py [DIR ...]   (default: the git top-level of the current directory)

Prints one finding per line as `path:line Ln message` and exits 1 on any finding, 0 on none.
A finding names a key or a line number, never a value, so the script may read a live file.
The env tests run this script as the reference for the TS layout check.
"""

# ruff: noqa

from __future__ import annotations

import os
import re
import subprocess
import sys
from dataclasses import dataclass, field

MASTER = ".env.example"
KEY_LINE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$")
RULE_CHARS = re.compile(r"[─═=]|-{2,}")
INLINE_COMMENT = re.compile(r"\s#")
# These live files take their own `.example` as master even when the root master holds a key of theirs.
# The rule names them: every `.env.ci`, `.env.seed` and `.env.exp`.
ALWAYS_PAIRED = {".env.ci", ".env.seed", ".env.exp"}
# A backup, and the sha256 marker an env-push tool writes beside a live file. Neither is an env file.
NOT_ENV_SUFFIXES = (".bak", ".pushed")


@dataclass
class Block:
    header: str | None  # the full header line, or None when the block opens with another line
    header_line: int
    keys: list[tuple[str, int]] = field(default_factory=list)


@dataclass
class Finding:
    path: str
    line: int
    rule: str
    message: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line} {self.rule} {self.message}"


def in_scope(name: str) -> bool:
    return (name == ".env" or name.startswith(".env.")) and not name.endswith(NOT_ENV_SUFFIXES)


def read_lines(path: str) -> tuple[list[str], bool]:
    """The lines without their newlines, and whether the file ends in one."""
    with open(path, encoding="utf-8", errors="surrogateescape") as handle:
        text = handle.read()
    if text == "":
        return [], True
    return text.split("\n")[:-1] if text.endswith("\n") else text.split("\n"), text.endswith("\n")


def title_problem(line: str) -> str | None:
    if not line.startswith("# "):
        return "a header is `# ` then a title"
    title = line[2:]
    if title.strip() == "":
        return "the header title is empty"
    if title != title.strip() or "  " in title:
        return "the header title has extra spaces"
    if RULE_CHARS.search(title) or "-" in title.split():
        return "the header title has rule characters"
    if title.endswith(":"):
        return "the header title ends in a colon"
    if not 1 <= len(title.split()) <= 3:
        return "the header title is not 1 to 3 words"
    return None


class FileCheck:
    def __init__(self, path: str, *, master: bool) -> None:
        self.path = path
        self.master = master
        self.public = path.endswith(
            ".example"
        )  # only a committed example may have its text printed
        self.lines, self.ends_in_newline = read_lines(path)
        self.findings: list[Finding] = []
        self.blocks: list[Block] = []
        # The comment lines of a file that is not a master: the line number, and whether a key
        # line follows in the block.
        self.comments: list[tuple[int, bool]] = []

    def add(self, line: int, rule: str, message: str) -> None:
        self.findings.append(Finding(self.path, line, rule, message))

    def name_header(self, block: Block) -> str:
        return (
            f"'{block.header[2:]}'"
            if self.public and block.header
            else f"on line {block.header_line}"
        )

    def run(self) -> None:
        if not self.lines:
            return
        self.check_blank_lines()
        body_start = self.check_top_block() if self.master else 0
        self.parse_blocks(body_start)

    def check_blank_lines(self) -> None:
        if not self.ends_in_newline:
            self.add(len(self.lines), "L2", "the file does not end in a newline")
        if self.lines[0] == "":
            self.add(1, "L2", "the file starts with an empty line")
        for number, (before, line) in enumerate(zip(["x", *self.lines], self.lines), start=1):
            if line == "" and before == "":
                self.add(number, "L2", "more than one empty line between blocks")
            elif line != "" and line.strip() == "":
                self.add(number, "L2", "a blank line holds whitespace")
        if self.lines[-1] == "" and len(self.lines) > 1:
            self.add(len(self.lines), "L2", "the file ends in an empty line")

    def check_top_block(self) -> int:
        """Check L5 and return the index of the first line after the top block's empty line."""
        if not self.lines[0].startswith("#"):
            self.add(1, "L5", "the master does not open with a generated `#` block")
            return 0
        if "" not in self.lines:
            self.add(len(self.lines), "L5", "no empty line follows the generated top block")
            return len(self.lines)
        end = self.lines.index("")
        for index in range(end):
            if not self.lines[index].startswith("#"):
                self.add(
                    index + 1, "L5", "the generated top block holds a line that is not a comment"
                )
                break
        return end + 1

    def parse_blocks(self, start: int) -> None:
        index = start
        while index < len(self.lines):
            if self.lines[index] == "":
                index += 1
                continue
            end = index
            while end < len(self.lines) and self.lines[end] != "":
                end += 1
            self.parse_block(index, end, after_gap=bool(self.blocks) or index > start)
            index = end

    def parse_block(self, start: int, end: int, *, after_gap: bool) -> None:
        first = self.lines[start]
        if first.startswith("#"):
            block = Block(first, start + 1)
            if problem := title_problem(first):
                self.add(start + 1, "L1", problem)
            rest = range(start + 1, end)
        else:
            block = Block(None, start + 1)
            if after_gap:
                self.add(start, "L2", "an empty line inside a block: the next line is not a header")
            else:
                self.add(start + 1, "L1", "the block has no header")
            rest = range(start, end)
        for index in rest:
            self.classify(block, index, end)
        if not block.keys:
            self.add(
                block.header_line, "L3", f"the block {self.name_header(block)} has no key line"
            )
        self.blocks.append(block)

    def classify(self, block: Block, index: int, end: int) -> None:
        line, number = self.lines[index], index + 1
        if match := KEY_LINE.match(line):
            block.keys.append((match.group(1), number))
            if INLINE_COMMENT.search(match.group(2)):
                self.add(number, "L7", f"key {match.group(1)} carries an inline comment")
        elif line.startswith("#"):
            above_key = index + 1 < end and KEY_LINE.match(self.lines[index + 1]) is not None
            if not self.master:
                self.comments.append((number, above_key))
            elif not above_key:
                self.add(number, "L6", "a key comment is not directly above its key line")
        elif line.strip():
            self.add(number, "L3", "the line is not a header, a comment or a key line")

    def check_comments(self, *, pair_example: bool) -> None:
        """The example of a pair may hold a key comment, as the master does.

        Another plain file holds no comment line.
        """
        for number, above_key in self.comments:
            if not pair_example:
                self.add(number, "L3", "a comment line in a plain file")
            elif not above_key:
                self.add(number, "L6", "a key comment is not directly above its key line")


def check_order(plain: FileCheck, master: FileCheck) -> None:
    """L4: the plain file's headers and keys follow the master's, and add none."""
    headers = {block.header: rank for rank, block in enumerate(master.blocks) if block.header}
    home: dict[str, tuple[str, int]] = {}
    for block in master.blocks:
        for rank, (key, _) in enumerate(block.keys):
            if block.header:
                home.setdefault(key, (block.header, rank))
    last_header = -1
    for block in plain.blocks:
        if block.header is not None:
            if block.header not in headers:
                plain.add(
                    block.header_line,
                    "L4",
                    f"the header {plain.name_header(block)} is not in the master",
                )
            elif headers[block.header] <= last_header:
                plain.add(
                    block.header_line,
                    "L4",
                    f"the header {plain.name_header(block)} is out of the master's order",
                )
            else:
                last_header = headers[block.header]
        last_key = -1
        for key, number in block.keys:
            if key not in home:
                plain.add(number, "L4", f"key {key} is not in the master")
                continue
            header, rank = home[key]
            if header != block.header:
                plain.add(number, "L4", f"key {key} belongs under '{header[2:]}' in the master")
            elif rank <= last_key:
                plain.add(number, "L4", f"key {key} is out of the master's key order")
            else:
                last_key = rank


def key_names(check: FileCheck) -> set[str]:
    return {key for block in check.blocks for key, _ in block.keys}


def check_dir(directory: str) -> list[Finding]:
    names = sorted(name for name in os.listdir(directory) if in_scope(name))
    checks = {
        name: FileCheck(os.path.join(directory, name), master=name == MASTER)
        for name in names
        if os.path.isfile(os.path.join(directory, name))
    }
    for check in checks.values():
        check.run()
    master = checks.get(MASTER)
    root_keys = key_names(master) if master else set()
    for name, check in checks.items():
        example = f"{name}.example"
        if name != MASTER:
            check.check_comments(pair_example=is_pair_master(name, checks, root_keys))
        if name == MASTER or is_pair_master(name, checks, root_keys):
            continue  # a pair master gets no order check
        if is_pair_master(example, checks, root_keys):
            check_order(check, checks[example])
        elif master is not None:
            check_order(check, master)
    found = [finding for check in checks.values() for finding in check.findings]
    return sorted(found, key=lambda finding: (finding.path, finding.line))


def is_pair_master(name: str, checks: dict[str, FileCheck], root_keys: set[str]) -> bool:
    """`.env.<n>.example` whose keys the root master does not hold, or the example of `.env.ci`."""
    if name not in checks or name == MASTER or not name.endswith(".example"):
        return False
    return name.removesuffix(".example") in ALWAYS_PAIRED or not key_names(checks[name]) & root_keys


def git_top_level() -> str:
    done = subprocess.run(["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    if done.returncode != 0:
        sys.exit(f"check_env_layout: not in a git repository, so pass a DIR: {done.stderr.strip()}")
    return done.stdout.strip()


def main(argv: list[str]) -> int:
    directories = argv or [git_top_level()]
    findings: list[Finding] = []
    for directory in directories:
        if not os.path.isdir(directory):
            print(f"check_env_layout: not a directory: {directory}", file=sys.stderr)
            return 2
        findings += check_dir(directory)
    for finding in findings:
        print(finding)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
