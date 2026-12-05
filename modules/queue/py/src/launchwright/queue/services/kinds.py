"""The job kind contracts of a project: one file ``contracts/jobs/kinds/<kind>.json`` per job
kind that crosses languages, with its owner app and the JSON Schema of its payload."""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator
from jsonschema.exceptions import SchemaError
from launchwright.kernel import BootError, LaunchwrightError

from ..drivers.queue.contract import is_job_kind

KINDS_DIR = Path("contracts") / "jobs" / "kinds"
"""The folder of the kind contracts, relative to the project root."""


@dataclass(frozen=True)
class RemoteJob:
    """A job reference with no handler: the owner app of the kind contract runs it."""

    kind: str

    def __post_init__(self) -> None:
        if not is_job_kind(self.kind):
            raise LaunchwrightError(
                "queue.job.kind",
                f"job kind '{self.kind}' is invalid; use dotted snake case, for example"
                " media.transcribe",
                context={"kind": self.kind},
            )


def remote_job(kind: str) -> RemoteJob:
    """A reference to the job kind ``kind`` of a kind contract. Dispatch checks the payload
    against its schema."""
    return RemoteJob(kind)


@dataclass(frozen=True)
class KindContract:
    """One kind contract file. ``owner`` is the app whose worker handles the kind."""

    kind: str
    owner: str
    payload: Mapping[str, Any]


def _read_json(path: Path) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as e:
        raise LaunchwrightError(
            "queue.kind.invalid", f"cannot read {path} as JSON", context={"file": str(path)}
        ) from e


def _load_kind(path: Path) -> tuple[KindContract, Draft202012Validator]:
    data = _read_json(path)
    entries: dict[str, Any] = data if isinstance(data, dict) else {}
    kind, owner, payload = entries.get("kind"), entries.get("owner"), entries.get("payload")
    if not (
        isinstance(kind, str)
        and kind
        and isinstance(owner, str)
        and owner
        and isinstance(payload, dict)
    ):
        raise LaunchwrightError(
            "queue.kind.invalid",
            f"{path} is not a kind contract: it needs kind, owner and payload",
            context={"file": str(path)},
        )
    contract = KindContract(kind, owner, payload)
    if path.name != f"{contract.kind}.json":
        raise LaunchwrightError(
            "queue.kind.invalid",
            f"{path} holds kind '{contract.kind}'; name the file {contract.kind}.json",
            context={"file": str(path), "kind": contract.kind},
        )
    try:
        Draft202012Validator.check_schema(contract.payload)
    except SchemaError as e:
        raise LaunchwrightError(
            "queue.kind.invalid",
            f"the payload schema of {path} is not a valid JSON Schema",
            context={"file": str(path), "kind": contract.kind},
        ) from e
    return contract, Draft202012Validator(contract.payload)


class KindContracts:
    """The kind contracts of one project. ``load`` gives None with no kinds folder."""

    def __init__(self, kinds: Mapping[str, tuple[KindContract, Draft202012Validator]]) -> None:
        self._kinds = dict(kinds)

    @classmethod
    def load(cls, root: Path) -> KindContracts | None:
        """Read every ``<root>/contracts/jobs/kinds/*.json``. Raise ``queue.kind.invalid`` for
        a bad file."""
        folder = root / KINDS_DIR
        if not folder.is_dir():
            return None
        loaded = [_load_kind(path) for path in sorted(folder.glob("*.json"))]
        return cls({contract.kind: (contract, check) for contract, check in loaded})

    def get(self, kind: str) -> KindContract | None:
        """The contract of ``kind``, or None."""
        found = self._kinds.get(kind)
        return found[0] if found else None

    def check_dispatch(self, kind: str, payload: Any, apps: Iterable[str]) -> None:
        """Raise ``queue.kind.unknown`` with no contract file, ``queue.kind.owner.missing``
        when ``apps`` has no owner app, and ``queue.payload.invalid`` for a payload that fails
        the schema."""
        found = self._kinds.get(kind)
        if found is None:
            raise LaunchwrightError(
                "queue.kind.unknown",
                f"job kind '{kind}' has no contract file {KINDS_DIR}/{kind}.json; add the file"
                " or correct the kind",
                context={"kind": kind, "known": sorted(self._kinds)},
            )
        contract, check = found
        names = sorted(apps)
        if contract.owner not in names:
            raise LaunchwrightError(
                "queue.kind.owner.missing",
                f"job kind '{kind}' names owner app '{contract.owner}', which"
                f" contracts/apps.json does not hold; apps: {', '.join(names)}",
                context={"kind": kind, "owner": contract.owner, "apps": names},
            )
        errors = sorted(check.iter_errors(payload), key=lambda e: list(e.path))
        if errors:
            raise LaunchwrightError(
                "queue.payload.invalid",
                f"the payload of job '{kind}' fails the schema of {KINDS_DIR}/{kind}.json:"
                f" {errors[0].message}",
                context={"kind": kind},
            )

    def check_worker(self, app: str, handled: Iterable[str]) -> None:
        """Raise ``BootError`` ``queue.kind.owner`` for a handler of a kind that another app
        owns, and ``queue.kind.unhandled`` for a kind that ``app`` owns and does not handle."""
        kinds = set(handled)
        for kind in sorted(kinds):
            found = self._kinds.get(kind)
            if found is not None and found[0].owner != app:
                raise BootError(
                    "queue.kind.owner",
                    f"app '{app}' has a handler for job kind '{kind}', which app"
                    f" '{found[0].owner}' owns; remove the handler or change owner in"
                    f" {KINDS_DIR}/{kind}.json",
                    module="queue",
                    context={"app": app, "kind": kind, "owner": found[0].owner},
                )
        for contract, _ in self._kinds.values():
            if contract.owner == app and contract.kind not in kinds:
                raise BootError(
                    "queue.kind.unhandled",
                    f"app '{app}' owns job kind '{contract.kind}' and its worker has no handler"
                    " for it; add the handler",
                    module="queue",
                    context={"app": app, "kind": contract.kind},
                )
