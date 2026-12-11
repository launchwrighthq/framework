"""The HostJoin contract on every driver. The tailscale driver answers from recorded fixtures."""

from __future__ import annotations

from pathlib import Path

import pytest
import respx
from launchwright.gpu.fleet import FakeHostJoin, NoneHostJoin, TailscaleHostJoin
from launchwright.gpu.testing import HOST_JOIN_CONTRACT
from launchwright.kernel.testing import contract_tests

from ..support.routes import Recorded


@pytest.fixture(autouse=True)
def _http(recorded: Recorded) -> respx.MockRouter:
    return recorded("tailscale.json")


@pytest.fixture(autouse=True)
def credential(tmp_path: Path) -> Path:
    file = tmp_path / "tailnet-api-credential"
    file.write_text("tskey-client-kTESTCLIENT-notARealSecret\n", encoding="utf-8")
    file.chmod(0o600)
    CREDENTIAL.clear()
    CREDENTIAL.append(file)
    return file


#: The credential file of the running test. ``contract_tests`` takes a factory with no argument.
CREDENTIAL: list[Path] = []


def make_tailscale() -> TailscaleHostJoin:
    return TailscaleHostJoin(
        {
            "credentialFile": str(CREDENTIAL[0]),
            "loginServer": "https://login.example.test",
            "tags": ["tag:example-host"],
        }
    )


test_none = contract_tests(HOST_JOIN_CONTRACT, NoneHostJoin)
test_fake = contract_tests(HOST_JOIN_CONTRACT, FakeHostJoin)
test_tailscale = contract_tests(HOST_JOIN_CONTRACT, make_tailscale)
