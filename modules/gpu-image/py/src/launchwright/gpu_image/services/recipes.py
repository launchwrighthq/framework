"""Image recipes as data, and the Dockerfile of each pool target.

    <recipes>/bases/<name>.toml       a base line (optional: the module ships cu128 and cu130)
    <recipes>/families/<name>.toml    a family venv at /opt/svc/<name>
    <recipes>/families/<lock>         the exact pins of a family (a pip requirements file)
    <recipes>/families/<script>       the build script of a family (optional, with or for a lock)
    <recipes>/builders/<name>.toml    a builder stage bld-<name> on an image pinned by digest
    <recipes>/images.toml             one [target.<name>] table per pool target, and one
                                      [service.<name>] table per versioned service

A target renders to one Dockerfile with the stages ``bld-<name>`` (one per builder that a family
uses), ``system`` (the base line), ``fam-<name>`` (one venv per family, ``--system-site-packages``
so torch is shared), ``deps`` (tagged ``base-<B>``), ``code`` and ``image`` (tagged
``img-<B>-<C>``). A target with ``variants`` renders one Dockerfile per variant: the stages up to
``deps`` are equal, and ``code`` and ``image`` differ.
"""

from __future__ import annotations

import json
import re
import shlex
import tomllib
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from importlib import resources
from pathlib import Path, PurePosixPath
from typing import Any, Literal

from launchwright.gpu_image.drivers.docker.contract import assert_repository
from launchwright.kernel import DEV_RELEASE, LaunchwrightError
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    ValidationError,
    field_validator,
    model_validator,
)

from .scripts import apt_run, render_builder, render_family_shell, render_script_family

NAME = r"^[a-z0-9][a-z0-9-]{0,62}$"
#: A service is a job kind, for example ``speech.transcribe``.
SERVICE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,127}$")
PIN = r"^[0-9][0-9A-Za-z.+!-]*$"
APT = re.compile(r"^[a-z0-9][a-z0-9+.:~=-]*$")
#: An image reference pinned by digest, as a builder ``from`` must be.
DIGEST_REF = re.compile(r"^[^\s@]+@sha256:[0-9a-f]{64}$")
#: A path of a ``copy`` entry: no glob, no space and no end slash, so one entry copies one file.
COPY_PATH = re.compile(r"^(/[A-Za-z0-9._-]+)+$")
ENV_NAME = re.compile(r"^[A-Z][A-Z0-9_]{0,63}$")
#: A connection string with a password. The gpu env policy (``fleet/services/env.py``) uses it too.
SECRET_VALUE = re.compile(
    r"(postgres(ql)?|mysql|redis|rediss|amqps?|mongodb(\+srv)?)://|://[^/\s:@]+:[^/\s@]+@",
    re.IGNORECASE,
)
#: The value of ``base`` and ``code`` in a rendered Dockerfile before the hashes are known.
PLACEHOLDER = "@HASH@"
RELEASES = "/opt/lw/releases"
CURRENT = "/opt/lw/current"
IMAGE_FILE = "/opt/lw/image.json"
#: Where a target with ``weightsLock`` holds the weights lock without its ``meta``.
WEIGHTS_FILE = "/opt/lw/weights.lock"
#: The build context path of that lock in a rendered ``deps`` stage before the path is known.
WEIGHTS_PLACEHOLDER = "@WEIGHTS@"
#: The build arg that names the release id of the build in ``image.json``.
RELEASE_ARG = "LW_RELEASE"
SVC = "/opt/svc"
#: pip options a family lock may hold. ``-r``, ``-c`` and ``-e`` name inputs the hash cannot see.
LOCK_OPTIONS = (
    "--index-url",
    "--extra-index-url",
    "-i",
    "--find-links",
    "-f",
    "--hash",
    "--only-binary",
    "--no-binary",
    "--pre",
    "--prefer-binary",
)


def apt_names(value: list[str]) -> list[str]:
    """Sorted, unique apt package names. Raise ``ValueError`` on a bad name."""
    bad = [name for name in value if not APT.match(name)]
    if bad:
        raise ValueError(f"not an apt package name: {', '.join(bad)}")
    return sorted(set(value))


def one_line(value: str) -> str:
    """Raise ``ValueError`` when ``value`` holds a line break."""
    if "\n" in value or "\r" in value:
        raise ValueError("must be one line")
    return value


class TorchPins(BaseModel):
    """The torch trio of a base line, as exact versions."""

    model_config = ConfigDict(extra="forbid")

    torch: str = Field(pattern=PIN)
    torchvision: str = Field(pattern=PIN)
    torchaudio: str = Field(pattern=PIN)


class CudaCheck(BaseModel):
    """The command that fails the build unless the torch wheel matches the CUDA line."""

    model_config = ConfigDict(extra="forbid")

    command: str = Field(min_length=1)

    @field_validator("command")
    @classmethod
    def _command(cls, value: str) -> str:
        return one_line(value)


class BaseRecipe(BaseModel):
    """A base line: a Python image, the torch trio from one index, and the CUDA assertion."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    name: str = Field(pattern=NAME)
    image: str = Field(alias="from", min_length=1, pattern=r"^[^\s]+$")
    python: str = Field(pattern=r"^3\.[0-9]{1,2}$")
    cuda: str = Field(pattern=r"^[0-9]{2}\.[0-9]$")
    index: str = Field(pattern=r"^https://[^\s]+$")
    apt: list[str] = []
    torch: TorchPins
    check: CudaCheck

    @field_validator("apt")
    @classmethod
    def _apt_names(cls, value: list[str]) -> list[str]:
        return apt_names(value)


def unique_paths(value: list[str]) -> list[str]:
    """Relative paths without ``..``, each once. Raise ``ValueError`` otherwise."""
    if len(set(value)) != len(value):
        raise ValueError("names a path twice")
    return [relative_path(item) for item in value]


class FamilyRecipe(BaseModel):
    """A family venv: exact pins in a lock file, a build script, or both, and an import that
    proves the venv works."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, pattern=NAME)
    #: The base line the family needs. None fits every line.
    base: str | None = Field(default=None, pattern=NAME)
    lock: str | None = Field(default=None, min_length=1)
    #: Relative to the recipe file. It runs as ``<script> <venv>`` after the lock installs.
    script: str | None = Field(default=None, min_length=1)
    #: Extra inputs of the script, relative to the project root.
    files: list[str] = []
    #: Builder names. Each output is mounted at ``/build/uses/<builder>`` while the script runs.
    uses: list[str] = []
    #: Python code that the venv runs at build, for example ``import faster_whisper``.
    check: str = Field(min_length=1)
    apt: list[str] = []

    @field_validator("apt")
    @classmethod
    def _apt_names(cls, value: list[str]) -> list[str]:
        return apt_names(value)

    @field_validator("check")
    @classmethod
    def _check(cls, value: str) -> str:
        return one_line(value)

    @field_validator("files")
    @classmethod
    def _files(cls, value: list[str]) -> list[str]:
        return unique_paths(value)

    @field_validator("uses")
    @classmethod
    def _uses(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("names a builder twice")
        return sorted(value)

    @model_validator(mode="after")
    def _inputs(self) -> FamilyRecipe:
        if self.lock is None and self.script is None:
            raise ValueError("needs one of lock and script")
        if self.script is None and (self.files or self.uses):
            raise ValueError("files and uses need a script")
        return self


class BuilderRecipe(BaseModel):
    """A builder stage: a script that writes ``output`` on an image pinned by digest."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    name: str | None = Field(default=None, pattern=NAME)
    image: str = Field(alias="from")
    #: Relative to the recipe file. It runs as ``<script> <output>``.
    script: str = Field(min_length=1)
    #: Extra inputs of the script, relative to the project root.
    files: list[str] = []
    apt: list[str] = []
    output: str = Field(default="/out", pattern=r"^/[A-Za-z0-9._/-]*$")

    @field_validator("image")
    @classmethod
    def _image(cls, value: str) -> str:
        if not DIGEST_REF.match(value):
            raise ValueError(f"'{value}' must be pinned by digest: <image>@sha256:<64 hex>")
        return value

    @field_validator("apt")
    @classmethod
    def _apt_names(cls, value: list[str]) -> list[str]:
        return apt_names(value)

    @field_validator("files")
    @classmethod
    def _files(cls, value: list[str]) -> list[str]:
        return unique_paths(value)


class CopyRecipe(BaseModel):
    """Files that a target takes from another image, such as a program that apt does not hold."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    image: str = Field(alias="from")
    #: Absolute paths in ``image``. Each one lands at the same path of the target image.
    paths: list[str] = Field(min_length=1)

    @field_validator("image")
    @classmethod
    def _image(cls, value: str) -> str:
        if not DIGEST_REF.match(value):
            raise ValueError(f"'{value}' must be pinned by digest: <image>@sha256:<64 hex>")
        return value

    @field_validator("paths")
    @classmethod
    def _paths(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("names a path twice")
        for item in value:
            if ".." in PurePosixPath(item).parts or not COPY_PATH.match(item):
                raise ValueError(f"'{item}' must be an absolute file path without '..'")
        return value


#: The variants of a target. The ``untrusted`` one holds bytecode and no ``.py`` of the code.
type Variant = Literal["trusted", "untrusted"]


class ImageTarget(BaseModel):
    """One pool target: one image of one base line with a set of families."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    base: str = Field(pattern=NAME)
    families: list[str] = []
    #: An untrusted image (a rented host such as vast) holds bytecode and no ``.py`` of the code.
    trusted: bool = False
    #: The repository of this target. None gives ``<gpu-image.repository>-<target>``.
    repository: str | None = None
    #: The repository of each variant. A target with variants sets no ``trusted`` and no
    #: ``repository``: both variants share the stages up to ``deps``, and so one base hash.
    variants: dict[Variant, str] = {}
    #: Bake the weights lock, without its ``meta``, at ``/opt/lw/weights.lock``.
    weights_lock: bool = Field(default=False, alias="weightsLock")
    #: Python code that each family interpreter runs in the ``image`` stage, with the code.
    check: str | None = Field(default=None, min_length=1)
    #: Folders of the code tree, relative to the release folder, put on ``PYTHONPATH``.
    pythonpath: list[str] = []
    entrypoint: list[str] = []
    apt: list[str] = []
    #: Non-secret variables of the image, set in the ``deps`` stage.
    env: dict[str, str] = {}
    #: Files from other images, copied in the ``deps`` stage.
    copy_from: list[CopyRecipe] = Field(default=[], alias="copy")

    @field_validator("apt")
    @classmethod
    def _apt_names(cls, value: list[str]) -> list[str]:
        return apt_names(value)

    @field_validator("env")
    @classmethod
    def _env(cls, value: dict[str, str]) -> dict[str, str]:
        for name, item in value.items():
            if not ENV_NAME.match(name):
                raise ValueError(f"'{name}' is not an env name ({ENV_NAME.pattern})")
            if name.startswith("LW_"):
                raise ValueError(f"env name {name} starts with LW_, which the framework owns")
            one_line(item)
            if SECRET_VALUE.search(item):
                raise ValueError(f"env {name} holds a connection string; an image holds no secret")
        return dict(sorted(value.items()))

    @field_validator("families")
    @classmethod
    def _families(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("names a family twice")
        return value

    @field_validator("pythonpath")
    @classmethod
    def _pythonpath(cls, value: list[str]) -> list[str]:
        for item in value:
            relative_path(item)
        return value

    @field_validator("check")
    @classmethod
    def _check(cls, value: str | None) -> str | None:
        return None if value is None else one_line(value)

    @field_validator("variants")
    @classmethod
    def _variants(cls, value: dict[Variant, str]) -> dict[Variant, str]:
        for repository in value.values():
            try:
                assert_repository(repository)
            except LaunchwrightError as error:
                raise ValueError(error.message) from error
        if len(set(value.values())) != len(value):
            raise ValueError("names one repository for two variants")
        # A pool of the target rents on both policies: a missing variant leaves the pool on an
        # old repository with the new halves, a tag that no build pushed.
        if value and len(value) != 2:
            raise ValueError("variants needs both trusted and untrusted")
        return dict(sorted(value.items()))

    @model_validator(mode="after")
    def _one_shape(self) -> ImageTarget:
        if self.variants:
            for key in ("trusted", "repository"):
                if key in self.model_fields_set:
                    raise ValueError(f"variants and {key} do not go together")
        if self.check is not None and not self.families:
            raise ValueError("check needs a family: it runs in each family interpreter")
        return self

    def is_trusted(self, variant: str | None = None) -> bool:
        """True when the image of ``variant`` keeps the ``.py`` sources of the code."""
        return variant == "trusted" if self.variants else self.trusted


class ServiceRecipe(BaseModel):
    """One versioned service: its contract, the weight sets it loads and its code paths."""

    model_config = ConfigDict(extra="forbid")

    #: Moves on a breaking change of the inputs or outputs of the service.
    contract: StrictInt = Field(ge=1)
    #: Set names of ``weights.lock``.
    weights: list[str] = []
    #: Code paths relative to the project root, as in ``gpu-image.code``.
    paths: list[str] = Field(min_length=1)

    @field_validator("weights")
    @classmethod
    def _weights(cls, value: list[str]) -> list[str]:
        if len(set(value)) != len(value):
            raise ValueError("names a weight set twice")
        return sorted(value)

    @field_validator("paths")
    @classmethod
    def _paths(cls, value: list[str]) -> list[str]:
        return [relative_path(item) for item in value]


@dataclass(frozen=True)
class Family:
    name: str
    recipe: FamilyRecipe
    #: The lock file, relative to the project root, as Docker's build context names it.
    lock_path: str | None
    lock_bytes: bytes | None
    #: The build script, relative to the project root.
    script_path: str | None = None


@dataclass(frozen=True)
class Builder:
    name: str
    recipe: BuilderRecipe
    #: The build script, relative to the project root.
    script_path: str


@dataclass(frozen=True)
class Recipes:
    """Every base line, family and target of a project."""

    root: Path
    bases: Mapping[str, BaseRecipe]
    families: Mapping[str, Family]
    targets: Mapping[str, ImageTarget]
    services: Mapping[str, ServiceRecipe] = field(default_factory=dict)
    builders: Mapping[str, Builder] = field(default_factory=dict)

    def service(self, name: str) -> ServiceRecipe:
        found = self.services.get(name)
        if found is None:
            raise LaunchwrightError(
                "gpu-image.service.unknown",
                f"no service '{name}' in images.toml",
                context={"service": name, "known": sorted(self.services)},
            )
        return found

    def target(self, name: str) -> ImageTarget:
        found = self.targets.get(name)
        if found is None:
            raise LaunchwrightError(
                "gpu-image.target.unknown",
                f"no target '{name}' in images.toml",
                context={"target": name, "known": sorted(self.targets)},
            )
        return found


def target_variant(recipes: Recipes, name: str, variant: str | None) -> str | None:
    """``variant`` when the target ``name`` has it, and None for a target without variants.

    Raise ``gpu-image.target.variant`` when the target has variants and ``variant`` names none
    of them, or when the target has no variants and ``variant`` names one.
    """
    known = sorted(recipes.target(name).variants)
    if variant is None and not known:
        return None
    if variant in known:
        return variant
    if known:
        asked = f"has no variant '{variant}'" if variant else "needs a variant"
        message = f"target {name} {asked}: {', '.join(known)}"
    else:
        message = f"target {name} has no variants, so no variant '{variant}'"
    raise LaunchwrightError(
        "gpu-image.target.variant",
        message,
        context={"target": name, "variant": variant, "known": known},
    )


def relative_path(value: str) -> str:
    """A relative POSIX path without ``..``. Raise ``ValueError`` otherwise."""
    path = PurePosixPath(value)
    if not value or path.is_absolute() or ".." in path.parts or "\\" in value:
        raise ValueError(f"'{value}' must be a relative path without '..'")
    return path.as_posix()


def _invalid(file: Path | str, problems: list[str]) -> LaunchwrightError:
    return LaunchwrightError(
        "gpu-image.recipe.invalid",
        f"{file}: {'; '.join(problems)}",
        context={"file": str(file), "problems": problems},
    )


def _read_toml(path: Path) -> dict[str, Any]:
    try:
        return tomllib.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, tomllib.TOMLDecodeError) as error:
        raise _invalid(path, [f"cannot read: {error}"]) from error


def _model[M: BaseModel](model: type[M], data: Mapping[str, Any], file: Path | str) -> M:
    try:
        return model.model_validate(dict(data))
    except ValidationError as error:
        problems = [
            f"{'.'.join(str(p) for p in item['loc']) or 'file'}: {item['msg']}"
            for item in error.errors(include_input=False, include_url=False)
        ]
        raise _invalid(file, problems) from error


def builtin_bases() -> dict[str, BaseRecipe]:
    """The base lines that ship with the module: ``cu128`` and ``cu130``."""
    folder = resources.files("launchwright.gpu_image.services").joinpath("bases")
    found: dict[str, BaseRecipe] = {}
    for item in sorted(folder.iterdir(), key=lambda entry: entry.name):
        if item.name.endswith(".toml"):
            data = tomllib.loads(item.read_text(encoding="utf-8"))
            recipe = _model(BaseRecipe, data, f"builtin bases/{item.name}")
            found[recipe.name] = recipe
    return found


def lock_problems(text: str) -> list[str]:
    """Each line of a family lock that is not an exact pin or an allowed pip option."""
    problems: list[str] = []
    for number, raw in enumerate(text.splitlines(), start=1):
        line = raw.split(" #", 1)[0].strip().rstrip("\\").strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("-"):
            option = re.split(r"[ =]", line, maxsplit=1)[0]
            if option not in LOCK_OPTIONS:
                problems.append(f"line {number}: option {option} is not allowed in a lock")
            continue
        requirement = line.split(";", 1)[0].split(" --hash", 1)[0].strip()
        if "==" not in requirement and " @ " not in requirement:
            problems.append(f"line {number}: '{requirement}' is not an exact pin (use ==)")
    return problems


def _beside(project: Path, recipe: Path, value: str, key: str) -> Path:
    """A file named relative to a recipe file. It must sit in the project."""
    try:
        rel = relative_path(value)
    except ValueError as error:
        raise _invalid(recipe, [f"{key}: {error}"]) from error
    found = (recipe.parent / rel).resolve()
    if not found.is_relative_to(project) or not found.is_file():
        raise _invalid(recipe, [f"{key}: no file {rel} beside the recipe"])
    return found


def _check_files(project: Path, recipe: Path, files: Sequence[str]) -> None:
    missing = [p for p in files if not (project / p).exists() and not (project / p).is_symlink()]
    if missing:
        raise _invalid(recipe, [f"files: no path {path} in the project" for path in missing])


def _load_family(project: Path, path: Path) -> Family:
    family = _model(FamilyRecipe, _read_toml(path), path)
    if family.name is not None and family.name != path.stem:
        raise _invalid(path, [f"name '{family.name}' differs from the file name"])
    if not re.match(NAME, path.stem):
        raise _invalid(path, ["the file name is not a family name"])
    _check_files(project, path, family.files)
    script = None
    if family.script is not None:
        script = _beside(project, path, family.script, "script").relative_to(project).as_posix()
    if family.lock is None:
        return Family(path.stem, family, None, None, script)
    lock_file = _beside(project, path, family.lock, "lock")
    lock_data = lock_file.read_bytes()
    unpinned = lock_problems(lock_data.decode("utf-8", "replace"))
    if unpinned:
        raise LaunchwrightError(
            "gpu-image.family.unpinned",
            f"{lock_file}: {'; '.join(unpinned)}",
            context={"file": str(lock_file), "problems": unpinned},
        )
    lock_path = lock_file.relative_to(project).as_posix()
    return Family(path.stem, family, lock_path, lock_data, script)


def _load_builder(project: Path, path: Path) -> Builder:
    builder = _model(BuilderRecipe, _read_toml(path), path)
    if builder.name is not None and builder.name != path.stem:
        raise _invalid(path, [f"name '{builder.name}' differs from the file name"])
    if not re.match(NAME, path.stem):
        raise _invalid(path, ["the file name is not a builder name"])
    _check_files(project, path, builder.files)
    script = _beside(project, path, builder.script, "script")
    return Builder(path.stem, builder, script.relative_to(project).as_posix())


def _load_images(images: Path) -> tuple[dict[str, ImageTarget], dict[str, ServiceRecipe]]:
    targets: dict[str, ImageTarget] = {}
    services: dict[str, ServiceRecipe] = {}
    if not images.is_file():
        return targets, services
    data = _read_toml(images)
    unknown = sorted(set(data) - {"target", "service"})
    if unknown:
        raise _invalid(images, [f"unknown table {name}" for name in unknown])
    for name, table in sorted(dict(data.get("target", {})).items()):
        if not re.match(NAME, name):
            raise _invalid(images, [f"target '{name}' is not a target name"])
        if not isinstance(table, dict):
            raise _invalid(images, [f"target.{name} must be a table"])
        targets[name] = _model(ImageTarget, table, f"{images} target.{name}")
    for name, table in sorted(dict(data.get("service", {})).items()):
        if not SERVICE.match(name):
            raise _invalid(images, [f"service '{name}' is not a service name"])
        if not isinstance(table, dict):
            raise _invalid(images, [f"service.{name} must be a table"])
        services[name] = _model(ServiceRecipe, table, f"{images} service.{name}")
    return targets, services


def _target_problems(
    targets: Mapping[str, ImageTarget],
    bases: Mapping[str, BaseRecipe],
    families: Mapping[str, Family],
) -> list[str]:
    problems: list[str] = []
    for name, target in targets.items():
        if target.base not in bases:
            problems.append(f"target.{name}: no base line '{target.base}'")
        for family_name in target.families:
            family_found = families.get(family_name)
            if family_found is None:
                problems.append(f"target.{name}: no family '{family_name}'")
            elif family_found.recipe.base not in (None, target.base):
                problems.append(
                    f"target.{name}: family '{family_name}' needs base '{family_found.recipe.base}'"
                )
    return problems


def load_recipes(root: str | Path, folder: str | Path = "gpu") -> Recipes:
    """Read the recipes of a project. ``folder`` is relative to ``root``.

    Raise ``gpu-image.recipe.invalid`` with every problem of a file.
    """
    project = Path(root).resolve()
    base_dir = project / folder
    bases = builtin_bases()
    for path in sorted((base_dir / "bases").glob("*.toml")):
        recipe = _model(BaseRecipe, _read_toml(path), path)
        if recipe.name != path.stem:
            raise _invalid(path, [f"name '{recipe.name}' differs from the file name"])
        bases[recipe.name] = recipe
    builders = {
        path.stem: _load_builder(project, path)
        for path in sorted((base_dir / "builders").glob("*.toml"))
    }
    families: dict[str, Family] = {}
    for path in sorted((base_dir / "families").glob("*.toml")):
        families[path.stem] = family = _load_family(project, path)
        unknown = [name for name in family.recipe.uses if name not in builders]
        if unknown:
            raise _invalid(path, [f"uses: no builder '{name}'" for name in unknown])
    images = base_dir / "images.toml"
    targets, services = _load_images(images)
    problems = _target_problems(targets, bases, families)
    if problems:
        raise _invalid(images, problems)
    return Recipes(project, bases, families, targets, services, builders)


def _copy(source: str, target: str, *, stage: str | None = None) -> str:
    origin = f"--from={stage} " if stage else ""
    return f"COPY {origin}{json.dumps([source, target])}"


def render_base(base: BaseRecipe, apt: Sequence[str] = ()) -> list[str]:
    """The ``system`` stage of a base line: Python, apt packages, the torch trio and the check."""
    lines = [f"FROM {base.image} AS system", *apt_run(sorted(set(base.apt) | set(apt)))]
    pins = base.torch
    lines.append(
        f"RUN pip install --no-cache-dir --index-url {base.index} "
        f"torch=={pins.torch} torchvision=={pins.torchvision} torchaudio=={pins.torchaudio}"
    )
    # Each CUDA library of the torch wheels goes on the loader path, so a library that opens
    # libcublas by bare name finds it.
    lines.append(
        f"RUN printf '%s\\n' /usr/local/lib/python{base.python}/site-packages/nvidia/*/lib "
        "> /etc/ld.so.conf.d/torch-nvidia.conf \\\n && ldconfig"
    )
    lines.append(f"RUN {base.check.command}")
    return lines


def _lock_family(family: Family) -> list[str]:
    venv = f"{SVC}/{family.name}"
    lock = f"/build/families/{family.name}.txt"
    if family.lock_path is None:
        raise ValueError(f"family {family.name} has no lock")
    return [
        f"FROM system AS fam-{family.name}",
        _copy(family.lock_path, lock),
        f"RUN python -m venv --system-site-packages {venv} \\\n"
        f" && {venv}/bin/pip install --no-cache-dir -r {lock} \\\n"
        f" && {venv}/bin/python -c {shlex.quote(family.recipe.check)}",
    ]


def _family_stage(recipes: Recipes, family: Family) -> list[str]:
    if family.script_path is None:
        return _lock_family(family)
    used = [recipes.builders[name] for name in family.recipe.uses]
    return render_script_family(family, f"{SVC}/{family.name}", used)


def used_builders(recipes: Recipes, name: str) -> list[Builder]:
    """The builders that the families of a target use, sorted by name."""
    names = {b for f in recipes.target(name).families for b in recipes.families[f].recipe.uses}
    return [recipes.builders[builder] for builder in sorted(names)]


def _env_value(value: str) -> str:
    """A double-quoted ``ENV`` value. ``$`` is escaped, so Docker expands no variable."""
    return json.dumps(value).replace("$", "\\$")


def render_deps(
    recipes: Recipes,
    name: str,
    *,
    base_hash: str = PLACEHOLDER,
    weights_file: str = WEIGHTS_PLACEHOLDER,
) -> str:
    """The stages up to ``deps`` (the ``base-<B>`` image) of one target.

    ``weights_file`` is the build context path of the weights lock without its ``meta``. Only a
    target with ``weightsLock`` reads it.
    """
    target = recipes.target(name)
    base = recipes.bases[target.base]
    families = [recipes.families[family] for family in target.families]
    apt = set(target.apt)
    for family in families:
        apt |= set(family.recipe.apt)
    blocks = [render_builder(builder) for builder in used_builders(recipes, name)]
    system = render_base(base, sorted(apt))
    if any(family.script_path is not None for family in families):
        system += render_family_shell(base)
    blocks.append(system)
    blocks += [_family_stage(recipes, family) for family in families]
    deps = ["FROM system AS deps"]
    deps += [_copy(f"{SVC}/{f.name}", f"{SVC}/{f.name}", stage=f"fam-{f.name}") for f in families]
    image_file = json.dumps({"base": base_hash, "target": name}, sort_keys=True)
    deps.append(
        f"RUN mkdir -p {RELEASES} \\\n && printf '%s\\n' {shlex.quote(image_file)} > {IMAGE_FILE}"
    )
    for entry in target.copy_from:
        deps += [_copy(path, path, stage=entry.image) for path in entry.paths]
    if target.weights_lock:
        deps.append(_copy(weights_file, WEIGHTS_FILE))
    if target.pythonpath:
        paths = ":".join(f"{CURRENT}/{relative_path(p)}" for p in target.pythonpath)
        deps.append(f"ENV PYTHONPATH={paths}")
    deps += [f"ENV {key}={_env_value(value)}" for key, value in target.env.items()]
    label = f'LABEL dev.launchwright.target="{name}" dev.launchwright.base="{base_hash}"'
    if not target.variants:
        # The variants of a target share this stage, so their trust label sits in ``image``.
        label += f' dev.launchwright.trusted="{str(target.trusted).lower()}"'
    deps.append(label)
    if target.entrypoint:
        deps.append(f"ENTRYPOINT {json.dumps(target.entrypoint)}")
    blocks.append(deps)
    return "\n\n".join("\n".join(block) for block in blocks) + "\n"


def _check_lines(name: str, target: ImageTarget) -> list[str]:
    """One ``RUN`` per family: its interpreter runs the target check with the code of the image.

    ``-B`` keeps the interpreter from writing bytecode into the release folder.
    """
    if target.check is None:
        return []
    check = shlex.quote(target.check)
    return [
        f"RUN {SVC}/{family}/bin/python -B -c {check} \\\n"
        f" || {{ echo 'target {name}: family {family} fails the check' >&2; exit 1; }}"
        for family in target.families
    ]


def render_dockerfile(
    recipes: Recipes,
    name: str,
    code_paths: Sequence[str],
    *,
    base_hash: str,
    code_hash: str,
    weights_file: str = WEIGHTS_PLACEHOLDER,
    variant: str | None = None,
) -> str:
    """The Dockerfile of one target. ``--target deps`` builds ``base-<B>``, ``image`` the rest.

    A target with variants needs ``variant``. Each variant renders the same stages up to ``deps``.
    """
    target = recipes.target(name)
    variant = target_variant(recipes, name, variant)
    trusted = target.is_trusted(variant)
    release = f"{RELEASES}/{code_hash}"
    code = ["FROM system AS code"]
    code += [_copy(path, f"{release}/{relative_path(path)}") for path in code_paths]
    if not trusted:
        # An untrusted host gets bytecode only. The sources stay in this stage, which no
        # image keeps.
        code.append(
            f"RUN python -m compileall -b -q {release} \\\n"
            f" && find {release} -name '*.py' -delete \\\n"
            f" && find {release} -name '__pycache__' -prune -exec rm -rf {{}} +"
        )
    # image.json of an img-<B>-<C> image adds the code half and the release id of the build.
    fields = f'"base":"{base_hash}","code":"{code_hash}","release":"%s","target":"{name}"'
    labels = f'LABEL dev.launchwright.code="{code_hash}"'
    if variant is not None:
        labels += f' dev.launchwright.trusted="{str(trusted).lower()}"'
    image = [
        "FROM deps AS image",
        _copy(release, release, stage="code"),
        f"RUN ln -sfn releases/{code_hash} {CURRENT}",
        f"ARG {RELEASE_ARG}={DEV_RELEASE}",
        f"RUN printf '{{{fields}}}\\n' \"${RELEASE_ARG}\" > {IMAGE_FILE}",
        *_check_lines(name, target),
        labels,
    ]
    of_variant = f", variant {variant}" if variant is not None else ""
    header = (
        "# syntax=docker/dockerfile:1\n"
        f"# Generated by launchwright-gpu-image for target {name}{of_variant}. Do not edit.\n"
        f"# Stage deps is base-{base_hash}. Stage image is img-{base_hash}-{code_hash}.\n\n"
    )
    deps = render_deps(recipes, name, base_hash=base_hash, weights_file=weights_file)
    return header + deps + "\n" + "\n".join(code) + "\n\n" + "\n".join(image) + "\n"
