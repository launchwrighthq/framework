"""The fleet plan with the image, base and code of the ``gpu-image`` recipes.

``lw-gpu build`` tags an image ``img-<base>-<code>`` in the repository of its target.
``plan_with_images`` writes the same repository and halves into each pool, so the fleet rents
what the build pushed and the plan file names no hash.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import TYPE_CHECKING, Any

from .plan import FleetPlan, Pool

if TYPE_CHECKING:
    from launchwright.gpu_image import GpuImages, Recipes


def plan_with_images(
    plan: FleetPlan, images: GpuImages, *, targets: Mapping[str, str] | None = None
) -> FleetPlan:
    """A copy of ``plan`` whose pools name the repository, the base and the code of their target.

    ``targets`` maps a pool name to a target name; a pool outside it takes the target of its own
    name. A pool with no such target stays as it is. The halves are those of the code tree as it
    is now, so call this where the tree is the one that ``lw-gpu build`` tagged."""
    names = targets or {}
    recipes = images.recipes()
    pools = {
        name: _with_target(pool, images, recipes, names.get(name, name))
        for name, pool in plan.pools.items()
    }
    return plan.model_copy(update={"pools": pools})


def _with_target(pool: Pool, images: GpuImages, recipes: Recipes, target: str) -> Pool:
    if target not in recipes.targets:
        return pool
    variants = images.variants(target, recipes)
    if not variants:
        tags = images.tags(target, recipes)
        return _updated(pool, image=tags.repository, base=tags.base, code=tags.code)
    # Both variants share the stages that the base covers and the code tree, so one pair of
    # halves serves both, and the untrusted table names only its repository.
    by_name = {name: images.tags(target, recipes, variant=name) for name in variants}
    update: dict[str, Any] = {}
    if "trusted" in by_name:
        update["image"] = by_name["trusted"].repository
    if "untrusted" in by_name:
        update["untrusted"] = {"image": by_name["untrusted"].repository}
    first = by_name[variants[0]]
    return _updated(pool, base=first.base, code=first.code, **update)


def _updated(pool: Pool, **update: Any) -> Pool:
    return Pool.model_validate({**pool.model_dump(exclude_unset=True), **update})
