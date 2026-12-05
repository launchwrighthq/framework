"""A child process for the advisory lock test.

It builds one template database and prints "build" each time its build function runs.
Arguments: the server URL, the schema hash, the checkout path.
"""

import sys

import psycopg
from launchwright.db.testing import template_database


def build(template_url: str) -> None:
    print("build", flush=True)
    with psycopg.connect(template_url, autocommit=True) as conn:
        # Hold the lock long enough that the second process must wait for it.
        conn.execute("select pg_sleep(0.5)")
        conn.execute('create table "built" ("id" serial primary key)')


url, schema, checkout = sys.argv[1:4]
template_database(url, schema, checkout=checkout, build=build)
print("done", flush=True)
