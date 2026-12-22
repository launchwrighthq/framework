"""RunPod pods: REST v2 ``api.runpod.io/v2`` for pods, registry logins and logs; GraphQL prices.

- A GPU type is offered only when its GraphQL ``memoryInGb`` meets the VRAM floor of the shape.
  A type that states no memory is never offered.
- The create sends the one type of the offer in ``gpu`` and no ports: the host agent only dials
  out. A refusal whose ``detail`` says that no instance is free is a capacity refusal.
- The command goes in ``entrypoint``, with an empty ``cmd``, so the image ``CMD`` adds nothing.
- ``registry`` (the id of a registry login) goes only with an image on the configured registry.
  Sent with a public image, Docker Hub answers unauthorized and no container starts.
- With a ``PullCredentials`` source, each pod of an image under the server of the source gets
  its own credential as a registry login named by the pod label, in place of the long-lived
  login. A create that surely failed revokes it at once. ``revoke_credential(label)`` deletes
  the login of the label and hands the credential back, also after a restart of the control.
- ``SECURE`` cloud is trusted. ``COMMUNITY`` cloud runs on a stranger's machine, so its env
  policy is ``untrusted``. A spot (interruptible) shape is refused.
"""

from __future__ import annotations

import builtins
import json
from collections.abc import Mapping
from typing import Any, ClassVar, Literal
from urllib.parse import quote

import httpx
from launchwright.kernel import (
    BaseDriver,
    LaunchwrightError,
    client_stream_sync,
    provider_stream_sync,
)
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from ....services.errors import BAD_REPLY, CURRENCY, NO_OFFER, REFUSED, UNSUPPORTED, gpu_error
from ...services.http import (
    KERNEL_FAILURES,
    REFUSALS,
    USER_AGENT,
    answer_failure,
    as_float,
    delete_gone,
    payload,
    provider_call,
    provider_options,
    send,
    status_of,
)
from .contract import (
    GPU_PROVIDER_SPEC_VERSION,
    LOGS,
    PULL_CREDENTIAL,
    REGISTRY_AUTH,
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
    reap_dead_machines,
    under_cap,
)

STATES: Mapping[str, MachineState] = {
    "PROVISIONING": "starting",
    "STARTING": "starting",
    "RUNNING": "running",
    "EXITED": "dead",
    "ERROR": "dead",
    "TERMINATED": "dead",
}
#: The most rows of one page of a v2 list, such as ``GET /pods``.
PAGE = 1000


class RegistryLogin(BaseModel):
    """A private registry login. ``name`` is the name of the login at the provider."""

    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    server: str = Field(min_length=1)
    username: str = Field(min_length=1)
    password: str = Field(min_length=1)
    name: str = Field(default="launchwright", min_length=1)


class RunpodConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", alias_generator=to_camel, populate_by_name=True)

    api_key: str = Field(min_length=1)
    cloud_type: Literal["SECURE", "COMMUNITY"] = "SECURE"
    rest_url: str = "https://api.runpod.io/v2"
    graphql_url: str = "https://api.runpod.io/graphql"
    logs_url: str = "https://api.runpod.io/v2"
    timeout_seconds: float = Field(default=30.0, gt=0)
    #: A pause of the log stream this long ends ``logs``: every line of the tail arrived.
    logs_timeout_seconds: float = Field(default=10.0, gt=0)
    registry: RegistryLogin | None = None


def log_line(data: str) -> str:
    """The text of one log event. RunPod sends ``{"source", "line", "ts"}``; plain text stays."""
    try:
        event = json.loads(data)
    except ValueError:
        return data
    line = event.get("line") if isinstance(event, dict) else None
    return line if isinstance(line, str) else data


def price_query(shape: Shape, secure: bool) -> dict[str, str]:
    cloud = "true" if secure else "false"
    return {
        "query": "query { gpuTypes { id memoryInGb lowestPrice(input: {gpuCount: "
        f"{shape.gpus}, secureCloud: {cloud}}}) {{ uninterruptablePrice stockStatus }} }} }}"
    }


class RunpodGpuProvider(BaseDriver):
    """RunPod GPU pods."""

    driver_name = "runpod"
    host_keys: ClassVar[HostKeys | None] = HostKeys("RUNPOD_POD_ID", "RUNPOD_API_KEY")

    def __init__(
        self,
        cfg: Mapping[str, Any],
        *,
        transport: httpx.BaseTransport | None = None,
        credentials: PullCredentials | None = None,
    ) -> None:
        caps = [LOGS, REGISTRY_AUTH, SELF_DESTROY, *([PULL_CREDENTIAL] if credentials else [])]
        super().__init__(self.driver_name, GPU_PROVIDER_SPEC_VERSION, caps)
        self.config = RunpodConfig.model_validate(dict(cfg))
        self.credentials = credentials
        headers = {
            "Authorization": f"Bearer {self.config.api_key}",
            "User-Agent": USER_AGENT,
        }
        self._rest = httpx.Client(
            base_url=self.config.rest_url,
            headers=headers,
            transport=transport,
            timeout=self.config.timeout_seconds,
        )
        self._http = httpx.Client(
            headers=headers, transport=transport, timeout=self.config.timeout_seconds
        )
        self._registry_ref: str | None = None

    def _send(self, method: str, path: str, what: str, **kwargs: Any) -> Any:
        return payload(
            send(self._rest, method, path, what, provider=self.name, **kwargs),
            what,
            provider=self.name,
        )

    def env_policy(self) -> EnvPolicy:
        return "trusted" if self.config.cloud_type == "SECURE" else "untrusted"

    def key_check(self) -> None:
        send(self._rest, "GET", "/pods", "RunPod key check", provider=self.name)

    def offers(self, shape: Shape) -> builtins.list[Offer]:
        if shape.currency != "USD":
            raise gpu_error(
                CURRENCY,
                f"RunPod prices in USD, shape {shape.name} caps in {shape.currency}",
                provider=self.name,
            )
        query = price_query(shape, self.config.cloud_type == "SECURE")
        data = payload(
            send(
                self._http,
                "POST",
                self.config.graphql_url,
                "RunPod prices",
                provider=self.name,
                json=query,
            ),
            "RunPod prices",
            provider=self.name,
        )
        if (
            not isinstance(data, dict)
            or data.get("errors")
            or not isinstance(data.get("data"), dict)
        ):
            raise gpu_error(BAD_REPLY, "RunPod prices answered with errors", provider=self.name)
        wanted = set(shape.gpu_names)
        found: list[Offer] = []
        for card in data["data"].get("gpuTypes") or []:
            if not isinstance(card, dict):
                continue
            price = as_float((card.get("lowestPrice") or {}).get("uninterruptablePrice"))
            memory = as_float(card.get("memoryInGb"))
            if price is None or memory is None or memory < shape.vram_gb:
                continue
            if wanted and card.get("id") not in wanted:
                continue
            found.append(
                Offer(
                    self.name,
                    str(card["id"]),
                    price_minor(price) * shape.gpus,
                    "USD",
                    gpu_name=str(card["id"]),
                    vram_gb=memory,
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
        offer: Offer,
        registry_ref: str | None = None,
    ) -> dict[str, Any]:
        """The pod body. ``registry_ref`` is the registry login of this pod, when it has one."""
        host_env = dict(env)
        if public_key:
            host_env["PUBLIC_KEY"] = public_key
        gpu: dict[str, Any] = {"id": offer.offer_id, "count": shape.gpus}
        if shape.cuda_versions:
            gpu["allowedCudaVersions"] = list(shape.cuda_versions)
        if shape.min_ram_per_gpu_gb:
            gpu["minRamPerGpu"] = shape.min_ram_per_gpu_gb
        body: dict[str, Any] = {
            "name": label,
            "image": image,
            "cloud": self.config.cloud_type,
            "disk": shape.disk_gb,
            "env": host_env,
            "ports": [],
            "gpu": gpu,
            "cmd": [],
            "entrypoint": ["/bin/bash", "-c", shape.command],
        }
        registry = self.config.registry
        if registry_ref is not None:
            body["registry"] = registry_ref
        elif registry is not None and image.startswith(registry.server.rstrip("/") + "/"):
            body["registry"] = self.registry_auth().ref
        return body

    def _machine_login(self, credential: PullCredential, label: str) -> str:
        """Create the registry login of one pod, named by its label. Return its id."""
        body = {"name": label, "username": credential.user, "password": credential.token}
        reply = self._send("POST", "/registries", "RunPod pod login", json=body)
        if not isinstance(reply, dict) or not reply.get("id"):
            raise gpu_error(
                BAD_REPLY, "RunPod pod login named no id", provider=self.name, uncertain=True
            )
        return str(reply["id"])

    def revoke_credential(self, label: str) -> None:
        """Delete the registry login of the pod ``label`` and hand back its credential."""
        if self.credentials is None:
            return
        for item in self._registries():
            if item.get("name") == label and item.get("id"):
                path = f"/registries/{quote(str(item['id']), safe='')}"
                try:
                    send(self._rest, "DELETE", path, "RunPod pod login delete", provider=self.name)
                except LaunchwrightError as error:
                    if status_of(error) != 404:
                        raise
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
        if shape.spot:
            raise gpu_error(
                UNSUPPORTED,
                "RunPod spot pods can stop at any time; the fleet refuses them",
                provider=self.name,
            )
        chosen = offer or next(iter(self.offers(shape)), None)
        if chosen is None:
            raise gpu_error(
                NO_OFFER, f"RunPod has no offer for shape {shape.name}", provider=self.name
            )
        credential = credential_for(self.credentials, image, label)
        try:
            ref = None if credential is None else self._machine_login(credential, label)
            body = self.create_body(shape, image, env, public_key, label, chosen, ref)
            pod = self._send("POST", "/pods", "RunPod create", json=body)
        except LaunchwrightError as error:
            if credential is not None and not error.context.get("uncertain"):
                self.revoke_credential(label)
            raise
        pod = pod if isinstance(pod, dict) else {}
        if not pod.get("id"):
            raise gpu_error(
                BAD_REPLY,
                "RunPod accepted the create and named no pod",
                provider=self.name,
                uncertain=True,
            )
        machine = self._machine(pod)
        cost = machine.price_minor if machine.price_minor is not None else chosen.price_minor
        return Machine(
            machine.id,
            machine.label or label,
            machine.state,
            self.name,
            cost,
            "USD",
            machine.raw_state,
        )

    def _machine(self, pod: Mapping[str, Any]) -> Machine:
        raw = str(pod.get("status") or "unknown")
        cost = as_float(pod.get("cost"))
        return Machine(
            id=str(pod.get("id")),
            label=str(pod.get("name") or ""),
            state=STATES.get(raw.upper(), "unknown"),
            provider=self.name,
            price_minor=None if cost is None else price_minor(cost),
            currency="USD",
            raw_state=raw,
        )

    def status(self, machine_id: str) -> Machine | None:
        try:
            pod = self._send("GET", f"/pods/{quote(machine_id, safe='')}", "RunPod status")
        except LaunchwrightError as error:
            if status_of(error) == 404:
                return None
            raise
        return self._machine(pod) if isinstance(pod, dict) and pod.get("id") else None

    def _paged(self, path: str, key: str, what: str) -> builtins.list[dict[str, Any]]:
        """Every row of a v2 list, page by page, from ``{key: [...], "pagination": {...}}``."""
        rows: list[dict[str, Any]] = []
        params: dict[str, Any] = {"limit": PAGE}
        for _ in range(200):
            data = self._send("GET", path, what, params=params)
            if not isinstance(data, dict) or not isinstance(data.get(key), builtins.list):
                # An unread shape would report a full account as empty and double the fleet.
                raise gpu_error(BAD_REPLY, f"{what} named no {key}", provider=self.name)
            rows.extend(r for r in data[key] if isinstance(r, dict))
            page = data.get("pagination") or {}
            if not page.get("hasNextPage") or not page.get("nextCursor"):
                break
            params = {"limit": PAGE, "cursor": page["nextCursor"]}
        return rows

    def list(self, label_prefix: str) -> builtins.list[Machine]:
        machines = [self._machine(p) for p in self._paged("/pods", "pods", "RunPod list")]
        return [m for m in machines if m.label.startswith(label_prefix)]

    def destroy(self, machine_id: str) -> None:
        url = f"/pods/{quote(machine_id, safe='')}"
        delete_gone(self._rest, url, "RunPod destroy", provider=self.name)

    def reap_dead(self, label_prefix: str) -> builtins.list[Machine]:
        return reap_dead_machines(self, label_prefix)

    def logs(self, machine_id: str, tail: int = 100) -> str:
        """The last lines of the pod from the event stream, read until the server pauses."""
        lines: list[str] = []
        url = f"{self.config.logs_url}/pods/{quote(machine_id, safe='')}/logs"
        call = provider_call("GET", url, params={"tail": tail})
        options = provider_options(
            self.name,
            "RunPod logs",
            allow=REFUSALS,
            accept="text/event-stream",
            timeout_ms=round(self.config.logs_timeout_seconds * 1000),
        )
        try:
            with provider_stream_sync(client_stream_sync(self._http), call, options) as response:
                if response.status_code >= 400:
                    raise gpu_error(
                        REFUSED,
                        f"RunPod logs answered {response.status_code}",
                        provider=self.name,
                        status=response.status_code,
                    )
                for raw in response.iter_lines():
                    if raw.startswith("data:") and raw[5:].strip():
                        lines.append(log_line(raw[5:].strip()))
        except httpx.ReadTimeout:
            # The stream stays open. A pause after the tail means that every line arrived.
            return "\n".join(lines[-tail:])
        except httpx.HTTPError as error:
            raise gpu_error(
                "gpu.provider.unreachable", "RunPod logs did not answer", provider=self.name
            ) from error
        except LaunchwrightError as error:
            if error.code not in KERNEL_FAILURES:
                raise
            if isinstance(error.__cause__, httpx.ReadTimeout):
                return "\n".join(lines[-tail:])
            raise answer_failure(
                error, "RunPod logs", provider=self.name, uncertain=False
            ) from (error.__cause__ or error)
        return "\n".join(lines[-tail:])

    def _registries(self) -> builtins.list[dict[str, Any]]:
        """The registry logins of the account, from ``{"registries": [...]}``."""
        data = self._send("GET", "/registries", "RunPod registry list")
        rows = data.get("registries") if isinstance(data, dict) else None
        return [r for r in rows or [] if isinstance(r, dict)]

    def registry_auth(self) -> RegistryAuth:
        """The id of the registry login, created when absent. A name is unique per account."""
        if self._registry_ref is not None:
            return RegistryAuth(self.name, self._registry_ref, False)
        login = self.config.registry
        if login is None:
            return RegistryAuth(self.name, None, False)
        for item in self._registries():
            if item.get("name") == login.name and item.get("id"):
                self._registry_ref = str(item["id"])
                return RegistryAuth(self.name, self._registry_ref, False)
        body = {"name": login.name, "username": login.username, "password": login.password}
        reply = self._send("POST", "/registries", "RunPod registry create", json=body)
        if not isinstance(reply, dict) or not reply.get("id"):
            raise gpu_error(
                BAD_REPLY, "RunPod registry create named no id", provider=self.name, uncertain=True
            )
        self._registry_ref = str(reply["id"])
        return RegistryAuth(self.name, self._registry_ref, True)
