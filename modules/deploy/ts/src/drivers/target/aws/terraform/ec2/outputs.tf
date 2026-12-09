output "database_url" {
  description = "Full postgres:// URL for the app - from this project's own RDS, or from its slice of a shared cluster."
  value       = var.db_cluster == "" ? one(module.rds[*].database_url) : one(module.db_member[*].database_url)
  sensitive   = true
}

output "public_url" {
  description = "https://DOMAIN when a domain is set, else http://EIP."
  value       = var.domain != "" ? "https://${var.domain}" : "http://${module.ec2.eip}"
}

output "deploy_bucket" {
  description = "Private S3 bucket for the code tarball and the env file of a deploy."
  value       = module.ec2.deploy_bucket
}

output "instance_id" {
  description = "EC2 instance id (SSM target)."
  value       = module.ec2.instance_id
}

output "eip" {
  description = "Elastic IP of the instance."
  value       = module.ec2.eip
}

output "ecr_repo_url" {
  description = "ECR repository URI. The deploy pushes the image here, and the box pulls it."
  value       = module.ecr.repository_url
}

output "db_cluster" {
  description = "Cluster this project's DB belongs to (\"\" = its own RDS)."
  value       = var.db_cluster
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

output "instance_role_name" {
  description = "Name of the IAM role of the box. A project attaches its own grants to it."
  value       = module.ec2.role_name
}

output "vpc_id" {
  description = "Id of the VPC that holds the box."
  value       = module.network.vpc_id
}

output "box_subnet_id" {
  description = "Id of the subnet that holds the box."
  value       = module.network.subnet_ids[0]
}
