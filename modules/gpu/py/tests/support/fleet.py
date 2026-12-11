"""Builders for the fleet tests: a clock, a plan and a fleet on the memory store."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from launchwright.gpu.budget import Budget
from launchwright.gpu.cost import CostMeter
from launchwright.gpu.fleet import Fleet, GpuFleetManager, HostJoin
from launchwright.gpu.placement import FleetPlan, QuarantineRules, parse_plan
from launchwright.gpu.services.store import MemoryFleetStore
from launchwright.gpu.settings import FleetSettings

IMAGE = "ghcr.io/example/gpu@sha256:" + "b" * 64
BROKER = "https://broker.example.test"


class Clock:
    def __init__(self, start: datetime | None = None) -> None:
        self.now = start or datetime(2026, 11, 11, 8, 0, tzinfo=UTC)

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **delta: float) -> datetime:
        self.now += timedelta(**delta)
        return self.now


def plan(
    suppliers: tuple[str, ...] = ("fake",),
    *,
    env: dict[str, str] | None = None,
    pool: dict[str, Any] | None = None,
    models: dict[str, dict[str, Any]] | None = None,
) -> FleetPlan:
    return parse_plan(
        {
            "shapes": {
                "a100": {
                    "vram-gb": 80,
                    "gpu-names": ["NVIDIA A100 80GB PCIe"],
                    "max-price-minor": 250,
                    "suppliers": list(suppliers),
                    "image": IMAGE,
                }
            },
            "pools": {
                "speech": {
                    "shape": "a100",
                    "services": ["speech.transcribe"],
                    "max": 3,
                    "rent-after-seconds": 30,
                    "idle-seconds": 600,
                    "env": env or {},
                    **(pool or {}),
                }
            },
            "models": models or {},
        }
    )


def fleet(
    fleet_plan: FleetPlan,
    clock: Clock,
    *,
    drivers: dict[str, dict[str, Any]] | None = None,
    daily: dict[str, int] | None = None,
    fleet_settings: dict[str, Any] | None = None,
    quarantine: QuarantineRules | None = None,
    join: HostJoin | None = None,
) -> Fleet:
    settings = FleetSettings.model_validate(
        {
            "default": "fake",
            "drivers": drivers or {"fake": {}},
            "brokerUrl": BROKER,
            **(fleet_settings or {}),
        }
    )
    store = MemoryFleetStore()
    meter = CostMeter(store, clock)
    budget = Budget(meter, daily or {}, clock)
    return Fleet(
        GpuFleetManager(settings),
        store,
        fleet_plan,
        settings,
        meter=meter,
        budget=budget,
        clock=clock,
        quarantine=quarantine,
        join=join,
    )
