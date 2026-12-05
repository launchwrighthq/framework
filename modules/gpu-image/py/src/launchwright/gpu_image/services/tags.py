"""Content-hash tags in two halves.

    B = sha256 of the base manifest, first 12 hex digits: the rendered ``deps`` stages of the
        target, the sha256 of each family lock, script and file, and of each builder stage that a
        family uses with its script and files. A target with ``weightsLock`` adds the digest of
        each set of the weights lock, and no ``meta``.
    C = sha256 of the code manifest, first 12 hex digits: one line per file of the code tree.

``base-<B>`` names the image without the code. ``img-<B>-<C>`` names the image with it. A code
edit moves C only, so a host on ``base-<B>`` can take the new code as an overlay. 12 hex digits
are 48 bits: one collision in about 140 million over 2000 images of one repository.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from launchwright.gpu_image.drivers.docker.contract import assert_repository
from launchwright.kernel import LaunchwrightError
from launchwright.weights import WeightSet, WeightsLock

from .recipes import Recipes, render_deps, target_variant, used_builders
from .scripts import render_builder
from .tree import TreeEntry, code_tree

#: Bump when the meaning of a manifest line changes.
TAG_VERSION = 1
HEX = 12
BASE_TAG = re.compile(r"^base-([0-9a-f]{12})$")
IMAGE_TAG = re.compile(r"^img-([0-9a-f]{12})-([0-9a-f]{12})$")
HASH = re.compile(r"^[0-9a-f]{12}$")


def digest(lines: Sequence[str]) -> str:
    """The first 12 hex digits of the sha256 of the lines, one per line."""
    text = "".join(f"{line}\n" for line in lines)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:HEX]


def weights_manifest(sets: Sequence[WeightSet]) -> list[str]:
    """One line per weight set with its digest, sorted by name. A ``meta`` edit moves no line."""
    ordered = sorted(sets, key=lambda item: item.name)
    return [f"weights {TAG_VERSION}", *(f"set {s.digest} {s.name}" for s in ordered)]


def _weights_line(target: str, weights: WeightsLock | None) -> str:
    if weights is None:
        raise LaunchwrightError(
            "gpu-image.target.weights",
            f"target {target} sets weightsLock, and its tags need the weights lock",
            context={"target": target},
        )
    text = "".join(f"{line}\n" for line in weights_manifest(list(weights.sets.values())))
    return f"weights {hashlib.sha256(text.encode('utf-8')).hexdigest()}"


def base_manifest(
    recipes: Recipes, target: str, weights: WeightsLock | None = None
) -> list[str]:
    """The lines that B covers: what the ``deps`` stages are built from.

    ``weights`` is the weights lock of the project. Only a target with ``weightsLock`` reads it,
    and raises ``gpu-image.target.weights`` without it.
    """
    rendered = render_deps(recipes, target)
    lines = [
        f"tag {TAG_VERSION}",
        f"target {target}",
        f"deps {hashlib.sha256(rendered.encode('utf-8')).hexdigest()}",
    ]
    root = Path(recipes.root)
    for name in sorted(recipes.target(target).families):
        family = recipes.families[name]
        if family.lock_path is not None and family.lock_bytes is not None:
            lines.append(f"lock {hashlib.sha256(family.lock_bytes).hexdigest()} {family.lock_path}")
        if family.script_path is not None:
            lines += _input_lines(root, family.script_path, family.recipe.files)
    for builder in used_builders(recipes, target):
        stage = "\n".join(render_builder(builder)).encode("utf-8")
        lines.append(f"builder {hashlib.sha256(stage).hexdigest()} {builder.name}")
        lines += _input_lines(root, builder.script_path, builder.recipe.files)
    if recipes.target(target).weights_lock:
        lines.append(_weights_line(target, weights))
    return lines


def _input_lines(root: Path, script: str, files: Sequence[str]) -> list[str]:
    """The ``script`` line and one line per file or symlink of ``files``, as the code half has."""
    [entry] = code_tree(root, [script])
    lines = [f"script {entry.sha256} {entry.path}"]
    if files:
        lines += [item.line() for item in code_tree(root, files)]
    return lines


def code_manifest(entries: Sequence[TreeEntry]) -> list[str]:
    """The lines that C covers: one per file or symlink of the code tree."""
    return [f"code {TAG_VERSION}", *(entry.line() for entry in entries)]


@dataclass(frozen=True)
class ImageTags:
    """The tags of one target for one tree."""

    target: str
    repository: str
    base: str
    code: str
    #: The variant of a target with variants: ``trusted`` or ``untrusted``.
    variant: str | None = None

    @property
    def base_tag(self) -> str:
        return f"base-{self.base}"

    @property
    def image_tag(self) -> str:
        return f"img-{self.base}-{self.code}"

    @property
    def base_ref(self) -> str:
        return f"{self.repository}:{self.base_tag}"

    @property
    def image_ref(self) -> str:
        return f"{self.repository}:{self.image_tag}"


def target_repository(
    recipes: Recipes, target: str, repository: str, variant: str | None = None
) -> str:
    """The repository of a target: that of ``variant`` for a target with variants, else its own
    ``repository``, else ``<repository>-<target>``. Raise ``gpu-image.target.variant`` when the
    target and ``variant`` do not fit."""
    found = recipes.target(target)
    named = target_variant(recipes, target, variant)
    if named is not None:
        return assert_repository(found.variants[named])  # type: ignore[index]
    return assert_repository(found.repository if found.repository else f"{repository}-{target}")


def image_tags(
    recipes: Recipes,
    target: str,
    code_paths: Sequence[str],
    repository: str,
    *,
    entries: Sequence[TreeEntry] | None = None,
    weights: WeightsLock | None = None,
    variant: str | None = None,
) -> ImageTags:
    """The tags of ``target`` for the code tree under ``recipes.root``.

    A target with variants needs ``variant``, and a target with ``weightsLock`` needs ``weights``.
    Both variants of a target have the same ``base`` and ``code``.
    """
    tree = list(entries) if entries is not None else code_tree(Path(recipes.root), code_paths)
    return ImageTags(
        target=target,
        repository=target_repository(recipes, target, repository, variant),
        base=digest(base_manifest(recipes, target, weights)),
        code=digest(code_manifest(tree)),
        variant=target_variant(recipes, target, variant),
    )
