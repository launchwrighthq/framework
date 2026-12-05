"""Settings of launchwright-rbac: the table map in section ``db``."""

from pydantic import BaseModel


class RbacSettings(BaseModel):
    """The table map of section ``db``, the same map that the TS side reads.

    ``tables["rbac"]`` maps a table key (``roles``, ``role_permissions``, ``user_roles``) to its
    physical name. A key that is not in the map has the default name ``rbac_<key>``.
    The other keys of section ``db`` are ignored here.
    """

    tables: dict[str, dict[str, str]] = {}
