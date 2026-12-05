"""The ``Quotas`` factory for quotas with a config limit. It needs ``launchwright-config``.

``RatelimitProvider.boot`` imports this file only when a quota reads its limit from config.
"""

from launchwright.config import ConfigReader
from launchwright.kernel import Clock, Settings
from launchwright.ratelimit.provider import quota_tables, ratelimit_settings
from launchwright.ratelimit.services.quota_plan import ConfigRead, QuotaItem, Quotas


def scoped_read(reader: ConfigReader) -> ConfigRead:
    """Reads a limit key in the scope of the item: ``reader.for_scope(**item.scope).get(key)``.

    The ``tenant`` entry is the tenant id. Any other entry names a custom scope of the reader, and
    an unknown one raises ``config.scope.invalid``.
    """

    def read(key: str, item: QuotaItem) -> object:
        return reader.for_scope(**item.scope).get(key)

    return read


def config_quotas(settings: Settings, clock: Clock, reader: ConfigReader) -> Quotas:
    """The dishka factory of ``Quotas`` that reads a config limit with ``scoped_read``."""
    return Quotas(
        ratelimit_settings(settings),
        read_config=scoped_read(reader),
        clock=clock,
        tables=quota_tables(settings),
    )
