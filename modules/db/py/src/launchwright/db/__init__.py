"""The public API of launchwright-db: engines, sessions, snapshot tables, migrations, the
tenant helpers, soft delete and erasure."""

from launchwright.db.provider import DbProvider
from launchwright.db.services.commit import after_commit
from launchwright.db.services.engine import (
    Session,
    SyncSession,
    async_url,
    create_engine,
    create_sync_engine,
    import_session_class,
    session,
    sync_session,
    sync_sessionmaker,
)
from launchwright.db.services.lock_classes import (
    LOCK_CLASSES,
    check_lock_classes,
    lock_class,
    read_lock_classes,
)
from launchwright.db.services.migrations import (
    MigrationFile,
    migration_checksum,
    pending_migrations,
    read_migrations,
)
from launchwright.db.services.page import (
    PAGE_SIZE_DEFAULT,
    PAGE_SIZE_MAX,
    PageInput,
    PageWindow,
    page_window,
    paged,
)
from launchwright.db.services.runtime import (
    json_default,
    unix_seconds,
    utc_now,
    uuid4,
    uuidv7,
)
from launchwright.db.services.soft_delete import (
    DELETED_AT,
    PURGE_CHUNK,
    deleted_at,
    erase_rows,
    is_soft_delete,
    not_deleted,
    personal_columns,
    purge_soft_deleted,
    restore,
    soft_delete,
    with_deleted,
)
from launchwright.db.services.tables import (
    DEFAULT_TENANT_ID,
    PERSONAL,
    SNAPSHOT_VERSION,
    SOFT_DELETE,
    Snapshot,
    generate_tables_py,
    load_tables,
    read_snapshot,
    render_tables_py,
)
from launchwright.db.services.tenant import ScopedQuery, scoped, tenant_column
from launchwright.db.services.tenant_context import (
    as_tenant,
    current_tenant,
    missing_tenant,
    require_tenant,
)
from launchwright.db.settings import (
    DbPoolSettings,
    DbPythonSettings,
    DbSessionSettings,
    DbSettings,
    DbTestingSettings,
)
from launchwright.kernel import add_commit_hook

# The kernel event bus delivers an event of `emit(..., conn=...)` after that conn commits.
add_commit_hook(after_commit)

__all__ = [
    "DEFAULT_TENANT_ID",
    "DELETED_AT",
    "LOCK_CLASSES",
    "PAGE_SIZE_DEFAULT",
    "PAGE_SIZE_MAX",
    "PERSONAL",
    "PURGE_CHUNK",
    "SNAPSHOT_VERSION",
    "SOFT_DELETE",
    "DbPoolSettings",
    "DbProvider",
    "DbPythonSettings",
    "DbSessionSettings",
    "DbSettings",
    "DbTestingSettings",
    "MigrationFile",
    "PageInput",
    "PageWindow",
    "ScopedQuery",
    "Session",
    "Snapshot",
    "SyncSession",
    "after_commit",
    "as_tenant",
    "async_url",
    "check_lock_classes",
    "create_engine",
    "create_sync_engine",
    "current_tenant",
    "deleted_at",
    "erase_rows",
    "generate_tables_py",
    "import_session_class",
    "is_soft_delete",
    "json_default",
    "load_tables",
    "lock_class",
    "migration_checksum",
    "missing_tenant",
    "not_deleted",
    "page_window",
    "paged",
    "pending_migrations",
    "personal_columns",
    "purge_soft_deleted",
    "read_lock_classes",
    "read_migrations",
    "read_snapshot",
    "render_tables_py",
    "require_tenant",
    "restore",
    "scoped",
    "session",
    "soft_delete",
    "sync_session",
    "sync_sessionmaker",
    "tenant_column",
    "unix_seconds",
    "utc_now",
    "uuid4",
    "uuidv7",
    "with_deleted",
]
