"""A ``urllib`` opener for provider calls, the Python side of ``isRedirect`` in ``fetch.mts``."""

from __future__ import annotations

import urllib.request
from typing import Any


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


def no_redirect_opener() -> urllib.request.OpenerDirector:
    """An opener that follows no redirect, so a credential in a header never reaches another host.

    A 3xx comes back as an ``HTTPError`` with its status, like any other non-2xx answer.
    ``urllib.request.urlopen`` follows a redirect and keeps the ``Authorization`` header.
    """
    return urllib.request.build_opener(_NoRedirect)
