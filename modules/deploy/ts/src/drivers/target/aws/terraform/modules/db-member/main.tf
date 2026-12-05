# DB member - this project's slice of a SHARED RDS instance: its own DATABASE, its own
# ROLE, its own password. The shared instance itself belongs to the cluster stack.
#
# THREE RULES, each load-bearing:
#
# 1. DISCOVER, never terraform_remote_state. Reading the cluster's state would copy the
#    cluster MASTER PASSWORD into this project's state file.
# 2. CONSTRUCT the master ARN, never `data "aws_ssm_parameter"`. That data source fetches
#    the VALUE into state - same leak. ECS injects it at task runtime instead.
# 3. This module OWNS its bootstrap task definition. ECS RunTask --overrides can override
#    `environment` but NOT `secrets`, so a cluster-owned task def would force the member
#    password through the RunTask API (and into CloudTrail) as plaintext.

data "aws_caller_identity" "current" {}

locals {
  cluster    = "${var.prefix}-${var.cluster_name}"
  tags       = merge(var.tags, { "${var.prefix}:cluster" = var.cluster_name })
  master_arn = "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/${var.prefix}/cluster/${var.cluster_name}/master"
  member_arn = aws_ssm_parameter.password.arn
}

# ── Discover the cluster (fails the plan when the cluster root was not applied first) ──
data "aws_db_instance" "shared" {
  db_instance_identifier = "${local.cluster}-db"
}

data "aws_security_group" "cluster_db" {
  name   = "${local.cluster}-db"
  vpc_id = data.aws_vpc.default.id
}

data "aws_security_group" "cluster_ops" {
  name   = "${local.cluster}-ops"
  vpc_id = data.aws_vpc.default.id
}

data "aws_ecs_cluster" "ops" {
  cluster_name = "${local.cluster}-ops"
}

data "aws_vpc" "default" {
  default = true
}

data "aws_subnets" "default" {
  filter {
    name   = "vpc-id"
    values = [data.aws_vpc.default.id]
  }
  filter {
    name   = "default-for-az"
    values = ["true"]
  }
}

# ── This member's credential ─────────────────────────────────────────────────────────
resource "random_password" "member" {
  length = 32
  # No special chars: safe in a postgres:// URL without percent-encoding (mirrors modules/rds).
  special = false
}

resource "aws_ssm_parameter" "password" {
  name        = "/${var.prefix}/cluster/${var.cluster_name}/members/${var.app_name}/password"
  description = "${var.app_name} role password on cluster ${var.cluster_name}"
  type        = "SecureString"
  value       = random_password.member.result
  tags        = merge(local.tags, { Name = var.app_name })
}

# ── Reach the shared DB from this member's app ───────────────────────────────────────
# The rule lives HERE, not in the cluster stack: the cluster cannot know its members, and
# a member leaving should take its own rule with it.
resource "aws_security_group_rule" "db_from_app" {
  type                     = "ingress"
  security_group_id        = data.aws_security_group.cluster_db.id
  protocol                 = "tcp"
  from_port                = 5432
  to_port                  = 5432
  source_security_group_id = var.app_sg_id
  description              = "postgres from ${var.app_name}"
}

# ── Bootstrap task definition (stock postgres image; no artifact to build) ────────────
data "aws_iam_policy_document" "ecs_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "boot_exec" {
  name               = "${var.app_name}-dbboot-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  tags               = merge(local.tags, { Name = "${var.app_name}-dbboot-exec" })
}

resource "aws_iam_role_policy_attachment" "boot_exec_managed" {
  role       = aws_iam_role.boot_exec.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

# The exec role reads BOTH parameters so ECS can inject them as `secrets`. This is what
# makes the member's task able to fetch the cluster master at RUNTIME - unavoidable,
# since CREATE ROLE must connect as master. Cluster membership is a trust boundary
# between your own projects, not a defence against a hostile member.
resource "aws_iam_role_policy" "boot_exec_secrets" {
  name = "${var.app_name}-dbboot-secrets"
  role = aws_iam_role.boot_exec.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameters", "ssm:GetParameter"]
        Resource = [local.master_arn, local.member_arn]
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
      }
    ]
  })
}

# NOTE: do NOT create the log group here. The CLUSTER stack owns
# /ecs/<prefix>-<cluster>-ops (modules/cluster-db). Two states both declaring the same
# log group is not a merge - the second apply fails with "already exists", and
# `ignore_changes` does not help because the conflict is on CREATE. The cluster root is
# applied before any member, so a reference by name is safe.

resource "aws_ecs_task_definition" "boot" {
  family                   = "${var.app_name}-dbboot"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.boot_exec.arn

  container_definitions = jsonencode([
    {
      name      = "dbboot"
      image     = "public.ecr.aws/docker/library/postgres:16-alpine"
      essential = true

      # Stock image, plain psql: nothing custom to build, vendor, or audit.
      entryPoint = ["/bin/sh", "-c"]
      command    = [local.bootstrap_script]

      environment = [
        { name = "PGHOST", value = data.aws_db_instance.shared.address },
        { name = "PGPORT", value = "5432" },
        { name = "PGUSER", value = "clusteradmin" },
        { name = "PGDATABASE", value = "postgres" },
        { name = "PGSSLMODE", value = "require" },
        { name = "APP", value = var.app_name },
      ]

      # secrets (not environment): the values never appear in the task definition, the
      # RunTask call, or CloudTrail - only these ARNs do.
      secrets = [
        { name = "PGPASSWORD", valueFrom = local.master_arn },
        { name = "APP_PW", valueFrom = local.member_arn },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = "/ecs/${local.cluster}-ops"
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = var.app_name
        }
      }
    }
  ])

  tags = merge(local.tags, { Name = "${var.app_name}-dbboot" })
}

locals {
  # psql -v app=… -v pw=… : substitution happens CLIENT-side, in plain SQL text.
  #
  # A DO $$…$$ block CANNOT be used here - psql is dollar-quote aware and does NOT
  # interpolate :'app' inside a dollar-quoted body, so the variables would reach the
  # server uninterpolated. \gexec keeps substitution in plain SQL. CREATE DATABASE
  # additionally cannot run inside DO at all (no transaction block).
  bootstrap_script = format(
    "set -e; psql -v ON_ERROR_STOP=1 -v app=\"$APP\" -v pw=\"$APP_PW\" -f /dev/stdin <<'SQL'\n%s\nSQL",
    file("${path.module}/bootstrap.sql")
  )
}

# ── Copy and verify task definitions (move from a private RDS to a shared cluster) ──
# These run the one-shot copy and verify steps of the move. Both inject the OLD and NEW
# DATABASE_URLs as ECS `secrets` from throwaway SSM parameters at /migrate/<app>/{old,new}.
# The operator writes those parameters before RunTask, so they do NOT exist at apply time.
# That is fine: Terraform stores only the constructed ARN strings (below), and ECS resolves
# the values at RunTask. The bootstrap task def cannot do this: RunTask --overrides cannot
# override `secrets`, postgres:16-alpine has no aws CLI, and the boot task has no task role.
locals {
  migrate_old_arn   = "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/migrate/${var.app_name}/old"
  migrate_new_arn   = "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/migrate/${var.app_name}/new"
  verify_script_b64 = base64encode(file("${path.module}/verify-migration.mjs"))
}

# Scoped exec role - mirrors boot_exec/boot_exec_secrets but reads ONLY the two
# /migrate/<app>/{old,new} params (+ kms:Decrypt on *). Deliberately NOT a wildcard SSM
# grant: a leak through this role reaches only the two throwaway URLs.
resource "aws_iam_role" "migrate_exec" {
  name               = "${var.app_name}-migrate-exec"
  assume_role_policy = data.aws_iam_policy_document.ecs_assume.json
  tags               = merge(local.tags, { Name = "${var.app_name}-migrate-exec" })
}

resource "aws_iam_role_policy_attachment" "migrate_exec_managed" {
  role       = aws_iam_role.migrate_exec.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy"
}

resource "aws_iam_role_policy" "migrate_exec_secrets" {
  name = "${var.app_name}-migrate-secrets"
  role = aws_iam_role.migrate_exec.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameters", "ssm:GetParameter"]
        Resource = [local.migrate_old_arn, local.migrate_new_arn]
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
      }
    ]
  })
}

# Copy: pg_dump the OLD url, pipe into pg_restore against the NEW (member) url. Stock
# postgres image - pg_dump/pg_restore are present; the URLs arrive as ECS secrets, never
# in the task def / RunTask call / CloudTrail. Log group is the cluster-owned ops group.
#
# `set -o pipefail` + `--exit-on-error` make a bad copy FAIL the task (busybox sh supports
# pipefail). Without them a truncated dump or a per-object restore error exits 0 - the pipe
# takes pg_restore's status, and pg_restore continues past item errors by default - so the
# task would look clean. The verify task catches missing or short TABLES, but not schema
# objects without rows (indexes, constraints, FKs). A failed copy task stops the move at
# the copy step, before verify, so those errors cannot pass.
resource "aws_ecs_task_definition" "migrate_copy" {
  family                   = "${var.app_name}-migrate-copy"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.migrate_exec.arn

  container_definitions = jsonencode([
    {
      name       = "migrate-copy"
      image      = "public.ecr.aws/docker/library/postgres:16-alpine"
      essential  = true
      entryPoint = ["/bin/sh", "-c"]
      command    = ["set -o pipefail; pg_dump -Fc \"$OLD_DATABASE_URL\" | pg_restore --exit-on-error --no-owner -d \"$NEW_DATABASE_URL\""]

      secrets = [
        { name = "OLD_DATABASE_URL", valueFrom = local.migrate_old_arn },
        { name = "NEW_DATABASE_URL", valueFrom = local.migrate_new_arn },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = "/ecs/${local.cluster}-ops"
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = var.app_name
        }
      }
    }
  ])

  tags = merge(local.tags, { Name = "${var.app_name}-migrate-copy" })
}

# Verify: run verify-migration.mjs (beside this file) against the same two URLs. It checks
# the row count of each table and the last_value of each sequence. node:22-alpine has
# neither the pg package nor the script, so file() embeds the script as base64 and the task
# decodes it at runtime, then runs `npm i pg`. That needs public egress: run the task with
# assignPublicIp=ENABLED, like the bootstrap task.
resource "aws_ecs_task_definition" "migrate_verify" {
  family                   = "${var.app_name}-migrate-verify"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.migrate_exec.arn

  container_definitions = jsonencode([
    {
      name       = "migrate-verify"
      image      = "public.ecr.aws/docker/library/node:22-alpine"
      essential  = true
      entryPoint = ["/bin/sh", "-c"]
      command    = ["set -e; echo \"$VERIFY_B64\" | base64 -d > /tmp/v.mjs; cd /tmp && npm init -y >/dev/null 2>&1 && npm i pg >/dev/null 2>&1 && node v.mjs"]

      environment = [
        { name = "VERIFY_B64", value = local.verify_script_b64 },
      ]

      secrets = [
        { name = "OLD_DATABASE_URL", valueFrom = local.migrate_old_arn },
        { name = "NEW_DATABASE_URL", valueFrom = local.migrate_new_arn },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          "awslogs-group"         = "/ecs/${local.cluster}-ops"
          "awslogs-region"        = var.aws_region
          "awslogs-stream-prefix" = var.app_name
        }
      }
    }
  ])

  tags = merge(local.tags, { Name = "${var.app_name}-migrate-verify" })
}
