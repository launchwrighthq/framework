"""The contract suite of the ``GpuProvider`` kind. Every driver runs it.

The real drivers run it against the recorded replies in ``fixtures/routes``. Those replies
answer the shape, label and ids below.
"""

from __future__ import annotations

from launchwright.kernel import LaunchwrightError, module_fixture
from launchwright.kernel.testing import ContractCase, ContractSuite, define_contract

from ..fleet.drivers.gpu_provider.contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    REGISTRY_AUTH,
    GpuProvider,
    Shape,
)

SHAPE = Shape(
    name="test-a100",
    vram_gb=80,
    gpu_names=("NVIDIA A100 80GB PCIe",),
    max_price_minor=250,
    disk_gb=60,
)
#: A shape that no offer meets: more VRAM than any card, and a cap under every recorded price.
CHEAP = SHAPE.model_copy(update={"name": "test-cheap", "vram_gb": 1000, "max_price_minor": 1})
IMAGE = "ghcr.io/example/gpu@sha256:" + "a" * 64
PREFIX = "lw-test-"
LABEL = "lw-test-test-a100-1"
ENV = {"LW_BROKER_URL": "https://broker.example.test", "LW_BROKER_TOKEN": "lwb.h1.secret"}
#: An id that no provider holds.
MISSING = "missing-0"
CASES = module_fixture("launchwright.gpu", "contract")


def _env_policy(d: GpuProvider) -> None:
    assert d.env_policy() in ("trusted", "untrusted")


def _key_check(d: GpuProvider) -> None:
    d.key_check()


def _offers(d: GpuProvider) -> None:
    offers = d.offers(SHAPE)
    assert offers, "the test shape has offers"
    prices = [o.price_minor for o in offers]
    assert prices == sorted(prices)
    assert all(o.price_minor <= SHAPE.max_price_minor for o in offers)
    assert all(o.currency == SHAPE.currency and o.provider == d.name for o in offers)


def _quote(d: GpuProvider) -> None:
    quote = d.quote(SHAPE)
    assert quote is not None
    assert quote.price_minor == d.offers(SHAPE)[0].price_minor
    assert quote.shape == SHAPE.name


def _no_offer(d: GpuProvider) -> None:
    assert d.offers(CHEAP) == []
    assert d.quote(CHEAP) is None
    try:
        d.create(CHEAP, IMAGE, ENV, None, label=LABEL)
    except LaunchwrightError as error:
        assert error.code == "gpu.provider.no_offer", error.code
    else:
        raise AssertionError("create without an offer under the cap must raise")


def _create_status_list(d: GpuProvider) -> None:
    machine = d.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert machine.id
    assert machine.label == LABEL
    assert machine.provider == d.name
    found = d.status(machine.id)
    assert found is not None and found.id == machine.id
    assert any(m.id == machine.id for m in d.list(PREFIX))
    assert all(m.label.startswith(PREFIX) for m in d.list(PREFIX))


def _status_missing(d: GpuProvider) -> None:
    assert d.status(MISSING) is None


def _destroy(d: GpuProvider) -> None:
    machine = d.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    d.destroy(machine.id)
    d.destroy(MISSING)


def _reap_dead(d: GpuProvider) -> None:
    assert all(m.state == "dead" for m in d.reap_dead(PREFIX))


def _logs(d: GpuProvider) -> None:
    if not d.supports(LOGS):
        return
    machine = d.create(SHAPE, IMAGE, ENV, None, label=LABEL)
    assert isinstance(d.logs(machine.id, tail=10), str)


def _registry_auth(d: GpuProvider) -> None:
    if not d.supports(REGISTRY_AUTH):
        return
    assert d.registry_auth().provider == d.name


GPU_PROVIDER_CONTRACT: ContractSuite[GpuProvider] = define_contract(
    "gpu.fleet",
    GPU_PROVIDER_SPEC_VERSION,
    [
        ContractCase("env policy is trusted or untrusted", _env_policy),
        ContractCase("key check passes", _key_check),
        ContractCase("offers are under the cap, cheapest first", _offers),
        ContractCase("quote is the cheapest offer", _quote),
        ContractCase("no offer for a shape that nothing meets", _no_offer),
        ContractCase("create, status and list", _create_status_list),
        ContractCase("status of a missing machine is None", _status_missing),
        ContractCase("destroy, and destroy of a missing machine", _destroy),
        ContractCase("reap_dead gives dead machines only", _reap_dead),
        ContractCase("logs give text", _logs),
        ContractCase("registry auth names the provider", _registry_auth),
    ],
    cases_file=CASES / "fleet.cases.json",
)
