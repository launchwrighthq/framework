"""The env policy of a host.

An ``untrusted`` host (``vast``, RunPod community cloud) is a stranger's machine. It gets the
broker URL, the broker token and its host id. With a host join, it also gets the join key and
the join server. It gets nothing else: no database URL, no store key, no other credential. The
fleet applies this policy to every env before it calls ``create``, so a later change to the env
builder cannot ship a credential silently.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass
from urllib.parse import urlsplit

from launchwright.kernel import LaunchwrightError

from ..drivers.gpu_provider.contract import EnvPolicy

BROKER_URL = "LW_BROKER_URL"
BROKER_TOKEN = "LW_BROKER_TOKEN"
HOST_ID = "LW_HOST_ID"
#: The key that lets one host into the network of the broker, and the server that takes it.
JOIN_KEY = "LW_JOIN_KEY"
JOIN_SERVER = "LW_JOIN_SERVER"
#: The only keys that an untrusted host gets.
UNTRUSTED_ALLOWLIST = frozenset({BROKER_URL, BROKER_TOKEN, HOST_ID, JOIN_KEY, JOIN_SERVER})
#: A value that holds a connection string with a password, or a known secret prefix.
SECRET_VALUE = re.compile(
    r"(postgres(ql)?|mysql|redis|rediss|amqps?|mongodb(\+srv)?)://|://[^/\s:@]+:[^/\s@]+@",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class HostEnv:
    """The env that goes to ``create``. ``stripped`` names the keys that the policy removed."""

    env: dict[str, str]
    stripped: tuple[str, ...]


def apply_env_policy(env: Mapping[str, str], policy: EnvPolicy) -> HostEnv:
    """Apply ``policy`` to ``env``. ``untrusted`` keeps only ``UNTRUSTED_ALLOWLIST``.

    For ``untrusted``, a kept value that holds a connection string raises
    ``gpu.fleet.env_refused``: the broker URL is the only URL, and it carries no password.
    """
    if policy == "trusted":
        return HostEnv(dict(env), ())
    kept = {k: v for k, v in env.items() if k in UNTRUSTED_ALLOWLIST}
    stripped = tuple(sorted(k for k in env if k not in UNTRUSTED_ALLOWLIST))
    for key, value in kept.items():
        if SECRET_VALUE.search(value):
            raise LaunchwrightError(
                "gpu.fleet.env_refused",
                f"host env key {key} holds a connection string; an untrusted host gets none",
                context={"key": key},
            )
    url = kept.get(BROKER_URL)
    if url is not None:
        parts = urlsplit(url)
        if parts.scheme != "https" or not parts.hostname:
            raise LaunchwrightError(
                "gpu.fleet.env_refused",
                f"{BROKER_URL} must be an https URL for an untrusted host",
                context={"key": BROKER_URL},
            )
    return HostEnv(kept, stripped)
