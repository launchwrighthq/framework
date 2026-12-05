"""A project folder with a ``lab/`` experiment, and an llm manager on one fake chat driver."""

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from launchwright.llm import DriverFactories, FakeChatDriver, LlmManager

COMMIT = "abc12345"


def write_files(root: Path, files: Mapping[str, str | object]) -> None:
    """Writes each file by its path under ``root``. A value that is not text is written as JSON."""
    for rel, value in files.items():
        path = root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value if isinstance(value, str) else json.dumps(value), encoding="utf-8")


def make_meta(**overrides: Any) -> dict[str, Any]:
    return {
        "title": "Support reply",
        "type": "model",
        "status": "open",
        "question": "Which model answers best?",
        "variants": [{"id": "a", "name": "A"}],
        "scorer": "exact",
        **overrides,
    }


def model_project(
    root: Path,
    cases: list[dict[str, Any]],
    variants: list[dict[str, Any]],
    **files: str | object,
) -> Path:
    """``lab/reply`` with ``cases.jsonl``, ``variants.json`` and a meta of the same variants."""
    meta = make_meta(variants=[{"id": v["id"], "name": v["id"]} for v in variants])
    write_files(
        root,
        {
            "lab/reply/meta.json": files.pop("meta", meta),
            "lab/reply/cases.jsonl": "".join(json.dumps(c) + "\n" for c in cases),
            "lab/reply/variants.json": variants,
            **{f"lab/reply/{name.replace('_', '.')}": body for name, body in files.items()},
        },
    )
    return root


def fake_manager(driver: FakeChatDriver, profiles: Mapping[str, Any]) -> LlmManager:
    """A manager whose drivers ``fake`` and ``remote`` both answer through ``driver``.
    ``remote`` stands for a provider outside the machine."""
    manager = LlmManager({"profiles": dict(profiles)})
    factories = DriverFactories(chat=lambda _p: driver)
    return manager.extend("fake", factories).extend("remote", factories)
