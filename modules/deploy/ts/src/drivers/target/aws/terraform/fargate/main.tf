# Fargate root: ECS + ALB + Fargate (network + rds + secrets + fargate).
# Two or more replicas by default (desired_count ≥ 2), so the app must be correct with
# more than one instance.

locals {
  tags = {
    Project = var.app_name
    app     = var.app_name
  }

  # Serve through cluster <alb_cluster>'s shared ALB (own target group + host-header rule +
  # SNI cert) instead of, or alongside, a dedicated edge. "" = dedicated edge only (default).
  use_shared_alb = var.alb_cluster != ""

  # DATABASE_URL: this project's own RDS, or its slice of a shared cluster (module.rds
  # is conditional on var.db_cluster, see the module block below). The rest comes from
  # app_secrets, which the `aws` deploy target fills from the release env.
  secrets = merge(var.app_secrets, {
    DATABASE_URL = var.db_cluster == "" ? one(module.rds[*].database_url) : one(module.db_member[*].database_url)
  })

  # Long polling allows one consumer only, so more than one replica needs webhook mode.
  environment = merge({ TELEGRAM_UPDATE_MODE = "webhook" }, var.app_environment)
}

# At least one public edge must exist: edge="none" is only valid alongside a shared ALB.
# This is a cross-variable check (var.edge + var.alb_cluster), so it can't live in either
# variable's own `validation` block - cross-variable references there need Terraform >= 1.9
# / OpenTofu >= 1.8, but this root's required_version floor is ">= 1.5" (providers.tf). A
# `lifecycle.precondition` on a resource CAN reference multiple variables and works since
# Terraform 1.5, and (unlike a `check` block) hard-fails the plan/apply.
resource "terraform_data" "require_edge" {
  lifecycle {
    precondition {
      condition     = var.edge != "none" || var.alb_cluster != ""
      error_message = "edge=\"none\" needs a shared ALB - set alb_cluster (it becomes the only public edge). Use edge=alb/both/apigw for a dedicated edge."
    }
  }
}

# Shared with the ec2 root. The deploy builds the image and pushes it here, and the
# task definition below pulls it. The runtime host never builds it.
module "ecr" {
  source   = "../modules/ecr"
  app_name = var.app_name
  tags     = local.tags
}

module "network" {
  source   = "../modules/network"
  app_name = var.app_name
  tags     = local.tags
  mode     = "fargate"
  edge     = var.edge
  app_port = 8080
  # When joined to a shared ALB, admit its SG on the app SG's container port (null otherwise).
  shared_alb_sg_id = local.use_shared_alb ? one(data.aws_security_group.cluster_alb[*].id) : null
}

module "rds" {
  count = (var.db_cluster == "" || var.db_migrating) ? 1 : 0

  source    = "../modules/rds"
  app_name  = var.app_name
  tags      = local.tags
  db_engine = var.db_engine
  # Aurora needs a fully-qualified version or AWS-default (null); the bare "16" default
  # is for the single-instance postgres engine. Let aurora fall back to null.
  db_engine_version = var.db_engine == "aurora" ? null : var.db_engine_version
  db_instance_class = var.db_instance_class
  db_storage_gb     = var.db_storage_gb
  db_name           = var.db_name
  db_user           = var.db_user
  subnet_ids        = module.network.subnet_ids
  db_sg_id          = module.network.db_sg_id

  skip_final_snapshot       = var.skip_final_snapshot
  final_snapshot_identifier = var.final_snapshot_identifier
}

module "db_member" {
  count = var.db_cluster == "" ? 0 : 1

  source       = "../modules/db-member"
  app_name     = var.app_name
  prefix       = var.cluster_prefix
  cluster_name = var.db_cluster
  aws_region   = var.aws_region
  app_sg_id    = module.network.app_sg_id
  tags         = local.tags
}

# ── Shared cluster ALB (alb_cluster set) ─────────────────────────────────────────────
# DISCOVER the cluster's ALB the same way db_member discovers the shared RDS: by the
# `${prefix}-${cluster}-alb` name the cluster stack (modules/cluster-alb) publishes - NOT
# terraform_remote_state (which would copy the cluster's state into ours). The listener +
# SG are inputs to module.alb_member below; the cert is a per-project ACM lookup.
#
# Own default-VPC lookup (not module.network.vpc_id): module.network consumes the cluster
# ALB SG id (shared_alb_sg_id above), so sourcing the SG's vpc_id from the module would form
# a cycle. This mirrors db-member, which also does its own default-VPC data lookup.
data "aws_vpc" "default" {
  count   = local.use_shared_alb ? 1 : 0
  default = true
}

data "aws_lb" "cluster" {
  count = local.use_shared_alb ? 1 : 0
  name  = "${var.cluster_prefix}-${var.alb_cluster}-alb"
}

# The shared ALB runs HTTPS:443 when the cluster has a domain, else HTTP:80. A member with a
# domain joins the HTTPS listener (its cert rides along for SNI); a no-domain member joins the
# HTTP one. This pairs member and cluster domain-ness; a mismatch fails loudly here (no such
# listener), which is the intended "cluster not provisioned as expected" signal.
data "aws_lb_listener" "cluster" {
  count             = local.use_shared_alb ? 1 : 0
  load_balancer_arn = data.aws_lb.cluster[0].arn
  port              = var.domain != "" ? 443 : 80
}

data "aws_security_group" "cluster_alb" {
  count  = local.use_shared_alb ? 1 : 0
  name   = "${var.cluster_prefix}-${var.alb_cluster}-alb"
  vpc_id = data.aws_vpc.default[0].id
}

# This member's ACM cert - attached to the shared HTTPS listener for SNI so it can terminate
# TLS for this project's own domain. Same lookup modules/fargate does for its dedicated ALB.
# Skipped with no domain (a plain-HTTP cluster has no cert to attach → member_cert_arn = "").
data "aws_acm_certificate" "member" {
  count       = local.use_shared_alb && var.domain != "" ? 1 : 0
  domain      = var.domain
  statuses    = ["ISSUED"]
  most_recent = true
}

module "alb_member" {
  count = var.alb_cluster == "" ? 0 : 1

  source               = "../modules/alb-member"
  app_name             = var.app_name
  cluster_prefix       = var.cluster_prefix
  cluster_name         = var.alb_cluster
  vpc_id               = module.network.vpc_id
  container_port       = 8080
  member_domain        = var.domain
  cluster_listener_arn = data.aws_lb_listener.cluster[0].arn
  member_cert_arn      = var.domain != "" ? one(data.aws_acm_certificate.member[*].arn) : ""
  alb_rule_priority    = var.alb_rule_priority
  tags                 = local.tags
}

# CRITICAL: do not remove.
#
# `count` above makes the state address `module.rds[0]`. State from a module without
# `count` holds `module.rds`. Without this block, Terraform plans "destroy the old, create
# the new" and DROPS THE LIVE DATABASE on the next apply (skip_final_snapshot defaults to
# true: no snapshot, no undo).
#
# `moved` makes it a state rename instead, so an unchanged project plans no changes.
moved {
  from = module.rds
  to   = module.rds[0]
}

module "secrets" {
  source   = "../modules/secrets"
  app_name = var.app_name
  tags     = local.tags
  secrets  = local.secrets
}

module "fargate" {
  source         = "../modules/fargate"
  app_name       = var.app_name
  aws_region     = var.aws_region
  tags           = local.tags
  vpc_id         = module.network.vpc_id
  subnet_ids     = module.network.subnet_ids
  app_sg_id      = module.network.app_sg_id
  alb_sg_id      = module.network.alb_sg_id
  vpclink_sg_id  = module.network.vpclink_sg_id
  edge           = var.edge
  ecr_repo_url   = module.ecr.repository_url
  image_tag      = var.image_tag
  image          = var.image
  container_port = 8080
  desired_count  = var.desired_count
  task_cpu       = var.task_cpu
  task_memory    = var.task_memory
  domain         = var.domain
  environment    = local.environment
  secrets_params = module.secrets.param_arns
  # Register the ECS service into the shared cluster ALB's target group too. enable_shared_alb
  # is the plan-time-known GATE (alb_cluster is a tfvar) - it keys the load_balancer for_each so
  # the opt-in path plans on TF >=1.5; shared_target_group_arn is the known-after-apply VALUE
  # (null when not joined). The service carries both TGs at once while a project moves
  # between a dedicated ALB and a shared one.
  enable_shared_alb       = local.use_shared_alb
  shared_target_group_arn = one(module.alb_member[*].target_group_arn)

  # ECS rejects a service whose target group is not yet associated with a load balancer, so
  # the whole alb_member (target group + host-header listener RULE) must exist before the
  # service. Passing target_group_arn only orders against the TG, not the rule; this depends_on
  # covers the rule too. No-op when alb_cluster="" (module.alb_member has zero resources).
  depends_on = [module.alb_member]
}
