"""The contract suite of the ``HostJoin`` kind. Every driver runs it.

The ``tailscale`` driver runs it against the recorded replies in ``fixtures/routes``.
"""

from __future__ import annotations

from launchwright.kernel import module_fixture
from launchwright.kernel.testing import ContractCase, ContractSuite, define_contract

from ..fleet.drivers.host_join.contract import HOST_JOIN_SPEC_VERSION, HostJoin

JOIN_LABEL = "lw-test-speech-000000000001"
JOIN_LABEL_2 = "lw-test-speech-000000000002"


def _key(d: HostJoin) -> None:
    key = d.key(JOIN_LABEL)
    assert key is None or (key.key and key.server)


def _another_key(d: HostJoin) -> None:
    first, second = d.key(JOIN_LABEL), d.key(JOIN_LABEL_2)
    if first is None or second is None:
        assert first is None and second is None
        return
    assert first.key != second.key


def _repr(d: HostJoin) -> None:
    key = d.key(JOIN_LABEL)
    assert key is None or key.key not in repr(key)


HOST_JOIN_CONTRACT: ContractSuite[HostJoin] = define_contract(
    "gpu.fleet.join",
    HOST_JOIN_SPEC_VERSION,
    [
        ContractCase("key gives a key and a server, or none", _key),
        ContractCase("each call gives another key", _another_key),
        ContractCase("the repr of a key leaves the key out", _repr),
    ],
    cases_file=module_fixture("launchwright.gpu", "contract") / "fleet.join.cases.json",
)
