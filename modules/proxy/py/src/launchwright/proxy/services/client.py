"""The HTTP client of a provider driver: the client a caller gives, or one the driver owns."""

from __future__ import annotations

import httpx


class OwnedClient:
    """The given client, or one made on first use that ``aclose`` closes."""

    def __init__(self, given: httpx.AsyncClient | None = None) -> None:
        self._given = given
        self._owned: httpx.AsyncClient | None = None

    def get(self) -> httpx.AsyncClient:
        if self._given is not None:
            return self._given
        if self._owned is None:
            self._owned = httpx.AsyncClient()
        return self._owned

    async def aclose(self) -> None:
        """Close the client this object made. A given client stays open: its caller owns it."""
        if self._owned is not None:
            await self._owned.aclose()
            self._owned = None
