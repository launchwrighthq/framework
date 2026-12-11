"""The ``tailscale`` host join: one auth key per host from the tailnet API.

- A key is ``POST /api/v2/tailnet/-/keys``: not reusable, ephemeral, preauthorized, with the host
  tags and ``expirySeconds``. The tailnet ``-`` is the tailnet of the credential.
- The credential file holds one line. An OAuth client secret (``tskey-client-...``) buys an
  access token at ``POST /api/v2/oauth/token`` first; the client needs the scope ``auth_keys``
  and the host tags. Any other line is an API access token and goes as the bearer token.
- The driver reads the file at each call, so a new secret needs no restart. It refuses a file
  that the group or others can read, except on Windows, where a mode says nothing.
"""

from __future__ import annotations

import stat
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx
from launchwright.kernel import (
    BaseDriver,
    LaunchwrightError,
    ProviderCall,
    ProviderOptions,
    client_send_sync,
    provider_request,
)
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from .contract import HOST_JOIN_SPEC_VERSION, JoinKey, join_error

DRIVER = "tailscale"
OAUTH_PREFIX = "tskey-client-"
TOKEN_PATH = "/api/v2/oauth/token"
KEYS_PATH = "/api/v2/tailnet/-/keys"
TIMEOUT_MS = 30_000


class TailscaleJoinConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    api_url: str = Field(default="https://api.tailscale.com", min_length=1)
    credential_file: str = Field(min_length=1)
    #: The control server that a host joins, the ``--login-server`` of its ``tailscale up``.
    login_server: str = Field(min_length=1)
    #: A key that an OAuth client makes must carry tags.
    tags: tuple[str, ...] = Field(min_length=1)
    key_ttl_seconds: int = Field(default=3600, ge=1)


def wide_mode(mode: int, platform: str) -> bool:
    """True when the file mode lets the group or others in. Never on ``win32``."""
    return platform != "win32" and bool(stat.S_IMODE(mode) & 0o077)


def read_credential(path: str, platform: str) -> str:
    """The one line of the credential file. Raise ``gpu.join.failed`` with the fix."""
    file = Path(path)
    try:
        mode = file.stat().st_mode
        text = file.read_text(encoding="utf-8").strip()
    except OSError as error:
        raise join_error(
            f"cannot read the tailnet API credential file {path}; set "
            "gpu.fleet.join.drivers.tailscale.credentialFile to a file that holds the credential",
            driver=DRIVER,
            file=path,
        ) from error
    if wide_mode(mode, platform):
        raise join_error(
            f"the tailnet API credential file {path} has mode {stat.S_IMODE(mode):04o}; "
            f"run chmod 600 {path}",
            driver=DRIVER,
            file=path,
        )
    if not text:
        raise join_error(
            f"the tailnet API credential file {path} is empty", driver=DRIVER, file=path
        )
    return text


def key_body(tags: tuple[str, ...], ttl_seconds: int) -> dict[str, Any]:
    """The body of a key create: one use, ephemeral, preauthorized, tagged."""
    create = {"reusable": False, "ephemeral": True, "preauthorized": True, "tags": list(tags)}
    return {"capabilities": {"devices": {"create": create}}, "expirySeconds": ttl_seconds}


def token_form(secret: str) -> str:
    """The form of the client credentials grant. The client id is the third field of the
    secret (``tskey-client-<id>-<rest>``)."""
    fields = secret.split("-")
    client_id = fields[2] if len(fields) > 3 else ""
    return urlencode({"client_id": client_id, "client_secret": secret})


class TailscaleHostJoin(BaseDriver):
    def __init__(
        self,
        cfg: Mapping[str, Any],
        *,
        platform: str = "linux",
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        super().__init__(DRIVER, HOST_JOIN_SPEC_VERSION, ())
        self.config = TailscaleJoinConfig.model_validate(dict(cfg))
        self.platform = platform
        self._client = httpx.Client(transport=transport)

    def _post(self, what: str, call: ProviderCall) -> Any:
        options = ProviderOptions(
            area="gpu.join", supplier=self.name, what=what, timeout_ms=TIMEOUT_MS
        )
        try:
            return provider_request(client_send_sync(self._client), call, options).body
        except LaunchwrightError as error:
            status = error.context.get("status")
            answer = f"answered {status}" if status is not None else "did not answer"
            raise join_error(
                f"the tailnet API {answer} on {what}", driver=self.name, status=status, what=what
            ) from error

    def _url(self, path: str) -> str:
        return self.config.api_url.rstrip("/") + path

    def _access_token(self, credential: str) -> str:
        if not credential.startswith(OAUTH_PREFIX):
            return credential
        call = ProviderCall(
            url=self._url(TOKEN_PATH),
            method="POST",
            headers={"content-type": "application/x-www-form-urlencoded"},
            body=token_form(credential),
        )
        reply = self._post("the access token request", call)
        token = reply.get("access_token") if isinstance(reply, dict) else None
        if not isinstance(token, str) or not token:
            raise join_error(
                "the tailnet API gave no access token", driver=self.name, what="access token"
            )
        return token

    def key(self, label: str) -> JoinKey | None:
        config = self.config
        token = self._access_token(read_credential(config.credential_file, self.platform))
        call = ProviderCall(
            url=self._url(KEYS_PATH),
            method="POST",
            headers={"authorization": f"Bearer {token}"},
            json=key_body(config.tags, config.key_ttl_seconds),
        )
        reply = self._post("the join key create", call)
        key = reply.get("key") if isinstance(reply, dict) else None
        if not isinstance(key, str) or not key:
            raise join_error(
                "the tailnet API gave no join key", driver=self.name, what="join key", host=label
            )
        return JoinKey(key, config.login_server)
