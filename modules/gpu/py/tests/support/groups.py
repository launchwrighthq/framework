"""A neutral plan with groups, cards and defaults, and offers for it."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from launchwright.gpu.fleet.drivers.gpu_provider.contract import Offer

IMAGE = "ghcr.io/example/gpu@sha256:" + "c" * 64

PLAN: Mapping[str, Any] = {
    "defaults": {"suppliers": ["vast", "runpod"], "idle-seconds": 300, "image": IMAGE},
    "cards": {
        "small": {
            "vram-gb": 24,
            "max-price-minor": 60,
            "names": {"vast": ["RTX 4090"], "runpod": ["NVIDIA GeForce RTX 4090"]},
        },
        "half": {
            "vram-gb": 40,
            "max-price-minor": 90,
            "names": {"vast": ["A100 PCIE"]},
        },
        "large": {
            "vram-gb": 80,
            "max-price-minor": 160,
            "names": {"vast": ["A100 SXM4", "A100 PCIE"], "runpod": ["NVIDIA A100 80GB PCIe"]},
        },
    },
    "card-sets": {"any": ["small", "large"]},
    "groups": {
        "chat": {"cards": ["any"]},
        "video": {"cards": ["large"], "daily": {"USD": 5000}, "max-gpus": 4},
    },
    "pools": {
        "chat": {"group": "chat", "services": ["text.chat"], "max": 2},
        "video-long": {"group": "video", "services": ["video.long"], "gpus": 2, "max": 2},
    },
}


def groups_plan(**tables: Mapping[str, Any]) -> dict[str, Any]:
    """The plan as data. Each table merges into the one of the same name, entry by entry."""
    out = {key: dict(table) for key, table in PLAN.items()}
    for name, table in tables.items():
        key = name.replace("_", "-")
        entries = out.setdefault(key, {})
        for entry, value in table.items():
            old = entries.get(entry)
            if isinstance(value, Mapping) and isinstance(old, Mapping):
                value = {**old, **value}
            entries[entry] = value
    return out


def offer(supplier: str, name: str, price: int, vram_gb: float | None = None) -> Offer:
    return Offer(supplier, f"{supplier}-1", price, "USD", gpu_name=name, vram_gb=vram_gb)
