"""Fixture: a submodule imports what its own requires lists."""

from launchwright.plant_other import __name__ as other_name

__all__ = ["other_name"]
