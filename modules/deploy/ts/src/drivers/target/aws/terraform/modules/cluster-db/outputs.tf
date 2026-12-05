output "db_endpoint" {
  description = "Shared instance host."
  value       = aws_db_instance.shared.address
}

output "db_sg_id" {
  description = "Shared DB security group - members add their own 5432 ingress rule here."
  value       = aws_security_group.db.id
}

output "ops_sg_id" {
  description = "Security group for one-shot bootstrap tasks."
  value       = aws_security_group.ops.id
}

output "ops_cluster_name" {
  description = "ECS cluster the member bootstrap tasks run on."
  value       = aws_ecs_cluster.ops.name
}

output "ops_log_group" {
  description = "CloudWatch log group for bootstrap tasks."
  value       = aws_cloudwatch_log_group.ops.name
}

output "master_param_name" {
  description = "SSM SecureString name holding the master password (reference by ARN; never read the value into member state)."
  value       = aws_ssm_parameter.master.name
}

output "master_username" {
  description = "Master username."
  value       = aws_db_instance.shared.username
}
