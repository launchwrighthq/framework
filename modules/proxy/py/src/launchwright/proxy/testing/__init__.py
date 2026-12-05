"""Test helpers of launchwright-proxy: the contract suite and the fake driver."""

from launchwright.proxy.drivers.proxy.fake import FakeProxyProvider
from launchwright.proxy.testing.contract import PROXY_CONTRACT

__all__ = ["PROXY_CONTRACT", "FakeProxyProvider"]
