"""The service version ``<contract>-<weights12>-<code12>``.

``weights12`` is 12 hex of the sha256 of one line per weight set that the service names, with the
digest of the set. ``code12`` is 12 hex of the code manifest of the service paths, the line
format of the ``C`` half. A product stores the version with each output.
"""

from __future__ import annotations

from collections.abc import Sequence

from launchwright.kernel import LaunchwrightError
from launchwright.weights import WeightSet, WeightsLock

from .recipes import Recipes
from .tags import TAG_VERSION, code_manifest, digest
from .tree import code_tree


def weights_manifest(sets: Sequence[WeightSet]) -> list[str]:
    """The lines that ``weights12`` covers: one per weight set, sorted by name."""
    ordered = sorted(sets, key=lambda item: item.name)
    return [f"weights {TAG_VERSION}", *(f"set {s.digest} {s.name}" for s in ordered)]


def service_version(recipes: Recipes, service: str, lock: WeightsLock | None) -> str:
    """The version of ``service`` for the tree under ``recipes.root`` and the weights of ``lock``.

    Raise ``gpu-image.service.weights`` when the service names weight sets and there is no lock.
    """
    recipe = recipes.service(service)
    if recipe.weights and lock is None:
        raise LaunchwrightError(
            "gpu-image.service.weights",
            f"service {service} names weight sets and there is no weights.lock",
            context={"service": service, "weights": recipe.weights},
        )
    sets = [lock.get(name) for name in recipe.weights] if lock is not None else []
    code = digest(code_manifest(code_tree(recipes.root, recipe.paths)))
    return f"{recipe.contract}-{digest(weights_manifest(sets))}-{code}"
