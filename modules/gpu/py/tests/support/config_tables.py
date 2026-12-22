"""The override and audit tables of module ``config``, by the name of the override table."""

from __future__ import annotations

CONFIG_TABLES = (
    'create table "{name}" (key text, scope text, scope_id text default \'\', value jsonb, '
    "updated_by text, reason text, updated_at timestamptz default now(), "
    "primary key (key, scope, scope_id))",
    'create table "{name}_audit" (id bigserial primary key, key text, scope text, scope_id text, '
    "old_value jsonb, new_value jsonb, updated_by text, reason text, "
    "created_at timestamptz default now())",
)
