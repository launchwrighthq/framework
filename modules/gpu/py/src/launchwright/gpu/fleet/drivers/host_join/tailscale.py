"""The ``tailscale`` host join: one auth key per host from the tailnet API.

- A key is ``POST /api/v2/tailnet/-/keys`` (the tailnet ``-`` is that of the credential): not
  reusable, ephemeral, preauthorized, with the host tags and ``expirySeconds``.
- ``discard`` deletes ``/api/v2/tailnet/-/keys/<id>``. ``remove`` deletes ``/api/v2/device/<id>``
  for each device of ``GET /api/v2/tailnet/-/devices`` with the node name of the host. A 404 is
  no error.
- The credential file holds one line, read at each call. An OAuth client secret
  (``tskey-client-...``) buys an access token at ``POST /api/v2/oauth/token`` first, with the
  scopes ``auth_keys`` and ``devices:core`` and the host tags. Other text is an API access token.
- The driver refuses a file that the group or others can read, except on Windows (no mode).
"""

from __future__ import annotations

import stat
from collections.abc import Mapping
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlencode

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

from .contract import HOST_JOIN_SPEC_VERSION, JoinKey, join_error, node_name

DRIVER = "tailscale"
OAUTH_PREFIX = "tskey-client-"
TOKEN_PATH = "/api/v2/oauth/token"
KEYS_PATH = "/api/v2/tailnet/-/keys"
DEVICES_PATH = "/api/v2/tailnet/-/devices"
DEVICE_PATH = "/api/v2/device/"
#: A delete of a key or a device that the network no longer holds.
GONE = (404,)


class TailscaleJoinConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    api_url: str = Field(default="https://api.tailscale.com", min_length=1)
    credential_file: str = Field(min_length=1)
    #: The control server that a host joins, the ``--login-server`` of its ``tailscale up``.
    login_server: str = Field(min_length=1)
    #: A key that an OAuth client makes must carry tags.
    tags: tuple[str, ...] = Field(min_length=1)
    #: About the boot time of a host: an unused key stays valid no longer than that.
    key_ttl_seconds: int = Field(default=900, ge=1)
    #: The time limit of one tailnet API request.
    timeout_seconds: float = Field(default=30.0, gt=0)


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

    def _post(self, what: str, call: ProviderCall, allow: tuple[int, ...] = ()) -> Any:
        options = ProviderOptions(
            area="gpu.join",
            supplier=self.name,
            what=what,
            allow=allow,
            timeout_ms=round(self.config.timeout_seconds * 1000),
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

    def _bearer(self) -> dict[str, str]:
        token = self._access_token(read_credential(self.config.credential_file, self.platform))
        return {"authorization": f"Bearer {token}"}

    def key(self, label: str) -> JoinKey | None:
        config = self.config
        call = ProviderCall(
            url=self._url(KEYS_PATH),
            method="POST",
            headers=self._bearer(),
            json=key_body(config.tags, config.key_ttl_seconds),
        )
        reply = self._post("the join key create", call)
        key = reply.get("key") if isinstance(reply, dict) else None
        if not isinstance(key, str) or not key:
            raise join_error(
                "the tailnet API gave no join key", driver=self.name, what="join key", host=label
            )
        key_id = reply.get("id")
        return JoinKey(key, config.login_server, key_id if isinstance(key_id, str) else None)

    def discard(self, key: JoinKey) -> None:
        if key.id is None:
            return
        url = self._url(f"{KEYS_PATH}/{quote(key.id, safe='')}")
        call = ProviderCall(url=url, method="DELETE", headers=self._bearer())
        self._post("the join key delete", call, GONE)

    def remove(self, label: str) -> None:
        headers = self._bearer()
        name = node_name(label)
        listed = self._post(
            "the device list", ProviderCall(url=self._url(DEVICES_PATH), headers=headers)
        )
        devices = listed.get("devices") if isinstance(listed, dict) else None
        for device in devices if isinstance(devices, list) else []:
            if not isinstance(device, dict) or device.get("hostname") != name:
                continue
            device_id = device.get("nodeId") or device.get("id")
            if not isinstance(device_id, str) or not device_id:
                continue
            url = self._url(DEVICE_PATH + quote(device_id, safe=""))
            call = ProviderCall(url=url, method="DELETE", headers=headers)
            self._post("the device delete", call, GONE)
