output "database_url" {
  description = "Full postgres:// URL for the app - from this project's own RDS, or from its slice of a shared cluster."
  value       = var.db_cluster == "" ? one(module.rds[*].database_url) : one(module.db_member[*].database_url)
  sensitive   = true
}

output "public_url" {
  description = "https://DOMAIN when a domain is set; else the ALB or API Gateway endpoint."
  value = (
    var.domain != "" ? "https://${var.domain}" :
    module.fargate.alb_dns != null ? "http://${module.fargate.alb_dns}" :
    module.fargate.apigw_endpoint
  )
}

output "ecr_repo_url" {
  description = "ECR repository URI. The deploy pushes the image here."
  value       = module.fargate.ecr_repo_url
}

output "ecs_cluster" {
  description = "ECS cluster name."
  value       = module.fargate.ecs_cluster
}

output "ecs_service" {
  description = "ECS service name."
  value       = module.fargate.ecs_service
}

output "alb_dns" {
  description = "ALB DNS name (null when edge = apigw)."
  value       = module.fargate.alb_dns
}

output "apigw_endpoint" {
  description = "API Gateway execute-api URL (edge both/apigw). Canary-test here before cutting DNS."
  value       = module.fargate.apigw_endpoint
}

output "apigw_domain_target" {
  description = "API Gateway custom-domain target. Point the external DNS CNAME of the domain here to cut over."
  value       = module.fargate.apigw_domain_target
}

output "region" {
  description = "AWS region (convenience echo)."
  value       = var.aws_region
}

output "db_cluster" {
  description = "Cluster this project's DB belongs to (\"\" = its own RDS)."
  value       = var.db_cluster
}

output "alb_cluster" {
  description = "Cluster whose shared ALB this project serves through (\"\" = its own edge per `edge`)."
  value       = var.alb_cluster
}

output "bootstrap_task_family" {
  description = "ECS task definition family that creates this member's role + database (null when not clustered)."
  value       = one(module.db_member[*].bootstrap_task_family)
}

output "bootstrap_ops_cluster" {
  description = "ECS cluster to run the bootstrap task on (null when not clustered)."
  value       = one(module.db_member[*].bootstrap_ops_cluster)
}

output "bootstrap_sg_id" {
  description = "Security group for the bootstrap task (null when not clustered)."
  value       = one(module.db_member[*].bootstrap_sg_id)
}

output "bootstrap_subnet_ids" {
  description = "Subnets for the bootstrap task (null when not clustered)."
  value       = one(module.db_member[*].bootstrap_subnet_ids)
}

output "old_database_url" {
  description = "URL of the old private RDS during a move to a shared cluster (module.rds kept by db_migrating). Empty once retired. Only the copy step of the move reads it."
  value       = one(module.rds[*].database_url)
  sensitive   = true
}

output "app_sg_id" {
  description = "App security group id. The copy task of a move to a shared cluster attaches it (with the ops SG) to reach the old private RDS."
  value       = module.network.app_sg_id
}

output "copy_task_family" {
  description = "Task definition that copies the old database into the member (null when not clustered)."
  value       = one(module.db_member[*].copy_task_family)
}

output "verify_task_family" {
  description = "Task definition that verifies the copy (null when not clustered)."
  value       = one(module.db_member[*].verify_task_family)
}

output "migrate_old_param" {
  description = "SSM SecureString name that holds the old database URL during the copy (null when not clustered)."
  value       = one(module.db_member[*].migrate_old_param)
}

output "migrate_new_param" {
  description = "SSM SecureString name that holds the member database URL during the copy (null when not clustered)."
  value       = one(module.db_member[*].migrate_new_param)
}
