output "cluster_name" {
  description = "Cluster identity."
  value       = var.cluster_name
}

# ── Shared DB (null when the cluster is ALB-only) ──────────────────────────────
output "db_endpoint" {
  description = "Shared DB host."
  value       = one(module.cluster_db[*].db_endpoint)
}

output "db_sg_id" {
  description = "Shared DB security group id."
  value       = one(module.cluster_db[*].db_sg_id)
}

output "ops_cluster_name" {
  description = "ECS cluster for member bootstrap tasks."
  value       = one(module.cluster_db[*].ops_cluster_name)
}

output "ops_sg_id" {
  description = "Security group for member bootstrap tasks."
  value       = one(module.cluster_db[*].ops_sg_id)
}

output "ops_log_group" {
  description = "CloudWatch log group for bootstrap tasks."
  value       = one(module.cluster_db[*].ops_log_group)
}

output "master_param_name" {
  description = "SSM SecureString name holding the master password."
  value       = one(module.cluster_db[*].master_param_name)
}

# ── Shared ALB (null when the cluster has no ALB) ──────────────────────────────
output "alb_arn" {
  description = "Shared ALB ARN."
  value       = one(module.cluster_alb[*].alb_arn)
}

output "alb_sg_id" {
  description = "Shared ALB security group id."
  value       = one(module.cluster_alb[*].alb_sg_id)
}

output "alb_dns_name" {
  description = "Shared ALB DNS name (point member domains at it)."
  value       = one(module.cluster_alb[*].alb_dns_name)
}

output "alb_zone_id" {
  description = "Shared ALB hosted-zone id (for a Route 53 alias record)."
  value       = one(module.cluster_alb[*].alb_zone_id)
}

output "listener_arn" {
  description = "Shared ALB default listener ARN - members attach host-header rules here."
  value       = one(module.cluster_alb[*].listener_arn)
}

output "subnet_ids" {
  description = "Default subnet ids."
  value       = data.aws_subnets.default.ids
}

output "region" {
  description = "AWS region (convenience echo)."
  value       = var.aws_region
}
