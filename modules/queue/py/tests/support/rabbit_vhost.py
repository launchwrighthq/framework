"""A RabbitMQ vhost of the lw test services for one test. TS twin: ``testing/services.mts``.

``lw test`` sets ``LW_TEST_RABBITMQ_URL`` and ``LW_TEST_RABBITMQ_API_URL``. Deleting a vhost
closes every connection in it at once, so ``reset`` acts as a broker that drops idle connections.
"""

from __future__ import annotations

import base64
import http.client
import json
import os
import uuid
from collections.abc import Mapping
from urllib.parse import quote, unquote, urlsplit, urlunsplit

import pika  # type: ignore[import-untyped]
from launchwright.kernel import LaunchwrightError
from pika.exceptions import ConnectionClosedByBroker  # type: ignore[import-untyped]

#: Opens of a connection to declare the quorum queues of a vhost, before ``declare`` fails.
DECLARE_ATTEMPTS = 5

#: Broker close codes after which ``declare`` runs again: 541 ``cluster_not_formed`` (no Raft
#: leader within the start timeout of a quorum queue) and 320 (a close that ``reset`` started).
DECLARE_AGAIN = (320, 541)


def _env(key: str) -> str:
    value = os.environ.get(key)
    if not value:
        raise LaunchwrightError(
            "testing.services",
            f"{key} is not set. Run the tests with lw test: it starts the RabbitMQ that the "
            "installed modules need and sets the URL.",
        )
    return value


class RabbitVhost:
    """One vhost ``lwt_py_<hex>`` with full rights for the test user."""

    def __init__(self) -> None:
        self.name = f"lwt_py_{uuid.uuid4().hex[:12]}"
        self._amqp = urlsplit(_env("LW_TEST_RABBITMQ_URL"))
        self._api = urlsplit(_env("LW_TEST_RABBITMQ_API_URL"))

    @property
    def url(self) -> str:
        """The AMQP URL of the vhost."""
        return urlunsplit(self._amqp._replace(path=f"/{quote(self.name, safe='')}"))

    def create(self) -> None:
        self._call("PUT", f"vhosts/{quote(self.name, safe='')}")
        user = quote(unquote(self._amqp.username or ""), safe="")
        rights = {"configure": ".*", "write": ".*", "read": ".*"}
        self._call("PUT", f"permissions/{quote(self.name, safe='')}/{user}", rights)

    def delete(self) -> None:
        self._call("DELETE", f"vhosts/{quote(self.name, safe='')}")

    def reset(self) -> None:
        """Delete and create the vhost: the broker closes each connection in it."""
        self.delete()
        self.create()

    def declare(self, queues: Mapping[str, Mapping[str, object]]) -> None:
        """Declare each durable queue of ``queues`` with its arguments.

        A busy broker refuses a new quorum queue with ``cluster_not_formed`` and closes the
        connection. ``declare`` then opens a new connection and runs again.
        """
        for attempt in range(1, DECLARE_ATTEMPTS + 1):
            try:
                with pika.BlockingConnection(pika.URLParameters(self.url)) as conn:
                    channel = conn.channel()
                    for name, arguments in queues.items():
                        channel.queue_declare(name, durable=True, arguments=dict(arguments))
                return
            except ConnectionClosedByBroker as error:
                if attempt == DECLARE_ATTEMPTS or error.reply_code not in DECLARE_AGAIN:
                    raise LaunchwrightError(
                        "testing.services",
                        f"RabbitMQ did not declare {sorted(queues)} in {self.name}: {error}",
                    ) from error

    def _call(self, method: str, path: str, body: object | None = None) -> None:
        auth = f"{unquote(self._api.username or '')}:{unquote(self._api.password or '')}"
        text = json.dumps(body) if body is not None else ""
        headers = {
            "authorization": "Basic " + base64.b64encode(auth.encode()).decode(),
            "content-type": "application/json",
        }
        conn = http.client.HTTPConnection(self._api.hostname or "", self._api.port, timeout=30)
        try:
            conn.request(method, f"/api/{path}", text, headers)
            answer = conn.getresponse()
            status, reply = answer.status, answer.read().decode()
        except OSError as error:
            raise LaunchwrightError(
                "testing.services",
                "Cannot reach the RabbitMQ management API. "
                "Run lw test services up, then lw test services status.",
            ) from error
        finally:
            conn.close()
        if not 200 <= status < 300 and not (method == "DELETE" and status == 404):
            raise LaunchwrightError(
                "testing.services", f"RabbitMQ {method} /api/{path} answered {status}: {reply}"
            )
