"""The weights commands as functions, and the console script ``lw-weights``.

    lw-weights [--config lw.toml] [--root DIR] [--lock FILE] verify [SET ...]
    lw-weights [--config lw.toml] [--root DIR] [--lock FILE] fetch [SET ...] [--urls urls.json]
        [--broker URL --broker-token-file FILE [--broker-key KEY ...]]
        [--from-source [--source-token-env NAME]]
    lw-weights [--lock FILE] lock FOLDER --name NAME --source SOURCE

``--config`` names a TOML file with a ``[weights]`` table and, for the mirror, a ``[storage]``
table. ``--urls`` names a JSON object that maps a sha256 to a presigned URL. ``--broker`` asks
the gpu broker for each URL with the bearer token in ``--broker-token-file`` and trusts a URL only
when a key of ``--broker-key`` (or config ``weights.broker.publicKeys``) verifies its signature.
``--broker`` without a URL takes config ``weights.broker.url``. ``--from-source`` gives the URL of
the lock source of each set (``services/sources.py``). ``--source-token-env NAME`` reads a Hugging
Face token from that variable and resolves each file of a gated ``hf:`` set to its signed URL.
The URL sources go in the order broker,
``--urls``, lock source. With ``--broker``, a blob that came from a later source goes back to the
store through the broker, unless config ``weights.broker.writeBack`` is false and there is no
mirror. Exit code 0 means every file matches the lock, 1 means a file is missing or differs, 2
means bad input.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tomllib
from collections.abc import Iterable, Mapping, Sequence
from contextlib import ExitStack
from dataclasses import replace
from pathlib import Path
from typing import Any, TextIO

import httpx
from launchwright.kernel import LaunchwrightError, Settings
from launchwright.storage import StorageManager, StorageSettings
from launchwright.weights.services.broker import BrokerSigner
from launchwright.weights.services.cache import Status
from launchwright.weights.services.lock import (
    LockedFile,
    WeightSet,
    WeightsLock,
    load_lock,
    lock_folder,
    write_lock,
)
from launchwright.weights.services.sources import Sources, TokenSource, source_url
from launchwright.weights.services.store import (
    EnsuredSet,
    UrlSigner,
    VerifiedFile,
    Weights,
    WriteBack,
    build_weights,
)
from launchwright.weights.services.upload import BrokerUploader
from launchwright.weights.settings import WeightsSettings

#: The errors of a fetch that ran (exit code 1). Every other error is bad input (exit code 2).
FETCH_FAILURES = frozenset(
    {
        "weights.digest.mismatch",
        "weights.fetch.failed",
        "weights.broker.denied",
        "weights.broker.reply",
        "weights.broker.signature",
        "weights.broker.expired",
        "weights.source.denied",
        "weights.source.reply",
    }
)


def verify(
    weights: Weights, lock: WeightsLock, names: Iterable[str] | None = None
) -> list[VerifiedFile]:
    """Hash every cached file of the named sets (every set when None). Delete each wrong one."""
    return weights.verify(lock.select(names))


def fetch(
    weights: Weights,
    lock: WeightsLock,
    names: Iterable[str] | None = None,
    signer: UrlSigner | None = None,
    write_back: WriteBack | None = None,
) -> list[EnsuredSet]:
    """Fetch and verify the named sets (all sets when None), smallest first."""
    return [weights.ensure(weight_set, signer, write_back) for weight_set in lock.select(names)]


def lock(lock_path: str | Path, folder: str | Path, *, name: str, source: str) -> WeightSet:
    """Hash ``folder`` into the set ``name`` and add it to the lock file, or replace it there.
    A replaced set keeps its ``meta``."""
    target = Path(lock_path)
    current = load_lock(target) if target.exists() else WeightsLock({})
    weight_set = lock_folder(folder, name=name, source=source)
    existing = current.sets.get(name)
    if existing is not None:
        weight_set = replace(weight_set, meta=existing.meta)
    write_lock(target, current.with_set(weight_set))
    return weight_set


def url_signer(urls: Mapping[str, str]) -> UrlSigner:
    """A signer that gives the URL of a file by its sha256."""

    def sign(_set: WeightSet, file: LockedFile) -> str | None:
        return urls.get(file.sha256)

    return sign


def _read_toml(path: str) -> dict[str, Any]:
    try:
        return tomllib.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, tomllib.TOMLDecodeError) as error:
        raise LaunchwrightError(
            "weights.config.invalid", f"cannot read config {path}", context={"config": path}
        ) from error


def _read_urls(path: str) -> dict[str, str]:
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise LaunchwrightError(
            "weights.urls.invalid", f"cannot read URL map {path}", context={"urls": path}
        ) from error
    if not isinstance(data, dict) or not all(
        isinstance(k, str) and isinstance(v, str) for k, v in data.items()
    ):
        raise LaunchwrightError(
            "weights.urls.invalid",
            f"{path} must be a JSON object that maps a sha256 to a URL",
            context={"urls": path},
        )
    return data


def _read_token(path: str) -> str:
    try:
        token = Path(path).read_text(encoding="utf-8").strip()
    except OSError as error:
        raise LaunchwrightError(
            "weights.broker.token", f"cannot read the broker token file {path}"
        ) from error
    if not token:
        raise LaunchwrightError("weights.broker.token", f"the broker token file {path} is empty")
    return token


def broker_signer(settings: WeightsSettings, args: argparse.Namespace) -> BrokerSigner:
    """The signer of ``fetch --broker``: flags first, then config ``weights.broker``."""
    config = settings.broker
    url = args.broker if isinstance(args.broker, str) else (config.url if config else None)
    keys = args.broker_key or (config.public_keys if config else [])
    if not url:
        raise LaunchwrightError(
            "weights.broker.url", "--broker needs a URL, or config weights.broker.url"
        )
    if not args.broker_token_file:
        raise LaunchwrightError(
            "weights.broker.token", "--broker needs --broker-token-file with the host token"
        )
    if not keys:
        raise LaunchwrightError(
            "weights.broker.key",
            "--broker needs --broker-key, or config weights.broker.publicKeys",
        )
    return BrokerSigner(
        url,
        _read_token(args.broker_token_file),
        keys,
        timeout=settings.timeout_seconds,
    )


def broker_uploader(settings: WeightsSettings, signer: BrokerSigner) -> BrokerUploader | None:
    """The write-back of ``fetch --broker``: the broker and the token of ``signer``."""
    if settings.broker is not None and not settings.broker.write_back:
        return None
    base = signer.endpoint.removesuffix("/v1/weights/url")
    return BrokerUploader(base, signer.token, timeout=settings.timeout_seconds)


def url_sources(
    args: argparse.Namespace, broker: BrokerSigner | None, source: UrlSigner | None = None
) -> Sources:
    """The URL sources of ``fetch`` in order: the broker, ``--urls``, the lock source.
    ``source`` replaces ``source_url`` as the lock source, for example a ``TokenSource``."""
    signers: list[UrlSigner] = [] if broker is None else [broker]
    if args.urls:
        signers.append(url_signer(_read_urls(args.urls)))
    if args.from_source:
        signers.append(source or source_url)
    return Sources(signers, store_first=broker is not None)


def source_token(args: argparse.Namespace, settings: WeightsSettings) -> TokenSource | None:
    """The token source of ``fetch --source-token-env NAME``. The error names the variable only."""
    name = args.source_token_env
    if not name:
        return None
    if not args.from_source:
        raise LaunchwrightError("weights.source.token", "--source-token-env needs --from-source")
    token = os.environ.get(name, "").strip()
    if not token:
        raise LaunchwrightError(
            "weights.source.token",
            f"the variable {name} of --source-token-env is not set or is empty",
            context={"variable": name},
        )
    return TokenSource(token, timeout=settings.timeout_seconds)


def _settings(args: argparse.Namespace) -> tuple[WeightsSettings, StorageManager | None]:
    config = Settings(_read_toml(args.config) if args.config else {})
    weights_section = dict(config.get("weights", {}))
    if args.root:
        weights_section["root"] = args.root
    if args.lock:
        weights_section["lock"] = args.lock
    settings = Settings({**config, "weights": weights_section})
    parsed = settings.section("weights", WeightsSettings)
    storage = (
        StorageManager(settings.section("storage", StorageSettings))
        if parsed.mirror is not None
        else None
    )
    return parsed, storage


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="lw-weights", description="Weight sets of weights.lock")
    parser.add_argument("--config", help="TOML file with [weights] and [storage] tables")
    parser.add_argument("--root", help="cache root (weights.root)")
    parser.add_argument("--lock", help="lock file (weights.lock)")
    sub = parser.add_subparsers(dest="command", required=True)
    verify_cmd = sub.add_parser("verify", help="hash the cached files; delete each that differs")
    verify_cmd.add_argument("sets", nargs="*", help="set names; every set when none is given")
    fetch_cmd = sub.add_parser("fetch", help="fetch and verify sets")
    fetch_cmd.add_argument("sets", nargs="*", help="set names; every set when none is given")
    fetch_cmd.add_argument("--urls", help="JSON object that maps a sha256 to a presigned URL")
    fetch_cmd.add_argument(
        "--broker",
        nargs="?",
        const=True,
        help="ask the gpu broker for signed URLs; the URL, or config weights.broker.url",
    )
    fetch_cmd.add_argument("--broker-token-file", help="file with the bearer token of this host")
    fetch_cmd.add_argument(
        "--from-source",
        action="store_true",
        help="fetch a blob that no other source gives from the lock source (hf: or https://)",
    )
    fetch_cmd.add_argument(
        "--source-token-env",
        metavar="NAME",
        help="variable that holds a Hugging Face token for a gated hf: set (with --from-source)",
    )
    fetch_cmd.add_argument(
        "--broker-key",
        action="append",
        help="base64 Ed25519 public key of the broker signer; repeat for a key rotation",
    )
    lock_cmd = sub.add_parser("lock", help="hash a folder into a set of the lock file")
    lock_cmd.add_argument("folder")
    lock_cmd.add_argument("--name", required=True)
    lock_cmd.add_argument("--source", required=True)
    return parser


def _run(args: argparse.Namespace, out: TextIO) -> int:
    if args.command == "lock":
        weight_set = lock(
            args.lock or "weights.lock", args.folder, name=args.name, source=args.source
        )
        out.write(f"locked {weight_set.name} {len(weight_set.files)} files {weight_set.digest}\n")
        return 0
    settings, storage = _settings(args)
    lock_file = load_lock(settings.lock)
    names = args.sets or None
    with ExitStack() as stack:
        token = source_token(args, settings) if args.command == "fetch" else None
        http: httpx.Client | None = None
        if token is not None:
            stack.callback(token.close)
            # The download client adds the token to a file that huggingface.co serves itself.
            http = httpx.Client(timeout=settings.timeout_seconds, auth=token.auth)
            stack.callback(http.close)
        weights = build_weights(settings, storage, http=http)
        stack.callback(weights.close)
        if args.command == "verify":
            rows = verify(weights, lock_file, names)
            for row in rows:
                out.write(f"{row.status} {row.set} {row.path}\n")
            bad = sum(1 for row in rows if row.status is not Status.OK)
            out.write(f"{len(rows)} files checked, {bad} missing or differing\n")
            return 0 if bad == 0 else 1
        broker: BrokerSigner | None = None
        uploader: BrokerUploader | None = None
        if args.broker:
            broker = broker_signer(settings, args)
            stack.callback(broker.close)
            uploader = broker_uploader(settings, broker)
            if uploader is not None:
                stack.callback(uploader.close)
        sources = url_sources(args, broker, token)
        write_back = None if uploader is None else sources.write_back(uploader)
        signer = sources if sources.signers else None
        for ensured in fetch(weights, lock_file, names, signer, write_back):
            for file in ensured.files:
                note = " written back" if file.written_back else ""
                out.write(f"{file.source} {ensured.name} {file.path}{note}\n")
            out.write(f"set {ensured.name} {ensured.folder}\n")
        return 0


def main(argv: Sequence[str] | None = None, *, out: TextIO | None = None) -> int:
    """The console script ``lw-weights``. Returns the exit code."""
    args = _parser().parse_args(argv)
    stdout = out or sys.stdout
    try:
        return _run(args, stdout)
    except LaunchwrightError as error:
        sys.stderr.write(f"error {error.code}: {error.message}\n")
        return 1 if error.code in FETCH_FAILURES else 2


if __name__ == "__main__":
    raise SystemExit(main())
