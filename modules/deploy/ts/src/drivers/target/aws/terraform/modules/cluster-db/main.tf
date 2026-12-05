# Shared DB cluster - ONE RDS Postgres instance hosting many projects, each as its own
# DATABASE + ROLE (created by the member's bootstrap task, see modules/db-member).
#
# Owned by the cluster stack's OWN state, never a member's: a member's `terraform
# destroy` must not be able to reach it.

locals {
  name = "${var.prefix}-${var.cluster_name}"
  tags = merge(var.tags, { "${var.prefix}:cluster" = var.cluster_name })
}

resource "random_password" "master" {
  length = 32
  # No special chars: safe to drop straight into a postgres:// URL without
  # percent-encoding (mirrors modules/rds).
  special = false
}

resource "aws_db_subnet_group" "this" {
  name       = "${local.name}-db"
  subnet_ids = var.subnet_ids
  tags       = merge(local.tags, { Name = "${local.name}-db" })
}

# DB SG - members add their OWN 5432 ingress rule pointing at their app SG
# (aws_security_group_rule in modules/db-member). This SG therefore has no inline
# ingress: an inline block would fight those member-owned rules.
resource "aws_security_group" "db" {
  name        = "${local.name}-db"
  description = "${local.name} shared db (5432 from members + ops)"
  vpc_id      = var.vpc_id
  tags        = merge(local.tags, { Name = "${local.name}-db" })
}

# Ops SG: the one-shot bootstrap and copy tasks carry it.
resource "aws_security_group" "ops" {
  name        = "${local.name}-ops"
  description = "${local.name} one-shot db bootstrap tasks"
  vpc_id      = var.vpc_id
  tags        = merge(local.tags, { Name = "${local.name}-ops" })
}

resource "aws_security_group_rule" "ops_egress" {
  type              = "egress"
  security_group_id = aws_security_group.ops.id
  protocol          = "-1"
  from_port         = 0
  to_port           = 0
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "all out (public ECR image pull + SSM)"
}

resource "aws_security_group_rule" "db_from_ops" {
  type                     = "ingress"
  security_group_id        = aws_security_group.db.id
  protocol                 = "tcp"
  from_port                = 5432
  to_port                  = 5432
  source_security_group_id = aws_security_group.ops.id
  description              = "postgres from the bootstrap tasks"
}

resource "aws_db_instance" "shared" {
  identifier              = "${local.name}-db"
  engine                  = "postgres"
  engine_version          = var.db_engine_version
  instance_class          = var.db_instance_class
  allocated_storage       = var.db_storage_gb
  storage_type            = "gp3"
  storage_encrypted       = true
  username                = "clusteradmin"
  password                = random_password.master.result
  db_subnet_group_name    = aws_db_subnet_group.this.name
  vpc_security_group_ids  = [aws_security_group.db.id]
  publicly_accessible     = false
  multi_az                = false
  backup_retention_period = 7
  apply_immediately       = true

  # UNLIKE modules/rds (skip_final_snapshot = true): this instance holds every member
  # project's data. It must never be destroyable without a snapshot.
  skip_final_snapshot       = false
  final_snapshot_identifier = "${local.name}-db-final"

  # No db_name: members create their own databases. An initial db would be dead weight.

  tags = merge(local.tags, { Name = "${local.name}-db" })
}

# Master credential → SSM. Members reference this by CONSTRUCTED ARN and let ECS inject
# it at task runtime; they must never `data "aws_ssm_parameter"` it, which would copy the
# value into the member's own state file.
resource "aws_ssm_parameter" "master" {
  name        = "/${var.prefix}/cluster/${var.cluster_name}/master"
  description = "${local.name} shared DB master password"
  type        = "SecureString"
  value       = random_password.master.result
  tags        = local.tags
}

# ECS cluster for the one-shot bootstrap tasks. An ECS cluster itself has no charge. Only
# running tasks bill, and a bootstrap runs for seconds.
resource "aws_ecs_cluster" "ops" {
  name = "${local.name}-ops"
  tags = merge(local.tags, { Name = "${local.name}-ops" })
}

resource "aws_cloudwatch_log_group" "ops" {
  name              = "/ecs/${local.name}-ops"
  retention_in_days = 14
  tags              = merge(local.tags, { Name = "${local.name}-ops" })
}
