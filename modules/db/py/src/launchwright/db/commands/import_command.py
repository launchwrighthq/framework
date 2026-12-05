"""Print the schema of a SQLAlchemy ``MetaData`` as JSON for ``lw db import``.

    python -m launchwright.db.commands.import_command <module>:<attribute>

``<attribute>`` names a ``MetaData``, or an object with a ``metadata`` attribute such as a
declarative base. A dotted attribute, such as ``Base.metadata``, also works. The module must be
importable in the Python environment of the app. Exit code 0 prints the JSON on stdout. Exit
code 2 prints the error code and message on stderr.
"""

from __future__ import annotations

import argparse
import importlib
import json
import sys
from collections.abc import Sequence

import sqlalchemy as sa
from launchwright.db.services.importer import describe_metadata
from launchwright.kernel import LaunchwrightError


def _bad_target(target: str, reason: str) -> LaunchwrightError:
    return LaunchwrightError(
        "db.import.target",
        f'Cannot load the metadata "{target}": {reason}. Give <module>:<attribute>.',
        context={"target": target},
    )


def load_metadata(target: str) -> sa.MetaData:
    """Import ``<module>:<attribute>`` and return its ``MetaData``."""
    module_name, _, attribute = target.partition(":")
    if not module_name or not attribute:
        raise _bad_target(target, "the colon is missing")
    try:
        found: object = importlib.import_module(module_name)
    except ImportError as error:
        raise _bad_target(target, f"the import failed ({error})") from error
    for part in attribute.split("."):
        if not hasattr(found, part):
            raise _bad_target(target, f"{part} is not an attribute")
        found = getattr(found, part)
    metadata = getattr(found, "metadata", found)
    if not isinstance(metadata, sa.MetaData):
        raise _bad_target(target, f"{type(found).__name__} is not a MetaData")
    return metadata


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m launchwright.db.commands.import_command")
    parser.add_argument("target", help="<module>:<attribute> of a SQLAlchemy MetaData")
    args = parser.parse_args(argv)
    try:
        described = describe_metadata(load_metadata(args.target))
    except LaunchwrightError as error:
        print(f"{error.code}: {error.message}", file=sys.stderr)
        return 2
    sys.stdout.write(json.dumps(described, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
