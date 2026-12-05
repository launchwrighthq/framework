"""Fixture: an import of a required module and a planted import outside requires."""

from launchwright.plant_base import __name__ as base_name
from launchwright.plant_spare import __name__ as spare_name

__all__ = ["base_name", "spare_name"]
