# Changelog of `queue`

Each version has one section, newest first. An entry names a change that a project sees.
A breaking change names its codemod in `codemods/<version>/` and its notes in
`docs/upgrading/<version>.md`.

## 0.40.0 (2026-12-22)

### Features
- store the tenant of a job, an event and a schedule, and run them in it (71923a3)
- let a claim take only jobs with an affinity (16149db)

### Fixes
- keep the wake of a job kind that the worker does not run (85232d4)

## 0.28.0 (2026-12-13)

### Features
- let IntervalRunner.every take an interval function read before each wait (f6062b9)

## 0.24.0 (2026-12-11)

### Breaking changes
- claim nothing for an empty kind list and never drop a schedule run (9bb5cda)

## 0.21.0 (2026-12-10)

### Breaking changes
- keep bullmq job rows in Postgres and send wake messages through BullMQ (f1c6fae)

### Fixes
- read the bullmq enqueue clock after the connection is ready (13a6d8f)

## 0.20.0 (2026-12-08)

### Features
- refuse a Python-owned kind on a driver with no Python worker (c0d01c2)
- add the Python bullmq driver (e906412)

### Fixes
- check the driver of the default entry in the Python owner guard (bb429a4)

## 0.19.2 (2026-12-07)

### Fixes
- stop a handler past the drain when the process ignores SIGINT (678ab39)

## 0.19.1 (2026-12-07)

### Fixes
- give each app its own scheduler lock (497470e)

## 0.19.0 (2026-12-07)

### Fixes
- give each app its own scheduler lock (497470e)

## 0.17.0 (2026-12-04)

### Features
- wait for locks without a connection, load broker SDKs lazily, and add job-end events

## 0.16.2 (2026-12-02)

The first public release. Earlier versions were not published.
