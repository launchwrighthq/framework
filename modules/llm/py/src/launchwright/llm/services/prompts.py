"""Prompt files: one folder per project, one loader, one hash per call.

``<feature>/<name>.prompt`` is a call: YAML frontmatter, then one Jinja2 block per role
(``system``, ``user``). ``<feature>/_<name>.prompt`` is a fragment that a call includes.
``<feature>/<name>.yaml`` is a table of wording. ``<feature>/<name>.json`` is an output schema.
The TS side reads the same folder with nunjucks; ``tests/fixtures/prompts`` holds both to one
render.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Iterable, Iterator, Mapping
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath
from typing import Any

import jinja2
import yaml
from jinja2 import meta, nodes
from launchwright.kernel import LaunchwrightError

ROLES = ("system", "user")
"""The blocks a call file may hold, in the order ``messages`` sends them."""
PROMPT, TABLE, SCHEMA = ".prompt", ".yaml", ".json"
HASH_CHARS = 12

_NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_FRONT = re.compile(r"\A---\n(.*?\n)---\n", re.DOTALL)
# A block's text is the lines between its two tag lines: the break before the end tag is layout.
_END = re.compile(r"\n(\{%-?\s*endblock\b)")
_STATEMENTS: tuple[type[nodes.Node], ...] = (
    nodes.Template, nodes.Output, nodes.Block, nodes.If, nodes.For, nodes.Include,
)  # fmt: skip
_KINDS = {"Assign": "set", "AssignBlock": "set", "Macro": "macro", "CallBlock": "macro"}
_CALL_KEYS = frozenset({"description", "reads", "schema", "service", "task", "variables"})
_FRAGMENT_KEYS = frozenset({"description", "variables"})


class PromptError(LaunchwrightError):
    """A prompt name, file or render that the format refuses."""

    def __init__(self, message: str) -> None:
        super().__init__("llm.prompt", message)


def _split(text: str, where: str) -> tuple[dict[str, Any], str]:
    found = _FRONT.match(text)
    if found is None:
        raise PromptError(f"{where}: no YAML frontmatter between two --- lines")
    try:
        front = yaml.safe_load(found[1])
    except yaml.YAMLError as exc:
        raise PromptError(
            f"{where}: the frontmatter does not parse ({exc.__class__.__name__})"
        ) from exc
    if not isinstance(front, dict):
        raise PromptError(f"{where}: the frontmatter is not a mapping")
    return front, _END.sub(r"\1", text[found.end() :])


class _Loader(jinja2.BaseLoader):
    """Hands Jinja a file's body without its frontmatter; an include names the file it reads."""

    def __init__(self, library: Library) -> None:
        self.library = library

    def get_source(self, environment: jinja2.Environment, template: str) -> tuple[str, str, Any]:
        if not template.endswith(PROMPT) or not self.library.exists(template):
            raise jinja2.TemplateNotFound(template)
        return _split(self.library.text(template), template)[1], template, lambda: False


@dataclass(frozen=True, slots=True)
class Rendered:
    """What a model call sends, and the facts its ledger row keeps: the call's name and hash.

    ``task`` is the routing task (frontmatter ``task``, else ``service``). ``schema`` is the parsed
    output schema when the call names one.
    """

    name: str
    hash: str
    task: str
    messages: tuple[Mapping[str, Any], ...]
    schema: Mapping[str, Any] | None = None


@dataclass(frozen=True, slots=True)
class _File:
    name: str
    front: Mapping[str, Any]
    tree: nodes.Template


@dataclass
class Library:
    """One prompt folder, with optional overrides (``llm_prompts`` rows) in place of files."""

    root: Path
    overrides: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.root = Path(self.root)
        self.env = jinja2.Environment(
            loader=_Loader(self),
            undefined=jinja2.StrictUndefined,
            autoescape=False,
            trim_blocks=True,
            lstrip_blocks=True,
            keep_trailing_newline=False,
        )

    def with_overrides(self, overrides: Mapping[str, str]) -> Library:
        """The same folder with more overrides: relative path to file text."""
        return Library(self.root, {**self.overrides, **overrides})

    def _inside(self, relative: str) -> Path:
        path = (self.root / relative).resolve()
        if not path.is_relative_to(self.root.resolve()) or path == self.root.resolve():
            raise PromptError(f"{relative!r} is outside the prompt folder")
        return path

    def exists(self, relative: str) -> bool:
        if relative in self.overrides:
            return True
        try:
            return self._inside(relative).is_file()
        except PromptError:
            return False

    def read(self, relative: str) -> bytes:
        """The bytes of a file: the override when there is one."""
        if relative in self.overrides:
            return self.overrides[relative].encode()
        return self._inside(relative).read_bytes()

    def text(self, relative: str) -> str:
        return self.read(relative).decode()

    def files(self) -> list[str]:
        """Every file of the folder, relative, sorted. Python files are the loader's own."""
        found = set(self.overrides)
        if self.root.is_dir():
            for path in self.root.rglob("*"):
                rel = path.relative_to(self.root)
                if (
                    path.is_file()
                    and path.suffix not in (".py", ".pyc")
                    and "__pycache__" not in rel.parts
                    and not any(part.startswith(".") for part in rel.parts)
                ):
                    found.add(rel.as_posix())
        return sorted(found)

    def names(self) -> list[str]:
        """Every call name, sorted: a ``.prompt`` file whose name starts with no ``_``."""
        return sorted(
            f[: -len(PROMPT)]
            for f in self.files()
            if f.endswith(PROMPT) and not PurePosixPath(f).name.startswith("_")
        )

    def load(self, name: str) -> Call:
        """The call ``name`` names, as ``chat/reply``; refuses a fragment, a missing or bad file."""
        if name not in self.names():
            raise PromptError(f"no prompt call is named {name!r}")
        faults = self.check(name + PROMPT)
        if faults:
            raise PromptError(f"{name}: " + "; ".join(faults))
        return Call(self, name)

    def parsed(self, relative: str) -> _File:
        front, body = _split(self.text(relative), relative)
        try:
            tree = self.env.parse(body, relative)
        except jinja2.TemplateSyntaxError as exc:
            raise PromptError(f"{relative}: {exc.message} at body line {exc.lineno}") from None
        return _File(relative, front, tree)

    def table(self, name: str) -> Any:
        return yaml.safe_load(self.read(name + TABLE))

    def check(self, relative: str) -> list[str]:
        """Every fault of one file against the format, empty when it passes."""
        return list(_faults(self, relative))

    def check_all(self) -> list[str]:
        """Every fault of every file of the folder."""
        return [fault for one in self.files() for fault in self.check(one)]


def _faults(library: Library, relative: str) -> Iterator[str]:
    path = PurePosixPath(relative)
    feature, stem = path.parent, path.stem.removeprefix("_")
    if len(path.parts) != 2 or not _NAME.match(str(feature)) or not _NAME.match(stem):
        yield f"{relative}: a file is <feature>/<name>, both lowercase words joined by -"
    if path.suffix == TABLE:
        yield from _data_faults(library, relative, yaml.safe_load)
        return
    if path.suffix == SCHEMA:
        yield from _data_faults(library, relative, json.loads)
        return
    if path.suffix != PROMPT:
        yield f"{relative}: only .prompt, .yaml and .json files belong in the prompt folder"
        return
    try:
        parsed = library.parsed(relative)
    except PromptError as exc:
        yield exc.message
        return
    fragment = path.name.startswith("_")
    yield from _front_faults(library, parsed, fragment)
    yield from _tree_faults(library, parsed, fragment)
    declared = set(_declared(parsed.front))
    used = _used(library, parsed.tree)
    for name in sorted(used - declared):
        yield f"{relative}: uses {name!r}, which its frontmatter does not declare"
    for name in sorted(declared - used):
        yield f"{relative}: declares {name!r}, which no line uses"


def _data_faults(library: Library, relative: str, read: Any) -> Iterator[str]:
    try:
        read(library.read(relative))
    except (ValueError, yaml.YAMLError) as exc:
        yield f"{relative}: does not parse ({exc.__class__.__name__})"


def _one_line(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip()) and "\n" not in value.strip()


def _front_faults(library: Library, parsed: _File, fragment: bool) -> Iterator[str]:
    front, where = parsed.front, parsed.name
    allowed = _FRAGMENT_KEYS if fragment else _CALL_KEYS
    for key in sorted(set(front) - allowed):
        yield f"{where}: the frontmatter may not carry {key!r}"
    if not _one_line(front.get("description")):
        yield f"{where}: description is one line of text"
    if not fragment:
        if "service" not in front and "task" not in front:
            yield f"{where}: a call names its service or its task"
        for key in ("service", "task"):
            if key in front and not _one_line(front[key]):
                yield f"{where}: {key} is one line of text"
    variables = front.get("variables", {})
    if not isinstance(variables, dict) or not all(
        isinstance(k, str) and isinstance(v, str) and v.strip() for k, v in variables.items()
    ):
        yield f"{where}: variables maps each name to a one-line meaning"
    schema = front.get("schema")
    if schema is not None and (
        not isinstance(schema, str)
        or PurePosixPath(schema).parent != PurePosixPath(where).parent
        or not library.exists(schema + SCHEMA)
    ):
        yield f"{where}: schema names a .json file beside it, as <feature>/<name>"
    reads = front.get("reads", [])
    if not isinstance(reads, list) or not all(
        isinstance(file, str)
        and PurePosixPath(file).suffix in (PROMPT, TABLE)
        and library.exists(file)
        for file in reads
    ):
        yield (
            f"{where}: reads lists the fragments and tables that code renders into this call,"
            " as <feature>/<file>"
        )


def _tree_faults(library: Library, parsed: _File, fragment: bool) -> Iterator[str]:
    where, tree = parsed.name, parsed.tree
    for node in tree.find_all(nodes.Stmt):
        if not isinstance(node, _STATEMENTS):
            name = node.__class__.__name__
            kind = _KINDS.get(name, name.lower())
            yield (
                f"{where}: line {node.lineno}: `{kind}` is outside the format"
                " (variables, if, for, include)"
            )
    for flt in tree.find_all(nodes.Filter):
        yield (
            f"{where}: line {flt.lineno}: a filter is outside the format"
            " (variables, if, for, include)"
        )
    for tst in tree.find_all(nodes.Test):
        yield (
            f"{where}: line {tst.lineno}: a test is outside the format"
            " (variables, if, for, include)"
        )
    for include in tree.find_all(nodes.Include):
        target = include.template.value if isinstance(include.template, nodes.Const) else None
        if not isinstance(target, str) or not (
            PurePosixPath(target).name.startswith("_") and target.endswith(PROMPT)
        ):
            yield (
                f"{where}: line {include.lineno} includes something other than one named"
                " _fragment.prompt"
            )
        elif not library.exists(target):
            yield f"{where}: line {include.lineno} includes {target}, which does not exist"
    for called in tree.find_all(nodes.Call):
        table = _table_name(called)
        if table is None:
            yield (
                f"{where}: line {called.lineno} calls something other than"
                ' table("<feature>/<name>")'
            )
        elif not library.exists(table + TABLE):
            yield f"{where}: line {called.lineno} reads table {table}, which does not exist"
    blocks = [node for node in tree.body if isinstance(node, nodes.Block)]
    if fragment:
        if any(True for _ in tree.find_all(nodes.Block)):
            yield f"{where}: a fragment holds no block; its whole body is what an include inserts"
        return
    names = [block.name for block in blocks]
    if not names or any(role not in ROLES for role in names) or len(set(names)) != len(names):
        yield f"{where}: a call holds one block per role, each of {', '.join(ROLES)}, at most once"
    if any(True for block in blocks for _ in block.find_all(nodes.Block)):
        yield f"{where}: a block holds no other block"
    for top in tree.body:
        blank = isinstance(top, nodes.Output) and all(
            isinstance(part, nodes.TemplateData) and not part.data.strip() for part in top.nodes
        )
        if not blank and not isinstance(top, nodes.Block):
            yield f"{where}: line {top.lineno} holds text outside a role block"


def _table_name(node: nodes.Call) -> str | None:
    """The constant a ``table("...")`` call names, or None for any other call."""
    if not (isinstance(node.node, nodes.Name) and node.node.name == "table"):
        return None
    if node.kwargs or node.dyn_args or node.dyn_kwargs or len(node.args) != 1:
        return None
    arg = node.args[0]
    return arg.value if isinstance(arg, nodes.Const) and isinstance(arg.value, str) else None


def _declared(front: Mapping[str, Any]) -> dict[str, str]:
    variables = front.get("variables") or {}
    return dict(variables) if isinstance(variables, dict) else {}


def _includes(tree: nodes.Node) -> list[str]:
    return [
        str(node.template.value)
        for node in tree.find_all(nodes.Include)
        if isinstance(node.template, nodes.Const)
    ]


def _used(library: Library, tree: nodes.Node, seen: frozenset[str] = frozenset()) -> set[str]:
    """Every variable a tree reads, with its fragments; ``table`` is the loader's own."""
    body = tree if isinstance(tree, nodes.Template) else nodes.Template(list(_body(tree)))
    body.set_environment(library.env)
    found = set(meta.find_undeclared_variables(body)) - {"table"}
    for target in _includes(tree):
        if target in seen or not library.exists(target):
            continue
        found |= _used(library, library.parsed(target).tree, seen | {target})
    return found


def _body(node: nodes.Node) -> Iterable[nodes.Node]:
    return node.body if isinstance(node, nodes.Block) else [node]


def _reads(library: Library, name: str, seen: set[str]) -> None:
    """The fragments and tables a file names, transitively: every file a render of it can read."""
    if name in seen:
        return
    seen.add(name)
    tree = library.parsed(name).tree
    for node in tree.find_all(nodes.Call):
        table = _table_name(node)
        if table is not None:
            seen.add(table + TABLE)
    for target in _includes(tree):
        _reads(library, target, seen)


class Call:
    """One call file, opened. ``hash`` covers every file a render of it may read, known at load:
    its fragments, the tables its templates name, its schema, and the files its ``reads`` lists."""

    def __init__(self, library: Library, name: str) -> None:
        self.library = library
        self.name = name
        self.file = name + PROMPT
        parsed = library.parsed(self.file)
        self.front = parsed.front
        self._tree = parsed.tree
        self._read: dict[str, str] = {}
        reads: set[str] = set()
        _reads(library, self.file, reads)
        schema = self.front.get("schema")
        if isinstance(schema, str):
            reads.add(schema + SCHEMA)
        for file in self.front.get("reads", []):
            if file.endswith(PROMPT):
                _reads(library, file, reads)
            else:
                reads.add(file)
        for relative in reads:
            self._note(relative)

    @property
    def description(self) -> str:
        return str(self.front["description"])

    @property
    def task(self) -> str:
        """The routing task: frontmatter ``task``, else ``service``."""
        return str(self.front.get("task", self.front.get("service")))

    @property
    def variables(self) -> dict[str, str]:
        return _declared(self.front)

    @property
    def files(self) -> tuple[str, ...]:
        """Every file a render of this call may read, sorted: the set ``hash`` is taken over."""
        return tuple(sorted(self._read))

    @property
    def hash(self) -> str:
        """The first 12 hex characters of SHA-256 over each read file's path and digest, by path."""
        joined = "".join(f"{path}\0{digest}\n" for path, digest in sorted(self._read.items()))
        return hashlib.sha256(joined.encode()).hexdigest()[:HASH_CHARS]

    def _note(self, relative: str) -> bytes:
        data = self.library.read(relative)
        self._read[relative] = hashlib.sha256(data).hexdigest()
        return data

    def table(self, name: str) -> Any:
        """A wording table, ``chat/tone`` for ``chat/tone.yaml``. Refuses one outside ``files``."""
        if name + TABLE not in self._read:
            raise PromptError(
                f"{self.name} reads table {name}, which its frontmatter's reads does not list"
            )
        return yaml.safe_load(self._note(name + TABLE))

    def schema(self) -> Any:
        """The ``.json`` schema the frontmatter names; refuses a call that names none."""
        name = self.front.get("schema")
        if not isinstance(name, str):
            raise PromptError(f"{self.name} names no schema")
        return json.loads(self._note(name + SCHEMA))

    def blocks(self) -> list[str]:
        """The role blocks the file holds, in ``ROLES`` order."""
        held = {node.name for node in self._tree.body if isinstance(node, nodes.Block)}
        return [role for role in ROLES if role in held]

    def _block(self, block: str) -> nodes.Block | None:
        return next(
            (n for n in self._tree.body if isinstance(n, nodes.Block) and n.name == block), None
        )

    def render(self, block: str, **variables: Any) -> str:
        """One role block's text. Refuses a variable the frontmatter does not declare, and a
        missing one the block reads. A value is never read as template syntax."""
        held = self._block(block)
        if held is None:
            raise PromptError(f"{self.name} holds no {block!r} block")
        extra = sorted(set(variables) - set(self.variables))
        if extra:
            raise PromptError(f"{self.name}: {', '.join(extra)} is not a declared variable")
        missing = sorted(_used(self.library, held) - set(variables))
        if missing:
            raise PromptError(f"{self.name}: the {block} block needs {', '.join(missing)}")
        template = self.library.env.get_template(self.file)
        context = template.new_context({**variables, "table": self.table})
        try:
            return "".join(template.blocks[block](context))
        except jinja2.UndefinedError as exc:
            raise PromptError(f"{self.name}: the {block} block failed to render: {exc}") from exc

    def messages(self, **variables: Any) -> Rendered:
        """Every role block rendered with the same variables (each block gets the ones it reads)."""
        out = []
        for role in self.blocks():
            held = self._block(role)
            wanted = _used(self.library, held) if held is not None else set()
            own = {k: v for k, v in variables.items() if k in wanted or k not in self.variables}
            out.append({"role": role, "content": self.render(role, **own)})
        schema = self.schema() if isinstance(self.front.get("schema"), str) else None
        return Rendered(self.name, self.hash, self.task, tuple(out), schema)
