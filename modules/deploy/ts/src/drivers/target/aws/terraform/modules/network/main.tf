# Networking: reuse the account's DEFAULT VPC + default subnets, and create the security
# groups. This module hands SG ids + subnet ids
# to the rds/ec2/fargate modules - it creates no VPC/subnets of its own.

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

locals {
  # Which fargate ingress edge(s) exist (see var.edge). Both are false in ec2 mode.
  use_alb   = var.mode == "fargate" && contains(["alb", "both"], var.edge)
  use_apigw = var.mode == "fargate" && contains(["both", "apigw"], var.edge)
}

# App SG - holds the EC2 box (ec2) or the Fargate tasks (fargate).
resource "aws_security_group" "app" {
  name        = "${var.app_name}-app"
  description = "${var.app_name} app"
  vpc_id      = data.aws_vpc.default.id
  tags        = merge(var.tags, { Name = "${var.app_name}-app" })

  # An SG description is IMMUTABLE in AWS, so any drift is ForceNew - Terraform can
  # only DESTROY AND RECREATE the group. This one fronts the live app: recreating it
  # cascades into re-creating every rule and re-pointing the running instance/tasks.
  # A prose edit would take production down.
  #
  # This matters when adopting a stack whose SG was created outside this module (e.g.
  # by a hand-rolled script) with a different description string: importing it would
  # otherwise plan to replace the SG plus all its rules. ignore_changes is also better than
  # a match on one exact string: this module is SHARED by the ec2 and fargate roots, and a
  # change to the literal replaces the SGs of the other root. Ignoring
  # protects both and costs nothing real: the description is a comment, the rules carry
  # the security. Deliberate changes stay available explicitly:
  #   terraform apply -replace=module.network.aws_security_group.app
  lifecycle {
    ignore_changes = [description]
  }
}

# ALB SG - fargate + edge alb/both (public 80/443 in front of the tasks).
resource "aws_security_group" "alb" {
  count       = local.use_alb ? 1 : 0
  name        = "${var.app_name}-alb"
  description = "${var.app_name} alb (HTTP/HTTPS in)"
  vpc_id      = data.aws_vpc.default.id
  tags        = merge(var.tags, { Name = "${var.app_name}-alb" })
}

# VPC-link SG - fargate + edge both/apigw. Carried by the API Gateway VPC link ENIs;
# the app SG allows the container port from it (rule below). Egress-only (SGs are stateful).
resource "aws_security_group" "vpclink" {
  count       = local.use_apigw ? 1 : 0
  name        = "${var.app_name}-vpclink"
  description = "${var.app_name} api gateway vpc link"
  vpc_id      = data.aws_vpc.default.id
  tags        = merge(var.tags, { Name = "${var.app_name}-vpclink" })
}

resource "aws_security_group_rule" "vpclink_egress" {
  count             = local.use_apigw ? 1 : 0
  type              = "egress"
  security_group_id = aws_security_group.vpclink[0].id
  protocol          = "-1"
  from_port         = 0
  to_port           = 0
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "all out"
}

# apigw: the container port is reachable from the VPC link.
resource "aws_security_group_rule" "app_from_vpclink" {
  count                    = local.use_apigw ? 1 : 0
  type                     = "ingress"
  security_group_id        = aws_security_group.app.id
  protocol                 = "tcp"
  from_port                = var.app_port
  to_port                  = var.app_port
  source_security_group_id = aws_security_group.vpclink[0].id
  description              = "app from api gateway vpc link"
}

# DB SG - Postgres reachable only from the app SG.
resource "aws_security_group" "db" {
  name        = "${var.app_name}-db"
  description = "${var.app_name} db (5432 from app)"
  vpc_id      = data.aws_vpc.default.id
  tags        = merge(var.tags, { Name = "${var.app_name}-db" })

  # Same immutable-description trap as the app SG above - recreating THIS one drops
  # the database's only ingress path. One word either side would turn a comment edit
  # into an outage.
  lifecycle {
    ignore_changes = [description]
  }
}

# ── App ingress ──────────────────────────────────────────────────────────────
# ec2: 80/443 straight to the box (Caddy/edge terminates there), from web_ingress_cidrs only.
# The resource names keep "public": a rename would destroy and create the rules of a live box.
resource "aws_security_group_rule" "app_http_public" {
  count             = var.mode == "ec2" ? 1 : 0
  type              = "ingress"
  security_group_id = aws_security_group.app.id
  protocol          = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_blocks       = var.web_ingress_cidrs
  description       = "HTTP"
}

resource "aws_security_group_rule" "app_https_public" {
  count             = var.mode == "ec2" ? 1 : 0
  type              = "ingress"
  security_group_id = aws_security_group.app.id
  protocol          = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_blocks       = var.web_ingress_cidrs
  description       = "HTTPS"
}

# ec2: port 22 for the compose rollout, from ssh_cidrs only. No range, no rule.
resource "aws_security_group_rule" "app_ssh" {
  count             = var.mode == "ec2" && length(var.ssh_cidrs) > 0 ? 1 : 0
  type              = "ingress"
  security_group_id = aws_security_group.app.id
  protocol          = "tcp"
  from_port         = 22
  to_port           = 22
  cidr_blocks       = var.ssh_cidrs
  description       = "SSH"
}

# fargate + edge alb/both: the container port is reachable from the dedicated ALB. Gated on
# use_alb (not mode) - with edge apigw/none there is no ALB SG, so a mode-only gate would
# reference aws_security_group.alb[0] when it has count 0 (Invalid index).
resource "aws_security_group_rule" "app_from_alb" {
  count                    = local.use_alb ? 1 : 0
  type                     = "ingress"
  security_group_id        = aws_security_group.app.id
  protocol                 = "tcp"
  from_port                = var.app_port
  to_port                  = var.app_port
  source_security_group_id = aws_security_group.alb[0].id
  description              = "app from alb"
}

# fargate + shared cluster ALB (edge none, or alongside a dedicated edge): the container port
# is reachable from the shared ALB's SG (discovered + passed by the fargate root). Mirrors
# app_from_vpclink / app_from_alb. Gated purely on the id being set - only the fargate root
# joined to a cluster ALB passes it.
resource "aws_security_group_rule" "app_from_shared_alb" {
  count                    = var.shared_alb_sg_id == null ? 0 : 1
  type                     = "ingress"
  security_group_id        = aws_security_group.app.id
  protocol                 = "tcp"
  from_port                = var.app_port
  to_port                  = var.app_port
  source_security_group_id = var.shared_alb_sg_id
  description              = "app from shared cluster alb"
}

resource "aws_security_group_rule" "app_egress" {
  type              = "egress"
  security_group_id = aws_security_group.app.id
  protocol          = "-1"
  from_port         = 0
  to_port           = 0
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "all out"
}

# ── ALB ingress (fargate + edge alb/both) ────────────────────────────────────
# Gated on use_alb, matching aws_security_group.alb - with edge apigw/none the ALB SG has
# count 0, and a mode-only gate here would reference alb[0] out of range (Invalid index).
resource "aws_security_group_rule" "alb_http" {
  count             = local.use_alb ? 1 : 0
  type              = "ingress"
  security_group_id = aws_security_group.alb[0].id
  protocol          = "tcp"
  from_port         = 80
  to_port           = 80
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "HTTP"
}

resource "aws_security_group_rule" "alb_https" {
  count             = local.use_alb ? 1 : 0
  type              = "ingress"
  security_group_id = aws_security_group.alb[0].id
  protocol          = "tcp"
  from_port         = 443
  to_port           = 443
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "HTTPS"
}

resource "aws_security_group_rule" "alb_egress" {
  count             = local.use_alb ? 1 : 0
  type              = "egress"
  security_group_id = aws_security_group.alb[0].id
  protocol          = "-1"
  from_port         = 0
  to_port           = 0
  cidr_blocks       = ["0.0.0.0/0"]
  description       = "all out"
}

# ── DB ingress ───────────────────────────────────────────────────────────────
resource "aws_security_group_rule" "db_from_app" {
  type                     = "ingress"
  security_group_id        = aws_security_group.db.id
  protocol                 = "tcp"
  from_port                = 5432
  to_port                  = 5432
  source_security_group_id = aws_security_group.app.id
  description              = "postgres from app"
}
