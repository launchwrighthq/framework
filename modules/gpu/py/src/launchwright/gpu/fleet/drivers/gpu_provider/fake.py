"""The ``fake`` GPU provider: machines in memory, for tests and local runs."""

from __future__ import annotations

import builtins
import itertools
from collections.abc import Mapping
from dataclasses import dataclass, replace
from typing import Any, Literal

from launchwright.kernel import BaseDriver
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ....services.errors import NO_OFFER, gpu_error
from .contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    REGISTRY_AUTH,
    SELF_DESTROY,
    EnvPolicy,
    Machine,
    MachineState,
    Offer,
    Quote,
    RegistryAuth,
    Shape,
    quote_of,
    under_cap,
)


class FakeOffer(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    price_minor: int = Field(ge=0)
    gpu_name: str = "FAKE GPU"
    vram_gb: int = 80
    currency: str = "USD"
    #: The physical machine and its owner. Two offers with one ``machine`` are one machine.
    machine: str | None = None
    owner: str | None = None


class FakeConfig(BaseModel):
    """``policy`` is the env policy. ``offers`` are the machines for rent, for every shape.
    ``offers_error``: each ``offers`` call raises an error with this code.
    ``create_error``: each ``create`` call raises an error with this code, with
    ``create_status`` and ``create_uncertain`` in its context."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    policy: Literal["trusted", "untrusted"] = "trusted"
    offers: list[FakeOffer] = Field(
        default_factory=lambda: [FakeOffer(price_minor=90), FakeOffer(price_minor=150)]
    )
    offers_error: str | None = Field(default=None, pattern=r"^gpu\.provider\.[a-z_]+$")
    create_error: str | None = Field(default=None, pattern=r"^gpu\.provider\.[a-z_]+$")
    create_status: int | None = None
    create_uncertain: bool = False


@dataclass
class FakeMachine:
    machine: Machine
    shape: str
    image: str
    env: dict[str, str]
    public_key: str | None


class FakeGpuProvider(BaseDriver):
    """Machines in memory. ``machines`` maps an id to its ``FakeMachine``, for tests to read.

    ``destroyed`` lists every id that ``destroy`` ended, in order. ``creates`` counts the
    ``create`` calls, failed ones too.
    """

    def __init__(self, cfg: Mapping[str, Any] | None = None) -> None:
        super().__init__("fake", GPU_PROVIDER_SPEC_VERSION, [LOGS, REGISTRY_AUTH, SELF_DESTROY])
        self.config = FakeConfig.model_validate(dict(cfg or {}))
        self.machines: dict[str, FakeMachine] = {}
        self.destroyed: list[str] = []
        self.registry_calls = 0
        self.creates = 0
        self._ids = itertools.count(1)

    def env_policy(self) -> EnvPolicy:
        return self.config.policy

    def key_check(self) -> None:
        return None

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        if self.config.offers_error is not None:
            raise gpu_error(
                self.config.offers_error, "fake offers failed on purpose", provider=self.name
            )
        found = [
            Offer(
                self.name,
                f"fake-offer-{i}",
                o.price_minor,
                o.currency,
                o.gpu_name,
                machine=o.machine,
                owner=o.owner,
            )
            for i, o in enumerate(self.config.offers)
            if o.vram_gb >= shape.vram_gb
        ]
        return under_cap(found, shape)

    def quote(self, shape: Shape) -> Quote | None:
        return quote_of(self.name, shape, self.offers(shape))

    def create(
        self,
        shape: Shape,
        image: str,
        env: Mapping[str, str],
        public_key: str | None,
        *,
        label: str,
        offer: Offer | None = None,
    ) -> Machine:
        self.creates += 1
        if self.config.create_error is not None:
            raise gpu_error(
                self.config.create_error,
                "fake create failed on purpose",
                provider=self.name,
                status=self.config.create_status,
                uncertain=self.config.create_uncertain,
            )
        chosen = offer or next(iter(self.offers(shape)), None)
        if chosen is None:
            raise gpu_error(
                NO_OFFER, f"fake has no offer for shape {shape.name}", provider=self.name
            )
        machine_id = f"fake-{next(self._ids)}"
        machine = Machine(
            machine_id, label, "running", self.name, chosen.price_minor, chosen.currency, "running"
        )
        self.machines[machine_id] = FakeMachine(machine, shape.name, image, dict(env), public_key)
        return machine

    def set_state(self, machine_id: str, state: MachineState) -> None:
        """Test helper: change the reported state of a machine."""
        held = self.machines[machine_id]
        held.machine = replace(held.machine, state=state, raw_state=state)

    def place(self, label: str, state: MachineState = "running") -> str:
        """Test helper: put a machine that no create of this fleet made, for example an orphan
        or a machine of another environment. Return its id."""
        machine_id = f"fake-{next(self._ids)}"
        machine = Machine(machine_id, label, state, self.name, 90, "USD", state)
        self.machines[machine_id] = FakeMachine(machine, "", "", {}, None)
        return machine_id

    def relabel(self, machine_id: str, label: str) -> None:
        """Test helper: change the label that the provider reports for a machine."""
        held = self.machines[machine_id]
        held.machine = replace(held.machine, label=label)

    def status(self, machine_id: str) -> Machine | None:
        held = self.machines.get(machine_id)
        return None if held is None else held.machine

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        return [
            m.machine for m in self.machines.values() if m.machine.label.startswith(label_prefix)
        ]

    def destroy(self, machine_id: str) -> None:
        if self.machines.pop(machine_id, None) is not None:
            self.destroyed.append(machine_id)

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        dead = [m for m in self.list(label_prefix) if m.state == "dead"]
        for machine in dead:
            self.destroy(machine.id)
        return dead

    def logs(self, machine_id: str, tail: int = 100) -> str:
        held = self.machines.get(machine_id)
        return "" if held is None else f"{held.machine.label} {held.machine.state}"

    def registry_auth(self) -> RegistryAuth:
        self.registry_calls += 1
        return RegistryAuth(self.name, "fake-registry", self.registry_calls == 1)
