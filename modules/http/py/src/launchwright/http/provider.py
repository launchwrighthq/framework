"""The dishka provider of launchwright-http."""

from dishka import Scope, from_context, provide
from fastapi import Request
from launchwright.http.services.rate import MemoryRateStore, RateStore
from launchwright.http.settings import HttpSettings
from launchwright.kernel import Provider


class HttpProvider(Provider):
    """Declares the ``Request`` of the REQUEST scope and provides a ``RateStore`` at APP scope."""

    name = "http"
    section = "http"
    settings_model = HttpSettings
    scope = Scope.APP

    request = from_context(provides=Request, scope=Scope.REQUEST)

    @provide
    def rate_store(self) -> RateStore:
        return MemoryRateStore()
