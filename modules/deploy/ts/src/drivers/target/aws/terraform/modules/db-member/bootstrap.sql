-- Idempotent: safe to re-run on every deploy. Creates this member's ROLE + DATABASE
-- inside the SHARED instance and fences it off from the other members.
--
-- Runs from a one-shot ECS task because the shared RDS is publicly_accessible=false:
-- neither a dev machine nor GitHub Actions can reach it.

SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app', :'pw')
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'app')\gexec

SELECT format('ALTER ROLE %I WITH PASSWORD %L', :'app', :'pw')\gexec

-- The RDS master is rds_superuser, NOT a Postgres superuser. PG16 auto-grants a
-- newly-created role back to its creator with set_option=f (createrole_self_grant
-- defaults to empty), but CREATE DATABASE ... OWNER needs SET ROLE capability. Without
-- this GRANT the next statement fails with: must be able to SET ROLE "<app>".
-- NOTE: this passes as a superuser, so testing against a stock local postgres hides it.
GRANT :"app" TO CURRENT_USER WITH SET TRUE;

SELECT format('CREATE DATABASE %I OWNER %I', :'app', :'app')
 WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'app')\gexec

-- Fence: without this, every member could CONNECT to every other member's database.
REVOKE CONNECT ON DATABASE :"app" FROM PUBLIC;
GRANT ALL PRIVILEGES ON DATABASE :"app" TO :"app";
