---
name: lw-monitoring
description: Use when the task is to bring up, change or check the project's observability stack (VictoriaMetrics, vmalert, Alertmanager, VictoriaLogs, GlitchTip, optional Grafana). Add a component, change retention or a disk budget, add an alert receiver (Telegram, email, webhook), deploy the stack to the ops box, or find out why a component is down or an alert did not arrive. Runs `lw monitoring render`, `up` and `status`. Not the app's own log and metric drivers, which are the `observe` module.
---

# The observability stack

```bash
lw monitoring render               # write deploy/monitoring/ from the monitoring config
lw monitoring up                   # render, read the secrets, hand both to the deploy target
lw monitoring up --target local    # the same, with a named target
lw monitoring status               # call the health route of each service; exit 1 when one is down
lw monitoring status --json
```

The commands read the `monitoring` config section of the project. They never read or print a
secret value. `render` prints the env variable and the secrets key of each secret, by name.

## Bring the stack up

1. Edit the `monitoring` section. Turn each component on or off, set each `hostname`, the
   `retention` and `diskBudget` of each store, and `disk.total` of the box. Keep every image on a
   fixed tag.
2. Put each secret in the secrets store under the key the config names. A proxy user's key holds
   the bcrypt hash from `caddy hash-password`, never the password. The bundled GlitchTip Postgres
   password must use URL-safe characters only.
3. Run `lw monitoring render`. Read the list of secrets it prints. Every key in the list must
   exist in the store. Commit `deploy/monitoring/`: it holds no value.
4. Point a DNS record for each hostname at the box before the first `up`, so Caddy gets the
   certificates. Only ports 80 and 443 must be open on the box. Every other port is on `bind`.
5. Run `lw monitoring up`. A missing secret stops it before the target gets anything, and the
   error names the key.
6. With GlitchTip on, make the first user on the box:
   `docker compose exec glitchtip ./manage.py createsuperuser`. Registration is closed.
7. Run `lw monitoring status` until every service is `ok`. A service starts after the ones it
   depends on are healthy, so the first minute can show `down`.
8. Check the alert path: the `Watchdog` alert must show in the Alertmanager UI. It always fires
   and goes to the `blackhole` receiver.

## Connect the apps

- Metrics: `observe.metrics.default: victoriametrics`, `url: https://<metrics hostname>`,
  `labels: { job: <app>, instance: <process> }`, `authorization: Basic <base64 of a write user>`.
  A project on `otlp` (`endpoint: https://<metrics hostname>/opentelemetry`) sets
  `monitoring.metrics.driver: otlp`, so the rules read DELTA counters.
- Logs: `observe.logs.default: victorialogs`, `url: https://<logs hostname>`, `authorization`
  with the same user.
- Errors: `observe.errors.default: sentry`, `dsn` from the GlitchTip project page.

## When something is wrong

| Symptom | Check |
|---|---|
| `status` shows `down` for one service | `docker compose ps` and `docker compose logs <service>` in the stack folder on the box. |
| `status` shows every service `down` | DNS, the firewall on 80 and 443, or `status.host` for a box without hostnames. |
| `up` fails with `monitoring.secrets.missing` | Put each key it names in the secrets store. |
| `up` fails with `monitoring.target.git` | The `local` target folder is in a git work tree. Use a folder such as `/opt/monitoring`. |
| No alert arrives | Is `Watchdog` in the Alertmanager UI? No: vmalert or Alertmanager is down. Yes: check the receiver's secret and the routes. |
| A rule never fires for app metrics | The app must send the series of `metricCatalogue(monitoring.metrics.driver)` through that `observe` driver, with the `job` label (`victoriametrics`). |
| `LogsDiskBudget` fires | VictoriaLogs deletes its oldest days at the budget. Raise `victorialogs.diskBudget` or lower `retention`. |

## Change the stack

1. Change the config, then `lw monitoring render`, then review the diff of `deploy/monitoring/`.
2. A component turned off: `render` and `up` remove its files. Its volume stays on the box until
   a person removes it.
3. A new alert receiver: add it to `alertmanager.receivers`, route to it with
   `alertmanager.routes`, put its secret in the store, then `lw monitoring up`.
4. A new deploy target: the `deploy` module adds `compose-ssh`. A custom target implements
   `StackTarget` and passes `targetContract` from `@launchwrighthq/monitoring/testing`.

## Product facts

The skill holds the procedure only. Facts about one project's box (supplier, size, address,
which apps send to it) sit in the project's harness adapter, `monitoring/box.md`. No adapter
means no facts are known. Say that, and do not invent them.
