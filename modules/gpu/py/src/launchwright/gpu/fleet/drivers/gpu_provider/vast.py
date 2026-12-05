"""vast.ai: REST ``console.vast.ai``.

vast is untrusted: a host is a stranger's machine. The fleet strips the host env to the broker
allowlist before ``create``.

- Offer search is ``POST /api/v0/bundles/``: verified, rentable hosts only. GPU names keep their
  spaces (``RTX 4090``). ``gpu_ram`` is the memory of one GPU in MiB. The search filters it at
  the VRAM floor of the shape in decimal GB, and ``offers`` drops an offer that states less.
- Create is ``PUT /api/v0/asks/<offer>/`` in the ``args`` runtype, where ``onstart`` is the
  entrypoint: ``/bin/bash -c <command>`` keeps the image entrypoint reachable. A success names
  the instance as ``new_contract``.
- An ask that is gone (a 404 or 410, ``no_such_ask``, ``... is not available``) is a capacity
  refusal: placement tries the next offer.
- A registry login travels in ``image_login`` of the create only, never in the host env.
- With a ``PullCredentials`` source, each machine gets its own credential for an image under the
  server of the source, so no long-lived registry secret reaches a stranger's machine. A create
  that surely failed revokes it at once. An uncertain create keeps it: the fleet revokes it when
  it destroys the machine (``revoke_credential``).
"""

from __future__ import annotations

import builtins
from collections.abc import Mapping
from typing import Any, ClassVar
from urllib.parse import quote

import httpx
from launchwright.kernel import BaseDriver, LaunchwrightError
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ....services.errors import (
    BAD_REPLY,
    CAPACITY,
    CURRENCY,
    NO_CREDIT,
    NO_OFFER,
    REFUSED,
    capacity,
    gpu_error,
    no_credit,
    sanitize,
)
from ...services.http import as_float, payload, send, status_of
from .contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    PULL_CREDENTIAL,
    SELF_DESTROY,
    EnvPolicy,
    HostKeys,
    Machine,
    MachineState,
    Offer,
    PullCredential,
    PullCredentials,
    Quote,
    RegistryAuth,
    Shape,
    credential_for,
    price_minor,
    quote_of,
    under_cap,
)
from .runpod import RegistryLogin

#: ``[{"col":"id","dir":"asc"}]``, percent encoded: the v1 route takes URL-encoded JSON.
LIST_QUERY = (
    "/api/v1/instances/?limit=25&order_by=%5B%7B%22col%22%3A%22id%22%2C%22dir%22%3A%22asc%22%7D%5D"
)
GB, MIB = 1000**3, 1024**2
STATES: Mapping[str, MachineState] = {
    "running": "running",
    "loading": "starting",
    "created": "starting",
    "scheduling": "starting",
    "stopped": "stopped",
    "exited": "dead",
    "offline": "dead",
    "error": "dead",
}


class VastConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    api_key: str = Field(min_length=1)
    base_url: str = "https://console.vast.ai"
    timeout_seconds: float = Field(default=30.0, gt=0)
    registry: RegistryLogin | None = None


def floor_mib(shape: Shape) -> int:
    """The VRAM floor of one GPU of the shape, in the MiB of ``gpu_ram``."""
    return shape.vram_gb * GB // MIB


def search_body(shape: Shape) -> dict[str, Any]:
    """The ``bundles`` query. ``verified`` is stated, never left to the default of vast."""
    query: dict[str, Any] = {
        "type": "ondemand" if not shape.spot else "bid",
        "verified": {"eq": True},
        "rentable": {"eq": True},
        "dph_total": {"lte": shape.max_price_minor / 100},
        "reliability": {"gte": shape.min_reliability},
        "disk_space": {"gte": shape.disk_gb},
        "inet_down": {"gte": shape.min_inet_down_mbps},
        "num_gpus": {"eq": shape.gpus},
        "gpu_ram": {"gte": floor_mib(shape)},
        "order": [["dph_total", "asc"], ["reliability", "desc"]],
        "limit": 50,
    }
    if shape.gpu_names:
        query["gpu_name"] = {"in": list(shape.gpu_names)}
    if shape.geolocation:
        query["geolocation"] = {"in": list(shape.geolocation)}
    if shape.min_driver:
        query["driver_version"] = {"gte": shape.min_driver}
    return query


def decimal_id(value: Any) -> str | None:
    """A numeric id of vast as a decimal string, or None when the row has none."""
    if isinstance(value, bool) or not isinstance(value, int | float | str):
        return None
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else None
    text = str(value).strip()
    return text if text.isdecimal() else None


class VastGpuProvider(BaseDriver):
    """vast.ai instances. The env policy is always ``untrusted``."""

    driver_name = "vast"
    host_keys: ClassVar[HostKeys | None] = HostKeys("CONTAINER_ID", "CONTAINER_API_KEY")

    def __init__(
        self,
        cfg: Mapping[str, Any],
        *,
        transport: httpx.BaseTransport | None = None,
        credentials: PullCredentials | None = None,
    ) -> None:
        caps = [LOGS, SELF_DESTROY, *([PULL_CREDENTIAL] if credentials is not None else [])]
        super().__init__(self.driver_name, GPU_PROVIDER_SPEC_VERSION, caps)
        self.config = VastConfig.model_validate(dict(cfg))
        self.credentials = credentials
        self._client = httpx.Client(
            base_url=self.config.base_url,
            headers={"Authorization": f"Bearer {self.config.api_key}"},
            transport=transport,
            timeout=self.config.timeout_seconds,
        )
        # Log uploads live on a storage host: the API key never goes there.
        self._public = httpx.Client(transport=transport, timeout=self.config.timeout_seconds)

    def _send(self, method: str, path: str, what: str, **kwargs: Any) -> Any:
        return payload(
            send(self._client, method, path, what, provider=self.name, **kwargs),
            what,
            provider=self.name,
        )

    def env_policy(self) -> EnvPolicy:
        return "untrusted"

    def key_check(self) -> None:
        send(
            self._client, "GET", "/api/v1/instances/?limit=1", "vast key check", provider=self.name
        )

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        if shape.currency != "USD":
            raise gpu_error(
                CURRENCY,
                f"vast prices in USD, shape {shape.name} caps in {shape.currency}",
                provider=self.name,
            )
        data = self._send("POST", "/api/v0/bundles/", "vast offer search", json=search_body(shape))
        floor = floor_mib(shape)
        found: list[Offer] = []
        rows = data.get("offers") if isinstance(data, dict) else None
        for row in rows or []:
            if not isinstance(row, dict):
                continue
            price, memory = as_float(row.get("dph_total")), as_float(row.get("gpu_ram"))
            if row.get("id") is None or price is None or memory is None or memory < floor:
                continue
            found.append(
                Offer(
                    self.name,
                    str(row["id"]),
                    price_minor(price),
                    "USD",
                    gpu_name=str(row.get("gpu_name") or ""),
                    reliability=as_float(row.get("reliability")),
                    detail={"geolocation": row.get("geolocation")},
                    machine=decimal_id(row.get("machine_id")),
                    owner=decimal_id(row.get("host_id")),
                )
            )
        return under_cap(found, shape)

    def quote(self, shape: Shape) -> Quote | None:
        return quote_of(self.name, shape, self.offers(shape))

    def create_body(
        self,
        shape: Shape,
        image: str,
        env: Mapping[str, str],
        public_key: str | None,
        label: str,
        credential: PullCredential | None = None,
    ) -> dict[str, Any]:
        host_env = dict(env)
        if public_key:
            host_env["PUBLIC_KEY"] = public_key
        body: dict[str, Any] = {
            "client_id": "me",
            "image": image,
            "label": label,
            "disk": float(shape.disk_gb),
            "runtype": "args",
            "onstart": "/bin/bash",
            "args": ["-c", shape.command],
            "env": host_env,
            # Stated: a create that lands `stopped` bills for disk and runs nothing.
            "target_state": "running",
            "cancel_unavail": True,
        }
        login = self.config.registry
        if credential is not None:
            body["image_login"] = credential.login()
        elif login is not None and image.startswith(login.server.rstrip("/") + "/"):
            body["image_login"] = f"-u {login.username} -p {login.password} {login.server}"
        return body

    def revoke_credential(self, label: str) -> None:
        """Hand back the pull credential of the machine ``label``, when the source issued one."""
        if self.credentials is not None:
            self.credentials.revoke(label)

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
        chosen = offer or next(iter(self.offers(shape)), None)
        if chosen is None:
            raise gpu_error(
                NO_OFFER, f"vast has no offer for shape {shape.name}", provider=self.name
            )
        if not chosen.offer_id.isdigit():
            raise gpu_error(BAD_REPLY, "vast offer ids are numeric", provider=self.name)
        credential = credential_for(self.credentials, image, label)
        body = self.create_body(shape, image, env, public_key, label, credential)
        try:
            return self._create(chosen, body, label)
        except LaunchwrightError as error:
            if credential is not None and not error.context.get("uncertain"):
                self.revoke_credential(label)
            raise

    def _create(self, chosen: Offer, body: dict[str, Any], label: str) -> Machine:
        try:
            reply = self._send("PUT", f"/api/v0/asks/{chosen.offer_id}/", "vast create", json=body)
        except LaunchwrightError as error:
            if error.code == REFUSED and status_of(error) in (404, 410):
                # The offer went to somebody else between the search and the create.
                raise gpu_error(
                    CAPACITY,
                    "vast create: the offer is gone",
                    provider=self.name,
                    status=status_of(error),
                ) from error
            raise
        reply = reply if isinstance(reply, dict) else {}
        contract = reply.get("new_contract")
        if reply.get("success") is False and not contract:
            text = sanitize(str(reply.get("msg") or reply.get("error") or ""))
            code = NO_CREDIT if no_credit(text) else CAPACITY if capacity(text) else REFUSED
            raise gpu_error(code, "vast refused the create", provider=self.name, excerpt=text)
        if not contract:
            raise gpu_error(
                BAD_REPLY,
                "vast accepted the create and named no instance",
                provider=self.name,
                uncertain=True,
            )
        return Machine(
            str(contract), label, "starting", self.name, chosen.price_minor, "USD", "created"
        )

    def _machine(self, row: Mapping[str, Any]) -> Machine:
        raw = str(row.get("actual_status") or row.get("cur_state") or "unknown")
        price = as_float(row.get("dph_total"))
        return Machine(
            id=str(row.get("id")),
            label=str(row.get("label") or ""),
            state=STATES.get(raw.lower(), "unknown"),
            provider=self.name,
            price_minor=None if price is None else price_minor(price),
            currency="USD",
            raw_state=raw,
            age_seconds=as_float(row.get("duration")),
        )

    def status(self, machine_id: str) -> Machine | None:
        try:
            data = self._send(
                "GET", f"/api/v0/instances/{quote(machine_id, safe='')}/", "vast status"
            )
        except LaunchwrightError as error:
            if status_of(error) == 404:
                return None
            raise
        row = data.get("instances") if isinstance(data, dict) else None
        return self._machine(row) if isinstance(row, dict) and row else None

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        found: list[Machine] = []
        token = ""
        for _ in range(200):
            path = LIST_QUERY + (f"&after_token={quote(token, safe='')}" if token else "")
            data = self._send("GET", path, "vast list")
            data = data if isinstance(data, dict) else {}
            found.extend(
                self._machine(r) for r in data.get("instances") or [] if isinstance(r, dict)
            )
            token = str(data.get("next_token") or "")
            if not token:
                break
        return [m for m in found if m.label.startswith(label_prefix)]

    def destroy(self, machine_id: str) -> None:
        try:
            send(
                self._client,
                "DELETE",
                f"/api/v0/instances/{quote(machine_id, safe='')}/",
                "vast destroy",
                provider=self.name,
            )
        except LaunchwrightError as error:
            if status_of(error) != 404:
                raise

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        dead = [m for m in self.list(label_prefix) if m.state == "dead"]
        for machine in dead:
            self.destroy(machine.id)
        return dead

    def logs(self, machine_id: str, tail: int = 100) -> str:
        data = self._send(
            "PUT",
            f"/api/v0/instances/request_logs/{quote(machine_id, safe='')}/",
            "vast logs",
            json={"tail": str(tail)},
        )
        url = data.get("result_url") if isinstance(data, dict) else None
        if not isinstance(url, str) or not url.startswith("https://"):
            raise gpu_error(BAD_REPLY, "vast named no log location", provider=self.name)
        return send(self._public, "GET", url, "vast log upload", provider=self.name).text

    def registry_auth(self) -> RegistryAuth:
        """vast keeps no login. The login goes in ``image_login`` of each create."""
        return RegistryAuth(self.name, None, False)
