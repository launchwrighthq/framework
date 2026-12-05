"""The console script ``lw-gpu-broker``: the broker app of a config file, served with uvicorn.

    lw-gpu-broker --config FILE --port N [--host 127.0.0.1]

``--config`` is read as by ``lw-fleet``: JSON for a ``.json`` file, else TOML, with the ``gpu``,
``queue``, ``storage`` and ``db`` sections. uvicorn stops on SIGTERM and SIGINT, and the script
then closes the container. Exit code 0 means a clean stop, 2 means bad input.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Awaitable, Callable, Sequence
from typing import TextIO

import uvicorn
from fastapi import FastAPI
from launchwright.kernel import LaunchwrightError

from ..broker.services.app import create_broker_app
from .fleet_command import build_container, read_config

DEFAULT_HOST = "127.0.0.1"

type Serve = Callable[[FastAPI, str, int], Awaitable[None]]


def server_config(app: FastAPI, host: str, port: int) -> uvicorn.Config:
    return uvicorn.Config(app, host=host, port=port, log_level="info")


async def serve_uvicorn(app: FastAPI, host: str, port: int) -> None:
    await uvicorn.Server(server_config(app, host, port)).serve()


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="lw-gpu-broker", description="The GPU broker app")
    parser.add_argument("--config", required=True, help="TOML or JSON file with gpu and queue")
    parser.add_argument("--port", required=True, type=int)
    parser.add_argument("--host", default=DEFAULT_HOST)
    return parser


async def _serve(args: argparse.Namespace, err: TextIO, serve: Serve) -> int:
    try:
        container = build_container(read_config(args.config))
    except LaunchwrightError as error:
        err.write(f"lw-gpu-broker: {error.message}\n")
        return 2
    try:
        await serve(create_broker_app(container), args.host, args.port)
    finally:
        await container.close()
    return 0


def main(
    argv: Sequence[str] | None = None, err: TextIO = sys.stderr, *, serve: Serve = serve_uvicorn
) -> int:
    args = _parser().parse_args(argv)
    return asyncio.run(_serve(args, err, serve))


if __name__ == "__main__":
    raise SystemExit(main())
