output "endpoint" {
  description = "Shared DB host."
  value       = data.aws_db_instance.shared.address
}

output "db_name" {
  description = "This member's database name."
  value       = var.app_name
}

output "db_user" {
  description = "This member's role name."
  value       = var.app_name
}

output "database_url" {
  description = "Full postgres:// connection string for the app (sslmode=require)."
  value       = "postgres://${var.app_name}:${random_password.member.result}@${data.aws_db_instance.shared.address}:5432/${var.app_name}?sslmode=require"
  sensitive   = true
}

output "bootstrap_task_family" {
  description = "Task definition family that creates the role + database. Run it after the member apply."
  value       = aws_ecs_task_definition.boot.family
}

output "bootstrap_ops_cluster" {
  description = "ECS cluster to run the bootstrap task on."
  value       = data.aws_ecs_cluster.ops.cluster_name
}

output "bootstrap_sg_id" {
  description = "Security group for the bootstrap task."
  value       = data.aws_security_group.cluster_ops.id
}

output "bootstrap_subnet_ids" {
  description = "Subnets for the bootstrap task."
  value       = data.aws_subnets.default.ids
}

output "copy_task_family" {
  description = "Task definition that copies the old database into the member."
  value       = aws_ecs_task_definition.migrate_copy.family
}

output "verify_task_family" {
  description = "Task definition that verifies the copy."
  value       = aws_ecs_task_definition.migrate_verify.family
}

output "migrate_old_param" {
  description = "SSM SecureString name that holds the old database URL during the copy."
  value       = "/migrate/${var.app_name}/old"
}

output "migrate_new_param" {
  description = "SSM SecureString name that holds the member database URL during the copy."
  value       = "/migrate/${var.app_name}/new"
}
