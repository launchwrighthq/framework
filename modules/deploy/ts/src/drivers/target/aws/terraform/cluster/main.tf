# Cluster root: the SHARED resources that a set of projects opts into. Apply it on its own,
# in its own state. A member root never applies this stack. It discovers the shared
# resources by name (see modules/db-member).
#
# Keep the config in S3 beside this state (cluster/<name>/cluster.tfvars), not in a member
# repository. Two members with their own copies revert each other's resizes.

locals {
  tags = {
    Project                 = "${var.prefix}-cluster"
    "${var.prefix}:cluster" = var.cluster_name
  }
}

# Same default-VPC discovery as modules/network - the cluster only needs VPC + subnets.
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

# A cluster can offer a shared DB, a shared ALB, or both. Each has its own gate, so a
# DB-only cluster provisions no ALB and an ALB-only cluster provisions no DB. The defaults
# make a DB-only cluster (db_enabled true, alb_enabled false).
module "cluster_db" {
  count             = var.db_enabled ? 1 : 0
  source            = "../modules/cluster-db"
  prefix            = var.prefix
  cluster_name      = var.cluster_name
  tags              = local.tags
  db_instance_class = var.db_instance_class
  db_storage_gb     = var.db_storage_gb
  db_engine_version = var.db_engine_version
  vpc_id            = data.aws_vpc.default.id
  subnet_ids        = data.aws_subnets.default.ids
}

# State from a cluster_db without `count` holds the address module.cluster_db. Without this
# block, that state plans destroy(module.cluster_db.*) + create(module.cluster_db[0].*), and
# recreates the shared RDS that holds every member's data. The block renames the address in
# place, so a DB-only cluster plans no changes.
moved {
  from = module.cluster_db
  to   = module.cluster_db[0]
}

module "cluster_alb" {
  count        = var.alb_enabled ? 1 : 0
  source       = "../modules/cluster-alb"
  prefix       = var.prefix
  cluster_name = var.cluster_name
  tags         = local.tags
  vpc_id       = data.aws_vpc.default.id
  subnet_ids   = data.aws_subnets.default.ids
  alb_domain   = var.alb_domain
}
