"""The env slice of one process: the keys of its app's modules and its apps lists."""

from __future__ import annotations

import importlib.util
import tomllib
from collections.abc import Iterable, Mapping
from pathlib import Path

from launchwright.env.services.apps import AppTarget
from launchwright.env.services.registry import EnvKey, EnvRegistry, declared_key
from launchwright.kernel import LaunchwrightError


def module_package(module: str) -> str:
    """The import name of the Python package of ``module``: ``launchwright.<module>``."""
    return f"launchwright.{module.replace('-', '_')}"


def require_modules(target: AppTarget) -> None:
    """Raises ``env.module.missing`` when a module of the app of ``target`` is not installed."""
    for module in target.modules:
        if importlib.util.find_spec(module_package(module)) is None:
            raise LaunchwrightError(
                "env.module.missing",
                f"app {target.app} lists module {module}, but the Python package "
                f"{module_package(module)} is not installed: add launchwright-{module} to the "
                f"dependencies of the app, or remove {module} from apps.{target.app}.modules",
                context={"app": target.app, "module": module},
            )


def module_env_file(module: str) -> Path | None:
    """The ``env.toml`` of the Python package of ``module``, or None when it has none.

    A wheel holds the file next to ``__init__.py``. A checkout or a link install holds it at
    ``modules/<module>/env.toml``, four folders above the package.
    """
    spec = importlib.util.find_spec(module_package(module))
    if spec is None or spec.origin is None:
        return None
    package = Path(spec.origin).parent
    for candidate in (package / "env.toml", package.parents[3] / "env.toml"):
        if candidate.is_file():
            return candidate
    return None


def declared_names(path: Path) -> frozenset[str]:
    """The key and family names that one module ``env.toml`` declares."""
    try:
        document = tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as error:
        raise LaunchwrightError(
            "env.registry.invalid", f"cannot read {path} as TOML", context={"file": str(path)}
        ) from error
    names: set[str] = set()
    for table in ("keys", "families"):
        entries = document.get(table, {})
        if isinstance(entries, dict):
            names.update(entries)
    return frozenset(names)


def module_names(files: Mapping[str, Path]) -> dict[str, frozenset[str]]:
    """The declared key and family names of each module, by module name."""
    return {module: declared_names(path) for module, path in files.items()}


def _owners(key: EnvKey, owned: Mapping[str, frozenset[str]]) -> set[str]:
    names = {key.name} | ({key.family} if key.family is not None else set())
    return {module for module, declared in owned.items() if names & declared}


def reaches(key: EnvKey, target: AppTarget, owned: Mapping[str, frozenset[str]]) -> bool:
    """True when ``key`` is in the slice of ``target``.

    The key's ``apps`` list names the app or ``<app>.<process>``, or a module of the app declares
    the key. Every other key is absent, a key with no ``apps`` list that no module declares too.
    A key of scope ``tool`` is in no slice.
    """
    if key.scope == "tool":
        return False
    if key.apps is not None and any(name in key.apps for name in target.names):
        return True
    return bool(_owners(key, owned) & set(target.modules))


def slice_process(
    registry: EnvRegistry,
    target: AppTarget,
    values: Mapping[str, str],
    owned: Mapping[str, frozenset[str]],
) -> dict[str, str]:
    """The values that ``target`` gets, in registry order, then unlisted family members, sorted.

    A value that the registry does not declare is dropped, as in ``slice_env``.
    """
    sliced = {
        key.name: values[key.name]
        for key in registry.keys
        if key.name in values and reaches(key, target, owned)
    }
    listed = {key.name for key in registry.keys}
    for name in sorted(n for n in values if n not in listed):
        member = declared_key(registry, name)
        if member is not None and member.family is not None and reaches(member, target, owned):
            sliced[name] = values[name]
    return sliced


def slice_keys(
    registry: EnvRegistry, target: AppTarget, owned: Mapping[str, frozenset[str]]
) -> Iterable[EnvKey]:
    """The registry keys in the slice of ``target``."""
    return (key for key in registry.keys if reaches(key, target, owned))
