# EC2 root: one box (network + rds + ec2). The `aws` deploy target applies it in ec2 mode,
# then rolls the app on the box with compose over SSH.

locals {
  tags = {
    Project = var.app_name
    app     = var.app_name
  }
}

# The deploy builds the image off the box (a workstation or a CI runner) and pushes it
# here. The box only pulls. The fargate root uses the same module.
module "ecr" {
  source   = "../modules/ecr"
  app_name = var.app_name
  tags     = local.tags
}

module "network" {
  source   = "../modules/network"
  app_name = var.app_name
  tags     = local.tags
  mode     = "ec2"

  web_ingress_cidrs = var.web_ingress_cidrs
  ssh_cidrs         = var.ssh_cidrs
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

  db_password               = var.db_password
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

module "ec2" {
  source         = "../modules/ec2"
  app_name       = var.app_name
  aws_region     = var.aws_region
  tags           = local.tags
  instance_type  = var.instance_type
  root_volume_gb = var.root_volume_gb
  app_sg_id      = module.network.app_sg_id
  subnet_id      = module.network.subnet_ids[0]

  deploy_ssh_public_key = var.deploy_ssh_public_key
}
