"""The trainer stubs of the lora tests: ai-toolkit and musubi-tuner drivers on stub scripts."""

import json
import sys
from pathlib import Path
from typing import Any

from launchwright.lora import (
    AiToolkitTrainer,
    MusubiTunerTrainer,
)

#: The stub scripts of ai-toolkit and musubi-tuner.
BIN = Path(__file__).resolve().parent / "bin"


def stub_command(stub: str, *mode: str) -> list[str]:
    """The command of a trainer stub: ``python <stub>``, with ``--lw-mode`` when a mode is given."""
    flags = ["--lw-mode", *mode] if mode else []
    return [sys.executable, str(BIN / stub), *flags]


def toolkit(*mode: str, **config: Any) -> AiToolkitTrainer:
    return AiToolkitTrainer({"command": stub_command("ai-toolkit", *mode), **config})


def musubi(*mode: str, **config: Any) -> MusubiTunerTrainer:
    return MusubiTunerTrainer({"command": stub_command("musubi-tuner", *mode), **config})


def calls(path: Path) -> list[list[str]]:
    return [json.loads(line) for line in path.read_text().splitlines()]
